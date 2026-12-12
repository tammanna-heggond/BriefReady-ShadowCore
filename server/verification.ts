import type {
  AnalysisResult,
  ClarificationAnswer,
  ConfirmedRequirement,
  ContradictionItem,
  DeliverableItem,
  EvidenceSpan,
  ProjectBrief,
  RequirementSource,
  UnclearRequirement,
  VerificationSummary,
} from '../src/types/brief.ts';

export class VerificationFailureError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 502, code = 'EVIDENCE_VALIDATION_FAILED') {
    super(message);
    this.name = 'VerificationFailureError';
    this.status = status;
    this.code = code;
  }
}

const TRACE_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'our',
  'will', 'must', 'need', 'needs', 'should', 'have', 'page', 'pages', 'site',
  'app', 'web', 'user', 'users', 'build', 'create', 'make', 'include', 'allow',
  'able', 'support', 'feature', 'deliverable', 'client', 'project', 'system',
]);

const HEDGING_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /\bmaybe\b/i, label: 'maybe' },
  { regex: /\bmight\b/i, label: 'might' },
  { regex: /\bpossibly\b/i, label: 'possibly' },
  { regex: /\bprobably\b/i, label: 'probably' },
  { regex: /\bperhaps\b/i, label: 'perhaps' },
  { regex: /\bnot\s+sure\b/i, label: 'not sure' },
  { regex: /\bif\s+possible\b/i, label: 'if possible' },
  { regex: /\bideally\b/i, label: 'ideally' },
  { regex: /\bhoping\s+to\b/i, label: 'hoping to' },
  { regex: /\bsomething\s+like\b/i, label: 'something like' },
  { regex: /\bto\s+be\s+decided\b/i, label: 'to be decided' },
  { regex: /\btbd\b/i, label: 'TBD' },
  { regex: /\blet'?s\s+(?:discuss|see)\b/i, label: 'open for discussion' },
  { regex: /\bopen\s+to\b/i, label: 'open to' },
  { regex: /\bcould\s+potentially\b/i, label: 'could potentially' },
  { regex: /\bwe\s+think\b/i, label: 'we think' },
  { regex: /\bassuming\b/i, label: 'assuming' },
];

// Specific technical vendors, frameworks, platforms, or standards that must NEVER be assumed unless explicitly stated
const SPECIFIC_ASSUMPTION_TOKENS: Array<{ label: string; regex: RegExp }> = [
  { label: 'Stripe', regex: /\bstripe\b/i },
  { label: 'PayPal', regex: /\bpaypal\b/i },
  { label: 'Shopify', regex: /\bshopify\b/i },
  { label: 'WordPress', regex: /\bwordpress\b/i },
  { label: 'Webflow', regex: /\bwebflow\b/i },
  { label: 'React', regex: /\breact(?:\.js|js)?\b/i },
  { label: 'Next.js', regex: /\bnext\.?js\b/i },
  { label: 'Angular', regex: /\bangular\b/i },
  { label: 'Vue', regex: /\bvue(?:\.js|js)?\b/i },
  { label: 'AWS', regex: /\baws\b|\bamazon web services\b/i },
  { label: 'Azure', regex: /\bazure\b/i },
  { label: 'Google Cloud', regex: /\bgcp\b|\bgoogle cloud\b/i },
  { label: 'Firebase', regex: /\bfirebase\b/i },
  { label: 'Supabase', regex: /\bsupabase\b/i },
  { label: 'PostgreSQL', regex: /\bpostgres(?:ql)?\b/i },
  { label: 'MongoDB', regex: /\bmongodb\b/i },
  { label: 'GraphQL', regex: /\bgraphql\b/i },
  { label: 'OAuth', regex: /\boauth\b/i },
  { label: 'SSO/SAML', regex: /\bsso\b|\bsaml\b/i },
  { label: 'iOS', regex: /\bios\b/i },
  { label: 'Android', regex: /\bandroid\b/i },
  { label: 'GDPR', regex: /\bgdpr\b/i },
  { label: 'HIPAA', regex: /\bhipaa\b/i },
  { label: 'SOC 2', regex: /\bsoc\s*2\b/i },
  { label: 'WCAG', regex: /\bwcag\b/i },
];

const PURELY_VAGUE_MODIFIERS = new Set([
  'modern',
  'simple',
  'fast',
  'clean',
  'nice',
  'professional',
  'user-friendly',
  'friendly',
  'intuitive',
  'scalable',
  'seamless',
  'asap',
  'soon',
  'reasonable',
  'affordable',
  'flexible',
  'sleek',
  'minimalist',
  'lightweight',
  'polished',
  'high-quality',
  'quality',
  'world-class',
  'cutting-edge',
  'best',
  'good',
  'great',
  'quick',
  'easy',
  'smooth',
]);

