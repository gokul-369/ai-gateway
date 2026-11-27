import { asc, eq } from "drizzle-orm";
import { getDb, pruneOldRequestLogs } from "@/db";
import { gatewaySettings, providers, requestLogs } from "@/db/schema";
import { decryptSecret } from "@/lib/crypto";
import { invokeProvider } from "./adapters";
import type {
  AppSlug,
  AttemptRecord,
  ChatMessage,
  GatewayCompletionResult,
  ProviderType,
  ResolvedProvider,
  ToolDefinition,
  ToolExecutor,
} from "./types";

const MAX_TOOL_ROUNDS = 3;

export function resolveProviderRow(
  row: typeof providers.$inferSelect,
): ResolvedProvider {
  let availableModels: string[] = [];
  try {
    const parsed = JSON.parse(row.availableModelsJson);
    if (Array.isArray(parsed)) {
      availableModels = parsed.filter((m) => typeof m === "string");
    }
  } catch {
    availableModels = [];
  }

  return {
    id: row.id,
    type: row.type as ProviderType,
    name: row.name,
    baseUrl: row.baseUrl,
    apiKey: decryptSecret(row.apiKeyEncrypted),
    defaultModel: row.defaultModel,
    availableModels,
    enabled: row.enabled,
    priority: row.priority,
    timeoutMs: row.timeoutMs,
    maxTokens: row.maxTokens,
    temperature: row.temperature,
  };
}

export function getOrderedProviderChain(
  preferredProviderId?: string,
): { chain: ResolvedProvider[]; autoFallback: boolean } {
  const db = getDb();
  const allRows = db
    .select()
    .from(providers)
    .orderBy(asc(providers.priority))
    .all();
  const settings = db
    .select()
    .from(gatewaySettings)
    .where(eq(gatewaySettings.id, 1))
    .get();

  const resolvedMap = new Map(
    allRows.map((row) => [row.id, resolveProviderRow(row)]),
  );

  let fallbackIds: string[] = [];
  if (settings) {
    try {
      const parsed = JSON.parse(settings.fallbackOrderJson);
      if (Array.isArray(parsed)) {
        fallbackIds = parsed.filter((id) => typeof id === "string");
      }
    } catch {
      fallbackIds = [];
    }
  }

  const primaryId = preferredProviderId || settings?.activeProviderId || "gemini";
  const orderedIds: string[] = [];

  const pushIfValid = (id: string) => {
    if (!orderedIds.includes(id) && resolvedMap.has(id)) {
      orderedIds.push(id);
    }
  };

  pushIfValid(primaryId);
  for (const id of fallbackIds) pushIfValid(id);
  for (const row of allRows) pushIfValid(row.id);

  const autoFallback = settings?.autoFallback ?? true;
  const enabledChain = orderedIds
    .map((id) => resolvedMap.get(id)!)
    .filter((p) => p.enabled);

  return {
    chain: autoFallback ? enabledChain : enabledChain.slice(0, 1),
    autoFallback,
  };
}

async function runWithToolLoop(
  provider: ResolvedProvider,
  initialMessages: ChatMessage[],
  options: {
    model?: string;
    temperature?: number;
    tools?: ToolDefinition[];
    toolExecutor?: ToolExecutor;
  },
) {
  const workingMessages: ChatMessage[] = [...initialMessages];
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  const toolsUsed: string[] = [];
  let usedModel = options.model || provider.defaultModel;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const res = await invokeProvider(provider, workingMessages, {
      model: usedModel,
      temperature: options.temperature,
      tools: round < MAX_TOOL_ROUNDS ? options.tools : undefined,
    });

    usedModel = res.model;
    totalPromptTokens += res.promptTokens || 0;
    totalCompletionTokens += res.completionTokens || 0;

    if (!res.toolCalls?.length || !options.toolExecutor) {
      return {
        content: res.content.trim(),
        model: usedModel,
        promptTokens: totalPromptTokens || undefined,
        completionTokens: totalCompletionTokens || undefined,
        toolsUsed,
      };
    }

    workingMessages.push({
      role: "assistant",
      content: res.content || "",
      toolCalls: res.toolCalls,
    });

    for (const tc of res.toolCalls) {
      toolsUsed.push(tc.name);
      let output: unknown;
      try {
        output = await options.toolExecutor(tc.name, tc.arguments);
      } catch (err) {
        output = {
          error: err instanceof Error ? err.message : "Tool execution failed",
        };
      }

      workingMessages.push({
        role: "tool",
        name: tc.name,
        toolCallId: tc.id,
        content: JSON.stringify(output),
      });
    }
  }

  throw new Error("Exceeded maximum tool execution rounds");
}

