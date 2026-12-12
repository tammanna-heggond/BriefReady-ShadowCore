import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../server.ts';
import type { AnalysisResult, AnalyzeResponse } from '../src/types/brief.ts';
import { parseAnalyzeApiResponse } from '../src/utils/apiResponse.ts';

function makeValidAnalysis(overrides: Partial<AnalysisResult> = {}): AnalysisResult {
  return {
    sufficient_detail: true,
    sufficiency_note: 'Confirmed dental clinic website with online appointment booking.',
    confirmed_requirements: [
      {
        id: 'conf-1',
        category: 'Feature',
        requirement: 'Include online appointment booking.',
        evidence: 'online appointment booking',
      },
    ],
    unclear_requirements: [
      {
        id: 'unc-1',
        term_or_phrase: 'modern',
        issue_type: 'vague',
        explanation: 'Subjective visual style.',
        evidence: 'modern website',
      },
    ],
    contradictions: [],
    missing_decisions: [
      {
        id: 'miss-1',
        area: 'Budget',
        description: 'No budget stated.',
        why_it_matters: 'Needed to scope implementation.',
        priority: 'High',
      },
    ],
    project_brief: {
      project_title: 'Dental Clinic Website',
      project_summary: 'Website with online appointment booking.',
      target_audience: 'To be confirmed',
      platform_and_scope: 'Website',
      confirmed_features: ['Online appointment booking'],
      timeline_and_deadline: 'To be confirmed',
      budget: 'To be confirmed',
      content_and_assets: 'To be confirmed',
      responsibilities: 'To be confirmed',
      acceptance_criteria: 'To be confirmed',
    },
    deliverables_checklist: [
      {
        id: 'del-1',
        title: 'Online appointment booking',
        details: '',
        evidence: 'online appointment booking',
        checked: false,
      },
    ],
    client_questions: [
      {
        id: 'q-1',
        priority: 'High',
        category: 'Budget',
        question: 'What is your approved budget range?',
        reason: '',
      },
    ],
    ...overrides,
  };
}

test('1. Express POST /api/analyze 200 OK response matches AnalyzeResponse and parses cleanly', async () => {
  const expected = makeValidAnalysis();
  const app = await createApp({
    attachFrontend: false,
    fastApiBackendUrl: '',
    analyzeFn: async () => ({
      analysis: expected,
      model: 'gemini-4-hydrogen',
    }),
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_text: 'We need a modern website with online appointment booking.' }),
    });

    const rawText = await res.text();
    const parsed = parseAnalyzeApiResponse({
      ok: res.ok,
      status: res.status,
      contentType: res.headers.get('content-type'),
      rawText,
    });

    assert.equal(res.status, 200);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.deepEqual(parsed.analysis, expected);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('2. FastAPI Pydantic-serialized AnalyzeResponse (including empty arrays & optional blanks) parses cleanly', () => {
  const fastApiResponse: AnalyzeResponse = {
    analysis: makeValidAnalysis({
      sufficient_detail: false,
      confirmed_requirements: [],
      unclear_requirements: [],
      contradictions: [],
      deliverables_checklist: [],
      project_brief: {
        project_title: 'To be confirmed',
        project_summary: 'To be confirmed',
        target_audience: 'To be confirmed',
        platform_and_scope: 'To be confirmed',
        confirmed_features: [],
        timeline_and_deadline: 'To be confirmed',
        budget: 'To be confirmed',
        content_and_assets: 'To be confirmed',
        responsibilities: 'To be confirmed',
        acceptance_criteria: 'To be confirmed',
      },
    }),
    meta: {
      analyzed_at: '2026-12-10T00:00:00+00:00',
      model: 'gemini-4-hydrogen',
      character_count: 14,
    },
  };

  const parsed = parseAnalyzeApiResponse({
    ok: true,
    status: 200,
    contentType: 'application/json',
    rawText: JSON.stringify(fastApiResponse),
  });

  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.analysis.sufficient_detail, false);
    assert.deepEqual(parsed.analysis.confirmed_requirements, []);
    assert.deepEqual(parsed.analysis.project_brief.confirmed_features, []);
  }
});

