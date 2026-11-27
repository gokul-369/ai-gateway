import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { appConfigs } from "@/db/schema";
import { getAdminSessionFromRequest } from "@/lib/auth";

const EndpointItemSchema = z.object({
  name: z.string().min(1).max(60),
  path: z.string().min(1).max(300),
  description: z.string().max(200).optional(),
});

const PatchAppSchema = z.object({
  slug: z.string().min(1).max(60).regex(/^[a-z0-9-]+$/),
  displayName: z.string().min(1).max(100).optional(),
  enabled: z.boolean().optional(),
  systemPrompt: z.string().min(10).max(16000).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxHistoryMessages: z.number().int().min(2).max(40).optional(),
  internalBaseUrl: z.string().url().nullable().optional(),
  contextEndpoints: z.array(EndpointItemSchema).optional(),
});

const CreateAppSchema = z.object({
  slug: z.string().min(2).max(60).regex(/^[a-z0-9-]+$/),
  displayName: z.string().min(1).max(100),
  systemPrompt: z.string().min(10).max(16000),
  temperature: z.number().min(0).max(2).optional().default(0.4),
  maxHistoryMessages: z.number().int().min(2).max(40).optional().default(12),
  internalBaseUrl: z.string().url().nullable().optional(),
  contextEndpoints: z.array(EndpointItemSchema).optional().default([]),
});

export async function PATCH(req: Request) {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = PatchAppSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid app config payload", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const db = getDb();
  const data = parsed.data;
  const existing = db
    .select()
    .from(appConfigs)
    .where(eq(appConfigs.slug, data.slug))
    .get();
  if (!existing) {
    return NextResponse.json(
      { error: `App '${data.slug}' not found.` },
      { status: 404 },
    );
  }

  db.update(appConfigs)
    .set({
      ...(data.displayName !== undefined
        ? { displayName: data.displayName }
        : {}),
      ...(data.enabled !== undefined ? { enabled: data.enabled } : {}),
      ...(data.systemPrompt !== undefined
        ? { systemPrompt: data.systemPrompt }
        : {}),
      ...(data.temperature !== undefined
        ? { temperature: data.temperature }
        : {}),
      ...(data.maxHistoryMessages !== undefined
        ? { maxHistoryMessages: data.maxHistoryMessages }
        : {}),
      ...(data.internalBaseUrl !== undefined
        ? { internalBaseUrl: data.internalBaseUrl }
        : {}),
      ...(data.contextEndpoints !== undefined
        ? { contextEndpointsJson: JSON.stringify(data.contextEndpoints) }
        : {}),
      updatedAt: Date.now(),
    })
    .where(eq(appConfigs.slug, data.slug))
    .run();

  return NextResponse.json({ ok: true });
}

export async function POST(req: Request) {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = CreateAppSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid new app payload", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const db = getDb();
  const data = parsed.data;
  const existing = db
    .select()
    .from(appConfigs)
    .where(eq(appConfigs.slug, data.slug))
    .get();
  if (existing) {
    return NextResponse.json(
      { error: `App '${data.slug}' already exists.` },
      { status: 409 },
    );
  }

  db.insert(appConfigs)
    .values({
      slug: data.slug,
      displayName: data.displayName,
      enabled: true,
      systemPrompt: data.systemPrompt,
      temperature: data.temperature,
      maxHistoryMessages: data.maxHistoryMessages,
      internalBaseUrl: data.internalBaseUrl || null,
      contextEndpointsJson: JSON.stringify(data.contextEndpoints),
      updatedAt: Date.now(),
    })
    .run();

  return NextResponse.json({ ok: true, slug: data.slug }, { status: 201 });
}

export async function DELETE(req: Request) {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const slug = searchParams.get("slug")?.trim();
  if (!slug) {
    return NextResponse.json({ error: "Missing slug" }, { status: 400 });
  }

  const db = getDb();
  db.delete(appConfigs).where(eq(appConfigs.slug, slug)).run();
  return NextResponse.json({ ok: true });
}
