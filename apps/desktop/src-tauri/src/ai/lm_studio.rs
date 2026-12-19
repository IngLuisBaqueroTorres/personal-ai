
use async_trait::async_trait;
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

use super::providers::AIProvider;
use super::traits::{
    AIMessage,
    AIProviderClient,
    AIRequest,
    AIResponse,
    StreamCallback,
};

#[derive(Debug, Deserialize)]
pub struct LMStudioModelsResponse {
    pub data: Vec<LMStudioModel>,
}

#[derive(Debug, Deserialize)]
pub struct LMStudioModel {
    pub id: String,
}

#[derive(Serialize)]
struct LMStudioChatRequest {
    model: String,
    messages: Vec<LMStudioMessage>,

    #[serde(skip_serializing_if = "Option::is_none")]
    temperature: Option<f32>,

    #[serde(skip_serializing_if = "Option::is_none")]
    max_tokens: Option<u32>,

    #[serde(skip_serializing_if = "Option::is_none")]
    stream: Option<bool>,
}

#[derive(Serialize)]
struct LMStudioMessage {
    role: String,
    content: Value,
}

fn convert_messages(messages: Vec<AIMessage>) -> Vec<LMStudioMessage> {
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

            LMStudioMessage {
                role: message.role,
                content,
            }
        })
        .collect()
}

#[derive(Deserialize)]
struct LMStudioChatResponse {
    model: String,
    choices: Vec<LMStudioChoice>,
}

#[derive(Deserialize)]
struct LMStudioChoice {
    message: LMStudioChatMessage,
}

#[derive(Deserialize)]
struct LMStudioChatMessage {
    content: String,
}

#[derive(Deserialize)]
struct LMStudioStreamResponse {
    model: Option<String>,
    choices: Vec<LMStudioStreamChoice>,
}

#[derive(Deserialize)]
struct LMStudioStreamChoice {
    delta: LMStudioStreamDelta,
}

#[derive(Deserialize)]
struct LMStudioStreamDelta {
    content: Option<String>,
}

pub struct LMStudioClient {
    client: Client,
    base_url: String,
}

impl LMStudioClient {
    pub fn new(base_url: String) -> Result<Self, String> {
        let client = Client::builder()
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|error| error.to_string())?;

        Ok(Self {
            client,
            base_url: base_url.trim_end_matches('/').to_string(),
        })
    }

    pub async fn get_models(&self) -> Result<Vec<String>, String> {
        let url = format!("{}/models", self.base_url);

        let response = self.client
            .get(url)
            .send()
            .await
            .map_err(|error| {
                format!("No se pudo conectar con LM Studio: {error}")
            })?;

        if !response.status().is_success() {
            return Err(format!(
                "LM Studio respondió con el estado HTTP {}",
                response.status()
            ));
        }

        let models = response
            .json::<LMStudioModelsResponse>()
            .await
            .map_err(|error| {
                format!("Respuesta inválida de LM Studio: {error}")
            })?;

        Ok(models.data.into_iter().map(|model| model.id).collect())
    }
}

#[async_trait]
impl AIProviderClient for LMStudioClient {
    fn provider(&self) -> AIProvider {
        AIProvider::LMStudio
    }

    async fn generate(
        &self,
        request: AIRequest,
    ) -> Result<AIResponse, String> {
        let url = format!("{}/chat/completions", self.base_url);

        let body = LMStudioChatRequest {
            model: request.model,
            messages: convert_messages(request.messages),
            temperature: request.temperature,
            max_tokens: request.max_tokens,
            stream: None,
        };

        let response = self.client
            .post(url)
            .json(&body)
            .send()
            .await
            .map_err(|error| {
                format!("Error al generar respuesta con LM Studio: {error}")
            })?;

        if !response.status().is_success() {
            let status = response.status();
            let details = response
                .text()
                .await
                .unwrap_or_else(|_| {
                    "Sin detalles adicionales".to_string()
                });

            return Err(format!(
                "LM Studio respondió con HTTP {status}: {details}"
            ));
        }

        let result = response
            .json::<LMStudioChatResponse>()
            .await
            .map_err(|error| {
                format!("Respuesta inválida de LM Studio: {error}")
            })?;

        let choice = result.choices
            .into_iter()
            .next()
            .ok_or_else(|| {
                "LM Studio no devolvió ninguna respuesta".to_string()
            })?;

        Ok(AIResponse {
            content: choice.message.content,
            model: result.model,
            provider: AIProvider::LMStudio,
        })
    }

    async fn generate_stream(
        &self,
        request: AIRequest,
        on_chunk: StreamCallback,
    ) -> Result<AIResponse, String> {
        let url = format!("{}/chat/completions", self.base_url);

        let selected_model = request.model.clone();

        let body = LMStudioChatRequest {
            model: request.model,
            messages: convert_messages(request.messages),
            temperature: request.temperature,
            max_tokens: request.max_tokens,
            stream: Some(true),
        };

        let response = self.client
            .post(url)
            .json(&body)
            .send()
            .await
            .map_err(|error| {
                format!("Error al iniciar streaming con LM Studio: {error}")
            })?;

        if !response.status().is_success() {
            let status = response.status();
            let details = response
                .text()
                .await
                .unwrap_or_else(|_| {
                    "Sin detalles adicionales".to_string()
                });

            return Err(format!(
                "LM Studio respondió con HTTP {status}: {details}"
            ));
        }

        let mut byte_stream = response.bytes_stream();
        let mut buffer: Vec<u8> = Vec::new();
        let mut full_content = String::new();
        let mut response_model = selected_model;

        while let Some(chunk_result) = byte_stream.next().await {
            let chunk = chunk_result.map_err(|error| {
                format!("Error leyendo streaming de LM Studio: {error}")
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
                            provider: AIProvider::LMStudio,
                        });
                    }

                    if data.is_empty() {
                        continue;
                    }

                    let event: LMStudioStreamResponse =
                        serde_json::from_str(data).map_err(|error| {
                            format!(
                                "Fragmento SSE inválido de LM Studio: {error}"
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

        // Procesar cualquier fragmento restante al terminar el flujo.
        if !buffer.is_empty() {
            let line = String::from_utf8_lossy(&buffer);
            let line = line.trim();

            if let Some(data) = line.strip_prefix("data:") {
                let data = data.trim();

                if !data.is_empty() && data != "[DONE]" {
                    let event: LMStudioStreamResponse =
                        serde_json::from_str(data).map_err(|error| {
                            format!(
                                "Fragmento SSE inválido de LM Studio: {error}"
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
            provider: AIProvider::LMStudio,
        })
    }
}

#[tauri::command]
pub async fn get_lm_studio_models(
    base_url: String,
) -> Result<Vec<String>, String> {
    let client = LMStudioClient::new(base_url)?;
    client.get_models().await
}
