import { AsyncLocalStorage } from 'node:async_hooks';
import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';
import { z } from 'zod';
import type { AnalysisResult, ClarificationAnswer } from '../src/types/brief.ts';
import {
  AnalysisRequestDeduplicator,
  buildAnalysisRequestKey,
  classifyGeminiError,
  computeRetryDelayMs,
  DEFAULT_RETRY_POLICY,
  parseRetryAfterHeaderValue,
  parseRetryAfterMsHeaderValue,
  type GeminiQuotaCategory,
  type RetryPolicyConfig,
} from './quota.ts';
import {
  ensureUniqueIds,
  isVerbatimEvidence,
  normalizeWhitespace,
  VerificationFailureError,
  verifyAndSanitizeAnalysis,
} from './verification.ts';

export { ensureUniqueIds, isVerbatimEvidence, normalizeWhitespace };

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const FALLBACK_GEMINI_MODEL = 'gemini-4-hydrogen';

export const SUPPORTED_GEMINI_MODELS = new Set<string>([
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
]);

function getThinkingConfigForModel(model: string): { thinkingLevel: ThinkingLevel } | undefined {
  if (model.startsWith('gemini-4-')) {
    return { thinkingLevel: ThinkingLevel.LOW };
  }
  return undefined;
}

export interface ResolvedModelConfig {
  model: string;
  requestedEnvModel: string | null;
  warning: string | null;
}

export function resolveGeminiModel(): ResolvedModelConfig {
  const raw = process.env.GEMINI_MODEL?.trim() || '';
  if (!raw) {
    return { model: DEFAULT_GEMINI_MODEL, requestedEnvModel: null, warning: null };
  }
  if (SUPPORTED_GEMINI_MODELS.has(raw)) {
    return { model: raw, requestedEnvModel: raw, warning: null };
  }
  return {
    model: DEFAULT_GEMINI_MODEL,
    requestedEnvModel: raw,
    warning: `Configured GEMINI_MODEL "${raw}" is not in the verified supported model list; using "${DEFAULT_GEMINI_MODEL}".`,
  };
}

export const SYSTEM_INSTRUCTION = `You are BriefReady, a strict requirements analyst built for agencies, product teams, and engineers.
Your task is to analyze an unstructured client project request and output a structured, evidence-backed JSON analysis.

NON-NEGOTIABLE RULES:
1. NEVER invent, guess, assume, or extrapolate requirements, features, technologies, payment gateways, deadlines, budgets, target users, tech stacks, or responsibilities that are not explicitly stated in the client's request.
2. Preserve the client's exact meaning. Do not inflate vague goals or tentative wishes ("maybe", "ideally", "if possible", "not sure") into confirmed requirements.
3. Every item in "confirmed_requirements" MUST be an unambiguous, explicitly committed fact and MUST include an exact verbatim quote in "evidence" copied directly from the client request.
4. Separate UNCLEAR information from MISSING information:
   - "unclear_requirements": words, phrases, or statements that ARE present in the request but are vague, subjective, ambiguous, conflicting, tentative, or contain unsupported assumptions. Explicitly catch vague terms ("modern", "simple", "fast", "professional", "user-friendly", "ASAP", "clean", "nice", "soon", "reasonable", "intuitive", "scalable", "seamless", "etc.") and tentative phrasing ("maybe", "if possible", "ideally", "not sure"). Every item MUST quote the exact verbatim phrase from the request in "evidence", explain clearly why it needs clarification in "explanation", and state what concrete decision is needed in "clarification_needed".
   - "contradictions": direct conflicts between two different statements in the request (e.g., "no login needed" vs "subscribers log in to a personal dashboard", or "one-page site" vs "native iOS/Android apps"). Include both verbatim quotes ("evidence_a" and "evidence_b").
   - "missing_decisions": critical project details that are NOT mentioned at all in the request. Check systematically across: Target Audience, Pages / Screens, Core Features & Scope Boundaries, Content & Brand Assets, Timeline / Deadline, Budget, Roles & Responsibilities, Platform / Technical Constraints, and Acceptance Criteria.
5. "project_brief": Populate ONLY from explicitly confirmed facts. For EVERY single string field that is not explicitly confirmed in the client request, set its value to literally "To be confirmed". For "project_objectives" and "confirmed_features", include ONLY explicitly stated objectives/features; return an empty array [] if none are confirmed.
6. "deliverables_checklist": Generate items ONLY from explicitly confirmed requirements, citing the exact verbatim quote in "evidence". If the request has no concrete confirmed deliverables, return an empty array []. Set "checked" to false for all generated items.
7. "client_questions": Generate clear, direct, polite, actionable questions prioritized as "High", "Medium", or "Low" to resolve every unclear requirement, contradiction, and missing decision. Avoid generic filler questions; tie every question to an actual gap or ambiguity in the request.
8. If the request is almost empty or lacks enough concrete detail to form a project brief, set "sufficient_detail" to false, explain clearly in "sufficiency_note" what is missing, leave unconfirmed brief fields as "To be confirmed", and do NOT fabricate fictional details.
9. Keep responses concise, structured, and strictly compliant with the JSON schema.`;

