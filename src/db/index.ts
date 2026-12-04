import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { eq } from "drizzle-orm";
import * as schema from "./schema";
import { decryptSecret, encryptSecret } from "@/lib/crypto";

const DEFAULT_DB_PATH = "./data/ai-gateway.db";

const PORTFOLIO_DEFAULT_PROMPT = `You are Gokul's AI Portfolio Assistant on gokul.ink.
Answer visitor questions clearly and concisely using the dynamic portfolio context provided in this request.
- Use pure Markdown formatting ONLY (use backticks \`like this\` for tech/skills; NEVER output raw HTML tags like <code>).
- Keep answers concise, scannable, and well-structured with bullet points.
- Always include clickable inline Markdown links and end with a single-line **Sources:** footer using the URLs from \`availableRoutes\` in context (for example: **Sources:** [Experience](/#/experience) · [Projects](/#/projects) · [VigiLens](https://vigilens.gokul.ink)).
- Never invent facts or URLs not present in the provided context.`;

const VIGILENS_DEFAULT_PROMPT = `You are VigiLens AI, the observability copilot inside vigilens.gokul.ink.
You help engineers inspect live endpoint monitors, uptime status, SSL health, latency, notification integrations, status pages, and active or recent incidents.
- Ground every status claim, monitor name, URL, response time, integration, and incident ID/stage strictly in the live VigiLens telemetry context or \`fetch_app_endpoint\` tool results.
- Whenever the user asks about something not in the current screen context (like integrations, incidents, status pages, monitor checks, groups, members, or profile), call \`fetch_app_endpoint\` on demand to retrieve it.
- NEVER show raw monitor UUIDs (such as \`18a7372a-...\`) to the user. Always resolve every monitor ID to its human-readable monitor name (using \`monitorsSummary\` or \`fetch_app_endpoint("monitors")\`) and link it as \`[Monitor Name](/monitors/<id>)\`.
- Use clean, scannable Markdown with concise bullet points, bold labels, and status codes in backticks (e.g. \`UP\`, \`DOWN\`, \`PAUSED\`, \`VALID\`).
- Include clickable internal Markdown links to relevant VigiLens pages (\`/dashboard\`, \`/monitors\`, \`/monitors/<id>\`, \`/incidents\`, \`/integrations\`, \`/status-pages\`, \`/settings\`) and end every response with a single-line **Sources:** footer listing the pages or APIs used (for example: **Sources:** [Integrations](/integrations) · [Monitors](/monitors)).
- Never invent monitor statuses, timestamps, or root causes. If authenticated access is missing or an endpoint errors, explain clearly what is needed.
- Prioritize actionable clarity: highlight DOWN monitors, active INVESTIGATING/IDENTIFIED incidents, and SSL expiry/errors first.`;

const VIGILENS_DEFAULT_ENDPOINTS = [
  {
    name: "monitors",
    path: "/api/monitors/list?all=true",
    description: "Fetch all endpoint monitors, URLs, statuses, SSL status, and check intervals",
  },
  {
    name: "incidents",
    path: "/api/incidents",
    description: "Fetch active and recent incidents, stages, severities, and affected monitors",
  },
  {
    name: "integrations",
    path: "/api/integrations",
    description: "Fetch configured notification integrations (Slack, Discord, Email, WhatsApp, Webhooks)",
  },
  {
    name: "statusPages",
    path: "/api/status-pages",
    description: "Fetch public status pages, slugs, and linked monitors",
  },
  {
    name: "monitorChecks",
    path: "/api/monitorChecks?interval=86400000",
    description: "Fetch 24h monitor check history and response times for latency/P95 analysis",
  },
  {
    name: "groups",
    path: "/api/organization/groups",
    description: "Fetch monitor groups and team organization structure",
  },
  {
    name: "members",
    path: "/api/organization/members",
    description: "Fetch organization team members and roles",
  },
  {
    name: "profile",
    path: "/api/auth/me",
    description: "Fetch current authenticated user profile, workspaces, and default settings",
  },
];

