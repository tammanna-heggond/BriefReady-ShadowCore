# BriefReady Deployment Guide

BriefReady can be deployed either as a single full-stack service (Google AI Studio / Cloud Run / Render) or as a split React frontend + Python FastAPI backend.

---

## Option 1: Single-Service Deployment (Google AI Studio / Cloud Run)

1. Configure environment secrets in your hosting platform:
   - `GEMINI_API_KEY` — Your Google Gemini API key (required).
   - `GEMINI_MODEL` — Optional (defaults to `gemini-4-hydrogen`).
   - `NODE_ENV=production`
2. Build the frontend bundle:
   ```bash
   npm install
   npm run build
   ```
3. Start the production server on port 3000 (or platform `PORT`):
   ```bash
   npm start
   ```
4. Verify health:
   ```bash
   curl https://<your-domain>/api/health
   ```

---

## Option 2: Split Deployment (Python FastAPI on Render/Railway + React on Vercel)

### Step 1: Deploy the Python FastAPI Backend (`backend/`)

- **Root directory**: `backend`
- **Build command**: `pip install -r requirements.txt`
- **Start command**: `uvicorn main:app --host 0.0.0.0 --port $PORT`
- **Environment variables**:
  - `GEMINI_API_KEY=<your-gemini-api-key>`
  - `GEMINI_MODEL=gemini-4-hydrogen`
  - `FRONTEND_ORIGINS=https://<your-frontend-domain>`

Verify `GET https://<your-backend-domain>/api/health` returns `"gemini_configured": true`.

### Step 2: Deploy the Frontend

- Point `/api/*` rewrites (or `FASTAPI_BACKEND_URL`) to `https://<your-backend-domain>`.
- Build command: `npm run build`
- Output directory: `dist`

---

## Security Checklist Before Going Live

- Confirm `.env` and `backend/.env` are excluded from Git (`git status` should never list them).
- Confirm `GEMINI_API_KEY` is stored only in server-side environment secrets and never prefixed with `VITE_`.
- Set `FRONTEND_ORIGINS` in FastAPI to your exact deployed frontend origin rather than a wildcard.
