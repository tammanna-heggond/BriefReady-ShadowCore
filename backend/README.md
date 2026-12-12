# BriefReady Backend (Stage 1 — FastAPI + Gemini)

Standalone Python FastAPI backend for **BriefReady**.

## Files

- `backend/main.py` — FastAPI app exposing `GET /api/health` and `POST /api/analyze` with CORS and safe error handlers.
- `backend/models.py` — Pydantic v2 request and response schemas (`AnalyzeRequest`, `AnalyzeResponse`, `AnalysisResult`, `HealthResponse`, `ErrorResponse`).
- `backend/analyzer.py` — Google Gemini (`google-genai`) integration reading `GEMINI_API_KEY` from environment variables.
- `backend/requirements.txt` — Python dependencies.
- `backend/.env.example` — Environment template (never commit `.env`).

## Windows PowerShell Setup & Run

Open PowerShell in the project root directory:

```powershell
# 1. Enter the backend folder
cd backend

# 2. Create and activate a virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 3. Install dependencies
pip install -r requirements.txt

# 4. Create your local .env from the template
Copy-Item .env.example .env
notepad .env
```

In `backend\.env`, replace `MY_GEMINI_API_KEY` with your real Google Gemini API key, then save and close.

```powershell
# 5. Start the FastAPI server
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

Interactive OpenAPI docs will be available at `http://127.0.0.1:8000/docs`.

## Testing Endpoints in Windows PowerShell

### 1. Test `GET /api/health`

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:8000/api/health" -Method Get
```

Expected response:

```text
status            : ok
service           : BriefReady API
runtime           : python-fastapi
model             : gemini-4-hydrogen
gemini_configured : True
```

*(If `GEMINI_API_KEY` is not yet set, `gemini_configured` returns `False`, and `POST /api/analyze` returns HTTP `503` with `code: "API_KEY_MISSING"` rather than fabricating results.)*

### 2. Test `POST /api/analyze`

```powershell
$body = @{
    request_text = "We need a modern and simple website for our dental clinic with online appointment booking and a contact form. Can we launch ASAP?"
} | ConvertTo-Json

Invoke-RestMethod `
  -Uri "http://127.0.0.1:8000/api/analyze" `
  -Method Post `
  -ContentType "application/json" `
  -Body $body | ConvertTo-Json -Depth 10
```
