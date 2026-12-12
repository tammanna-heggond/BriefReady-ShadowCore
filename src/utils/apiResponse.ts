import type {
  AnalysisResult,
  ClientQuestion,
  ConfirmedRequirement,
  ContradictionItem,
  DeliverableItem,
  DeliverableSource,
  EvidenceSpan,
  MissingDecision,
  PriorityLevel,
  ProjectBrief,
  RequirementSource,
  UnclearIssueType,
  UnclearRequirement,
  VerificationSummary,
} from '../types/brief';

export interface AnalyzeHttpResponseLike {
  ok: boolean;
  status: number;
  contentType?: string | null;
  redirected?: boolean;
  rawText: string;
}

export type ParseAnalyzeResult =
  | {
      ok: true;
      analysis: AnalysisResult;
    }
  | {
      ok: false;
      error: string;
    };

const VALID_ISSUE_TYPES = new Set<UnclearIssueType>([
  'vague',
  'ambiguous',
  'contradictory',
  'needs_clarification',
  'unsupported_assumption',
]);

const VALID_PRIORITIES = new Set<PriorityLevel>(['High', 'Medium', 'Low']);
const VALID_REQUIREMENT_SOURCES = new Set<RequirementSource>(['original_request', 'clarification']);
const VALID_DELIVERABLE_SOURCES = new Set<DeliverableSource>([
  'original_request',
  'clarification',
  'manual',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function normalizePriority(value: unknown): PriorityLevel | null {
  return isString(value) && VALID_PRIORITIES.has(value as PriorityLevel)
    ? (value as PriorityLevel)
    : null;
}

function normalizeIssueType(value: unknown): UnclearIssueType | null {
  return isString(value) && VALID_ISSUE_TYPES.has(value as UnclearIssueType)
    ? (value as UnclearIssueType)
    : null;
}

function parseEvidenceSpan(value: unknown): EvidenceSpan | undefined {
  if (!isRecord(value)) return undefined;
  if (
    isFiniteNonNegativeInt(value.start) &&
    isFiniteNonNegativeInt(value.end) &&
    value.end >= value.start
  ) {
    return { start: value.start, end: value.end };
  }
  return undefined;
}

function parseProjectBrief(value: unknown): ProjectBrief | null {
  if (!isRecord(value)) return null;

  const requiredStringFields = [
    'project_title',
    'project_summary',
    'target_audience',
    'platform_and_scope',
    'timeline_and_deadline',
    'budget',
    'content_and_assets',
    'responsibilities',
    'acceptance_criteria',
  ] as const;

  for (const field of requiredStringFields) {
    if (!isString(value[field])) {
      return null;
    }
  }

  if (!Array.isArray(value.confirmed_features) || !value.confirmed_features.every(isString)) {
    return null;
  }

  const brief: ProjectBrief = {
    project_title: value.project_title as string,
    project_summary: value.project_summary as string,
    target_audience: value.target_audience as string,
    platform_and_scope: value.platform_and_scope as string,
    confirmed_features: [...value.confirmed_features],
    timeline_and_deadline: value.timeline_and_deadline as string,
    budget: value.budget as string,
    content_and_assets: value.content_and_assets as string,
    responsibilities: value.responsibilities as string,
    acceptance_criteria: value.acceptance_criteria as string,
  };

  if (
    'project_objectives' in value &&
    Array.isArray(value.project_objectives) &&
    value.project_objectives.every(isString)
  ) {
    brief.project_objectives = [...value.project_objectives];
  }

  return brief;
}

function parseConfirmedRequirements(value: unknown): ConfirmedRequirement[] | null {
  if (!Array.isArray(value)) return null;
  const items: ConfirmedRequirement[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      !isString(entry.id) ||
      !isString(entry.category) ||
      !isString(entry.requirement) ||
      !isString(entry.evidence)
    ) {
      return null;
    }
    const item: ConfirmedRequirement = {
      id: entry.id,
      category: entry.category,
      requirement: entry.requirement,
      evidence: entry.evidence,
    };
    if (
      isString(entry.source) &&
      VALID_REQUIREMENT_SOURCES.has(entry.source as RequirementSource)
    ) {
      item.source = entry.source as RequirementSource;
    }
    if (isNonEmptyString(entry.source_question_id)) {
      item.source_question_id = entry.source_question_id;
    }
    if (typeof entry.evidence_verified === 'boolean') {
      item.evidence_verified = entry.evidence_verified;
    }
    const span = parseEvidenceSpan(entry.evidence_span);
    if (span) {
      item.evidence_span = span;
    }
    items.push(item);
  }
  return items;
}

function parseUnclearRequirements(value: unknown): UnclearRequirement[] | null {
  if (!Array.isArray(value)) return null;
  const items: UnclearRequirement[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const issueType = normalizeIssueType(entry.issue_type);
    if (
      !isString(entry.id) ||
      !isString(entry.term_or_phrase) ||
      !issueType ||
      !isString(entry.explanation) ||
      !isString(entry.evidence)
    ) {
      return null;
    }
    const item: UnclearRequirement = {
      id: entry.id,
      term_or_phrase: entry.term_or_phrase,
      issue_type: issueType,
      explanation: entry.explanation,
      evidence: entry.evidence,
    };
    if (isNonEmptyString(entry.clarification_needed)) {
      item.clarification_needed = entry.clarification_needed;
    }
    if (typeof entry.reclassified_from_confirmed === 'boolean') {
      item.reclassified_from_confirmed = entry.reclassified_from_confirmed;
    }
    items.push(item);
  }
  return items;
}

function parseContradictions(value: unknown): ContradictionItem[] | null {
  if (!Array.isArray(value)) return null;
  const items: ContradictionItem[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      !isString(entry.id) ||
      !isString(entry.description) ||
      !isString(entry.evidence_a) ||
      !isString(entry.evidence_b)
    ) {
      return null;
    }
    items.push({
      id: entry.id,
      description: entry.description,
      evidence_a: entry.evidence_a,
      evidence_b: entry.evidence_b,
    });
  }
  return items;
}

