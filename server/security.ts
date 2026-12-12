import type { NextFunction, Request, Response } from 'express';

const BLOCKED_METADATA_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  '169.254.169.254',
  '169.254.170.2',
  'fd00:ec2::254',
  '0.0.0.0',
]);

function isMetadataOrLinkLocalHost(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (BLOCKED_METADATA_HOSTS.has(host)) return true;

  // Reject IPv4 link-local 169.254.0.0/16 (cloud metadata range)
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) return true;

  // Reject IPv6 link-local (fe80::/10) and IPv4-mapped metadata addresses
  if (host.startsWith('fe80:') || host.startsWith('::ffff:169.254.') || host.startsWith('::ffff:a9fe:')) {
    return true;
  }

  // Reject obfuscated single-integer or hex IPv4 literals (e.g. 2852039166 or 0xa9fea9fe)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return true;

  // Reject octal-prefixed IPv4 segments (e.g. 0251.0376.0251.0376)
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const parts = host.split('.');
    if (parts.some((p) => p.length > 1 && p.startsWith('0'))) {
      return true;
    }
  }

  return false;
}

export interface FastApiUrlCheck {
  url: string | null;
  rejectedReason: string | null;
}

export function validateFastApiUrl(rawUrl: string | undefined): FastApiUrlCheck {
  const raw = rawUrl?.trim();
  if (!raw) {
    return { url: null, rejectedReason: null };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { url: null, rejectedReason: 'FASTAPI_BACKEND_URL is not a valid URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { url: null, rejectedReason: 'FASTAPI_BACKEND_URL must use http or https.' };
  }

  if (parsed.username || parsed.password) {
    return { url: null, rejectedReason: 'FASTAPI_BACKEND_URL must not contain embedded credentials.' };
  }

  if (isMetadataOrLinkLocalHost(parsed.hostname)) {
    return {
      url: null,
      rejectedReason: 'FASTAPI_BACKEND_URL cannot target cloud metadata or link-local addresses.',
    };
  }

  return {
    url: parsed.origin + parsed.pathname.replace(/\/$/, ''),
    rejectedReason: null,
  };
}

export interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

export class InMemoryRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly hits = new Map<string, number[]>();

  constructor(options: RateLimiterOptions) {
    this.maxRequests = Math.max(1, options.maxRequests);
    this.windowMs = Math.max(1000, options.windowMs);
  }

  check(key: string, now = Date.now()): RateLimitResult {
    const cutoff = now - this.windowMs;
    const existing = this.hits.get(key) ?? [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      const oldestInWindow = recent[0] ?? now;
      const retryAfterMs = Math.max(1000, oldestInWindow + this.windowMs - now);
      this.hits.set(key, recent);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        remaining: 0,
      };
    }

    recent.push(now);
    this.hits.set(key, recent);

    // Opportunistic cleanup to bound memory usage
    if (this.hits.size > 1000) {
      for (const [entryKey, timestamps] of this.hits.entries()) {
        const fresh = timestamps.filter((ts) => ts > cutoff);
        if (fresh.length === 0) {
          this.hits.delete(entryKey);
        } else {
          this.hits.set(entryKey, fresh);
        }
      }
    }

    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, this.maxRequests - recent.length),
    };
  }
}

export function extractClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function createAnalyzeRateLimitMiddleware(options: RateLimiterOptions) {
  const limiter = new InMemoryRateLimiter(options);
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = extractClientIp(req);
    const decision = limiter.check(ip);
    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds));
      return res.status(429).json({
        error: `Too many analysis requests from this client. Please wait ${decision.retryAfterSeconds} seconds and try again.`,
        code: 'RATE_LIMITED',
      });
    }
    return next();
  };
}

export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  return next();
}

export async function parseUpstreamJsonSafely(
  upstream: globalThis.Response
): Promise<{ ok: true; data: unknown } | { ok: false }> {
  let rawText: string;
  try {
    rawText = await upstream.text();
  } catch {
    return { ok: false };
  }

  if (!rawText.trim()) {
    return { ok: false };
  }

  try {
    const parsed: unknown = JSON.parse(rawText);
    if (parsed === null || typeof parsed !== 'object') {
      return { ok: false };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false };
  }
}
