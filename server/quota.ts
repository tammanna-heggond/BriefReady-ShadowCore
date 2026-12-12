import crypto from 'node:crypto';

export type GeminiQuotaCategory =
  | 'rpm'
  | 'tpm'
  | 'rpd'
  | 'billing_restriction'
  | 'temporary_overload'
  | 'quota_exhausted';

export interface ClassifiedGeminiError {
  kind:
    | 'quota'
    | 'api_key_invalid'
    | 'model_not_found'
    | 'network'
    | 'timeout'
    | 'upstream';
  quotaCategory?: GeminiQuotaCategory;
  httpStatus: number;
  code: string;
  userMessage: string;
  retryable: boolean;
  retryAfterMs: number | null;
  retryAfterSeconds: number | null;
  upstreamStatus: number | null;
}

export interface RetryPolicyConfig {
  maxTransientRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  maxRetryAfterWaitMs: number;
  totalTimeoutMs: number;
  perAttemptTimeoutMs: number;
  minAttemptBufferMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicyConfig = {
  maxTransientRetries: 4,
  baseDelayMs: 2000,
  maxDelayMs: 10_000,
  maxRetryAfterWaitMs: 15_000,
  totalTimeoutMs: 45_000,
  perAttemptTimeoutMs: 30_000,
  minAttemptBufferMs: 2_000,
};

interface GoogleErrorDetail {
  '@type'?: string;
  retryDelay?: string | { seconds?: number | string; nanos?: number };
  reason?: string;
  domain?: string;
  metadata?: Record<string, unknown>;
  violations?: Array<{
    quotaMetric?: string;
    quotaId?: string;
    quotaValue?: string | number;
    description?: string;
    subject?: string;
    quotaDimensions?: Record<string, unknown>;
  }>;
}

interface ParsedGoogleErrorBody {
  code?: number;
  message?: string;
  status?: string;
  details?: GoogleErrorDetail[];
}

export function parseRetryAfterHeaderValue(
  rawValue: string | null | undefined,
  nowMs = Date.now()
): number | null {
  if (!rawValue) return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  // Numeric seconds (integer or float)
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.ceil(seconds * 1000);
    }
  }

  // HTTP-date format (RFC 7231)
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, Math.ceil(parsedDate - nowMs));
  }

  return null;
}

export function parseRetryAfterMsHeaderValue(
  rawValue: string | null | undefined
): number | null {
  if (!rawValue) return null;
  const num = Number(rawValue.trim());
  if (Number.isFinite(num) && num >= 0) {
    return Math.ceil(num);
  }
  return null;
}

export function parseGoogleDurationToMs(
  value: string | { seconds?: number | string; nanos?: number } | null | undefined
): number | null {
  if (!value) return null;

  if (typeof value === 'object') {
    const secs = Number(value.seconds ?? 0);
    const nanos = Number(value.nanos ?? 0);
    if (Number.isFinite(secs) && Number.isFinite(nanos) && (secs > 0 || nanos > 0)) {
      return Math.ceil(secs * 1000 + nanos / 1_000_000);
    }
    return null;
  }

  const trimmed = value.trim().toLowerCase();
  const msMatch = trimmed.match(/^(\d+(?:\.\d+)?)ms$/);
  if (msMatch) {
    return Math.ceil(Number(msMatch[1]));
  }
  const secMatch = trimmed.match(/^(\d+(?:\.\d+)?)s$/);
  if (secMatch) {
    return Math.ceil(Number(secMatch[1]) * 1000);
  }
  return null;
}

function tryExtractGoogleErrorBody(message: string): ParsedGoogleErrorBody | null {
  const trimmed = message.trim();
  if (!trimmed) return null;

  const candidates: string[] = [];
  if (trimmed.startsWith('{')) {
    candidates.push(trimmed);
  } else {
    const startIdx = trimmed.indexOf('{');
    const endIdx = trimmed.lastIndexOf('}');
    if (startIdx !== -1 && endIdx > startIdx) {
      candidates.push(trimmed.slice(startIdx, endIdx + 1));
    }
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as { error?: ParsedGoogleErrorBody } & ParsedGoogleErrorBody;
      if (parsed && typeof parsed === 'object') {
        if (parsed.error && typeof parsed.error === 'object') {
          return parsed.error;
        }
        return parsed;
      }
    } catch {
      // Ignore non-JSON error messages
    }
  }
  return null;
}

