import { NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/auth";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
  return NextResponse.json({
    authenticated: true,
    user: { email: session.email },
  });
}
