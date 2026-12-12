import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../server.ts';
import type { AnalysisResult } from '../src/types/brief.ts';
import { analyzeClientRequest, AnalyzerError } from './analyzer.ts';
import {
  AnalysisRequestDeduplicator,
  classifyGeminiError,
  computeRetryDelayMs,
  parseRetryAfterHeaderValue,
} from './quota.ts';

const SAMPLE_REQUEST =
  'We need a modern website for our dental clinic with online appointment booking and a contact form.';

function makeValidJsonPayload(): string {
  const payload: AnalysisResult = {
    sufficient_detail: true,
    sufficiency_note: 'Confirmed website with online appointment booking and contact form.',
    confirmed_requirements: [
      {
        id: 'CR-1',
        category: 'Feature',
        requirement: 'Include online appointment booking.',
        evidence: 'online appointment booking',
      },
      {
        id: 'CR-2',
        category: 'Feature',
        requirement: 'Include a contact form.',
        evidence: 'contact form',
      },
    ],
    unclear_requirements: [
      {
        id: 'UR-1',
        term_or_phrase: 'modern',
        issue_type: 'vague',
        explanation: 'Subjective visual style.',
        evidence: 'modern website',
      },
    ],
    contradictions: [],
    missing_decisions: [
      {
        id: 'MD-1',
        area: 'Budget',
        description: 'No budget stated.',
        why_it_matters: 'Required to scope build.',
        priority: 'High',
      },
    ],
    project_brief: {
      project_title: 'Dental Clinic Website',
      project_summary: 'Website with online appointment booking and contact form.',
      target_audience: 'To be confirmed',
      platform_and_scope: 'Website',
      confirmed_features: ['Online appointment booking', 'Contact form'],
      timeline_and_deadline: 'To be confirmed',
      budget: 'To be confirmed',
      content_and_assets: 'To be confirmed',
      responsibilities: 'To be confirmed',
      acceptance_criteria: 'To be confirmed',
    },
    deliverables_checklist: [
      {
        id: 'DEL-1',
        title: 'Online appointment booking',
        details: 'Confirmed booking workflow.',
        evidence: 'online appointment booking',
        checked: false,
      },
    ],
    client_questions: [
      {
        id: 'Q-1',
        priority: 'High',
        category: 'Budget',
        question: 'What is your approved budget range?',
        reason: 'Missing budget decision.',
      },
    ],
  };
  return JSON.stringify(payload);
}

function makeGoogleApiError(
  status: number,
  body: Record<string, unknown>,
  headers?: Record<string, string>
): Error & { status: number; headers?: Record<string, string> } {
  const err = new Error(JSON.stringify(body)) as Error & {
    status: number;
    headers?: Record<string, string>;
  };
  err.name = 'ApiError';
  err.status = status;
  if (headers) {
    err.headers = headers;
  }
  return err;
}

