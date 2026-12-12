import {
  ArrowRight,
  CheckCircle2,
  Edit3,
  FileDiff,
  Quote,
  X,
} from 'lucide-react';
import { useEffect, useMemo } from 'react';
import type { AnalysisResult, ClarificationAnswer } from '../types/brief';
import { computeRefinementDiff } from '../utils/refinementDiff';

interface RefinementReviewModalProps {
  currentAnalysis: AnalysisResult;
  proposedAnalysis: AnalysisResult;
  submittedClarifications: ClarificationAnswer[];
  onAccept: () => void;
  onEditAnswers: () => void;
  onDiscard: () => void;
}

export function RefinementReviewModal({
  currentAnalysis,
  proposedAnalysis,
  submittedClarifications,
  onAccept,
  onEditAnswers,
  onDiscard,
}: RefinementReviewModalProps) {
  const diff = useMemo(
    () => computeRefinementDiff(currentAnalysis, proposedAnalysis),
    [currentAnalysis, proposedAnalysis]
  );

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onEditAnswers();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onEditAnswers]);

  const deltaLabel =
    diff.completenessDelta > 0
      ? `+${diff.completenessDelta} pts`
      : diff.completenessDelta < 0
        ? `${diff.completenessDelta} pts`
        : 'No change';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="refinement-review-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-6 overflow-y-auto"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-xl border border-slate-700/90 bg-[#111827] text-slate-100 shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-800 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="refinement-review-title"
              className="text-base sm:text-lg font-semibold text-slate-100 flex items-center gap-2"
            >
              <FileDiff className="w-5 h-5 text-indigo-400 shrink-0" />
              <span>Review Proposed Brief Updates</span>
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-400">
              Generated from the original request plus {submittedClarifications.length}{' '}
              clarification {submittedClarifications.length === 1 ? 'answer' : 'answers'}. Inspect
              changes before accepting.
            </p>
          </div>
          <button
            type="button"
            onClick={onEditAnswers}
            aria-label="Close review modal"
            className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Review Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {/* Completeness Delta Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-px bg-slate-800 rounded-lg border border-slate-800 overflow-hidden">
            <div className="bg-[#0D1422] px-4 py-3.5">
              <p className="text-xs text-slate-400">Completeness Score</p>
              <p className="mt-1 text-lg font-mono tabular-nums font-semibold text-slate-100 flex items-center gap-2">
                <span>{diff.completenessBefore.score}%</span>
                <ArrowRight className="w-4 h-4 text-slate-500" />
                <span className="text-emerald-400">{diff.completenessAfter.score}%</span>
                <span className="text-xs text-indigo-300 font-normal">({deltaLabel})</span>
              </p>
            </div>
            <div className="bg-[#0D1422] px-4 py-3.5">
              <p className="text-xs text-slate-400">Resolved Items</p>
              <p className="mt-1 text-sm font-mono tabular-nums text-slate-200">
                {diff.resolvedUnclearCount} unclear · {diff.resolvedContradictionsCount} conflicts ·{' '}
                {diff.resolvedMissingCount} missing
              </p>
            </div>
            <div className="bg-[#0D1422] px-4 py-3.5">
              <p className="text-xs text-slate-400">Remaining Open</p>
              <p className="mt-1 text-sm font-mono tabular-nums text-slate-300">
                {diff.remainingUnclearCount} unclear · {diff.remainingContradictionsCount} conflicts
                · {diff.remainingMissingCount} missing
              </p>
            </div>
          </div>

          {!diff.hasChanges && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 px-4 py-3 text-sm text-amber-200">
              Your submitted answers did not contain enough concrete detail to change confirmed
              brief fields (for example, tentative or unspecific replies stay classified as
              Unclear). You can edit your answers for more specific details.
            </div>
          )}

          {/* 1. Brief Field Updates */}
          {diff.briefFieldChanges.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-100">
                Project Brief Field Changes ({diff.briefFieldChanges.length})
              </h3>
              <ul className="space-y-3">
                {diff.briefFieldChanges.map((change) => (
                  <li
                    key={change.field}
                    className="rounded-lg border border-slate-800 bg-[#0D1422] p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className="font-semibold text-slate-200">{change.label}</span>
                      {change.resolvedFromTbc && (
                        <>
                          <span aria-hidden="true" className="text-slate-600">
                            ·
                          </span>
                          <span className="text-emerald-400 font-medium">
                            Resolved from “To be confirmed”
                          </span>
                        </>
                      )}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs sm:text-sm">
                      <div className="rounded-md border border-slate-800/80 bg-[#0B101B] px-3 py-2">
                        <span className="block text-[11px] text-slate-500 mb-0.5">Before</span>
                        <p className="text-slate-400 break-words">{change.before}</p>
                      </div>
                      <div className="rounded-md border border-emerald-500/30 bg-emerald-950/15 px-3 py-2">
                        <span className="block text-[11px] text-emerald-400 mb-0.5">After</span>
                        <p className="text-slate-100 break-words">{change.after}</p>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 2. Newly Confirmed Requirements */}
          {diff.newlyConfirmedRequirements.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-100">
                Newly Confirmed Requirements ({diff.newlyConfirmedRequirements.length})
              </h3>
              <ul className="space-y-2.5">
                {diff.newlyConfirmedRequirements.map((req) => (
                  <li
                    key={req.id}
                    className="rounded-lg border border-emerald-500/25 bg-emerald-950/10 p-3.5 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                      <span className="text-emerald-300 font-medium">{req.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-indigo-300">
                        {req.source === 'clarification'
                          ? 'Confirmed via clarification'
                          : 'Original request'}
                      </span>
                    </div>
                    <p className="text-sm text-slate-100">{req.requirement}</p>
                    <p className="text-xs font-mono text-slate-400 flex items-start gap-1.5 break-words">
                      <Quote className="w-3 h-3 shrink-0 mt-0.5 text-slate-500" />
                      <span>“{req.evidence}”</span>
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 3. Deliverables Updates */}
          {(diff.addedDeliverables.length > 0 || diff.addedFeatures.length > 0) && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-100">
                Scope &amp; Deliverables Additions
              </h3>
              <div className="rounded-lg border border-slate-800 bg-[#0D1422] p-3.5 space-y-3 text-sm">
                {diff.addedFeatures.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-slate-400 mb-1.5">
                      New Confirmed Features ({diff.addedFeatures.length})
                    </p>
                    <ul className="list-disc list-inside space-y-1 text-slate-200">
                      {diff.addedFeatures.map((feat, i) => (
                        <li key={i}>{feat}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {diff.addedDeliverables.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-slate-400 mb-1.5">
                      New Deliverables ({diff.addedDeliverables.length})
                    </p>
                    <ul className="space-y-1.5">
                      {diff.addedDeliverables.map((del) => (
                        <li key={del.id} className="text-slate-200">
                          <span className="font-medium">{del.title}</span>
                          {del.details ? (
                            <span className="text-slate-400"> — {del.details}</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Modal Footer */}
        <div className="px-4 sm:px-6 py-4 border-t border-slate-800 bg-[#0E1525] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onDiscard}
            className="inline-flex items-center justify-center rounded-lg text-sm font-medium text-slate-400 hover:text-rose-300 hover:bg-slate-800/70 transition-colors min-h-[44px] sm:min-h-[40px] px-4 py-2 cursor-pointer"
          >
            Discard Changes
          </button>

          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5">
            <button
              type="button"
              onClick={onEditAnswers}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium text-slate-200 border border-slate-700 bg-[#161F31] hover:bg-[#1C273D] transition-colors whitespace-nowrap min-h-[44px] sm:min-h-[40px] px-4 py-2 cursor-pointer"
            >
              <Edit3 className="w-4 h-4 shrink-0" />
              <span>Edit Answers</span>
            </button>

            <button
              type="button"
              onClick={onAccept}
              className="inline-flex items-center justify-center gap-2 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-500 transition-colors whitespace-nowrap min-h-[44px] sm:min-h-[40px] px-5 py-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Accept Updated Brief</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
