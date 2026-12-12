import { FileText, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ProjectBrief } from '../types/brief';
import { formatProjectBrief } from '../utils/formatters';
import { CopyButton } from './CopyButton';

interface EditableBriefProps {
  brief: ProjectBrief;
  isModified: boolean;
  onChange: (updated: ProjectBrief) => void;
  onReset: () => void;
}

const BRIEF_FIELDS: Array<{
  key: Exclude<keyof ProjectBrief, 'confirmed_features' | 'project_objectives'>;
  label: string;
  multiline?: boolean;
  fullWidth?: boolean;
}> = [
  { key: 'project_title', label: 'Project Title', fullWidth: true },
  { key: 'project_summary', label: 'Project Summary', multiline: true, fullWidth: true },
  { key: 'target_audience', label: 'Target Audience', multiline: true },
  { key: 'platform_and_scope', label: 'Platform & Scope', multiline: true },
  { key: 'timeline_and_deadline', label: 'Timeline & Deadline' },
  { key: 'budget', label: 'Budget' },
  { key: 'content_and_assets', label: 'Content & Assets', multiline: true },
  { key: 'responsibilities', label: 'Responsibilities', multiline: true },
  { key: 'acceptance_criteria', label: 'Acceptance Criteria', multiline: true, fullWidth: true },
];

type BriefFieldStatus = 'confirmed' | 'unconfirmed' | 'empty';

const UNCONFIRMED_EXACT_PATTERN =
  /^(to be confirmed|tbc|tbd|to be determined|not specified|not stated|not provided|unspecified|unknown|n\/a)[\s.!?]*$/i;

export function getBriefFieldStatus(value: string): BriefFieldStatus {
  const trimmed = value.trim();
  if (!trimmed) return 'empty';
  if (UNCONFIRMED_EXACT_PATTERN.test(trimmed)) return 'unconfirmed';
  if (/\bto be confirmed\b/i.test(trimmed) || /\bnot confirmed\b/i.test(trimmed)) {
    return 'unconfirmed';
  }
  return 'confirmed';
}

