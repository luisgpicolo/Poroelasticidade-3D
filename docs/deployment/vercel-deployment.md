# Vercel Frontend Deployment Guide

## Overview

The Poroelasticidade-3D React frontend (TypeScript + Three.js) is deployed on Vercel for global CDN distribution, automatic HTTPS, preview deployments per pull request, and zero-configuration builds.

---

## Architecture

```mermaid
graph LR
    subgraph Vercel["Vercel Edge Network"]
        CDN[Global CDN<br/>300+ PoPs]
        Build[Build Pipeline<br/>Vite SSG/SPA]
        Preview[Preview Deploys<br/>per PR]
    end

    subgraph AWS["AWS Backend"]
        API[FastAPI API<br/>poro3d-api.example.com]
    end

    Browser[Browser] --> CDN
    CDN --> Build
    CDN -->|API calls| API

    style Vercel fill:#000,color:#fff
    style AWS fill:#ff9900,color:#fff
```

---

## Prerequisites

| Requirement | Details |
|-------------|---------|
| Vercel account | Free tier sufficient for initial deployment |
| GitHub repository | Frontend code in `frontend/` directory |
| Domain (optional) | Custom domain for production |
| Backend API URL | Production API endpoint |

---

## Step 1: Connect Repository

```bash
# Install Vercel CLI
npm install -g vercel

# Login
vercel login

# Link project (from repository root)
cd frontend
vercel link
```

Or connect directly from the Vercel dashboard:
1. Go to https://vercel.com/new
2. Import the GitHub repository
3. Set root directory to `frontend/`

---

## Step 2: Configure Environment Variables

Set the following environment variables in the Vercel dashboard (Settings > Environment Variables):

| Variable | Value | Environments |
|----------|-------|-------------|
| `VITE_API_URL` | `https://api.poro3d.example.com` | Production |
| `VITE_API_URL` | `https://api-staging.poro3d.example.com` | Preview |
| `VITE_WS_URL` | `wss://api.poro3d.example.com/ws` | Production |
| `VITE_WS_URL` | `wss://api-staging.poro3d.example.com/ws` | Preview |
| `VITE_KEYCLOAK_URL` | `https://auth.poro3d.example.com` | Production |
| `VITE_KEYCLOAK_REALM` | `poroelasticidade-3d` | All |
| `VITE_KEYCLOAK_CLIENT_ID` | `frontend-spa` | All |
| `VITE_SENTRY_DSN` | `https://xxx@sentry.io/yyy` | Production |

---

## Step 3: Configure Build Settings

In `vercel.json` (create in `frontend/` directory if not present):

```json
{
  "buildCommand": "pnpm build",
  "outputDirectory": "dist",
  "installCommand": "pnpm install --frozen-lockfile",
  "framework": "vite",
  "rewrites": [
    { "source": "/(.*)", "destination": "/index.html" }
  ],
  "headers": [
    {
      "source": "/assets/(.*)",
      "headers": [
        { "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }
      ]
    },
    {
      "source": "/(.*)",
      "headers": [
        { "key": "X-Frame-Options", "value": "DENY" },
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" },
        { "key": "Permissions-Policy", "value": "camera=(), microphone=(), geolocation=()" }
      ]
    }
  ]
}
```

---

## Step 4: Deploy

### Automatic Deployments

Once connected to GitHub, Vercel automatically deploys:
- **Production**: On every push to `main` branch
- **Preview**: On every pull request (unique URL per PR)

### Manual Deployment

```bash
# Deploy to preview
vercel

# Deploy to production
vercel --prod
```

---

## Step 5: Custom Domain

```bash
# Add custom domain
vercel domains add poro3d.example.com

# Configure DNS
# Add CNAME record: poro3d.example.com -> cname.vercel-dns.com
```

Vercel automatically provisions and renews SSL/TLS certificates for custom domains.

---

## CORS Configuration

The FastAPI backend must allow the Vercel frontend domain in its CORS configuration:

```python
# Backend CORS settings
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://poro3d.example.com",
        "https://poroelasticidade-3d-*.vercel.app",  # Preview deploys
        "http://localhost:3000",  # Local development
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
```

---

## Performance Optimization

### Bundle Analysis

```bash
# Analyze bundle size
pnpm build -- --mode analyze
# Opens bundle visualizer in browser
```

### Key Optimizations

| Optimization | Implementation |
|-------------|---------------|
| Code splitting | React.lazy() for route-level splitting |
| Three.js tree-shaking | Import only used modules from `three` |
| Asset compression | Vite produces gzip + brotli pre-compressed assets |
| Image optimization | Use `<Image>` component with WebP/AVIF |
| Font subsetting | Subset fonts to Latin character set |

### Target Performance Budgets

| Metric | Target | Measurement |
|--------|--------|-------------|
| First Contentful Paint | < 1.5s | Lighthouse |
| Largest Contentful Paint | < 2.5s | Lighthouse |
| Total Bundle Size (gzipped) | < 500 KB (excluding Three.js) | Vite build output |
| Three.js Bundle | < 300 KB (tree-shaken) | Bundle analyzer |

---

## Monitoring

Vercel provides built-in analytics:
- **Web Vitals**: Core Web Vitals monitoring
- **Speed Insights**: Real user metrics
- **Logs**: Function and build logs

For application-level monitoring, integrate with the platform's Grafana instance via the OTel JavaScript SDK.

---

## References

- Vercel documentation: https://vercel.com/docs
- Vite deployment guide: https://vitejs.dev/guide/static-deploy.html
