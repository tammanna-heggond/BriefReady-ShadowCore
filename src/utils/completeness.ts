import type {
  AnalysisResult,
  CompletenessAssessment,
  CompletenessCriterion,
  CompletenessStatus,
} from '../types/brief.ts';

const UNCONFIRMED_PATTERN =
  /^(to be confirmed|tbc|tbd|to be determined|not specified|not stated|not provided|unspecified|unknown|n\/a|none)[\s.!?]*$/i;

export function isConfirmedBriefValue(value: string | undefined | null): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (UNCONFIRMED_PATTERN.test(trimmed)) return false;
  if (/\bto be confirmed\b/i.test(trimmed) || /\bnot confirmed\b/i.test(trimmed)) {
    return false;
  }
  return true;
}

/**
 * Extracts confirmed project objectives strictly from confirmed data (project_objectives if present,
 * or Objective-category confirmed requirements). Never invents objectives.
 */
export function getConfirmedObjectives(analysis: AnalysisResult): string[] {
  const fromBrief = (analysis.project_brief.project_objectives ?? [])
    .map((o) => o.trim())
    .filter((o) => isConfirmedBriefValue(o));

  if (fromBrief.length > 0) {
    return fromBrief;
  }

  return analysis.confirmed_requirements
    .filter((req) => /objective|goal|purpose|outcome/i.test(req.category))
    .map((req) => req.requirement.trim())
    .filter((text) => isConfirmedBriefValue(text));
}

function countDeduplicatedUnclear(analysis: AnalysisResult): number {
  if (analysis.contradictions.length === 0) {
    return analysis.unclear_requirements.length;
  }
  const contraQuotes = analysis.contradictions.flatMap((c) => [
    c.evidence_a.trim().replace(/\s+/g, ' ').toLowerCase(),
    c.evidence_b.trim().replace(/\s+/g, ' ').toLowerCase(),
  ]);

  return analysis.unclear_requirements.filter((item) => {
    if (item.issue_type !== 'contradictory') return true;
    const ev = item.evidence.trim().replace(/\s+/g, ' ').toLowerCase();
    return !contraQuotes.some((cq) => cq && (cq.includes(ev) || ev.includes(cq)));
  }).length;
}

/**
 * Deterministically evaluates how complete a project brief is based strictly on confirmed
 * information. Unconfirmed placeholders ("To be confirmed", "TBD", blanks) never receive credit.
 */
