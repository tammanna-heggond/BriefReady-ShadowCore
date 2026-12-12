"""
Pure standard-library validation, traceability, unique ID repair, and rate-limiting helpers
for the BriefReady Python FastAPI backend.
"""

from __future__ import annotations

import math
import re
import time
from typing import Any

TRACE_STOPWORDS: frozenset[str] = frozenset(
    {
        "the", "and", "for", "with", "that", "this", "from", "into", "your", "our",
        "will", "must", "need", "needs", "should", "have", "page", "pages", "site",
        "app", "web", "user", "users", "build", "create", "make", "include", "allow",
        "able", "support", "feature", "deliverable", "client", "project", "system",
    }
)


class IntegrityValidationError(Exception):
    def __init__(self, message: str, status_code: int = 502, code: str = "EVIDENCE_VALIDATION_FAILED"):
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code


def normalize_whitespace(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip())


def is_verbatim_evidence(evidence: str, request_text: str) -> bool:
    norm_evidence = normalize_whitespace(evidence).lower()
    norm_request = normalize_whitespace(request_text).lower()
    if len(norm_evidence) < 2 or not norm_request:
        return False
    return norm_evidence in norm_request


def ensure_unique_ids(items: list[dict[str, Any]], prefix: str) -> list[dict[str, Any]]:
    seen: set[str] = set()
    counter = 1
    repaired: list[dict[str, Any]] = []

    for item in items:
        copy = dict(item)
        raw_id = copy.get("id")
        final_id = raw_id.strip() if isinstance(raw_id, str) else ""

        if not final_id or final_id in seen:
            while f"{prefix}-{counter}" in seen:
                counter += 1
            final_id = f"{prefix}-{counter}"
            counter += 1

        seen.add(final_id)
        copy["id"] = final_id
        repaired.append(copy)

    return repaired


def _extract_meaningful_tokens(text: str) -> set[str]:
    matches = re.findall(r"[a-z0-9]{3,}", normalize_whitespace(text).lower())
    return {token for token in matches if token not in TRACE_STOPWORDS}


def _deliverable_traces_to_confirmed(
    deliverable: dict[str, Any],
    confirmed_list: list[dict[str, Any]],
) -> bool:
    del_ev = normalize_whitespace(str(deliverable.get("evidence", ""))).lower()
    del_tokens = _extract_meaningful_tokens(
        f"{deliverable.get('title', '')} {deliverable.get('details', '')} {deliverable.get('evidence', '')}"
    )

    for conf in confirmed_list:
        conf_ev = normalize_whitespace(str(conf.get("evidence", ""))).lower()
        if del_ev and conf_ev and (del_ev in conf_ev or conf_ev in del_ev):
            return True

        conf_tokens = _extract_meaningful_tokens(
            f"{conf.get('requirement', '')} {conf.get('evidence', '')}"
        )
        if del_tokens & conf_tokens:
            return True

    return False