export function EditableBrief({
  brief,
  isModified,
  onChange,
  onReset,
}: EditableBriefProps) {
  const [newFeature, setNewFeature] = useState('');
  const [newObjective, setNewObjective] = useState('');

  const objectives = brief.project_objectives ?? [];

  const updateField = (
    key: Exclude<keyof ProjectBrief, 'confirmed_features' | 'project_objectives'>,
    value: string
  ) => {
    onChange({ ...brief, [key]: value });
  };

  const updateObjective = (index: number, value: string) => {
    const next = [...objectives];
    next[index] = value;
    onChange({ ...brief, project_objectives: next });
  };

  const removeObjective = (index: number) => {
    onChange({
      ...brief,
      project_objectives: objectives.filter((_, idx) => idx !== index),
    });
  };

  const handleAddObjective = () => {
    const trimmed = newObjective.trim();
    if (!trimmed) return;
    onChange({
      ...brief,
      project_objectives: [...objectives, trimmed],
    });
    setNewObjective('');
  };

  const updateFeature = (index: number, value: string) => {
    const next = [...brief.confirmed_features];
    next[index] = value;
    onChange({ ...brief, confirmed_features: next });
  };

  const removeFeature = (index: number) => {
    onChange({
      ...brief,
      confirmed_features: brief.confirmed_features.filter((_, idx) => idx !== index),
    });
  };

  const handleAddFeature = () => {
    const trimmed = newFeature.trim();
    if (!trimmed) return;
    onChange({
      ...brief,
      confirmed_features: [...brief.confirmed_features, trimmed],
    });
    setNewFeature('');
  };

  const attentionCount = BRIEF_FIELDS.filter(
    (f) => getBriefFieldStatus(brief[f.key]) !== 'confirmed'
  ).length;

  return (
    <section id="project-brief" className="scroll-mt-28 md:scroll-mt-24">
      <div className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-800/90 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-slate-100 flex items-center gap-2">
              <FileText className="w-5 h-5 text-indigo-400 shrink-0" />
              <span>Editable Project Brief</span>
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-400">
              Built strictly from confirmed facts ·{' '}
              <span className="font-mono tabular-nums text-slate-300">{attentionCount}</span>{' '}
              {attentionCount === 1 ? 'field needs' : 'fields need'} confirmation
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
            {isModified && (
              <button
                type="button"
                onClick={onReset}
                className="inline-flex items-center gap-1.5 rounded-lg text-xs sm:text-sm font-medium text-slate-300 border border-slate-700/80 hover:bg-slate-800/70 hover:text-white transition-colors whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[40px] px-3.5 py-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Reset Edits</span>
              </button>
            )}
            <CopyButton
              text={formatProjectBrief(brief)}
              label="Copy Brief"
              variant="secondary"
            />
          </div>
        </div>

        <div className="p-4 sm:p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
            {BRIEF_FIELDS.map((field) => {
              const value = brief[field.key];
              const status = getBriefFieldStatus(value);
              const needsAttention = status !== 'confirmed';
              const inputId = `brief-field-${field.key}`;

              const inputTone =
                status === 'empty'
                  ? 'border-rose-500/40 bg-[#0D1422] text-slate-100 placeholder:text-rose-300/60'
                  : status === 'unconfirmed'
                    ? 'border-amber-500/40 bg-[#0D1422] text-amber-200/90 italic'
                    : 'border-slate-800 bg-[#0B101B] text-slate-100';

              return (
                <div
                  key={field.key}
                  className={
                    field.fullWidth ? 'md:col-span-2 space-y-1.5 min-w-0' : 'space-y-1.5 min-w-0'
                  }
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor={inputId}
                      className="text-xs font-medium text-slate-300"
                    >
                      {field.label}
                    </label>
                    {status === 'empty' && (
                      <span className="text-xs text-rose-400">Empty — add value or mark TBC</span>
                    )}
                    {status === 'unconfirmed' && (
                      <span className="text-xs text-amber-400">Needs confirmation</span>
                    )}
                  </div>

                  {field.multiline ? (
                    <textarea
                      id={inputId}
                      rows={field.key === 'project_summary' ? 3 : 2}
                      value={value}
                      placeholder={needsAttention ? 'To be confirmed' : undefined}
                      onChange={(e) => updateField(field.key, e.target.value)}
                      className={`w-full rounded-lg border px-3.5 py-2.5 text-base sm:text-sm leading-relaxed resize-y transition-colors focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50 ${inputTone}`}
                    />
                  ) : (
                    <input
                      id={inputId}
                      type="text"
                      value={value}
                      placeholder={needsAttention ? 'To be confirmed' : undefined}
                      onChange={(e) => updateField(field.key, e.target.value)}
                      className={`w-full rounded-lg border px-3.5 py-2.5 text-base sm:text-sm min-h-[44px] sm:min-h-[42px] transition-colors focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50 ${inputTone}`}
                    />
                  )}
                </div>
              );
            })}
          </div>

          {/* Confirmed Project Objectives Editable List */}
          <div className="pt-5 border-t border-slate-800/90 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-slate-300">
                Confirmed Project Objectives ({objectives.length})
              </h3>
              {objectives.length === 0 && (
                <span className="text-xs text-amber-400">
                  To be confirmed — none explicitly stated yet
                </span>
              )}
            </div>

            {objectives.length > 0 && (
              <ul className="space-y-2.5">
                {objectives.map((objective, index) => (
                  <li key={`objective-${index}`} className="flex items-center gap-2 sm:gap-2.5">
                    <span className="text-xs font-mono tabular-nums text-slate-500 w-5 sm:w-6 shrink-0">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <input
                      type="text"
                      aria-label={`Confirmed objective ${index + 1}`}
                      value={objective}
                      onChange={(e) => updateObjective(index, e.target.value)}
                      className={`flex-1 min-w-0 rounded-lg border px-3.5 py-2 text-base sm:text-sm min-h-[44px] sm:min-h-[40px] focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50 ${
                        objective.trim()
                          ? 'border-slate-800 bg-[#0B101B] text-slate-100'
                          : 'border-rose-500/40 bg-[#0D1422] text-slate-100'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => removeObjective(index)}
                      aria-label={`Remove objective ${index + 1}`}
                      className="inline-flex items-center justify-center w-11 h-11 sm:w-10 sm:h-10 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800/70 transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <input
                type="text"
                value={newObjective}
                onChange={(e) => setNewObjective(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddObjective();
                  }
                }}
                placeholder="Add a confirmed project objective..."
                className="flex-1 min-w-0 rounded-lg border border-slate-800 bg-[#0D1422] px-3.5 py-2 text-base sm:text-sm text-slate-100 placeholder:text-slate-500 min-h-[44px] sm:min-h-[40px] focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50"
              />
              <button
                type="button"
                onClick={handleAddObjective}
                disabled={!newObjective.trim()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium bg-[#161F31] text-slate-200 border border-slate-700/80 hover:bg-[#1C273D] hover:text-white disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[40px] px-4 py-2 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Add Objective</span>
              </button>
            </div>
          </div>

          {/* Confirmed Features Editable List */}
          <div className="pt-5 border-t border-slate-800/90 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-slate-300">
                Confirmed Features ({brief.confirmed_features.length})
              </h3>
              {brief.confirmed_features.length === 0 && (
                <span className="text-xs text-amber-400">None explicitly confirmed yet</span>
              )}
            </div>

            {brief.confirmed_features.length > 0 && (
              <ul className="space-y-2.5">
                {brief.confirmed_features.map((feature, index) => (
                  <li key={`feature-${index}`} className="flex items-center gap-2 sm:gap-2.5">
                    <span className="text-xs font-mono tabular-nums text-slate-500 w-5 sm:w-6 shrink-0">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <input
                      type="text"
                      aria-label={`Confirmed feature ${index + 1}`}
                      value={feature}
                      onChange={(e) => updateFeature(index, e.target.value)}
                      className={`flex-1 min-w-0 rounded-lg border px-3.5 py-2 text-base sm:text-sm min-h-[44px] sm:min-h-[40px] focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50 ${
                        feature.trim()
                          ? 'border-slate-800 bg-[#0B101B] text-slate-100'
                          : 'border-rose-500/40 bg-[#0D1422] text-slate-100'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => removeFeature(index)}
                      aria-label={`Remove feature ${index + 1}`}
                      className="inline-flex items-center justify-center w-11 h-11 sm:w-10 sm:h-10 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800/70 transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <input
                type="text"
                value={newFeature}
                onChange={(e) => setNewFeature(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddFeature();
                  }
                }}
                placeholder="Add a confirmed feature after client sign-off..."
                className="flex-1 min-w-0 rounded-lg border border-slate-800 bg-[#0D1422] px-3.5 py-2 text-base sm:text-sm text-slate-100 placeholder:text-slate-500 min-h-[44px] sm:min-h-[40px] focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50"
              />
              <button
                type="button"
                onClick={handleAddFeature}
                disabled={!newFeature.trim()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium bg-[#161F31] text-slate-200 border border-slate-700/80 hover:bg-[#1C273D] hover:text-white disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[40px] px-4 py-2 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Add Feature</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
