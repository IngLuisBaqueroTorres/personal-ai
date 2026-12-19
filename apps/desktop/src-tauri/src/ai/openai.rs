
use async_trait::async_trait;
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

use super::credentials::get_credential;
use super::providers::AIProvider;
use super::traits::{
    AIProviderClient,
    AIRequest,
    AIResponse,
    StreamCallback,
};

const OPENAI_API_URL: &str = "https://api.openai.com/v1/chat/completions";

#[derive(Serialize)]
struct OpenAIChatRequest {
    model: String,
    messages: Vec<OpenAIRequestMessage>,

    #[serde(skip_serializing_if = "Option::is_none")]
    temperature: Option<f32>,

    #[serde(skip_serializing_if = "Option::is_none")]
    max_tokens: Option<u32>,

    #[serde(skip_serializing_if = "Option::is_none")]
    stream: Option<bool>,
}

#[derive(Serialize)]
struct OpenAIRequestMessage {
    role: String,
    content: Value,
}

fn convert_messages(
    messages: Vec<super::traits::AIMessage>,
) -> Vec<OpenAIRequestMessage> {
    messages
        .into_iter()
        .map(|message| {
            let content = if message.images.is_empty() {
                json!(message.content)
            } else {
                let mut blocks = Vec::new();

                if !message.content.is_empty() {
                    blocks.push(json!({
                        "type": "text",
                        "text": message.content
                    }));
                }

                for image in message.images {
                    blocks.push(json!({
                        "type": "image_url",
                        "image_url": {
                            "url": format!(
                                "data:{};base64,{}",
                                image.mime_type,
                                image.data
                            )
                        }
                    }));
                }

                Value::Array(blocks)
            };

            OpenAIRequestMessage {
                role: message.role,
                content,
            }
        })
        .collect()
}

#[derive(Deserialize)]
struct OpenAIChatResponse {
    model: String,
    choices: Vec<OpenAIChoice>,
}

#[derive(Deserialize)]
struct OpenAIChoice {
    message: OpenAIMessage,
}

#[derive(Deserialize)]
struct OpenAIMessage {
    content: Option<String>,
}

#[derive(Deserialize)]
struct OpenAIStreamResponse {
    model: Option<String>,
    choices: Vec<OpenAIStreamChoice>,
}

#[derive(Deserialize)]
struct OpenAIStreamChoice {
    delta: OpenAIStreamDelta,
}

#[derive(Deserialize)]
struct OpenAIStreamDelta {
    content: Option<String>,
}

pub struct OpenAIClient {
    client: Client,
}

impl OpenAIClient {
    pub fn new() -> Result<Self, String> {
        let client = Client::builder()
            .timeout(Duration::from_secs(120))
            .build()
            .map_err(|error| error.to_string())?;

        Ok(Self { client })
    }
}

#[async_trait]
impl AIProviderClient for OpenAIClient {
    fn provider(&self) -> AIProvider {
        AIProvider::OpenAI
    }

    async fn generate(
        &self,
        request: AIRequest,
    ) -> Result<AIResponse, String> {
        let api_key = get_credential("openAI")?
            .ok_or_else(|| {
                "No hay una API Key de OpenAI configurada".to_string()
            })?;

        let body = OpenAIChatRequest {
            model: request.model,
            messages: convert_messages(request.messages),
            temperature: request.temperature,
            max_tokens: request.max_tokens,
            stream: None,
        };

        let response = self.client
            .post(OPENAI_API_URL)
            .bearer_auth(api_key)
            .json(&body)
            .send()
            .await
            .map_err(|error| {
                format!("Error al conectar con OpenAI: {error}")
            })?;

        if !response.status().is_success() {
            let status = response.status();
            let details = response.text().await
                .unwrap_or_else(|_| "Sin detalles adicionales".to_string());

            return Err(format!(
                "OpenAI respondió con HTTP {status}: {details}"
            ));
        }

        let result = response
            .json::<OpenAIChatResponse>()
            .await
            .map_err(|error| {
                format!("Respuesta inválida de OpenAI: {error}")
            })?;

        let choice = result.choices
            .into_iter()
            .next()
            .ok_or_else(|| {
                "OpenAI no devolvió ninguna respuesta".to_string()
            })?;

        Ok(AIResponse {
            content: choice.message.content.unwrap_or_default(),
            model: result.model,
            provider: AIProvider::OpenAI,
        })
    }