def validate_and_sanitize_analysis_dict(
    raw: dict[str, Any],
    request_text: str,
) -> dict[str, Any]:
    confirmed = list(raw.get("confirmed_requirements") or [])
    unclear = list(raw.get("unclear_requirements") or [])
    contradictions = list(raw.get("contradictions") or [])
    missing = list(raw.get("missing_decisions") or [])
    deliverables = list(raw.get("deliverables_checklist") or [])
    questions = list(raw.get("client_questions") or [])

    # 1. Confirmed requirement evidence validation
    for item in confirmed:
        if not is_verbatim_evidence(str(item.get("evidence", "")), request_text):
            raise IntegrityValidationError(
                "Analysis output failed evidence validation because a confirmed requirement quote was not found verbatim in the original request.",
                status_code=502,
                code="EVIDENCE_VALIDATION_FAILED",
            )

    # 2. Unclear requirement evidence validation
    for item in unclear:
        if not is_verbatim_evidence(str(item.get("evidence", "")), request_text):
            raise IntegrityValidationError(
                "Analysis output failed evidence validation because an unclear requirement quote was not found verbatim in the original request.",
                status_code=502,
                code="EVIDENCE_VALIDATION_FAILED",
            )

    # 3. Contradiction evidence validation (both sides)
    for item in contradictions:
        if not is_verbatim_evidence(str(item.get("evidence_a", "")), request_text) or not is_verbatim_evidence(
            str(item.get("evidence_b", "")), request_text
        ):
            raise IntegrityValidationError(
                "Analysis output failed evidence validation because a contradiction quote was not found verbatim in the original request.",
                status_code=502,
                code="EVIDENCE_VALIDATION_FAILED",
            )

    # 4. Deliverable traceability
    if len(confirmed) == 0 and len(deliverables) > 0:
        raise IntegrityValidationError(
            "Analysis output failed traceability validation: deliverables cannot be generated when there are no confirmed requirements.",
            status_code=502,
            code="DELIVERABLE_TRACEABILITY_FAILED",
        )

    for deliverable in deliverables:
        if not is_verbatim_evidence(str(deliverable.get("evidence", "")), request_text):
            raise IntegrityValidationError(
                "Analysis output failed evidence validation because a deliverable quote was not found verbatim in the original request.",
                status_code=502,
                code="DELIVERABLE_TRACEABILITY_FAILED",
            )
        if not _deliverable_traces_to_confirmed(deliverable, confirmed):
            raise IntegrityValidationError(
                "Analysis output failed traceability validation because a generated deliverable did not trace to any confirmed requirement.",
                status_code=502,
                code="DELIVERABLE_TRACEABILITY_FAILED",
            )

    # 5. Missing decisions intentionally require NO evidence.

    # 6. Repair missing/duplicate IDs and normalize evidence whitespace safely.
    sanitized_confirmed = ensure_unique_ids(
        [{**item, "evidence": normalize_whitespace(str(item.get("evidence", "")))} for item in confirmed],
        "conf",
    )
    sanitized_unclear = ensure_unique_ids(
        [{**item, "evidence": normalize_whitespace(str(item.get("evidence", "")))} for item in unclear],
        "unc",
    )
    sanitized_contradictions = ensure_unique_ids(
        [
            {
                **item,
                "evidence_a": normalize_whitespace(str(item.get("evidence_a", ""))),
                "evidence_b": normalize_whitespace(str(item.get("evidence_b", ""))),
            }
            for item in contradictions
        ],
        "contra",
    )
    sanitized_missing = ensure_unique_ids(missing, "miss")
    sanitized_deliverables = ensure_unique_ids(
        [
            {
                **item,
                "evidence": normalize_whitespace(str(item.get("evidence", ""))),
                "checked": False,
            }
            for item in deliverables
        ],
        "del",
    )
    sanitized_questions = ensure_unique_ids(questions, "q")

    return {
        **raw,
        "confirmed_requirements": sanitized_confirmed,
        "unclear_requirements": sanitized_unclear,
        "contradictions": sanitized_contradictions,
        "missing_decisions": sanitized_missing,
        "deliverables_checklist": sanitized_deliverables,
        "client_questions": sanitized_questions,
    }


class InMemoryRateLimiter:
    """Sliding-window per-IP rate limiter for FastAPI endpoints."""

    def __init__(self, max_requests: int = 20, window_seconds: int = 60):
        self.max_requests = max(1, int(max_requests))
        self.window_seconds = max(1, int(window_seconds))
        self._hits: dict[str, list[float]] = {}

    def check(self, key: str, now: float | None = None) -> tuple[bool, int, int]:
        current = time.monotonic() if now is None else now
        cutoff = current - self.window_seconds
        recent = [ts for ts in self._hits.get(key, []) if ts > cutoff]

        if len(recent) >= self.max_requests:
            oldest = recent[0]
            retry_after = max(1, math.ceil((oldest + self.window_seconds) - current))
            self._hits[key] = recent
            return False, retry_after, 0

        recent.append(current)
        self._hits[key] = recent

        if len(self._hits) > 1000:
            stale_keys = [k for k, v in self._hits.items() if not any(ts > cutoff for ts in v)]
            for stale in stale_keys:
                del self._hits[stale]

        return True, 0, max(0, self.max_requests - len(recent))