function updateProviderHealth(
  providerId: string,
  status: "healthy" | "down",
  error?: string,
) {
  try {
    const db = getDb();
    db.update(providers)
      .set({
        lastHealthStatus: status,
        lastCheckedAt: Date.now(),
        lastError: error ? error.slice(0, 500) : null,
      })
      .where(eq(providers.id, providerId))
      .run();
    pruneOldRequestLogs();
  } catch {
    // Non-critical telemetry update
  }
}

function writeRequestLog(entry: {
  appSlug: string;
  userPrompt?: string;
  replyPreview?: string;
  meta?: Record<string, unknown>;
  providerId: string;
  model: string;
  status: "success" | "fallback_success" | "error";
  attempts: AttemptRecord[];
  latencyMs: number;
  promptTokens?: number;
  completionTokens?: number;
  errorMessage?: string;
}) {
  try {
    const db = getDb();
    db.insert(requestLogs)
      .values({
        appSlug: entry.appSlug,
        userPrompt: entry.userPrompt ? entry.userPrompt.slice(0, 1000) : null,
        replyPreview: entry.replyPreview
          ? entry.replyPreview.slice(0, 2000)
          : null,
        metaJson: entry.meta ? JSON.stringify(entry.meta) : null,
        providerId: entry.providerId,
        model: entry.model,
        status: entry.status,
        attemptsJson: JSON.stringify(entry.attempts),
        latencyMs: entry.latencyMs,
        promptTokens: entry.promptTokens ?? null,
        completionTokens: entry.completionTokens ?? null,
        errorMessage: entry.errorMessage ? entry.errorMessage.slice(0, 500) : null,
        createdAt: Date.now(),
      })
      .run();
    pruneOldRequestLogs();
  } catch {
    // Non-critical telemetry write
  }
}

export async function executeChatWithFallback(params: {
  app: AppSlug;
  userPrompt?: string;
  requestMeta?: Record<string, unknown>;
  messages: ChatMessage[];
  temperature?: number;
  tools?: ToolDefinition[];
  toolExecutor?: ToolExecutor;
  preferredProviderId?: string;
  modelOverride?: string;
}): Promise<GatewayCompletionResult> {
  const overallStart = Date.now();
  const { chain } = getOrderedProviderChain(params.preferredProviderId);

  if (chain.length === 0) {
    throw new Error(
      "No enabled AI providers are available. Enable at least one provider in the Admin Dashboard.",
    );
  }

  const attempts: AttemptRecord[] = [];

  for (let i = 0; i < chain.length; i++) {
    const provider = chain[i];
    const model =
      i === 0 && params.modelOverride
        ? params.modelOverride
        : provider.defaultModel;
    const attemptStart = Date.now();

    try {
      const result = await runWithToolLoop(provider, params.messages, {
        model,
        temperature: params.temperature,
        tools: params.tools,
        toolExecutor: params.toolExecutor,
      });

      const attemptLatency = Date.now() - attemptStart;
      attempts.push({
        providerId: provider.id,
        providerName: provider.name,
        model: result.model,
        ok: true,
        latencyMs: attemptLatency,
      });

      const fallbackUsed = i > 0;
      const totalLatency = Date.now() - overallStart;

      updateProviderHealth(provider.id, "healthy");
      writeRequestLog({
        appSlug: params.app,
        userPrompt: params.userPrompt,
        replyPreview: result.content,
        meta: params.requestMeta,
        providerId: provider.id,
        model: result.model,
        status: fallbackUsed ? "fallback_success" : "success",
        attempts,
        latencyMs: totalLatency,
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
      });

      return {
        reply: result.content,
        providerId: provider.id,
        providerName: provider.name,
        model: result.model,
        fallbackUsed,
        attempts,
        latencyMs: totalLatency,
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
        toolsUsed: result.toolsUsed.length ? result.toolsUsed : undefined,
      };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Provider invocation failed";
      const attemptLatency = Date.now() - attemptStart;
      attempts.push({
        providerId: provider.id,
        providerName: provider.name,
        model,
        ok: false,
        latencyMs: attemptLatency,
        error: message,
      });
      updateProviderHealth(provider.id, "down", message);
    }
  }

  const totalLatency = Date.now() - overallStart;
  const combinedErrors = attempts
    .map((a) => `${a.providerId}: ${a.error}`)
    .join(" | ");

  writeRequestLog({
    appSlug: params.app,
    userPrompt: params.userPrompt,
    meta: params.requestMeta,
    providerId: attempts[0]?.providerId || "none",
    model: attempts[0]?.model || "unknown",
    status: "error",
    attempts,
    latencyMs: totalLatency,
    errorMessage: combinedErrors,
  });

  throw new Error(`All configured AI providers failed: ${combinedErrors}`);
}
