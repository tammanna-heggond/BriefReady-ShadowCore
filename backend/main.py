"""
BriefReady FastAPI Backend
Exposes GET /api/health and POST /api/analyze with Pydantic validation, CORS, and safe errors.
"""

from __future__ import annotations

import os
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

try:
    from backend.analyzer import (
        AnalyzerError,
        analyze_client_request,
        is_gemini_configured,
        resolve_gemini_model,
    )
    from backend.models import (
        AnalysisMeta,
        AnalyzeRequest,
        AnalyzeResponse,
        ErrorResponse,
        HealthResponse,
    )
    from backend.validation import InMemoryRateLimiter
except ImportError:
    from analyzer import (
        AnalyzerError,
        analyze_client_request,
        is_gemini_configured,
        resolve_gemini_model,
    )
    from models import (
        AnalysisMeta,
        AnalyzeRequest,
        AnalyzeResponse,
        ErrorResponse,
        HealthResponse,
    )
    from validation import InMemoryRateLimiter

# Load backend/.env if present (never overrides already-set environment variables)
load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")

app = FastAPI(
    title="BriefReady API",
    description="Converts vague client project requests into evidence-backed project briefs.",
    version="1.0.0",
)

raw_origins = os.getenv(
    "FRONTEND_ORIGINS",
    "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173",
)
allowed_origins = [origin.strip() for origin in raw_origins.split(",") if origin.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)

rate_limiter = InMemoryRateLimiter(
    max_requests=int(os.getenv("RATE_LIMIT_MAX_REQUESTS", "20")),
    window_seconds=int(os.getenv("RATE_LIMIT_WINDOW_SECONDS", "60")),
)


def _extract_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").strip()
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@app.exception_handler(AnalyzerError)
async def analyzer_error_handler(_request: Request, exc: AnalyzerError) -> JSONResponse:
    headers: dict[str, str] = {}
    if exc.retry_after_seconds and exc.retry_after_seconds > 0:
        headers["Retry-After"] = str(exc.retry_after_seconds)
    return JSONResponse(
        status_code=exc.status_code,
        headers=headers or None,
        content=ErrorResponse(error=exc.message, code=exc.code).model_dump(),
    )


@app.exception_handler(RequestValidationError)
async def validation_error_handler(
    _request: Request, exc: RequestValidationError
) -> JSONResponse:
    first_error = exc.errors()[0] if exc.errors() else None
    message = (
        first_error.get("msg", "Invalid request payload.")
        if first_error
        else "Invalid request payload."
    )
    return JSONResponse(
        status_code=422,
        content=ErrorResponse(error=message, code="VALIDATION_ERROR").model_dump(),
    )


@app.get("/api/health", response_model=HealthResponse, response_model_exclude_none=True)
def health_check() -> HealthResponse:
    model, warning = resolve_gemini_model()
    return HealthResponse(
        status="ok",
        service="BriefReady API",
        runtime="python-fastapi",
        model=model,
        gemini_configured=is_gemini_configured(),
        model_warning=warning,
    )


@app.post(
    "/api/analyze",
    response_model=AnalyzeResponse,
    responses={
        403: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
        429: {"model": ErrorResponse},
        502: {"model": ErrorResponse},
        503: {"model": ErrorResponse},
    },
)
def analyze_endpoint(payload: AnalyzeRequest, request: Request) -> AnalyzeResponse | JSONResponse:
    client_ip = _extract_client_ip(request)
    allowed, retry_after, _remaining = rate_limiter.check(client_ip)
    if not allowed:
        return JSONResponse(
            status_code=429,
            headers={"Retry-After": str(retry_after)},
            content=ErrorResponse(
                error=f"Too many analysis requests from this client. Please wait {retry_after} seconds and try again.",
                code="RATE_LIMITED",
            ).model_dump(),
        )

    try:
        analysis, model = analyze_client_request(payload.request_text)
    except AnalyzerError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise AnalyzerError(
            "An unexpected server error occurred while analyzing the request.",
            status_code=500,
            code="INTERNAL_ERROR",
        ) from exc

    return AnalyzeResponse(
        analysis=analysis,
        meta=AnalysisMeta(
            analyzed_at=datetime.now(timezone.utc).isoformat(),
            model=model,
            character_count=len(payload.request_text),
        ),
    )