function extractRetryDelayFromMessageText(text: string): number | null {
  const match = text.match(
    /(?:please\s+)?retry(?:\s+again)?\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec|secs|seconds?)\b/i
  );
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount < 0) return null;
  const unit = match[2].toLowerCase();
  if (unit.startsWith('ms') || unit.startsWith('millisecond')) {
    return Math.ceil(amount);
  }
  return Math.ceil(amount * 1000);
}

function extractHeadersRetryAfterMs(err: unknown, nowMs: number): number | null {
  if (!err || typeof err !== 'object') return null;
  const record = err as Record<string, unknown>;

  if (typeof record.retryAfterMs === 'number' && Number.isFinite(record.retryAfterMs) && record.retryAfterMs >= 0) {
    return Math.ceil(record.retryAfterMs);
  }

  const headerSources: unknown[] = [
    record.headers,
    (record.response as Record<string, unknown> | undefined)?.headers,
  ];

  for (const source of headerSources) {
    if (!source || typeof source !== 'object') continue;
    if (typeof (source as Headers).get === 'function') {
      const h = source as Headers;
      const msVal = parseRetryAfterMsHeaderValue(h.get('retry-after-ms'));
      if (msVal !== null) return msVal;
      const secVal = parseRetryAfterHeaderValue(h.get('retry-after'), nowMs);
      if (secVal !== null) return secVal;
    } else {
      const obj = source as Record<string, unknown>;
      for (const [key, val] of Object.entries(obj)) {
        if (typeof val !== 'string') continue;
        const lowerKey = key.toLowerCase();
        if (lowerKey === 'retry-after-ms') {
          const parsed = parseRetryAfterMsHeaderValue(val);
          if (parsed !== null) return parsed;
        }
        if (lowerKey === 'retry-after') {
          const parsed = parseRetryAfterHeaderValue(val, nowMs);
          if (parsed !== null) return parsed;
        }
      }
    }
  }

  return null;
}

function extractHttpStatus(err: unknown, parsedBody: ParsedGoogleErrorBody | null): number | null {
  if (err && typeof err === 'object') {
    const record = err as Record<string, unknown>;
    for (const candidate of [record.status, record.statusCode, record.code]) {
      if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 100 && candidate < 600) {
        return candidate;
      }
    }
  }
  if (parsedBody && typeof parsedBody.code === 'number' && parsedBody.code >= 100 && parsedBody.code < 600) {
    return parsedBody.code;
  }
  return null;
}