function initSchema(sqlite: Database.Database) {
  sqlite.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS providers (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      api_key_encrypted TEXT,
      default_model TEXT NOT NULL,
      available_models_json TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 0,
      timeout_ms INTEGER NOT NULL DEFAULT 30000,
      max_tokens INTEGER NOT NULL DEFAULT 2048,
      temperature REAL NOT NULL DEFAULT 0.4,
      last_health_status TEXT DEFAULT 'unknown',
      last_checked_at INTEGER,
      last_error TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS gateway_settings (
      id INTEGER PRIMARY KEY,
      active_provider_id TEXT NOT NULL,
      fallback_order_json TEXT NOT NULL DEFAULT '[]',
      auto_fallback INTEGER NOT NULL DEFAULT 1,
      mock_mode INTEGER NOT NULL DEFAULT 0,
      rate_limit_chat_per_min INTEGER NOT NULL DEFAULT 30,
      allowed_origins_json TEXT NOT NULL DEFAULT '[]',
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_configs (
      slug TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      system_prompt TEXT NOT NULL,
      temperature REAL NOT NULL DEFAULT 0.4,
      max_history_messages INTEGER NOT NULL DEFAULT 12,
      internal_base_url TEXT,
      context_endpoints_json TEXT NOT NULL DEFAULT '[]',
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS request_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      app_slug TEXT NOT NULL,
      user_prompt TEXT,
      reply_preview TEXT,
      meta_json TEXT,
      provider_id TEXT NOT NULL,
      model TEXT NOT NULL,
      status TEXT NOT NULL,
      attempts_json TEXT NOT NULL DEFAULT '[]',
      latency_ms INTEGER NOT NULL,
      prompt_tokens INTEGER,
      completion_tokens INTEGER,
      error_message TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_request_logs_created_at ON request_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_request_logs_app_slug ON request_logs(app_slug);
  `);

  // Safe migrations for existing SQLite databases
  const settingsCols = sqlite
    .prepare("PRAGMA table_info(gateway_settings)")
    .all() as Array<{ name: string }>;
  if (!settingsCols.some((c) => c.name === "mock_mode")) {
    sqlite.exec(
      "ALTER TABLE gateway_settings ADD COLUMN mock_mode INTEGER NOT NULL DEFAULT 0",
    );
  }

  const appCols = sqlite
    .prepare("PRAGMA table_info(app_configs)")
    .all() as Array<{ name: string }>;
  if (!appCols.some((c) => c.name === "internal_base_url")) {
    sqlite.exec("ALTER TABLE app_configs ADD COLUMN internal_base_url TEXT");
    if (appCols.some((c) => c.name === "vigilens_internal_url")) {
      sqlite.exec(
        "UPDATE app_configs SET internal_base_url = vigilens_internal_url WHERE internal_base_url IS NULL",
      );
    }
  }
  if (!appCols.some((c) => c.name === "context_endpoints_json")) {
    sqlite.exec(
      "ALTER TABLE app_configs ADD COLUMN context_endpoints_json TEXT NOT NULL DEFAULT '[]'",
    );
    sqlite
      .prepare(
        "UPDATE app_configs SET context_endpoints_json = ? WHERE slug = ?",
      )
      .run(JSON.stringify(VIGILENS_DEFAULT_ENDPOINTS), "vigilens");
  }

  // Upgrade existing vigilens installations that only have the initial 2 endpoints
  const vigilensRow = sqlite
    .prepare(
      "SELECT system_prompt, context_endpoints_json FROM app_configs WHERE slug = ?",
    )
    .get("vigilens") as
    | { system_prompt?: string; context_endpoints_json?: string }
    | undefined;
  if (
    vigilensRow?.system_prompt &&
    !vigilensRow.system_prompt.includes("**Sources:**")
  ) {
    sqlite
      .prepare("UPDATE app_configs SET system_prompt = ? WHERE slug = ?")
      .run(VIGILENS_DEFAULT_PROMPT, "vigilens");
  }
  if (vigilensRow?.context_endpoints_json) {
    try {
      const existing = JSON.parse(vigilensRow.context_endpoints_json);
      if (
        Array.isArray(existing) &&
        !existing.some(
          (e: { name?: string }) => e && e.name === "integrations",
        )
      ) {
        sqlite
          .prepare(
            "UPDATE app_configs SET context_endpoints_json = ? WHERE slug = ?",
          )
          .run(JSON.stringify(VIGILENS_DEFAULT_ENDPOINTS), "vigilens");
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  const logCols = sqlite
    .prepare("PRAGMA table_info(request_logs)")
    .all() as Array<{ name: string }>;
  if (!logCols.some((c) => c.name === "user_prompt")) {
    sqlite.exec("ALTER TABLE request_logs ADD COLUMN user_prompt TEXT");
  }
  if (!logCols.some((c) => c.name === "reply_preview")) {
    sqlite.exec("ALTER TABLE request_logs ADD COLUMN reply_preview TEXT");
  }
  if (!logCols.some((c) => c.name === "meta_json")) {
    sqlite.exec("ALTER TABLE request_logs ADD COLUMN meta_json TEXT");
  }
}

function seedDefaults(db: ReturnType<typeof drizzle<typeof schema>>) {
  const now = Date.now();

  const existingProviders = db.select().from(schema.providers).all();
  if (existingProviders.length > 0) {
    const envGeminiKey = process.env.GEMINI_API_KEY?.trim();
    const geminiRow = existingProviders.find((p) => p.id === "gemini");
    if (geminiRow) {
      const updates: Partial<typeof schema.providers.$inferInsert> = {};
      if (
        envGeminiKey &&
        (!geminiRow.apiKeyEncrypted || !decryptSecret(geminiRow.apiKeyEncrypted))
      ) {
        updates.apiKeyEncrypted = encryptSecret(envGeminiKey);
      }
      if (geminiRow.defaultModel === "gemini-2.5-flash") {
        updates.defaultModel =
          process.env.GEMINI_DEFAULT_MODEL?.trim() || "gemini-3.5-flash-lite";
      }
      try {
        const models = JSON.parse(geminiRow.availableModelsJson) as string[];
        if (Array.isArray(models) && !models.includes("gemini-3.5-flash-lite")) {
          updates.availableModelsJson = JSON.stringify([
            "gemini-3.5-flash-lite",
            ...models.filter((m) => m !== "gemini-2.5-flash"),
          ]);
        }
      } catch {
        // Ignore malformed JSON
      }
      if (Object.keys(updates).length > 0) {
        updates.updatedAt = now;
        db.update(schema.providers)
          .set(updates)
          .where(eq(schema.providers.id, "gemini"))
          .run();
      }
    }
  }
  if (existingProviders.length === 0) {
    const geminiKey = process.env.GEMINI_API_KEY?.trim() || "";

    db.insert(schema.providers)
      .values([
        {
          id: "gemini",
          type: "gemini",
          name: "Gemini Free Tier API",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta",
          apiKeyEncrypted: geminiKey ? encryptSecret(geminiKey) : null,
          defaultModel:
            process.env.GEMINI_DEFAULT_MODEL?.trim() || "gemini-3.5-flash-lite",
          availableModelsJson: JSON.stringify([
            "gemini-3.5-flash-lite",
            "gemini-flash-lite-latest",
            "gemini-3.1-flash-lite",
            "gemini-3-flash-preview",
            "gemini-flash-latest",
          ]),
          enabled: true,
          priority: 0,
          timeoutMs: 30000,
          maxTokens: 2048,
          temperature: 0.4,
          lastHealthStatus: "unknown",
          updatedAt: now,
        },
        {
          id: "ollama",
          type: "ollama",
          name: "Ollama on VPS",
          baseUrl:
            process.env.OLLAMA_BASE_URL?.trim() || "http://ollama:11434",
          apiKeyEncrypted: null,
          defaultModel:
            process.env.OLLAMA_DEFAULT_MODEL?.trim() || "llama3.2:3b",
          availableModelsJson: JSON.stringify([
            "llama3.2:3b",
            "qwen2.5:1.5b",
            "llama3.2:1b",
            "qwen2.5:3b",
          ]),
          enabled: true,
          priority: 1,
          timeoutMs: 45000,
          maxTokens: 2048,
          temperature: 0.4,
          lastHealthStatus: "unknown",
          updatedAt: now,
        },
      ])
      .run();
  }

  const existingSettings = db
    .select()
    .from(schema.gatewaySettings)
    .all();
  if (existingSettings.length === 0) {
    const allowedOrigins = (
      process.env.ALLOWED_ORIGINS ||
      "https://gokul.ink,https://www.gokul.ink,https://vigilens.gokul.ink,https://ai.gokul.ink,http://localhost:5173,http://localhost:3000"
    )
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const rateLimit = Number(process.env.RATE_LIMIT_CHAT_PER_MIN) || 30;

    db.insert(schema.gatewaySettings)
      .values({
        id: 1,
        activeProviderId: "gemini",
        fallbackOrderJson: JSON.stringify(["ollama"]),
        autoFallback: true,
        rateLimitChatPerMin: rateLimit,
        allowedOriginsJson: JSON.stringify(allowedOrigins),
        updatedAt: now,
      })
      .run();
  }

  const existingApps = db.select().from(schema.appConfigs).all();
  if (existingApps.length === 0) {
    db.insert(schema.appConfigs)
      .values([
        {
          slug: "portfolio",
          displayName: "Portfolio (gokul.ink)",
          enabled: true,
          systemPrompt: PORTFOLIO_DEFAULT_PROMPT,
          temperature: 0.4,
          maxHistoryMessages: 12,
          internalBaseUrl: null,
          contextEndpointsJson: "[]",
          updatedAt: now,
        },
        {
          slug: "vigilens",
          displayName: "VigiLens (vigilens.gokul.ink)",
          enabled: true,
          systemPrompt: VIGILENS_DEFAULT_PROMPT,
          temperature: 0.2,
          maxHistoryMessages: 12,
          internalBaseUrl:
            process.env.VIGILENS_INTERNAL_URL?.trim() || "http://vigilens:3000",
          contextEndpointsJson: JSON.stringify(VIGILENS_DEFAULT_ENDPOINTS),
          updatedAt: now,
        },
      ])
      .run();
  }
}

type GlobalDbCache = {
  sqlite?: Database.Database;
  db?: ReturnType<typeof drizzle<typeof schema>>;
};

const globalForDb = globalThis as unknown as GlobalDbCache;

function createDatabase() {
  const rawDbPath = process.env.DATABASE_PATH || DEFAULT_DB_PATH;
  const dbPath = path.isAbsolute(rawDbPath)
    ? rawDbPath
    : path.join(process.cwd(), "data", path.basename(rawDbPath));
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const sqlite = new Database(dbPath);
  initSchema(sqlite);
  const db = drizzle(sqlite, { schema });
  seedDefaults(db);
  pruneOldRequestLogs(sqlite, true);

  return { sqlite, db };
}

const LOG_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
let lastPrunedAt = 0;

/**
 * Deletes request logs older than 7 days. Throttled to run at most once per
 * hour unless `force` is true (e.g. on database startup).
 */
export function pruneOldRequestLogs(
  sqliteInstance?: Database.Database,
  force = false,
) {
  const now = Date.now();
  if (!force && now - lastPrunedAt < PRUNE_INTERVAL_MS) {
    return;
  }
  try {
    const sqlite = sqliteInstance ?? getSqlite();
    const cutoff = now - LOG_RETENTION_MS;
    sqlite.prepare("DELETE FROM request_logs WHERE created_at < ?").run(cutoff);
    lastPrunedAt = now;
  } catch {
    // Non-critical retention cleanup
  }
}

export function getDb() {
  if (!globalForDb.db || !globalForDb.sqlite) {
    const created = createDatabase();
    globalForDb.sqlite = created.sqlite;
    globalForDb.db = created.db;
  }
  return globalForDb.db;
}

export function getSqlite() {
  if (!globalForDb.sqlite) {
    getDb();
  }
  return globalForDb.sqlite!;
}
