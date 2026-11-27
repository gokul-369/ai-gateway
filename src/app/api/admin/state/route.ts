import { NextResponse } from "next/server";
import { asc, desc, eq } from "drizzle-orm";
import { getDb, pruneOldRequestLogs } from "@/db";
import {
  appConfigs,
  gatewaySettings,
  providers,
  requestLogs,
} from "@/db/schema";
import { getAdminSessionFromRequest } from "@/lib/auth";
import { decryptSecret, maskSecret } from "@/lib/crypto";
import { parseContextEndpoints } from "@/lib/apps/dynamicContext";

export const dynamic = "force-dynamic";

function parseJsonArray<T>(raw: string, fallback: T[]): T[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

export function GET(req: Request) {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = getDb();
  pruneOldRequestLogs();
  const providerRows = db
    .select()
    .from(providers)
    .orderBy(asc(providers.priority))
    .all();
  const settingsRow = db
    .select()
    .from(gatewaySettings)
    .where(eq(gatewaySettings.id, 1))
    .get();
  const appRows = db.select().from(appConfigs).all();
  const logRows = db
    .select()
    .from(requestLogs)
    .orderBy(desc(requestLogs.createdAt))
    .limit(100)
    .all();

  const totalRequests = logRows.length;
  const fallbackCount = logRows.filter(
    (l) => l.status === "fallback_success",
  ).length;
  const errorCount = logRows.filter((l) => l.status === "error").length;
  const avgLatencyMs =
    totalRequests > 0
      ? Math.round(
          logRows.reduce((sum, l) => sum + l.latencyMs, 0) / totalRequests,
        )
      : 0;

  return NextResponse.json({
    user: { email: session.email },
    providers: providerRows.map((p) => {
      const plainKey = decryptSecret(p.apiKeyEncrypted);
      return {
        id: p.id,
        type: p.type,
        name: p.name,
        baseUrl: p.baseUrl,
        hasApiKey: Boolean(plainKey),
        apiKeyMasked: maskSecret(plainKey),
        defaultModel: p.defaultModel,
        availableModels: parseJsonArray<string>(p.availableModelsJson, []),
        enabled: p.enabled,
        priority: p.priority,
        timeoutMs: p.timeoutMs,
        maxTokens: p.maxTokens,
        temperature: p.temperature,
        lastHealthStatus: p.lastHealthStatus || "unknown",
        lastCheckedAt: p.lastCheckedAt,
        lastError: p.lastError,
        updatedAt: p.updatedAt,
      };
    }),
    settings: settingsRow
      ? {
          activeProviderId: settingsRow.activeProviderId,
          fallbackOrder: parseJsonArray<string>(
            settingsRow.fallbackOrderJson,
            [],
          ),
          autoFallback: settingsRow.autoFallback,
          mockMode: settingsRow.mockMode,
          rateLimitChatPerMin: settingsRow.rateLimitChatPerMin,
          allowedOrigins: parseJsonArray<string>(
            settingsRow.allowedOriginsJson,
            [],
          ),
          updatedAt: settingsRow.updatedAt,
        }
      : null,
    apps: appRows.map((a) => ({
      slug: a.slug,
      displayName: a.displayName,
      enabled: a.enabled,
      systemPrompt: a.systemPrompt,
      temperature: a.temperature,
      maxHistoryMessages: a.maxHistoryMessages,
      internalBaseUrl: a.internalBaseUrl,
      contextEndpoints: parseContextEndpoints(a.contextEndpointsJson),
      updatedAt: a.updatedAt,
    })),
    logs: logRows.map((l) => {
      let meta: Record<string, unknown> | null = null;
      if (l.metaJson) {
        try {
          meta = JSON.parse(l.metaJson) as Record<string, unknown>;
        } catch {
          meta = null;
        }
      }
      return {
        ...l,
        meta,
        attempts: parseJsonArray(l.attemptsJson, []),
      };
    }),
    stats: {
      recentTotal: totalRequests,
      fallbackCount,
      errorCount,
      avgLatencyMs,
    },
  });
}