export const REFINEMENT_SYSTEM_INSTRUCTION = `You are BriefReady, a strict requirements analyst refining an existing project brief after receiving client clarification answers.
You will be given:
1. The ORIGINAL CLIENT REQUEST (immutable source of truth).
2. The PREVIOUS ANALYSIS (prior confirmed, unclear, contradictory, and missing items).
3. CLIENT CLARIFICATION ANSWERS submitted by the user.

NON-NEGOTIABLE REFINEMENT RULES:
1. NEVER invent, guess, or assume any facts that are not explicitly stated in EITHER the Original Client Request OR the submitted Client Clarification Answers.
2. Every item in "confirmed_requirements" MUST include an exact verbatim quote in "evidence" copied directly from EITHER the Original Client Request OR one of the submitted Client Clarification Answers. Never paraphrase.
3. Update requirement statuses accurately:
   - If a clarification answer clearly resolves a previously unclear item, contradiction, or missing decision, promote the newly confirmed fact into "confirmed_requirements" (quoting the exact verbatim substring from the clarification answer in "evidence") and REMOVE the resolved item from "unclear_requirements", "contradictions", "missing_decisions", and "client_questions".
   - If a clarification answer itself is still vague or tentative (e.g. "maybe later", "TBD", "not sure"), classify it in "unclear_requirements" instead of confirming it.
   - Any previously unclear requirement, contradiction, missing decision, or client question that was NOT answered by the submitted clarifications MUST remain open.
4. Regenerate "project_brief" using ONLY confirmed facts from the original request and newly confirmed clarification answers. Keep EVERY still-unanswered brief field literally "To be confirmed".
5. Update "deliverables_checklist" strictly from the updated "confirmed_requirements", citing exact verbatim quotes from the original request or clarification answers. Set "checked" to false for newly generated items.
6. Keep responses concise, factual, and strictly compliant with the JSON schema.`;