function parseMissingDecisions(value: unknown): MissingDecision[] | null {
  if (!Array.isArray(value)) return null;
  const items: MissingDecision[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const priority = normalizePriority(entry.priority);
    if (
      !isString(entry.id) ||
      !isString(entry.area) ||
      !isString(entry.description) ||
      !isString(entry.why_it_matters) ||
      !priority
    ) {
      return null;
    }
    items.push({
      id: entry.id,
      area: entry.area,
      description: entry.description,
      why_it_matters: entry.why_it_matters,
      priority,
    });
  }
  return items;
}

function parseDeliverables(value: unknown): DeliverableItem[] | null {
  if (!Array.isArray(value)) return null;
  const items: DeliverableItem[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      !isString(entry.id) ||
      !isString(entry.title) ||
      !isString(entry.evidence)
    ) {
      return null;
    }
    const item: DeliverableItem = {
      id: entry.id,
      title: entry.title,
      details: isString(entry.details) ? entry.details : '',
      evidence: entry.evidence,
      checked: typeof entry.checked === 'boolean' ? entry.checked : false,
    };
    if (
      isString(entry.source) &&
      VALID_DELIVERABLE_SOURCES.has(entry.source as DeliverableSource)
    ) {
      item.source = entry.source as DeliverableSource;
    }
    items.push(item);
  }
  return items;
}

function parseClientQuestions(value: unknown): ClientQuestion[] | null {
  if (!Array.isArray(value)) return null;
  const items: ClientQuestion[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const priority = normalizePriority(entry.priority);
    if (
      !isString(entry.id) ||
      !priority ||
      !isString(entry.category) ||
      !isString(entry.question)
    ) {
      return null;
    }
    items.push({
      id: entry.id,
      priority,
      category: entry.category,
      question: entry.question,
      reason: isString(entry.reason) ? entry.reason : '',
    });
  }
  return items;
}

