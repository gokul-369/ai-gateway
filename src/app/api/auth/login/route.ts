import { NextResponse } from "next/server";
import { z } from "zod";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  verifyAdminCredentials,
} from "@/lib/auth";
import { checkRateLimit, getClientIp, rateLimitHeaders } from "@/lib/rateLimit";

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const authLimit = Number(process.env.RATE_LIMIT_AUTH_PER_MIN) || 10;
  const rl = checkRateLimit(`auth:${ip}`, authLimit, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many login attempts. Please wait a minute." },
      { status: 429, headers: rateLimitHeaders(rl) },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Email and password are required." },
      { status: 400 },
    );
  }

  const { email, password } = parsed.data;
  if (!verifyAdminCredentials(email, password)) {
    return NextResponse.json(
      { ok: false, error: "Invalid email or password." },
      { status: 401 },
    );
  }

  const token = createSessionToken(email.trim().toLowerCase());
  const res = NextResponse.json({
    ok: true,
    user: { email: email.trim().toLowerCase() },
  });

  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });

  return res;
}