const responseSchema: Schema = {
  type: Type.OBJECT,
  required: [
    'sufficient_detail',
    'sufficiency_note',
    'confirmed_requirements',
    'unclear_requirements',
    'contradictions',
    'missing_decisions',
    'project_brief',
    'deliverables_checklist',
    'client_questions',
  ],
  properties: {
    sufficient_detail: {
      type: Type.BOOLEAN,
      description: 'True if the request contains at least some concrete, actionable project requirements; false if nearly empty or too vague to scope.',
    },
    sufficiency_note: {
      type: Type.STRING,
      description: 'Concise factual summary of how well-defined the request is and what major gaps exist.',
    },
    confirmed_requirements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ['id', 'category', 'requirement', 'evidence'],
        properties: {
          id: { type: Type.STRING },
          category: { type: Type.STRING, description: 'e.g., Feature, Platform, Timeline, Budget, Audience, Responsibility, Deliverable, Objective, Acceptance Criteria' },
          requirement: { type: Type.STRING, description: 'Clear statement of the explicitly confirmed detail.' },
          evidence: { type: Type.STRING, description: 'Exact verbatim phrase copied from the original client request or submitted clarification answer.' },
        },
      },
    },
    unclear_requirements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ['id', 'term_or_phrase', 'issue_type', 'explanation', 'evidence'],
        properties: {
          id: { type: Type.STRING },
          term_or_phrase: { type: Type.STRING, description: 'The vague, ambiguous, tentative, or conflicting term/phrase.' },
          issue_type: {
            type: Type.STRING,
            enum: ['vague', 'ambiguous', 'contradictory', 'needs_clarification', 'unsupported_assumption'],
          },
          explanation: { type: Type.STRING, description: 'Why this statement cannot be treated as an actionable specification yet.' },
          evidence: { type: Type.STRING, description: 'Exact verbatim phrase from the source text.' },
          clarification_needed: { type: Type.STRING, description: 'Specific detail required from the client to resolve this item.' },
        },
      },
    },
    contradictions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ['id', 'description', 'evidence_a', 'evidence_b'],
        properties: {
          id: { type: Type.STRING },
          description: { type: Type.STRING, description: 'Clear explanation of how the two statements conflict.' },
          evidence_a: { type: Type.STRING, description: 'First verbatim quote from the request.' },
          evidence_b: { type: Type.STRING, description: 'Conflicting verbatim quote from the request.' },
        },
      },
    },
    missing_decisions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ['id', 'area', 'description', 'why_it_matters', 'priority'],
        properties: {
          id: { type: Type.STRING },
          area: { type: Type.STRING, description: 'e.g., Budget, Deadline, Target Audience, Pages & Scope, Content & Assets, Responsibilities, Platform, Acceptance Criteria' },
          description: { type: Type.STRING, description: 'Specific decision or detail missing from the request.' },
          why_it_matters: { type: Type.STRING, description: 'Concrete delivery or scope risk if left undecided.' },
          priority: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] },
        },
      },
    },
    project_brief: {
      type: Type.OBJECT,
      required: [
        'project_title',
        'project_summary',
        'project_objectives',
        'target_audience',
        'platform_and_scope',
        'confirmed_features',
        'timeline_and_deadline',
        'budget',
        'content_and_assets',
        'responsibilities',
        'acceptance_criteria',
      ],
      properties: {
        project_title: { type: Type.STRING, description: 'Factual title based only on stated info, or "To be confirmed" if unclear.' },
        project_summary: { type: Type.STRING, description: 'Concise factual summary using confirmed details only, or "To be confirmed".' },
        project_objectives: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'List of explicitly stated project goals/objectives only; empty array if none stated.',
        },
        target_audience: { type: Type.STRING, description: 'Confirmed audience or literally "To be confirmed".' },
        platform_and_scope: { type: Type.STRING, description: 'Confirmed platforms/pages/channels or literally "To be confirmed".' },
        confirmed_features: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'List of explicitly confirmed features only; empty array if none confirmed.',
        },
        timeline_and_deadline: { type: Type.STRING, description: 'Confirmed dates/milestones or literally "To be confirmed".' },
        budget: { type: Type.STRING, description: 'Confirmed budget amount/range or literally "To be confirmed".' },
        content_and_assets: { type: Type.STRING, description: 'Confirmed copy/media/brand asset details or literally "To be confirmed".' },
        responsibilities: { type: Type.STRING, description: 'Confirmed client vs team responsibilities or literally "To be confirmed".' },
        acceptance_criteria: { type: Type.STRING, description: 'Confirmed launch/quality criteria or literally "To be confirmed".' },
      },
    },
    deliverables_checklist: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ['id', 'title', 'details', 'evidence', 'checked'],
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING, description: 'Actionable deliverable grounded strictly in confirmed requirements.' },
          details: { type: Type.STRING, description: 'Confirmed scope detail for this deliverable.' },
          evidence: { type: Type.STRING, description: 'Exact verbatim quote from the request or clarification supporting this deliverable.' },
          checked: { type: Type.BOOLEAN },
        },
      },
    },
    client_questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ['id', 'priority', 'category', 'question', 'reason'],
        properties: {
          id: { type: Type.STRING },
          priority: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] },
          category: { type: Type.STRING },
          question: { type: Type.STRING, description: 'Direct, professional question ready to ask the client.' },
          reason: { type: Type.STRING, description: 'Brief note linking this question to the ambiguity, contradiction, or missing decision.' },
        },
      },
    },
  },
};

const EvidenceSpanSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
});

const ConfirmedRequirementSchema = z.object({
  id: z.string().optional().default(''),
  category: z.string().min(1),
  requirement: z.string().min(1),
  evidence: z.string().min(1),
  source: z.enum(['original_request', 'clarification']).optional(),
  source_question_id: z.string().optional(),
  evidence_verified: z.boolean().optional(),
  evidence_span: EvidenceSpanSchema.optional(),
});

const UnclearRequirementSchema = z.object({
  id: z.string().optional().default(''),
  term_or_phrase: z.string().min(1),
  issue_type: z.enum([
    'vague',
    'ambiguous',
    'contradictory',
    'needs_clarification',
    'unsupported_assumption',
  ]),
  explanation: z.string().min(1),
  evidence: z.string().min(1),
  clarification_needed: z.string().optional(),
  reclassified_from_confirmed: z.boolean().optional(),
});

const ContradictionItemSchema = z.object({
  id: z.string().optional().default(''),
  description: z.string().min(1),
  evidence_a: z.string().min(1),
  evidence_b: z.string().min(1),
});

const MissingDecisionSchema = z.object({
  id: z.string().optional().default(''),
  area: z.string().min(1),
  description: z.string().min(1),
  why_it_matters: z.string().min(1),
  priority: z.enum(['High', 'Medium', 'Low']),
});

const ProjectBriefSchema = z.object({
  project_title: z.string().min(1),
  project_summary: z.string().min(1),
  project_objectives: z.array(z.string()).optional(),
  target_audience: z.string().min(1),
  platform_and_scope: z.string().min(1),
  confirmed_features: z.array(z.string()),
  timeline_and_deadline: z.string().min(1),
  budget: z.string().min(1),
  content_and_assets: z.string().min(1),
  responsibilities: z.string().min(1),
  acceptance_criteria: z.string().min(1),
});

const DeliverableItemSchema = z.object({
  id: z.string().optional().default(''),
  title: z.string().min(1),
  details: z.string(),
  evidence: z.string().min(1),
  checked: z.boolean().default(false),
  source: z.enum(['original_request', 'clarification', 'manual']).optional(),
});

const ClientQuestionSchema = z.object({
  id: z.string().optional().default(''),
  priority: z.enum(['High', 'Medium', 'Low']),
  category: z.string().min(1),
  question: z.string().min(1),
  reason: z.string(),
});

const VerificationSummarySchema = z.object({
  verified_evidence_count: z.number().int().nonnegative(),
  reclassified_to_unclear_count: z.number().int().nonnegative(),
  unsupported_assumptions_caught: z.number().int().nonnegative(),
  ambiguous_terms_caught: z.number().int().nonnegative(),
  contradictions_detected: z.number().int().nonnegative(),
  brief_fields_enforced_tbc: z.number().int().nonnegative(),
  notes: z.array(z.string()),
});

