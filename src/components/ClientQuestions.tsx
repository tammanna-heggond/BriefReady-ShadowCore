import { MessageSquareText, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ClientQuestion, PriorityLevel } from '../types/brief';
import { formatClientQuestions } from '../utils/formatters';
import { CopyButton } from './CopyButton';

interface ClientQuestionsProps {
  questions: ClientQuestion[];
  onChange: (updated: ClientQuestion[]) => void;
}

type PriorityFilter = 'All' | PriorityLevel;

const PRIORITY_ORDER: Record<PriorityLevel, number> = {
  High: 0,
  Medium: 1,
  Low: 2,
};

const PRIORITY_COLOR: Record<PriorityLevel, string> = {
  High: 'text-rose-400',
  Medium: 'text-amber-400',
  Low: 'text-slate-300',
};

export function ClientQuestions({ questions, onChange }: ClientQuestionsProps) {
  const [filter, setFilter] = useState<PriorityFilter>('All');
  const [newQuestion, setNewQuestion] = useState('');
  const [newCategory, setNewCategory] = useState('Scope');
  const [newPriority, setNewPriority] = useState<PriorityLevel>('High');

  const highCount = questions.filter((q) => q.priority === 'High').length;
  const mediumCount = questions.filter((q) => q.priority === 'Medium').length;
  const lowCount = questions.filter((q) => q.priority === 'Low').length;

  // Always sort consistently in High -> Medium -> Low order matching formatClientQuestions
  const visibleQuestions = useMemo(() => {
    const filtered =
      filter === 'All' ? questions : questions.filter((q) => q.priority === filter);
    return [...filtered].sort(
      (a, b) => (PRIORITY_ORDER[a.priority] ?? 3) - (PRIORITY_ORDER[b.priority] ?? 3)
    );
  }, [questions, filter]);

  const updateQuestion = (id: string, patch: Partial<ClientQuestion>) => {
    onChange(questions.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const removeQuestion = (id: string) => {
    onChange(questions.filter((q) => q.id !== id));
  };

  const handleAdd = () => {
    const trimmed = newQuestion.trim();
    if (!trimmed) return;
    const uniqueSuffix =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const item: ClientQuestion = {
      id: `q-custom-${uniqueSuffix}`,
      priority: newPriority,
      category: newCategory.trim() || 'General',
      question: trimmed,
      reason: 'Added during brief review',
    };
    onChange([...questions, item]);
    setNewQuestion('');
  };

  return (
    <section id="client-questions" className="scroll-mt-28 md:scroll-mt-24">
      <div className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-800/90 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-slate-100 flex items-center gap-2">
              <MessageSquareText className="w-5 h-5 text-indigo-400 shrink-0" />
              <span>Prioritized Client Questions</span>
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-400">
              Ordered High to Low · edit and copy directly into your client reply.
            </p>
          </div>
          <div className="self-start sm:self-auto">
            <CopyButton
              text={formatClientQuestions(questions)}
              label="Copy Questions"
              variant="secondary"
            />
          </div>
        </div>

        {/* Priority Filter Bar */}
        <div className="px-3 sm:px-6 py-3 border-b border-slate-800/90 bg-[#0E1525] overflow-x-auto">
          <div
            role="tablist"
            aria-label="Filter client questions by priority"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#0B101B] border border-slate-800"
          >
            {(
              [
                { id: 'All', label: `All (${questions.length})` },
                { id: 'High', label: `High (${highCount})` },
                { id: 'Medium', label: `Medium (${mediumCount})` },
                { id: 'Low', label: `Low (${lowCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 min-h-[40px] sm:min-h-[36px] rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 ${
                  filter === tab.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-4 sm:p-6 space-y-5">
          {visibleQuestions.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-[#0D1422] px-4 py-5 text-sm text-slate-400">
              {questions.length === 0
                ? 'No follow-up questions generated. Add custom questions below if needed.'
                : `No ${filter.toLowerCase()} priority questions in this view.`}
            </div>
          ) : (
            <ol className="divide-y divide-slate-800/70">
              {visibleQuestions.map((q, idx) => (
                <li key={q.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                  <div className="flex items-start sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs min-w-0 flex-1">
                      <span className="font-mono tabular-nums text-slate-500 shrink-0">
                        Q{String(idx + 1).padStart(2, '0')}
                      </span>
                      <select
                        aria-label={`Priority for question ${idx + 1}`}
                        value={q.priority}
                        onChange={(e) =>
                          updateQuestion(q.id, { priority: e.target.value as PriorityLevel })
                        }
                        className={`rounded-md border border-slate-800/80 bg-[#0B101B] px-2.5 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-medium cursor-pointer focus:outline-none focus:border-indigo-500/80 ${PRIORITY_COLOR[q.priority]}`}
                      >
                        <option value="High" className="bg-[#0B101B] text-rose-400">
                          High priority
                        </option>
                        <option value="Medium" className="bg-[#0B101B] text-amber-400">
                          Medium priority
                        </option>
                        <option value="Low" className="bg-[#0B101B] text-slate-300">
                          Low priority
                        </option>
                      </select>
                      <input
                        type="text"
                        aria-label={`Category for question ${idx + 1}`}
                        value={q.category}
                        onChange={(e) => updateQuestion(q.id, { category: e.target.value })}
                        className="rounded-md border border-slate-800/80 bg-[#0B101B] text-slate-200 font-medium px-2.5 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs w-32 sm:w-36 focus:border-indigo-500/80 focus:outline-none"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => removeQuestion(q.id)}
                      aria-label={`Delete question ${idx + 1}`}
                      className="inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-slate-800/70 transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <textarea
                    rows={2}
                    aria-label={`Question ${idx + 1} text`}
                    value={q.question}
                    onChange={(e) => updateQuestion(q.id, { question: e.target.value })}
                    className="w-full rounded-lg border border-slate-800/90 bg-[#0B101B] px-3.5 py-2.5 text-base sm:text-sm text-slate-100 leading-relaxed resize-y focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/50"
                  />

                  <input
                    type="text"
                    aria-label={`Context for question ${idx + 1}`}
                    value={q.reason}
                    onChange={(e) => updateQuestion(q.id, { reason: e.target.value })}
                    placeholder="Why this question matters..."
                    className="w-full rounded-md border border-slate-800/60 sm:border-transparent sm:hover:border-slate-800 focus:border-indigo-500/80 bg-[#0B101B]/40 sm:bg-transparent focus:bg-[#0B101B] px-2.5 py-2 sm:py-1 text-sm sm:text-xs text-slate-300 sm:text-slate-400 placeholder:text-slate-600 min-h-[40px] sm:min-h-[32px] focus:outline-none"
                  />
                </li>
              ))}
            </ol>
          )}

          {/* Add Question Row */}
          <div className="pt-4 border-t border-slate-800/90 grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <select
              aria-label="New question priority"
              value={newPriority}
              onChange={(e) => setNewPriority(e.target.value as PriorityLevel)}
              className="md:col-span-2 rounded-lg border border-slate-800 bg-[#0D1422] px-3 py-2 text-base sm:text-sm text-slate-200 min-h-[44px] sm:min-h-[40px] focus:outline-none focus:border-indigo-500/80"
            >
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
            <input
              type="text"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
              placeholder="Category"
              className="md:col-span-2 rounded-lg border border-slate-800 bg-[#0D1422] px-3 py-2 text-base sm:text-sm text-slate-200 placeholder:text-slate-500 min-h-[44px] sm:min-h-[40px] focus:outline-none focus:border-indigo-500/80"
            />
            <input
              type="text"
              value={newQuestion}
              onChange={(e) => setNewQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAdd();
                }
              }}
              placeholder="Add a follow-up question for the client..."
              className="md:col-span-6 rounded-lg border border-slate-800 bg-[#0D1422] px-3.5 py-2 text-base sm:text-sm text-slate-100 placeholder:text-slate-500 min-h-[44px] sm:min-h-[40px] focus:outline-none focus:border-indigo-500/80"
            />
            <button
              type="button"
              onClick={handleAdd}
              disabled={!newQuestion.trim()}
              className="md:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium bg-[#161F31] text-slate-200 border border-slate-700/80 hover:bg-[#1C273D] hover:text-white disabled:opacity-40 transition-colors whitespace-nowrap min-h-[44px] sm:min-h-[40px] px-4 py-2 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Add Question</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
