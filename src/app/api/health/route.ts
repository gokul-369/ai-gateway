import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, getSqlite } from "@/db";
import { gatewaySettings, providers } from "@/db/schema";
import { buildCorsHeaders, corsPreflightResponse } from "@/lib/cors";

export const dynamic = "force-dynamic";

export function OPTIONS(req: Request) {
  return corsPreflightResponse(req);
}

export function GET(req: Request) {
  const cors = buildCorsHeaders(req);
  try {
    const sqlite = getSqlite();
    sqlite.prepare("SELECT 1").get();

    const db = getDb();
    const settings = db
      .select()
      .from(gatewaySettings)
      .where(eq(gatewaySettings.id, 1))
      .get();
    const allProviders = db.select().from(providers).all();

    return NextResponse.json(
      {
        status: "ok",
        service: "ai-gateway",
        timestamp: new Date().toISOString(),
        activeProviderId: settings?.activeProviderId || "gemini",
        autoFallback: settings?.autoFallback ?? true,
        providers: allProviders.map((p) => ({
          id: p.id,
          type: p.type,
          enabled: p.enabled,
          model: p.defaultModel,
          health: p.lastHealthStatus || "unknown",
        })),
      },
      { headers: cors },
    );
  } catch (err) {
    return NextResponse.json(
      {
        status: "error",
        error: err instanceof Error ? err.message : "Database check failed",
      },
      { status: 503, headers: cors },
    );
  }
}
