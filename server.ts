import 'dotenv/config';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  analyzeClientRequest,
  AnalysisResultSchema,
  AnalyzerError,
  refineProjectBrief,
  resolveGeminiModel,
} from './server/analyzer.ts';
import {
  createAnalyzeRateLimitMiddleware,
  parseUpstreamJsonSafely,
  securityHeadersMiddleware,
  validateFastApiUrl,
} from './server/security.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const DEFAULT_RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX_REQUESTS) || 20;
const DEFAULT_RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS) || 60_000;
const DEFAULT_HEALTH_TIMEOUT_MS = 10_000;
const DEFAULT_ANALYZE_TIMEOUT_MS = Number(process.env.FASTAPI_PROXY_TIMEOUT_MS) || 95_000;

const AnalyzeBodySchema = z.object({
  request_text: z
    .string({ error: 'Please provide a client project request as text.' })
    .transform((val) => val.trim())
    .refine((val) => val.length >= 3, {
      message: 'Please paste a client project request (at least 3 characters).',
    })
    .refine((val) => val.length <= 20000, {
      message: 'Request is too long (maximum 20,000 characters). Please shorten it and try again.',
    }),
});

const ClarificationAnswerSchema = z.object({
  question_id: z
    .string({ error: 'Each clarification must include a question_id.' })
    .transform((val) => val.trim())
    .refine((val) => val.length >= 1 && val.length <= 120, {
      message: 'Clarification question_id must be between 1 and 120 characters.',
    }),
  question: z
    .string({ error: 'Each clarification must include the question text.' })
    .transform((val) => val.trim())
    .refine((val) => val.length >= 2 && val.length <= 1000, {
      message: 'Clarification question text must be between 2 and 1,000 characters.',
    }),
  answer: z
    .string({ error: 'Each clarification must include an answer.' })
    .transform((val) => val.trim())
    .refine((val) => val.length >= 1, {
      message: 'Clarification answer cannot be empty.',
    })
    .refine((val) => val.length <= 4000, {
      message: 'Clarification answer is too long (maximum 4,000 characters).',
    }),
  category: z.string().max(120).optional(),
  priority: z.enum(['High', 'Medium', 'Low']).optional(),
  answered_at: z.string().max(64).optional(),
});

const RefineBodySchema = z.object({
  original_request: z
    .string({ error: 'Original client request text is required for refinement.' })
    .transform((val) => val.trim())
    .refine((val) => val.length >= 3, {
      message: 'Original request must be at least 3 characters.',
    })
    .refine((val) => val.length <= 20000, {
      message: 'Original request exceeds maximum length of 20,000 characters.',
    }),
  previous_analysis: AnalysisResultSchema,
  clarifications: z
    .array(ClarificationAnswerSchema)
    .min(1, { message: 'Please provide at least one clarification answer before regenerating the brief.' })
    .max(50, { message: 'Maximum 50 clarification answers can be applied at once.' }),
});

export interface CreateAppOptions {
  attachFrontend?: boolean;
  fastApiBackendUrl?: string;
  rateLimitMaxRequests?: number;
  rateLimitWindowMs?: number;
  proxyTimeoutMs?: number;
  analyzeFn?: typeof analyzeClientRequest;
  refineFn?: typeof refineProjectBrief;
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.name === 'TimeoutError' || err.name === 'AbortError';
}

