"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cpu,
  Globe,
  KeyRound,
  Layers,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Send,
  Server,
  Shield,
  Sparkles,
  Terminal,
  Zap,
  AlertTriangle,
} from "lucide-react";
import { AIBrandMark } from "@/components/AIBrandMark";

type ProviderType = "gemini" | "ollama" | "openai-compat";

interface ProviderItem {
  id: string;
  type: ProviderType;
  name: string;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  defaultModel: string;
  availableModels: string[];
  enabled: boolean;
  priority: number;
  timeoutMs: number;
  maxTokens: number;
  temperature: number;
  lastHealthStatus: string;
  lastCheckedAt: number | null;
  lastError: string | null;
}

interface GatewaySettingsItem {
  activeProviderId: string;
  fallbackOrder: string[];
  autoFallback: boolean;
  mockMode: boolean;
  rateLimitChatPerMin: number;
  allowedOrigins: string[];
}

interface ContextEndpointItem {
  name: string;
  path: string;
  description?: string;
}

interface AppConfigItem {
  slug: string;
  displayName: string;
  enabled: boolean;
  systemPrompt: string;
  temperature: number;
  maxHistoryMessages: number;
  internalBaseUrl: string | null;
  contextEndpoints: ContextEndpointItem[];
}

interface RequestLogItem {
  id: number;
  appSlug: string;
  userPrompt: string | null;
  replyPreview: string | null;
  meta: {
    country?: string | null;
    userAgent?: string | null;
    currentPage?: string | null;
    visitorName?: string | null;
  } | null;
  providerId: string;
  model: string;
  status: string;
  attempts: Array<{
    providerId: string;
    providerName: string;
    model: string;
    ok: boolean;
    latencyMs: number;
    error?: string;
  }>;
  latencyMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
  errorMessage: string | null;
  createdAt: number;
}

interface AdminStatePayload {
  user: { email: string };
  providers: ProviderItem[];
  settings: GatewaySettingsItem;
  apps: AppConfigItem[];
  logs: RequestLogItem[];
  stats: {
    recentTotal: number;
    fallbackCount: number;
    errorCount: number;
    avgLatencyMs: number;
  };
}

type TabId = "providers" | "apps" | "playground" | "security";

function healthBadge(status: string) {
  switch (status) {
    case "healthy":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
    case "down":
      return "border-rose-500/30 bg-rose-500/10 text-rose-300";
    default:
      return "border-slate-700 bg-slate-800/70 text-slate-300";
  }
}