function parseVerificationSummary(value: unknown): VerificationSummary | undefined {
  if (!isRecord(value)) return undefined;
  if (
    !isFiniteNonNegativeInt(value.verified_evidence_count) ||
    !isFiniteNonNegativeInt(value.reclassified_to_unclear_count) ||
    !isFiniteNonNegativeInt(value.unsupported_assumptions_caught) ||
    !isFiniteNonNegativeInt(value.ambiguous_terms_caught) ||
    !isFiniteNonNegativeInt(value.contradictions_detected) ||
    !isFiniteNonNegativeInt(value.brief_fields_enforced_tbc) ||
    !Array.isArray(value.notes) ||
    !value.notes.every(isString)
  ) {
    return undefined;
  }
  return {
    verified_evidence_count: value.verified_evidence_count,
    reclassified_to_unclear_count: value.reclassified_to_unclear_count,
    unsupported_assumptions_caught: value.unsupported_assumptions_caught,
    ambiguous_terms_caught: value.ambiguous_terms_caught,
    contradictions_detected: value.contradictions_detected,
    brief_fields_enforced_tbc: value.brief_fields_enforced_tbc,
    notes: [...value.notes],
  };
}

export function validateAnalysisResult(candidate: unknown): AnalysisResult | null {
  if (!isRecord(candidate)) return null;
  if (typeof candidate.sufficient_detail !== 'boolean') return null;
  if (!isString(candidate.sufficiency_note)) return null;

  const confirmed_requirements = parseConfirmedRequirements(candidate.confirmed_requirements);
  const unclear_requirements = parseUnclearRequirements(candidate.unclear_requirements);
  const contradictions = parseContradictions(candidate.contradictions);
  const missing_decisions = parseMissingDecisions(candidate.missing_decisions);
  const project_brief = parseProjectBrief(candidate.project_brief);
  const deliverables_checklist = parseDeliverables(candidate.deliverables_checklist);
  const client_questions = parseClientQuestions(candidate.client_questions);

  if (
    !confirmed_requirements ||
    !unclear_requirements ||
    !contradictions ||
    !missing_decisions ||
    !project_brief ||
    !deliverables_checklist ||
    !client_questions
  ) {
    return null;
  }

  const result: AnalysisResult = {
    sufficient_detail: candidate.sufficient_detail,
    sufficiency_note: candidate.sufficiency_note,
    confirmed_requirements,
    unclear_requirements,
    contradictions,
    missing_decisions,
    project_brief,
    deliverables_checklist,
    client_questions,
  };

  const verificationSummary = parseVerificationSummary(candidate.verification_summary);
  if (verificationSummary) {
    result.verification_summary = verificationSummary;
  }

  return result;
}

export function extractApiErrorMessage(payload: unknown): string | null {
  if (!isRecord(payload)) return null;

  if (isNonEmptyString(payload.error)) {
    return payload.error.trim();
  }

  if (isRecord(payload.error) && isNonEmptyString(payload.error.message)) {
    return payload.error.message.trim();
  }

  if (isNonEmptyString(payload.detail)) {
    return payload.detail.trim();
  }

  // FastAPI Pydantic v2 validation error format: { detail: [{ msg: "...", loc: [...] }] }
  if (Array.isArray(payload.detail)) {
    for (const entry of payload.detail) {
      if (isRecord(entry) && isNonEmptyString(entry.msg)) {
        return entry.msg.trim();
      }
      if (isNonEmptyString(entry)) {
        return entry.trim();
      }
    }
  }

  if (isNonEmptyString(payload.message)) {
    return payload.message.trim();
  }

  return null;
}

function looksLikeHtml(rawText: string, contentType?: string | null): boolean {
  if (contentType && contentType.toLowerCase().includes('text/html')) {
    return true;
  }
  const trimmed = rawText.trim().toLowerCase();
  return trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html');
}

function extractSafeHtmlTitle(rawText: string): string | null {
  const match = rawText.match(/<title[^>]*>([^<]{1,80})<\/title>/i);
  if (!match) return null;
  const cleaned = match[1].replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 60) : null;
}