export function classifyGeminiError(
  err: unknown,
  options: {
    model: string;
    capturedRetryAfterMs?: number | null;
    nowMs?: number;
  }
): ClassifiedGeminiError {
  const nowMs = options.nowMs ?? Date.now();
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  const parsedBody = tryExtractGoogleErrorBody(rawMessage);
  const upstreamStatus = extractHttpStatus(err, parsedBody);
  const apiStatusText = (parsedBody?.status ?? '').toUpperCase();
  const innerMessage = parsedBody?.message ?? rawMessage;

  // Gather structured details (QuotaFailure, RetryInfo, ErrorInfo)
  const details = Array.isArray(parsedBody?.details) ? parsedBody.details : [];
  let retryDelayFromDetailsMs: number | null = null;
  const quotaSignals: string[] = [];
  let hasZeroQuotaValue = false;
  let errorInfoReason = '';

  for (const detail of details) {
    if (!detail || typeof detail !== 'object') continue;
    const detailType = String(detail['@type'] ?? '');

    if (detailType.includes('RetryInfo') || detail.retryDelay !== undefined) {
      const parsedDelay = parseGoogleDurationToMs(detail.retryDelay);
      if (parsedDelay !== null) {
        retryDelayFromDetailsMs = parsedDelay;
      }
    }

    if (detailType.includes('ErrorInfo') || typeof detail.reason === 'string') {
      if (typeof detail.reason === 'string') {
        errorInfoReason = `${errorInfoReason} ${detail.reason}`.trim();
        quotaSignals.push(detail.reason);
      }
      if (detail.metadata && typeof detail.metadata === 'object') {
        for (const [k, v] of Object.entries(detail.metadata)) {
          quotaSignals.push(`${k}:${String(v)}`);
        }
      }
    }

    if (Array.isArray(detail.violations)) {
      for (const violation of detail.violations) {
        if (!violation || typeof violation !== 'object') continue;
        if (violation.quotaMetric) quotaSignals.push(violation.quotaMetric);
        if (violation.quotaId) quotaSignals.push(violation.quotaId);
        if (violation.description) quotaSignals.push(violation.description);
        if (
          violation.quotaValue !== undefined &&
          String(violation.quotaValue).trim() === '0'
        ) {
          hasZeroQuotaValue = true;
        }
      }
    }
  }

  const retryAfterMs =
    options.capturedRetryAfterMs ??
    extractHeadersRetryAfterMs(err, nowMs) ??
    retryDelayFromDetailsMs ??
    extractRetryDelayFromMessageText(innerMessage);

  const retryAfterSeconds =
    retryAfterMs !== null && retryAfterMs > 0
      ? Math.max(1, Math.ceil(retryAfterMs / 1000))
      : null;

  const combinedLower = `${innerMessage} ${apiStatusText} ${errorInfoReason} ${quotaSignals.join(' ')}`.toLowerCase();

  // 1. Timeout / Abort
  if (
    err instanceof Error &&
    (err.name === 'TimeoutError' || err.name === 'AbortError' || combinedLower.includes('request timed out'))
  ) {
    return {
      kind: 'timeout',
      httpStatus: 504,
      code: 'REQUEST_TIMEOUT',
      userMessage:
        'The analysis request timed out while waiting for the Gemini API. Please try again in a moment.',
      retryable: false,
      retryAfterMs: null,
      retryAfterSeconds: null,
      upstreamStatus,
    };
  }

  // 2. API key invalid / permission denied
  if (
    upstreamStatus === 401 ||
    upstreamStatus === 403 ||
    apiStatusText === 'PERMISSION_DENIED' ||
    apiStatusText === 'UNAUTHENTICATED' ||
    combinedLower.includes('api_key_invalid') ||
    combinedLower.includes('api key not valid') ||
    combinedLower.includes('permission_denied')
  ) {
    return {
      kind: 'api_key_invalid',
      httpStatus: 403,
      code: 'API_KEY_INVALID',
      userMessage:
        'The configured Gemini API key was rejected. Verify GEMINI_API_KEY in your server environment.',
      retryable: false,
      retryAfterMs: null,
      retryAfterSeconds: null,
      upstreamStatus,
    };
  }

  // 3. Model not found
  if (
    upstreamStatus === 404 ||
    apiStatusText === 'NOT_FOUND' ||
    combinedLower.includes('not_found')
  ) {
    return {
      kind: 'model_not_found',
      httpStatus: 502,
      code: 'MODEL_NOT_FOUND',
      userMessage: `The Gemini model "${options.model}" was not found or is unsupported by the Gemini API. Verify GEMINI_MODEL configuration on the server.`,
      retryable: false,
      retryAfterMs: null,
      retryAfterSeconds: null,
      upstreamStatus,
    };
  }

  // 4. Temporary overload / transient 5xx
  const isOverload5xx =
    upstreamStatus === 503 ||
    upstreamStatus === 500 ||
    upstreamStatus === 502 ||
    upstreamStatus === 504 ||
    apiStatusText === 'UNAVAILABLE' ||
    apiStatusText === 'INTERNAL' ||
    combinedLower.includes('overloaded') ||
    combinedLower.includes('temporarily unavailable') ||
    combinedLower.includes('high demand') ||
    combinedLower.includes('service unavailable');

  // 5. Rate limit / Quota (HTTP 429 / RESOURCE_EXHAUSTED)
  const isRateOrQuota =
    upstreamStatus === 429 ||
    apiStatusText === 'RESOURCE_EXHAUSTED' ||
    combinedLower.includes('resource_exhausted') ||
    combinedLower.includes('quota') ||
    combinedLower.includes('rate limit') ||
    combinedLower.includes('rate_limit') ||
    combinedLower.includes('too many requests') ||
    /\b429\b/.test(combinedLower);

  if (isRateOrQuota) {
    const waitHint = retryAfterSeconds
      ? ` Please wait about ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} and try again.`
      : ' Please wait a moment and try again.';

    // 5a. Billing / zero-limit free-tier restriction (NON-retryable)
    const isBillingRestricted =
      hasZeroQuotaValue ||
      /limit\s*[:=]\s*0\b/.test(combinedLower) ||
      combinedLower.includes('billing_disabled') ||
      combinedLower.includes('billing account') ||
      combinedLower.includes('enable billing') ||
      combinedLower.includes('paid tier') ||
      combinedLower.includes('requires billing') ||
      (combinedLower.includes('free_tier') && combinedLower.includes('limit: 0'));

    if (isBillingRestricted) {
      return {
        kind: 'quota',
        quotaCategory: 'billing_restriction',
        httpStatus: 429,
        code: 'QUOTA_BILLING_RESTRICTED',
        userMessage:
          'Gemini API access for this model is restricted by your current Google API billing or quota tier. Check your Google API quota and billing settings, then try again.',
        retryable: false,
        retryAfterMs: null,
        retryAfterSeconds: null,
        upstreamStatus: upstreamStatus ?? 429,
      };
    }

    // 5b. Daily quota (RPD / TPD) exhaustion (NON-retryable)
    const isDailyQuota =
      combinedLower.includes('perday') ||
      combinedLower.includes('per_day') ||
      combinedLower.includes('per day') ||
      combinedLower.includes('requestsperday') ||
      combinedLower.includes('tokensperday') ||
      combinedLower.includes('daily limit') ||
      combinedLower.includes('daily quota') ||
      /\brpd\b/.test(combinedLower);

    if (isDailyQuota) {
      return {
        kind: 'quota',
        quotaCategory: 'rpd',
        httpStatus: 429,
        code: 'QUOTA_DAILY_EXHAUSTED',
        userMessage:
          'Your Gemini API daily quota (RPD) has been exhausted. Wait for the daily quota reset or check your Google API quota limits.',
        retryable: false,
        retryAfterMs,
        retryAfterSeconds,
        upstreamStatus: upstreamStatus ?? 429,
      };
    }

    // 5c. Tokens Per Minute (TPM) rate limit (RETRYABLE)
    const isTpm =
      combinedLower.includes('tokensperminute') ||
      combinedLower.includes('tokens_per_minute') ||
      combinedLower.includes('tokens per minute') ||
      combinedLower.includes('tokencountperminute') ||
      combinedLower.includes('inputtokencount') ||
      combinedLower.includes('outputtokencount') ||
      /\btpm\b/.test(combinedLower);

    if (isTpm) {
      return {
        kind: 'quota',
        quotaCategory: 'tpm',
        httpStatus: 429,
        code: 'RATE_LIMIT_TPM',
        userMessage: `Gemini API per-minute token limit (TPM) was reached.${waitHint} You can also try a shorter request or check your Google API quota.`,
        retryable: true,
        retryAfterMs,
        retryAfterSeconds,
        upstreamStatus: upstreamStatus ?? 429,
      };
    }

    // 5d. Requests Per Minute (RPM) rate limit (RETRYABLE)
    const isRpm =
      combinedLower.includes('requestsperminute') ||
      combinedLower.includes('requests_per_minute') ||
      combinedLower.includes('requests per minute') ||
      combinedLower.includes('perminute') ||
      combinedLower.includes('per_minute') ||
      combinedLower.includes('per minute') ||
      /\brpm\b/.test(combinedLower);

    if (isRpm) {
      return {
        kind: 'quota',
        quotaCategory: 'rpm',
        httpStatus: 429,
        code: 'RATE_LIMIT_RPM',
        userMessage: `Gemini API per-minute request limit (RPM) was reached.${waitHint} If this persists, check your Google API quota.`,
        retryable: true,
        retryAfterMs,
        retryAfterSeconds,
        upstreamStatus: upstreamStatus ?? 429,
      };
    }

    // 5e. Temporary 429 overload / transient throttle (RETRYABLE when explicit throttle/retry signal exists)
    const hasExplicitExhaustedQuotaText =
      combinedLower.includes('exceeded your current quota') ||
      combinedLower.includes('quota_exceeded') ||
      combinedLower.includes('quota exhausted') ||
      combinedLower.includes('insufficient quota') ||
      combinedLower.includes('check your plan and billing');

    const hasTransientThrottleSignal =
      isOverload5xx ||
      combinedLower.includes('rate_limit_exceeded') ||
      combinedLower.includes('rate limit') ||
      combinedLower.includes('too many requests') ||
      combinedLower.includes('try again later') ||
      combinedLower.includes('temporarily');

    if (hasExplicitExhaustedQuotaText && !hasTransientThrottleSignal) {
      return {
        kind: 'quota',
        quotaCategory: 'quota_exhausted',
        httpStatus: 429,
        code: 'QUOTA_EXHAUSTED',
        userMessage:
          'Your Gemini API quota has been exhausted. Wait until quota resets or check your Google API quota and billing limits.',
        retryable: false,
        retryAfterMs,
        retryAfterSeconds,
        upstreamStatus: upstreamStatus ?? 429,
      };
    }

    if (hasTransientThrottleSignal || retryAfterMs !== null) {
      return {
        kind: 'quota',
        quotaCategory: 'temporary_overload',
        httpStatus: 429,
        code: 'TEMPORARY_OVERLOAD',
        userMessage: `The Gemini API is temporarily rate-limiting requests.${waitHint} If this persists, check your Google API quota.`,
        retryable: true,
        retryAfterMs,
        retryAfterSeconds,
        upstreamStatus: upstreamStatus ?? 429,
      };
    }

    // Default for unspecified 429 / RESOURCE_EXHAUSTED: non-retryable quota exhaustion
    return {
      kind: 'quota',
      quotaCategory: 'quota_exhausted',
      httpStatus: 429,
      code: 'QUOTA_EXHAUSTED',
      userMessage:
        'Your Gemini API quota has been exhausted. Please wait before retrying or check your Google API quota.',
      retryable: false,
      retryAfterMs,
      retryAfterSeconds,
      upstreamStatus: upstreamStatus ?? 429,
    };
  }

  if (isOverload5xx) {
    return {
      kind: 'quota',
      quotaCategory: 'temporary_overload',
      httpStatus: 503,
      code: 'TEMPORARY_OVERLOAD',
      userMessage:
        'The Gemini API is temporarily overloaded or unavailable. Please wait a moment and try again.',
      retryable: true,
      retryAfterMs,
      retryAfterSeconds,
      upstreamStatus: upstreamStatus ?? 503,
    };
  }

  // 6. Network errors (RETRYABLE)
  if (
    combinedLower.includes('fetch failed') ||
    combinedLower.includes('enotfound') ||
    combinedLower.includes('econnrefused') ||
    combinedLower.includes('econnreset') ||
    combinedLower.includes('etimedout') ||
    combinedLower.includes('network')
  ) {
    return {
      kind: 'network',
      httpStatus: 503,
      code: 'NETWORK_ERROR',
      userMessage:
        'Unable to reach the Gemini API due to a network connectivity error. Please retry shortly.',
      retryable: true,
      retryAfterMs: null,
      retryAfterSeconds: null,
      upstreamStatus,
    };
  }

  return {
    kind: 'upstream',
    httpStatus: 502,
    code: 'UPSTREAM_GEMINI_ERROR',
    userMessage:
      'Unable to complete analysis with the Gemini API right now. Please try again in a moment.',
    retryable: false,
    retryAfterMs: null,
    retryAfterSeconds: null,
    upstreamStatus,
  };
}

