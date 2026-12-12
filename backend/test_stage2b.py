"""
Stage 2B unit tests for Python backend evidence validation, deliverable traceability,
unique ID repair, and per-IP rate limiting (runs with Python stdlib unittest).
"""

from __future__ import annotations

import copy
import unittest

from backend.validation import (
    InMemoryRateLimiter,
    IntegrityValidationError,
    validate_and_sanitize_analysis_dict,
)

SAMPLE_REQUEST = (
    "We need a modern website for our dental clinic with online appointment booking "
    "and a contact form. Launch ASAP."
)


def make_valid_payload() -> dict:
    return {
        "sufficient_detail": True,
        "sufficiency_note": "Confirmed website with booking and contact form.",
        "confirmed_requirements": [
            {
                "id": "CR-1",
                "category": "Feature",
                "requirement": "Include online appointment booking.",
                "evidence": "online   appointment\nbooking",
            },
            {
                "id": "CR-2",
                "category": "Feature",
                "requirement": "Include a contact form.",
                "evidence": "A CONTACT FORM",
            },
        ],
        "unclear_requirements": [
            {
                "id": "UR-1",
                "term_or_phrase": "modern",
                "issue_type": "vague",
                "explanation": "Subjective visual term.",
                "evidence": "modern website",
            }
        ],
        "contradictions": [],
        "missing_decisions": [
            {
                "id": "MD-1",
                "area": "Budget",
                "description": "No budget stated.",
                "why_it_matters": "Needed to scope build.",
                "priority": "High",
            }
        ],
        "project_brief": {
            "project_title": "Dental Clinic Website",
            "project_summary": "Website with booking and contact form.",
            "target_audience": "To be confirmed",
            "platform_and_scope": "Website",
            "confirmed_features": ["Online appointment booking", "Contact form"],
            "timeline_and_deadline": "To be confirmed",
            "budget": "To be confirmed",
            "content_and_assets": "To be confirmed",
            "responsibilities": "To be confirmed",
            "acceptance_criteria": "To be confirmed",
        },
        "deliverables_checklist": [
            {
                "id": "DEL-1",
                "title": "Online appointment booking",
                "details": "Booking flow",
                "evidence": "online appointment booking",
                "checked": True,
            }
        ],
        "client_questions": [
            {
                "id": "Q-1",
                "priority": "High",
                "category": "Budget",
                "question": "What is your budget?",
                "reason": "Missing budget.",
            }
        ],
    }


class Stage2BPythonValidationTests(unittest.TestCase):
    def test_valid_whitespace_and_case_normalization(self) -> None:
        result = validate_and_sanitize_analysis_dict(make_valid_payload(), SAMPLE_REQUEST)
        self.assertEqual(result["confirmed_requirements"][0]["evidence"], "online appointment booking")
        self.assertFalse(result["deliverables_checklist"][0]["checked"])
        self.assertEqual(len(result["missing_decisions"]), 1)

    def test_rejects_fabricated_evidence(self) -> None:
        payload = make_valid_payload()
        payload["confirmed_requirements"][0]["evidence"] = "Stripe billing integration"
        with self.assertRaises(IntegrityValidationError) as ctx:
            validate_and_sanitize_analysis_dict(payload, SAMPLE_REQUEST)
        self.assertEqual(ctx.exception.status_code, 502)
        self.assertEqual(ctx.exception.code, "EVIDENCE_VALIDATION_FAILED")

    def test_rejects_paraphrased_evidence(self) -> None:
        payload = make_valid_payload()
        payload["confirmed_requirements"][0]["evidence"] = "patients can schedule visits online"
        with self.assertRaises(IntegrityValidationError) as ctx:
            validate_and_sanitize_analysis_dict(payload, SAMPLE_REQUEST)
        self.assertEqual(ctx.exception.code, "EVIDENCE_VALIDATION_FAILED")

    def test_rejects_invalid_contradiction_evidence(self) -> None:
        payload = make_valid_payload()
        payload["contradictions"] = [
            {
                "id": "C-1",
                "description": "Conflict",
                "evidence_a": "online appointment booking",
                "evidence_b": "no scheduling supported",
            }
        ]
        with self.assertRaises(IntegrityValidationError) as ctx:
            validate_and_sanitize_analysis_dict(payload, SAMPLE_REQUEST)
        self.assertEqual(ctx.exception.code, "EVIDENCE_VALIDATION_FAILED")

    def test_repairs_duplicate_and_missing_ids(self) -> None:
        payload = make_valid_payload()
        payload["confirmed_requirements"] = [
            {"id": "dup", "category": "Feature", "requirement": "Booking", "evidence": "online appointment booking"},
            {"id": "dup", "category": "Feature", "requirement": "Contact", "evidence": "contact form"},
            {"id": "", "category": "Platform", "requirement": "Website", "evidence": "dental clinic"},
        ]
        payload["client_questions"] = [
            {"id": "", "priority": "High", "category": "Budget", "question": "Budget?", "reason": ""},
            {"id": "q-1", "priority": "High", "category": "Date", "question": "Date?", "reason": ""},
            {"id": "q-1", "priority": "Low", "category": "Style", "question": "Style?", "reason": ""},
        ]
        repaired = validate_and_sanitize_analysis_dict(copy.deepcopy(payload), SAMPLE_REQUEST)
        conf_ids = [item["id"] for item in repaired["confirmed_requirements"]]
        q_ids = [item["id"] for item in repaired["client_questions"]]
        self.assertEqual(len(set(conf_ids)), 3)
        self.assertTrue(all(bool(i) for i in conf_ids))
        self.assertEqual(len(set(q_ids)), 3)
        self.assertTrue(all(bool(i) for i in q_ids))

    def test_rejects_deliverables_when_no_confirmed_requirements(self) -> None:
        payload = make_valid_payload()
        payload["confirmed_requirements"] = []
        with self.assertRaises(IntegrityValidationError) as ctx:
            validate_and_sanitize_analysis_dict(payload, SAMPLE_REQUEST)
        self.assertEqual(ctx.exception.status_code, 502)
        self.assertEqual(ctx.exception.code, "DELIVERABLE_TRACEABILITY_FAILED")

    def test_rate_limiter_blocks_excessive_requests(self) -> None:
        limiter = InMemoryRateLimiter(max_requests=2, window_seconds=60)
        allowed1, retry1, _ = limiter.check("203.0.113.10", now=100.0)
        allowed2, retry2, _ = limiter.check("203.0.113.10", now=101.0)
        allowed3, retry3, _ = limiter.check("203.0.113.10", now=102.0)
        allowed_other, _, _ = limiter.check("203.0.113.11", now=102.0)
        self.assertTrue(allowed1 and retry1 == 0)
        self.assertTrue(allowed2 and retry2 == 0)
        self.assertFalse(allowed3)
        self.assertGreaterEqual(retry3, 1)
        self.assertTrue(allowed_other)


if __name__ == "__main__":
    unittest.main()
