
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type AIProvider =
  | "lmStudio"
  | "openAI"
  | "anthropic"
  | "gemini"
  | "grok";

export type AIImage = {
  mimeType: string;
  data: string;
};

export type AIMessage = {
  role: string;
  content: string;
  images?: AIImage[];
};

export type AIRequest = {
  provider: AIProvider;
  messages: AIMessage[];
  model?: string;
  temperature?: number;
};

export type AIResponse = {
  content: string;
  model: string;
  provider: AIProvider;
};

export type AIStreamChunk = {
  requestId: string;
  chunk: string;
};

export async function generateAIResponse(
  request: AIRequest,
): Promise<AIResponse> {
  return invoke<AIResponse>("generate_ai_response", {
    provider: request.provider,
    messages: request.messages,
    model: request.model ?? null,
    temperature: request.temperature ?? null,
  });
}

export async function listenToAIStream(
  requestId: string,
  onChunk: (chunk: string) => void,
): Promise<UnlistenFn> {
  return listen<AIStreamChunk>("ai-stream-chunk", (event) => {
    if (event.payload.requestId === requestId) {
      onChunk(event.payload.chunk);
    }
  });
}

export async function generateAIResponseStream(
  request: AIRequest,
  requestId: string,
): Promise<AIResponse> {
  return invoke<AIResponse>("generate_ai_response_stream", {
    requestId,
    provider: request.provider,
    messages: request.messages,
    model: request.model ?? null,
    temperature: request.temperature ?? null,
  });
}

export async function getLMStudioModels(
  baseUrl: string,
): Promise<string[]> {
  return invoke<string[]>("get_lm_studio_models", {
    baseUrl: baseUrl.trim().replace(/\/+$/, ""),
  });
}

export async function getLMStudioUrl(): Promise<string> {
  return invoke<string>("get_lm_studio_url");
}

export async function saveLMStudioUrl(url: string): Promise<void> {
  return invoke("save_lm_studio_url", {
    url: url.trim().replace(/\/+$/, ""),
  });
}

export async function getLMStudioModel(): Promise<string | null> {
  return invoke<string | null>("get_lm_studio_model");
}

export async function saveLMStudioModel(model: string): Promise<void> {
  return invoke("save_lm_studio_model", { model });
}

export async function saveProviderCredential(
  provider: Exclude<AIProvider, "lmStudio">,
  secret: string,
): Promise<void> {
  return invoke("save_provider_credential", {
    provider,
    secret,
  });
}

export async function deleteProviderCredential(
  provider: Exclude<AIProvider, "lmStudio">,
): Promise<void> {
  return invoke("delete_provider_credential", { provider });
}

export async function hasProviderCredential(
  provider: Exclude<AIProvider, "lmStudio">,
): Promise<boolean> {
  return invoke<boolean>("has_provider_credential", { provider });
}

export async function getActiveAIProvider(): Promise<AIProvider> {
  return invoke<AIProvider>("get_active_ai_provider");
}

export async function saveActiveAIProvider(
  provider: AIProvider,
): Promise<void> {
  return invoke("save_active_ai_provider", { provider });
}

export async function getAnthropicModels(): Promise<string[]> {
  return invoke<string[]>("get_anthropic_models");
}

export async function getAIModel(
  provider: "openAI" | "anthropic",
): Promise<string | null> {
  return invoke<string | null>("get_ai_model", { provider });
}

export async function saveAIModel(
  provider: "openAI" | "anthropic",
  model: string,
): Promise<void> {
  return invoke("save_ai_model", { provider, model });
}

export async function getMaxOutputTokens(): Promise<number> {
  return invoke<number>("get_max_output_tokens");
}

export async function saveMaxOutputTokens(tokens: number): Promise<void> {
  return invoke("save_max_output_tokens", { tokens });
}

export async function getInterviewSkill(): Promise<string> {
  return invoke<string>("get_interview_skill");
}

export async function saveInterviewSkill(skill: string): Promise<void> {
  return invoke("save_interview_skill", { skill });
}

export async function getInterviewModeEnabled(): Promise<boolean> {
  return invoke<boolean>("get_interview_mode_enabled");
}

export async function saveInterviewModeEnabled(enabled: boolean): Promise<void> {
  return invoke("save_interview_mode_enabled", { enabled });
}