const GENERIC_WRAPPER_WORDS = new Set([
  'a', 'an', 'the', 'very', 'super', 'really', 'really', 'and', 'or', 'be', 'is', 'to',
  'website', 'site', 'app', 'application', 'design', 'ui', 'ux', 'look', 'feel', 'launch',
  'delivery', 'timeline', 'budget', 'experience', 'performance', 'solution', 'interface',
  'layout', 'product', 'platform', 'something', 'things', 'it', 'that', 'this', 'with',
  'should', 'must', 'need', 'needs', 'want', 'make', 'feel', 'like', 'practices', 'high',
]);

const AMBIGUOUS_TERM_RULES: Array<{
  term: string;
  regex: RegExp;
  issueType: 'vague' | 'ambiguous';
  explanation: string;
  clarificationNeeded: string;
}> = [
  {
    term: 'ASAP',
    regex: /\basap\b/i,
    issueType: 'vague',
    explanation: '"ASAP" does not define a concrete target date, milestone, or launch window.',
    clarificationNeeded: 'Provide an exact target launch date or acceptable week/month window.',
  },
  {
    term: 'soon',
    regex: /\b(?:as\s+soon\s+as\s+possible|soon)\b/i,
    issueType: 'vague',
    explanation: 'Urgency wording ("soon") cannot be scheduled without a specific target date.',
    clarificationNeeded: 'Confirm the exact target delivery date and any hard external deadlines.',
  },
  {
    term: 'modern',
    regex: /\bmodern\b/i,
    issueType: 'vague',
    explanation: '"Modern" is subjective and can mean very different visual styles to different stakeholders.',
    clarificationNeeded: 'Share 2–3 reference websites/apps or brand guidelines illustrating the desired look.',
  },
  {
    term: 'user-friendly',
    regex: /\buser[- ]friendly\b/i,
    issueType: 'vague',
    explanation: '"User-friendly" is a broad usability goal rather than a testable acceptance requirement.',
    clarificationNeeded: 'Specify key user journeys, accessibility targets, or usability benchmarks.',
  },
  {
    term: 'intuitive',
    regex: /\bintuitive\b/i,
    issueType: 'vague',
    explanation: '"Intuitive" is subjective and depends on the target audience and workflow complexity.',
    clarificationNeeded: 'Define the primary user personas and core tasks that must be completed effortlessly.',
  },
  {
    term: 'fast',
    regex: /\b(?:super\s+fast|blazing\s+fast|really\s+fast|fast)\b/i,
    issueType: 'vague',
    explanation: '"Fast" lacks measurable performance criteria (such as page load time or API latency).',
    clarificationNeeded: 'Confirm target load times, Core Web Vitals, or expected concurrency levels.',
  },
  {
    term: 'scalable',
    regex: /\bscalable\b/i,
    issueType: 'ambiguous',
    explanation: '"Scalable" is ambiguous without expected user volume, data growth, or traffic peaks.',
    clarificationNeeded: 'Specify expected monthly/concurrent users and 12-month growth projections.',
  },
  {
    term: 'seamless',
    regex: /\bseamless\b/i,
    issueType: 'vague',
    explanation: '"Seamless" does not specify which systems integrate or how data flows between them.',
    clarificationNeeded: 'List the exact third-party tools, APIs, or handoffs that must connect.',
  },
  {
    term: 'reasonable',
    regex: /\breasonable\b/i,
    issueType: 'ambiguous',
    explanation: '"Reasonable" does not establish an actual budget range or timeline constraint.',
    clarificationNeeded: 'State a concrete numeric budget range or acceptable timeframe.',
  },
  {
    term: 'etc.',
    regex: /\b(?:etc\.?|and\s+more|and\s+so\s+on)\b/i,
    issueType: 'ambiguous',
    explanation: 'Open-ended phrasing leaves scope boundaries undefined and creates scope-creep risk.',
    clarificationNeeded: 'Provide the exhaustive list of features or items included in Phase 1.',
  },
];

interface ContradictionRule {
  idHint: string;
  description: string;
  sideA: RegExp;
  sideB: RegExp;
}

