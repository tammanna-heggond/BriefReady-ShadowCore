import { CheckSquare, PenLine, Plus, Quote, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { DeliverableItem } from '../types/brief';
import { formatDeliverablesChecklist } from '../utils/formatters';
import { CopyButton } from './CopyButton';

interface DeliverablesChecklistProps {
  items: DeliverableItem[];
  onChange: (updated: DeliverableItem[]) => void;
}

export function DeliverablesChecklist({ items, onChange }: DeliverablesChecklistProps) {
  const [newTitle, setNewTitle] = useState('');
  const [newDetails, setNewDetails] = useState('');

  const completedCount = items.filter((item) => item.checked).length;

  const updateItem = (id: string, patch: Partial<DeliverableItem>) => {
    onChange(items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const removeItem = (id: string) => {
    onChange(items.filter((item) => item.id !== id));
  };

  const handleAdd = () => {
    const title = newTitle.trim();
    if (!title) return;
    const uniqueSuffix =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const nextItem: DeliverableItem = {
      id: `del-manual-${uniqueSuffix}`,
      title,
      details: newDetails.trim(),
      evidence: '',
      checked: false,
    };
    onChange([...items, nextItem]);
    setNewTitle('');
    setNewDetails('');
  };

  return (
    <section id="deliverables-checklist" className="scroll-mt-28 md:scroll-mt-24">
      <div className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-800/90 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-slate-100 flex items-center gap-2">
              <CheckSquare className="w-5 h-5 text-emerald-400 shrink-0" />
              <span>Deliverables Checklist</span>
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-400">
              Generated strictly from confirmed requirements ·{' '}
              <span className="font-mono tabular-nums text-slate-200">
                {completedCount}/{items.length}
              </span>{' '}
              checked
            </p>
          </div>
          <div className="self-start sm:self-auto">
            <CopyButton
              text={formatDeliverablesChecklist(items)}
              label="Copy Checklist"
              variant="secondary"
            />
          </div>
        </div>

        <div className="p-4 sm:p-6 space-y-5">
          {items.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-[#0D1422] px-4 py-5 text-sm text-slate-400 leading-relaxed">
              No concrete deliverables could be confirmed from the client request alone. Clarify
              the open questions below first, or add confirmed deliverables manually once approved.
            </div>
          ) : (
            <ul className="divide-y divide-slate-800/70">
              {items.map((item, idx) => (
                <li
                  key={item.id}
                  className="py-4 first:pt-0 last:pb-0 flex items-start gap-2 sm:gap-3"
                >
                  <label
                    htmlFor={`deliverable-check-${item.id}`}
                    className="inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg hover:bg-slate-800/60 cursor-pointer shrink-0 -ml-1.5 sm:ml-0"
                  >
                    <input
                      type="checkbox"
                      id={`deliverable-check-${item.id}`}
                      checked={item.checked}
                      onChange={(e) => updateItem(item.id, { checked: e.target.checked })}
                      aria-label={`Mark deliverable "${item.title}" complete`}
                      className="w-5 h-5 sm:w-4 sm:h-4 rounded border-slate-600 bg-[#0B101B] text-indigo-500 accent-indigo-500 cursor-pointer"
                    />
                  </label>

                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <input
                        type="text"
                        aria-label={`Deliverable ${idx + 1} title`}
                        value={item.title}
                        onChange={(e) => updateItem(item.id, { title: e.target.value })}
                        className={`flex-1 min-w-0 rounded-md border border-slate-800/70 sm:border-transparent sm:hover:border-slate-800 focus:border-indigo-500/80 bg-[#0B101B]/60 sm:bg-transparent focus:bg-[#0B101B] px-2.5 py-2 sm:py-1.5 text-base sm:text-base font-medium min-h-[44px] sm:min-h-[38px] transition-colors focus:outline-none ${
                          item.checked ? 'line-through text-slate-500' : 'text-slate-100'
                        }`}
                      />
                    </div>

                    <input
                      type="text"
                      aria-label={`Deliverable ${idx + 1} details`}
                      value={item.details}
                      onChange={(e) => updateItem(item.id, { details: e.target.value })}
                      placeholder="Add scope details or acceptance notes..."
                      className="w-full rounded-md border border-slate-800/60 sm:border-transparent sm:hover:border-slate-800 focus:border-indigo-500/80 bg-[#0B101B]/40 sm:bg-transparent focus:bg-[#0B101B] px-2.5 py-2 sm:py-1.5 text-base sm:text-sm text-slate-300 sm:text-slate-400 placeholder:text-slate-600 min-h-[42px] sm:min-h-[36px] transition-colors focus:outline-none"
                    />

                    {item.evidence ? (
                      <div className="rounded-md border border-slate-800/80 bg-[#0D1422] px-3 py-2 flex items-start gap-2 text-xs text-slate-400">
                        <Quote className="w-3.5 h-3.5 text-emerald-400/80 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <span className="block text-[11px] font-medium text-emerald-400/90 mb-0.5">
                            Client evidence (verbatim)
                          </span>
                          <span className="font-mono text-slate-300 break-words [overflow-wrap:anywhere]">
                            “{item.evidence}”
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="px-1 flex items-center gap-2 text-xs text-slate-400">
                        <PenLine className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                        <span>
                          Manual item · added during review (not quoted from client request)
                        </span>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => removeItem(item.id)}
                    aria-label={`Delete deliverable "${item.title}"`}
                    className="inline-flex items-center justify-center w-11 h-11 sm:w-10 sm:h-10 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-slate-800/70 transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {/* Add Deliverable Form */}
          <div className="pt-4 border-t border-slate-800/90 grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAdd();
                }
              }}
              placeholder="New confirmed deliverable title..."
              className="md:col-span-5 rounded-lg border border-slate-800 bg-[#0D1422] px-3.5 py-2 text-base sm:text-sm text-slate-100 placeholder:text-slate-500 min-h-[44px] sm:min-h-[40px] focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50"
            />
            <input
              type="text"
              value={newDetails}
              onChange={(e) => setNewDetails(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAdd();
                }
              }}
              placeholder="Optional scope detail..."
              className="md:col-span-5 rounded-lg border border-slate-800 bg-[#0D1422] px-3.5 py-2 text-base sm:text-sm text-slate-100 placeholder:text-slate-500 min-h-[44px] sm:min-h-[40px] focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50"
            />
            <button
              type="button"
              onClick={handleAdd}
              disabled={!newTitle.trim()}
              className="md:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium bg-[#161F31] text-slate-200 border border-slate-700/80 hover:bg-[#1C273D] hover:text-white disabled:opacity-40 transition-colors whitespace-nowrap min-h-[44px] sm:min-h-[40px] px-4 py-2 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Add Item</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
