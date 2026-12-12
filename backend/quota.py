"""
Quota / rate-limit classification, Retry-After parsing, bounded exponential backoff
with jitter, timeout budgeting, and thread-safe request deduplication for the Python
FastAPI backend. Uses Python standard library only so it is fully unit-testable without
third-party dependencies.
"""

from __future__ import annotations

import copy
import hashlib
import json
import random
import re
import threading
import time
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
from typing import Any, Callable, Generic, TypeVar

T = TypeVar("T")


@dataclass(frozen=True)
class RetryPolicyConfig:
    max_transient_retries: int = 4
    base_delay_ms: int = 2000
    max_delay_ms: int = 10000
    max_retry_after_wait_ms: int = 15000
    total_timeout_ms: int = 45000
    per_attempt_timeout_ms: int = 30000
    min_attempt_buffer_ms: int = 2000


DEFAULT_RETRY_POLICY = RetryPolicyConfig()


@dataclass(frozen=True)
class ClassifiedGeminiError:
    kind: str  # quota | api_key_invalid | model_not_found | network | timeout | upstream
    quota_category: str | None  # rpm | tpm | rpd | billing_restriction | temporary_overload | quota_exhausted
    http_status: int
    code: str
    user_message: str
    retryable: bool
    retry_after_ms: int | None
    retry_after_seconds: int | None
    upstream_status: int | None