    async fn generate_stream(
        &self,
        request: AIRequest,
        on_chunk: StreamCallback,
    ) -> Result<AIResponse, String> {
        let api_key = get_credential("openAI")?
            .ok_or_else(|| {
                "No hay una API Key de OpenAI configurada".to_string()
            })?;

        let selected_model = request.model.clone();

        let body = OpenAIChatRequest {
            model: request.model,
            messages: convert_messages(request.messages),
            temperature: request.temperature,
            max_tokens: request.max_tokens,
            stream: Some(true),
        };

        let response = self.client
            .post(OPENAI_API_URL)
            .bearer_auth(api_key)
            .json(&body)
            .send()
            .await
            .map_err(|error| {
                format!("Error al iniciar streaming con OpenAI: {error}")
            })?;

        if !response.status().is_success() {
            let status = response.status();
            let details = response.text().await
                .unwrap_or_else(|_| "Sin detalles adicionales".to_string());

            return Err(format!(
                "OpenAI respondió con HTTP {status}: {details}"
            ));
        }

        let mut byte_stream = response.bytes_stream();
        let mut buffer: Vec<u8> = Vec::new();
        let mut full_content = String::new();
        let mut response_model = selected_model;

        while let Some(chunk_result) = byte_stream.next().await {
            let chunk = chunk_result.map_err(|error| {
                format!("Error leyendo streaming de OpenAI: {error}")
            })?;

            buffer.extend_from_slice(&chunk);

            while let Some(newline_position) =
                buffer.iter().position(|byte| *byte == b'\n')
            {
                let line: Vec<u8> =
                    buffer.drain(..=newline_position).collect();

                let line = String::from_utf8_lossy(&line);
                let line = line.trim();

                if let Some(data) = line.strip_prefix("data:") {
                    let data = data.trim();

                    if data == "[DONE]" {
                        return Ok(AIResponse {
                            content: full_content,
                            model: response_model,
                            provider: AIProvider::OpenAI,
                        });
                    }

                    if data.is_empty() {
                        continue;
                    }

                    let event: OpenAIStreamResponse =
                        serde_json::from_str(data).map_err(|error| {
                            format!(
                                "Fragmento SSE inválido de OpenAI: {error}"
                            )
                        })?;

                    if let Some(model) = event.model {
                        response_model = model;
                    }

                    if let Some(choice) = event.choices.into_iter().next() {
                        if let Some(content) = choice.delta.content {
                            if !content.is_empty() {
                                full_content.push_str(&content);
                                (on_chunk)(content).await;
                            }
                        }
                    }
                }
            }
        }

        if !buffer.is_empty() {
            let line = String::from_utf8_lossy(&buffer);
            let line = line.trim();

            if let Some(data) = line.strip_prefix("data:") {
                let data = data.trim();

                if !data.is_empty() && data != "[DONE]" {
                    let event: OpenAIStreamResponse =
                        serde_json::from_str(data).map_err(|error| {
                            format!(
                                "Fragmento SSE inválido de OpenAI: {error}"
                            )
                        })?;

                    if let Some(model) = event.model {
                        response_model = model;
                    }

                    if let Some(choice) = event.choices.into_iter().next() {
                        if let Some(content) = choice.delta.content {
                            if !content.is_empty() {
                                full_content.push_str(&content);
                                (on_chunk)(content).await;
                            }
                        }
                    }
                }
            }
        }

        Ok(AIResponse {
            content: full_content,
            model: response_model,
            provider: AIProvider::OpenAI,
        })
    }
}
