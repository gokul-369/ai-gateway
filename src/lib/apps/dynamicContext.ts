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

async function fetchEndpointJson(
  baseUrl: string,
  path: string,
  bearerToken?: string,
): Promise<unknown> {
  const cleanBase = baseUrl.replace(/\/+$/, "");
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

    return await res.json();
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

  // If endpoints are configured, fetch live snapshot (when bearerToken is present or public)
  // and also expose a generic tool so tool-capable models can query specific endpoints on demand.
  const fetchedEntries = await Promise.all(
    endpoints.map(async (ep) => {
      try {
        const data = await fetchEndpointJson(baseUrl, ep.path, bearerToken);
        return [ep.name, data] as const;
      } catch (err) {
        return [
          ep.name,
          { error: err instanceof Error ? err.message : "Fetch failed" },
        ] as const;
      }
    }),
  );

  const snapshot = Object.fromEntries(fetchedEntries);
  promptParts.push(
    `LIVE APP TELEMETRY (${appCfg.slug}, fetched at ${new Date().toISOString()}):\n${JSON.stringify(snapshot).slice(0, 12000)}`,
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
    return fetchEndpointJson(baseUrl, match.path, bearerToken);
  };

  return {
    systemPrompt: promptParts.join("\n\n"),
    tools,
    toolExecutor,
  };
}
