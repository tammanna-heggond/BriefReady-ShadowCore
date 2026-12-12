import {
  ArrowRight,
  BookmarkPlus,
  CheckCircle2,
  GitCompare,
  History,
  MinusCircle,
  PlusCircle,
  RotateCcw,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { AnalysisResult } from '../types/brief';
import type { BriefVersionSnapshot } from '../types/workspace';
import {
  formatVersionReasonLabel,
  formatWorkspaceTimestamp,
} from '../utils/projectWorkspace';
import { computeRefinementDiff } from '../utils/refinementDiff';

interface VersionHistoryPanelProps {
  versions: BriefVersionSnapshot[];
  currentWorkingAnalysis: AnalysisResult;
  currentVersionNumber: number;
  hasUnsavedEdits: boolean;
  onSaveManualSnapshot: () => void;
  onRequestRestoreVersion: (snapshot: BriefVersionSnapshot) => void;
}

const WORKING_TARGET = '__working__';

export function VersionHistoryPanel({
  versions,
  currentWorkingAnalysis,
  currentVersionNumber,
  hasUnsavedEdits,
  onSaveManualSnapshot,
  onRequestRestoreVersion,
}: VersionHistoryPanelProps) {
  const orderedDesc = useMemo(
    () => [...versions].sort((a, b) => b.version_number - a.version_number),
    [versions]
  );

  const [baseVersionNum, setBaseVersionNum] = useState<number>(() => {
    if (orderedDesc.length >= 2) return orderedDesc[1].version_number;
    return orderedDesc[0]?.version_number ?? 1;
  });

  const [compareTarget, setCompareTarget] = useState<string>(() => {
    if (hasUnsavedEdits) return WORKING_TARGET;
    return orderedDesc[0] ? String(orderedDesc[0].version_number) : WORKING_TARGET;
  });

  useEffect(() => {
    if (orderedDesc.length === 0) return;
    const validNumbers = new Set(orderedDesc.map((v) => v.version_number));
    if (!validNumbers.has(baseVersionNum)) {
      setBaseVersionNum(
        orderedDesc.length >= 2 ? orderedDesc[1].version_number : orderedDesc[0].version_number
      );
    }
    if (compareTarget !== WORKING_TARGET && !validNumbers.has(Number(compareTarget))) {
      setCompareTarget(String(orderedDesc[0].version_number));
    }
  }, [orderedDesc, baseVersionNum, compareTarget]);

  const baseSnapshot = useMemo(
    () => orderedDesc.find((v) => v.version_number === baseVersionNum) ?? orderedDesc[0] ?? null,
    [orderedDesc, baseVersionNum]
  );

  const targetAnalysis = useMemo<AnalysisResult | null>(() => {
    if (compareTarget === WORKING_TARGET) {
      return currentWorkingAnalysis;
    }
    const found = orderedDesc.find((v) => String(v.version_number) === compareTarget);
    return found ? found.analysis : currentWorkingAnalysis;
  }, [compareTarget, currentWorkingAnalysis, orderedDesc]);

  const targetLabel = useMemo(() => {
    if (compareTarget === WORKING_TARGET) {
      return hasUnsavedEdits ? 'Current Working Brief (unsaved edits)' : 'Current Working Brief';
    }
    const found = orderedDesc.find((v) => String(v.version_number) === compareTarget);
    return found ? `v${found.version_number} · ${found.label}` : 'Current Working Brief';
  }, [compareTarget, hasUnsavedEdits, orderedDesc]);

  const diff = useMemo(() => {
    if (!baseSnapshot || !targetAnalysis) return null;
    return computeRefinementDiff(baseSnapshot.analysis, targetAnalysis);
  }, [baseSnapshot, targetAnalysis]);

  const handleQuickCompare = (versionNumber: number) => {
    setBaseVersionNum(versionNumber);
    if (hasUnsavedEdits) {
      setCompareTarget(WORKING_TARGET);
    } else if (orderedDesc[0] && orderedDesc[0].version_number !== versionNumber) {
      setCompareTarget(String(orderedDesc[0].version_number));
    } else {
      setCompareTarget(WORKING_TARGET);
    }
  };

  if (orderedDesc.length === 0) {
    return null;
  }

  return (
    <section
      id="version-history"
      aria-labelledby="version-history-heading"
      className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden scroll-mt-28 md:scroll-mt-24"
    >
      {/* Section Header */}
      <div className="px-4 sm:px-6 py-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-indigo-400 shrink-0" />
            <h2
              id="version-history-heading"
              className="text-base sm:text-lg font-semibold text-slate-100"
            >
              Version History &amp; Comparison
            </h2>
          </div>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-400">
            {orderedDesc.length} immutable{' '}
            {orderedDesc.length === 1 ? 'snapshot' : 'snapshots'} saved locally · Current baseline{' '}
            <span className="font-mono text-slate-200 tabular-nums">v{currentVersionNumber}</span>
            {hasUnsavedEdits ? ' · Unsaved inline brief edits active' : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={onSaveManualSnapshot}
          className="inline-flex items-center justify-center gap-2 rounded-lg text-xs sm:text-sm font-medium border border-slate-700/80 bg-[#0D1422] text-slate-200 hover:bg-slate-800 hover:text-white transition-colors min-h-[40px] px-3.5 shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
        >
          <BookmarkPlus className="w-4 h-4 text-indigo-400 shrink-0" />
          <span>Save Snapshot</span>
        </button>
      </div>

      <div className="p-4 sm:p-6 grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left Column: Snapshot Timeline */}
        <div className="xl:col-span-5 space-y-2.5">
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Saved Versions (Never Overwritten)
          </p>
          <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
            {orderedDesc.map((snapshot) => {
              const isLatest = snapshot.version_number === currentVersionNumber;
              const isBase = snapshot.version_number === baseVersionNum;

              return (
                <div
                  key={snapshot.id}
                  className={`rounded-lg border p-3.5 transition-colors ${
                    isBase
                      ? 'border-indigo-500/50 bg-indigo-500/10'
                      : 'border-slate-800 bg-[#0D1422]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className="font-mono font-semibold text-indigo-300 tabular-nums">
                          v{snapshot.version_number}
                        </span>
                        <span className="text-slate-300 font-medium">
                          {formatVersionReasonLabel(snapshot.reason)}
                        </span>
                        {isLatest && (
                          <span className="text-emerald-400 font-medium">· Latest</span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-200 leading-snug">{snapshot.label}</p>
                      <p className="mt-1 text-[11px] text-slate-400 font-mono tabular-nums">
                        {formatWorkspaceTimestamp(snapshot.created_at)} ·{' '}
                        {snapshot.completeness.score}% ({snapshot.completeness.status})
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleQuickCompare(snapshot.version_number)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#111827] hover:bg-slate-800 text-xs font-medium text-slate-200 px-2.5 py-1.5 transition-colors cursor-pointer"
                    >
                      <GitCompare className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Compare</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onRequestRestoreVersion(snapshot)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#111827] hover:bg-slate-800 text-xs font-medium text-slate-200 px-2.5 py-1.5 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                      <span>Restore</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Column: Side-by-Side Diff Viewer */}
        <div className="xl:col-span-7 space-y-4">
          <div className="rounded-lg border border-slate-800 bg-[#0D1422] p-3.5 space-y-3">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
              <GitCompare className="w-3.5 h-3.5 text-indigo-400" />
              <span>Compare Brief Versions</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="space-y-1 text-xs text-slate-400">
                <span>Base version</span>
                <select
                  value={baseVersionNum}
                  onChange={(e) => setBaseVersionNum(Number(e.target.value))}
                  aria-label="Select base version for comparison"
                  className="w-full rounded-md border border-slate-700/80 bg-[#111827] px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-indigo-500 cursor-pointer"
                >
                  {orderedDesc.map((snap) => (
                    <option key={snap.id} value={snap.version_number}>
                      v{snap.version_number} — {snap.label} ({snap.completeness.score}%)
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs text-slate-400">
                <span>Compare against</span>
                <select
                  value={compareTarget}
                  onChange={(e) => setCompareTarget(e.target.value)}
                  aria-label="Select target version for comparison"
                  className="w-full rounded-md border border-slate-700/80 bg-[#111827] px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-indigo-500 cursor-pointer"
                >
                  <option value={WORKING_TARGET}>
                    Current Working Brief{hasUnsavedEdits ? ' (unsaved edits)' : ''}
                  </option>
                  {orderedDesc.map((snap) => (
                    <option key={snap.id} value={String(snap.version_number)}>
                      v{snap.version_number} — {snap.label} ({snap.completeness.score}%)
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {baseSnapshot && diff && (
            <div className="space-y-3.5">
              {/* Completeness Comparison Strip */}
              <div className="rounded-lg border border-slate-800 bg-[#0D1422] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-400">
                  <span className="font-mono text-slate-200">v{baseSnapshot.version_number}</span>
                  <ArrowRight className="w-3.5 h-3.5 inline mx-1.5 text-slate-500" />
                  <span className="text-slate-200">{targetLabel}</span>
                </div>
                <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
                  <span className="text-slate-400">{diff.completenessBefore.score}%</span>
                  <ArrowRight className="w-3 h-3 text-slate-500" />
                  <span className="text-slate-100 font-semibold">
                    {diff.completenessAfter.score}%
                  </span>
                  <span
                    className={
                      diff.completenessDelta > 0
                        ? 'text-emerald-400'
                        : diff.completenessDelta < 0
                        ? 'text-amber-400'
                        : 'text-slate-400'
                    }
                  >
                    ({diff.completenessDelta >= 0 ? '+' : ''}
                    {diff.completenessDelta}%)
                  </span>
                </div>
              </div>

              {!diff.hasChanges ? (
                <div className="rounded-lg border border-slate-800 bg-[#0D1422] p-4 flex items-center gap-2.5 text-xs text-slate-400">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    No brief, requirement, or deliverable differences between these two versions.
                  </span>
                </div>
              ) : (
                <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
                  {/* Brief Field Diffs */}
                  {diff.briefFieldChanges.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-medium text-slate-300">
                        Updated Brief Fields ({diff.briefFieldChanges.length})
                      </h3>
                      {diff.briefFieldChanges.map((change) => (
                        <div
                          key={change.field}
                          className="rounded-lg border border-slate-800 bg-[#0D1422] p-3 space-y-1.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-200">{change.label}</span>
                            {change.resolvedFromTbc && (
                              <span className="text-emerald-400 font-medium">
                                Confirmed from TBC
                              </span>
                            )}
                          </div>
                          <p className="text-slate-400 line-through break-words">
                            {change.before || '—'}
                          </p>
                          <p className="text-emerald-300 break-words">{change.after || '—'}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Newly Confirmed Requirements */}
                  {diff.newlyConfirmedRequirements.length > 0 && (
                    <div className="rounded-lg border border-slate-800 bg-[#0D1422] p-3 space-y-1.5">
                      <h3 className="text-xs font-semibold text-emerald-300">
                        Newly Confirmed Requirements ({diff.newlyConfirmedRequirements.length})
                      </h3>
                      <ul className="space-y-1 text-xs text-slate-300">
                        {diff.newlyConfirmedRequirements.map((req) => (
                          <li key={req.id} className="flex items-start gap-1.5">
                            <PlusCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                            <span>{req.requirement}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Feature & Deliverable Changes */}
                  {(diff.addedFeatures.length > 0 ||
                    diff.removedFeatures.length > 0 ||
                    diff.addedDeliverables.length > 0 ||
                    diff.removedDeliverables.length > 0) && (
                    <div className="rounded-lg border border-slate-800 bg-[#0D1422] p-3 space-y-2 text-xs">
                      <h3 className="font-semibold text-slate-200">
                        Scope &amp; Deliverables Changes
                      </h3>
                      {diff.addedFeatures.map((feat, idx) => (
                        <div key={`af-${idx}`} className="flex items-start gap-1.5 text-emerald-300">
                          <PlusCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>Feature: {feat}</span>
                        </div>
                      ))}
                      {diff.removedFeatures.map((feat, idx) => (
                        <div key={`rf-${idx}`} className="flex items-start gap-1.5 text-rose-300">
                          <MinusCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>Removed feature: {feat}</span>
                        </div>
                      ))}
                      {diff.addedDeliverables.map((del) => (
                        <div key={`ad-${del.id}`} className="flex items-start gap-1.5 text-emerald-300">
                          <PlusCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>Deliverable: {del.title}</span>
                        </div>
                      ))}
                      {diff.removedDeliverables.map((del) => (
                        <div key={`rd-${del.id}`} className="flex items-start gap-1.5 text-rose-300">
                          <MinusCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>Removed deliverable: {del.title}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Unresolved Blocker Summary */}
                  {(diff.resolvedUnclearCount > 0 ||
                    diff.resolvedContradictionsCount > 0 ||
                    diff.resolvedMissingCount > 0) && (
                    <div className="rounded-lg border border-slate-800 bg-[#0D1422] px-3 py-2.5 text-xs text-slate-300 font-mono tabular-nums">
                      Resolved blockers: {diff.resolvedUnclearCount} unclear ·{' '}
                      {diff.resolvedContradictionsCount} contradictions ·{' '}
                      {diff.resolvedMissingCount} missing decisions
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
