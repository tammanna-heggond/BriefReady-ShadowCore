import type {
  AnalysisResult,
  CompletenessAssessment,
  ConfirmedRequirement,
  DeliverableItem,
  ProjectBrief,
} from '../types/brief.ts';
import { evaluateBriefCompleteness, isConfirmedBriefValue } from './completeness.ts';

export interface BriefFieldDiff {
  field: Exclude<keyof ProjectBrief, 'confirmed_features' | 'project_objectives'>;
  label: string;
  before: string;
  after: string;
  resolvedFromTbc: boolean;
}

export interface RefinementDiffSummary {
  hasChanges: boolean;
  briefFieldChanges: BriefFieldDiff[];
  addedFeatures: string[];
  removedFeatures: string[];
  addedObjectives: string[];
  newlyConfirmedRequirements: ConfirmedRequirement[];
  resolvedUnclearCount: number;
  remainingUnclearCount: number;
  resolvedContradictionsCount: number;
  remainingContradictionsCount: number;
  resolvedMissingCount: number;
  remainingMissingCount: number;
  addedDeliverables: DeliverableItem[];
  removedDeliverables: DeliverableItem[];
  completenessBefore: CompletenessAssessment;
  completenessAfter: CompletenessAssessment;
  completenessDelta: number;
}

const BRIEF_FIELD_LABELS: Array<{
  field: Exclude<keyof ProjectBrief, 'confirmed_features' | 'project_objectives'>;
  label: string;
}> = [
  { field: 'project_title', label: 'Project Title' },
  { field: 'project_summary', label: 'Project Summary' },
  { field: 'target_audience', label: 'Target Audience' },
  { field: 'platform_and_scope', label: 'Platform & Scope' },
  { field: 'timeline_and_deadline', label: 'Timeline & Deadline' },
  { field: 'budget', label: 'Budget' },
  { field: 'content_and_assets', label: 'Content & Assets' },
  { field: 'responsibilities', label: 'Responsibilities' },
  { field: 'acceptance_criteria', label: 'Acceptance Criteria' },
];

function normalizeKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function computeRefinementDiff(
  previous: AnalysisResult,
  proposed: AnalysisResult
): RefinementDiffSummary {
  const briefFieldChanges: BriefFieldDiff[] = [];

  for (const { field, label } of BRIEF_FIELD_LABELS) {
    const before = previous.project_brief[field].trim();
    const after = proposed.project_brief[field].trim();
    if (normalizeKey(before) !== normalizeKey(after)) {
      briefFieldChanges.push({
        field,
        label,
        before,
        after,
        resolvedFromTbc: !isConfirmedBriefValue(before) && isConfirmedBriefValue(after),
      });
    }
  }

  const prevFeatures = new Set(previous.project_brief.confirmed_features.map(normalizeKey));
  const nextFeatures = new Set(proposed.project_brief.confirmed_features.map(normalizeKey));

  const addedFeatures = proposed.project_brief.confirmed_features.filter(
    (f) => f.trim() && !prevFeatures.has(normalizeKey(f))
  );
  const removedFeatures = previous.project_brief.confirmed_features.filter(
    (f) => f.trim() && !nextFeatures.has(normalizeKey(f))
  );

  const prevObjectives = new Set(
    (previous.project_brief.project_objectives ?? []).map(normalizeKey)
  );
  const addedObjectives = (proposed.project_brief.project_objectives ?? []).filter(
    (o) => o.trim() && !prevObjectives.has(normalizeKey(o))
  );

  const prevConfirmedKeys = new Set(
    previous.confirmed_requirements.map(
      (r) => `${normalizeKey(r.requirement)}|${normalizeKey(r.evidence)}`
    )
  );
  const newlyConfirmedRequirements = proposed.confirmed_requirements.filter(
    (r) =>
      r.source === 'clarification' ||
      !prevConfirmedKeys.has(`${normalizeKey(r.requirement)}|${normalizeKey(r.evidence)}`)
  );

  const prevDelKeys = new Set(previous.deliverables_checklist.map((d) => normalizeKey(d.title)));
  const nextDelKeys = new Set(proposed.deliverables_checklist.map((d) => normalizeKey(d.title)));

  const addedDeliverables = proposed.deliverables_checklist.filter(
    (d) => !prevDelKeys.has(normalizeKey(d.title))
  );
  const removedDeliverables = previous.deliverables_checklist.filter(
    (d) => !nextDelKeys.has(normalizeKey(d.title))
  );

  const completenessBefore = evaluateBriefCompleteness(previous);
  const completenessAfter = evaluateBriefCompleteness(proposed);
  const completenessDelta = completenessAfter.score - completenessBefore.score;

  const resolvedUnclearCount = Math.max(
    0,
    completenessBefore.unresolved_unclear_count - completenessAfter.unresolved_unclear_count
  );
  const resolvedContradictionsCount = Math.max(
    0,
    completenessBefore.unresolved_contradictions_count -
      completenessAfter.unresolved_contradictions_count
  );
  const resolvedMissingCount = Math.max(
    0,
    completenessBefore.unresolved_missing_count - completenessAfter.unresolved_missing_count
  );

  const hasChanges =
    briefFieldChanges.length > 0 ||
    addedFeatures.length > 0 ||
    removedFeatures.length > 0 ||
    addedObjectives.length > 0 ||
    newlyConfirmedRequirements.length > 0 ||
    addedDeliverables.length > 0 ||
    removedDeliverables.length > 0 ||
    resolvedUnclearCount > 0 ||
    resolvedContradictionsCount > 0 ||
    resolvedMissingCount > 0;

  return {
    hasChanges,
    briefFieldChanges,
    addedFeatures,
    removedFeatures,
    addedObjectives,
    newlyConfirmedRequirements,
    resolvedUnclearCount,
    remainingUnclearCount: completenessAfter.unresolved_unclear_count,
    resolvedContradictionsCount,
    remainingContradictionsCount: completenessAfter.unresolved_contradictions_count,
    resolvedMissingCount,
    remainingMissingCount: completenessAfter.unresolved_missing_count,
    addedDeliverables,
    removedDeliverables,
    completenessBefore,
    completenessAfter,
    completenessDelta,
  };
}