export function createApiApp(options: CreateAppOptions = {}): Express {
  const {
    fastApiBackendUrl = process.env.FASTAPI_BACKEND_URL,
    rateLimitMaxRequests = DEFAULT_RATE_LIMIT_MAX,
    rateLimitWindowMs = DEFAULT_RATE_LIMIT_WINDOW_MS,
    proxyTimeoutMs = DEFAULT_ANALYZE_TIMEOUT_MS,
    analyzeFn = analyzeClientRequest,
    refineFn = refineProjectBrief,
  } = options;

  const app = express();
  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware);

  // If a serverless runtime has already parsed req.body, mark _body so express.json() does not stall on an already-consumed stream.
  app.use((req: Request & { _body?: boolean }, _res: Response, next: NextFunction) => {
    if (req.body !== undefined && !req._body) {
      req._body = true;
    }
    return next();
  });

  app.use(express.json({ limit: '256kb' }));

  const fastApiCheck = validateFastApiUrl(fastApiBackendUrl);
  if (fastApiCheck.rejectedReason) {
    console.warn(`[BriefReady] Ignored FASTAPI_BACKEND_URL: ${fastApiCheck.rejectedReason}`);
  }
  const fastApiUrl = fastApiCheck.url;

  const analyzeRateLimiter = createAnalyzeRateLimitMiddleware({
    maxRequests: rateLimitMaxRequests,
    windowMs: rateLimitWindowMs,
  });

  app.get('/api/health', async (_req: Request, res: Response) => {
    if (fastApiUrl) {
      try {
        const upstream = await fetch(`${fastApiUrl}/api/health`, {
          signal: AbortSignal.timeout(Math.min(proxyTimeoutMs, DEFAULT_HEALTH_TIMEOUT_MS)),
        });
        const parsed = await parseUpstreamJsonSafely(upstream);
        if (!parsed.ok) {
          return res.status(502).json({
            status: 'degraded',
            service: 'BriefReady API',
            runtime: 'fastapi-proxy',
            error: 'FastAPI backend returned an invalid non-JSON health response.',
            code: 'INVALID_UPSTREAM_RESPONSE',
          });
        }
        return res.status(upstream.status).json(parsed.data);
      } catch (err) {
        if (isTimeoutError(err)) {
          return res.status(504).json({
            status: 'degraded',
            service: 'BriefReady API',
            runtime: 'fastapi-proxy',
            error: 'FastAPI health check timed out.',
            code: 'UPSTREAM_TIMEOUT',
          });
        }
        return res.status(503).json({
          status: 'degraded',
          service: 'BriefReady API',
          runtime: 'fastapi-proxy',
          error: 'FastAPI backend is unreachable.',
          code: 'FASTAPI_UNREACHABLE',
        });
      }
    }

    const keyConfigured =
      Boolean(process.env.GEMINI_API_KEY?.trim()) &&
      process.env.GEMINI_API_KEY?.trim() !== 'MY_GEMINI_API_KEY';

    const resolvedModel = resolveGeminiModel();

    return res.json({
      status: 'ok',
      service: 'BriefReady API',
      runtime: 'node-express',
      model: resolvedModel.model,
      gemini_configured: keyConfigured,
      ...(resolvedModel.warning ? { model_warning: resolvedModel.warning } : {}),
    });
  });

  app.post('/api/analyze', analyzeRateLimiter, async (req: Request, res: Response) => {
    const parsed = AnalyzeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid request payload.';
      return res.status(400).json({
        error: firstIssue,
        code: 'VALIDATION_ERROR',
      });
    }

    const { request_text } = parsed.data;

    if (fastApiUrl) {
      try {
        const upstream = await fetch(`${fastApiUrl}/api/analyze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ request_text }),
          signal: AbortSignal.timeout(proxyTimeoutMs),
        });
        const parsedUpstream = await parseUpstreamJsonSafely(upstream);
        if (!parsedUpstream.ok) {
          return res.status(502).json({
            error: 'The FastAPI analysis backend returned an invalid response. Please check the backend service and try again.',
            code: 'INVALID_UPSTREAM_RESPONSE',
          });
        }
        const retryAfterHeader = upstream.headers.get('retry-after');
        if (retryAfterHeader) {
          res.setHeader('Retry-After', retryAfterHeader);
        }
        if (upstream.ok) {
          const upstreamObj =
            !Array.isArray(parsedUpstream.data) && typeof parsedUpstream.data === 'object'
              ? (parsedUpstream.data as Record<string, unknown>)
              : null;
          const analysisCheck =
            upstreamObj && 'analysis' in upstreamObj
              ? AnalysisResultSchema.safeParse(upstreamObj.analysis)
              : null;
          if (!analysisCheck || !analysisCheck.success) {
            return res.status(502).json({
              error:
                'The FastAPI analysis backend returned an unexpected response format. Please check the backend service and try again.',
              code: 'INVALID_UPSTREAM_RESPONSE',
            });
          }
        }
        return res.status(upstream.status).json(parsedUpstream.data);
      } catch (err) {
        if (isTimeoutError(err)) {
          return res.status(504).json({
            error: 'The FastAPI analysis backend timed out while processing the request. Please try again.',
            code: 'UPSTREAM_TIMEOUT',
          });
        }
        return res.status(502).json({
          error: 'Could not reach the FastAPI analysis backend. Ensure uvicorn is running.',
          code: 'FASTAPI_UNREACHABLE',
        });
      }
    }

    try {
      const { analysis, model } = await analyzeFn(request_text);
      return res.json({
        analysis,
        meta: {
          analyzed_at: new Date().toISOString(),
          model,
          character_count: request_text.length,
        },
      });
    } catch (err) {
      if (err instanceof AnalyzerError) {
        if (err.retryAfterSeconds && err.retryAfterSeconds > 0) {
          res.setHeader('Retry-After', String(err.retryAfterSeconds));
        }
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
        });
      }
      return res.status(500).json({
        error: 'An unexpected server error occurred while analyzing the request.',
        code: 'INTERNAL_ERROR',
      });
    }
  });

  app.post('/api/refine', analyzeRateLimiter, async (req: Request, res: Response) => {
    const parsed = RefineBodySchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid refinement payload.';
      return res.status(400).json({
        error: firstIssue,
        code: 'VALIDATION_ERROR',
      });
    }

    const { original_request, previous_analysis, clarifications } = parsed.data;

    try {
      const { analysis, model } = await refineFn({
        originalRequest: original_request,
        previousAnalysis: previous_analysis,
        clarifications,
      });

      return res.json({
        analysis,
        meta: {
          refined_at: new Date().toISOString(),
          model,
          clarifications_applied: clarifications.length,
        },
      });
    } catch (err) {
      if (err instanceof AnalyzerError) {
        if (err.retryAfterSeconds && err.retryAfterSeconds > 0) {
          res.setHeader('Retry-After', String(err.retryAfterSeconds));
        }
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
        });
      }
      return res.status(500).json({
        error: 'An unexpected server error occurred while refining the project brief.',
        code: 'INTERNAL_ERROR',
      });
    }
  });

  // Ensure unmatched /api/* routes and malformed JSON payloads always return JSON (never HTML fallback).
  app.use('/api', (_req: Request, res: Response) => {
    return res.status(404).json({
      error: 'API endpoint not found.',
      code: 'NOT_FOUND',
    });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (
      req.path.startsWith('/api') &&
      err instanceof SyntaxError &&
      'status' in err &&
      (err as { status?: number }).status === 400
    ) {
      return res.status(400).json({
        error: 'Request body must be valid JSON.',
        code: 'INVALID_JSON',
      });
    }
    return next(err);
  });

  return app;
}

export async function createApp(options: CreateAppOptions = {}): Promise<Express> {
  const { attachFrontend = true } = options;
  const app = createApiApp(options);

  if (attachFrontend) {
    if (!IS_PROD) {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(__dirname, 'dist');
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req: Request, res: Response) => {
        const indexFile = path.join(distDir, 'index.html');
        if (fs.existsSync(indexFile)) {
          res.sendFile(indexFile);
        } else {
          res.status(404).send('Build output not found. Run npm run build first.');
        }
      });
    }
  }

  return app;
}

const apiApp = createApiApp();
export default apiApp;

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  createApp()
    .then((app) => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`BriefReady server listening on http://0.0.0.0:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start BriefReady server:', err instanceof Error ? err.message : 'Unknown error');
      process.exit(1);
    });
}