export const AnalysisResultSchema = z.object({
  sufficient_detail: z.boolean(),
  sufficiency_note: z.string().min(1),
  confirmed_requirements: z.array(ConfirmedRequirementSchema),
  unclear_requirements: z.array(UnclearRequirementSchema),
  contradictions: z.array(ContradictionItemSchema),
  missing_decisions: z.array(MissingDecisionSchema),
  project_brief: ProjectBriefSchema,
  deliverables_checklist: z.array(DeliverableItemSchema),
  client_questions: z.array(ClientQuestionSchema),
  verification_summary: VerificationSummarySchema.optional(),
});

export class AnalyzerError extends Error {
  status: number;
  code: string;
  retryAfterSeconds?: number;
  quotaCategory?: GeminiQuotaCategory;

  constructor(
    message: string,
    status = 500,
    code = 'ANALYSIS_ERROR',
    meta?: { retryAfterSeconds?: number; quotaCategory?: GeminiQuotaCategory }
  ) {
    super(message);
    this.name = 'AnalyzerError';
    this.status = status;
    this.code = code;
    if (meta?.retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = meta.retryAfterSeconds;
    }
    if (meta?.quotaCategory !== undefined) {
      this.quotaCategory = meta.quotaCategory;
    }
  }
}

interface AttemptHeaderCapture {
  retryAfterMs: number | null;
}

const attemptHeaderStorage = new AsyncLocalStorage<AttemptHeaderCapture>();

let cachedClient: { apiKey: string; client: GoogleGenAI } | null = null;

function createHeaderCapturingFetch(): typeof fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    if (!response.ok) {
      const store = attemptHeaderStorage.getStore();
      if (store) {
        const msVal = parseRetryAfterMsHeaderValue(response.headers.get('retry-after-ms'));
        const secVal = parseRetryAfterHeaderValue(response.headers.get('retry-after'));
        if (msVal !== null) {
          store.retryAfterMs = msVal;
        } else if (secVal !== null) {
          store.retryAfterMs = secVal;
        }
      }
    }
    return response;
  };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AnalyzerError(
      'Gemini API key is not configured on the server. Set GEMINI_API_KEY in Settings > Secrets or your backend environment.',
      503,
      'API_KEY_MISSING'
    );
  }

  if (cachedClient && cachedClient.apiKey === apiKey) {
    return cachedClient.client;
  }

  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
      fetch: createHeaderCapturingFetch(),
    },
  });
  cachedClient = { apiKey, client };
  return client;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const defaultAnalysisDeduplicator = new AnalysisRequestDeduplicator<{
  analysis: AnalysisResult;
  model: string;
}>({
  defaultTtlMs: 60_000,
  maxCacheEntries: 50,
});

export function clearAnalysisDeduplicationCache(): void {
  defaultAnalysisDeduplicator.clear();
}

export interface AnalyzeClientOptions {
  generateFn?: (params: {
    model: string;
    prompt: string;
    signal: AbortSignal;
    timeoutMs: number;
  }) => Promise<string | undefined>;
  policy?: Partial<RetryPolicyConfig>;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  randomFn?: () => number;
  deduplicator?: AnalysisRequestDeduplicator<{ analysis: AnalysisResult; model: string }>;
  cacheTtlMs?: number;
}

export function validateAndSanitizeAnalysis(
  raw: AnalysisResult,
  requestText: string
): AnalysisResult {
  try {
    return verifyAndSanitizeAnalysis(raw, {
      originalRequest: requestText,
      runDeterministicScans: true,
    });
  } catch (err) {
    if (err instanceof VerificationFailureError) {
      throw new AnalyzerError(err.message, err.status, err.code);
    }
    throw err;
  }
}

export function validateAndSanitizeRefinement(
  raw: AnalysisResult,
  originalRequest: string,
  clarifications: ClarificationAnswer[]
): AnalysisResult {
  try {
    return verifyAndSanitizeAnalysis(raw, {
      originalRequest,
      clarifications,
      runDeterministicScans: true,
    });
  } catch (err) {
    if (err instanceof VerificationFailureError) {
      throw new AnalyzerError(err.message, err.status, err.code);
    }
    throw err;
  }
}