/**
 * Computes bounded exponential backoff with jitter while respecting Retry-After when provided.
 * Returns null if waiting would exceed the allowed single-wait cap or remaining request deadline.
 */
export function computeRetryDelayMs(params: {
  retryNumber: number; // 1-indexed retry attempt (1, 2, ...)
  retryAfterMs: number | null;
  remainingBudgetMs: number;
  policy?: Partial<RetryPolicyConfig>;
  random?: () => number;
}): number | null {
  const policy: RetryPolicyConfig = { ...DEFAULT_RETRY_POLICY, ...params.policy };
  const rand = Math.min(1, Math.max(0, (params.random ?? Math.random)()));

  let delayMs: number;
  if (params.retryAfterMs !== null && params.retryAfterMs >= 0) {
    if (params.retryAfterMs > policy.maxRetryAfterWaitMs) {
      return null;
    }
    // Respect server Retry-After and add small positive jitter (0..250ms) to avoid synchronized bursts
    const jitterMs = Math.round(rand * 250);
    delayMs = Math.min(policy.maxRetryAfterWaitMs, params.retryAfterMs + jitterMs);
  } else {
    // Equal jitter: [0.5 * exp, 1.0 * exp] capped at maxDelayMs
    const expMs = Math.min(policy.maxDelayMs, policy.baseDelayMs * Math.pow(2, Math.max(0, params.retryNumber - 1)));
    delayMs = Math.round(expMs * (0.5 + 0.5 * rand));
  }

  if (params.remainingBudgetMs - delayMs < policy.minAttemptBufferMs) {
    return null;
  }

  return Math.max(0, delayMs);
}

