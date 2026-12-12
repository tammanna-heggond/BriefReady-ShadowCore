export type UnclearIssueType =
  | 'vague'
  | 'ambiguous'
  | 'contradictory'
  | 'needs_clarification'
  | 'unsupported_assumption';

export type PriorityLevel = 'High' | 'Medium' | 'Low';

export type RequirementSource = 'original_request' | 'clarification';

export type DeliverableSource = 'original_request' | 'clarification' | 'manual';

export interface EvidenceSpan {
  start: number;
  end: number;
}

export interface ConfirmedRequirement {
  id: string;
  category: string;
  requirement: string;
  evidence: string;
  source?: RequirementSource;
  source_question_id?: string;
  evidence_verified?: boolean;
  evidence_span?: EvidenceSpan;
}

export interface UnclearRequirement {
  id: string;
  term_or_phrase: string;
  issue_type: UnclearIssueType;
  explanation: string;
  evidence: string;
  clarification_needed?: string;
  reclassified_from_confirmed?: boolean;
}

export interface ContradictionItem {
  id: string;
  description: string;
  evidence_a: string;
  evidence_b: string;
}

export interface MissingDecision {
  id: string;
  area: string;
  description: string;
  why_it_matters: string;
  priority: PriorityLevel;
}

export interface ProjectBrief {
  project_title: string;
  project_summary: string;
  project_objectives?: string[];
  target_audience: string;
  platform_and_scope: string;
  confirmed_features: string[];
  timeline_and_deadline: string;
  budget: string;
  content_and_assets: string;
  responsibilities: string;
  acceptance_criteria: string;
}

export interface DeliverableItem {
  id: string;
  title: string;
  details: string;
  evidence: string;
  checked: boolean;
  source?: DeliverableSource;
}

export interface ClientQuestion {
  id: string;
  priority: PriorityLevel;
  category: string;
  question: string;
  reason: string;
}

export interface VerificationSummary {
  verified_evidence_count: number;
  reclassified_to_unclear_count: number;
  unsupported_assumptions_caught: number;
  ambiguous_terms_caught: number;
  contradictions_detected: number;
  brief_fields_enforced_tbc: number;
  notes: string[];
}

export interface AnalysisResult {
  sufficient_detail: boolean;
  sufficiency_note: string;
  confirmed_requirements: ConfirmedRequirement[];
  unclear_requirements: UnclearRequirement[];
  contradictions: ContradictionItem[];
  missing_decisions: MissingDecision[];
  project_brief: ProjectBrief;
  deliverables_checklist: DeliverableItem[];
  client_questions: ClientQuestion[];
  verification_summary?: VerificationSummary;
}

export interface AnalyzeResponse {
  analysis: AnalysisResult;
  meta: {
    analyzed_at: string;
    model: string;
    character_count: number;
  };
}

export interface ClarificationAnswer {
  question_id: string;
  question: string;
  answer: string;
  category?: string;
  priority?: PriorityLevel;
  answered_at?: string;
}

export interface RefineRequestPayload {
  original_request: string;
  previous_analysis: AnalysisResult;
  clarifications: ClarificationAnswer[];
}

export interface RefineResponse {
  analysis: AnalysisResult;
  meta: {
    refined_at: string;
    model: string;
    clarifications_applied: number;
  };
}

export type CompletenessStatus =
  | 'Incomplete'
  | 'Needs Clarification'
  | 'Nearly Ready'
  | 'Ready for Sign-off';

export interface CompletenessCriterion {
  id: string;
  label: string;
  confirmed: boolean;
  weight: number;
  detail: string;
}

export interface CompletenessAssessment {
  score: number;
  status: CompletenessStatus;
  confirmed_criteria_count: number;
  total_criteria_count: number;
  unresolved_unclear_count: number;
  unresolved_contradictions_count: number;
  unresolved_missing_count: number;
  critical_unanswered_questions: ClientQuestion[];
  incomplete_reasons: string[];
  criteria: CompletenessCriterion[];
  assessed_at: string;
}

export interface ApiErrorResponse {
  error: string;
  detail?: string;
  code?: string;
}
