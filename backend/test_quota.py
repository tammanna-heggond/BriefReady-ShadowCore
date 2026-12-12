"""
Automated zero-quota unit tests for Python backend Gemini quota/rate-limit handling:
- Classification of RPM, TPM, RPD, billing restrictions, temporary overload, and exhausted quota
- Retry-After parsing (seconds, HTTP-date, Google RetryInfo) and bounded backoff with jitter
- Retry limits and total request timeout budget enforcement
- Concurrent identical request coalescing and never caching errors
- Safe error responses without leaking API keys or internal details
"""

from __future__ import annotations

import json
import threading
import unittest

from backend.quota import (
    QuotaProtectedError,
    RetryPolicyConfig,
    ThreadSafeRequestDeduplicator,
    classify_gemini_error,
    compute_retry_delay_ms,
    execute_with_quota_protection,
    parse_retry_after_header_value,
)


class FakeApiError(Exception):
    def __init__(
        self,
        status_code: int,
        payload: dict,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(json.dumps(payload))
        self.code = status_code
        self.details = payload
        self.headers = headers or {}


class PythonQuotaHandlingTests(unittest.TestCase):
    def test_classifies_all_quota_and_overload_categories(self) -> None:
        rpm_err = FakeApiError(
            429,
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Quota exceeded for GenerateRequestsPerMinutePerProjectPerModel.",
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                            "violations": [
                                {"quotaId": "GenerateRequestsPerMinutePerProjectPerModel", "quotaValue": "5"}
                            ],
                        },
                        {
                            "@type": "type.googleapis.com/google.rpc.RetryInfo",
                            "retryDelay": "4s",
                        },
                    ],
                }
            },
        )
        rpm = classify_gemini_error(rpm_err, model="gemini-4-hydrogen")
        self.assertEqual(rpm.quota_category, "rpm")
        self.assertTrue(rpm.retryable)
        self.assertEqual(rpm.code, "RATE_LIMIT_RPM")
        self.assertEqual(rpm.retry_after_ms, 4000)
        self.assertEqual(rpm.retry_after_seconds, 4)

        tpm_err = FakeApiError(
            429,
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Input tokens per minute limit reached.",
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                            "violations": [{"quotaId": "GenerateContentInputTokensPerMinute"}],
                        }
                    ],
                }
            },
            headers={"Retry-After": "3"},
        )
        tpm = classify_gemini_error(tpm_err, model="gemini-4-hydrogen")
        self.assertEqual(tpm.quota_category, "tpm")
        self.assertTrue(tpm.retryable)
        self.assertEqual(tpm.code, "RATE_LIMIT_TPM")
        self.assertEqual(tpm.retry_after_ms, 3000)

        rpd_err = FakeApiError(
            429,
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Daily quota limit reached.",
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                            "violations": [{"quotaId": "GenerateRequestsPerDayPerProjectPerModel", "quotaValue": "20"}],
                        }
                    ],
                }
            },
        )
        rpd = classify_gemini_error(rpd_err, model="gemini-4-hydrogen")
        self.assertEqual(rpd.quota_category, "rpd")
        self.assertFalse(rpd.retryable)
        self.assertEqual(rpd.code, "QUOTA_DAILY_EXHAUSTED")

        billing_err = FakeApiError(
            429,
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Quota exceeded for metric free_tier_requests, limit: 0",
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                            "violations": [{"quotaValue": "0"}],
                        }
                    ],
                }
            },
        )
        billing = classify_gemini_error(billing_err, model="gemini-4-hydrogen")
        self.assertEqual(billing.quota_category, "billing_restriction")
        self.assertFalse(billing.retryable)
        self.assertEqual(billing.code, "QUOTA_BILLING_RESTRICTED")

        overload_err = FakeApiError(
            503,
            {
                "error": {
                    "code": 503,
                    "status": "UNAVAILABLE",
                    "message": "The model is temporarily overloaded.",
                }
            },
        )
        overload = classify_gemini_error(overload_err, model="gemini-4-hydrogen")
        self.assertEqual(overload.quota_category, "temporary_overload")
        self.assertTrue(overload.retryable)
        self.assertEqual(overload.http_status, 503)

        exhausted_err = FakeApiError(
            429,
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "You exceeded your current quota, please check your plan and billing details.",
                }
            },
        )
        exhausted = classify_gemini_error(exhausted_err, model="gemini-4-hydrogen")
        self.assertEqual(exhausted.quota_category, "quota_exhausted")
        self.assertFalse(exhausted.retryable)
        self.assertEqual(exhausted.code, "QUOTA_EXHAUSTED")

    def test_retry_after_parsing_and_bounded_backoff(self) -> None:
        self.assertEqual(parse_retry_after_header_value("6"), 6000)
        delay_with_header = compute_retry_delay_ms(
            retry_number=1,
            retry_after_ms=2000,
            remaining_budget_ms=20000,
            rand_fn=lambda: 0.4,
        )
        self.assertEqual(delay_with_header, 2100)

        # Rejects Retry-After beyond max_retry_after_wait_ms
        self.assertIsNone(
            compute_retry_delay_ms(
                retry_number=1,
                retry_after_ms=60000,
                remaining_budget_ms=45000,
                policy=RetryPolicyConfig(max_retry_after_wait_ms=15000),
            )
        )

        # Rejects when remaining request budget cannot accommodate delay + buffer
        self.assertIsNone(
            compute_retry_delay_ms(
                retry_number=1,
                retry_after_ms=2000,
                remaining_budget_ms=3000,
                policy=RetryPolicyConfig(min_attempt_buffer_ms=2000),
                rand_fn=lambda: 0.0,
            )
        )

    def test_retries_retryable_429_and_succeeds(self) -> None:
        calls = 0
        sleeps: list[float] = []
        clock = [100.0]

        def fake_sleep(seconds: float) -> None:
            sleeps.append(seconds)
            clock[0] += seconds

        def fake_invoke(_prompt: str, _timeout_s: float) -> str:
            nonlocal calls
            calls += 1
            if calls <= 2:
                raise FakeApiError(
                    429,
                    {
                        "error": {
                            "code": 429,
                            "status": "RESOURCE_EXHAUSTED",
                            "message": "Per minute request limit reached.",
                            "details": [
                                {
                                    "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                                    "violations": [{"quotaId": "GenerateRequestsPerMinute"}],
                                },
                                {
                                    "@type": "type.googleapis.com/google.rpc.RetryInfo",
                                    "retryDelay": "1s",
                                },
                            ],
                        }
                    },
                )
            return '{"ok": true}'

        result = execute_with_quota_protection(
            model="gemini-4-hydrogen",
            request_text="Build a website",
            base_prompt="prompt",
            invoke_fn=fake_invoke,
            validate_fn=lambda raw: json.loads(raw),
            policy=RetryPolicyConfig(max_transient_retries=2, total_timeout_ms=20000),
            sleep_fn=fake_sleep,
            monotonic_fn=lambda: clock[0],
            rand_fn=lambda: 0.2,
        )
        self.assertEqual(calls, 3)
        self.assertEqual(len(sleeps), 2)
        self.assertAlmostEqual(sleeps[0], 1.05, places=3)
        self.assertEqual(result, {"ok": True})

    def test_does_not_retry_exhausted_quota_and_sanitizes_secrets(self) -> None:
        secret = "AIzaSyPYTHON_SECRET_SHOULD_NOT_LEAK_777"
        calls = 0
        sleeps: list[float] = []

        def fake_invoke(_prompt: str, _timeout_s: float) -> str:
            nonlocal calls
            calls += 1
            raise FakeApiError(
                429,
                {
                    "error": {
                        "code": 429,
                        "status": "RESOURCE_EXHAUSTED",
                        "message": f"Key {secret} exceeded daily quota GenerateRequestsPerDay at https://internal.google.com/v1",
                    }
                },
            )

        with self.assertRaises(QuotaProtectedError) as ctx:
            execute_with_quota_protection(
                model="gemini-4-hydrogen",
                request_text="Build a website",
                base_prompt="prompt",
                invoke_fn=fake_invoke,
                validate_fn=lambda raw: raw,
                sleep_fn=lambda s: sleeps.append(s),
            )

        self.assertEqual(calls, 1)
        self.assertEqual(sleeps, [])
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(ctx.exception.code, "QUOTA_DAILY_EXHAUSTED")
        self.assertNotIn(secret, ctx.exception.message)
        self.assertNotIn("internal.google.com", ctx.exception.message)

    def test_enforces_retry_limit_and_timeout_budget(self) -> None:
        calls = 0
        sleeps: list[float] = []
        clock = [50.0]

        def fake_sleep(seconds: float) -> None:
            sleeps.append(seconds)
            clock[0] += seconds

        def always_rpm(_prompt: str, _timeout_s: float) -> str:
            nonlocal calls
            calls += 1
            raise FakeApiError(
                429,
                {
                    "error": {
                        "code": 429,
                        "status": "RESOURCE_EXHAUSTED",
                        "message": "Requests per minute (RPM) limit hit.",
                    }
                },
            )

        with self.assertRaises(QuotaProtectedError) as ctx:
            execute_with_quota_protection(
                model="gemini-4-hydrogen",
                request_text="Build a website",
                base_prompt="prompt",
                invoke_fn=always_rpm,
                validate_fn=lambda raw: raw,
                policy=RetryPolicyConfig(
                    max_transient_retries=2,
                    base_delay_ms=500,
                    max_delay_ms=2000,
                    total_timeout_ms=20000,
                ),
                sleep_fn=fake_sleep,
                monotonic_fn=lambda: clock[0],
                rand_fn=lambda: 0.5,
            )

        self.assertEqual(calls, 3)
        self.assertEqual(len(sleeps), 2)
        self.assertEqual(ctx.exception.code, "RATE_LIMIT_RPM")

    def test_concurrent_deduplication_and_no_error_caching(self) -> None:
        dedup: ThreadSafeRequestDeduplicator[dict] = ThreadSafeRequestDeduplicator(
            default_ttl_seconds=60.0
        )
        started = threading.Event()
        release = threading.Event()
        calls = 0
        calls_lock = threading.Lock()
        results: list[dict] = []

        def slow_invoke(_prompt: str, _timeout_s: float) -> str:
            nonlocal calls
            with calls_lock:
                calls += 1
            started.set()
            release.wait(timeout=2.0)
            return '{"ok": true}'

        def worker() -> None:
            res = execute_with_quota_protection(
                model="gemini-4-hydrogen",
                request_text="Build a dental website",
                base_prompt="prompt",
                invoke_fn=slow_invoke,
                validate_fn=lambda raw: json.loads(raw),
                deduplicator=dedup,
            )
            results.append(res)

        t1 = threading.Thread(target=worker)
        t2 = threading.Thread(target=worker)
        t1.start()
        started.wait(timeout=2.0)
        t2.start()
        release.set()
        t1.join(timeout=2.0)
        t2.join(timeout=2.0)

        self.assertEqual(calls, 1)
        self.assertEqual(results, [{"ok": True}, {"ok": True}])

        # Errors must never be cached
        fail_dedup: ThreadSafeRequestDeduplicator[dict] = ThreadSafeRequestDeduplicator(
            default_ttl_seconds=60.0
        )
        fail_calls = 0

        def fail_once(_prompt: str, _timeout_s: float) -> str:
            nonlocal fail_calls
            fail_calls += 1
            if fail_calls == 1:
                raise FakeApiError(
                    429,
                    {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "You exceeded your current quota."}},
                )
            return '{"recovered": true}'

        with self.assertRaises(QuotaProtectedError):
            execute_with_quota_protection(
                model="gemini-4-hydrogen",
                request_text="Build a portal",
                base_prompt="prompt",
                invoke_fn=fail_once,
                validate_fn=lambda raw: json.loads(raw),
                deduplicator=fail_dedup,
            )

        recovered = execute_with_quota_protection(
            model="gemini-4-hydrogen",
            request_text="Build a portal",
            base_prompt="prompt",
            invoke_fn=fail_once,
            validate_fn=lambda raw: json.loads(raw),
            deduplicator=fail_dedup,
        )
        self.assertEqual(fail_calls, 2)
        self.assertEqual(recovered, {"recovered": True})


if __name__ == "__main__":
    unittest.main()
