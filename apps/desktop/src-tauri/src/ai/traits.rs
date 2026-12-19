
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::future::Future;
use std::pin::Pin;

use super::providers::AIProvider;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AIImage {
    /// MIME type: image/jpeg, image/png, image/webp, etc.
    pub mime_type: String,

    /// Image content encoded as Base64, without the data URL prefix.
    pub data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AIMessage {
    pub role: String,
    pub content: String,

    #[serde(default)]
    pub images: Vec<AIImage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AIRequest {
    pub model: String,
    pub messages: Vec<AIMessage>,
    pub temperature: Option<f32>,
    pub max_tokens: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AIResponse {
    pub content: String,
    pub model: String,
    pub provider: AIProvider,
}

pub type StreamCallback = Box<
    dyn Fn(String) -> Pin<Box<dyn Future<Output = ()> + Send>>
        + Send
        + Sync,
>;

#[async_trait]
pub trait AIProviderClient: Send + Sync {
    fn provider(&self) -> AIProvider;

    async fn generate(
        &self,
        request: AIRequest,
    ) -> Result<AIResponse, String>;

    async fn generate_stream(
        &self,
        request: AIRequest,
        on_chunk: StreamCallback,
    ) -> Result<AIResponse, String>;
}