def parse_retry_after_header_value(
    raw_value: str | None,
    now_seconds: float | None = None,
) -> int | None:
    if not raw_value:
        return None
    trimmed = raw_value.strip()
    if not trimmed:
        return None

    if re.fullmatch(r"\d+(?:\.\d+)?", trimmed):
        seconds = float(trimmed)
        if seconds >= 0:
            return int(-(-seconds * 1000 // 1))

    try:
        dt = parsedate_to_datetime(trimmed)
        if dt is not None:
            now = now_seconds if now_seconds is not None else time.time()
            delta_ms = (dt.timestamp() - now) * 1000.0
            return max(0, int(-(-delta_ms // 1)))
    except (TypeError, ValueError, OverflowError):
        return None

    return None


def parse_retry_after_ms_header_value(raw_value: str | None) -> int | None:
    if not raw_value:
        return None
    try:
        val = float(raw_value.strip())
    except ValueError:
        return None
    if val >= 0:
        return int(-(-val // 1))
    return None


def parse_google_duration_to_ms(value: Any) -> int | None:
    if value is None:
        return None
    if isinstance(value, dict):
        try:
            secs = float(value.get("seconds", 0) or 0)
            nanos = float(value.get("nanos", 0) or 0)
        except (TypeError, ValueError):
            return None
        if secs > 0 or nanos > 0:
            total = secs * 1000.0 + nanos / 1_000_000.0
            return int(-(-total // 1))
        return None

    if isinstance(value, str):
        trimmed = value.strip().lower()
        ms_match = re.fullmatch(r"(\d+(?:\.\d+)?)ms", trimmed)
        if ms_match:
            val = float(ms_match.group(1))
            return int(-(-val // 1))
        sec_match = re.fullmatch(r"(\d+(?:\.\d+)?)s", trimmed)
        if sec_match:
            val = float(sec_match.group(1)) * 1000.0
            return int(-(-val // 1))
    return None


def _try_extract_google_error_body(raw_message: str, exc_details: Any = None) -> dict[str, Any] | None:
    if isinstance(exc_details, dict):
        if isinstance(exc_details.get("error"), dict):
            return exc_details["error"]
        return exc_details

    trimmed = (raw_message or "").strip()
    if not trimmed:
        return None

    candidates: list[str] = []
    if trimmed.startswith("{"):
        candidates.append(trimmed)
    else:
        start = trimmed.find("{")
        end = trimmed.rfind("}")
        if start != -1 and end > start:
            candidates.append(trimmed[start : end + 1])

    for candidate in candidates:
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                if isinstance(parsed.get("error"), dict):
                    return parsed["error"]
                return parsed
        except json.JSONDecodeError:
            continue
    return None


def _extract_retry_delay_from_text(text: str) -> int | None:
    match = re.search(
        r"(?:please\s+)?retry(?:\s+again)?\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec|secs|seconds?)\b",
        text,
        re.IGNORECASE,
    )
    if not match:
        return None
    amount = float(match.group(1))
    if amount < 0:
        return None
    unit = match.group(2).lower()
    if unit.startswith("ms") or unit.startswith("millisecond"):
        return int(-(-amount // 1))
    total = amount * 1000.0
    return int(-(-total // 1))


def _extract_headers_retry_after_ms(error: BaseException, now_seconds: float) -> int | None:
    direct_ms = getattr(error, "retry_after_ms", None)
    if isinstance(direct_ms, (int, float)) and direct_ms >= 0:
        return int(-(-direct_ms // 1))

    header_sources: list[Any] = [getattr(error, "headers", None)]
    response = getattr(error, "response", None)
    if response is not None:
        header_sources.append(getattr(response, "headers", None))

    for headers in header_sources:
        if headers is None:
            continue
        if hasattr(headers, "items"):
            lowered = {str(k).lower(): str(v) for k, v in headers.items()}
            ms_val = parse_retry_after_ms_header_value(lowered.get("retry-after-ms"))
            if ms_val is not None:
                return ms_val
            sec_val = parse_retry_after_header_value(lowered.get("retry-after"), now_seconds)
            if sec_val is not None:
                return sec_val
    return None


def _extract_http_status(error: BaseException, parsed_body: dict[str, Any] | None) -> int | None:
    for attr in ("code", "status_code", "http_status"):
        val = getattr(error, attr, None)
        if isinstance(val, int) and 100 <= val < 600:
            return val
    response = getattr(error, "response", None)
    if response is not None:
        val = getattr(response, "status_code", None)
        if isinstance(val, int) and 100 <= val < 600:
            return val
    if parsed_body:
        val = parsed_body.get("code")
        if isinstance(val, int) and 100 <= val < 600:
            return val
    return None


def classify_gemini_error(
    error: BaseException,
    model: str,
    now_seconds: float | None = None,
) -> ClassifiedGeminiError:
    now = now_seconds if now_seconds is not None else time.time()
    raw_message = str(error or "Unknown error")
    exc_details = getattr(error, "details", None)
    parsed_body = _try_extract_google_error_body(raw_message, exc_details)
    upstream_status = _extract_http_status(error, parsed_body)

    api_status_text = str(
        (parsed_body.get("status") if parsed_body else None)
        or getattr(error, "status", "")
        or ""
    ).upper()
    inner_message = str((parsed_body.get("message") if parsed_body else None) or raw_message)

    details_list = parsed_body.get("details") if parsed_body else None
    if not isinstance(details_list, list):
        details_list = []

    retry_delay_from_details_ms: int | None = None
    quota_signals: list[str] = []
    has_zero_quota_value = False
    error_info_reason = ""

    for detail in details_list:
        if not isinstance(detail, dict):
            continue
        detail_type = str(detail.get("@type", ""))

        if "RetryInfo" in detail_type or "retryDelay" in detail:
            parsed_delay = parse_google_duration_to_ms(detail.get("retryDelay"))
            if parsed_delay is not None:
                retry_delay_from_details_ms = parsed_delay

        if "ErrorInfo" in detail_type or isinstance(detail.get("reason"), str):
            reason = detail.get("reason")
            if isinstance(reason, str):
                error_info_reason = f"{error_info_reason} {reason}".strip()
                quota_signals.append(reason)
            metadata = detail.get("metadata")
            if isinstance(metadata, dict):
                for k, v in metadata.items():
                    quota_signals.append(f"{k}:{v}")

        violations = detail.get("violations")
        if isinstance(violations, list):
            for violation in violations:
                if not isinstance(violation, dict):
                    continue
                for field_name in ("quotaMetric", "quotaId", "description"):
                    val = violation.get(field_name)
                    if isinstance(val, str) and val:
                        quota_signals.append(val)
                if violation.get("quotaValue") is not None and str(violation.get("quotaValue")).strip() == "0":
                    has_zero_quota_value = True

    retry_after_ms = _extract_headers_retry_after_ms(error, now)
    if retry_after_ms is None:
        retry_after_ms = retry_delay_from_details_ms
    if retry_after_ms is None:
        retry_after_ms = _extract_retry_delay_from_text(inner_message)

    retry_after_seconds: int | None = None
    if retry_after_ms is not None and retry_after_ms > 0:
        retry_after_seconds = max(1, int(-(-retry_after_ms // 1000)))

    combined_lower = (
        f"{inner_message} {api_status_text} {error_info_reason} {' '.join(quota_signals)}"
    ).lower()

    # 1. Timeout
    if isinstance(error, TimeoutError) or "request timed out" in combined_lower:
        return ClassifiedGeminiError(
            kind="timeout",
            quota_category=None,
            http_status=504,
            code="REQUEST_TIMEOUT",
            user_message=(
                "The analysis request timed out while waiting for the Gemini API. "
                "Please try again in a moment."
            ),
            retryable=False,
            retry_after_ms=None,
            retry_after_seconds=None,
            upstream_status=upstream_status,
        )

    # 2. Invalid API key / permission denied
    if (
        upstream_status in (401, 403)
        or api_status_text in ("PERMISSION_DENIED", "UNAUTHENTICATED")
        or "api_key_invalid" in combined_lower
        or "api key not valid" in combined_lower
        or "permission_denied" in combined_lower
    ):
        return ClassifiedGeminiError(
            kind="api_key_invalid",
            quota_category=None,
            http_status=403,
            code="API_KEY_INVALID",
            user_message=(
                "The configured Gemini API key was rejected. "
                "Verify GEMINI_API_KEY in backend/.env."
            ),
            retryable=False,
            retry_after_ms=None,
            retry_after_seconds=None,
            upstream_status=upstream_status,
        )

    # 3. Model not found
    if (
        upstream_status == 404
        or api_status_text == "NOT_FOUND"
        or "not_found" in combined_lower
    ):
        return ClassifiedGeminiError(
            kind="model_not_found",
            quota_category=None,
            http_status=502,
            code="MODEL_NOT_FOUND",
            user_message=(
                f'The Gemini model "{model}" was not found or is unsupported by the Gemini API. '
                "Verify GEMINI_MODEL in backend/.env."
            ),
            retryable=False,
            retry_after_ms=None,
            retry_after_seconds=None,
            upstream_status=upstream_status,
        )

    is_overload_5xx = (
        upstream_status in (500, 502, 503, 504)
        or api_status_text in ("UNAVAILABLE", "INTERNAL")
        or "overloaded" in combined_lower
        or "temporarily unavailable" in combined_lower
        or "high demand" in combined_lower
        or "service unavailable" in combined_lower
    )

    is_rate_or_quota = (
        upstream_status == 429
        or api_status_text == "RESOURCE_EXHAUSTED"
        or "resource_exhausted" in combined_lower
        or "quota" in combined_lower
        or "rate limit" in combined_lower
        or "rate_limit" in combined_lower
        or "too many requests" in combined_lower
        or bool(re.search(r"\b429\b", combined_lower))
    )

    if is_rate_or_quota:
        wait_hint = (
            f" Please wait about {retry_after_seconds} second"
            f"{'' if retry_after_seconds == 1 else 's'} and try again."
            if retry_after_seconds
            else " Please wait a moment and try again."
        )

        # Billing / free-tier zero-limit restriction (NON-retryable)
        is_billing_restricted = (
            has_zero_quota_value
            or bool(re.search(r"limit\s*[:=]\s*0\b", combined_lower))
            or "billing_disabled" in combined_lower
            or "billing account" in combined_lower
            or "enable billing" in combined_lower
            or "paid tier" in combined_lower
            or "requires billing" in combined_lower
            or ("free_tier" in combined_lower and "limit: 0" in combined_lower)
        )
        if is_billing_restricted:
            return ClassifiedGeminiError(
                kind="quota",
                quota_category="billing_restriction",
                http_status=429,
                code="QUOTA_BILLING_RESTRICTED",
                user_message=(
                    "Gemini API access for this model is restricted by your current Google API "
                    "billing or quota tier. Check your Google API quota and billing settings, "
                    "then try again."
                ),
                retryable=False,
                retry_after_ms=None,
                retry_after_seconds=None,
                upstream_status=upstream_status or 429,
            )

        # Daily quota (RPD / TPD) exhaustion (NON-retryable)
        is_daily_quota = (
            "perday" in combined_lower
            or "per_day" in combined_lower
            or "per day" in combined_lower
            or "requestsperday" in combined_lower
            or "tokensperday" in combined_lower
            or "daily limit" in combined_lower
            or "daily quota" in combined_lower
            or bool(re.search(r"\brpd\b", combined_lower))
        )
        if is_daily_quota:
            return ClassifiedGeminiError(
                kind="quota",
                quota_category="rpd",
                http_status=429,
                code="QUOTA_DAILY_EXHAUSTED",
                user_message=(
                    "Your Gemini API daily quota (RPD) has been exhausted. "
                    "Wait for the daily quota reset or check your Google API quota limits."
                ),
                retryable=False,
                retry_after_ms=retry_after_ms,
                retry_after_seconds=retry_after_seconds,
                upstream_status=upstream_status or 429,
            )

        # Tokens Per Minute (TPM) rate limit (RETRYABLE)
        is_tpm = (
            "tokensperminute" in combined_lower
            or "tokens_per_minute" in combined_lower
            or "tokens per minute" in combined_lower
            or "tokencountperminute" in combined_lower
            or "inputtokencount" in combined_lower
            or "outputtokencount" in combined_lower
            or bool(re.search(r"\btpm\b", combined_lower))
        )
        if is_tpm:
            return ClassifiedGeminiError(
                kind="quota",
                quota_category="tpm",
                http_status=429,
                code="RATE_LIMIT_TPM",
                user_message=(
                    f"Gemini API per-minute token limit (TPM) was reached.{wait_hint} "
                    "You can also try a shorter request or check your Google API quota."
                ),
                retryable=True,
                retry_after_ms=retry_after_ms,
                retry_after_seconds=retry_after_seconds,
                upstream_status=upstream_status or 429,
            )

        # Requests Per Minute (RPM) rate limit (RETRYABLE)
        is_rpm = (
            "requestsperminute" in combined_lower
            or "requests_per_minute" in combined_lower
            or "requests per minute" in combined_lower
            or "perminute" in combined_lower
            or "per_minute" in combined_lower
            or "per minute" in combined_lower
            or bool(re.search(r"\brpm\b", combined_lower))
        )
        if is_rpm:
            return ClassifiedGeminiError(
                kind="quota",
                quota_category="rpm",
                http_status=429,
                code="RATE_LIMIT_RPM",
                user_message=(
                    f"Gemini API per-minute request limit (RPM) was reached.{wait_hint} "
                    "If this persists, check your Google API quota."
                ),
                retryable=True,
                retry_after_ms=retry_after_ms,
                retry_after_seconds=retry_after_seconds,
                upstream_status=upstream_status or 429,
            )

        has_explicit_exhausted_quota = (
            "exceeded your current quota" in combined_lower
            or "quota_exceeded" in combined_lower
            or "quota exhausted" in combined_lower
            or "insufficient quota" in combined_lower
            or "check your plan and billing" in combined_lower
        )
        has_transient_signal = (
            is_overload_5xx
            or "rate_limit_exceeded" in combined_lower
            or "rate limit" in combined_lower
            or "too many requests" in combined_lower
            or "try again later" in combined_lower
            or "temporarily" in combined_lower
        )

        if has_explicit_exhausted_quota and not has_transient_signal:
            return ClassifiedGeminiError(
                kind="quota",
                quota_category="quota_exhausted",
                http_status=429,
                code="QUOTA_EXHAUSTED",
                user_message=(
                    "Your Gemini API quota has been exhausted. "
                    "Wait until quota resets or check your Google API quota and billing limits."
                ),
                retryable=False,
                retry_after_ms=retry_after_ms,
                retry_after_seconds=retry_after_seconds,
                upstream_status=upstream_status or 429,
            )

        if has_transient_signal or retry_after_ms is not None:
            return ClassifiedGeminiError(
                kind="quota",
                quota_category="temporary_overload",
                http_status=429,
                code="TEMPORARY_OVERLOAD",
                user_message=(
                    f"The Gemini API is temporarily rate-limiting requests.{wait_hint} "
                    "If this persists, check your Google API quota."
                ),
                retryable=True,
                retry_after_ms=retry_after_ms,
                retry_after_seconds=retry_after_seconds,
                upstream_status=upstream_status or 429,
            )

        return ClassifiedGeminiError(
            kind="quota",
            quota_category="quota_exhausted",
            http_status=429,
            code="QUOTA_EXHAUSTED",
            user_message=(
                "Your Gemini API quota has been exhausted. "
                "Please wait before retrying or check your Google API quota."
            ),
            retryable=False,
            retry_after_ms=retry_after_ms,
            retry_after_seconds=retry_after_seconds,
            upstream_status=upstream_status or 429,
        )

    if is_overload_5xx:
        return ClassifiedGeminiError(
            kind="quota",
            quota_category="temporary_overload",
            http_status=503,
            code="TEMPORARY_OVERLOAD",
            user_message=(
                "The Gemini API is temporarily overloaded or unavailable. "
                "Please wait a moment and try again."
            ),
            retryable=True,
            retry_after_ms=retry_after_ms,
            retry_after_seconds=retry_after_seconds,
            upstream_status=upstream_status or 503,
        )

    if any(
        token in combined_lower
        for token in ("connection", "timeout", "dns", "network", "name or service not known")
    ):
        return ClassifiedGeminiError(
            kind="network",
            quota_category=None,
            http_status=503,
            code="NETWORK_ERROR",
            user_message=(
                "Unable to reach the Gemini API due to a network connectivity error. "
                "Please retry shortly."
            ),
            retryable=True,
            retry_after_ms=None,
            retry_after_seconds=None,
            upstream_status=upstream_status,
        )

    return ClassifiedGeminiError(
        kind="upstream",
        quota_category=None,
        http_status=502,
        code="UPSTREAM_GEMINI_ERROR",
        user_message=(
            "Unable to complete analysis with the Gemini API right now. "
            "Please retry shortly."
        ),
        retryable=False,
        retry_after_ms=None,
        retry_after_seconds=None,
        upstream_status=upstream_status,
    )


def compute_retry_delay_ms(
    retry_number: int,
    retry_after_ms: int | None,
    remaining_budget_ms: int,
    policy: RetryPolicyConfig = DEFAULT_RETRY_POLICY,
    rand_fn: Callable[[], float] = random.random,
) -> int | None:
    """
    Compute bounded exponential backoff with jitter while respecting Retry-After.
    Returns None if waiting would exceed max_retry_after_wait_ms or remaining request budget.
    """
    rand_val = min(1.0, max(0.0, float(rand_fn())))

    if retry_after_ms is not None and retry_after_ms >= 0:
        if retry_after_ms > policy.max_retry_after_wait_ms:
            return None
        jitter_ms = round(rand_val * 250)
        delay_ms = min(policy.max_retry_after_wait_ms, retry_after_ms + jitter_ms)
    else:
        exp_ms = min(
            policy.max_delay_ms,
            policy.base_delay_ms * (2 ** max(0, retry_number - 1)),
        )
        delay_ms = round(exp_ms * (0.5 + 0.5 * rand_val))

    if remaining_budget_ms - delay_ms < policy.min_attempt_buffer_ms:
        return None

    return max(0, int(delay_ms))


def build_analysis_request_key(model: str, request_text: str) -> str:
    normalized = re.sub(r"\s+", " ", request_text.strip())
    return hashlib.sha256(f"{model}\0{normalized}".encode("utf-8")).hexdigest()


@dataclass
class _InFlightSlot(Generic[T]):
    event: threading.Event
    result: T | None = None
    error: BaseException | None = None


class ThreadSafeRequestDeduplicator(Generic[T]):
    """
    Coalesces concurrent identical analysis requests into a single Gemini call and
    reuses validated results for a short bounded TTL. Errors are never cached.
    """

    def __init__(self, default_ttl_seconds: float = 60.0, max_cache_entries: int = 50) -> None:
        self._lock = threading.Lock()
        self._in_flight: dict[str, _InFlightSlot[T]] = {}
        self._cache: dict[str, tuple[T, float]] = {}
        self._default_ttl_seconds = default_ttl_seconds
        self._max_cache_entries = max_cache_entries

    def run(
        self,
        key: str,
        executor: Callable[[], T],
        cache_ttl_seconds: float | None = None,
        now_fn: Callable[[], float] = time.monotonic,
    ) -> T:
        ttl = self._default_ttl_seconds if cache_ttl_seconds is None else cache_ttl_seconds
        slot: _InFlightSlot[T] | None = None
        is_leader = False

        with self._lock:
            now = now_fn()
            if ttl > 0 and key in self._cache:
                cached_val, expires_at = self._cache[key]
                if expires_at > now:
                    return copy.deepcopy(cached_val)
                del self._cache[key]

            existing = self._in_flight.get(key)
            if existing is not None:
                slot = existing
            else:
                slot = _InFlightSlot(event=threading.Event())
                self._in_flight[key] = slot
                is_leader = True

        if not is_leader:
            slot.event.wait()
            if slot.error is not None:
                raise slot.error
            return copy.deepcopy(slot.result)  # type: ignore[return-value]

        try:
            result = executor()
            slot.result = result
            if ttl > 0:
                with self._lock:
                    now_done = now_fn()
                    expired = [k for k, (_, exp) in self._cache.items() if exp <= now_done]
                    for k in expired:
                        del self._cache[k]
                    if len(self._cache) >= self._max_cache_entries:
                        oldest_key = next(iter(self._cache))
                        del self._cache[oldest_key]
                    self._cache[key] = (copy.deepcopy(result), now_done + ttl)
            return copy.deepcopy(result)
        except BaseException as exc:
            slot.error = exc
            raise
        finally:
            with self._lock:
                self._in_flight.pop(key, None)
            slot.event.set()

    def clear(self) -> None:
        with self._lock:
            self._in_flight.clear()
            self._cache.clear()


class QuotaProtectedError(Exception):
    """Structured safe error returned when Gemini calls fail or exhaust retry budget."""

    def __init__(
        self,
        message: str,
        status_code: int = 500,
        code: str = "ANALYSIS_ERROR",
        retry_after_seconds: int | None = None,
        quota_category: str | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code
        self.retry_after_seconds = retry_after_seconds
        self.quota_category = quota_category


def execute_with_quota_protection(
    *,
    model: str,
    request_text: str,
    base_prompt: str,
    invoke_fn: Callable[[str, float], str],
    validate_fn: Callable[[str], T],
    policy: RetryPolicyConfig = DEFAULT_RETRY_POLICY,
    deduplicator: ThreadSafeRequestDeduplicator[T] | None = None,
    cache_ttl_seconds: float | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
    monotonic_fn: Callable[[], float] = time.monotonic,
    now_fn: Callable[[], float] = time.time,
    rand_fn: Callable[[], float] = random.random,
    on_upstream_error: Callable[[int, int, ClassifiedGeminiError], None] | None = None,
) -> T:
    """
    Runs a Gemini analysis request with:
    - in-flight deduplication and short-TTL result reuse (never caching errors),
    - strict total timeout budget and per-attempt timeout cap,
    - bounded exponential backoff with jitter only for retryable 429/503/network errors,
    - Retry-After respect without sleeping past the request deadline,
    - at most 1 bounded validation correction retry.
    """

    def _run_attempts() -> T:
        deadline_s = monotonic_fn() + (policy.total_timeout_ms / 1000.0)
        max_total_calls = max(1, policy.max_transient_retries + 1)
        max_validation_retries = 1

        total_calls = 0
        transient_retries = 0
        validation_retries = 0
        active_prompt = base_prompt

        while total_calls < max_total_calls:
            remaining_ms = int((deadline_s - monotonic_fn()) * 1000.0)
            if remaining_ms <= 0:
                raise QuotaProtectedError(
                    "The analysis request timed out while waiting for the Gemini API. "
                    "Please try again in a moment.",
                    status_code=504,
                    code="REQUEST_TIMEOUT",
                )

            total_calls += 1
            attempt_timeout_s = max(
                0.001,
                min(policy.per_attempt_timeout_ms, remaining_ms) / 1000.0,
            )

            try:
                raw_text = (invoke_fn(active_prompt, attempt_timeout_s) or "").strip()
                if not raw_text:
                    raise QuotaProtectedError(
                        "Gemini returned an empty response. Please try again.",
                        status_code=502,
                        code="EMPTY_MODEL_RESPONSE",
                    )
                return validate_fn(raw_text)
            except QuotaProtectedError as exc:
                remaining_for_val = int((deadline_s - monotonic_fn()) * 1000.0)
                is_retryable_validation = (
                    exc.code in ("EVIDENCE_VALIDATION_FAILED", "DELIVERABLE_TRACEABILITY_FAILED")
                    and validation_retries < max_validation_retries
                    and total_calls < max_total_calls
                    and remaining_for_val >= policy.min_attempt_buffer_ms
                )
                if is_retryable_validation:
                    validation_retries += 1
                    active_prompt = (
                        f"{base_prompt}\n\n"
                        f"CORRECTION REQUIRED: Your previous response failed strict validation ({exc.message}). "
                        "Copy exact verbatim substrings from the client request for every evidence field (no paraphrasing), "
                        "and only include deliverables when confirmed requirements exist and each deliverable quotes verbatim confirmed evidence."
                    )
                    continue
                raise
            except Exception as exc:  # noqa: BLE001
                classified = classify_gemini_error(exc, model=model, now_seconds=now_fn())
                if on_upstream_error is not None:
                    on_upstream_error(total_calls, max_total_calls, classified)

                can_retry = (
                    classified.retryable
                    and transient_retries < policy.max_transient_retries
                    and total_calls < max_total_calls
                )
                if can_retry:
                    remaining_budget_ms = int((deadline_s - monotonic_fn()) * 1000.0)
                    delay_ms = compute_retry_delay_ms(
                        retry_number=transient_retries + 1,
                        retry_after_ms=classified.retry_after_ms,
                        remaining_budget_ms=remaining_budget_ms,
                        policy=policy,
                        rand_fn=rand_fn,
                    )
                    if delay_ms is not None:
                        transient_retries += 1
                        if delay_ms > 0:
                            sleep_fn(delay_ms / 1000.0)
                        continue

                raise QuotaProtectedError(
                    classified.user_message,
                    status_code=classified.http_status,
                    code=classified.code,
                    retry_after_seconds=classified.retry_after_seconds,
                    quota_category=classified.quota_category,
                ) from exc

        raise QuotaProtectedError(
            "Unable to complete analysis with the Gemini API right now. Please retry shortly.",
            status_code=502,
            code="UPSTREAM_GEMINI_ERROR",
        )

    if deduplicator is None:
        return _run_attempts()

    dedup_key = build_analysis_request_key(model, request_text)
    return deduplicator.run(
        dedup_key,
        _run_attempts,
        cache_ttl_seconds=cache_ttl_seconds,
        now_fn=monotonic_fn,
    )

