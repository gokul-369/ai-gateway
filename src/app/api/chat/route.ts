import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { appConfigs, gatewaySettings, requestLogs } from "@/db/schema";
import { getAdminSessionFromRequest } from "@/lib/auth";
import { buildCorsHeaders, corsPreflightResponse } from "@/lib/cors";
import { checkRateLimit, getClientIp, rateLimitHeaders } from "@/lib/rateLimit";
import { buildDynamicAppContext } from "@/lib/apps/dynamicContext";
import { executeChatWithFallback } from "@/lib/providers/router";
import type { AppSlug, ChatMessage } from "@/lib/providers/types";

export const dynamic = "force-dynamic";

const ChatRequestSchema = z.object({
  app: z
    .string()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9-]+$/),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant", "system"]),
        content: z.string().min(1).max(16000),
      }),
    )
    .min(1)
    .max(40),
  stream: z.boolean().optional().default(false),
  context: z.record(z.unknown()).optional(),
  preferredProviderId: z.string().optional(),
  modelOverride: z.string().optional(),
});

function isTrustedGatewayKey(req: Request): boolean {
  const configured = process.env.GATEWAY_BFF_SECRET?.trim();
  if (!configured) return false;
  const provided = req.headers.get("x-gateway-key")?.trim();
  if (!provided) return false;
  const bufA = Buffer.from(configured, "utf8");
  const bufB = Buffer.from(provided, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractBearerToken(
  req: Request,
  context?: Record<string, unknown>,
): string | undefined {
  const auth = req.headers.get("authorization");
  if (auth && auth.startsWith("Bearer ")) {
    return auth.slice(7).trim();
  }
  const custom = req.headers.get("x-vigilens-token");
  if (custom?.trim()) return custom.trim();
  if (
    context &&
    typeof context.authToken === "string" &&
    context.authToken.trim()
  ) {
    return context.authToken.trim();
  }
  return undefined;
}

export function OPTIONS(req: Request) {
  return corsPreflightResponse(req);
}

export async function POST(req: Request) {
  const cors = buildCorsHeaders(req);

  try {
    const bodyRaw = await req.json().catch(() => null);
    const parsed = ChatRequestSchema.safeParse(bodyRaw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: "Invalid chat request payload",
          details: parsed.error.flatten(),
        },
        { status: 400, headers: cors },
      );
    }

    const { app, messages, stream, context, preferredProviderId, modelOverride } =
      parsed.data;

    const db = getDb();
    const settings = db
      .select()
      .from(gatewaySettings)
      .where(eq(gatewaySettings.id, 1))
      .get();
    const appCfg = db
      .select()
      .from(appConfigs)
      .where(eq(appConfigs.slug, app))
      .get();

    if (!appCfg || !appCfg.enabled) {
      return NextResponse.json(
        { ok: false, error: `App '${app}' is not configured or is disabled.` },
        { status: 403, headers: cors },
      );
    }

    const isAdmin = Boolean(getAdminSessionFromRequest(req));
    const isTrustedBff = isTrustedGatewayKey(req);

    const rateLimitMax = settings?.rateLimitChatPerMin || 30;
    const ip = getClientIp(req);
    const rl = isAdmin
      ? {
          allowed: true,
          limit: rateLimitMax,
          remaining: rateLimitMax,
          resetAt: Date.now() + 60_000,
        }
      : checkRateLimit(`chat:${app}:${ip}`, rateLimitMax, 60_000);
    const rlHeaders = rateLimitHeaders(rl);

    if (!rl.allowed) {
      return NextResponse.json(
        { ok: false, error: "Rate limit exceeded. Please try again shortly." },
        { status: 429, headers: { ...cors, ...rlHeaders } },
      );
    }

    const trimmedTurns = messages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .slice(-appCfg.maxHistoryMessages);

    const lastUserMsg =
      [...trimmedTurns].reverse().find((m) => m.role === "user")?.content || "";

    const requestMeta: Record<string, unknown> = {
      country: req.headers.get("cf-ipcountry") || null,
      userAgent: req.headers.get("user-agent")?.slice(0, 180) || null,
      currentPage:
        context && typeof context.currentPage === "string"
          ? context.currentPage
          : null,
      visitorName:
        context && typeof context.visitorName === "string"
          ? context.visitorName
          : null,
    };

    // Mock Mode: zero token spend, generic simulated response
    if (settings?.mockMode) {
      const started = Date.now();
      await new Promise((r) => setTimeout(r, 420));
      const latencyMs = Date.now() - started;

      const mockReply = `**Mock Mode Active** *(0 tokens used)*\n\nReceived prompt for **${appCfg.displayName}** (\`${app}\`): _"${lastUserMsg.slice(0, 140)}"_\n\n- Context keys received: \`${context ? Object.keys(context).join(", ") || "none" : "none"}\`\n- Configured endpoints: \`${JSON.parse(appCfg.contextEndpointsJson || "[]").length}\`\n\nToggle **Live AI** in [ai.gokul.ink](http://localhost:3005) when ready to query **${settings.activeProviderId}**.`;

      try {
        db.insert(requestLogs)
          .values({
            appSlug: app,
            userPrompt: lastUserMsg.slice(0, 1000),
            replyPreview: mockReply.slice(0, 2000),
            metaJson: JSON.stringify(requestMeta),
            providerId: "mock",
            model: "mock-simulator",
            status: "success",
            attemptsJson: JSON.stringify([
              {
                providerId: "mock",
                providerName: "Mock Simulator",
                model: "mock-simulator",
                ok: true,
                latencyMs,
              },
            ]),
            latencyMs,
            createdAt: Date.now(),
          })
          .run();
      } catch {
        // Non-critical telemetry
      }

      return NextResponse.json(
        {
          ok: true,
          app,
          reply: mockReply,
          meta: {
            providerId: "mock",
            providerName: "Mock Simulator",
            model: "mock-simulator",
            fallbackUsed: false,
            latencyMs,
          },
        },
        { headers: { ...cors, ...rlHeaders } },
      );
    }

    const bearerToken = extractBearerToken(req, context);
    const dynamicCtx = await buildDynamicAppContext({
      appCfg,
      callerContext: context,
      bearerToken,
    });

    const chatMessages: ChatMessage[] = [
      { role: "system", content: dynamicCtx.systemPrompt },
      ...trimmedTurns,
    ];

    const allowOverrides = isAdmin || isTrustedBff;

    const result = await executeChatWithFallback({
      app: app as AppSlug,
      userPrompt: lastUserMsg,
      requestMeta,
      messages: chatMessages,
      temperature: appCfg.temperature,
      tools: dynamicCtx.tools,
      toolExecutor: dynamicCtx.toolExecutor,
      preferredProviderId: allowOverrides ? preferredProviderId : undefined,
      modelOverride: allowOverrides ? modelOverride : undefined,
    });

    if (stream) {
      const encoder = new TextEncoder();
      const sseStream = new ReadableStream({
        start(controller) {
          const chunkEvent = (event: string, data: unknown) => {
            controller.enqueue(
              encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
            );
          };
          chunkEvent("delta", { text: result.reply });
          chunkEvent("done", {
            ok: true,
            app,
            reply: result.reply,
            meta: {
              providerId: result.providerId,
              providerName: result.providerName,
              model: result.model,
              fallbackUsed: result.fallbackUsed,
              latencyMs: result.latencyMs,
              toolsUsed: result.toolsUsed,
            },
          });
          controller.close();
        },
      });

      return new Response(sseStream, {
        status: 200,
        headers: {
          ...cors,
          ...rlHeaders,
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    return NextResponse.json(
      {
        ok: true,
        app,
        reply: result.reply,
        meta: {
          providerId: result.providerId,
          providerName: result.providerName,
          model: result.model,
          fallbackUsed: result.fallbackUsed,
          latencyMs: result.latencyMs,
          promptTokens: result.promptTokens,
          completionTokens: result.completionTokens,
          toolsUsed: result.toolsUsed,
          attempts: result.attempts,
        },
      },
      { headers: { ...cors, ...rlHeaders } },
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Chat execution failed",
      },
      { status: 502, headers: cors },
    );
  }
}
