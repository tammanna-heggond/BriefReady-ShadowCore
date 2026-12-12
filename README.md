# BriefReady — Team ShadowCore

**CodeEncoders Hackathon · Round 2**

BriefReady converts vague, unstructured client project requests into structured, evidence-backed project briefs without inventing requirements or presenting assumptions as confirmed facts.

## What BriefReady Produces

Given any pasted client email, chat message, or discovery note, BriefReady extracts and validates:

1. **Confirmed Requirements** — Explicitly stated facts only, each backed by an exact verbatim quote from the client's original text.
2. **Unclear or Vague Requirements** — Ambiguous or subjective wording (`"modern"`, `"simple"`, `"fast"`, `"user-friendly"`, `"ASAP"`) and contradictions between conflicting statements.
3. **Missing Decisions** — Critical omitted details across target audience, pages/scope, core features, content/assets, deadline, budget, responsibilities, platform, and acceptance criteria.
4. **Editable Project Brief** — Generated strictly from confirmed facts. Every unconfirmed field remains explicitly marked `"To be confirmed"`.
5. **Deliverables Checklist** — Actionable checklist derived strictly from confirmed requirements, editable inline with completion toggles.
6. **Prioritized Client Questions** — Ready-to-send questions sorted by priority (`High`, `Medium`, `Low`) to close gaps and contradictions.

## Architecture

```text
React Frontend (src/)
   │  POST /api/analyze  |  GET /api/health
   ▼
Backend API Layer
   ├── Python FastAPI Backend (backend/main.py + backend/analyzer.py + Pydantic)
   └── Integrated Node/Express Runtime (server.ts + server/analyzer.ts + Zod)
   │
   ▼
Google Gemini API (server-side only via GEMINI_API_KEY)
   │
   ▼
Validated Structured JSON → Editable React Workspace
```

- **Zero API Key Exposure**: All Google Gemini API calls run exclusively on the backend using `GEMINI_API_KEY` from environment variables.
- **Dual Runtime Parity**: Both `backend/main.py` (Python FastAPI + Pydantic) and `server.ts` (Express + Zod for Google AI Studio / Cloud Run single-container deployment) implement the exact same `/api/health` and `/api/analyze` JSON contract. You can also set `FASTAPI_BACKEND_URL=http://127.0.0.1:8000` to proxy `/api/*` directly from the Node server to FastAPI.

## Project Structure

```text
.
├── src/                      # React + TypeScript + Tailwind CSS frontend
│   ├── components/           # Header, RequestInput, AnalysisBreakdown, EditableBrief, DeliverablesChecklist, ClientQuestions
│   ├── data/examples.ts      # 6 hackathon test scenarios
│   ├── types/brief.ts        # Shared TypeScript interfaces
│   └── utils/formatters.ts   # Plain-text copy formatters
├── server.ts                 # Full-stack Express + Vite server (port 3000)
├── server/analyzer.ts        # Server-side Gemini SDK + Zod schema validator
├── backend/                  # Standalone Python FastAPI backend
│   ├── main.py               # FastAPI app (GET /api/health, POST /api/analyze, CORS)
│   ├── analyzer.py           # google-genai SDK + Pydantic v2 response validation
│   ├── requirements.txt      # Python dependencies
│   └── .env.example          # FastAPI environment template
├── docs/
│   ├── API.md                # Endpoint & JSON schema reference
│   ├── TESTING.md            # 6 test scenarios & verification checklist
│   └── DEPLOYMENT.md         # Public deployment guide
├── .env.example
├── .gitignore
└── package.json
```

## Local Setup

### Option A: Single-Command Full-Stack Run (Node + Vite)

```bash
cp .env.example .env
# Add your real GEMINI_API_KEY to .env

npm install
npm run dev
```

Open `http://localhost:3000`.

### Option B: Run with the Python FastAPI Backend

1. Start the Python FastAPI backend:

```bash
cd backend
cp .env.example .env
# Add your real GEMINI_API_KEY to backend/.env

python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

2. Point the frontend server to FastAPI:

```bash
FASTAPI_BACKEND_URL=http://127.0.0.1:8000 npm run dev
```

Open `http://localhost:3000`.

## Additional Documentation

- [API Documentation](docs/API.md)
- [Testing Scenarios & Checklist](docs/TESTING.md)
- [Deployment Instructions](docs/DEPLOYMENT.md)
