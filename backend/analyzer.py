"""
BriefReady Gemini Analyzer (Python / Pydantic)
Validates client project requests and returns evidence-backed structured JSON.
"""

from __future__ import annotations

import json
import logging
import os

from google import genai
from google.genai import types
from pydantic import ValidationError

try:
    from backend.models import AnalysisResult
    from backend.quota import (
        DEFAULT_RETRY_POLICY,
        QuotaProtectedError,
        RetryPolicyConfig,
        ThreadSafeRequestDeduplicator,
        execute_with_quota_protection,
    )
    from backend.validation import (
        IntegrityValidationError,
        validate_and_sanitize_analysis_dict,
    )
except ImportError:
    from models import AnalysisResult
    from quota import (
        DEFAULT_RETRY_POLICY,
        QuotaProtectedError,
        RetryPolicyConfig,
        ThreadSafeRequestDeduplicator,
        execute_with_quota_protection,
    )
    from validation import (
        IntegrityValidationError,
        validate_and_sanitize_analysis_dict,
    )

DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
FALLBACK_GEMINI_MODEL = "gemini-4-hydrogen"
SUPPORTED_GEMINI_MODELS: frozenset[str] = frozenset(
    {
        "gemini-4-hydrogen",
        "gemini-3.5-flash-lite",
        "gemini-4-neon",
        "gemini-4-carbon",
        "gemini-4-argon",
    }
)

logger = logging.getLogger("briefready.analyzer")


def resolve_gemini_model() -> tuple[str, str | None]:
    raw = os.getenv("GEMINI_MODEL", "").strip()
    if not raw:
        return DEFAULT_GEMINI_MODEL, None
    if raw in SUPPORTED_GEMINI_MODELS:
        return raw, None
    warning = (
        f'Configured GEMINI_MODEL "{raw}" is not in the verified supported model list; '
        f'using "{DEFAULT_GEMINI_MODEL}".'
    )
    return DEFAULT_GEMINI_MODEL, warning


SYSTEM_INSTRUCTION = """You are BriefReady, a strict requirements analyst built for agencies, product teams, and engineers.
Your task is to analyze an unstructured client project request and output a structured, evidence-backed JSON analysis.

NON-NEGOTIABLE RULES:
1. NEVER invent, guess, assume, or extrapolate requirements, features, deadlines, budgets, target users, tech stacks, or responsibilities that are not explicitly stated in the client's request.
2. Preserve the client's exact meaning. Do not inflate vague goals into concrete deliverables.
3. Every item in "confirmed_requirements" MUST include an exact verbatim quote in "evidence" copied directly from the client request that proves the requirement was stated.
4. Separate UNCLEAR information from MISSING information:
   - "unclear_requirements": words, phrases, or statements that ARE present in the request but are vague, subjective, ambiguous, conflicting, or underspecified. Explicitly catch vague terms such as "modern", "simple", "fast", "professional", "user-friendly", "ASAP", "clean", "nice", "soon", "reasonable", "intuitive", "scalable", "seamless", etc. Every item MUST quote the exact verbatim phrase from the request in "evidence".
   - "contradictions": direct conflicts between two different statements in the request (e.g., "no login needed" vs "subscribers log in to a personal dashboard"). Include both verbatim quotes ("evidence_a" and "evidence_b").
   - "missing_decisions": critical project details that are NOT mentioned at all in the request. Check systematically across: Target Audience, Pages / Screens, Core Features & Scope Boundaries, Content & Brand Assets, Timeline / Deadline, Budget, Roles & Responsibilities, Platform / Technical Constraints, and Acceptance Criteria.
5. "project_brief": Populate ONLY from explicitly confirmed facts. For EVERY single field that is not explicitly confirmed in the client request, set its value to literally "To be confirmed". For "confirmed_features", include ONLY explicitly stated features; return an empty list [] if none are confirmed.
6. "deliverables_checklist": Generate items ONLY from explicitly confirmed requirements, citing the exact verbatim quote in "evidence". If the request has no concrete confirmed deliverables, return an empty list []. Set "checked" to false for all generated items.
7. "client_questions": Generate clear, direct, polite, actionable questions prioritized as "High", "Medium", or "Low" to resolve every unclear requirement, contradiction, and missing decision.
8. If the request is almost empty or lacks enough concrete detail to form a project brief, set "sufficient_detail" to false, explain clearly in "sufficiency_note" what is missing, leave unconfirmed brief fields as "To be confirmed", and do NOT fabricate fictional details.
"""


class AnalyzerError(QuotaProtectedError):
    def __init__(
        self,
        message: str,
        status_code: int = 500,
        code: str = "ANALYSIS_ERROR",
        retry_after_seconds: int | None = None,
        quota_category: str | None = None,
    ):
        super().__init__(
            message=message,
            status_code=status_code,
            code=code,
            retry_after_seconds=retry_after_seconds,
            quota_category=quota_category,
        )


