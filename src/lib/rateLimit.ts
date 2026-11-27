interface RateEntry {
  timestamps: number[];
}

const store = new Map<string, RateEntry>();
let lastCleanup = Date.now();

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim();
  }
  return (
    req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-real-ip") ||
    "unknown"
  );
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs = 60_000,
): RateLimitResult {
  const now = Date.now();
  const windowStart = now - windowMs;

  if (now - lastCleanup > 5 * 60_000) {
    for (const [k, entry] of store.entries()) {
      const valid = entry.timestamps.filter((ts) => ts > windowStart);
      if (valid.length === 0) {
        store.delete(k);
      } else {
        entry.timestamps = valid;
      }
    }
    lastCleanup = now;
  }

  const entry = store.get(key) || { timestamps: [] };
  entry.timestamps = entry.timestamps.filter((ts) => ts > windowStart);

  if (entry.timestamps.length >= limit) {
    const oldest = entry.timestamps[0] || now;
    return {
      allowed: false,
      limit,
      remaining: 0,
      resetAt: oldest + windowMs,
    };
  }

  entry.timestamps.push(now);
  store.set(key, entry);

  const oldest = entry.timestamps[0] || now;
  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - entry.timestamps.length),
    resetAt: oldest + windowMs,
  };
}

export function rateLimitHeaders(res: RateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(res.limit),
    "X-RateLimit-Remaining": String(res.remaining),
    "X-RateLimit-Reset": String(Math.ceil(res.resetAt / 1000)),
  };
  if (!res.allowed) {
    headers["Retry-After"] = String(
      Math.max(1, Math.ceil((res.resetAt - Date.now()) / 1000)),
    );
  }
  return headers;
}