export function evaluateBriefCompleteness(
  analysis: AnalysisResult,
  assessedAt: string = new Date().toISOString()
): CompletenessAssessment {
  const { project_brief: brief } = analysis;

  const confirmedFeatures = brief.confirmed_features
    .map((f) => f.trim())
    .filter((f) => isConfirmedBriefValue(f));
  const confirmedObjectives = getConfirmedObjectives(analysis);
  const confirmedDeliverables = analysis.deliverables_checklist.filter(
    (d) => isConfirmedBriefValue(d.title) && (d.evidence.trim().length > 0 || d.source === 'manual')
  );

  const hasTitle = isConfirmedBriefValue(brief.project_title);
  const hasSummary = isConfirmedBriefValue(brief.project_summary);
  const hasPlatformScope = isConfirmedBriefValue(brief.platform_and_scope);
  const hasTargetAudience = isConfirmedBriefValue(brief.target_audience);
  const hasTimeline = isConfirmedBriefValue(brief.timeline_and_deadline);
  const hasBudget = isConfirmedBriefValue(brief.budget);
  const hasContentAssets = isConfirmedBriefValue(brief.content_and_assets);
  const hasResponsibilities = isConfirmedBriefValue(brief.responsibilities);
  const hasAcceptanceCriteria = isConfirmedBriefValue(brief.acceptance_criteria);

  const criteria: CompletenessCriterion[] = [
    {
      id: 'project_identity',
      label: 'Project Title & Summary',
      confirmed: hasTitle && hasSummary,
      weight: 10,
      detail:
        hasTitle && hasSummary
          ? 'Both project title and factual summary are confirmed.'
          : 'Project title or summary is still marked "To be confirmed".',
    },
    {
      id: 'confirmed_requirements',
      label: 'Confirmed Requirements & Objectives',
      confirmed: analysis.confirmed_requirements.length > 0,
      weight: 14,
      detail:
        analysis.confirmed_requirements.length > 0
          ? `${analysis.confirmed_requirements.length} evidence-backed requirement${analysis.confirmed_requirements.length === 1 ? '' : 's'}${confirmedObjectives.length > 0 ? ` and ${confirmedObjectives.length} objective${confirmedObjectives.length === 1 ? '' : 's'}` : ''} confirmed.`
          : 'No explicitly confirmed requirements have been verified yet.',
    },
    {
      id: 'platform_scope',
      label: 'Platform, Scope & Core Features',
      confirmed: hasPlatformScope && confirmedFeatures.length > 0,
      weight: 12,
      detail:
        hasPlatformScope && confirmedFeatures.length > 0
          ? `Platform scope confirmed with ${confirmedFeatures.length} explicit feature${confirmedFeatures.length === 1 ? '' : 's'}.`
          : 'Platform boundaries or confirmed feature list is incomplete.',
    },
    {
      id: 'target_audience',
      label: 'Target Audience',
      confirmed: hasTargetAudience,
      weight: 10,
      detail: hasTargetAudience
        ? 'Target user group is explicitly defined.'
        : 'Target audience is still "To be confirmed".',
    },
    {
      id: 'timeline_deadline',
      label: 'Timeline & Deadline',
      confirmed: hasTimeline,
      weight: 12,
      detail: hasTimeline
        ? 'Concrete timeline or launch date is confirmed.'
        : 'No concrete timeline or target deadline is confirmed.',
    },
    {
      id: 'budget',
      label: 'Budget',
      confirmed: hasBudget,
      weight: 12,
      detail: hasBudget
        ? 'Approved budget or range is confirmed.'
        : 'Budget is still "To be confirmed".',
    },
    {
      id: 'content_assets',
      label: 'Content & Brand Assets',
      confirmed: hasContentAssets,
      weight: 8,
      detail: hasContentAssets
        ? 'Ownership of copy, media, and brand assets is defined.'
        : 'Content and brand asset responsibilities are unconfirmed.',
    },
    {
      id: 'responsibilities',
      label: 'Roles & Responsibilities',
      confirmed: hasResponsibilities,
      weight: 8,
      detail: hasResponsibilities
        ? 'Client and delivery team responsibilities are stated.'
        : 'Client vs. team responsibilities are still "To be confirmed".',
    },
    {
      id: 'acceptance_criteria',
      label: 'Acceptance Criteria',
      confirmed: hasAcceptanceCriteria,
      weight: 8,
      detail: hasAcceptanceCriteria
        ? 'Launch or sign-off criteria are explicitly defined.'
        : 'Acceptance criteria are still "To be confirmed".',
    },
    {
      id: 'deliverables',
      label: 'Traceable Deliverables',
      confirmed: confirmedDeliverables.length > 0 && analysis.confirmed_requirements.length > 0,
      weight: 6,
      detail:
        confirmedDeliverables.length > 0 && analysis.confirmed_requirements.length > 0
          ? `${confirmedDeliverables.length} deliverable${confirmedDeliverables.length === 1 ? '' : 's'} traced to confirmed scope.`
          : 'No confirmed deliverables have been established yet.',
    },
  ];

  const baseScore = criteria.reduce((sum, c) => sum + (c.confirmed ? c.weight : 0), 0);
  const confirmedCriteriaCount = criteria.filter((c) => c.confirmed).length;

  const unresolvedUnclearCount = countDeduplicatedUnclear(analysis);
  const unresolvedContradictionsCount = analysis.contradictions.length;
  const unresolvedMissingCount = analysis.missing_decisions.length;
  const highPriorityMissingCount = analysis.missing_decisions.filter(
    (m) => m.priority === 'High'
  ).length;

  const criticalUnansweredQuestions = analysis.client_questions.filter(
    (q) => q.priority === 'High'
  );

  // Deductions for active blockers — prevents inflated scores when conflicts or ambiguities remain
  const contradictionPenalty = Math.min(30, unresolvedContradictionsCount * 15);
  const unclearPenalty = Math.min(16, unresolvedUnclearCount * 4);
  const highMissingPenalty = Math.min(18, highPriorityMissingCount * 6);

  const rawScore =
    confirmedCriteriaCount === 0
      ? 0
      : Math.max(0, Math.min(100, baseScore - contradictionPenalty - unclearPenalty - highMissingPenalty));

  // Hard cap: cannot score 100 if any critical question, contradiction, unclear item, or missing decision remains
  const hasAnyBlocker =
    unresolvedContradictionsCount > 0 ||
    unresolvedUnclearCount > 0 ||
    unresolvedMissingCount > 0 ||
    criticalUnansweredQuestions.length > 0;
  const score = hasAnyBlocker ? Math.min(rawScore, 94) : rawScore;

  // Build plain-language explanation of WHY the brief is incomplete
  const incompleteReasons: string[] = [];

  if (analysis.confirmed_requirements.length === 0) {
    incompleteReasons.push(
      'No explicitly confirmed requirements were verified from the client request.'
    );
  }

  if (unresolvedContradictionsCount > 0) {
    incompleteReasons.push(
      `${unresolvedContradictionsCount} contradictory requirement${unresolvedContradictionsCount === 1 ? '' : 's'} must be resolved before estimation or sign-off.`
    );
  }

  if (unresolvedUnclearCount > 0) {
    incompleteReasons.push(
      `${unresolvedUnclearCount} unclear, ambiguous, or assumed statement${unresolvedUnclearCount === 1 ? '' : 's'} need concrete client clarification.`
    );
  }

  const missingFieldLabels = criteria.filter((c) => !c.confirmed).map((c) => c.label);
  if (missingFieldLabels.length > 0) {
    incompleteReasons.push(
      `${missingFieldLabels.length} core brief area${missingFieldLabels.length === 1 ? ' is' : 's are'} still unconfirmed: ${missingFieldLabels.join(', ')}.`
    );
  }

  if (criticalUnansweredQuestions.length > 0) {
    incompleteReasons.push(
      `${criticalUnansweredQuestions.length} high-priority client clarification question${criticalUnansweredQuestions.length === 1 ? '' : 's'} remain unanswered.`
    );
  }

  if (unresolvedMissingCount > 0 && missingFieldLabels.length === 0) {
    incompleteReasons.push(
      `${unresolvedMissingCount} missing project decision${unresolvedMissingCount === 1 ? '' : 's'} remain open.`
    );
  }

  // Determine readiness status strictly
  let status: CompletenessStatus;
  if (
    score >= 85 &&
    unresolvedContradictionsCount === 0 &&
    unresolvedUnclearCount === 0 &&
    criticalUnansweredQuestions.length === 0 &&
    missingFieldLabels.length <= 1
  ) {
    status = 'Ready for Sign-off';
  } else if (
    score >= 65 &&
    unresolvedContradictionsCount === 0 &&
    criticalUnansweredQuestions.length <= 1
  ) {
    status = 'Nearly Ready';
  } else if (score >= 30 || confirmedCriteriaCount >= 3) {
    status = 'Needs Clarification';
  } else {
    status = 'Incomplete';
  }

  return {
    score,
    status,
    confirmed_criteria_count: confirmedCriteriaCount,
    total_criteria_count: criteria.length,
    unresolved_unclear_count: unresolvedUnclearCount,
    unresolved_contradictions_count: unresolvedContradictionsCount,
    unresolved_missing_count: unresolvedMissingCount,
    critical_unanswered_questions: criticalUnansweredQuestions,
    incomplete_reasons: incompleteReasons,
    criteria,
    assessed_at: assessedAt,
  };
}