function looksLikeBriefReadySpaShell(rawText: string): boolean {
  const lower = rawText.toLowerCase();
  return lower.includes('id="root"') || lower.includes('<title>briefready');
}

function extractAnalysisCandidate(payload: Record<string, unknown>): AnalysisResult | null {
  // 1. Canonical Express & FastAPI contract: { analysis: AnalysisResult, meta: ... }
  if ('analysis' in payload) {
    return validateAnalysisResult(payload.analysis);
  }

  // 2. Defensive support for gateway/wrapper shapes: { data: { analysis } } or { data: AnalysisResult }
  if (isRecord(payload.data)) {
    if ('analysis' in payload.data) {
      return validateAnalysisResult(payload.data.analysis);
    }
    const directData = validateAnalysisResult(payload.data);
    if (directData) return directData;
  }

  // 3. Bare AnalysisResult without outer wrapper
  return validateAnalysisResult(payload);
}

export function parseAnalyzeApiResponse(response: AnalyzeHttpResponseLike): ParseAnalyzeResult {
  let payload: unknown = null;
  let jsonParsed = false;

  if (response.rawText.trim().length > 0) {
    try {
      payload = JSON.parse(response.rawText);
      jsonParsed = true;
    } catch {
      payload = null;
      jsonParsed = false;
    }
  }

  // Non-2xx responses must NEVER be processed as successful analyses.
  if (!response.ok) {
    const extracted = jsonParsed ? extractApiErrorMessage(payload) : null;
    if (extracted) {
      return { ok: false, error: extracted };
    }
    if (looksLikeHtml(response.rawText, response.contentType)) {
      return {
        ok: false,
        error: `Analysis API returned HTTP ${response.status} (HTML instead of JSON). Ensure the BriefReady backend server is running.`,
      };
    }
    return {
      ok: false,
      error: `Server returned status ${response.status}. Please check backend configuration and try again.`,
    };
  }

  // 2xx response with non-JSON / HTML / empty body (e.g. SPA fallback, auth redirect, or proxy error page)
  if (!jsonParsed) {
    if (looksLikeHtml(response.rawText, response.contentType)) {
      if (response.redirected) {
        return {
          ok: false,
          error:
            'The /api/analyze request was redirected and returned HTML instead of JSON (likely a sign-in or expired preview session). Refresh the page and try again.',
        };
      }
      if (looksLikeBriefReadySpaShell(response.rawText)) {
        return {
          ok: false,
          error:
            "The analysis endpoint returned HTML instead of JSON (BriefReady's index.html). Requests to /api/analyze are hitting a static frontend server rather than the Express backend.",
        };
      }
      const htmlTitle = extractSafeHtmlTitle(response.rawText);
      return {
        ok: false,
        error: `The analysis endpoint returned HTML instead of JSON (HTTP ${response.status}${htmlTitle ? `: ${htmlTitle}` : ''}). Ensure the BriefReady backend server is running and serving /api/analyze.`,
      };
    }
    return {
      ok: false,
      error:
        'The analysis API returned an empty or non-JSON response. Please check that the backend server is running and try again.',
    };
  }

  if (!isRecord(payload)) {
    return {
      ok: false,
      error: 'Received an unexpected response format from the analysis API.',
    };
  }

  // Guard against error payloads mistakenly sent with HTTP 200
  if (payload.success === false) {
    const errMsg = extractApiErrorMessage(payload);
    return {
      ok: false,
      error: errMsg || 'Analysis failed on the backend server. Please try again.',
    };
  }

  const validatedAnalysis = extractAnalysisCandidate(payload);
  if (validatedAnalysis) {
    return {
      ok: true,
      analysis: validatedAnalysis,
    };
  }

  // If no valid analysis was present but an explicit error field was returned on HTTP 200, surface it safely.
  const embeddedError = extractApiErrorMessage(payload);
  if (embeddedError) {
    return {
      ok: false,
      error: embeddedError,
    };
  }

  return {
    ok: false,
    error: 'Received an unexpected response format from the analysis API.',
  };
}
