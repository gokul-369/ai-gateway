import type {
  ChatMessage,
  ProviderResponse,
  ResolvedProvider,
  ToolCallRequest,
  ToolDefinition,
} from "./types";

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function safeJsonParse(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readErrorBody(res: Response): Promise<string> {
  try {
    const text = await res.text();
    try {
      const json = JSON.parse(text) as {
        error?: { message?: string } | string;
        message?: string;
      };
      if (typeof json.error === "string") return json.error;
      if (json.error?.message) return json.error.message;
      if (json.message) return json.message;
    } catch {
      // plain text fallback
    }
    return text.slice(0, 300) || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

// ============================================================================
// 1. Gemini Adapter (Google Generative Language v1beta)
// ============================================================================
async function callGemini(
  provider: ResolvedProvider,
  messages: ChatMessage[],
  options: { model: string; temperature: number; tools?: ToolDefinition[] },
): Promise<ProviderResponse> {
  if (!provider.apiKey) {
    throw new Error("Gemini API key is not configured");
  }

  const base = stripTrailingSlash(
    provider.baseUrl || "https://generativelanguage.googleapis.com/v1beta",
  );
  const url = `${base}/models/${encodeURIComponent(options.model)}:generateContent?key=${encodeURIComponent(provider.apiKey)}`;

  const systemMessages = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");

  const contents: Array<{ role: "user" | "model"; parts: unknown[] }> = [];

  for (const msg of messages) {
    if (msg.role === "system") continue;
    if (msg.role === "user") {
      contents.push({ role: "user", parts: [{ text: msg.content }] });
    } else if (msg.role === "assistant") {
      const parts: unknown[] = [];
      if (msg.content) parts.push({ text: msg.content });
      if (msg.toolCalls?.length) {
        for (const tc of msg.toolCalls) {
          parts.push({
            functionCall: { name: tc.name, args: tc.arguments },
            ...(tc.thoughtSignature
              ? { thoughtSignature: tc.thoughtSignature }
              : {}),
          });
        }
      }
      contents.push({ role: "model", parts });
    } else if (msg.role === "tool") {
      contents.push({
        role: "user",
        parts: [
          {
            functionResponse: {
              name: msg.name || "tool",
              response: safeJsonParse(msg.content),
            },
          },
        ],
      });
    }
  }

  const payload: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature: options.temperature,
      maxOutputTokens: provider.maxTokens,
    },
  };

  if (systemMessages) {
    payload.systemInstruction = { parts: [{ text: systemMessages }] };
  }

  if (options.tools?.length) {
    payload.tools = [
      {
        functionDeclarations: options.tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })),
      },
    ];
  }

  const res = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
    provider.timeoutMs,
  );

  if (!res.ok) {
    const errText = await readErrorBody(res);
    throw new Error(`Gemini error (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          thought?: boolean;
          thoughtSignature?: string;
          functionCall?: { name: string; args?: Record<string, unknown> };
        }>;
      };
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
    };
  };

  const parts = data.candidates?.[0]?.content?.parts || [];
  const textParts = parts.filter(
    (p) => typeof p.text === "string" && !p.thought,
  );
  const fnCalls = parts.filter((p) => p.functionCall);

  const toolCalls: ToolCallRequest[] = fnCalls.map((p, idx) => ({
    id: `gemini_call_${Date.now()}_${idx}`,
    name: p.functionCall!.name,
    arguments: p.functionCall!.args || {},
    ...(p.thoughtSignature ? { thoughtSignature: p.thoughtSignature } : {}),
  }));

  return {
    content: textParts.map((p) => p.text).join(""),
    toolCalls: toolCalls.length ? toolCalls : undefined,
    promptTokens: data.usageMetadata?.promptTokenCount,
    completionTokens: data.usageMetadata?.candidatesTokenCount,
    model: options.model,
  };
}

// ============================================================================
// 2. Ollama Adapter (/api/chat)
// ============================================================================
async function callOllama(
  provider: ResolvedProvider,
  messages: ChatMessage[],
  options: { model: string; temperature: number; tools?: ToolDefinition[] },
): Promise<ProviderResponse> {
  const base = stripTrailingSlash(provider.baseUrl || "http://ollama:11434");
  const url = `${base}/api/chat`;

  const mappedMessages = messages.map((m) => {
    if (m.role === "assistant" && m.toolCalls?.length) {
      return {
        role: "assistant",
        content: m.content || "",
        tool_calls: m.toolCalls.map((tc) => ({
          function: {
            name: tc.name,
            arguments: tc.arguments,
          },
        })),
      };
    }
    if (m.role === "tool") {
      return {
        role: "tool",
        content: m.content,
      };
    }
    return {
      role: m.role,
      content: m.content,
    };
  });

  const makePayload = (includeTools: boolean) => ({
    model: options.model,
    messages: mappedMessages,
    stream: false,
    options: {
      temperature: options.temperature,
      num_predict: provider.maxTokens,
    },
    ...(includeTools && options.tools?.length
      ? {
          tools: options.tools.map((t) => ({
            type: "function",
            function: {
              name: t.name,
              description: t.description,
              parameters: t.parameters,
            },
          })),
        }
      : {}),
  });

  let res = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(provider.apiKey
          ? { Authorization: `Bearer ${provider.apiKey}` }
          : {}),
      },
      body: JSON.stringify(makePayload(true)),
    },
    provider.timeoutMs,
  );

  // Some local Ollama models don't support native tool calling — retry cleanly without tools
  if (!res.ok && options.tools?.length) {
    const errText = await readErrorBody(res);
    if (errText.toLowerCase().includes("does not support tools")) {
      res = await fetchWithTimeout(
        url,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(makePayload(false)),
        },
        provider.timeoutMs,
      );
    } else {
      throw new Error(`Ollama error (${res.status}): ${errText}`);
    }
  }

  if (!res.ok) {
    const errText = await readErrorBody(res);
    throw new Error(`Ollama error (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    model?: string;
    message?: {
      content?: string;
      tool_calls?: Array<{
        function?: { name: string; arguments?: Record<string, unknown> };
      }>;
    };
    prompt_eval_count?: number;
    eval_count?: number;
  };

  const toolCalls: ToolCallRequest[] = (data.message?.tool_calls || [])
    .filter((tc) => tc.function?.name)
    .map((tc, idx) => ({
      id: `ollama_call_${Date.now()}_${idx}`,
      name: tc.function!.name,
      arguments: tc.function!.arguments || {},
    }));

  return {
    content: data.message?.content || "",
    toolCalls: toolCalls.length ? toolCalls : undefined,
    promptTokens: data.prompt_eval_count,
    completionTokens: data.eval_count,
    model: data.model || options.model,
  };
}

// ============================================================================
// 3. OpenAI-Compatible Adapter (/chat/completions)
// ============================================================================
async function callOpenAICompat(
  provider: ResolvedProvider,
  messages: ChatMessage[],
  options: { model: string; temperature: number; tools?: ToolDefinition[] },
): Promise<ProviderResponse> {
  if (!provider.apiKey) {
    throw new Error(`${provider.name} API key is not configured`);
  }

  const base = stripTrailingSlash(
    provider.baseUrl || "https://api.openai.com/v1",
  );
  const url = `${base}/chat/completions`;

  const mappedMessages = messages.map((m) => {
    if (m.role === "assistant" && m.toolCalls?.length) {
      return {
        role: "assistant",
        content: m.content || null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
        })),
      };
    }
    if (m.role === "tool") {
      return {
        role: "tool",
        tool_call_id: m.toolCallId || "tool_call",
        content: m.content,
      };
    }
    return {
      role: m.role,
      content: m.content,
    };
  });

  const payload: Record<string, unknown> = {
    model: options.model,
    messages: mappedMessages,
    temperature: options.temperature,
    max_tokens: provider.maxTokens,
  };

  if (options.tools?.length) {
    payload.tools = options.tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
    payload.tool_choice = "auto";
  }

  const res = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${provider.apiKey}`,
      },
      body: JSON.stringify(payload),
    },
    provider.timeoutMs,
  );

  if (!res.ok) {
    const errText = await readErrorBody(res);
    throw new Error(`${provider.name} error (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    model?: string;
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: Array<{
          id: string;
          function?: { name: string; arguments?: string };
        }>;
      };
    }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
    };
  };

  const choiceMsg = data.choices?.[0]?.message;
  const toolCalls: ToolCallRequest[] = (choiceMsg?.tool_calls || [])
    .filter((tc) => tc.function?.name)
    .map((tc) => ({
      id: tc.id || `oai_call_${Date.now()}`,
      name: tc.function!.name,
      arguments: safeJsonParse(tc.function!.arguments || "{}"),
    }));

  return {
    content: choiceMsg?.content || "",
    toolCalls: toolCalls.length ? toolCalls : undefined,
    promptTokens: data.usage?.prompt_tokens,
    completionTokens: data.usage?.completion_tokens,
    model: data.model || options.model,
  };
}