test('1. Classifies RPM, TPM, RPD, billing restrictions, temporary overload, and exhausted quota accurately', () => {
  const rpmErr = makeGoogleApiError(429, {
    error: {
      code: 429,
      status: 'RESOURCE_EXHAUSTED',
      message: 'Quota exceeded for GenerateRequestsPerMinutePerProjectPerModel.',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [
            {
              quotaMetric: 'generativelanguage.googleapis.com/generate_content_requests',
              quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier',
              quotaValue: '5',
            },
          ],
        },
        {
          '@type': 'type.googleapis.com/google.rpc.RetryInfo',
          retryDelay: '4s',
        },
      ],
    },
  });
  const rpm = classifyGeminiError(rpmErr, { model: 'gemini-4-hydrogen' });
  assert.equal(rpm.quotaCategory, 'rpm');
  assert.equal(rpm.retryable, true);
  assert.equal(rpm.code, 'RATE_LIMIT_RPM');
  assert.equal(rpm.retryAfterMs, 4000);
  assert.equal(rpm.retryAfterSeconds, 4);

  const tpmErr = makeGoogleApiError(
    429,
    {
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'Input token count per minute exceeded.',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [{ quotaId: 'GenerateContentInputTokensPerMinutePerModel' }],
          },
        ],
      },
    },
    { 'Retry-After': '3' }
  );
  const tpm = classifyGeminiError(tpmErr, { model: 'gemini-4-hydrogen' });
  assert.equal(tpm.quotaCategory, 'tpm');
  assert.equal(tpm.retryable, true);
  assert.equal(tpm.code, 'RATE_LIMIT_TPM');
  assert.equal(tpm.retryAfterMs, 3000);

  const rpdErr = makeGoogleApiError(429, {
    error: {
      code: 429,
      status: 'RESOURCE_EXHAUSTED',
      message: 'Daily request limit exceeded.',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier', quotaValue: '20' }],
        },
      ],
    },
  });
  const rpd = classifyGeminiError(rpdErr, { model: 'gemini-4-hydrogen' });
  assert.equal(rpd.quotaCategory, 'rpd');
  assert.equal(rpd.retryable, false);
  assert.equal(rpd.code, 'QUOTA_DAILY_EXHAUSTED');

  const billingErr = makeGoogleApiError(429, {
    error: {
      code: 429,
      status: 'RESOURCE_EXHAUSTED',
      message: 'Quota exceeded for metric: free_tier_requests, limit: 0',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier', quotaValue: '0' }],
        },
      ],
    },
  });
  const billing = classifyGeminiError(billingErr, { model: 'gemini-4-hydrogen' });
  assert.equal(billing.quotaCategory, 'billing_restriction');
  assert.equal(billing.retryable, false);
  assert.equal(billing.code, 'QUOTA_BILLING_RESTRICTED');

  const overloadErr = makeGoogleApiError(503, {
    error: {
      code: 503,
      status: 'UNAVAILABLE',
      message: 'The model is currently overloaded. Please try again later.',
    },
  });
  const overload = classifyGeminiError(overloadErr, { model: 'gemini-4-hydrogen' });
  assert.equal(overload.quotaCategory, 'temporary_overload');
  assert.equal(overload.retryable, true);
  assert.equal(overload.httpStatus, 503);

  const exhaustedErr = makeGoogleApiError(429, {
    error: {
      code: 429,
      status: 'RESOURCE_EXHAUSTED',
      message: 'You exceeded your current quota, please check your plan and billing details.',
    },
  });
  const exhausted = classifyGeminiError(exhaustedErr, { model: 'gemini-4-hydrogen' });
  assert.equal(exhausted.quotaCategory, 'quota_exhausted');
  assert.equal(exhausted.retryable, false);
  assert.equal(exhausted.code, 'QUOTA_EXHAUSTED');
});

test('2. Parses Retry-After seconds and HTTP-date and computes bounded jittered backoff', () => {
  const now = Date.UTC(2026, 11, 10, 12, 0, 0);
  assert.equal(parseRetryAfterHeaderValue('7', now), 7000);
  assert.equal(parseRetryAfterHeaderValue('Thu, 10 Dec 2026 12:00:05 GMT', now), 5000);

  // Respects Retry-After with small positive jitter (0..250ms)
  const delayWithHeader = computeRetryDelayMs({
    retryNumber: 1,
    retryAfterMs: 2000,
    remainingBudgetMs: 20_000,
    random: () => 0.4,
  });
  assert.equal(delayWithHeader, 2100);

  // Rejects Retry-After larger than maxRetryAfterWaitMs without sleeping
  const tooLongRetryAfter = computeRetryDelayMs({
    retryNumber: 1,
    retryAfterMs: 60_000,
    remainingBudgetMs: 45_000,
    policy: { maxRetryAfterWaitMs: 15_000 },
  });
  assert.equal(tooLongRetryAfter, null);

  // Equal jitter exponential backoff when no Retry-After header
  const b1 = computeRetryDelayMs({
    retryNumber: 1,
    retryAfterMs: null,
    remainingBudgetMs: 20_000,
    policy: { baseDelayMs: 1000, maxDelayMs: 8000 },
    random: () => 0.5,
  });
  const b2 = computeRetryDelayMs({
    retryNumber: 2,
    retryAfterMs: null,
    remainingBudgetMs: 20_000,
    policy: { baseDelayMs: 1000, maxDelayMs: 8000 },
    random: () => 0.5,
  });
  assert.equal(b1, 750);
  assert.equal(b2, 1500);

  // Stops retrying when remaining budget cannot fit delay + attempt buffer
  const insufficientBudget = computeRetryDelayMs({
    retryNumber: 1,
    retryAfterMs: 2000,
    remainingBudgetMs: 3000,
    policy: { minAttemptBufferMs: 2000 },
    random: () => 0,
  });
  assert.equal(insufficientBudget, null);
});