export function buildAnalysisRequestKey(model: string, requestText: string): string {
  const normalized = requestText.trim().replace(/\s+/g, ' ');
  return crypto.createHash('sha256').update(`${model}\0${normalized}`).digest('hex');
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Prevents concurrent identical Gemini calls (in-flight coalescing) and avoids accidental
 * repeat calls for the exact same input within a short bounded TTL. Never caches errors.
 */
export class AnalysisRequestDeduplicator<T> {
  private readonly inFlight = new Map<string, Promise<T>>();
  private readonly cache = new Map<string, CacheEntry<T>>();
  private readonly maxCacheEntries: number;
  private readonly defaultTtlMs: number;

  constructor(options: { defaultTtlMs?: number; maxCacheEntries?: number } = {}) {
    this.defaultTtlMs = options.defaultTtlMs ?? 60_000;
    this.maxCacheEntries = options.maxCacheEntries ?? 50;
  }

  async run(
    key: string,
    executor: () => Promise<T>,
    options: { cacheTtlMs?: number; nowMs?: number } = {}
  ): Promise<T> {
    const ttlMs = options.cacheTtlMs ?? this.defaultTtlMs;
    const now = options.nowMs ?? Date.now();

    if (ttlMs > 0) {
      const cached = this.cache.get(key);
      if (cached && cached.expiresAt > now) {
        return structuredClone(cached.value);
      }
      if (cached) {
        this.cache.delete(key);
      }
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      const shared = await existing;
      return structuredClone(shared);
    }

    const promise = executor()
      .then((result) => {
        if (ttlMs > 0) {
          this.evictExpired(Date.now());
          if (this.cache.size >= this.maxCacheEntries) {
            const oldestKey = this.cache.keys().next().value;
            if (oldestKey !== undefined) {
              this.cache.delete(oldestKey);
            }
          }
          this.cache.set(key, {
            value: structuredClone(result),
            expiresAt: Date.now() + ttlMs,
          });
        }
        return result;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, promise);
    const result = await promise;
    return structuredClone(result);
  }

  clear(): void {
    this.inFlight.clear();
    this.cache.clear();
  }

  private evictExpired(now: number): void {
    for (const [k, entry] of this.cache.entries()) {
      if (entry.expiresAt <= now) {
        this.cache.delete(k);
      }
    }
  }
}
