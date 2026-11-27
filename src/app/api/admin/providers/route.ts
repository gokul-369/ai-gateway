import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { gatewaySettings, providers } from "@/db/schema";
import { getAdminSessionFromRequest } from "@/lib/auth";
import { encryptSecret } from "@/lib/crypto";

const PatchGatewaySchema = z.object({
  settings: z
    .object({
      activeProviderId: z.string().min(1).optional(),
      fallbackOrder: z.array(z.string().min(1)).optional(),
      autoFallback: z.boolean().optional(),
      mockMode: z.boolean().optional(),
      rateLimitChatPerMin: z.number().int().min(1).max(1000).optional(),
      allowedOrigins: z.array(z.string().min(1)).optional(),
    })
    .optional(),
  provider: z
    .object({
      id: z.string().min(1),
      name: z.string().min(1).optional(),
      baseUrl: z.string().url().optional(),
      apiKey: z.string().optional(),
      clearApiKey: z.boolean().optional(),
      defaultModel: z.string().min(1).optional(),
      availableModels: z.array(z.string().min(1)).optional(),
      enabled: z.boolean().optional(),
      priority: z.number().int().min(0).optional(),
      timeoutMs: z.number().int().min(1000).max(120000).optional(),
      maxTokens: z.number().int().min(64).max(32768).optional(),
      temperature: z.number().min(0).max(2).optional(),
    })
    .optional(),
});

const CreateProviderSchema = z.object({
  id: z
    .string()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9-]+$/),
  type: z.enum(["gemini", "ollama", "openai-compat"]),
  name: z.string().min(1).max(80),
  baseUrl: z.string().url(),
  apiKey: z.string().optional(),
  defaultModel: z.string().min(1),
  availableModels: z.array(z.string().min(1)).optional(),
});

export async function PATCH(req: Request) {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = PatchGatewaySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid update payload", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const db = getDb();
  const now = Date.now();

  if (parsed.data.provider) {
    const p = parsed.data.provider;
    const existing = db
      .select()
      .from(providers)
      .where(eq(providers.id, p.id))
      .get();

    if (!existing) {
      return NextResponse.json(
        { error: `Provider '${p.id}' not found.` },
        { status: 404 },
      );
    }

    const updateValues: Partial<typeof providers.$inferInsert> = {
      updatedAt: now,
    };

    if (p.name !== undefined) updateValues.name = p.name;
    if (p.baseUrl !== undefined) updateValues.baseUrl = p.baseUrl;
    if (p.defaultModel !== undefined) updateValues.defaultModel = p.defaultModel;
    if (p.availableModels !== undefined) {
      updateValues.availableModelsJson = JSON.stringify(p.availableModels);
    }
    if (p.enabled !== undefined) updateValues.enabled = p.enabled;
    if (p.priority !== undefined) updateValues.priority = p.priority;
    if (p.timeoutMs !== undefined) updateValues.timeoutMs = p.timeoutMs;
    if (p.maxTokens !== undefined) updateValues.maxTokens = p.maxTokens;
    if (p.temperature !== undefined) updateValues.temperature = p.temperature;

    if (p.clearApiKey) {
      updateValues.apiKeyEncrypted = null;
    } else if (p.apiKey !== undefined && p.apiKey.trim() !== "") {
      updateValues.apiKeyEncrypted = encryptSecret(p.apiKey.trim());
    }

    db.update(providers)
      .set(updateValues)
      .where(eq(providers.id, p.id))
      .run();
  }

  if (parsed.data.settings) {
    const s = parsed.data.settings;
    const updateSettings: Partial<typeof gatewaySettings.$inferInsert> = {
      updatedAt: now,
    };

    if (s.activeProviderId !== undefined) {
      updateSettings.activeProviderId = s.activeProviderId;
    }
    if (s.fallbackOrder !== undefined) {
      updateSettings.fallbackOrderJson = JSON.stringify(s.fallbackOrder);
    }
    if (s.autoFallback !== undefined) {
      updateSettings.autoFallback = s.autoFallback;
    }
    if (s.mockMode !== undefined) {
      updateSettings.mockMode = s.mockMode;
    }
    if (s.rateLimitChatPerMin !== undefined) {
      updateSettings.rateLimitChatPerMin = s.rateLimitChatPerMin;
    }
    if (s.allowedOrigins !== undefined) {
      updateSettings.allowedOriginsJson = JSON.stringify(s.allowedOrigins);
    }

    db.update(gatewaySettings)
      .set(updateSettings)
      .where(eq(gatewaySettings.id, 1))
      .run();
  }

  return NextResponse.json({ ok: true });
}

export async function POST(req: Request) {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = CreateProviderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid provider payload", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const db = getDb();
  const data = parsed.data;
  const existing = db
    .select()
    .from(providers)
    .where(eq(providers.id, data.id))
    .get();
  if (existing) {
    return NextResponse.json(
      { error: `Provider ID '${data.id}' already exists.` },
      { status: 409 },
    );
  }

  const allCount = db.select().from(providers).all().length;
  const now = Date.now();

  db.insert(providers)
    .values({
      id: data.id,
      type: data.type,
      name: data.name,
      baseUrl: data.baseUrl,
      apiKeyEncrypted: data.apiKey?.trim()
        ? encryptSecret(data.apiKey.trim())
        : null,
      defaultModel: data.defaultModel,
      availableModelsJson: JSON.stringify(
        data.availableModels?.length ? data.availableModels : [data.defaultModel],
      ),
      enabled: true,
      priority: allCount,
      timeoutMs: 30000,
      maxTokens: 2048,
      temperature: 0.4,
      lastHealthStatus: "unknown",
      updatedAt: now,
    })
    .run();

  return NextResponse.json({ ok: true, id: data.id }, { status: 201 });
}
