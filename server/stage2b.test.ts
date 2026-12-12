import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../server.ts';
import type { AnalysisResult } from '../src/types/brief.ts';
import {
  AnalyzerError,
  validateAndSanitizeAnalysis,
} from './analyzer.ts';
import { validateFastApiUrl } from './security.ts';

const SAMPLE_REQUEST =
  'We need a modern website for our dental clinic with online appointment booking and a contact form. Launch ASAP.';

function makeValidAnalysis(overrides: Partial<AnalysisResult> = {}): AnalysisResult {
  return {
    sufficient_detail: true,
    sufficiency_note: 'Confirmed dental clinic website with booking and contact form.',
    confirmed_requirements: [
      {
        id: 'CR-1',
        category: 'Feature',
        requirement: 'Include online appointment booking.',
        evidence: 'online   appointment\nbooking',
      },
      {
        id: 'CR-2',
        category: 'Feature',
        requirement: 'Include a contact form.',
        evidence: 'A CONTACT FORM',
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
        why_it_matters: 'Required to scope implementation.',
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
        details: 'Confirmed patient booking workflow.',
        evidence: 'online appointment booking',
        checked: true,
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
    ...overrides,
  };
}

test('1. Rejects fabricated evidence on confirmed, unclear, and contradiction items', () => {
  const fabricatedConfirmed = makeValidAnalysis({
    confirmed_requirements: [
      {
        id: 'CR-1',
        category: 'Feature',
        requirement: 'Integrate Stripe billing.',
        evidence: 'Stripe subscription payments included',
      },
    ],
  });

  assert.throws(
    () => validateAndSanitizeAnalysis(fabricatedConfirmed, SAMPLE_REQUEST),
    (err: unknown) =>
      err instanceof AnalyzerError &&
      err.status === 502 &&
      err.code === 'EVIDENCE_VALIDATION_FAILED'
  );

  const fabricatedUnclear = makeValidAnalysis({
    unclear_requirements: [
      {
        id: 'UR-1',
        term_or_phrase: 'fast',
        issue_type: 'vague',
        explanation: 'Not measurable.',
        evidence: 'blazing fast performance',
      },
    ],
  });

  assert.throws(
    () => validateAndSanitizeAnalysis(fabricatedUnclear, SAMPLE_REQUEST),
    (err: unknown) =>
      err instanceof AnalyzerError && err.code === 'EVIDENCE_VALIDATION_FAILED'
  );

  const fabricatedContradiction = makeValidAnalysis({
    contradictions: [
      {
        id: 'C-1',
        description: 'Conflict between login statements.',
        evidence_a: 'online appointment booking',
        evidence_b: 'no online scheduling allowed',
      },
    ],
  });

  assert.throws(
    () => validateAndSanitizeAnalysis(fabricatedContradiction, SAMPLE_REQUEST),
    (err: unknown) =>
      err instanceof AnalyzerError && err.code === 'EVIDENCE_VALIDATION_FAILED'
  );
});

test('2. Rejects paraphrased evidence while allowing whitespace/case normalization and evidence-free missing decisions', () => {
  const valid = validateAndSanitizeAnalysis(makeValidAnalysis(), SAMPLE_REQUEST);
  assert.equal(valid.confirmed_requirements[0].evidence, 'online appointment booking');
  assert.equal(valid.deliverables_checklist[0].checked, false);
  assert.equal(valid.missing_decisions.length, 1);

  const paraphrased = makeValidAnalysis({
    confirmed_requirements: [
      {
        id: 'CR-1',
        category: 'Feature',
        requirement: 'Book dental appointments online.',
        evidence: 'patients can schedule dental visits online',
      },
    ],
  });

  assert.throws(
    () => validateAndSanitizeAnalysis(paraphrased, SAMPLE_REQUEST),
    (err: unknown) =>
      err instanceof AnalyzerError && err.code === 'EVIDENCE_VALIDATION_FAILED'
  );
});

test('3 & 4. Repairs duplicate IDs and missing/empty IDs across all collections', () => {
  const withBadIds = makeValidAnalysis({
    confirmed_requirements: [
      { id: 'dup', category: 'Feature', requirement: 'Booking', evidence: 'online appointment booking' },
      { id: 'dup', category: 'Feature', requirement: 'Contact', evidence: 'contact form' },
      { id: '', category: 'Platform', requirement: 'Website', evidence: 'dental clinic' },
    ],
    unclear_requirements: [
      { id: '', term_or_phrase: 'modern', issue_type: 'vague', explanation: 'Vague', evidence: 'modern' },
      { id: 'same', term_or_phrase: 'ASAP', issue_type: 'vague', explanation: 'Vague', evidence: 'ASAP' },
      { id: 'same', term_or_phrase: 'modern website', issue_type: 'vague', explanation: 'Vague', evidence: 'modern website' },
    ],
    deliverables_checklist: [
      { id: 'd1', title: 'Booking', details: '', evidence: 'online appointment booking', checked: false },
      { id: 'd1', title: 'Contact form', details: '', evidence: 'contact form', checked: false },
    ],
    client_questions: [
      { id: '', priority: 'High', category: 'Budget', question: 'What is the budget?', reason: '' },
      { id: 'q-1', priority: 'High', category: 'Timeline', question: 'What is the date?', reason: '' },
      { id: 'q-1', priority: 'Medium', category: 'Design', question: 'Any references?', reason: '' },
    ],
  });

  const repaired = validateAndSanitizeAnalysis(withBadIds, SAMPLE_REQUEST);
  const checkUnique = (items: Array<{ id: string }>) => {
    const ids = items.map((i) => i.id);
    assert.ok(ids.every((id) => id.trim().length > 0));
    assert.equal(new Set(ids).size, ids.length);
  };

  checkUnique(repaired.confirmed_requirements);
  checkUnique(repaired.unclear_requirements);
  checkUnique(repaired.deliverables_checklist);
  checkUnique(repaired.client_questions);
});

test('5. Rejects deliverables when there are no confirmed requirements or when untraced', () => {
  const noConfirmedWithDeliverable = makeValidAnalysis({
    confirmed_requirements: [],
    deliverables_checklist: [
      {
        id: 'DEL-1',
        title: 'Online appointment booking',
        details: 'Booking flow',
        evidence: 'online appointment booking',
        checked: false,
      },
    ],
  });

  assert.throws(
    () => validateAndSanitizeAnalysis(noConfirmedWithDeliverable, SAMPLE_REQUEST),
    (err: unknown) =>
      err instanceof AnalyzerError &&
      err.status === 502 &&
      err.code === 'DELIVERABLE_TRACEABILITY_FAILED'
  );

  const untracedDeliverable = makeValidAnalysis({
    confirmed_requirements: [
      {
        id: 'CR-1',
        category: 'Feature',
        requirement: 'Include a contact form.',
        evidence: 'contact form',
      },
    ],
    deliverables_checklist: [
      {
        id: 'DEL-1',
        title: 'Dental clinic appointment scheduler',
        details: 'Online scheduling',
        evidence: 'online appointment booking',
        checked: false,
      },
    ],
  });

  assert.throws(
    () => validateAndSanitizeAnalysis(untracedDeliverable, SAMPLE_REQUEST),
    (err: unknown) =>
      err instanceof AnalyzerError && err.code === 'DELIVERABLE_TRACEABILITY_FAILED'
  );
});

test('6. Enforces per-IP rate limiting (HTTP 429) and sets security headers on Express', async () => {
  const app = await createApp({
    attachFrontend: false,
    fastApiBackendUrl: '',
    rateLimitMaxRequests: 2,
    rateLimitWindowMs: 60_000,
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'no-referrer');

    // First 2 requests pass rate limiter (rejected by input validation 400 without calling Gemini)
    for (let i = 0; i < 2; i += 1) {
      const res = await fetch(`${baseUrl}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_text: 'x' }),
      });
      assert.equal(res.status, 400);
    }

    // 3rd request from same IP triggers HTTP 429 with Retry-After
    const limited = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_text: 'We need a dental clinic website.' }),
    });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
    const body = (await limited.json()) as { error: string; code: string };
    assert.equal(body.code, 'RATE_LIMITED');
    assert.match(body.error, /Too many analysis requests/i);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('7. Handles invalid/non-JSON FastAPI upstream responses, upstream timeouts, and blocks cloud metadata URLs', async () => {
  // Verify cloud metadata URL blocking
  for (const blockedUrl of [
    'http://169.254.169.254/latest/meta-data',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://metadata.goog',
    'http://[::ffff:169.254.169.254]:8000',
    'http://2852039166:8000',
    'http://user:pass@127.0.0.1:8000',
    'file:///etc/passwd',
  ]) {
    const check = validateFastApiUrl(blockedUrl);
    assert.equal(check.url, null, `Expected ${blockedUrl} to be blocked`);
    assert.ok(check.rejectedReason);
  }

  // Spin up mock upstream server returning non-JSON HTML on /api/analyze and stalling on /api/health
  let upstreamMode: 'html' | 'timeout' = 'html';
  const mockUpstream = http.createServer((req, res) => {
    if (upstreamMode === 'timeout') {
      // Intentionally delay longer than proxyTimeoutMs
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
        }
      }, 1500);
      return;
    }
    res.writeHead(502, { 'Content-Type': 'text/html' });
    res.end('<html><body>502 Bad Gateway</body></html>');
  });

  await new Promise<void>((resolve) => mockUpstream.listen(0, '127.0.0.1', resolve));
  const upAddr = mockUpstream.address();
  assert.ok(upAddr && typeof upAddr === 'object');
  const upstreamUrl = `http://127.0.0.1:${upAddr.port}`;

  const app = await createApp({
    attachFrontend: false,
    fastApiBackendUrl: upstreamUrl,
    rateLimitMaxRequests: 10,
    rateLimitWindowMs: 60_000,
    proxyTimeoutMs: 200,
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const appAddr = server.address();
  assert.ok(appAddr && typeof appAddr === 'object');
  const baseUrl = `http://127.0.0.1:${appAddr.port}`;

  try {
    // 7a. Non-JSON HTML upstream response -> safe HTTP 502 INVALID_UPSTREAM_RESPONSE
    upstreamMode = 'html';
    const htmlRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_text: 'We need a simple web app.' }),
    });
    assert.equal(htmlRes.status, 502);
    const htmlBody = (await htmlRes.json()) as { error: string; code: string };
    assert.equal(htmlBody.code, 'INVALID_UPSTREAM_RESPONSE');
    assert.ok(!htmlBody.error.includes('<html>'));

    // 7b. Upstream timeout -> safe HTTP 504 UPSTREAM_TIMEOUT
    upstreamMode = 'timeout';
    const timeoutRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_text: 'We need a simple web app.' }),
    });
    assert.equal(timeoutRes.status, 504);
    const timeoutBody = (await timeoutRes.json()) as { error: string; code: string };
    assert.equal(timeoutBody.code, 'UPSTREAM_TIMEOUT');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
  }
});
