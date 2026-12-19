use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AIProvider {
    #[serde(rename = "lmStudio")]
    LMStudio,

    OpenAI,
    Anthropic,
    Gemini,
    Grok,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub provider: AIProvider,
    pub name: String,
    pub base_url: Option<String>,
    pub model: Option<String>,
    pub enabled: bool,
}

impl AIProvider {
    pub fn display_name(&self) -> &'static str {
        match self {
            Self::LMStudio => "LM Studio",
            Self::OpenAI => "OpenAI",
            Self::Anthropic => "Claude",
            Self::Gemini => "Gemini",
            Self::Grok => "Grok",
        }
    }

    pub fn requires_api_key(&self) -> bool {
        !matches!(self, Self::LMStudio)
    }
}