// ============================================================================
// Unified Provider Dispatcher & Discovery
// ============================================================================
export async function invokeProvider(
  provider: ResolvedProvider,
  messages: ChatMessage[],
  options: { model?: string; temperature?: number; tools?: ToolDefinition[] },
): Promise<ProviderResponse> {
  const model = options.model || provider.defaultModel;
  const temperature = options.temperature ?? provider.temperature;

  switch (provider.type) {
    case "gemini":
      return callGemini(provider, messages, {
        model,
        temperature,
        tools: options.tools,
      });
    case "ollama":
      return callOllama(provider, messages, {
        model,
        temperature,
        tools: options.tools,
      });
    case "openai-compat":
      return callOpenAICompat(provider, messages, {
        model,
        temperature,
        tools: options.tools,
      });
    default:
      throw new Error(`Unsupported provider type: ${String(provider.type)}`);
  }
}

export async function probeAndDiscoverModels(
  provider: ResolvedProvider,
): Promise<{ ok: boolean; latencyMs: number; models: string[]; error?: string }> {
  const started = Date.now();
  const base = stripTrailingSlash(provider.baseUrl);

  try {
    if (provider.type === "ollama") {
      const res = await fetchWithTimeout(
        `${base}/api/tags`,
        {
          headers: provider.apiKey
            ? { Authorization: `Bearer ${provider.apiKey}` }
            : undefined,
        },
        8000,
      );
      if (!res.ok) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          models: provider.availableModels,
          error: await readErrorBody(res),
        };
      }
      const data = (await res.json()) as {
        models?: Array<{ name?: string; model?: string }>;
      };
      const models = (data.models || [])
        .map((m) => m.name || m.model || "")
        .filter(Boolean);
      return {
        ok: true,
        latencyMs: Date.now() - started,
        models: models.length ? models : provider.availableModels,
      };
    }

    if (provider.type === "gemini") {
      if (!provider.apiKey) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          models: provider.availableModels,
          error: "Missing Gemini API key",
        };
      }
      const res = await fetchWithTimeout(
        `${base}/models?key=${encodeURIComponent(provider.apiKey)}`,
        {},
        8000,
      );
      if (!res.ok) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          models: provider.availableModels,
          error: await readErrorBody(res),
        };
      }
      const data = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      const models = (data.models || [])
        .filter((m) =>
          (m.supportedGenerationMethods || []).includes("generateContent"),
        )
        .map((m) => (m.name || "").replace(/^models\//, ""))
        .filter((name) => name.startsWith("gemini-"));
      return {
        ok: true,
        latencyMs: Date.now() - started,
        models: models.length ? models.slice(0, 15) : provider.availableModels,
      };
    }

    if (provider.type === "openai-compat") {
      if (!provider.apiKey) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          models: provider.availableModels,
          error: "Missing API key",
        };
      }
      const res = await fetchWithTimeout(
        `${base}/models`,
        {
          headers: { Authorization: `Bearer ${provider.apiKey}` },
        },
        8000,
      );
      if (!res.ok) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          models: provider.availableModels,
          error: await readErrorBody(res),
        };
      }
      const data = (await res.json()) as {
        data?: Array<{ id?: string }>;
      };
      const models = (data.data || [])
        .map((m) => m.id || "")
        .filter(Boolean)
        .slice(0, 25);
      return {
        ok: true,
        latencyMs: Date.now() - started,
        models: models.length ? models : provider.availableModels,
      };
    }

    return {
      ok: false,
      latencyMs: Date.now() - started,
      models: [],
      error: "Unknown provider",
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      models: provider.availableModels,
      error: err instanceof Error ? err.message : "Connection failed",
    };
  }
}
