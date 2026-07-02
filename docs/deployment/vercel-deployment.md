# Vercel Frontend Deployment Guide

## Overview

The Poroelasticidade-3D frontend (Next.js 15 + React 19 + TypeScript + Three.js) is deployed on Vercel. Vercel builds the `frontend/` directory with npm and serves the app globally with automatic HTTPS and preview deployments per pull request.

There is no cloud backend. The FastAPI + FEniCSx + Celery backend runs in Docker on a local machine and is exposed to the Vercel-hosted frontend through an ngrok HTTPS tunnel. When no backend is reachable, the frontend falls back to a client-side analytical solver (`terzaghi-solver.ts`) that runs entirely in the browser.

---

## Architecture

```mermaid
graph LR
    subgraph Vercel["Vercel"]
        FE[Next.js 15 app<br/>frontend/]
        Routes[API routes<br/>/api/v1/* proxy]
    end

    subgraph Local["Local machine (Docker Compose)"]
        Ngrok[ngrok tunnel<br/>random URL per restart]
        API[FastAPI backend<br/>:8000]
        Worker[Celery worker<br/>FEniCSx solver]
    end

    Browser[Browser] --> FE
    FE --> Routes
    Routes -->|"HTTPS (BACKEND_URL)"| Ngrok
    Ngrok --> API
    API --> Worker
    Browser -.->|"no backend reachable"| Fallback[Client-side analytical solver<br/>terzaghi-solver.ts]

    style Vercel fill:#000,color:#fff
```

Request flow: **Vercel → ngrok → Docker local**. The Next.js API routes under `frontend/src/app/api/v1/` proxy to the FastAPI backend when `BACKEND_URL` (or `NEXT_PUBLIC_BACKEND_URL`) is set; otherwise they answer with honest fallback/`requires backend` responses and the browser uses the analytical solver.

---

## Prerequisites

| Requirement | Details |
|-------------|---------|
| Vercel account | Free tier is sufficient |
| GitHub repository | Frontend code in `frontend/` directory |
| Local Docker stack | `make dev-core` (backend + worker + infra) for real FEM runs |
| ngrok authtoken | `NGROK_AUTHTOKEN` in `.env`; the `ngrok` compose service tunnels `backend:8000` |

---

## Step 1: Connect Repository

1. Go to https://vercel.com/new
2. Import the GitHub repository
3. Set **Root Directory** to `frontend/`
4. Framework preset: **Next.js** (auto-detected); install/build commands: npm defaults (`npm install` / `next build`)

Or with the CLI:

```bash
npm install -g vercel
vercel login
cd frontend
vercel link
```

---

## Step 2: Configure Environment Variables

Set these in the Vercel dashboard (Settings > Environment Variables):

| Variable | Value | Notes |
|----------|-------|-------|
| `NEXT_PUBLIC_BACKEND_URL` | `https://<random>.ngrok-free.app` | Public ngrok URL of the local backend. **Changes on every ngrok restart (free plan)** — check `docker compose logs ngrok` or http://localhost:4040, update here and redeploy |
| `BACKEND_URL` | same ngrok URL | Used server-side by the Next.js API route proxies |
| `NEXT_PUBLIC_API_URL` | empty (same-origin `/api/v1`) or the ngrok URL | Base URL used by the API client |
| `NEXT_PUBLIC_WS_URL` | `wss://<random>.ngrok-free.app` | Optional; auto-derived from `NEXT_PUBLIC_API_URL` when unset |
| `NEXT_PUBLIC_KEYCLOAK_URL` | Keycloak URL (e.g. tunnel to `localhost:8080`) | Only when Keycloak auth is enabled |
| `NEXT_PUBLIC_KEYCLOAK_REALM` | `poroelasticidade` | |
| `NEXT_PUBLIC_KEYCLOAK_CLIENT_ID` | `frontend-app` | |

If none of the backend variables are set, the deployment still works: the app detects the missing backend and uses the client-side analytical fallback, clearly indicating that FEM execution requires the Docker backend.

---

## Step 3: Deploy

### Automatic Deployments

Once connected to GitHub, Vercel deploys automatically:
- **Production**: on every push to `main`
- **Preview**: on every pull request (unique URL per PR)

### Manual Deployment

```bash
# Deploy to preview
vercel

# Deploy to production
vercel --prod
```

---

## Step 4: Point the Frontend at the Local Backend

Every time the local stack (re)starts:

1. Start the stack: `make dev-core` (or `make dev` for the full profile)
2. Get the current ngrok URL: `docker compose logs ngrok` or open http://localhost:4040
3. Update `NEXT_PUBLIC_BACKEND_URL` and `BACKEND_URL` on Vercel
4. Redeploy (env var changes require a new deployment)

---

## CORS Configuration

The FastAPI backend must allow the Vercel domains:

```python
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://<your-project>.vercel.app",
        "http://localhost:3000",  # Local development
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
```

The frontend also sends the `ngrok-skip-browser-warning` header on solver requests to bypass the ngrok browser interstitial.

---

## Monitoring

Vercel provides built-in analytics:
- **Web Vitals**: Core Web Vitals monitoring
- **Speed Insights**: real user metrics
- **Logs**: function and build logs

Backend-side observability (Grafana LGTM stack) lives in the local Docker stack, not on Vercel.

---

## References

- Vercel documentation: https://vercel.com/docs
- Next.js deployment guide: https://nextjs.org/docs/app/building-your-application/deploying
