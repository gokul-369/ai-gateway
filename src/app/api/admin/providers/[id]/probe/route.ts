import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { providers } from "@/db/schema";
import { getAdminSessionFromRequest } from "@/lib/auth";
import { probeAndDiscoverModels } from "@/lib/providers/adapters";
import { resolveProviderRow } from "@/lib/providers/router";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const db = getDb();
  const row = db.select().from(providers).where(eq(providers.id, id)).get();
  if (!row) {
    return NextResponse.json(
      { error: `Provider '${id}' not found.` },
      { status: 404 },
    );
  }

  const resolved = resolveProviderRow(row);
  const probe = await probeAndDiscoverModels(resolved);
  const now = Date.now();

  db.update(providers)
    .set({
      lastHealthStatus: probe.ok ? "healthy" : "down",
      lastCheckedAt: now,
      lastError: probe.error ? probe.error.slice(0, 500) : null,
      ...(probe.ok && probe.models.length
        ? { availableModelsJson: JSON.stringify(probe.models) }
        : {}),
      updatedAt: now,
    })
    .where(eq(providers.id, id))
    .run();

  return NextResponse.json({
    ok: probe.ok,
    latencyMs: probe.latencyMs,
    models: probe.models,
    error: probe.error || null,
  });
}
