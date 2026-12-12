import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  ClipboardCheck,
  FileDown,
} from 'lucide-react';
import { useState } from 'react';
import type { CompletenessAssessment, CompletenessStatus } from '../types/brief';

interface CompletenessCardProps {
  assessment: CompletenessAssessment;
  onOpenPdfPreview: () => void;
}

const STATUS_STYLES: Record<
  CompletenessStatus,
  { text: string; bar: string; border: string }
> = {
  'Ready for Sign-off': {
    text: 'text-emerald-400',
    bar: 'bg-emerald-500',
    border: 'border-emerald-500/35',
  },
  'Nearly Ready': {
    text: 'text-indigo-300',
    bar: 'bg-indigo-500',
    border: 'border-indigo-500/35',
  },
  'Needs Clarification': {
    text: 'text-amber-400',
    bar: 'bg-amber-500',
    border: 'border-amber-500/35',
  },
  Incomplete: {
    text: 'text-rose-400',
    bar: 'bg-rose-500',
    border: 'border-rose-500/35',
  },
};

export function CompletenessCard({
  assessment,
  onOpenPdfPreview,
}: CompletenessCardProps) {
  const [showCriteria, setShowCriteria] = useState(false);
  const style = STATUS_STYLES[assessment.status];

  return (
    <section
      id="completeness-assessment"
      aria-label="Project brief completeness assessment"
      className="scroll-mt-28 md:scroll-mt-24"
    >
      <div className={`rounded-xl border ${style.border} bg-[#111827] overflow-hidden`}>
        {/* Header Row */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-800/90 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-slate-100 flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-indigo-400 shrink-0" />
              <span>Completeness Assessment</span>
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-400">
              Scored strictly from verified, confirmed project information—unconfirmed placeholders
              never add credit.
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenPdfPreview}
            className="inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium bg-[#161F31] text-slate-100 border border-slate-700/80 hover:bg-[#1C273D] hover:text-white transition-colors whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[40px] px-4 py-2 cursor-pointer self-start sm:self-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
          >
            <FileDown className="w-4 h-4 text-indigo-400 shrink-0" />
            <span>Preview &amp; Export PDF</span>
          </button>
        </div>

        {/* Score & Progress Strip */}
        <div className="p-4 sm:p-6 space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
            <div className="lg:col-span-5 space-y-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-2.5">
                  <span className="text-3xl sm:text-4xl font-bold font-mono tabular-nums text-slate-100">
                    {assessment.score}%
                  </span>
                  <span className={`text-sm font-semibold ${style.text}`}>
                    {assessment.status}
                  </span>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-400">
                  {assessment.confirmed_criteria_count}/{assessment.total_criteria_count} areas
                </span>
              </div>

              <div
                role="progressbar"
                aria-valuenow={assessment.score}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Brief completeness score"
                className="h-2 w-full rounded-full bg-slate-800 overflow-hidden"
              >
                <div
                  className={`h-full rounded-full transition-all duration-300 ${style.bar}`}
                  style={{ width: `${assessment.score}%` }}
                />
              </div>

              <p className="text-xs text-slate-400 font-mono tabular-nums">
                {assessment.unresolved_unclear_count} unclear ·{' '}
                {assessment.unresolved_contradictions_count} conflicts ·{' '}
                {assessment.unresolved_missing_count} missing ·{' '}
                {assessment.critical_unanswered_questions.length} critical questions
              </p>
            </div>

            {/* Why Incomplete Explanation */}
            <div className="lg:col-span-7 rounded-lg border border-slate-800 bg-[#0D1422] px-4 py-3.5 space-y-2">
              {assessment.incomplete_reasons.length === 0 ? (
                <div className="flex items-start gap-2.5 text-sm text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <p>
                    All key brief sections are confirmed with zero unresolved contradictions or
                    high-priority open questions.
                  </p>
                </div>
              ) : (
                <>
                  <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>Why this brief is not yet complete</span>
                  </p>
                  <ul className="space-y-1.5 text-xs sm:text-sm text-slate-300 leading-relaxed">
                    {assessment.incomplete_reasons.map((reason, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="text-slate-500 select-none">–</span>
                        <span>{reason}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>

          {/* Critical Unanswered Questions Highlight */}
          {assessment.critical_unanswered_questions.length > 0 && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-950/15 px-4 py-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-rose-300">
                  Critical Unanswered Questions ({assessment.critical_unanswered_questions.length})
                </p>
                <a
                  href="#refinement-workflow"
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-300 hover:text-indigo-200 transition-colors"
                >
                  <span>Answer in Refinement</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
              </div>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-200">
                {assessment.critical_unanswered_questions.slice(0, 4).map((q) => (
                  <li key={q.id} className="flex items-start gap-2">
                    <span className="font-mono text-xs text-rose-400 shrink-0 mt-0.5">
                      [{q.category}]
                    </span>
                    <span className="break-words">{q.question}</span>
                  </li>
                ))}
                {assessment.critical_unanswered_questions.length > 4 && (
                  <li className="text-xs text-slate-400">
                    +{assessment.critical_unanswered_questions.length - 4} more high-priority
                    questions below.
                  </li>
                )}
              </ul>
            </div>
          )}

          {/* Collapsible Criteria Breakdown */}
          <div className="pt-3 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => setShowCriteria((prev) => !prev)}
              className="w-full flex items-center justify-between gap-2 text-xs font-medium text-slate-300 hover:text-white py-1 cursor-pointer"
            >
              <span>
                {showCriteria ? 'Hide' : 'View'} 10-point readiness criteria breakdown
              </span>
              {showCriteria ? (
                <ChevronUp className="w-4 h-4 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 shrink-0" />
              )}
            </button>

            {showCriteria && (
              <ul className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {assessment.criteria.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-lg border border-slate-800 bg-[#0D1422] px-3.5 py-2.5 flex items-start gap-2.5 text-xs"
                  >
                    {item.confirmed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <CircleDashed className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-medium ${
                            item.confirmed ? 'text-slate-100' : 'text-slate-300'
                          }`}
                        >
                          {item.label}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 shrink-0">
                          {item.confirmed ? `+${item.weight}` : `0/${item.weight}`}
                        </span>
                      </div>
                      <p className="text-slate-400 leading-relaxed">{item.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
