
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use super::lm_studio::LMStudioClient;
use super::openai::OpenAIClient;
use super::anthropic::AnthropicClient;
use super::providers::AIProvider;
use super::registry::AIProviderRegistry;
use super::service::AIService;
use super::traits::{
    AIMessage,
    AIRequest,
    AIResponse,
    StreamCallback,
};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AIStreamChunk {
    request_id: String,
    chunk: String,
}

fn build_registry(
    app: &AppHandle,
    provider: &AIProvider,
    model: Option<String>,
) -> Result<(AIProviderRegistry, String), String> {
    let mut registry = AIProviderRegistry::new();

    let selected_model = match provider {
        AIProvider::LMStudio => {
            let base_url = crate::settings::load_lm_studio_url(app)?;
            let saved_model = crate::settings::load_lm_studio_model(app)?;

            let model = model
                .or(saved_model)
                .ok_or_else(|| {
                    "No hay un modelo de LM Studio seleccionado".to_string()
                })?;

            registry.register(Box::new(LMStudioClient::new(base_url)?));

            model
        }
        AIProvider::OpenAI => {
            let model = model
                .filter(|value| !value.trim().is_empty())
                .ok_or_else(|| {
                    "Debes indicar un modelo de OpenAI".to_string()
                })?;

            registry.register(Box::new(OpenAIClient::new()?));

            model
        }
        AIProvider::Anthropic => {
            let model = model
                .filter(|value| !value.trim().is_empty())
                .ok_or_else(|| {
                    "Debes indicar un modelo de Claude".to_string()
                })?;

            registry.register(Box::new(AnthropicClient::new()?));

            model
        }
        _ => {
            return Err(
                "Este proveedor todavía no está implementado".into()
            );
        }
    };

    Ok((registry, selected_model))
}

#[tauri::command]
pub async fn generate_ai_response(
    app: AppHandle,
    provider: AIProvider,
    messages: Vec<AIMessage>,
    model: Option<String>,
    temperature: Option<f32>,
) -> Result<AIResponse, String> {
    let (registry, selected_model) =
        build_registry(&app, &provider, model)?;

    let max_tokens = crate::settings::load_max_output_tokens(&app)?;
    let service = AIService::new(registry);

    service.generate(
        provider,
        AIRequest {
            model: selected_model,
            messages,
            temperature,
            max_tokens: Some(max_tokens),
        },
    ).await
}

#[tauri::command]
pub async fn generate_ai_response_stream(
    app: AppHandle,
    request_id: String,
    provider: AIProvider,
    messages: Vec<AIMessage>,
    model: Option<String>,
    temperature: Option<f32>,
) -> Result<AIResponse, String> {
    let (registry, selected_model) =
        build_registry(&app, &provider, model)?;

    let max_tokens = crate::settings::load_max_output_tokens(&app)?;
    let service = AIService::new(registry);

    let app_for_chunks = app.clone();
    let request_id_for_chunks = request_id.clone();

    let on_chunk: StreamCallback = Box::new(move |chunk| {
        let app = app_for_chunks.clone();
        let request_id = request_id_for_chunks.clone();

        Box::pin(async move {
            let _ = app.emit(
                "ai-stream-chunk",
                AIStreamChunk {
                    request_id,
                    chunk,
                },
            );
        })
    });

    service.generate_stream(
        provider,
        AIRequest {
            model: selected_model,
            messages,
            temperature,
            max_tokens: Some(max_tokens),
        },
        on_chunk,
    ).await
}