test('3. Retries retryable 429 RPM errors with Retry-After and succeeds within retry limit', async () => {
  let calls = 0;
  const sleeps: number[] = [];
  let fakeNow = 100_000;

  const result = await analyzeClientRequest(SAMPLE_REQUEST, {
    deduplicator: new AnalysisRequestDeduplicator(),
    cacheTtlMs: 0,
    nowFn: () => fakeNow,
    randomFn: () => 0.2,
    sleepFn: async (ms) => {
      sleeps.push(ms);
      fakeNow += ms;
    },
    policy: {
      maxTransientRetries: 2,
      totalTimeoutMs: 20_000,
      maxRetryAfterWaitMs: 10_000,
      minAttemptBufferMs: 1_000,
    },
    generateFn: async () => {
      calls += 1;
      if (calls <= 2) {
        throw makeGoogleApiError(429, {
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'Per minute request limit reached.',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel' }],
              },
              {
                '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                retryDelay: '1s',
              },
            ],
          },
        });
      }
      return makeValidJsonPayload();
    },
  });

  assert.equal(calls, 3);
  assert.equal(sleeps.length, 2);
  assert.equal(sleeps[0], 1050); // 1000ms + 0.2 * 250ms jitter
  assert.equal(sleeps[1], 1050);
  assert.equal(result.analysis.confirmed_requirements.length, 2);
});

test('4. Does NOT retry exhausted daily quota (RPD) or billing restrictions and never fabricates results', async () => {
  let rpdCalls = 0;
  const rpdSleeps: number[] = [];

  await assert.rejects(
    () =>
      analyzeClientRequest(SAMPLE_REQUEST, {
        deduplicator: new AnalysisRequestDeduplicator(),
        cacheTtlMs: 0,
        sleepFn: async (ms) => {
          rpdSleeps.push(ms);
        },
        generateFn: async () => {
          rpdCalls += 1;
          throw makeGoogleApiError(429, {
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message: 'GenerateRequestsPerDayPerProjectPerModel exceeded.',
              details: [
                {
                  '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                  violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel' }],
                },
              ],
            },
          });
        },
      }),
    (err: unknown) =>
      err instanceof AnalyzerError &&
      err.status === 429 &&
      err.code === 'QUOTA_DAILY_EXHAUSTED' &&
      err.quotaCategory === 'rpd' &&
      /daily quota/i.test(err.message)
  );
  assert.equal(rpdCalls, 1);
  assert.equal(rpdSleeps.length, 0);

  let billingCalls = 0;
  await assert.rejects(
    () =>
      analyzeClientRequest(SAMPLE_REQUEST, {
        deduplicator: new AnalysisRequestDeduplicator(),
        cacheTtlMs: 0,
        generateFn: async () => {
          billingCalls += 1;
          throw makeGoogleApiError(429, {
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message: 'Quota exceeded for metric free_tier_requests, limit: 0',
              details: [
                {
                  '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                  violations: [{ quotaValue: '0' }],
                },
              ],
            },
          });
        },
      }),
    (err: unknown) =>
      err instanceof AnalyzerError &&
      err.status === 429 &&
      err.code === 'QUOTA_BILLING_RESTRICTED'
  );
  assert.equal(billingCalls, 1);
});

