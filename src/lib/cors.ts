import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { gatewaySettings } from "@/db/schema";

const FALLBACK_ORIGINS = [
  "https://gokul.ink",
  "https://www.gokul.ink",
  "https://vigilens.gokul.ink",
  "https://ai.gokul.ink",
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:3005",
];

export function getAllowedOrigins(): string[] {
  try {
    const db = getDb();
    const row = db
      .select()
      .from(gatewaySettings)
      .where(eq(gatewaySettings.id, 1))
      .get();
    if (row) {
      const parsed = JSON.parse(row.allowedOriginsJson) as string[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Fallback to env/defaults if DB is unavailable
  }

  if (process.env.ALLOWED_ORIGINS) {
    return process.env.ALLOWED_ORIGINS.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  return FALLBACK_ORIGINS;
}

export function isOriginAllowed(
  origin: string | null,
  allowedOrigins: string[],
): boolean {
  if (!origin) return false;
  if (allowedOrigins.includes("*")) return true;
  if (allowedOrigins.includes(origin)) return true;

  // Allow localhost in non-production environments for local testing
  if (
    process.env.NODE_ENV !== "production" &&
    (origin.startsWith("http://localhost:") ||
      origin.startsWith("http://127.0.0.1:"))
  ) {
    return true;
  }

  return false;
}

export function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin");
  const allowedOrigins = getAllowedOrigins();

  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-Vigilens-Token, X-Gateway-Key",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };

  if (origin && isOriginAllowed(origin, allowedOrigins)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
  }

  return headers;
}

export function corsPreflightResponse(req: Request): Response {
  return new Response(null, {
    status: 204,
    headers: buildCorsHeaders(req),
  });
}