async function executeGeminiStructuredCall(params: {
  dedupKey: string;
  systemInstruction: string;
  baseUserPrompt: string;
  validateFn: (parsed: AnalysisResult) => AnalysisResult;
  correctionHint: string;
  options: AnalyzeClientOptions;
}): Promise<{ analysis: AnalysisResult; model: string }> {
  const { dedupKey, systemInstruction, baseUserPrompt, validateFn, correctionHint, options } = params;
  const { model, warning } = resolveGeminiModel();
  if (warning) {
    console.warn(`[BriefReady] ${warning}`);
  }

  const policy: RetryPolicyConfig = { ...DEFAULT_RETRY_POLICY, ...options.policy };
  const sleepFn = options.sleepFn ?? sleep;
  const nowFn = options.nowFn ?? Date.now;
  const randomFn = options.randomFn ?? Math.random;
  const deduplicator = options.deduplicator ?? defaultAnalysisDeduplicator;

  const ai = options.generateFn ? null : getGeminiClient();

  return deduplicator.run(
    dedupKey,
    async () => {
      const deadlineMs = nowFn() + policy.totalTimeoutMs;
      const maxTotalCalls = Math.max(1, policy.maxTransientRetries + 1);
      const maxValidationRetries = 1;

      let totalCalls = 0;
      let transientRetries = 0;
      let validationRetries = 0;
      let activePrompt = baseUserPrompt;
      let activeModel = model;

      while (totalCalls < maxTotalCalls) {
        const remainingBeforeCall = deadlineMs - nowFn();
        if (remainingBeforeCall <= 0) {
          throw new AnalyzerError(
            'The analysis request timed out while waiting for the Gemini API. Please try again in a moment.',
            504,
            'REQUEST_TIMEOUT'
          );
        }

        totalCalls += 1;
        const attemptTimeoutMs = Math.max(
          1,
          Math.min(policy.perAttemptTimeoutMs, remainingBeforeCall)
        );
        const controller = new AbortController();
        const timer = setTimeout(() => {
          controller.abort(new DOMException('Request timed out', 'TimeoutError'));
        }, attemptTimeoutMs);

        const headerCapture: AttemptHeaderCapture = { retryAfterMs: null };

        try {
          const rawResponseText = await attemptHeaderStorage.run(headerCapture, async () => {
            if (options.generateFn) {
              return options.generateFn({
                model: activeModel,
                prompt: activePrompt,
                signal: controller.signal,
                timeoutMs: attemptTimeoutMs,
              });
            }

            const thinkingConfig = getThinkingConfigForModel(activeModel);
            const response = await ai!.models.generateContent({
              model: activeModel,
              contents: activePrompt,
              config: {
                systemInstruction,
                responseMimeType: 'application/json',
                responseSchema,
                ...(thinkingConfig ? { thinkingConfig } : {}),
                abortSignal: controller.signal,
                httpOptions: {
                  timeout: attemptTimeoutMs,
                },
              },
            });
            return response.text;
          });

          clearTimeout(timer);

          const rawText = rawResponseText?.trim();
          if (!rawText) {
            throw new AnalyzerError(
              'Gemini returned an empty response. Please try analyzing the request again.',
              502,
              'EMPTY_MODEL_RESPONSE'
            );
          }

          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(rawText);
          } catch {
            throw new AnalyzerError(
              'Gemini returned malformed JSON that failed validation. Please try again.',
              502,
              'INVALID_MODEL_JSON'
            );
          }

          const validated = AnalysisResultSchema.safeParse(parsedJson);
          if (!validated.success) {
            throw new AnalyzerError(
              'Analysis output did not match the required brief schema. Please retry.',
              502,
              'SCHEMA_VALIDATION_FAILED'
            );
          }

          const sanitized = validateFn(validated.data);
          return { analysis: sanitized, model: activeModel };
        } catch (err) {
          clearTimeout(timer);

          if (err instanceof AnalyzerError) {
            const remainingForValidationRetry = deadlineMs - nowFn();
            const isRetryableValidation =
              (err.code === 'EVIDENCE_VALIDATION_FAILED' ||
                err.code === 'DELIVERABLE_TRACEABILITY_FAILED') &&
              validationRetries < maxValidationRetries &&
              totalCalls < maxTotalCalls &&
              remainingForValidationRetry >= policy.minAttemptBufferMs;

            if (isRetryableValidation) {
              validationRetries += 1;
              activePrompt = `${baseUserPrompt}\n\nCORRECTION REQUIRED: Your previous response failed strict validation (${err.message}). ${correctionHint}`;
              continue;
            }
            throw err;
          }

          const classified = classifyGeminiError(err, {
            model: activeModel,
            capturedRetryAfterMs: headerCapture.retryAfterMs,
            nowMs: nowFn(),
          });

          const canRetryTransient =
            classified.retryable &&
            transientRetries < policy.maxTransientRetries &&
            totalCalls < maxTotalCalls;

          if (canRetryTransient) {
            const remainingBudgetMs = deadlineMs - nowFn();
            const delayMs = computeRetryDelayMs({
              retryNumber: transientRetries + 1,
              retryAfterMs: classified.retryAfterMs,
              remainingBudgetMs,
              policy,
              random: randomFn,
            });

            if (delayMs !== null) {
              const previousModel = activeModel;
              if (
                classified.quotaCategory === 'temporary_overload' &&
                classified.httpStatus === 503 &&
                model !== FALLBACK_GEMINI_MODEL
              ) {
                activeModel =
                  activeModel === FALLBACK_GEMINI_MODEL ? model : FALLBACK_GEMINI_MODEL;
              }
              console.info(
                `[BriefReady] Retrying Gemini request after transient status=${classified.upstreamStatus ?? 'unknown'} (attempt ${totalCalls}/${maxTotalCalls}, category=${classified.quotaCategory ?? 'none'}, model=${previousModel}${activeModel !== previousModel ? `->${activeModel}` : ''}, delayMs=${delayMs})`
              );
              transientRetries += 1;
              if (delayMs > 0) {
                await sleepFn(delayMs);
              }
              continue;
            }
          }

          const logFn = classified.kind === 'quota' ? console.info : console.warn;
          logFn(
            `[BriefReady] Gemini upstream ${classified.kind === 'quota' ? 'capacity limit' : 'failure'} (attempt ${totalCalls}/${maxTotalCalls}, model=${activeModel}, kind=${classified.kind}, category=${classified.quotaCategory ?? 'none'}, status=${classified.upstreamStatus ?? 'unknown'}, retryable=${classified.retryable}, retryAfterSec=${classified.retryAfterSeconds ?? 'none'})`
          );

          throw new AnalyzerError(classified.userMessage, classified.httpStatus, classified.code, {
            retryAfterSeconds: classified.retryAfterSeconds ?? undefined,
            quotaCategory: classified.quotaCategory,
          });
        }
      }

      throw new AnalyzerError(
        'Unable to complete analysis with the Gemini API right now. Please try again in a moment.',
        502,
        'UPSTREAM_GEMINI_ERROR'
      );
    },
    { cacheTtlMs: options.cacheTtlMs, nowMs: nowFn() }
  );
}