const CONTRADICTION_RULES: ContradictionRule[] = [
  {
    idHint: 'auth-conflict',
    description:
      'Conflicting authentication requirements: the request states no login or user accounts are needed while also requesting authenticated account or dashboard functionality.',
    sideA: /\b(?:no\s+login|without\s+(?:a\s+)?login|no\s+authentication|no\s+user\s+accounts?|no\s+sign[- ]?in|public\s+only)\b/i,
    sideB: /\b(?:(?:users?|members?|subscribers?|customers?|patients?|clients?)\s+(?:can\s+|should\s+|must\s+)?(?:log\s*in|sign\s*in)|personal\s+dashboard|member\s+portal|account\s+dashboard|role[- ]based\s+access|user\s+profiles?)\b/i,
  },
  {
    idHint: 'static-dynamic-conflict',
    description:
      'Conflicting architecture scope: the request specifies a static / no-backend site while also requiring dynamic server-side capabilities.',
    sideA: /\b(?:static\s+(?:web)?site|no\s+backend|no\s+database|purely\s+static|html\s+only)\b/i,
    sideB: /\b(?:payment\s+processing|online\s+checkout|admin\s+(?:panel|dashboard)|inventory\s+management|real[- ]time\s+chat|user\s+database|database\s+storage)\b/i,
  },
  {
    idHint: 'single-page-vs-multiplatform',
    description:
      'Conflicting platform/page scope: the request calls for a single-page site while also asking for multi-page architecture or native mobile applications.',
    sideA: /\b(?:one[- ]page\s+(?:web)?site|single[- ]page\s+(?:web)?site|just\s+one\s+page)\b/i,
    sideB: /\b(?:native\s+(?:ios|android)|ios\s+and\s+android\s+apps?|mobile\s+apps?\s+for\s+ios|multi[- ]page\s+(?:web)?site)\b/i,
  },
  {
    idHint: 'budget-conflict',
    description:
      'Conflicting budget statements: the request specifies no budget / free work alongside an explicit paid budget figure.',
    sideA: /\b(?:no\s+budget|zero\s+budget|\$0\s+budget|completely\s+free)\b/i,
    sideB: /(?:\$\s?\d[\d,]*(?:\s?[kKmM])?|\b\d[\d,]*\s*(?:usd|eur|gbp|dollars?)\b)/i,
  },
];

const UNCONFIRMED_FIELD_PATTERN =
  /^(to be confirmed|tbc|tbd|to be determined|not specified|not stated|not provided|unspecified|unknown|n\/a|none)[\s.!?]*$/i;

