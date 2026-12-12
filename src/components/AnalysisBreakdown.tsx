import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  Info,
  Quote,
  ShieldCheck,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AnalysisResult, EvidenceSpan, UnclearIssueType } from '../types/brief';
import {
  formatConfirmedSection,
  formatMissingSection,
  formatUnclearSection,
} from '../utils/formatters';
import { CopyButton } from './CopyButton';

interface AnalysisBreakdownProps {
  analysis: AnalysisResult;
  originalRequest?: string;
}

type FindingsTab = 'all' | 'confirmed' | 'unclear' | 'missing';

const ISSUE_TYPE_LABELS: Record<UnclearIssueType, string> = {
  vague: 'Vague wording',
  ambiguous: 'Ambiguous statement',
  contradictory: 'Conflicting detail',
  needs_clarification: 'Needs clarification',
  unsupported_assumption: 'Unsupported assumption',
};

const PRIORITY_TEXT_CLASS: Record<string, string> = {
  High: 'text-rose-400',
  Medium: 'text-amber-400',
  Low: 'text-slate-400',
};

function normalizeQuote(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function renderSourceContextExcerpt(sourceText: string, span: EvidenceSpan) {
  const safeStart = Math.max(0, Math.min(span.start, sourceText.length));
  const safeEnd = Math.max(safeStart, Math.min(span.end, sourceText.length));
  const contextRadius = 70;
  const excerptStart = Math.max(0, safeStart - contextRadius);
  const excerptEnd = Math.min(sourceText.length, safeEnd + contextRadius);

  const prefix = sourceText.slice(excerptStart, safeStart);
  const match = sourceText.slice(safeStart, safeEnd);
  const suffix = sourceText.slice(safeEnd, excerptEnd);

  return (
    <p className="text-xs font-mono text-slate-400 leading-relaxed break-words [overflow-wrap:anywhere]">
      {excerptStart > 0 ? '…' : ''}
      <span>{prefix}</span>
      <mark className="bg-emerald-500/20 text-emerald-200 rounded px-0.5">{match}</mark>
      <span>{suffix}</span>
      {excerptEnd < sourceText.length ? '…' : ''}
    </p>
  );
}

export function AnalysisBreakdown({ analysis, originalRequest = '' }: AnalysisBreakdownProps) {
  const [activeTab, setActiveTab] = useState<FindingsTab>('all');
  const [expandedTraceIds, setExpandedTraceIds] = useState<Record<string, boolean>>({});

  // Avoid double-counting contradictions that also appear as 'contradictory' unclear items
  const deduplicatedUnclear = useMemo(() => {
    if (analysis.contradictions.length === 0) {
      return analysis.unclear_requirements;
    }
    const contradictionQuotes = analysis.contradictions.flatMap((c) => [
      normalizeQuote(c.evidence_a),
      normalizeQuote(c.evidence_b),
    ]);

    return analysis.unclear_requirements.filter((item) => {
      if (item.issue_type !== 'contradictory') return true;
      const ev = normalizeQuote(item.evidence);
      return !contradictionQuotes.some((cq) => cq && (cq.includes(ev) || ev.includes(cq)));
    });
  }, [analysis.unclear_requirements, analysis.contradictions]);

  const confirmedCount = analysis.confirmed_requirements.length;
  const unclearCount = deduplicatedUnclear.length;
  const contradictionCount = analysis.contradictions.length;
  const missingCount = analysis.missing_decisions.length;

  const showConfirmed = activeTab === 'all' || activeTab === 'confirmed';
  const showUnclear = activeTab === 'all' || activeTab === 'unclear';
  const showMissing = activeTab === 'all' || activeTab === 'missing';

  const toggleTrace = (id: string) => {
    setExpandedTraceIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const verification = analysis.verification_summary;

  return (
    <section id="analysis-breakdown" className="scroll-mt-28 md:scroll-mt-24 space-y-6">
      {/* Sufficiency & Deterministic Verification Notice */}
      <div
        className={`rounded-xl border px-4 sm:px-5 py-4 space-y-3 ${
          analysis.sufficient_detail
            ? 'border-slate-800 bg-[#111827]'
            : 'border-amber-500/40 bg-amber-950/20'
        }`}
      >
        <div className="flex items-start gap-3">
          {analysis.sufficient_detail ? (
            <Info className="w-5 h-5 text-indigo-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-semibold text-slate-100">
              {analysis.sufficient_detail
                ? 'Request Assessment'
                : 'Insufficient Detail to Scope Fully'}
            </p>
            <p className="text-sm text-slate-300 leading-relaxed break-words">
              {analysis.sufficiency_note}
            </p>
          </div>
        </div>

        {verification && (
          <div className="pt-3 border-t border-slate-800/80 flex flex-col gap-1.5 text-xs text-slate-400">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Deterministic Verification</span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-300">
                {verification.verified_evidence_count} quotes verified
              </span>
              {verification.reclassified_to_unclear_count > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-300 font-mono tabular-nums">
                    {verification.reclassified_to_unclear_count} reclassified to Unclear
                  </span>
                </>
              )}
              {verification.unsupported_assumptions_caught > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-300 font-mono tabular-nums">
                    {verification.unsupported_assumptions_caught} unsupported assumption
                    {verification.unsupported_assumptions_caught === 1 ? '' : 's'} blocked
                  </span>
                </>
              )}
              {verification.brief_fields_enforced_tbc > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-indigo-300 font-mono tabular-nums">
                    {verification.brief_fields_enforced_tbc} field
                    {verification.brief_fields_enforced_tbc === 1 ? '' : 's'} locked to TBC
                  </span>
                </>
              )}
            </div>
            {verification.notes.length > 0 && (
              <p className="text-slate-400 leading-relaxed">{verification.notes.join(' ')}</p>
            )}
          </div>
        )}
      </div>

      {/* Main Findings Container */}
      <div className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
        {/* Metrics Strip — uniform 1px grid lines across 2x2 mobile and 4x1 desktop */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-800/90 border-b border-slate-800/90">
          <div className="bg-[#111827] px-4 sm:px-5 py-3.5 sm:py-4 min-w-0">
            <p className="text-xs font-medium text-emerald-400">Confirmed</p>
            <p className="mt-1 text-2xl font-semibold text-slate-100 font-mono tabular-nums">
              {confirmedCount}
            </p>
          </div>
          <div className="bg-[#111827] px-4 sm:px-5 py-3.5 sm:py-4 min-w-0">
            <p className="text-xs font-medium text-amber-400">Unclear / Assumed</p>
            <p className="mt-1 text-2xl font-semibold text-slate-100 font-mono tabular-nums">
              {unclearCount}
            </p>
          </div>
          <div className="bg-[#111827] px-4 sm:px-5 py-3.5 sm:py-4 min-w-0">
            <p className="text-xs font-medium text-rose-400">Contradictions</p>
            <p className="mt-1 text-2xl font-semibold text-slate-100 font-mono tabular-nums">
              {contradictionCount}
            </p>
          </div>
          <div className="bg-[#111827] px-4 sm:px-5 py-3.5 sm:py-4 min-w-0">
            <p className="text-xs font-medium text-indigo-400">Missing Decisions</p>
            <p className="mt-1 text-2xl font-semibold text-slate-100 font-mono tabular-nums">
              {missingCount}
            </p>
          </div>
        </div>

        {/* Segmented Filter Bar */}
        <div className="px-3 sm:px-6 py-3 border-b border-slate-800/90 bg-[#0E1525] overflow-x-auto">
          <div
            role="tablist"
            aria-label="Filter requirement findings"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#0B101B] border border-slate-800"
          >
            {(
              [
                { id: 'all', label: 'All Findings' },
                { id: 'confirmed', label: `Confirmed (${confirmedCount})` },
                {
                  id: 'unclear',
                  label:
                    contradictionCount > 0
                      ? `Unclear (${unclearCount}) · Conflicts (${contradictionCount})`
                      : `Unclear (${unclearCount})`,
                },
                { id: 'missing', label: `Missing (${missingCount})` },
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

        <div className="divide-y divide-slate-800/90">
          {/* A. CONFIRMED REQUIREMENTS */}
          {showConfirmed && (
            <div className="p-4 sm:p-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
                <div className="min-w-0">
                  <h2 className="text-base sm:text-lg font-semibold text-slate-100 flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                    <span>Confirmed Requirements</span>
                  </h2>
                  <p className="mt-1 text-xs sm:text-sm text-slate-400">
                    Explicitly stated details verified verbatim against the client request or
                    clarification answers.
                  </p>
                </div>
                <div className="self-start sm:self-auto">
                  <CopyButton
                    text={formatConfirmedSection(analysis.confirmed_requirements)}
                    label="Copy Confirmed"
                    variant="secondary"
                  />
                </div>
              </div>

              {analysis.confirmed_requirements.length === 0 ? (
                <div className="rounded-lg border border-slate-800 bg-[#0D1422] px-4 py-5 text-sm text-slate-400">
                  No explicitly confirmed requirements were stated in this request. Review the
                  missing decisions and client questions below before committing to scope.
                </div>
              ) : (
                <ul className="divide-y divide-slate-800/70">
                  {analysis.confirmed_requirements.map((item, idx) => {
                    const isClarification = item.source === 'clarification';
                    const canTraceOriginal =
                      !isClarification &&
                      Boolean(originalRequest) &&
                      Boolean(item.evidence_span);
                    const isTraceOpen = Boolean(expandedTraceIds[item.id]);

                    return (
                      <li key={item.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                            <span className="font-mono tabular-nums text-emerald-400">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-emerald-300">Confirmed</span>
                            <span aria-hidden="true">·</span>
                            <span className="break-words">{item.category}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                isClarification ? 'text-indigo-300 font-medium' : 'text-slate-400'
                              }
                            >
                              {isClarification
                                ? 'From clarification answer'
                                : 'Original request'}
                            </span>
                          </div>

                          {canTraceOriginal && (
                            <button
                              type="button"
                              onClick={() => toggleTrace(item.id)}
                              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-100 transition-colors cursor-pointer min-h-[32px] px-2 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                            >
                              {isTraceOpen ? (
                                <EyeOff className="w-3.5 h-3.5 shrink-0" />
                              ) : (
                                <Eye className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span>{isTraceOpen ? 'Hide context' : 'Trace in source'}</span>
                            </button>
                          )}
                        </div>

                        <p className="text-sm sm:text-base text-slate-100 leading-relaxed break-words">
                          {item.requirement}
                        </p>

                        <div className="rounded-lg border border-slate-800/80 bg-[#0D1422] px-3 sm:px-3.5 py-2.5 space-y-2">
                          <div className="flex items-start gap-2.5">
                            <Quote className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-1" />
                            <div className="min-w-0 flex-1">
                              <span className="block text-[11px] font-medium text-slate-500 mb-0.5">
                                {isClarification
                                  ? 'Verified clarification evidence'
                                  : 'Original request evidence (verified verbatim)'}
                              </span>
                              <p className="text-xs sm:text-sm font-mono text-slate-300 leading-relaxed break-words [overflow-wrap:anywhere]">
                                “{item.evidence}”
                              </p>
                            </div>
                          </div>

                          {canTraceOriginal && isTraceOpen && item.evidence_span && (
                            <div className="pt-2 border-t border-slate-800/80">
                              <span className="block text-[11px] font-medium text-emerald-400/90 mb-1">
                                Source excerpt (chars {item.evidence_span.start}–
                                {item.evidence_span.end})
                              </span>
                              {renderSourceContextExcerpt(originalRequest, item.evidence_span)}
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

          {/* B. UNCLEAR REQUIREMENTS & CONTRADICTIONS */}
          {showUnclear && (
            <div className="p-4 sm:p-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
                <div className="min-w-0">
                  <h2 className="text-base sm:text-lg font-semibold text-slate-100 flex items-center gap-2">
                    <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
                    <span>Unclear Requirements, Assumptions &amp; Contradictions</span>
                  </h2>
                  <p className="mt-1 text-xs sm:text-sm text-slate-400">
                    Vague wording, unsupported assumptions, and conflicting statements that require
                    clarification before estimation.
                  </p>
                </div>
                <div className="self-start sm:self-auto">
                  <CopyButton
                    text={formatUnclearSection(deduplicatedUnclear, analysis.contradictions)}
                    label="Copy Unclear"
                    variant="secondary"
                  />
                </div>
              </div>

              {/* Contradictions Sub-list */}
              {analysis.contradictions.length > 0 && (
                <div className="mb-6 space-y-3">
                  <p className="text-xs font-semibold text-rose-400">
                    Conflicting Statements Detected ({analysis.contradictions.length})
                  </p>
                  <ul className="space-y-3">
                    {analysis.contradictions.map((contra, idx) => (
                      <li
                        key={contra.id}
                        className="rounded-lg border border-rose-500/30 bg-rose-950/15 p-3.5 sm:p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-xs text-rose-300">
                          <span className="font-mono tabular-nums">
                            Conflict {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>Contradictory requirement</span>
                        </div>
                        <p className="text-sm sm:text-base text-slate-100 leading-relaxed break-words">
                          {contra.description}
                        </p>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="rounded-md border border-slate-800/80 bg-[#0B101B] px-3 py-2.5 min-w-0">
                            <span className="block text-[11px] font-medium text-slate-500 mb-1">
                              Statement A (verbatim)
                            </span>
                            <p className="text-xs font-mono text-slate-300 leading-relaxed break-words [overflow-wrap:anywhere]">
                              “{contra.evidence_a}”
                            </p>
                          </div>
                          <div className="rounded-md border border-slate-800/80 bg-[#0B101B] px-3 py-2.5 min-w-0">
                            <span className="block text-[11px] font-medium text-slate-500 mb-1">
                              Statement B (verbatim)
                            </span>
                            <p className="text-xs font-mono text-slate-300 leading-relaxed break-words [overflow-wrap:anywhere]">
                              “{contra.evidence_b}”
                            </p>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {deduplicatedUnclear.length === 0 && analysis.contradictions.length === 0 ? (
                <div className="rounded-lg border border-slate-800 bg-[#0D1422] px-4 py-5 text-sm text-slate-400">
                  No vague, assumed, or contradictory phrasing is currently open.
                </div>
              ) : (
                <ul className="divide-y divide-slate-800/70">
                  {deduplicatedUnclear.map((item, idx) => (
                    <li key={item.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                        <span className="font-mono tabular-nums text-amber-400">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-amber-300">
                          {ISSUE_TYPE_LABELS[item.issue_type]}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-200 break-words [overflow-wrap:anywhere]">
                          “{item.term_or_phrase}”
                        </span>
                        {item.reclassified_from_confirmed && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-rose-300">
                              Auto-reclassified from Confirmed
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-sm sm:text-base text-slate-200 leading-relaxed break-words">
                        {item.explanation}
                      </p>
                      {item.clarification_needed && (
                        <p className="text-xs sm:text-sm text-indigo-300/90 leading-relaxed break-words">
                          Needed to confirm: {item.clarification_needed}
                        </p>
                      )}
                      <div className="rounded-lg border border-slate-800/80 bg-[#0D1422] px-3 sm:px-3.5 py-2.5 flex items-start gap-2.5">
                        <Quote className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-1" />
                        <div className="min-w-0 flex-1">
                          <span className="block text-[11px] font-medium text-slate-500 mb-0.5">
                            Original request evidence
                          </span>
                          <p className="text-xs sm:text-sm font-mono text-slate-300 leading-relaxed break-words [overflow-wrap:anywhere]">
                            “{item.evidence}”
                          </p>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* C. MISSING DECISIONS */}
          {showMissing && (
            <div className="p-4 sm:p-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
                <div className="min-w-0">
                  <h2 className="text-base sm:text-lg font-semibold text-slate-100 flex items-center gap-2">
                    <HelpCircle className="w-5 h-5 text-indigo-400 shrink-0" />
                    <span>Missing Decisions</span>
                  </h2>
                  <p className="mt-1 text-xs sm:text-sm text-slate-400">
                    Essential project details not mentioned anywhere in the client request.
                  </p>
                </div>
                <div className="self-start sm:self-auto">
                  <CopyButton
                    text={formatMissingSection(analysis.missing_decisions)}
                    label="Copy Missing"
                    variant="secondary"
                  />
                </div>
              </div>

              {analysis.missing_decisions.length === 0 ? (
                <div className="rounded-lg border border-slate-800 bg-[#0D1422] px-4 py-5 text-sm text-slate-400">
                  All standard project decision areas have been addressed.
                </div>
              ) : (
                <ul className="divide-y divide-slate-800/70">
                  {analysis.missing_decisions.map((item, idx) => (
                    <li key={item.id} className="py-4 first:pt-0 last:pb-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                        <span className="font-mono tabular-nums text-indigo-400">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-medium ${PRIORITY_TEXT_CLASS[item.priority] ?? 'text-slate-300'}`}
                        >
                          {item.priority} priority
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-200 break-words">{item.area}</span>
                      </div>
                      <p className="text-sm sm:text-base text-slate-100 leading-relaxed break-words">
                        {item.description}
                      </p>
                      <p className="text-xs sm:text-sm text-slate-400 leading-relaxed break-words">
                        Impact: {item.why_it_matters}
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