test('3. Reproduces and clearly handles all conditions that previously triggered unexpected format or runtime crashes', () => {
  // 3a. HTTP 200 OK HTML (SPA fallback / proxy HTML instead of JSON)
  const htmlRes = parseAnalyzeApiResponse({
    ok: true,
    status: 200,
    contentType: 'text/html; charset=utf-8',
    rawText: '<!doctype html><html><body><div id="root"></div></body></html>',
  });
  assert.equal(htmlRes.ok, false);
  if (!htmlRes.ok) {
    assert.match(htmlRes.error, /HTML instead of JSON/i);
  }

  // 3b. HTTP 200 OK empty body
  const emptyRes = parseAnalyzeApiResponse({
    ok: true,
    status: 200,
    contentType: 'application/json',
    rawText: '',
  });
  assert.equal(emptyRes.ok, false);
  if (!emptyRes.ok) {
    assert.match(emptyRes.error, /empty or non-JSON/i);
  }

  // 3c. HTTP 200 OK JSON primitive (previously threw TypeError on `'analysis' in payload`)
  const primitiveRes = parseAnalyzeApiResponse({
    ok: true,
    status: 200,
    contentType: 'application/json',
    rawText: '"ok"',
  });
  assert.equal(primitiveRes.ok, false);
  if (!primitiveRes.ok) {
    assert.match(primitiveRes.error, /unexpected response format/i);
  }

  // 3d. HTTP 200 OK with `{ analysis: null }` or `{ analysis: {} }` (previously passed `'analysis' in payload` and crashed UI)
  for (const badBody of [{ analysis: null }, { analysis: {} }, { analysis: { sufficient_detail: true } }]) {
    const res = parseAnalyzeApiResponse({
      ok: true,
      status: 200,
      contentType: 'application/json',
      rawText: JSON.stringify(badBody),
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.match(res.error, /unexpected response format/i);
    }
  }

  // 3e. HTTP 200 OK accidentally carrying an error JSON payload
  const errorOn200 = parseAnalyzeApiResponse({
    ok: true,
    status: 200,
    contentType: 'application/json',
    rawText: JSON.stringify({ error: 'Upstream backend unavailable.', code: 'UPSTREAM_ERROR' }),
  });
  assert.equal(errorOn200.ok, false);
  if (!errorOn200.ok) {
    assert.equal(errorOn200.error, 'Upstream backend unavailable.');
  }
});

test('4. Non-2xx Express and FastAPI error responses (including Pydantic array detail) are never treated as success', () => {
  // FastAPI 422 Pydantic v2 array detail
  const fastApi422 = parseAnalyzeApiResponse({
    ok: false,
    status: 422,
    contentType: 'application/json',
    rawText: JSON.stringify({
      detail: [{ loc: ['body', 'request_text'], msg: 'String should have at least 3 characters', type: 'string_too_short' }],
    }),
  });
  assert.equal(fastApi422.ok, false);
  if (!fastApi422.ok) {
    assert.equal(fastApi422.error, 'String should have at least 3 characters');
  }

  // Error status carrying an analysis key must STILL fail (never processed as success)
  const errorWithAnalysis = parseAnalyzeApiResponse({
    ok: false,
    status: 500,
    contentType: 'application/json',
    rawText: JSON.stringify({ error: 'Internal failure', analysis: makeValidAnalysis() }),
  });
  assert.equal(errorWithAnalysis.ok, false);
  if (!errorWithAnalysis.ok) {
    assert.equal(errorWithAnalysis.error, 'Internal failure');
  }
});

test('5. Defensive wrapper compatibility ({ success, data } and bare AnalysisResult) works when schema-valid', () => {
  const valid = makeValidAnalysis();

  const wrapped = parseAnalyzeApiResponse({
    ok: true,
    status: 200,
    contentType: 'application/json',
    rawText: JSON.stringify({ success: true, data: { analysis: valid } }),
  });
  assert.equal(wrapped.ok, true);
  if (wrapped.ok) {
    assert.deepEqual(wrapped.analysis, valid);
  }

  const bare = parseAnalyzeApiResponse({
    ok: true,
    status: 200,
    contentType: 'application/json',
    rawText: JSON.stringify(valid),
  });
  assert.equal(bare.ok, true);
  if (bare.ok) {
    assert.deepEqual(bare.analysis, valid);
  }

  // Wrapper with success: false must fail even if HTTP 200
  const wrappedFail = parseAnalyzeApiResponse({
    ok: true,
    status: 200,
    contentType: 'application/json',
    rawText: JSON.stringify({ success: false, error: 'Validation rejected request.' }),
  });
  assert.equal(wrappedFail.ok, false);
  if (!wrappedFail.ok) {
    assert.equal(wrappedFail.error, 'Validation rejected request.');
  }
});

test('6. Express FastAPI proxy rejects malformed 200 JSON as 502 and unknown /api routes return JSON 404', async () => {
  const mockUpstream = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', message: 'not an AnalyzeResponse' }));
  });
  await new Promise<void>((resolve) => mockUpstream.listen(0, '127.0.0.1', resolve));
  const upAddr = mockUpstream.address();
  assert.ok(upAddr && typeof upAddr === 'object');

  const app = await createApp({
    attachFrontend: false,
    fastApiBackendUrl: `http://127.0.0.1:${upAddr.port}`,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const appAddr = server.address();
  assert.ok(appAddr && typeof appAddr === 'object');
  const baseUrl = `http://127.0.0.1:${appAddr.port}`;

  try {
    const badProxyRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_text: 'We need a simple web app.' }),
    });
    assert.equal(badProxyRes.status, 502);
    const badProxyBody = (await badProxyRes.json()) as { error: string; code: string };
    assert.equal(badProxyBody.code, 'INVALID_UPSTREAM_RESPONSE');

    const unknownApiRes = await fetch(`${baseUrl}/api/does-not-exist`, { method: 'POST' });
    assert.equal(unknownApiRes.status, 404);
    assert.match(unknownApiRes.headers.get('content-type') || '', /application\/json/i);
    const unknownBody = (await unknownApiRes.json()) as { error: string; code: string };
    assert.equal(unknownBody.code, 'NOT_FOUND');

    const badJsonRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-valid-json',
    });
    assert.equal(badJsonRes.status, 400);
    assert.match(badJsonRes.headers.get('content-type') || '', /application\/json/i);
    const badJsonBody = (await badJsonRes.json()) as { error: string; code: string };
    assert.equal(badJsonBody.code, 'INVALID_JSON');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
  }
});
