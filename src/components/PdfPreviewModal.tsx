import { AlertCircle, Check, Download, FileText, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { AnalysisResult, ClarificationAnswer } from '../types/brief';
import { isConfirmedBriefValue } from '../utils/completeness';
import { buildPdfReportModel, downloadProjectBriefPdf } from '../utils/pdfExport';

interface PdfPreviewModalProps {
  analysis: AnalysisResult;
  appliedClarifications: ClarificationAnswer[];
  onClose: () => void;
}

export function PdfPreviewModal({
  analysis,
  appliedClarifications,
  onClose,
}: PdfPreviewModalProps) {
  const [downloadState, setDownloadState] = useState<'idle' | 'downloaded' | 'error'>('idle');
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const generatedAt = useMemo(() => new Date().toISOString(), []);
  const model = useMemo(
    () =>
      buildPdfReportModel(analysis, {
        generatedAt,
        appliedClarifications,
      }),
    [analysis, appliedClarifications, generatedAt]
  );

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const handleDownload = () => {
    try {
      setDownloadError(null);
      downloadProjectBriefPdf(analysis, {
        generatedAt,
        appliedClarifications,
      });
      setDownloadState('downloaded');
      window.setTimeout(() => setDownloadState('idle'), 2400);
    } catch {
      setDownloadState('error');
      setDownloadError('Could not generate the PDF file in this browser. Please try again.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdf-preview-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2 sm:p-6 overflow-y-auto"
    >
      <div className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-xl border border-slate-700/90 bg-[#111827] text-slate-100 shadow-2xl overflow-hidden">
        {/* Modal Top Toolbar */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-[#0E1525]">
          <div className="min-w-0">
            <h2
              id="pdf-preview-modal-title"
              className="text-sm sm:text-base font-semibold text-slate-100 flex items-center gap-2 truncate"
            >
              <FileText className="w-4 h-4 text-indigo-400 shrink-0" />
              <span className="truncate">Project Brief Report Preview</span>
            </h2>
            <p className="text-xs text-slate-400">
              Generated {model.generatedDateDisplay} · Completeness {model.completeness.score}% (
              {model.completeness.status})
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownload}
              className={`inline-flex items-center justify-center gap-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap min-h-[40px] px-3.5 sm:px-4 py-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 ${
                downloadState === 'downloaded'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-indigo-600 text-white hover:bg-indigo-500'
              }`}
            >
              {downloadState === 'downloaded' ? (
                <>
                  <Check className="w-4 h-4 shrink-0" />
                  <span>PDF Downloaded</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Download PDF</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close PDF preview"
              className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {downloadError && (
          <div
            role="alert"
            className="mx-4 sm:mx-6 mt-3 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3.5 py-2.5 flex items-center gap-2 text-xs text-rose-200"
          >
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{downloadError}</span>
          </div>
        )}

        {/* Scrollable Print-Style Document Sheet */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-6 bg-[#0B101B]">
          <article className="mx-auto max-w-[760px] rounded-lg bg-white text-slate-900 shadow-lg overflow-hidden border border-slate-200">
            {/* Document Cover Header */}
            <header className="bg-slate-900 text-white px-5 sm:px-8 py-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <p className="text-[11px] font-semibold tracking-wider text-indigo-300">
                  BRIEFREADY · EVIDENCE-BASED PROJECT BRIEF
                </p>
                <h1 className="text-xl sm:text-2xl font-bold text-white leading-tight break-words">
                  {model.projectTitle}
                </h1>
              </div>
              <div className="text-xs sm:text-right shrink-0 space-y-0.5 text-slate-300">
                <p>Generated {model.generatedDateDisplay}</p>
                <p className="font-mono tabular-nums text-white font-semibold">
                  Completeness: {model.completeness.score}% · {model.completeness.status}
                </p>
              </div>
            </header>

            <div className="px-5 sm:px-8 py-6 sm:py-8 space-y-7 text-sm leading-relaxed">
              {/* 01. Summary & Objectives */}
              <section className="space-y-3">
                <div className="border-b border-slate-200 pb-1.5">
                  <p className="text-[11px] font-semibold text-indigo-700">01. Executive Overview</p>
                  <h2 className="text-base font-bold text-slate-900">
                    Project Summary &amp; Objectives
                  </h2>
                </div>
                <p
                  className={
                    isConfirmedBriefValue(model.projectSummary)
                      ? 'text-slate-700'
                      : 'text-amber-700 italic'
                  }
                >
                  {model.projectSummary}
                </p>

                <div className="pt-1">
                  <h3 className="text-xs font-semibold text-slate-900 mb-1.5">
                    Confirmed Project Objectives
                  </h3>
                  {model.projectObjectives.length === 0 ? (
                    <p className="text-xs text-amber-700 italic">
                      To be confirmed — no explicit project objectives were stated in verified
                      client input.
                    </p>
                  ) : (
                    <ol className="list-decimal list-inside space-y-1 text-slate-700">
                      {model.projectObjectives.map((obj, idx) => (
                        <li key={idx}>{obj}</li>
                      ))}
                    </ol>
                  )}
                </div>
              </section>

              {/* 02. Completeness Assessment */}
              <section className="space-y-3">
                <div className="border-b border-slate-200 pb-1.5">
                  <p className="text-[11px] font-semibold text-indigo-700">
                    02. Readiness Evaluation
                  </p>
                  <h2 className="text-base font-bold text-slate-900">Completeness Assessment</h2>
                </div>

                <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2.5 text-xs sm:text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-slate-900">
                    <span className="font-mono tabular-nums">
                      Score: {model.completeness.score}/100 · {model.completeness.status}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600">
                      {model.completeness.confirmed_criteria_count}/
                      {model.completeness.total_criteria_count} core areas confirmed
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 font-mono tabular-nums">
                    Open items: {model.completeness.unresolved_unclear_count} unclear ·{' '}
                    {model.completeness.unresolved_contradictions_count} contradictions ·{' '}
                    {model.completeness.unresolved_missing_count} missing decisions ·{' '}
                    {model.completeness.critical_unanswered_questions.length} critical questions
                  </p>

                  {model.completeness.incomplete_reasons.length > 0 ? (
                    <div className="pt-1 space-y-1">
                      <p className="text-xs font-semibold text-rose-700">
                        Why this brief is incomplete:
                      </p>
                      <ul className="list-disc list-inside space-y-1 text-xs text-slate-700">
                        {model.completeness.incomplete_reasons.map((reason, idx) => (
                          <li key={idx}>{reason}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <p className="text-xs font-medium text-emerald-700">
                      All core brief criteria are confirmed with no active contradictions or
                      high-priority blockers.
                    </p>
                  )}

                  {model.completeness.critical_unanswered_questions.length > 0 && (
                    <div className="pt-1 space-y-1">
                      <p className="text-xs font-semibold text-slate-900">
                        Critical Unanswered Questions (High Priority):
                      </p>
                      <ul className="list-disc list-inside space-y-1 text-xs text-rose-700">
                        {model.completeness.critical_unanswered_questions.map((q) => (
                          <li key={q.id}>
                            [{q.category}] {q.question}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </section>

              {/* 03. Confirmed Requirements */}
              <section className="space-y-3">
                <div className="border-b border-slate-200 pb-1.5">
                  <p className="text-[11px] font-semibold text-indigo-700">03. Verified Evidence</p>
                  <h2 className="text-base font-bold text-slate-900">
                    Confirmed Requirements ({model.confirmedRequirements.length})
                  </h2>
                </div>

                {model.confirmedRequirements.length === 0 ? (
                  <p className="text-xs text-amber-700 italic">
                    No explicitly confirmed requirements were verified in the current input.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {model.confirmedRequirements.map((req, idx) => (
                      <li key={req.id} className="space-y-0.5">
                        <p className="font-medium text-slate-900">
                          <span className="font-mono text-xs text-emerald-700 mr-1.5">
                            {String(idx + 1).padStart(2, '0')}.
                          </span>
                          <span className="text-xs text-slate-500 mr-1.5">
                            [{req.category} ·{' '}
                            {req.source === 'clarification'
                              ? 'Clarification'
                              : 'Original Request'}
                            ]
                          </span>
                          {req.requirement}
                        </p>
                        <p className="text-xs font-mono text-slate-600 pl-6 break-words">
                          Evidence: “{req.evidence}”
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* 04. Unclear, Contradictory & Missing Requirements */}
              <section className="space-y-4">
                <div className="border-b border-slate-200 pb-1.5">
                  <p className="text-[11px] font-semibold text-indigo-700">
                    04. Gaps &amp; Risk Register
                  </p>
                  <h2 className="text-base font-bold text-slate-900">
                    Unclear Requirements, Contradictions &amp; Missing Decisions
                  </h2>
                </div>

                {model.contradictions.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-rose-700">
                      Contradictory Requirements ({model.contradictions.length})
                    </h3>
                    <ul className="space-y-2.5 text-xs">
                      {model.contradictions.map((c, idx) => (
                        <li
                          key={c.id}
                          className="rounded border border-rose-200 bg-rose-50/60 p-3 space-y-1"
                        >
                          <p className="font-semibold text-slate-900">
                            {idx + 1}. {c.description}
                          </p>
                          <p className="font-mono text-slate-600">Statement A: “{c.evidence_a}”</p>
                          <p className="font-mono text-slate-600">Statement B: “{c.evidence_b}”</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-amber-700">
                    Unclear &amp; Ambiguous Statements ({model.unclearRequirements.length})
                  </h3>
                  {model.unclearRequirements.length === 0 ? (
                    <p className="text-xs text-slate-500">None currently open.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {model.unclearRequirements.map((u, idx) => (
                        <li key={u.id} className="space-y-0.5">
                          <p className="text-slate-900">
                            <span className="font-semibold">
                              {idx + 1}. “{u.term_or_phrase}”
                            </span>{' '}
                            <span className="text-amber-700">
                              ({u.issue_type.replace(/_/g, ' ')})
                            </span>{' '}
                            — {u.explanation}
                          </p>
                          <p className="font-mono text-slate-600 pl-4">Evidence: “{u.evidence}”</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-indigo-700">
                    Missing Decisions ({model.missingDecisions.length})
                  </h3>
                  {model.missingDecisions.length === 0 ? (
                    <p className="text-xs text-slate-500">None currently open.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {model.missingDecisions.map((m, idx) => (
                        <li key={m.id}>
                          <p className="font-medium text-slate-900">
                            {idx + 1}. [{m.priority} Priority · {m.area}] {m.description}
                          </p>
                          <p className="text-slate-600 pl-4">Impact: {m.why_it_matters}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>

              {/* 05. Confirmed Project Scope */}
              <section className="space-y-3">
                <div className="border-b border-slate-200 pb-1.5">
                  <p className="text-[11px] font-semibold text-indigo-700">
                    05. Project Scope (Confirmed Only)
                  </p>
                  <h2 className="text-base font-bold text-slate-900">Scope Specification</h2>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-xs sm:text-sm">
                  {model.confirmedScopeFields.map((field) => (
                    <div key={field.label} className="space-y-0.5">
                      <dt className="text-xs font-semibold text-slate-900">{field.label}</dt>
                      <dd
                        className={
                          field.confirmed ? 'text-slate-700' : 'text-amber-700 italic'
                        }
                      >
                        {field.value}
                      </dd>
                    </div>
                  ))}
                </dl>

                <div className="pt-1">
                  <h3 className="text-xs font-semibold text-slate-900 mb-1">
                    Confirmed Features ({model.confirmedFeatures.length})
                  </h3>
                  {model.confirmedFeatures.length === 0 ? (
                    <p className="text-xs text-amber-700 italic">
                      To be confirmed — no features explicitly confirmed yet.
                    </p>
                  ) : (
                    <ul className="list-disc list-inside space-y-1 text-slate-700 text-xs sm:text-sm">
                      {model.confirmedFeatures.map((feat, idx) => (
                        <li key={idx}>{feat}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>

              {/* 06. Deliverables Checklist */}
              <section className="space-y-3">
                <div className="border-b border-slate-200 pb-1.5">
                  <p className="text-[11px] font-semibold text-indigo-700">06. Deliverables</p>
                  <h2 className="text-base font-bold text-slate-900">
                    Deliverables Checklist ({model.deliverablesChecklist.length})
                  </h2>
                </div>

                {model.deliverablesChecklist.length === 0 ? (
                  <p className="text-xs text-amber-700 italic">
                    No confirmed deliverables yet. Confirm core scope before committing.
                  </p>
                ) : (
                  <ul className="space-y-2.5 text-xs sm:text-sm">
                    {model.deliverablesChecklist.map((del) => (
                      <li key={del.id} className="space-y-0.5">
                        <p className="font-medium text-slate-900">
                          <span className="font-mono text-slate-500 mr-2">
                            {del.checked ? '[x]' : '[ ]'}
                          </span>
                          {del.title}
                          {del.details.trim() ? (
                            <span className="font-normal text-slate-600">
                              {' '}
                              — {del.details.trim()}
                            </span>
                          ) : null}
                        </p>
                        <p className="text-xs font-mono text-slate-500 pl-7">
                          {del.evidence.trim()
                            ? `Evidence: "${del.evidence.trim()}"`
                            : 'Source: Manual entry during review'}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* 07. Prioritized Client Questions */}
              <section className="space-y-3">
                <div className="border-b border-slate-200 pb-1.5">
                  <p className="text-[11px] font-semibold text-indigo-700">07. Client Follow-up</p>
                  <h2 className="text-base font-bold text-slate-900">
                    Prioritized Client Clarification Questions ({model.prioritizedQuestions.length})
                  </h2>
                </div>

                {model.prioritizedQuestions.length === 0 ? (
                  <p className="text-xs text-emerald-700">No open client questions.</p>
                ) : (
                  <ol className="space-y-2.5 text-xs sm:text-sm">
                    {model.prioritizedQuestions.map((q, idx) => (
                      <li key={q.id} className="space-y-0.5">
                        <p className="font-medium text-slate-900">
                          <span className="font-mono text-xs mr-1.5">{idx + 1}.</span>
                          <span
                            className={`text-xs mr-1.5 ${
                              q.priority === 'High'
                                ? 'text-rose-700 font-semibold'
                                : q.priority === 'Medium'
                                  ? 'text-amber-700'
                                  : 'text-slate-500'
                            }`}
                          >
                            [{q.priority} · {q.category}]
                          </span>
                          {q.question}
                        </p>
                        {q.reason.trim() && (
                          <p className="text-xs text-slate-600 pl-5">Context: {q.reason}</p>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>

            <footer className="border-t border-slate-200 bg-slate-50 px-5 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>BriefReady · Evidence-Based Project Brief Report</span>
              <span>Generated {model.generatedDateDisplay}</span>
            </footer>
          </article>
        </div>
      </div>
    </div>
  );
}