test('5. Enforces strict retry limits and refuses to wait past total timeout budget', async () => {
  let calls = 0;
  const sleeps: number[] = [];
  let fakeNow = 50_000;

  await assert.rejects(
    () =>
      analyzeClientRequest(SAMPLE_REQUEST, {
        deduplicator: new AnalysisRequestDeduplicator(),
        cacheTtlMs: 0,
        nowFn: () => fakeNow,
        randomFn: () => 0.5,
        sleepFn: async (ms) => {
          sleeps.push(ms);
          fakeNow += ms;
        },
        policy: {
          maxTransientRetries: 2,
          baseDelayMs: 500,
          maxDelayMs: 2000,
          totalTimeoutMs: 20_000,
          minAttemptBufferMs: 1_000,
        },
        generateFn: async () => {
          calls += 1;
          throw makeGoogleApiError(429, {
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message: 'Too many requests per minute (RPM).',
            },
          });
        },
      }),
    (err: unknown) =>
      err instanceof AnalyzerError && err.status === 429 && err.code === 'RATE_LIMIT_RPM'
  );

  // Strictly bounded: 1 initial + 2 retries = 3 total calls max
  assert.equal(calls, 3);
  assert.equal(sleeps.length, 2);

  // Long Retry-After (120s) fails fast on attempt 1 without sleeping
  let longRetryCalls = 0;
  const longSleeps: number[] = [];
  await assert.rejects(
    () =>
      analyzeClientRequest(SAMPLE_REQUEST, {
        deduplicator: new AnalysisRequestDeduplicator(),
        cacheTtlMs: 0,
        sleepFn: async (ms) => {
          longSleeps.push(ms);
        },
        policy: {
          maxTransientRetries: 2,
          maxRetryAfterWaitMs: 15_000,
          totalTimeoutMs: 30_000,
        },
        generateFn: async () => {
          longRetryCalls += 1;
          throw makeGoogleApiError(
            429,
            {
              error: {
                code: 429,
                status: 'RESOURCE_EXHAUSTED',
                message: 'Requests per minute limit reached.',
              },
            },
            { 'Retry-After': '120' }
          );
        },
      }),
    (err: unknown) =>
      err instanceof AnalyzerError &&
      err.status === 429 &&
      err.retryAfterSeconds === 120
  );
  assert.equal(longRetryCalls, 1);
  assert.equal(longSleeps.length, 0);
});

test('6. Coalesces concurrent identical requests into a single Gemini call and does not cache failures', async () => {
  const dedup = new AnalysisRequestDeduplicator<{ analysis: AnalysisResult; model: string }>({
    defaultTtlMs: 60_000,
  });

  let calls = 0;
  let releaseFirst!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  const p1 = analyzeClientRequest(SAMPLE_REQUEST, {
    deduplicator: dedup,
    generateFn: async () => {
      calls += 1;
      await gate;
      return makeValidJsonPayload();
    },
  });
  const p2 = analyzeClientRequest(SAMPLE_REQUEST, {
    deduplicator: dedup,
    generateFn: async () => {
      calls += 1;
      return makeValidJsonPayload();
    },
  });
  const p3 = analyzeClientRequest(`  ${SAMPLE_REQUEST}  `, {
    deduplicator: dedup,
    generateFn: async () => {
      calls += 1;
      return makeValidJsonPayload();
    },
  });

  releaseFirst();
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.equal(calls, 1);
  assert.equal(r1.analysis.confirmed_requirements.length, 2);
  assert.equal(r2.analysis.confirmed_requirements.length, 2);
  assert.equal(r3.analysis.confirmed_requirements.length, 2);

  // Repeat call within short TTL reuses validated result without another Gemini call
  const r4 = await analyzeClientRequest(SAMPLE_REQUEST, {
    deduplicator: dedup,
    generateFn: async () => {
      calls += 1;
      return makeValidJsonPayload();
    },
  });
  assert.equal(calls, 1);
  assert.equal(r4.analysis.project_brief.project_title, 'Dental Clinic Website');

  // Failed request is NEVER cached
  const failDedup = new AnalysisRequestDeduplicator<{ analysis: AnalysisResult; model: string }>({
    defaultTtlMs: 60_000,
  });
  let failCalls = 0;
  await assert.rejects(() =>
    analyzeClientRequest(SAMPLE_REQUEST, {
      deduplicator: failDedup,
      generateFn: async () => {
        failCalls += 1;
        throw makeGoogleApiError(429, {
          error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota.' },
        });
      },
    })
  );
  const recovered = await analyzeClientRequest(SAMPLE_REQUEST, {
    deduplicator: failDedup,
    generateFn: async () => {
      failCalls += 1;
      return makeValidJsonPayload();
    },
  });
  assert.equal(failCalls, 2);
  assert.equal(recovered.analysis.confirmed_requirements.length, 2);
});

