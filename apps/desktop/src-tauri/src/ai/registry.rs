
use std::collections::HashMap;

use super::lm_studio::LMStudioClient;
use super::openai::OpenAIClient;
use super::providers::AIProvider;
use super::traits::AIProviderClient;

pub struct AIProviderRegistry {
    providers: HashMap<String, Box<dyn AIProviderClient>>,
}

impl AIProviderRegistry {
    pub fn new() -> Self {
        Self {
            providers: HashMap::new(),
        }
    }

    pub fn with_default_providers(
        lm_studio_url: String,
    ) -> Result<Self, String> {
        let mut registry = Self::new();

        let lm_studio = LMStudioClient::new(lm_studio_url)?;
        registry.register(Box::new(lm_studio));

        let openai = OpenAIClient::new()?;
        registry.register(Box::new(openai));

        Ok(registry)
    }

    pub fn register(&mut self, client: Box<dyn AIProviderClient>) {
        let provider = client.provider();

        self.providers
            .insert(provider.display_name().to_string(), client);
    }

    pub fn get(
        &self,
        provider: &AIProvider,
    ) -> Option<&dyn AIProviderClient> {
        self.providers
            .get(provider.display_name())
            .map(|client| client.as_ref())
    }

    pub fn is_registered(&self, provider: &AIProvider) -> bool {
        self.providers.contains_key(provider.display_name())
    }

    pub fn available_providers(&self) -> Vec<String> {
        self.providers.keys().cloned().collect()
    }
}

impl Default for AIProviderRegistry {
    fn default() -> Self {
        Self::new()
    }
}
