import {
  AnalysisResult,
  ClientQuestion,
  ConfirmedRequirement,
  ContradictionItem,
  DeliverableItem,
  MissingDecision,
  ProjectBrief,
  UnclearRequirement,
} from '../types/brief';
import { evaluateBriefCompleteness, getConfirmedObjectives } from './completeness';

export function formatConfirmedSection(items: ConfirmedRequirement[]): string {
  if (items.length === 0) {
    return 'CONFIRMED REQUIREMENTS\nNo explicitly confirmed requirements were identified in the request.';
  }
  const lines = items.map((item, idx) => {
    const sourceTag = item.source === 'clarification' ? ' · Clarification' : '';
    return `${idx + 1}. [${item.category}${sourceTag}] ${item.requirement}\n   Evidence: "${item.evidence}"`;
  });
  return `CONFIRMED REQUIREMENTS (${items.length})\n${lines.join('\n\n')}`;
}

export function formatUnclearSection(
  items: UnclearRequirement[],
  contradictions: ContradictionItem[]
): string {
  const parts: string[] = [];

  if (items.length > 0) {
    const lines = items.map(
      (item, idx) =>
        `${idx + 1}. "${item.term_or_phrase}" (${item.issue_type.replace(/_/g, ' ')})\n   Issue: ${item.explanation}${
          item.clarification_needed ? `\n   Clarification needed: ${item.clarification_needed}` : ''
        }\n   Evidence: "${item.evidence}"`
    );
    parts.push(`UNCLEAR OR VAGUE REQUIREMENTS (${items.length})\n${lines.join('\n\n')}`);
  } else {
    parts.push('UNCLEAR OR VAGUE REQUIREMENTS\nNone identified.');
  }

  if (contradictions.length > 0) {
    const cLines = contradictions.map(
      (c, idx) =>
        `${idx + 1}. ${c.description}\n   Statement A: "${c.evidence_a}"\n   Statement B: "${c.evidence_b}"`
    );
    parts.push(`CONTRADICTIONS DETECTED (${contradictions.length})\n${cLines.join('\n\n')}`);
  }

  return parts.join('\n\n');
}

export function formatMissingSection(items: MissingDecision[]): string {
  if (items.length === 0) {
    return 'MISSING DECISIONS\nNo critical missing decisions were identified.';
  }
  const lines = items.map(
    (item, idx) =>
      `${idx + 1}. [${item.priority} Priority · ${item.area}] ${item.description}\n   Why it matters: ${item.why_it_matters}`
  );
  return `MISSING DECISIONS (${items.length})\n${lines.join('\n\n')}`;
}

export function formatProjectBrief(brief: ProjectBrief): string {
  const fieldVal = (v: string) => v.trim() || 'To be confirmed';
  const confirmedFeatures = brief.confirmed_features
    .map((f) => f.trim())
    .filter(Boolean);
  const features =
    confirmedFeatures.length > 0
      ? confirmedFeatures.map((f) => `- ${f}`).join('\n')
      : '- To be confirmed';

  const objectives = (brief.project_objectives ?? [])
    .map((o) => o.trim())
    .filter(Boolean);
  const objectivesBlock =
    objectives.length > 0
      ? objectives.map((o) => `- ${o}`).join('\n')
      : '- To be confirmed';

  return [
    `PROJECT BRIEF: ${fieldVal(brief.project_title)}`,
    '========================================',
    '',
    `Summary:\n${fieldVal(brief.project_summary)}`,
    '',
    `Project Objectives:\n${objectivesBlock}`,
    '',
    `Target Audience:\n${fieldVal(brief.target_audience)}`,
    '',
    `Platform & Scope:\n${fieldVal(brief.platform_and_scope)}`,
    '',
    `Confirmed Features:\n${features}`,
    '',
    `Timeline & Deadline:\n${fieldVal(brief.timeline_and_deadline)}`,
    '',
    `Budget:\n${fieldVal(brief.budget)}`,
    '',
    `Content & Assets:\n${fieldVal(brief.content_and_assets)}`,
    '',
    `Responsibilities:\n${fieldVal(brief.responsibilities)}`,
    '',
    `Acceptance Criteria:\n${fieldVal(brief.acceptance_criteria)}`,
  ].join('\n');
}

export function formatDeliverablesChecklist(items: DeliverableItem[]): string {
  if (items.length === 0) {
    return 'DELIVERABLES CHECKLIST\nNo confirmed deliverables yet — confirm scope with client before finalizing.';
  }
  const lines = items.map((item) => {
    const mark = item.checked ? '[x]' : '[ ]';
    const detailPart = item.details.trim() ? ` — ${item.details.trim()}` : '';
    const evidencePart = item.evidence.trim()
      ? `\n    Client evidence: "${item.evidence.trim()}"`
      : '\n    Source: Manual entry (added during review)';
    return `${mark} ${item.title}${detailPart}${evidencePart}`;
  });
  return `DELIVERABLES CHECKLIST (${items.length})\n${lines.join('\n')}`;
}

export function formatClientQuestions(questions: ClientQuestion[]): string {
  if (questions.length === 0) {
    return 'CLIENT CLARIFICATION QUESTIONS\nNo open questions.';
  }
  const order: Record<string, number> = { High: 0, Medium: 1, Low: 2 };
  const sorted = [...questions].sort((a, b) => (order[a.priority] ?? 3) - (order[b.priority] ?? 3));

  const lines = sorted.map(
    (q, idx) =>
      `${idx + 1}. [${q.priority} Priority · ${q.category}] ${q.question}${
        q.reason ? `\n   Context: ${q.reason}` : ''
      }`
  );
  return `PRIORITIZED CLIENT QUESTIONS (${sorted.length})\n${lines.join('\n\n')}`;
}

export function formatCompleteDocument(analysis: AnalysisResult): string {
  const completeness = evaluateBriefCompleteness(analysis);
  const objectives = getConfirmedObjectives(analysis);
  const briefWithObjectives: ProjectBrief = {
    ...analysis.project_brief,
    project_objectives: objectives,
  };

  const completenessBlock = [
    `COMPLETENESS ASSESSMENT: ${completeness.score}% (${completeness.status})`,
    `Confirmed Criteria: ${completeness.confirmed_criteria_count}/${completeness.total_criteria_count}`,
    `Unresolved: ${completeness.unresolved_unclear_count} unclear · ${completeness.unresolved_contradictions_count} contradictions · ${completeness.unresolved_missing_count} missing decisions`,
    ...(completeness.incomplete_reasons.length > 0
      ? ['', 'Reasons Incomplete:', ...completeness.incomplete_reasons.map((r) => `- ${r}`)]
      : []),
  ].join('\n');

  return [
    formatProjectBrief(briefWithObjectives),
    '',
    '----------------------------------------',
    '',
    completenessBlock,
    '',
    '----------------------------------------',
    '',
    formatDeliverablesChecklist(analysis.deliverables_checklist),
    '',
    '----------------------------------------',
    '',
    formatConfirmedSection(analysis.confirmed_requirements),
    '',
    '----------------------------------------',
    '',
    formatUnclearSection(analysis.unclear_requirements, analysis.contradictions),
    '',
    '----------------------------------------',
    '',
    formatMissingSection(analysis.missing_decisions),
    '',
    '----------------------------------------',
    '',
    formatClientQuestions(analysis.client_questions),
  ].join('\n');
}
