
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

const ANTHROPIC_API_URL: &str = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION: &str = "2023-06-01";
const DEFAULT_MAX_TOKENS: u32 = 1024;

#[derive(Serialize)]
struct AnthropicRequest {
    model: String,
    max_tokens: u32,
    messages: Vec<AnthropicMessage>,

    #[serde(skip_serializing_if = "Option::is_none")]
    system: Option<String>,

    #[serde(skip_serializing_if = "Option::is_none")]
    temperature: Option<f32>,

    #[serde(skip_serializing_if = "Option::is_none")]
    stream: Option<bool>,
}

#[derive(Serialize)]
struct AnthropicMessage {
    role: String,
    content: Value,
}

#[derive(Deserialize)]
struct AnthropicResponse {
    model: String,
    content: Vec<AnthropicContent>,
}

#[derive(Deserialize)]
struct AnthropicModelsResponse {
    data: Vec<AnthropicModel>,
}

#[derive(Deserialize)]
struct AnthropicModel {
    id: String,
}

#[derive(Deserialize)]
struct AnthropicContent {
    #[serde(rename = "type")]
    content_type: String,
    text: Option<String>,
}

pub struct AnthropicClient {
    client: Client,
}

impl AnthropicClient {
    pub fn new() -> Result<Self, String> {
        let client = Client::builder()
            .timeout(Duration::from_secs(120))
            .build()
            .map_err(|error| error.to_string())?;

        Ok(Self { client })
    }

    pub async fn get_models(&self) -> Result<Vec<String>, String> {
        let api_key = get_credential("anthropic")?
            .ok_or_else(|| {
                "No hay una API Key de Claude configurada".to_string()
            })?;

        let response = self.client
            .get("https://api.anthropic.com/v1/models")
            .header("x-api-key", api_key)
            .header("anthropic-version", ANTHROPIC_VERSION)
            .query(&[("limit", "1000")])
            .send()
            .await
            .map_err(|error| {
                format!("Error al consultar modelos de Claude: {error}")
            })?;

        if !response.status().is_success() {
            let status = response.status();
            let details = response.text().await
                .unwrap_or_else(|_| {
                    "Sin detalles adicionales".to_string()
                });

            return Err(format!(
                "Claude respondió con HTTP {status}: {details}"
            ));
        }

        let result = response
            .json::<AnthropicModelsResponse>()
            .await
            .map_err(|error| {
                format!("Respuesta inválida al consultar modelos: {error}")
            })?;

        Ok(result.data.into_iter().map(|model| model.id).collect())
    }
}

fn build_anthropic_messages(
    request: &AIRequest,
) -> Result<(Vec<AnthropicMessage>, Option<String>), String> {
    let mut system_messages = Vec::new();
    let mut messages = Vec::new();

    for message in &request.messages {
        match message.role.as_str() {
            "system" => system_messages.push(message.content.clone()),

            "user" | "assistant" => {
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

                    for image in &message.images {
                        blocks.push(json!({
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": image.mime_type,
                                "data": image.data
                            }
                        }));
                    }

                    Value::Array(blocks)
                };

                messages.push(AnthropicMessage {
                    role: message.role.clone(),
                    content,
                });
            }

            _ => {
                return Err(format!(
                    "Rol de mensaje no compatible con Claude: {}",
                    message.role
                ));
            }
        }
    }

    if messages.is_empty() {
        return Err(
            "La conversación no contiene mensajes compatibles".into()
        );
    }

    let system = if system_messages.is_empty() {
        None
    } else {
        Some(system_messages.join("\n\n"))
    };

    Ok((messages, system))
}