export default function AdminDashboard({
  initialEmail,
}: {
  initialEmail: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabId>("providers");
  const [data, setData] = useState<AdminStatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Editable provider drafts keyed by provider id
  const [providerDrafts, setProviderDrafts] = useState<
    Record<
      string,
      {
        name: string;
        baseUrl: string;
        apiKey: string;
        defaultModel: string;
        customModel: string;
        enabled: boolean;
        timeoutMs: number;
        maxTokens: number;
        temperature: number;
      }
    >
  >({});

  // Editable app drafts keyed by slug
  const [appDrafts, setAppDrafts] = useState<
    Record<
      string,
      {
        displayName: string;
        enabled: boolean;
        systemPrompt: string;
        temperature: number;
        maxHistoryMessages: number;
        internalBaseUrl: string;
        contextEndpointsText: string;
      }
    >
  >({});

  // New app form
  const [showAddApp, setShowAddApp] = useState(false);
  const [newApp, setNewApp] = useState({
    slug: "",
    displayName: "",
    systemPrompt:
      "You are a helpful AI assistant. Ground all answers in the provided context.",
    internalBaseUrl: "",
  });

  // Security settings draft
  const [rateLimitDraft, setRateLimitDraft] = useState(30);
  const [originsDraft, setOriginsDraft] = useState("");

  // New custom provider form
  const [showAddProvider, setShowAddProvider] = useState(false);
  const [newProvider, setNewProvider] = useState({
    id: "",
    type: "openai-compat" as ProviderType,
    name: "",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKey: "",
    defaultModel: "meta-llama/llama-3.3-70b-instruct:free",
  });

  // Busy flags
  const [savingId, setSavingId] = useState<string | null>(null);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [selectedLog, setSelectedLog] = useState<RequestLogItem | null>(null);

  // Playground state
  const [playApp, setPlayApp] = useState<string>("portfolio");
  const [playProvider, setPlayProvider] = useState<string>("");
  const [playVigilensToken, setPlayVigilensToken] = useState("");
  const [playPrompt, setPlayPrompt] = useState(
    "Who is Gokul and what has he worked on recently?",
  );
  const [playLoading, setPlayLoading] = useState(false);
  const [playResult, setPlayResult] = useState<{
    reply?: string;
    error?: string;
    meta?: Record<string, unknown>;
  } | null>(null);

  const showToast = useCallback((type: "ok" | "err", text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  }, []);

  const applyPayload = useCallback((json: AdminStatePayload) => {
    setData(json);

    const pDrafts: typeof providerDrafts = {};
    for (const p of json.providers) {
      pDrafts[p.id] = {
        name: p.name,
        baseUrl: p.baseUrl,
        apiKey: "",
        defaultModel: p.defaultModel,
        customModel: "",
        enabled: p.enabled,
        timeoutMs: p.timeoutMs,
        maxTokens: p.maxTokens,
        temperature: p.temperature,
      };
    }
    setProviderDrafts(pDrafts);

    const aDrafts: typeof appDrafts = {};
    for (const a of json.apps) {
      aDrafts[a.slug] = {
        displayName: a.displayName,
        enabled: a.enabled,
        systemPrompt: a.systemPrompt,
        temperature: a.temperature,
        maxHistoryMessages: a.maxHistoryMessages,
        internalBaseUrl: a.internalBaseUrl || "",
        contextEndpointsText: JSON.stringify(a.contextEndpoints || [], null, 2),
      };
    }
    setAppDrafts(aDrafts);

    if (json.settings) {
      setRateLimitDraft(json.settings.rateLimitChatPerMin);
      setOriginsDraft(json.settings.allowedOrigins.join("\n"));
    }
  }, []);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/state", { cache: "no-store" });
      if (res.status === 401) {
        router.replace("/login");
        return;
      }
      const json = (await res.json()) as AdminStatePayload;
      applyPayload(json);
    } catch {
      showToast("err", "Failed to load gateway state.");
    } finally {
      setLoading(false);
    }
  }, [applyPayload, router, showToast]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/state", { cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) {
          router.replace("/login");
          return null;
        }
        return (await res.json()) as AdminStatePayload;
      })
      .then((json) => {
        if (!cancelled && json) {
          applyPayload(json);
        }
      })
      .catch(() => {
        if (!cancelled) showToast("err", "Failed to load gateway state.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applyPayload, router, showToast]);

  const activeProvider = useMemo(
    () =>
      data?.providers.find((p) => p.id === data.settings.activeProviderId) ||
      null,
    [data],
  );

  const orderedFallbacks = useMemo(() => {
    if (!data) return [];
    const activeId = data.settings.activeProviderId;
    const allIds = data.providers.map((p) => p.id);
    const configured = data.settings.fallbackOrder.filter(
      (id) => id !== activeId && allIds.includes(id),
    );
    const remaining = allIds.filter(
      (id) => id !== activeId && !configured.includes(id),
    );
    return [...configured, ...remaining]
      .map((id) => data.providers.find((p) => p.id === id)!)
      .filter(Boolean);
  }, [data]);

  async function switchPrimaryProvider(providerId: string) {
    if (!data) return;
    setSavingId("primary");
    try {
      const nextFallback = data.providers
        .map((p) => p.id)
        .filter((id) => id !== providerId);
      const res = await fetch("/api/admin/providers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settings: {
            activeProviderId: providerId,
            fallbackOrder: nextFallback,
          },
        }),
      });
      if (!res.ok) throw new Error("Failed to switch primary provider");
      showToast("ok", `Switched primary provider to ${providerId}.`);
      await loadState();
    } catch (err) {
      showToast(
        "err",
        err instanceof Error ? err.message : "Failed to switch primary.",
      );
    } finally {
      setSavingId(null);
    }
  }

  async function toggleAutoFallback(nextValue: boolean) {
    setSavingId("autofallback");
    try {
      const res = await fetch("/api/admin/providers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: { autoFallback: nextValue } }),
      });
      if (!res.ok) throw new Error("Failed to update auto-fallback");
      showToast(
        "ok",
        `Automatic fallback ${nextValue ? "enabled" : "disabled"}.`,
      );
      await loadState();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Update failed.");
    } finally {
      setSavingId(null);
    }
  }

  async function toggleMockMode(nextValue: boolean) {
    setSavingId("mockmode");
    try {
      const res = await fetch("/api/admin/providers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: { mockMode: nextValue } }),
      });
      if (!res.ok) throw new Error("Failed to update mock mode");
      showToast(
        "ok",
        `Mock Mode ${nextValue ? "enabled (0 tokens used)" : "disabled (live AI active)"}.`,
      );
      await loadState();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Update failed.");
    } finally {
      setSavingId(null);
    }
  }

  async function moveFallback(index: number, direction: -1 | 1) {
    const ids = orderedFallbacks.map((p) => p.id);
    const target = index + direction;
    if (target < 0 || target >= ids.length) return;
    const copy = [...ids];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);

    setSavingId("fallback-order");
    try {
      const res = await fetch("/api/admin/providers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: { fallbackOrder: copy } }),
      });
      if (!res.ok) throw new Error("Failed to reorder fallback chain");
      showToast("ok", "Updated fallback chain order.");
      await loadState();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Reorder failed.");
    } finally {
      setSavingId(null);
    }
  }

  async function saveProvider(providerId: string) {
    const draft = providerDrafts[providerId];
    const existing = data?.providers.find((p) => p.id === providerId);
    if (!draft || !existing) return;

    const chosenModel =
      draft.customModel.trim() || draft.defaultModel.trim() || existing.defaultModel;
    const mergedModels = Array.from(
      new Set([chosenModel, ...existing.availableModels]),
    );

    setSavingId(providerId);
    try {
      const res = await fetch("/api/admin/providers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: {
            id: providerId,
            name: draft.name,
            baseUrl: draft.baseUrl,
            ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
            defaultModel: chosenModel,
            availableModels: mergedModels,
            enabled: draft.enabled,
            timeoutMs: Number(draft.timeoutMs),
            maxTokens: Number(draft.maxTokens),
            temperature: Number(draft.temperature),
          },
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to save provider");
      showToast("ok", `Saved ${draft.name} settings.`);
      await loadState();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSavingId(null);
    }
  }

  async function probeProvider(providerId: string) {
    setProbingId(providerId);
    try {
      const res = await fetch(`/api/admin/providers/${providerId}/probe`, {
        method: "POST",
      });
      const json = (await res.json()) as {
        ok: boolean;
        latencyMs: number;
        models: string[];
        error?: string;
      };
      if (json.ok) {
        showToast(
          "ok",
          `${providerId} reachable in ${json.latencyMs}ms (${json.models.length} models discovered).`,
        );
      } else {
        showToast(
          "err",
          `${providerId} probe failed: ${json.error || "Unknown error"}`,
        );
      }
      await loadState();
    } catch {
      showToast("err", `Probe request failed for ${providerId}.`);
    } finally {
      setProbingId(null);
    }
  }

  async function createCustomProvider(e: React.FormEvent) {
    e.preventDefault();
    setSavingId("create-provider");
    try {
      const res = await fetch("/api/admin/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newProvider),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to create provider");
      showToast("ok", `Added provider ${newProvider.name}.`);
      setShowAddProvider(false);
      setNewProvider({
        id: "",
        type: "openai-compat",
        name: "",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: "",
        defaultModel: "meta-llama/llama-3.3-70b-instruct:free",
      });
      await loadState();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Creation failed.");
    } finally {
      setSavingId(null);
    }
  }

  async function saveAppConfig(slug: string) {
    const draft = appDrafts[slug];
    if (!draft) return;

    let parsedEndpoints: ContextEndpointItem[] = [];
    try {
      const raw = JSON.parse(draft.contextEndpointsText || "[]");
      if (!Array.isArray(raw)) throw new Error("Must be a JSON array");
      parsedEndpoints = raw;
    } catch {
      showToast("err", "Context Endpoints must be valid JSON array.");
      return;
    }

    setSavingId(`app:${slug}`);
    try {
      const res = await fetch("/api/admin/apps", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug,
          displayName: draft.displayName,
          enabled: draft.enabled,
          systemPrompt: draft.systemPrompt,
          temperature: Number(draft.temperature),
          maxHistoryMessages: Number(draft.maxHistoryMessages),
          internalBaseUrl: draft.internalBaseUrl.trim() || null,
          contextEndpoints: parsedEndpoints,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to save app config");
      showToast("ok", `Saved ${slug} routing configuration.`);
      await loadState();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSavingId(null);
    }
  }

  async function createAppConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingId("create-app");
    try {
      const res = await fetch("/api/admin/apps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: newApp.slug.trim().toLowerCase(),
          displayName: newApp.displayName.trim(),
          systemPrompt: newApp.systemPrompt,
          internalBaseUrl: newApp.internalBaseUrl.trim() || null,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to create app");
      showToast("ok", `Added app '${newApp.slug}'.`);
      setShowAddApp(false);
      setNewApp({
        slug: "",
        displayName: "",
        systemPrompt:
          "You are a helpful AI assistant. Ground all answers in the provided context.",
        internalBaseUrl: "",
      });
      await loadState();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Creation failed.");
    } finally {
      setSavingId(null);
    }
  }

  async function saveSecuritySettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingId("security");
    try {
      const origins = originsDraft
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/admin/providers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settings: {
            rateLimitChatPerMin: Number(rateLimitDraft),
            allowedOrigins: origins,
          },
        }),
      });
      if (!res.ok) throw new Error("Failed to save security settings");
      showToast("ok", "Saved CORS origins & rate limiting settings.");
      await loadState();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSavingId(null);
    }
  }

  async function runPlayground(e: React.FormEvent) {
    e.preventDefault();
    if (!playPrompt.trim()) return;
    setPlayLoading(true);
    setPlayResult(null);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (playApp === "vigilens" && playVigilensToken.trim()) {
        headers.Authorization = `Bearer ${playVigilensToken.trim()}`;
      }

      const res = await fetch("/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          app: playApp,
          messages: [{ role: "user", content: playPrompt }],
          ...(playProvider ? { preferredProviderId: playProvider } : {}),
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        reply?: string;
        error?: string;
        meta?: Record<string, unknown>;
      };
      if (!res.ok || !json.ok) {
        setPlayResult({ error: json.error || "Request failed" });
      } else {
        setPlayResult({ reply: json.reply, meta: json.meta });
      }
      await loadState();
    } catch {
      setPlayResult({ error: "Network error calling /api/chat" });
    } finally {
      setPlayLoading(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen bg-[#07090f] text-slate-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#090c14]/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-500/30 bg-[#0b101d] shadow-inner shadow-indigo-500/10">
              <AIBrandMark className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold tracking-tight text-white sm:text-base">
                  Helios AI
                </span>
                <span className="hidden rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300 sm:inline-flex">
                  GATEWAY ONLINE
                </span>
              </div>
              <p className="text-xs text-slate-400">
                ai.gokul.ink · Signed in as {data?.user.email || initialEmail}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {data && (
              <button
                onClick={() => toggleMockMode(!data.settings.mockMode)}
                disabled={savingId === "mockmode"}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  data.settings.mockMode
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                    : "border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700"
                }`}
                title="Toggle Mock Mode to test UI without draining AI tokens"
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    data.settings.mockMode ? "bg-amber-400" : "bg-emerald-400"
                  }`}
                />
                {data.settings.mockMode ? "Mock Mode: ON" : "Live AI: ON"}
              </button>
            )}
            <button
              onClick={loadState}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-rose-500/40 hover:text-rose-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-xl border px-4 py-3 text-xs font-medium shadow-2xl backdrop-blur-xl sm:top-20 sm:bottom-auto sm:right-6 border-slate-700/80 bg-[#0e131f]/95">
          <div className="flex items-center gap-2">
            {toast.type === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            )}
            <span
              className={
                toast.type === "ok" ? "text-emerald-200" : "text-rose-200"
              }
            >
              {toast.text}
            </span>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {/* KPI Strip */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-800/80 bg-[#0e131f] p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Primary Provider</span>
              <Zap className="h-4 w-4 text-indigo-400" />
            </div>
            <div className="mt-2 text-lg font-semibold text-white">
              {activeProvider?.name || "Loading..."}
            </div>
            <div className="mt-1 font-mono text-xs text-indigo-300">
              {activeProvider?.defaultModel || "—"}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800/80 bg-[#0e131f] p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Fallback Chain</span>
              <Layers className="h-4 w-4 text-cyan-400" />
            </div>
            <div className="mt-2 text-lg font-semibold text-white">
              {data?.settings.autoFallback ? "Auto-Failover On" : "Manual Only"}
            </div>
            <div className="mt-1 truncate font-mono text-xs text-slate-400">
              {data
                ? [
                    data.settings.activeProviderId,
                    ...orderedFallbacks.map((p) => p.id),
                  ].join(" → ")
                : "—"}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800/80 bg-[#0e131f] p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Recent Requests (Last 50)</span>
              <Activity className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 text-lg font-semibold text-white">
              {data?.stats.recentTotal ?? 0}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              {data?.stats.fallbackCount ?? 0} fallback hits ·{" "}
              {data?.stats.errorCount ?? 0} errors
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800/80 bg-[#0e131f] p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Avg Gateway Latency</span>
              <Server className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2 text-lg font-semibold text-white">
              {data?.stats.avgLatencyMs ?? 0} ms
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Rate limit: {data?.settings.rateLimitChatPerMin ?? 30} req/min
            </div>
          </div>
        </section>

        {/* Navigation Tabs */}
        <div className="mt-6 flex flex-wrap gap-2 border-b border-slate-800/80 pb-3">
          {[
            { id: "providers", label: "Providers & Fallback", icon: Cpu },
            { id: "apps", label: "App Context Routing", icon: Globe },
            { id: "playground", label: "Playground & Logs", icon: Terminal },
            { id: "security", label: "CORS & Rate Limits", icon: Shield },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id as TabId)}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition sm:text-sm ${
                  active
                    ? "bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/40"
                    : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: PROVIDERS & FALLBACK */}
        {tab === "providers" && data && (
          <div className="mt-6 space-y-6">
            {/* Quick Primary Switcher & Fallback Ordering */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="rounded-2xl border border-slate-800/80 bg-[#0e131f] p-5 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-white">
                      Primary AI Provider (Live Switch)
                    </h2>
                    <p className="text-xs text-slate-400">
                      Requests to POST /api/chat route to your selected primary
                      first.
                    </p>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800 bg-[#090d16] px-3 py-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={data.settings.autoFallback}
                      onChange={(e) => toggleAutoFallback(e.target.checked)}
                      className="h-3.5 w-3.5 accent-indigo-500"
                    />
                    <span className="text-slate-300">Auto-Fallback</span>
                  </label>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {data.providers.map((p) => {
                    const isActive = p.id === data.settings.activeProviderId;
                    return (
                      <button
                        key={p.id}
                        disabled={savingId === "primary"}
                        onClick={() => switchPrimaryProvider(p.id)}
                        className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition ${
                          isActive
                            ? "border-indigo-500/60 bg-indigo-500/10 ring-1 ring-indigo-500/30"
                            : "border-slate-800 bg-[#090d16] hover:border-slate-700"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white">
                            {p.name}
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${healthBadge(
                              p.lastHealthStatus,
                            )}`}
                          >
                            {p.lastHealthStatus}
                          </span>
                        </div>
                        <span className="mt-1.5 truncate font-mono text-[11px] text-slate-400">
                          {p.defaultModel}
                        </span>
                        <span className="mt-2 text-[11px] font-medium text-indigo-300">
                          {isActive ? "● Active Primary" : "Set as Primary"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Fallback Order Card */}
              <div className="rounded-2xl border border-slate-800/80 bg-[#0e131f] p-5 lg:col-span-5">
                <h2 className="text-base font-semibold text-white">
                  Automatic Fallback Order
                </h2>
                <p className="text-xs text-slate-400">
                  Used sequentially if the primary provider hits rate limits,
                  timeouts, or errors.
                </p>

                <div className="mt-4 space-y-2">
                  <div className="flex items-center justify-between rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2.5 text-xs">
                    <span className="font-medium text-indigo-200">
                      0. Primary: {activeProvider?.name}
                    </span>
                    <span className="font-mono text-[11px] text-indigo-300">
                      {activeProvider?.defaultModel}
                    </span>
                  </div>

                  {orderedFallbacks.map((fb, idx) => (
                    <div
                      key={fb.id}
                      className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#090d16] px-3.5 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-slate-200">
                          {idx + 1}. {fb.name}{" "}
                          {!fb.enabled && (
                            <span className="text-rose-400">(Disabled)</span>
                          )}
                        </div>
                        <div className="truncate font-mono text-[11px] text-slate-500">
                          {fb.defaultModel}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => moveFallback(idx, -1)}
                          disabled={idx === 0 || savingId === "fallback-order"}
                          className="rounded-lg border border-slate-800 p-1 text-slate-400 hover:text-white disabled:opacity-30"
                          title="Move up"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => moveFallback(idx, 1)}
                          disabled={
                            idx === orderedFallbacks.length - 1 ||
                            savingId === "fallback-order"
                          }
                          className="rounded-lg border border-slate-800 p-1 text-slate-400 hover:text-white disabled:opacity-30"
                          title="Move down"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Provider Config Cards */}
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">
                Provider Credentials & Model Configuration
              </h2>
              <button
                onClick={() => setShowAddProvider((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-3 py-1.5 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/20"
              >
                <Plus className="h-3.5 w-3.5" />
                Add OpenAI-Compatible Provider
              </button>
            </div>

            {showAddProvider && (
              <form
                onSubmit={createCustomProvider}
                className="rounded-2xl border border-indigo-500/30 bg-[#0e131f] p-5"
              >
                <h3 className="text-sm font-semibold text-white">
                  New OpenAI-Compatible Provider
                </h3>
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <input
                    required
                    placeholder="slug id (e.g. openrouter)"
                    value={newProvider.id}
                    onChange={(e) =>
                      setNewProvider((s) => ({ ...s, id: e.target.value }))
                    }
                    className="rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
                  />
                  <input
                    required
                    placeholder="Display Name (e.g. OpenRouter)"
                    value={newProvider.name}
                    onChange={(e) =>
                      setNewProvider((s) => ({ ...s, name: e.target.value }))
                    }
                    className="rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
                  />
                  <input
                    required
                    type="url"
                    placeholder="Base URL (https://openrouter.ai/api/v1)"
                    value={newProvider.baseUrl}
                    onChange={(e) =>
                      setNewProvider((s) => ({ ...s, baseUrl: e.target.value }))
                    }
                    className="rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
                  />
                  <input
                    required
                    placeholder="Default Model"
                    value={newProvider.defaultModel}
                    onChange={(e) =>
                      setNewProvider((s) => ({
                        ...s,
                        defaultModel: e.target.value,
                      }))
                    }
                    className="rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
                  />
                  <input
                    type="password"
                    placeholder="API Key"
                    value={newProvider.apiKey}
                    onChange={(e) =>
                      setNewProvider((s) => ({ ...s, apiKey: e.target.value }))
                    }
                    className="rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={savingId === "create-provider"}
                      className="rounded-xl bg-indigo-500 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-400"
                    >
                      Create Provider
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddProvider(false)}
                      className="rounded-xl border border-slate-700 px-3 py-2 text-xs text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {data.providers.map((p) => {
                const draft = providerDrafts[p.id];
                if (!draft) return null;
                return (
                  <div
                    key={p.id}
                    className="flex flex-col justify-between rounded-2xl border border-slate-800/80 bg-[#0e131f] p-5"
                  >
                    <div className="space-y-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-white">
                              {p.name}
                            </span>
                          </div>
                          <span className="font-mono text-[11px] text-slate-500">
                            id: {p.id} · type: {p.type}
                          </span>
                        </div>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
                          <input
                            type="checkbox"
                            checked={draft.enabled}
                            onChange={(e) =>
                              setProviderDrafts((prev) => ({
                                ...prev,
                                [p.id]: {
                                  ...prev[p.id],
                                  enabled: e.target.checked,
                                },
                              }))
                            }
                            className="h-3.5 w-3.5 accent-indigo-500"
                          />
                          Enabled
                        </label>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-400">
                          Base URL
                        </label>
                        <input
                          value={draft.baseUrl}
                          onChange={(e) =>
                            setProviderDrafts((prev) => ({
                              ...prev,
                              [p.id]: {
                                ...prev[p.id],
                                baseUrl: e.target.value,
                              },
                            }))
                          }
                          className="w-full rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 font-mono text-xs text-slate-200 outline-none focus:border-indigo-500"
                        />
                      </div>

                      {p.type !== "ollama" && (
                        <div>
                          <label className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-400">
                            <span className="inline-flex items-center gap-1">
                              <KeyRound className="h-3 w-3" /> API Key
                            </span>
                            <span className="font-mono text-[10px] text-slate-500">
                              {p.hasApiKey
                                ? `Saved: ${p.apiKeyMasked}`
                                : "Not configured"}
                            </span>
                          </label>
                          <input
                            type="text"
                            name={`gateway-key-${p.id}`}
                            autoComplete="off"
                            data-lpignore="true"
                            data-1p-ignore="true"
                            data-form-type="other"
                            spellCheck={false}
                            value={draft.apiKey}
                            placeholder={
                              p.hasApiKey
                                ? "Leave blank to keep existing key"
                                : "Paste API key..."
                            }
                            style={
                              draft.apiKey
                                ? ({
                                    WebkitTextSecurity: "disc",
                                  } as React.CSSProperties)
                                : undefined
                            }
                            onChange={(e) =>
                              setProviderDrafts((prev) => ({
                                ...prev,
                                [p.id]: {
                                  ...prev[p.id],
                                  apiKey: e.target.value,
                                },
                              }))
                            }
                            className="w-full rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 font-mono text-xs text-slate-200 placeholder-slate-600 outline-none focus:border-indigo-500"
                          />
                        </div>
                      )}

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-400">
                          Default Model
                        </label>
                        <select
                          value={draft.defaultModel}
                          onChange={(e) =>
                            setProviderDrafts((prev) => ({
                              ...prev,
                              [p.id]: {
                                ...prev[p.id],
                                defaultModel: e.target.value,
                              },
                            }))
                          }
                          className="w-full rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 font-mono text-xs text-slate-200 outline-none focus:border-indigo-500"
                        >
                          {Array.from(
                            new Set([draft.defaultModel, ...p.availableModels]),
                          ).map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          name={`custom-model-${p.id}`}
                          autoComplete="off"
                          data-lpignore="true"
                          data-1p-ignore="true"
                          data-form-type="other"
                          spellCheck={false}
                          value={draft.customModel}
                          onChange={(e) =>
                            setProviderDrafts((prev) => ({
                              ...prev,
                              [p.id]: {
                                ...prev[p.id],
                                customModel: e.target.value,
                              },
                            }))
                          }
                          placeholder="Or type custom model ID..."
                          className="mt-1.5 w-full rounded-xl border border-slate-800 bg-[#090d16] px-3 py-1.5 font-mono text-[11px] text-slate-300 placeholder-slate-600 outline-none focus:border-indigo-500"
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="mb-1 block text-[10px] text-slate-400">
                            Timeout (ms)
                          </label>
                          <input
                            type="number"
                            value={draft.timeoutMs}
                            onChange={(e) =>
                              setProviderDrafts((prev) => ({
                                ...prev,
                                [p.id]: {
                                  ...prev[p.id],
                                  timeoutMs: Number(e.target.value),
                                },
                              }))
                            }
                            className="w-full rounded-lg border border-slate-800 bg-[#090d16] px-2.5 py-1.5 font-mono text-xs text-slate-200 outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] text-slate-400">
                            Max Tokens
                          </label>
                          <input
                            type="number"
                            value={draft.maxTokens}
                            onChange={(e) =>
                              setProviderDrafts((prev) => ({
                                ...prev,
                                [p.id]: {
                                  ...prev[p.id],
                                  maxTokens: Number(e.target.value),
                                },
                              }))
                            }
                            className="w-full rounded-lg border border-slate-800 bg-[#090d16] px-2.5 py-1.5 font-mono text-xs text-slate-200 outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] text-slate-400">
                            Temp
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            max="2"
                            value={draft.temperature}
                            onChange={(e) =>
                              setProviderDrafts((prev) => ({
                                ...prev,
                                [p.id]: {
                                  ...prev[p.id],
                                  temperature: Number(e.target.value),
                                },
                              }))
                            }
                            className="w-full rounded-lg border border-slate-800 bg-[#090d16] px-2.5 py-1.5 font-mono text-xs text-slate-200 outline-none focus:border-indigo-500"
                          />
                        </div>
                      </div>

                      {p.lastError && (
                        <div className="rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
                          Last error: {p.lastError}
                        </div>
                      )}
                    </div>

                    <div className="mt-4 flex items-center gap-2 border-t border-slate-800/80 pt-3.5">
                      <button
                        onClick={() => probeProvider(p.id)}
                        disabled={probingId === p.id}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-[#090d16] px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-cyan-500/40 hover:text-cyan-300 disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {probingId === p.id ? "Probing..." : "Test & Fetch Models"}
                      </button>
                      <button
                        onClick={() => saveProvider(p.id)}
                        disabled={savingId === p.id}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-indigo-400 disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingId === p.id ? "Saving..." : "Save"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 2: APP CONTEXT ROUTING */}
        {tab === "apps" && data && (
          <div className="mt-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Registered Apps ({data.apps.length})
                </h2>
                <p className="text-xs text-slate-400">
                  Add any number of apps with custom system prompts and optional
                  dynamic HTTP context endpoints.
                </p>
              </div>
              <button
                onClick={() => setShowAddApp((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-3 py-1.5 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/20"
              >
                <Plus className="h-3.5 w-3.5" />
                Add New App
              </button>
            </div>

            {showAddApp && (
              <form
                onSubmit={createAppConfig}
                className="rounded-2xl border border-indigo-500/30 bg-[#0e131f] p-5"
              >
                <h3 className="text-sm font-semibold text-white">
                  Register New App Route
                </h3>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <input
                    required
                    placeholder="slug (e.g. blog, notes)"
                    value={newApp.slug}
                    onChange={(e) =>
                      setNewApp((s) => ({ ...s, slug: e.target.value }))
                    }
                    className="rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 font-mono text-xs text-white outline-none focus:border-indigo-500"
                  />
                  <input
                    required
                    placeholder="Display Name"
                    value={newApp.displayName}
                    onChange={(e) =>
                      setNewApp((s) => ({ ...s, displayName: e.target.value }))
                    }
                    className="rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
                  />
                  <input
                    placeholder="Internal Base URL (optional)"
                    value={newApp.internalBaseUrl}
                    onChange={(e) =>
                      setNewApp((s) => ({
                        ...s,
                        internalBaseUrl: e.target.value,
                      }))
                    }
                    className="rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 font-mono text-xs text-white outline-none focus:border-indigo-500"
                  />
                </div>
                <textarea
                  rows={3}
                  required
                  value={newApp.systemPrompt}
                  onChange={(e) =>
                    setNewApp((s) => ({ ...s, systemPrompt: e.target.value }))
                  }
                  className="mt-3 w-full rounded-xl border border-slate-800 bg-[#090d16] p-3 font-mono text-xs text-slate-200 outline-none focus:border-indigo-500"
                />
                <div className="mt-3 flex gap-2">
                  <button
                    type="submit"
                    disabled={savingId === "create-app"}
                    className="rounded-xl bg-indigo-500 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-400"
                  >
                    Create App
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddApp(false)}
                    className="rounded-xl border border-slate-700 px-3 py-2 text-xs text-slate-300"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {data.apps.map((app) => {
                const draft = appDrafts[app.slug];
                if (!draft) return null;
                return (
                  <div
                    key={app.slug}
                    className="rounded-2xl border border-slate-800/80 bg-[#0e131f] p-5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-base font-semibold text-white">
                            {app.displayName}
                          </span>
                          <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-indigo-300">
                            app: &quot;{app.slug}&quot;
                          </span>
                        </div>
                      </div>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
                        <input
                          type="checkbox"
                          checked={draft.enabled}
                          onChange={(e) =>
                            setAppDrafts((prev) => ({
                              ...prev,
                              [app.slug]: {
                                ...prev[app.slug],
                                enabled: e.target.checked,
                              },
                            }))
                          }
                          className="h-4 w-4 accent-indigo-500"
                        />
                        Enabled
                      </label>
                    </div>

                    <div className="mt-4 space-y-3.5">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-400">
                          System Prompt
                        </label>
                        <textarea
                          rows={5}
                          value={draft.systemPrompt}
                          onChange={(e) =>
                            setAppDrafts((prev) => ({
                              ...prev,
                              [app.slug]: {
                                ...prev[app.slug],
                                systemPrompt: e.target.value,
                              },
                            }))
                          }
                          className="w-full rounded-xl border border-slate-800 bg-[#090d16] p-3 font-mono text-xs leading-relaxed text-slate-200 outline-none focus:border-indigo-500"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-400">
                            Temperature
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            max="2"
                            value={draft.temperature}
                            onChange={(e) =>
                              setAppDrafts((prev) => ({
                                ...prev,
                                [app.slug]: {
                                  ...prev[app.slug],
                                  temperature: Number(e.target.value),
                                },
                              }))
                            }
                            className="w-full rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 font-mono text-xs text-slate-200 outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-400">
                            Max History Messages
                          </label>
                          <input
                            type="number"
                            min="2"
                            max="40"
                            value={draft.maxHistoryMessages}
                            onChange={(e) =>
                              setAppDrafts((prev) => ({
                                ...prev,
                                [app.slug]: {
                                  ...prev[app.slug],
                                  maxHistoryMessages: Number(e.target.value),
                                },
                              }))
                            }
                            className="w-full rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 font-mono text-xs text-slate-200 outline-none focus:border-indigo-500"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-400">
                          Internal Base URL (optional, for live context fetch)
                        </label>
                        <input
                          value={draft.internalBaseUrl}
                          placeholder="http://vigilens:3000"
                          onChange={(e) =>
                            setAppDrafts((prev) => ({
                              ...prev,
                              [app.slug]: {
                                ...prev[app.slug],
                                internalBaseUrl: e.target.value,
                              },
                            }))
                          }
                          className="w-full rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 font-mono text-xs text-slate-200 outline-none focus:border-indigo-500"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-400">
                          Dynamic Context Endpoints (JSON array)
                        </label>
                        <textarea
                          rows={3}
                          value={draft.contextEndpointsText}
                          onChange={(e) =>
                            setAppDrafts((prev) => ({
                              ...prev,
                              [app.slug]: {
                                ...prev[app.slug],
                                contextEndpointsText: e.target.value,
                              },
                            }))
                          }
                          className="w-full rounded-xl border border-slate-800 bg-[#090d16] p-2.5 font-mono text-[11px] text-slate-300 outline-none focus:border-indigo-500"
                        />
                      </div>

                      <button
                        onClick={() => saveAppConfig(app.slug)}
                        disabled={savingId === `app:${app.slug}`}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-medium text-white transition hover:bg-indigo-400"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingId === `app:${app.slug}`
                          ? "Saving..."
                          : `Save ${app.slug} Config`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: PLAYGROUND & LOGS */}
        {tab === "playground" && data && (
          <div className="mt-6 space-y-6">
            <form
              onSubmit={runPlayground}
              className="rounded-2xl border border-slate-800/80 bg-[#0e131f] p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-indigo-400" />
                  <h2 className="text-base font-semibold text-white">
                    Gateway Chat Playground
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={playApp}
                    onChange={(e) => setPlayApp(e.target.value)}
                    className="rounded-xl border border-slate-800 bg-[#090d16] px-3 py-1.5 text-xs text-slate-200 outline-none"
                  >
                    {data.apps.map((a) => (
                      <option key={a.slug} value={a.slug}>
                        App: {a.slug}
                      </option>
                    ))}
                  </select>

                  <select
                    value={playProvider}
                    onChange={(e) => setPlayProvider(e.target.value)}
                    className="rounded-xl border border-slate-800 bg-[#090d16] px-3 py-1.5 text-xs text-slate-200 outline-none"
                  >
                    <option value="">
                      Provider: Auto ({data.settings.activeProviderId})
                    </option>
                    {data.providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        Force: {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {playApp === "vigilens" && (
                <div className="mt-3">
                  <input
                    value={playVigilensToken}
                    onChange={(e) => setPlayVigilensToken(e.target.value)}
                    placeholder="Optional VigiLens JWT Bearer token to test live monitor/incident tool calls..."
                    className="w-full rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 font-mono text-xs text-slate-200 placeholder-slate-600 outline-none focus:border-indigo-500"
                  />
                </div>
              )}

              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  value={playPrompt}
                  onChange={(e) => setPlayPrompt(e.target.value)}
                  placeholder="Ask a test question..."
                  className="flex-1 rounded-xl border border-slate-800 bg-[#090d16] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500"
                />
                <button
                  type="submit"
                  disabled={playLoading}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-500 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-400 disabled:opacity-60"
                >
                  <Send className="h-4 w-4" />
                  {playLoading ? "Routing..." : "Send"}
                </button>
              </div>

              {playResult && (
                <div className="mt-4 rounded-xl border border-slate-800 bg-[#090d16] p-4">
                  {playResult.error ? (
                    <div className="text-xs text-rose-300">
                      Error: {playResult.error}
                    </div>
                  ) : (
                    <>
                      <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-200">
                        {playResult.reply}
                      </div>
                      {playResult.meta && (
                        <pre className="mt-3 overflow-x-auto border-t border-slate-800 pt-2.5 font-mono text-[11px] text-slate-400">
                          {JSON.stringify(playResult.meta, null, 2)}
                        </pre>
                      )}
                    </>
                  )}
                </div>
              )}
            </form>

            {/* Recent Request Logs */}
            <div className="rounded-2xl border border-slate-800/80 bg-[#0e131f] p-5">
              <h2 className="text-base font-semibold text-white">
                Recent Gateway Requests
              </h2>
              <p className="text-xs text-slate-400">
                Click any row to inspect the full user prompt, AI reply, and
                visitor metadata.
              </p>

              {data.logs.length === 0 ? (
                <div className="mt-4 rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                  No chat requests recorded yet. Send a test prompt in the
                  playground above.
                </div>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400">
                        <th className="py-2 pr-4 font-medium">Time</th>
                        <th className="py-2 pr-4 font-medium">App</th>
                        <th className="py-2 pr-4 font-medium">Visitor / Country</th>
                        <th className="py-2 pr-4 font-medium">Provider / Model</th>
                        <th className="py-2 pr-4 font-medium">Status</th>
                        <th className="py-2 pr-4 font-medium">Latency</th>
                        <th className="py-2 font-medium text-right">Inspect</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {data.logs.map((log) => (
                        <tr
                          key={log.id}
                          onClick={() => setSelectedLog(log)}
                          className="cursor-pointer text-slate-300 transition hover:bg-slate-800/40"
                        >
                          <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-[11px] text-slate-400">
                            {new Date(log.createdAt).toLocaleTimeString()}
                          </td>
                          <td className="py-2.5 pr-4">
                            <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-cyan-300">
                              {log.appSlug}
                            </span>
                          </td>
                          <td className="py-2.5 pr-4 text-[11px] text-slate-300">
                            {log.meta?.visitorName ||
                              log.meta?.country ||
                              "—"}
                          </td>
                          <td className="py-2.5 pr-4 font-mono text-[11px]">
                            {log.providerId} · {log.model}
                          </td>
                          <td className="py-2.5 pr-4">
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                                log.status === "success"
                                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                  : log.status === "fallback_success"
                                    ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                                    : "border-rose-500/30 bg-rose-500/10 text-rose-300"
                              }`}
                            >
                              {log.status}
                            </span>
                          </td>
                          <td className="py-2.5 pr-4 font-mono text-[11px]">
                            {log.latencyMs}ms
                          </td>
                          <td className="py-2.5 text-right font-mono text-[11px] text-indigo-400">
                            View →
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Request Details Modal */}
              {selectedLog && (
                <div
                  onClick={() => setSelectedLog(null)}
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
                >
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700/80 bg-[#0b101b] p-6 shadow-2xl"
                  >
                    <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-xs text-cyan-300">
                            {selectedLog.appSlug}
                          </span>
                          <span className="font-mono text-xs text-slate-400">
                            {new Date(selectedLog.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-slate-400">
                          {selectedLog.providerId} · {selectedLog.model} ·{" "}
                          {selectedLog.latencyMs}ms
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedLog(null)}
                        className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:text-white"
                      >
                        Close
                      </button>
                    </div>

                    <div className="mt-4 space-y-4">
                      <div>
                        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          User Prompt
                        </div>
                        <div className="whitespace-pre-wrap rounded-xl border border-slate-800 bg-[#070a12] p-3 text-xs leading-relaxed text-white">
                          {selectedLog.userPrompt || "Not recorded"}
                        </div>
                      </div>

                      {selectedLog.replyPreview && (
                        <div>
                          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            AI Reply
                          </div>
                          <div className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-800 bg-[#070a12] p-3 text-xs leading-relaxed text-slate-200">
                            {selectedLog.replyPreview}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-800 bg-[#070a12] p-3 text-[11px]">
                        {selectedLog.meta?.visitorName && (
                          <div>
                            <span className="text-slate-500">Visitor: </span>
                            <span className="text-slate-200">
                              {selectedLog.meta.visitorName}
                            </span>
                          </div>
                        )}
                        <div>
                          <span className="text-slate-500">Country: </span>
                          <span className="text-slate-200">
                            {selectedLog.meta?.country || "Local / Unknown"}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Page: </span>
                          <span className="font-mono text-slate-200">
                            {selectedLog.meta?.currentPage || "—"}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Tokens: </span>
                          <span className="font-mono text-slate-200">
                            {selectedLog.promptTokens ?? "—"} in /{" "}
                            {selectedLog.completionTokens ?? "—"} out
                          </span>
                        </div>
                        {selectedLog.meta?.userAgent && (
                          <div className="col-span-2 truncate text-slate-400">
                            <span className="text-slate-500">Browser: </span>
                            {selectedLog.meta.userAgent}
                          </div>
                        )}
                      </div>

                      {selectedLog.errorMessage && (
                        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                          {selectedLog.errorMessage}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: SECURITY, CORS & RATE LIMITING */}
        {tab === "security" && data && (
          <form
            onSubmit={saveSecuritySettings}
            className="mt-6 max-w-2xl rounded-2xl border border-slate-800/80 bg-[#0e131f] p-5"
          >
            <h2 className="text-base font-semibold text-white">
              CORS Allowed Origins & Rate Limiting
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Changes take effect immediately on /api/chat and /api/health.
            </p>

            <div className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Chat Rate Limit (requests per minute per IP + app)
                </label>
                <input
                  type="number"
                  min="1"
                  max="1000"
                  value={rateLimitDraft}
                  onChange={(e) => setRateLimitDraft(Number(e.target.value))}
                  className="w-40 rounded-xl border border-slate-800 bg-[#090d16] px-3 py-2 font-mono text-sm text-white outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Allowed CORS Origins (one per line)
                </label>
                <textarea
                  rows={6}
                  value={originsDraft}
                  onChange={(e) => setOriginsDraft(e.target.value)}
                  className="w-full rounded-xl border border-slate-800 bg-[#090d16] p-3 font-mono text-xs text-slate-200 outline-none focus:border-indigo-500"
                />
              </div>

              <button
                type="submit"
                disabled={savingId === "security"}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-medium text-white transition hover:bg-indigo-400"
              >
                <Save className="h-3.5 w-3.5" />
                {savingId === "security" ? "Saving..." : "Save Security Settings"}
              </button>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}