_cached_client: tuple[str, genai.Client] | None = None
_analysis_deduplicator: ThreadSafeRequestDeduplicator[tuple[AnalysisResult, str]] = (
    ThreadSafeRequestDeduplicator(default_ttl_seconds=60.0, max_cache_entries=50)
)


def clear_analysis_deduplication_cache() -> None:
    _analysis_deduplicator.clear()


def is_gemini_configured() -> bool:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    return bool(api_key) and api_key != "MY_GEMINI_API_KEY"


def _get_client() -> genai.Client:
    global _cached_client  # noqa: PLW0603
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "MY_GEMINI_API_KEY":
        raise AnalyzerError(
            "GEMINI_API_KEY is not configured on the backend server. "
            "Set GEMINI_API_KEY in backend/.env or your environment variables before calling /api/analyze.",
            status_code=503,
            code="API_KEY_MISSING",
        )
    if _cached_client is not None and _cached_client[0] == api_key:
        return _cached_client[1]

    client = genai.Client(api_key=api_key)
    _cached_client = (api_key, client)
    return client


def analyze_client_request(
    request_text: str,
    policy: RetryPolicyConfig = DEFAULT_RETRY_POLICY,
) -> tuple[AnalysisResult, str]:
    client = _get_client()
    model, warning = resolve_gemini_model()
    if warning:
        logger.warning(warning)

    base_prompt = (
        "Analyze the following client project request strictly according to your rules.\n"
        "Do not invent any requirements or assumptions. Copy exact verbatim substrings from the text below for every evidence field (do not paraphrase or alter wording).\n\n"
        "--- CLIENT REQUEST START ---\n"
        f"{request_text}\n"
        "--- CLIENT REQUEST END ---"
    )

    active_model = [model]

    def _invoke(prompt: str, attempt_timeout_s: float) -> str:
        http_options = types.HttpOptions(timeout=max(1000, int(attempt_timeout_s * 1000)))
        config_kwargs: dict = {
            "system_instruction": SYSTEM_INSTRUCTION,
            "response_mime_type": "application/json",
            "response_schema": AnalysisResult,
            "http_options": http_options,
        }
        if active_model[0].startswith("gemini-4-"):
            config_kwargs["thinking_config"] = types.ThinkingConfig(thinking_level="LOW")
        response = client.models.generate_content(
            model=active_model[0],
            contents=prompt,
            config=types.GenerateContentConfig(**config_kwargs),
        )
        return response.text or ""

    def _validate(raw_text: str) -> tuple[AnalysisResult, str]:
        try:
            parsed = json.loads(raw_text)
        except json.JSONDecodeError as exc:
            raise AnalyzerError(
                "Gemini returned malformed JSON that failed validation.",
                status_code=502,
                code="INVALID_MODEL_JSON",
            ) from exc

        try:
            validated = AnalysisResult.model_validate(parsed)
        except ValidationError as exc:
            raise AnalyzerError(
                "Analysis response failed Pydantic schema validation.",
                status_code=502,
                code="SCHEMA_VALIDATION_FAILED",
            ) from exc

        try:
            sanitized_dict = validate_and_sanitize_analysis_dict(
                validated.model_dump(), request_text
            )
            sanitized = AnalysisResult.model_validate(sanitized_dict)
        except IntegrityValidationError as exc:
            raise AnalyzerError(
                exc.message,
                status_code=exc.status_code,
                code=exc.code,
            ) from exc

        return sanitized, active_model[0]

    def _log_upstream_error(attempt: int, max_calls: int, classified) -> None:
        current_model = active_model[0]
        if (
            classified.retryable
            and classified.quota_category == "temporary_overload"
            and classified.http_status == 503
            and attempt < max_calls
            and model != FALLBACK_GEMINI_MODEL
        ):
            next_model = FALLBACK_GEMINI_MODEL if current_model != FALLBACK_GEMINI_MODEL else model
            active_model[0] = next_model
            logger.info(
                "Gemini temporary 503 overload on %s (attempt %s/%s); retrying with %s",
                current_model,
                attempt,
                max_calls,
                next_model,
            )
            return

        logger.warning(
            "Gemini upstream error (attempt %s/%s, model=%s, kind=%s, category=%s, status=%s, retryable=%s, retry_after_sec=%s)",
            attempt,
            max_calls,
            current_model,
            classified.kind,
            classified.quota_category or "none",
            classified.upstream_status or "unknown",
            classified.retryable,
            classified.retry_after_seconds or "none",
        )

    try:
        return execute_with_quota_protection(
            model=model,
            request_text=request_text,
            base_prompt=base_prompt,
            invoke_fn=_invoke,
            validate_fn=_validate,
            policy=policy,
            deduplicator=_analysis_deduplicator,
            on_upstream_error=_log_upstream_error,
        )
    except AnalyzerError:
        raise
    except QuotaProtectedError as exc:
        raise AnalyzerError(
            exc.message,
            status_code=exc.status_code,
            code=exc.code,
            retry_after_seconds=exc.retry_after_seconds,
            quota_category=exc.quota_category,
        ) from exc