export function normalizeWhitespace(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

export function isUnconfirmedPlaceholder(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (UNCONFIRMED_FIELD_PATTERN.test(trimmed)) return true;
  if (/\bto be confirmed\b/i.test(trimmed) || /\bnot confirmed\b/i.test(trimmed)) return true;
  return false;
}

/**
 * Finds the exact start/end character offsets in `sourceText` corresponding to a
 * case-insensitive, whitespace-normalized verbatim match of `evidence`.
 */
export function locateVerbatimSpan(evidence: string, sourceText: string): EvidenceSpan | null {
  const normalizedEvidence = normalizeWhitespace(evidence).toLowerCase();
  if (normalizedEvidence.length < 2 || !sourceText) {
    return null;
  }

  // Build normalized string alongside an index map back to original character positions.
  const normChars: string[] = [];
  const origIndices: number[] = [];
  let inWhitespace = false;

  for (let i = 0; i < sourceText.length; i += 1) {
    const ch = sourceText[i];
    if (/\s/.test(ch)) {
      if (normChars.length > 0 && !inWhitespace) {
        normChars.push(' ');
        origIndices.push(i);
        inWhitespace = true;
      }
    } else {
      normChars.push(ch.toLowerCase());
      origIndices.push(i);
      inWhitespace = false;
    }
  }

  // Trim trailing space if present
  if (normChars.length > 0 && normChars[normChars.length - 1] === ' ') {
    normChars.pop();
    origIndices.pop();
  }

  const normalizedSource = normChars.join('');
  const matchIdx = normalizedSource.indexOf(normalizedEvidence);
  if (matchIdx === -1) {
    return null;
  }

  const start = origIndices[matchIdx];
  const lastNormIdx = matchIdx + normalizedEvidence.length - 1;
  const end = origIndices[lastNormIdx] + 1;
  return { start, end };
}

export function isVerbatimEvidence(evidence: string, requestText: string): boolean {
  return locateVerbatimSpan(evidence, requestText) !== null;
}

export interface EvidenceMatchResult {
  matched: boolean;
  source?: RequirementSource;
  sourceQuestionId?: string;
  span?: EvidenceSpan;
}

export function matchEvidenceAgainstSources(
  evidence: string,
  originalRequest: string,
  clarifications: ClarificationAnswer[] = []
): EvidenceMatchResult {
  const originalSpan = locateVerbatimSpan(evidence, originalRequest);
  if (originalSpan) {
    return {
      matched: true,
      source: 'original_request',
      span: originalSpan,
    };
  }

  for (const clarification of clarifications) {
    const answerText = clarification.answer?.trim() ?? '';
    if (!answerText) continue;
    const answerSpan = locateVerbatimSpan(evidence, answerText);
    if (answerSpan) {
      return {
        matched: true,
        source: 'clarification',
        sourceQuestionId: clarification.question_id,
        span: answerSpan,
      };
    }
  }

  return { matched: false };
}

export function ensureUniqueIds<T extends { id?: string }>(items: T[], prefix: string): T[] {
  const seen = new Set<string>();
  let counter = 1;

  return items.map((item) => {
    const rawId = typeof item.id === 'string' ? item.id.trim() : '';
    let finalId = rawId;

    if (!finalId || seen.has(finalId)) {
      while (seen.has(`${prefix}-${counter}`)) {
        counter += 1;
      }
      finalId = `${prefix}-${counter}`;
      counter += 1;
    }

    seen.add(finalId);
    return { ...item, id: finalId };
  });
}

function extractMeaningfulTokens(text: string): Set<string> {
  const matches = normalizeWhitespace(text).toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  return new Set(matches.filter((token) => !TRACE_STOPWORDS.has(token)));
}

function deliverableTracesToConfirmed(
  deliverable: DeliverableItem,
  confirmedList: ConfirmedRequirement[]
): boolean {
  const delEv = normalizeWhitespace(deliverable.evidence).toLowerCase();
  const delTokens = extractMeaningfulTokens(
    `${deliverable.title} ${deliverable.details} ${deliverable.evidence}`
  );

  for (const conf of confirmedList) {
    const confEv = normalizeWhitespace(conf.evidence).toLowerCase();
    if (confEv.includes(delEv) || delEv.includes(confEv)) {
      return true;
    }

    const confTokens = extractMeaningfulTokens(`${conf.requirement} ${conf.evidence}`);
    for (const token of delTokens) {
      if (confTokens.has(token)) {
        return true;
      }
    }
  }

  return false;
}

export interface ReclassificationDecision {
  shouldReclassify: boolean;
  issueType?: UnclearRequirement['issue_type'];
  termOrPhrase?: string;
  explanation?: string;
  clarificationNeeded?: string;
  isUnsupportedAssumption?: boolean;
}

/**
 * Deterministically evaluates whether a supposedly "confirmed" requirement actually
 * contains tentative/speculative wording, unsupported technical/budget assumptions not
 * found in the source text, or purely subjective vague wording.
 */
export function evaluateConfirmedRequirementForReclassification(
  item: ConfirmedRequirement,
  sourceCorpusText: string
): ReclassificationDecision {
  const normalizedEvidence = normalizeWhitespace(item.evidence);
  const normalizedReq = normalizeWhitespace(item.requirement);

  // 1. Check for speculative/hedged wording in the quoted evidence
  for (const hedge of HEDGING_PATTERNS) {
    if (hedge.regex.test(normalizedEvidence)) {
      return {
        shouldReclassify: true,
        issueType: 'unsupported_assumption',
        termOrPhrase: normalizedEvidence,
        explanation: `Quoted evidence uses tentative phrasing ("${hedge.label}"), so this cannot be treated as a confirmed commitment.`,
        clarificationNeeded:
          'Confirm whether this item is definitely in scope for Phase 1 or deferred for later.',
        isUnsupportedAssumption: true,
      };
    }
  }

  // 2. Check if the requirement introduces specific technologies/vendors/standards absent from source text
  for (const token of SPECIFIC_ASSUMPTION_TOKENS) {
    if (token.regex.test(normalizedReq) && !token.regex.test(sourceCorpusText)) {
      return {
        shouldReclassify: true,
        issueType: 'unsupported_assumption',
        termOrPhrase: token.label,
        explanation: `Requirement assumes "${token.label}", which is not stated anywhere in the client's input.`,
        clarificationNeeded: `Confirm whether ${token.label} is required or if another platform/provider should be used.`,
        isUnsupportedAssumption: true,
      };
    }
  }

  // 3. Check if requirement introduces a concrete currency amount not present in source text
  const currencyInReq = normalizedReq.match(/(?:\$|€|£)\s?\d[\d,]*(?:\.\d+)?(?:\s?[kKmM])?/g);
  if (currencyInReq) {
    const corpusNormalized = normalizeWhitespace(sourceCorpusText).toLowerCase();
    for (const amount of currencyInReq) {
      const compactAmount = amount.replace(/\s+/g, '').toLowerCase();
      const digitsOnly = amount.replace(/[^0-9]/g, '');
      if (
        !corpusNormalized.replace(/\s+/g, '').includes(compactAmount) &&
        !(digitsOnly.length >= 2 && corpusNormalized.includes(digitsOnly))
      ) {
        return {
          shouldReclassify: true,
          issueType: 'unsupported_assumption',
          termOrPhrase: amount,
          explanation: `Requirement cites a specific monetary figure (${amount}) that does not appear in the client's input.`,
          clarificationNeeded: 'Confirm the approved budget figure or range directly with the client.',
          isUnsupportedAssumption: true,
        };
      }
    }
  }

  // 4. Check if evidence consists purely of subjective/vague modifiers (+ generic wrapper nouns)
  const evidenceWords = normalizedEvidence
    .toLowerCase()
    .replace(/[^a-z0-9-\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  if (evidenceWords.length > 0 && evidenceWords.length <= 5) {
    const matchedVague = evidenceWords.filter((w) => PURELY_VAGUE_MODIFIERS.has(w));
    const concreteWords = evidenceWords.filter(
      (w) => !PURELY_VAGUE_MODIFIERS.has(w) && !GENERIC_WRAPPER_WORDS.has(w)
    );
    if (matchedVague.length > 0 && concreteWords.length === 0) {
      return {
        shouldReclassify: true,
        issueType: 'vague',
        termOrPhrase: normalizedEvidence,
        explanation: `"${normalizedEvidence}" relies on subjective wording ("${matchedVague.join(', ')}") without concrete, measurable acceptance criteria.`,
        clarificationNeeded:
          'Define objective criteria, examples, or measurable targets for this expectation.',
        isUnsupportedAssumption: false,
      };
    }
  }

  return { shouldReclassify: false };
}

function extractPhraseAroundMatch(text: string, matchIndex: number, matchLength: number): string {
  // Expand to include up to 2 surrounding words on each side within the same sentence/clause
  const beforeText = text.slice(0, matchIndex);
  const afterText = text.slice(matchIndex + matchLength);

  const sentenceBreakBefore = Math.max(
    beforeText.lastIndexOf('.'),
    beforeText.lastIndexOf('!'),
    beforeText.lastIndexOf('?'),
    beforeText.lastIndexOf('\n')
  );
  const clauseBefore = beforeText.slice(sentenceBreakBefore + 1);
  const prevWords = clauseBefore.match(/(?:\S+\s+){0,2}$/)?.[0] ?? '';

  const sentenceBreakAfter = afterText.search(/[.!?\n]/);
  const clauseAfter =
    sentenceBreakAfter === -1 ? afterText : afterText.slice(0, sentenceBreakAfter);
  const nextWords = clauseAfter.match(/^(?:\s+\S+){0,2}/)?.[0] ?? '';

  const start = Math.max(0, matchIndex - prevWords.length);
  const end = Math.min(text.length, matchIndex + matchLength + nextWords.length);
  return normalizeWhitespace(text.slice(start, end));
}

function hasSimilarUnclearEntry(
  existing: UnclearRequirement[],
  term: string,
  evidence: string
): boolean {
  const normTerm = term.toLowerCase();
  const normEv = normalizeWhitespace(evidence).toLowerCase();
  return existing.some((item) => {
    const itemTerm = item.term_or_phrase.toLowerCase();
    const itemEv = normalizeWhitespace(item.evidence).toLowerCase();
    return (
      itemTerm.includes(normTerm) ||
      normTerm.includes(itemTerm) ||
      itemEv.includes(normTerm) ||
      itemEv.includes(normEv) ||
      normEv.includes(itemEv)
    );
  });
}

export function scanDeterministicAmbiguities(
  requestText: string,
  existingUnclear: UnclearRequirement[],
  clarificationsText = ''
): UnclearRequirement[] {
  const additions: UnclearRequirement[] = [];
  const combinedExisting = [...existingUnclear];
  const lowerClarifications = clarificationsText.toLowerCase();

  for (const rule of AMBIGUOUS_TERM_RULES) {
    const match = rule.regex.exec(requestText);
    if (!match || match.index === undefined) continue;

    // During refinement, if the user supplied concrete clarification text addressing timeline/budget/etc.,
    // avoid re-adding deterministic vague flags for terms already resolved in clarifications.
    if (
      lowerClarifications &&
      (rule.term === 'ASAP' || rule.term === 'soon') &&
      /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|202\d|weeks?|months?|q[1-4]|deadline|launch)\b/i.test(
        lowerClarifications
      )
    ) {
      continue;
    }

    const snippet = extractPhraseAroundMatch(requestText, match.index, match[0].length);
    if (!isVerbatimEvidence(snippet, requestText)) continue;

    if (hasSimilarUnclearEntry(combinedExisting, rule.term, snippet)) {
      continue;
    }

    const entry: UnclearRequirement = {
      id: `unc-det-${additions.length + 1}`,
      term_or_phrase: match[0],
      issue_type: rule.issueType,
      explanation: rule.explanation,
      evidence: snippet,
      clarification_needed: rule.clarificationNeeded,
    };
    additions.push(entry);
    combinedExisting.push(entry);
  }

  return additions;
}

function hasOverlappingContradiction(
  existing: ContradictionItem[],
  evA: string,
  evB: string
): boolean {
  const normA = normalizeWhitespace(evA).toLowerCase();
  const normB = normalizeWhitespace(evB).toLowerCase();
  return existing.some((item) => {
    const ia = normalizeWhitespace(item.evidence_a).toLowerCase();
    const ib = normalizeWhitespace(item.evidence_b).toLowerCase();
    const direct =
      (ia.includes(normA) || normA.includes(ia)) && (ib.includes(normB) || normB.includes(ib));
    const swapped =
      (ia.includes(normB) || normB.includes(ia)) && (ib.includes(normA) || normA.includes(ib));
    return direct || swapped;
  });
}

export function scanDeterministicContradictions(
  requestText: string,
  existingContradictions: ContradictionItem[]
): ContradictionItem[] {
  const additions: ContradictionItem[] = [];
  const combined = [...existingContradictions];

  for (const rule of CONTRADICTION_RULES) {
    const matchA = rule.sideA.exec(requestText);
    if (!matchA || matchA.index === undefined) continue;

    // Mask matched sideA region so sideB cannot match a substring inside sideA (e.g. "no login" vs "login")
    const maskedText =
      requestText.slice(0, matchA.index) +
      ' '.repeat(matchA[0].length) +
      requestText.slice(matchA.index + matchA[0].length);

    const matchB = rule.sideB.exec(maskedText);
    if (!matchB || matchB.index === undefined) continue;

    const evA = extractPhraseAroundMatch(requestText, matchA.index, matchA[0].length);
    const evB = extractPhraseAroundMatch(requestText, matchB.index, matchB[0].length);

    if (!isVerbatimEvidence(evA, requestText) || !isVerbatimEvidence(evB, requestText)) {
      continue;
    }

    if (hasOverlappingContradiction(combined, evA, evB)) {
      continue;
    }

    const item: ContradictionItem = {
      id: `contra-det-${additions.length + 1}`,
      description: rule.description,
      evidence_a: evA,
      evidence_b: evB,
    };
    additions.push(item);
    combined.push(item);
  }

  return additions;
}

function enforceBriefIntegrity(
  brief: ProjectBrief,
  corpusText: string
): { brief: ProjectBrief; enforcedTbcCount: number } {
  let enforcedTbcCount = 0;
  const next: ProjectBrief = {
    ...brief,
    confirmed_features: brief.confirmed_features.map((f) => f.trim()).filter(Boolean),
    ...(Array.isArray(brief.project_objectives)
      ? {
          project_objectives: brief.project_objectives
            .map((o) => o.trim())
            .filter((o) => o.length > 0 && !isUnconfirmedPlaceholder(o)),
        }
      : {}),
  };

  const stringFields: Array<Exclude<keyof ProjectBrief, 'confirmed_features' | 'project_objectives'>> = [
    'project_title',
    'project_summary',
    'target_audience',
    'platform_and_scope',
    'timeline_and_deadline',
    'budget',
    'content_and_assets',
    'responsibilities',
    'acceptance_criteria',
  ];

  for (const field of stringFields) {
    if (!next[field] || !next[field].trim()) {
      next[field] = 'To be confirmed';
      enforcedTbcCount += 1;
    }
  }

  // Guard: budget cannot be populated if the source corpus has zero cost/budget/currency cues
  if (!isUnconfirmedPlaceholder(next.budget)) {
    const hasBudgetCue =
      /(?:\$|€|£|\b(?:usd|eur|gbp|budget|cost|price|pricing|fee|fees|dollar|dollars|euro|euros|pound|pounds|thousand|million|free|unpaid|fixed[- ]price)\b|\b\d+\s?k\b)/i.test(
        corpusText
      );
    if (!hasBudgetCue) {
      next.budget = 'To be confirmed';
      enforcedTbcCount += 1;
    }
  }

  // Guard: timeline_and_deadline cannot invent concrete dates if source corpus has no concrete timing cues
  if (!isUnconfirmedPlaceholder(next.timeline_and_deadline)) {
    const hasConcreteTimeCue =
      /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|202\d|203\d|q[1-4]|days?|weeks?|months?|quarter|sprint|milestone|deadline|launch\s+(?:date|by|in|on)|by\s+(?:end\s+of|next|monday|tuesday|wednesday|thursday|friday))\b/i.test(
        corpusText
      );
    if (!hasConcreteTimeCue) {
      next.timeline_and_deadline = 'To be confirmed';
      enforcedTbcCount += 1;
    }
  }

  return { brief: next, enforcedTbcCount };
}

export interface VerifyAnalysisOptions {
  originalRequest: string;
  clarifications?: ClarificationAnswer[];
  runDeterministicScans?: boolean;
}

export function verifyAndSanitizeAnalysis(
  raw: AnalysisResult,
  options: VerifyAnalysisOptions
): AnalysisResult {
  const { originalRequest, clarifications = [], runDeterministicScans = true } = options;
  const isRefinement = clarifications.length > 0;
  const clarificationsJoined = clarifications.map((c) => c.answer).join('\n');
  const fullCorpus = isRefinement
    ? `${originalRequest}\n${clarificationsJoined}`
    : originalRequest;

  const verificationNotes: string[] = [];
  let reclassifiedCount = 0;
  let unsupportedAssumptionsCaught = 0;

  // 1. Validate verbatim evidence for every confirmed requirement and reclassify questionable ones
  const verifiedConfirmed: ConfirmedRequirement[] = [];
  const reclassifiedUnclear: UnclearRequirement[] = [];

  for (const item of raw.confirmed_requirements) {
    const match = matchEvidenceAgainstSources(item.evidence, originalRequest, clarifications);
    if (!match.matched) {
      throw new VerificationFailureError(
        'Analysis output failed evidence validation because a confirmed requirement quote was not found verbatim in the original request or submitted clarifications.',
        502,
        'EVIDENCE_VALIDATION_FAILED'
      );
    }

    const decision = evaluateConfirmedRequirementForReclassification(item, fullCorpus);
    if (decision.shouldReclassify) {
      reclassifiedCount += 1;
      if (decision.isUnsupportedAssumption) {
        unsupportedAssumptionsCaught += 1;
      }
      reclassifiedUnclear.push({
        id: `unc-reclass-${reclassifiedCount}`,
        term_or_phrase: decision.termOrPhrase ?? normalizeWhitespace(item.evidence),
        issue_type: decision.issueType ?? 'needs_clarification',
        explanation:
          decision.explanation ??
          'Flagged during deterministic verification because this statement requires clarification before confirmation.',
        evidence: normalizeWhitespace(item.evidence),
        clarification_needed: decision.clarificationNeeded,
        reclassified_from_confirmed: true,
      });
      continue;
    }

    verifiedConfirmed.push({
      ...item,
      evidence: normalizeWhitespace(item.evidence),
      source: match.source ?? 'original_request',
      ...(match.sourceQuestionId ? { source_question_id: match.sourceQuestionId } : {}),
      evidence_verified: true,
      ...(match.span ? { evidence_span: match.span } : {}),
    });
  }

  if (reclassifiedCount > 0) {
    verificationNotes.push(
      `Automatically reclassified ${reclassifiedCount} questionable requirement${reclassifiedCount === 1 ? '' : 's'} to Unclear.`
    );
  }

  // 2. Deterministic evidence validation for unclear requirements
  const verifiedUnclear: UnclearRequirement[] = [];
  for (const item of raw.unclear_requirements) {
    const match = matchEvidenceAgainstSources(item.evidence, originalRequest, clarifications);
    if (!match.matched) {
      throw new VerificationFailureError(
        'Analysis output failed evidence validation because an unclear requirement quote was not found verbatim in the original request.',
        502,
        'EVIDENCE_VALIDATION_FAILED'
      );
    }
    if (item.issue_type === 'unsupported_assumption') {
      unsupportedAssumptionsCaught += 1;
    }
    verifiedUnclear.push({
      ...item,
      evidence: normalizeWhitespace(item.evidence),
    });
  }

  for (const item of reclassifiedUnclear) {
    if (!hasSimilarUnclearEntry(verifiedUnclear, item.term_or_phrase, item.evidence)) {
      verifiedUnclear.push(item);
    }
  }

  // 3. Deterministic evidence validation for both sides of every contradiction
  const verifiedContradictions: ContradictionItem[] = [];
  for (const item of raw.contradictions) {
    const matchA = matchEvidenceAgainstSources(item.evidence_a, originalRequest, clarifications);
    const matchB = matchEvidenceAgainstSources(item.evidence_b, originalRequest, clarifications);
    if (!matchA.matched || !matchB.matched) {
      throw new VerificationFailureError(
        'Analysis output failed evidence validation because a contradiction quote was not found verbatim in the original request.',
        502,
        'EVIDENCE_VALIDATION_FAILED'
      );
    }
    verifiedContradictions.push({
      ...item,
      evidence_a: normalizeWhitespace(item.evidence_a),
      evidence_b: normalizeWhitespace(item.evidence_b),
    });
  }

  // 4. Deterministic ambiguous-term & contradiction scanners (supplements AI analysis)
  let deterministicAmbiguitiesAdded = 0;
  let deterministicContradictionsAdded = 0;
  if (runDeterministicScans) {
    const detAmbiguities = scanDeterministicAmbiguities(
      originalRequest,
      verifiedUnclear,
      clarificationsJoined
    );
    if (detAmbiguities.length > 0) {
      deterministicAmbiguitiesAdded = detAmbiguities.length;
      verifiedUnclear.push(...detAmbiguities);
      verificationNotes.push(
        `Deterministic scanner flagged ${detAmbiguities.length} additional ambiguous term${detAmbiguities.length === 1 ? '' : 's'}.`
      );
    }

    // Only auto-scan contradictions on initial analysis so resolved contradictions aren't re-added after refinement
    if (!isRefinement) {
      const detContradictions = scanDeterministicContradictions(
        originalRequest,
        verifiedContradictions
      );
      if (detContradictions.length > 0) {
        deterministicContradictionsAdded = detContradictions.length;
        verifiedContradictions.push(...detContradictions);
        verificationNotes.push(
          `Deterministic scanner detected ${detContradictions.length} conflicting requirement pair${detContradictions.length === 1 ? '' : 's'}.`
        );
      }
    }
  }

  // 5. Deliverable traceability
  if (raw.confirmed_requirements.length === 0 && raw.deliverables_checklist.length > 0) {
    throw new VerificationFailureError(
      'Analysis output failed traceability validation: deliverables cannot be generated when there are no confirmed requirements.',
      502,
      'DELIVERABLE_TRACEABILITY_FAILED'
    );
  }

  const verifiedDeliverables: DeliverableItem[] = [];
  for (const deliverable of raw.deliverables_checklist) {
    const delMatch = matchEvidenceAgainstSources(
      deliverable.evidence,
      originalRequest,
      clarifications
    );
    if (!delMatch.matched) {
      throw new VerificationFailureError(
        'Analysis output failed evidence validation because a deliverable quote was not found verbatim in the original request.',
        502,
        'DELIVERABLE_TRACEABILITY_FAILED'
      );
    }

    if (!deliverableTracesToConfirmed(deliverable, verifiedConfirmed)) {
      // If it only lost traceability because its parent confirmed item was reclassified to Unclear, prune safely.
      if (
        reclassifiedCount > 0 &&
        deliverableTracesToConfirmed(deliverable, raw.confirmed_requirements)
      ) {
        verificationNotes.push(
          `Removed unconfirmed deliverable "${deliverable.title}" after its source requirement was reclassified as Unclear.`
        );
        continue;
      }
      throw new VerificationFailureError(
        'Analysis output failed traceability validation because a generated deliverable did not trace to any confirmed requirement.',
        502,
        'DELIVERABLE_TRACEABILITY_FAILED'
      );
    }

    verifiedDeliverables.push({
      ...deliverable,
      evidence: normalizeWhitespace(deliverable.evidence),
      checked: false,
      source: delMatch.source ?? 'original_request',
    });
  }

  // 6. Brief honesty enforcement (never present missing information as confirmed fact)
  const { brief: verifiedBrief, enforcedTbcCount } = enforceBriefIntegrity(
    raw.project_brief,
    fullCorpus
  );
  if (enforcedTbcCount > 0) {
    verificationNotes.push(
      `Enforced "To be confirmed" on ${enforcedTbcCount} brief field${enforcedTbcCount === 1 ? '' : 's'} lacking supporting evidence.`
    );
  }

  const sufficientDetail =
    verifiedConfirmed.length === 0 ? false : raw.sufficient_detail;

  const verificationSummary: VerificationSummary = {
    verified_evidence_count:
      verifiedConfirmed.length +
      verifiedUnclear.length +
      verifiedContradictions.length * 2 +
      verifiedDeliverables.length,
    reclassified_to_unclear_count: reclassifiedCount,
    unsupported_assumptions_caught: unsupportedAssumptionsCaught,
    ambiguous_terms_caught: verifiedUnclear.length,
    contradictions_detected: verifiedContradictions.length,
    brief_fields_enforced_tbc: enforcedTbcCount,
    notes:
      verificationNotes.length > 0
        ? verificationNotes
        : [
            `All ${verifiedConfirmed.length} confirmed requirement${verifiedConfirmed.length === 1 ? '' : 's'} verified verbatim against source text.`,
          ],
  };

  if (deterministicAmbiguitiesAdded === 0 && deterministicContradictionsAdded === 0 && verificationSummary.notes.length === 0) {
    verificationSummary.notes.push('Deterministic verification passed.');
  }

  return {
    ...raw,
    sufficient_detail: sufficientDetail,
    confirmed_requirements: ensureUniqueIds(verifiedConfirmed, 'conf'),
    unclear_requirements: ensureUniqueIds(verifiedUnclear, 'unc'),
    contradictions: ensureUniqueIds(verifiedContradictions, 'contra'),
    missing_decisions: ensureUniqueIds(raw.missing_decisions, 'miss'),
    project_brief: verifiedBrief,
    deliverables_checklist: ensureUniqueIds(verifiedDeliverables, 'del'),
    client_questions: ensureUniqueIds(raw.client_questions, 'q'),
    verification_summary: verificationSummary,
  };
}