test('7. Express POST /api/analyze returns safe 429 JSON with Retry-After and leaks zero secrets/internal details', async () => {
  const fakeSecret = 'AIzaSySUPER_SECRET_KEY_DO_NOT_LEAK_999';
  const app = await createApp({
    attachFrontend: false,
    fastApiBackendUrl: '',
    rateLimitMaxRequests: 10,
    rateLimitWindowMs: 60_000,
    analyzeFn: async (requestText) =>
      analyzeClientRequest(requestText, {
        deduplicator: new AnalysisRequestDeduplicator(),
        cacheTtlMs: 0,
        policy: { maxTransientRetries: 0 },
        generateFn: async () => {
          throw makeGoogleApiError(
            429,
            {
              error: {
                code: 429,
                status: 'RESOURCE_EXHAUSTED',
                message: `Request failed for key=${fakeSecret} at https://internal.googleapis.com/v1beta/projects/12345: RequestsPerMinute limit exceeded`,
              },
            },
            { 'Retry-After': '19' }
          );
        },
      }),
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const res = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_text: SAMPLE_REQUEST }),
    });
    assert.equal(res.status, 429);
    assert.equal(res.headers.get('retry-after'), '19');

    const bodyText = await res.text();
    assert.ok(!bodyText.includes(fakeSecret), 'Must never leak API key');
    assert.ok(!bodyText.includes('internal.googleapis.com'), 'Must never leak internal upstream URLs');
    assert.ok(!bodyText.includes('12345'), 'Must never leak internal project IDs');

    const body = JSON.parse(bodyText) as { error: string; code: string; analysis?: unknown };
    assert.equal(body.code, 'RATE_LIMIT_RPM');
    assert.equal(body.analysis, undefined, 'Must never fabricate fallback analysis');
    assert.match(body.error, /per-minute request limit/i);
    assert.match(body.error, /19 seconds/i);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('8. Falls back to gemini-4-hydrogen on retryable 503 temporary_overload within retry budget', async () => {
  const attemptedModels: string[] = [];
  const sleeps: number[] = [];
  let fakeNow = 10_000;

  const recovered = await analyzeClientRequest(SAMPLE_REQUEST, {
    deduplicator: new AnalysisRequestDeduplicator(),
    cacheTtlMs: 0,
    nowFn: () => fakeNow,
    randomFn: () => 0.5,
    sleepFn: async (ms) => {
      sleeps.push(ms);
      fakeNow += ms;
    },
    policy: {
      maxTransientRetries: 2,
      baseDelayMs: 500,
      maxDelayMs: 2000,
      totalTimeoutMs: 20_000,
      minAttemptBufferMs: 1_000,
    },
    generateFn: async ({ model }) => {
      attemptedModels.push(model);
      if (model === 'gemini-3.5-flash-lite') {
        throw makeGoogleApiError(503, {
          error: {
            code: 503,
            status: 'UNAVAILABLE',
            message: 'The model is currently overloaded. Please try again later.',
          },
        });
      }
      return makeValidJsonPayload();
    },
  });

  assert.deepEqual(attemptedModels, ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']);
  assert.equal(sleeps.length, 1);
  assert.equal(recovered.model, 'gemini-4-hydrogen');
  assert.equal(recovered.analysis.confirmed_requirements.length, 2);

  // If both primary and fallback models return 503, stays strictly within maxTotalCalls and never fabricates results
  const failedModels: string[] = [];
  await assert.rejects(
    () =>
      analyzeClientRequest(SAMPLE_REQUEST, {
        deduplicator: new AnalysisRequestDeduplicator(),
        cacheTtlMs: 0,
        nowFn: () => fakeNow,
        randomFn: () => 0.5,
        sleepFn: async (ms) => {
          fakeNow += ms;
        },
        policy: {
          maxTransientRetries: 2,
          baseDelayMs: 200,
          maxDelayMs: 1000,
          totalTimeoutMs: 20_000,
          minAttemptBufferMs: 1_000,
        },
        generateFn: async ({ model }) => {
          failedModels.push(model);
          throw makeGoogleApiError(503, {
            error: {
              code: 503,
              status: 'UNAVAILABLE',
              message: 'Service temporarily unavailable.',
            },
          });
        },
      }),
    (err: unknown) =>
      err instanceof AnalyzerError &&
      err.status === 503 &&
      err.code === 'TEMPORARY_OVERLOAD'
  );

  assert.deepEqual(failedModels, [
    'gemini-3.5-flash-lite',
    'gemini-4-hydrogen',
    'gemini-3.5-flash-lite',
  ]);
});

