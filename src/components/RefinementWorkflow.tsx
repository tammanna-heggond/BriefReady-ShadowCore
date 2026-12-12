import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  History,
  Loader2,
  MessageSquareReply,
  RotateCcw,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AnalysisResult, ClarificationAnswer, PriorityLevel } from '../types/brief';

interface RefinementWorkflowProps {
  analysis: AnalysisResult;
  originalRequest: string;
  draftAnswers: Record<string, string>;
  appliedClarifications: ClarificationAnswer[];
  isRefining: boolean;
  refineError: string | null;
  refineSuccessMessage: string | null;
  onChangeAnswer: (questionId: string, answer: string) => void;
  onClearDrafts: () => void;
  onGenerateRefinedBrief: () => void;
}

type RefinementTab = 'questions' | 'unclear' | 'missing';

const PRIORITY_ORDER: Record<PriorityLevel, number> = {
  High: 0,
  Medium: 1,
  Low: 2,
};

const PRIORITY_TEXT_CLASS: Record<PriorityLevel, string> = {
  High: 'text-rose-400',
  Medium: 'text-amber-400',
  Low: 'text-slate-400',
};

export function RefinementWorkflow({
  analysis,
  originalRequest,
  draftAnswers,
  appliedClarifications,
  isRefining,
  refineError,
  refineSuccessMessage,
  onChangeAnswer,
  onClearDrafts,
  onGenerateRefinedBrief,
}: RefinementWorkflowProps) {
  const [activeTab, setActiveTab] = useState<RefinementTab>('questions');
  const [showHistory, setShowHistory] = useState(false);

  const sortedQuestions = useMemo(
    () =>
      [...analysis.client_questions].sort(
        (a, b) => (PRIORITY_ORDER[a.priority] ?? 3) - (PRIORITY_ORDER[b.priority] ?? 3)
      ),
    [analysis.client_questions]
  );

  // Build answerable rows for Unclear/Contradictions and Missing Decisions separately
  const unclearPrompts = useMemo(() => {
    const items: Array<{
      id: string;
      label: string;
      subtitle: string;
      evidence?: string;
      kind: 'contradiction' | 'unclear';
    }> = [];

    analysis.contradictions.forEach((c) => {
      items.push({
        id: `refine-contra-${c.id}`,
        label: `Resolve conflict: ${c.description}`,
        subtitle: `Statement A: "${c.evidence_a}" vs. Statement B: "${c.evidence_b}"`,
        kind: 'contradiction',
      });
    });

    analysis.unclear_requirements.forEach((u) => {
      items.push({
        id: `refine-unclear-${u.id}`,
        label: `Clarify "${u.term_or_phrase}" (${u.issue_type.replace(/_/g, ' ')})`,
        subtitle: u.clarification_needed || u.explanation,
        evidence: u.evidence,
        kind: 'unclear',
      });
    });

    return items;
  }, [analysis.contradictions, analysis.unclear_requirements]);

  const missingPrompts = useMemo(
    () =>
      analysis.missing_decisions.map((m) => ({
        id: `refine-missing-${m.id}`,
        area: m.area,
        priority: m.priority,
        description: m.description,
        whyItMatters: m.why_it_matters,
      })),
    [analysis.missing_decisions]
  );

  const answeredDraftCount = useMemo(
    () => Object.values(draftAnswers).filter((v) => v.trim().length > 0).length,
    [draftAnswers]
  );

  const hasOpenItems =
    sortedQuestions.length > 0 || unclearPrompts.length > 0 || missingPrompts.length > 0;

  return (
    <section id="refinement-workflow" className="scroll-mt-28 md:scroll-mt-24">
      <div className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-800/90 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-slate-100 flex items-center gap-2">
              <MessageSquareReply className="w-5 h-5 text-indigo-400 shrink-0" />
              <span>Interactive Requirement Refinement</span>
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-400">
              Answer client clarification questions or resolve unclear and missing items directly.
              Review all changes before accepting the updated brief.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 shrink-0">
            <span className="font-mono tabular-nums text-indigo-300">
              {answeredDraftCount} draft {answeredDraftCount === 1 ? 'answer' : 'answers'} ready
            </span>
            {appliedClarifications.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-emerald-400">
                  {appliedClarifications.length} applied
                </span>
              </>
            )}
          </div>
        </div>

        {/* Status Feedback Banners */}
        {refineSuccessMessage && (
          <div
            role="status"
            className="mx-4 sm:mx-6 mt-4 rounded-lg border border-emerald-500/35 bg-emerald-950/25 px-4 py-3 flex items-start gap-2.5 text-sm text-emerald-200"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">{refineSuccessMessage}</p>
          </div>
        )}

        {refineError && (
          <div
            role="alert"
            className="mx-4 sm:mx-6 mt-4 rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-sm text-rose-200"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium text-rose-100">Brief refinement could not be completed</p>
                <p className="text-rose-200/90 break-words">{refineError}</p>
              </div>
            </div>
            {answeredDraftCount > 0 && !isRefining && (
              <button
                type="button"
                onClick={onGenerateRefinedBrief}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 text-xs font-medium text-rose-100 px-3 py-2 min-h-[38px] whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Try Again</span>
              </button>
            )}
          </div>
        )}

        {/* Segmented Workspace Tabs: Questions vs Unclear vs Missing */}
        <div className="px-3 sm:px-6 py-3 mt-4 border-y border-slate-800/90 bg-[#0E1525] overflow-x-auto">
          <div
            role="tablist"
            aria-label="Requirement refinement categories"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#0B101B] border border-slate-800"
          >
            {(
              [
                { id: 'questions', label: `Clarification Questions (${sortedQuestions.length})` },
                { id: 'unclear', label: `Unclear & Conflicts (${unclearPrompts.length})` },
                { id: 'missing', label: `Missing Decisions (${missingPrompts.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 min-h-[40px] sm:min-h-[36px] rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 ${
                  activeTab === tab.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 space-y-5">
          {!hasOpenItems ? (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/15 px-4 py-5 text-sm text-emerald-200 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-emerald-100">All open clarifications resolved</p>
                <p className="mt-1 text-emerald-200/80">
                  There are no remaining clarification questions, unclear statements, or missing
                  decisions. You can still edit any brief field inline or preview the PDF report.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* TAB 1: CLARIFICATION QUESTIONS */}
              {activeTab === 'questions' && (
                <div className="space-y-4">
                  {sortedQuestions.length === 0 ? (
                    <div className="rounded-lg border border-slate-800 bg-[#0D1422] px-4 py-5 text-sm text-slate-400">
                      No open clarification questions. Switch to Unclear or Missing Decisions tabs
                      to resolve remaining items.
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-800/70">
                      {sortedQuestions.map((q, idx) => {
                        const answerVal = draftAnswers[q.id] ?? '';
                        const hasDraft = answerVal.trim().length > 0;
                        const inputId = `refine-answer-${q.id}`;
                        return (
                          <li key={q.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-400">
                                <span className="font-mono tabular-nums text-slate-500">
                                  Q{String(idx + 1).padStart(2, '0')}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className={`font-medium ${PRIORITY_TEXT_CLASS[q.priority]}`}>
                                  {q.priority} priority
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="text-slate-300">{q.category}</span>
                              </div>
                              <span
                                className={`text-xs font-medium ${
                                  hasDraft ? 'text-emerald-400' : 'text-slate-500'
                                }`}
                              >
                                {hasDraft ? 'Answer drafted (editable)' : 'Unanswered · stays TBC'}
                              </span>
                            </div>

                            <label
                              htmlFor={inputId}
                              className="block text-sm sm:text-base font-medium text-slate-100 leading-relaxed"
                            >
                              {q.question}
                            </label>
                            {q.reason && (
                              <p className="text-xs text-slate-400 leading-relaxed">
                                Context: {q.reason}
                              </p>
                            )}

                            <div className="space-y-1.5">
                              <textarea
                                id={inputId}
                                rows={2}
                                maxLength={4000}
                                disabled={isRefining}
                                value={answerVal}
                                onChange={(e) => onChangeAnswer(q.id, e.target.value)}
                                placeholder="Enter the client's confirmed answer (leave blank to keep this item 'To be confirmed')..."
                                className={`w-full rounded-lg border px-3.5 py-2.5 text-base sm:text-sm leading-relaxed resize-y transition-colors focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50 disabled:opacity-60 ${
                                  hasDraft
                                    ? 'border-emerald-500/40 bg-[#0B101B] text-slate-100'
                                    : 'border-slate-800 bg-[#0D1422] text-slate-100 placeholder:text-slate-500'
                                }`}
                              />
                              {hasDraft && (
                                <div className="flex justify-end">
                                  <button
                                    type="button"
                                    disabled={isRefining}
                                    onClick={() => onChangeAnswer(q.id, '')}
                                    className="text-xs text-slate-400 hover:text-rose-300 transition-colors cursor-pointer px-2 py-1"
                                  >
                                    Clear answer
                                  </button>
                                </div>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

              {/* TAB 2: UNCLEAR & CONTRADICTIONS (SEPARATE) */}
              {activeTab === 'unclear' && (
                <div className="space-y-4">
                  {unclearPrompts.length === 0 ? (
                    <div className="rounded-lg border border-slate-800 bg-[#0D1422] px-4 py-5 text-sm text-slate-400">
                      No unclear statements or contradictions currently open.
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-800/70">
                      {unclearPrompts.map((item, idx) => {
                        const answerVal = draftAnswers[item.id] ?? '';
                        const hasDraft = answerVal.trim().length > 0;
                        const inputId = `refine-answer-${item.id}`;
                        return (
                          <li key={item.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <AlertTriangle
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    item.kind === 'contradiction'
                                      ? 'text-rose-400'
                                      : 'text-amber-400'
                                  }`}
                                />
                                <span className="font-mono tabular-nums text-slate-400">
                                  {String(idx + 1).padStart(2, '0')}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span
                                  className={
                                    item.kind === 'contradiction'
                                      ? 'text-rose-300 font-medium'
                                      : 'text-amber-300 font-medium'
                                  }
                                >
                                  {item.kind === 'contradiction' ? 'Contradiction' : 'Unclear'}
                                </span>
                              </div>
                              <span
                                className={`text-xs font-medium ${
                                  hasDraft ? 'text-emerald-400' : 'text-slate-500'
                                }`}
                              >
                                {hasDraft ? 'Clarification drafted' : 'Unresolved'}
                              </span>
                            </div>

                            <label
                              htmlFor={inputId}
                              className="block text-sm sm:text-base font-medium text-slate-100 leading-relaxed"
                            >
                              {item.label}
                            </label>
                            <p className="text-xs text-slate-400 leading-relaxed">
                              {item.subtitle}
                            </p>

                            <textarea
                              id={inputId}
                              rows={2}
                              maxLength={4000}
                              disabled={isRefining}
                              value={answerVal}
                              onChange={(e) => onChangeAnswer(item.id, e.target.value)}
                              placeholder="Enter the confirmed clarification or decision..."
                              className={`w-full rounded-lg border px-3.5 py-2.5 text-base sm:text-sm leading-relaxed resize-y transition-colors focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50 disabled:opacity-60 ${
                                hasDraft
                                  ? 'border-emerald-500/40 bg-[#0B101B] text-slate-100'
                                  : 'border-slate-800 bg-[#0D1422] text-slate-100 placeholder:text-slate-500'
                              }`}
                            />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

              {/* TAB 3: MISSING DECISIONS (SEPARATE) */}
              {activeTab === 'missing' && (
                <div className="space-y-4">
                  {missingPrompts.length === 0 ? (
                    <div className="rounded-lg border border-slate-800 bg-[#0D1422] px-4 py-5 text-sm text-slate-400">
                      No missing decisions currently open.
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-800/70">
                      {missingPrompts.map((item, idx) => {
                        const answerVal = draftAnswers[item.id] ?? '';
                        const hasDraft = answerVal.trim().length > 0;
                        const inputId = `refine-answer-${item.id}`;
                        return (
                          <li key={item.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-400">
                                <HelpCircle className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                                <span className="font-mono tabular-nums text-indigo-400">
                                  {String(idx + 1).padStart(2, '0')}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className={`font-medium ${PRIORITY_TEXT_CLASS[item.priority]}`}>
                                  {item.priority} priority
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="text-slate-200 font-medium">{item.area}</span>
                              </div>
                              <span
                                className={`text-xs font-medium ${
                                  hasDraft ? 'text-emerald-400' : 'text-slate-500'
                                }`}
                              >
                                {hasDraft ? 'Decision drafted' : 'Missing · stays TBC'}
                              </span>
                            </div>

                            <label
                              htmlFor={inputId}
                              className="block text-sm sm:text-base font-medium text-slate-100 leading-relaxed"
                            >
                              {item.description}
                            </label>
                            <p className="text-xs text-slate-400 leading-relaxed">
                              Impact: {item.whyItMatters}
                            </p>

                            <textarea
                              id={inputId}
                              rows={2}
                              maxLength={4000}
                              disabled={isRefining}
                              value={answerVal}
                              onChange={(e) => onChangeAnswer(item.id, e.target.value)}
                              placeholder={`Provide confirmed ${item.area.toLowerCase()} details...`}
                              className={`w-full rounded-lg border px-3.5 py-2.5 text-base sm:text-sm leading-relaxed resize-y transition-colors focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50 disabled:opacity-60 ${
                                hasDraft
                                  ? 'border-emerald-500/40 bg-[#0B101B] text-slate-100'
                                  : 'border-slate-800 bg-[#0D1422] text-slate-100 placeholder:text-slate-500'
                              }`}
                            />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

              {/* Action Bar */}
              <div className="pt-4 border-t border-slate-800/90 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <p className="text-xs text-slate-400 leading-relaxed">
                  Original client request ({originalRequest.length.toLocaleString()} chars) stays
                  preserved. Unanswered requirements remain marked “To be confirmed”.
                </p>

                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
                  {answeredDraftCount > 0 && (
                    <button
                      type="button"
                      disabled={isRefining}
                      onClick={onClearDrafts}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium text-slate-300 border border-slate-700/80 hover:bg-slate-800/70 hover:text-white transition-colors whitespace-nowrap min-h-[44px] sm:min-h-[40px] px-4 py-2 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                      <span>Clear Drafts</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={answeredDraftCount === 0 || isRefining}
                    onClick={onGenerateRefinedBrief}
                    className="inline-flex items-center justify-center gap-2 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 transition-colors whitespace-nowrap min-h-[44px] sm:min-h-[40px] px-5 py-2 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                  >
                    {isRefining ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>Regenerating Brief...</span>
                      </>
                    ) : (
                      <>
                        <span>
                          Review Updated Brief ({answeredDraftCount})
                        </span>
                        <ArrowRight className="w-4 h-4 shrink-0" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Applied Clarifications Traceability History */}
          {appliedClarifications.length > 0 && (
            <div className="pt-4 border-t border-slate-800/90">
              <button
                type="button"
                onClick={() => setShowHistory((prev) => !prev)}
                className="w-full flex items-center justify-between gap-2 text-xs font-medium text-slate-300 hover:text-white py-1.5 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <History className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    Applied Clarification Traceability Log ({appliedClarifications.length})
                  </span>
                </span>
                {showHistory ? (
                  <ChevronUp className="w-4 h-4 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 shrink-0" />
                )}
              </button>

              {showHistory && (
                <ul className="mt-3 space-y-2.5">
                  {appliedClarifications.map((entry, idx) => (
                    <li
                      key={`${entry.question_id}-${idx}`}
                      className="rounded-lg border border-slate-800 bg-[#0D1422] px-3.5 py-2.5 space-y-1 text-xs"
                    >
                      <p className="text-slate-400">
                        <span className="font-mono text-indigo-400">
                          #{String(idx + 1).padStart(2, '0')}
                        </span>{' '}
                        · {entry.question}
                      </p>
                      <p className="text-emerald-200 font-mono break-words [overflow-wrap:anywhere]">
                        “{entry.answer}”
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
