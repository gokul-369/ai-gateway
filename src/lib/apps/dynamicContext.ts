import type { AppConfigRow } from "@/db/schema";
import type { ToolDefinition, ToolExecutor } from "@/lib/providers/types";

export interface ContextEndpointConfig {
  name: string;
  path: string;
  description?: string;
}

export function parseContextEndpoints(raw: string): ContextEndpointConfig[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ContextEndpointConfig =>
        typeof item === "object" &&
        item !== null &&
        typeof item.name === "string" &&
        typeof item.path === "string",
    );
  } catch {
    return [];
  }
}

function resolveBaseUrl(rawBaseUrl: string): string {
  const clean = rawBaseUrl.replace(/\/+$/, "");
  if (
    process.env.NODE_ENV !== "production" &&
    /^https?:\/\/vigilens(?::\d+)?$/i.test(clean)
  ) {
    return "http://localhost:3000";
  }
  return clean;
}

function sanitizeToolData(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeToolData(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/(secret|token|password|api_?key|webhook_?url)/i.test(k)) {
        out[k] = v ? "[configured]" : null;
      } else {
        out[k] = sanitizeToolData(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

async function fetchEndpointJson(
  baseUrl: string,
  path: string,
  bearerToken?: string,
): Promise<unknown> {
  const cleanBase = resolveBaseUrl(baseUrl);
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(`${cleanBase}${cleanPath}`, {
      headers: {
        Accept: "application/json",
        ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `Endpoint ${cleanPath} returned HTTP ${res.status}${text ? `: ${text.slice(0, 160)}` : ""}`,
      );
    }

    const json = await res.json();
    return sanitizeToolData(json);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generic, config-driven context & tool builder for N apps.
 * - Uses `appCfg.systemPrompt` stored in SQLite
 * - Appends any dynamic `context` passed by the calling app
 * - If `internalBaseUrl` + `contextEndpoints` are configured, fetches live data
 *   using the caller's Bearer token (or public endpoint) and exposes a dynamic tool.
 */
export async function buildDynamicAppContext(params: {
  appCfg: AppConfigRow;
  callerContext?: Record<string, unknown>;
  bearerToken?: string;
}): Promise<{
  systemPrompt: string;
  tools?: ToolDefinition[];
  toolExecutor?: ToolExecutor;
}> {
  const { appCfg, callerContext, bearerToken } = params;
  const promptParts: string[] = [appCfg.systemPrompt];

  if (callerContext && Object.keys(callerContext).length > 0) {
    const { authToken: _ignored, ...safeContext } = callerContext;
    void _ignored;
    if (Object.keys(safeContext).length > 0) {
      promptParts.push(
        `DYNAMIC CALLER CONTEXT:\n${JSON.stringify(safeContext, null, 2)}`,
      );
    }
  }

  const endpoints = parseContextEndpoints(appCfg.contextEndpointsJson);
  const baseUrl = appCfg.internalBaseUrl?.trim();

  if (!baseUrl || endpoints.length === 0) {
    return { systemPrompt: promptParts.join("\n\n") };
  }

  // MCP-style on-demand endpoint access: expose configured endpoints via
  // `fetch_app_endpoint` so the model calls only the APIs relevant to the question.
  promptParts.push(
    [
      `ON-DEMAND API TOOLS (${appCfg.slug}):`,
      `You have the \`fetch_app_endpoint\` tool to query live ${appCfg.displayName} APIs regardless of which page the user is currently viewing.`,
      `Available endpoints: ${endpoints.map((e) => `\`${e.name}\` (${e.description || e.path})`).join(", ")}.`,
      `Whenever the user asks about data not already present in DYNAMIC CALLER CONTEXT (such as incidents, notification integrations, status pages, monitor checks/latency, groups, team members, or profile), ALWAYS call \`fetch_app_endpoint\` first before answering.`,
      `If any endpoint returns monitor IDs/UUIDs (e.g. in integrations or incidents), resolve every UUID to its monitor name using \`monitorsSummary\` or \`fetch_app_endpoint("monitors")\` — never show raw UUIDs.`,
    ].join("\n"),
  );

  const tools: ToolDefinition[] = [
    {
      name: "fetch_app_endpoint",
      description: `Query a live configured endpoint for ${appCfg.displayName}. Available endpoints: ${endpoints.map((e) => `${e.name} (${e.description || e.path})`).join(", ")}`,
      parameters: {
        type: "object",
        properties: {
          endpointName: {
            type: "string",
            enum: endpoints.map((e) => e.name),
            description: "Configured endpoint name to query",
          },
        },
        required: ["endpointName"],
      },
    },
  ];

  const toolExecutor: ToolExecutor = async (name, args) => {
    if (name !== "fetch_app_endpoint") {
      throw new Error(`Unknown tool: ${name}`);
    }
    const targetName =
      typeof args.endpointName === "string" ? args.endpointName : "";
    const match = endpoints.find((e) => e.name === targetName);
    if (!match) {
      throw new Error(`Endpoint '${targetName}' is not configured.`);
    }
    const data = await fetchEndpointJson(baseUrl, match.path, bearerToken);
    const serialized = JSON.stringify(data);
    if (serialized.length > 15000) {
      return {
        truncated: true,
        preview: JSON.parse(serialized.slice(0, 15000) + "...") || serialized.slice(0, 15000),
      };
    }
    return data;
  };

  return {
    systemPrompt: promptParts.join("\n\n"),
    tools,
    toolExecutor,
  };
}
