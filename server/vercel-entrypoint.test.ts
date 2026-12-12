import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import analyzeHandler from '../api/analyze.ts';
import healthHandler from '../api/health.ts';
import vercelHandler from '../api/index.ts';
import { createApiApp } from '../server.ts';
import type { AnalysisResult } from '../src/types/brief.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function makeValidAnalysis(): AnalysisResult {
  return {
    sufficient_detail: true,
    sufficiency_note: 'The client specified a landing page for their studio launch.',
    confirmed_requirements: [
      {
        id: 'CONF-1',
        category: 'Feature',
        requirement: 'Build a landing page for our studio launch',
        evidence: 'Build a landing page for our studio launch',
      },
    ],
    unclear_requirements: [],
    contradictions: [],
    missing_decisions: [],
    project_brief: {
      project_title: 'Studio Launch Landing Page',
      project_summary: 'Build a landing page for our studio launch.',
      target_audience: 'To be confirmed',
      platform_and_scope: 'To be confirmed',
      confirmed_features: ['Build a landing page for our studio launch'],
      timeline_and_deadline: 'To be confirmed',
      budget: 'To be confirmed',
      content_and_assets: 'To be confirmed',
      responsibilities: 'To be confirmed',
      acceptance_criteria: 'To be confirmed',
    },
    deliverables_checklist: [
      {
        id: 'DEL-1',
        title: 'Studio launch landing page',
        details: 'Deliver the studio launch landing page.',
        evidence: 'Build a landing page for our studio launch',
        checked: false,
      },
    ],
    client_questions: [],
  };
}

async function startServer(handler: http.RequestListener): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test HTTP server.');
  }
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
}

async function closeServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

test('Vercel api/index.ts handler serves GET /api/health with security headers', async () => {
  const { server, baseUrl } = await startServer(vercelHandler);
  try {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /application\/json/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');

    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'BriefReady API');
    assert.equal(body.runtime, 'node-express');
    assert.equal(typeof body.model, 'string');
    assert.equal(typeof body.gemini_configured, 'boolean');
  } finally {
    await closeServer(server);
  }
});

test('Vercel api/index.ts handler returns JSON 400 VALIDATION_ERROR and INVALID_JSON on /api/analyze', async () => {
  const { server, baseUrl } = await startServer(vercelHandler);
  try {
    const shortRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_text: 'hi' }),
    });
    assert.equal(shortRes.status, 400);
    assert.match(shortRes.headers.get('content-type') ?? '', /application\/json/);
    const shortBody = (await shortRes.json()) as Record<string, unknown>;
    assert.equal(shortBody.code, 'VALIDATION_ERROR');

    const badJsonRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"request_text":',
    });
    assert.equal(badJsonRes.status, 400);
    assert.match(badJsonRes.headers.get('content-type') ?? '', /application\/json/);
    const badJsonBody = (await badJsonRes.json()) as Record<string, unknown>;
    assert.equal(badJsonBody.code, 'INVALID_JSON');
  } finally {
    await closeServer(server);
  }
});

test('Vercel api/index.ts handler returns JSON 404 NOT_FOUND for unknown /api/* routes', async () => {
  const { server, baseUrl } = await startServer(vercelHandler);
  try {
    for (const method of ['GET', 'POST'] as const) {
      const res = await fetch(`${baseUrl}/api/does-not-exist`, {
        method,
        headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
        body: method === 'POST' ? JSON.stringify({}) : undefined,
      });
      assert.equal(res.status, 404);
      assert.match(res.headers.get('content-type') ?? '', /application\/json/);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.code, 'NOT_FOUND');
    }
  } finally {
    await closeServer(server);
  }
});

test('createApiApp handles pre-parsed serverless req.body without stalling on express.json()', async () => {
  let calledWith = '';
  const app = createApiApp({
    analyzeFn: async (requestText: string) => {
      calledWith = requestText;
      return { analysis: makeValidAnalysis(), model: 'gemini-4-hydrogen' };
    },
  });

  // Simulate a serverless runtime where the request body stream has already been consumed and parsed onto req.body.
  const server = http.createServer((req, res) => {
    req.resume();
    (req as http.IncomingMessage & { body?: unknown }).body = {
      request_text: 'Build a landing page for our studio launch',
    };
    app(req, res);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const res = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { analysis: AnalysisResult; meta: { model: string } };
    assert.equal(calledWith, 'Build a landing page for our studio launch');
    assert.equal(body.meta.model, 'gemini-4-hydrogen');
    assert.equal(body.analysis.project_brief.project_title, 'Studio Launch Landing Page');
  } finally {
    await closeServer(server);
  }
});

test('vercel.json and package.json declare valid Vite + Node 22.x + api/index.ts rewrite configuration', () => {
  const vercelConfigPath = path.join(ROOT_DIR, 'vercel.json');
  const packageJsonPath = path.join(ROOT_DIR, 'package.json');

  const vercelConfig = JSON.parse(fs.readFileSync(vercelConfigPath, 'utf8')) as {
    framework?: string;
    buildCommand?: string;
    outputDirectory?: string;
    functions?: Record<string, { maxDuration?: number }>;
    rewrites?: Array<{ source?: string; destination?: string }>;
  };
  assert.equal(vercelConfig.framework, 'vite');
  assert.equal(vercelConfig.buildCommand, 'npm run build');
  assert.equal(vercelConfig.outputDirectory, 'dist');
  assert.equal(vercelConfig.functions?.['api/**/*.ts']?.maxDuration, 60);
  assert.deepEqual(vercelConfig.rewrites, [
    { source: '/api/:path*', destination: '/api/index' },
  ]);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'api/index.ts')), true);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'api/analyze.ts')), true);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'api/health.ts')), true);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'api/[...path].ts')), false);
  assert.strictEqual(analyzeHandler, vercelHandler);
  assert.strictEqual(healthHandler, vercelHandler);

  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as {
    engines?: { node?: string };
  };
  assert.equal(packageJson.engines?.node, '22.x');
});
