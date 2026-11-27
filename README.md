# ai.gokul.ink — Shared AI Gateway & Admin Dashboard

Centralized AI Gateway + Admin Control Plane built with **Next.js (App Router)**, **Drizzle ORM + SQLite**, and **Tailwind CSS**, designed for zero-hassle **Dokploy** deployment on OCI.

## Features
- **Login-Protected Admin Dashboard (`https://ai.gokul.ink`)**:
  - Live-switch primary AI provider (**Gemini Free Tier**, **Ollama on VPS**, plus any custom **OpenAI-compatible** provider you add in the UI).
  - Reorderable **automatic fallback chain** (`Primary → Fallback 1 → Fallback 2`).
  - Live **"Test & Fetch Models"** health probe + dynamic model selector.
  - Persistent SQLite/Drizzle storage with AES-256-GCM encrypted API keys.
  - Built-in Chat Playground & Request Telemetry Logs.
- **Multi-App Context Routing (`POST /api/chat`)**:
  - `app: "portfolio"` — Answers questions about Gokul grounded in `/Users/gokul/Projects/digital-resume` data (experience, skills, projects, books, education, awards).
  - `app: "vigilens"` — Answers questions about live monitors and incidents by forwarding the caller's JWT (`Authorization: Bearer <token>`) to VigiLens internal Docker URL (`/api/monitors/list` & `/api/incidents`) via tool calls + snapshot fallback, or accepting a trusted BFF snapshot.
- **Dokploy Production Ready**:
  - Multi-stage `Dockerfile` (`output: "standalone"` + `better-sqlite3`).
  - `docker-compose.yml` wired to `dokploy-network` and persistent `/app/data` volume.
  - Configurable CORS origins & per-IP sliding-window rate limiting.

## Local Development

```bash
cp .env.example .env
npm install
npm run dev
```

Open `http://localhost:3005`.

## Dokploy Deployment

1. Create a Compose or Dockerfile service in Dokploy pointing to this repo.
2. Mount a persistent volume at `/app/data` (or use `docker-compose.yml`).
3. Ensure `dokploy-network` exists and set environment variables from `.env.example` (`ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `GEMINI_API_KEY`, etc.).
4. Attach domain `ai.gokul.ink` on port `3000`.
