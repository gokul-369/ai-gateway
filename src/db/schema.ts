import {
  sqliteTable,
  text,
  integer,
  real,
} from "drizzle-orm/sqlite-core";

export const providers = sqliteTable("providers", {
  id: text("id").primaryKey(), // "gemini" | "ollama" | "openai-compat" | custom
  type: text("type").notNull(), // "gemini" | "ollama" | "openai-compat"
  name: text("name").notNull(),
  baseUrl: text("base_url").notNull(),
  apiKeyEncrypted: text("api_key_encrypted"),
  defaultModel: text("default_model").notNull(),
  availableModelsJson: text("available_models_json").notNull().default("[]"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  priority: integer("priority").notNull().default(0),
  timeoutMs: integer("timeout_ms").notNull().default(30000),
  maxTokens: integer("max_tokens").notNull().default(2048),
  temperature: real("temperature").notNull().default(0.4),
  lastHealthStatus: text("last_health_status").default("unknown"),
  lastCheckedAt: integer("last_checked_at"),
  lastError: text("last_error"),
  updatedAt: integer("updated_at").notNull(),
});

export const gatewaySettings = sqliteTable("gateway_settings", {
  id: integer("id").primaryKey(), // singleton row id = 1
  activeProviderId: text("active_provider_id").notNull(),
  fallbackOrderJson: text("fallback_order_json").notNull().default("[]"),
  autoFallback: integer("auto_fallback", { mode: "boolean" })
    .notNull()
    .default(true),
  mockMode: integer("mock_mode", { mode: "boolean" }).notNull().default(false),
  rateLimitChatPerMin: integer("rate_limit_chat_per_min").notNull().default(30),
  allowedOriginsJson: text("allowed_origins_json").notNull().default("[]"),
  updatedAt: integer("updated_at").notNull(),
});

export const appConfigs = sqliteTable("app_configs", {
  slug: text("slug").primaryKey(),
  displayName: text("display_name").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  systemPrompt: text("system_prompt").notNull(),
  temperature: real("temperature").notNull().default(0.4),
  maxHistoryMessages: integer("max_history_messages").notNull().default(12),
  internalBaseUrl: text("internal_base_url"),
  contextEndpointsJson: text("context_endpoints_json").notNull().default("[]"),
  updatedAt: integer("updated_at").notNull(),
});

export const requestLogs = sqliteTable("request_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  appSlug: text("app_slug").notNull(),
  userPrompt: text("user_prompt"),
  replyPreview: text("reply_preview"),
  metaJson: text("meta_json"),
  providerId: text("provider_id").notNull(),
  model: text("model").notNull(),
  status: text("status").notNull(), // "success" | "fallback_success" | "error"
  attemptsJson: text("attempts_json").notNull().default("[]"),
  latencyMs: integer("latency_ms").notNull(),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  errorMessage: text("error_message"),
  createdAt: integer("created_at").notNull(),
});

export type ProviderRow = typeof providers.$inferSelect;
export type GatewaySettingsRow = typeof gatewaySettings.$inferSelect;
export type AppConfigRow = typeof appConfigs.$inferSelect;
export type RequestLogRow = typeof requestLogs.$inferSelect;
