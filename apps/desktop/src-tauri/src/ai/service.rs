
use super::providers::AIProvider;
use super::registry::AIProviderRegistry;
use super::traits::{
    AIRequest,
    AIResponse,
    StreamCallback,
};

pub struct AIService {
    registry: AIProviderRegistry,
}

impl AIService {
    pub fn new(registry: AIProviderRegistry) -> Self {
        Self { registry }
    }

    pub async fn generate(
        &self,
        provider: AIProvider,
        request: AIRequest,
    ) -> Result<AIResponse, String> {
        let client = self
            .registry
            .get(&provider)
            .ok_or_else(|| {
                format!(
                    "El proveedor {} no está registrado",
                    provider.display_name()
                )
            })?;

        client.generate(request).await
    }

    pub async fn generate_stream(
        &self,
        provider: AIProvider,
        request: AIRequest,
        on_chunk: StreamCallback,
    ) -> Result<AIResponse, String> {
        let client = self
            .registry
            .get(&provider)
            .ok_or_else(|| {
                format!(
                    "El proveedor {} no está registrado",
                    provider.display_name()
                )
            })?;

        client.generate_stream(request, on_chunk).await
    }

    pub fn available_providers(&self) -> Vec<String> {
        self.registry.available_providers()
    }
}