async fn process_sse_line(
    line: &str,
    on_chunk: &StreamCallback,
    full_content: &mut String,
    response_model: &mut String,
) -> Result<bool, String> {
    let Some(data) = line.strip_prefix("data:") else {
        return Ok(false);
    };

    let data = data.trim();

    if data.is_empty() {
        return Ok(false);
    }

    let event: Value = serde_json::from_str(data)
        .map_err(|error| {
            format!("Evento SSE inválido de Claude: {error}")
        })?;

    let event_type = event
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("");

    match event_type {
        "message_start" => {
            if let Some(model) = event
                .get("message")
                .and_then(|message| message.get("model"))
                .and_then(Value::as_str)
            {
                *response_model = model.to_string();
            }
        }

        "content_block_delta" => {
            let delta = event.get("delta");

            let delta_type = delta
                .and_then(|value| value.get("type"))
                .and_then(Value::as_str);

            if delta_type == Some("text_delta") {
                if let Some(content) = delta
                    .and_then(|value| value.get("text"))
                    .and_then(Value::as_str)
                {
                    if !content.is_empty() {
                        full_content.push_str(content);
                        (on_chunk)(content.to_string()).await;
                    }
                }
            }
        }

        "error" => {
            let error_message = event
                .get("error")
                .and_then(|error| error.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("Error desconocido en Claude");

            return Err(format!("Claude: {error_message}"));
        }

        "message_stop" => {
            return Ok(true);
        }

        _ => {}
    }

    Ok(false)
}

#[async_trait]
impl AIProviderClient for AnthropicClient {
    fn provider(&self) -> AIProvider {
        AIProvider::Anthropic
    }

    async fn generate(
        &self,
        request: AIRequest,
    ) -> Result<AIResponse, String> {
        let api_key = get_credential("anthropic")?
            .ok_or_else(|| {
                "No hay una API Key de Claude configurada".to_string()
            })?;

        let (messages, system) = build_anthropic_messages(&request)?;

        let body = AnthropicRequest {
            model: request.model,
            max_tokens: request.max_tokens.unwrap_or(DEFAULT_MAX_TOKENS),
            messages,
            system,
            temperature: request.temperature,
            stream: None,
        };

        let response = self.client
            .post(ANTHROPIC_API_URL)
            .header("x-api-key", api_key)
            .header("anthropic-version", ANTHROPIC_VERSION)
            .json(&body)
            .send()
            .await
            .map_err(|error| {
                format!("Error al conectar con Claude: {error}")
            })?;

        if !response.status().is_success() {
            let status = response.status();
            let details = response.text().await
                .unwrap_or_else(|_| {
                    "Sin detalles adicionales".to_string()
                });

            return Err(format!(
                "Claude respondió con HTTP {status}: {details}"
            ));
        }

        let result = response
            .json::<AnthropicResponse>()
            .await
            .map_err(|error| {
                format!("Respuesta inválida de Claude: {error}")
            })?;

        let content = result.content
            .into_iter()
            .filter(|block| block.content_type == "text")
            .filter_map(|block| block.text)
            .collect::<Vec<String>>()
            .join("\n");

        Ok(AIResponse {
            content,
            model: result.model,
            provider: AIProvider::Anthropic,
        })
    }

    async fn generate_stream(
        &self,
        request: AIRequest,
        on_chunk: StreamCallback,
    ) -> Result<AIResponse, String> {
        let api_key = get_credential("anthropic")?
            .ok_or_else(|| {
                "No hay una API Key de Claude configurada".to_string()
            })?;

        let selected_model = request.model.clone();
        let (messages, system) = build_anthropic_messages(&request)?;

        let body = AnthropicRequest {
            model: request.model,
            max_tokens: request.max_tokens.unwrap_or(DEFAULT_MAX_TOKENS),
            messages,
            system,
            temperature: request.temperature,
            stream: Some(true),
        };

        let response = self.client
            .post(ANTHROPIC_API_URL)
            .header("x-api-key", api_key)
            .header("anthropic-version", ANTHROPIC_VERSION)
            .json(&body)
            .send()
            .await
            .map_err(|error| {
                format!("Error al iniciar streaming con Claude: {error}")
            })?;

        if !response.status().is_success() {
            let status = response.status();
            let details = response.text().await
                .unwrap_or_else(|_| {
                    "Sin detalles adicionales".to_string()
                });

            return Err(format!(
                "Claude respondió con HTTP {status}: {details}"
            ));
        }

        let mut byte_stream = response.bytes_stream();
        let mut buffer: Vec<u8> = Vec::new();
        let mut full_content = String::new();
        let mut response_model = selected_model;

        while let Some(chunk_result) = byte_stream.next().await {
            let chunk = chunk_result.map_err(|error| {
                format!("Error leyendo streaming de Claude: {error}")
            })?;

            buffer.extend_from_slice(&chunk);

            while let Some(newline_position) =
                buffer.iter().position(|byte| *byte == b'\n')
            {
                let line: Vec<u8> =
                    buffer.drain(..=newline_position).collect();

                let line = String::from_utf8_lossy(&line);
                let line = line.trim();

                if process_sse_line(
                    line,
                    &on_chunk,
                    &mut full_content,
                    &mut response_model,
                ).await? {
                    return Ok(AIResponse {
                        content: full_content,
                        model: response_model,
                        provider: AIProvider::Anthropic,
                    });
                }
            }
        }

        if !buffer.is_empty() {
            let line = String::from_utf8_lossy(&buffer);
            let line = line.trim();

            process_sse_line(
                line,
                &on_chunk,
                &mut full_content,
                &mut response_model,
            ).await?;
        }

        Ok(AIResponse {
            content: full_content,
            model: response_model,
            provider: AIProvider::Anthropic,
        })
    }
}

#[tauri::command]
pub async fn get_anthropic_models() -> Result<Vec<String>, String> {
    let client = AnthropicClient::new()?;
    client.get_models().await
}
