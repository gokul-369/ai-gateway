export type ProviderType = "gemini" | "ollama" | "openai-compat";

export type AppSlug = "portfolio" | "vigilens";

export interface ToolCallRequest {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  thoughtSignature?: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  toolCallId?: string;
  toolCalls?: ToolCallRequest[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export type ToolExecutor = (
  name: string,
  args: Record<string, unknown>,
) => Promise<unknown>;

export interface ResolvedProvider {
  id: string;
  type: ProviderType;
  name: string;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  availableModels: string[];
  enabled: boolean;
  priority: number;
  timeoutMs: number;
  maxTokens: number;
  temperature: number;
}

export interface ProviderResponse {
  content: string;
  toolCalls?: ToolCallRequest[];
  promptTokens?: number;
  completionTokens?: number;
  model: string;
}

export interface AttemptRecord {
  providerId: string;
  providerName: string;
  model: string;
  ok: boolean;
  latencyMs: number;
  error?: string;
}

export interface GatewayCompletionResult {
  reply: string;
  providerId: string;
  providerName: string;
  model: string;
  fallbackUsed: boolean;
  attempts: AttemptRecord[];
  latencyMs: number;
  promptTokens?: number;
  completionTokens?: number;
  toolsUsed?: string[];
}