export async function analyzeClientRequest(
  requestText: string,
  options: AnalyzeClientOptions = {}
): Promise<{
  analysis: AnalysisResult;
  model: string;
}> {
  const { model } = resolveGeminiModel();
  const dedupKey = buildAnalysisRequestKey(model, requestText);
  const baseUserPrompt = `Analyze the following client project request strictly according to your rules.
Do not invent any requirements or assumptions. Copy exact verbatim substrings from the text below for every evidence field (do not paraphrase or alter wording).

--- CLIENT REQUEST START ---
${requestText}
--- CLIENT REQUEST END ---`;

  return executeGeminiStructuredCall({
    dedupKey,
    systemInstruction: SYSTEM_INSTRUCTION,
    baseUserPrompt,
    validateFn: (parsed) => validateAndSanitizeAnalysis(parsed, requestText),
    correctionHint:
      'Copy exact verbatim substrings from the client request for every evidence field (no paraphrasing), and only include deliverables when confirmed requirements exist and each deliverable quotes verbatim confirmed evidence.',
    options,
  });
}

export interface RefineProjectBriefInput {
  originalRequest: string;
  previousAnalysis: AnalysisResult;
  clarifications: ClarificationAnswer[];
}

export async function refineProjectBrief(
  input: RefineProjectBriefInput,
  options: AnalyzeClientOptions = {}
): Promise<{
  analysis: AnalysisResult;
  model: string;
}> {
  const { originalRequest, previousAnalysis, clarifications } = input;
  const { model } = resolveGeminiModel();

  const clarificationLines = clarifications
    .map(
      (c, idx) =>
        `${idx + 1}. [${c.question_id}${c.category ? ` · ${c.category}` : ''}] Question: ${c.question}\n   Client Answer: ${c.answer}`
    )
    .join('\n\n');

  const compactPreviousState = JSON.stringify({
    confirmed_requirements: previousAnalysis.confirmed_requirements.map((r) => ({
      id: r.id,
      category: r.category,
      requirement: r.requirement,
      evidence: r.evidence,
    })),
    unclear_requirements: previousAnalysis.unclear_requirements.map((u) => ({
      id: u.id,
      term_or_phrase: u.term_or_phrase,
      issue_type: u.issue_type,
      evidence: u.evidence,
    })),
    contradictions: previousAnalysis.contradictions,
    missing_decisions: previousAnalysis.missing_decisions,
    project_brief: previousAnalysis.project_brief,
    deliverables_checklist: previousAnalysis.deliverables_checklist.map((d) => ({
      id: d.id,
      title: d.title,
      details: d.details,
      evidence: d.evidence,
    })),
    client_questions: previousAnalysis.client_questions,
  });

  const dedupKey = buildAnalysisRequestKey(
    `${model}:refine`,
    `${originalRequest}\0${clarificationLines}`
  );

  const baseUserPrompt = `Refine the project analysis and brief using the ORIGINAL CLIENT REQUEST and the CLIENT CLARIFICATION ANSWERS below.
Rules reminder:
- Every "evidence" quote MUST be an exact verbatim substring of either the Original Client Request or one of the Client Clarification Answers.
- Update requirement statuses for answered questions, regenerate project_brief and deliverables_checklist strictly from confirmed facts, and leave every unanswered field literally "To be confirmed".
- Keep any unanswered unclear requirements, contradictions, missing decisions, and client questions open.

--- ORIGINAL CLIENT REQUEST START ---
${originalRequest}
--- ORIGINAL CLIENT REQUEST END ---

--- PREVIOUS ANALYSIS JSON ---
${compactPreviousState}
--- END PREVIOUS ANALYSIS ---

--- CLIENT CLARIFICATION ANSWERS START ---
${clarificationLines}
--- CLIENT CLARIFICATION ANSWERS END ---`;

  return executeGeminiStructuredCall({
    dedupKey,
    systemInstruction: REFINEMENT_SYSTEM_INSTRUCTION,
    baseUserPrompt,
    validateFn: (parsed) =>
      validateAndSanitizeRefinement(parsed, originalRequest, clarifications),
    correctionHint:
      'Copy exact verbatim substrings from either the Original Client Request or the Client Clarification Answers for every evidence field (no paraphrasing), and ensure every deliverable traces to a confirmed requirement.',
    options,
  });
}
