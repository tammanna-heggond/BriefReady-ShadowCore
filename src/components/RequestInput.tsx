import { AlertCircle, ArrowRight, Loader2, RotateCcw } from 'lucide-react';
import { type KeyboardEvent } from 'react';
import { EXAMPLE_REQUESTS, type ExampleRequest } from '../data/examples';

interface RequestInputProps {
  requestText: string;
  activeExampleId: string | null;
  isAnalyzing: boolean;
  error: string | null;
  hasResults: boolean;
  onChangeText: (value: string) => void;
  onSelectExample: (example: ExampleRequest) => void;
  onAnalyze: () => void;
  onClear: () => void;
}

export function RequestInput({
  requestText,
  activeExampleId,
  isAnalyzing,
  error,
  hasResults,
  onChangeText,
  onSelectExample,
  onAnalyze,
  onClear,
}: RequestInputProps) {
  const trimmedLength = requestText.trim().length;
  const canSubmit = trimmedLength >= 3 && !isAnalyzing;

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canSubmit) {
      e.preventDefault();
      onAnalyze();
    }
  };

  return (
    <section id="request-input" className="scroll-mt-28 md:scroll-mt-24">
      <div className="max-w-3xl mb-6">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-100 text-balance">
          Turn unstructured client requests into evidence-backed briefs
        </h1>
        <p className="mt-2.5 text-sm sm:text-base text-slate-400 leading-relaxed">
          Paste a client email, message, or scope note. BriefReady separates explicitly confirmed
          facts from vague wording and missing decisions—without inventing requirements.
        </p>
      </div>

      <div className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
        {/* Sample Scenarios Toolbar */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-800/90 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">
              Try a sample client request
            </span>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {requestText.length.toLocaleString()} / 20,000 chars
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {EXAMPLE_REQUESTS.map((example) => {
              const isSelected = activeExampleId === example.id;
              return (
                <button
                  key={example.id}
                  type="button"
                  disabled={isAnalyzing}
                  onClick={() => onSelectExample(example)}
                  title={example.scenario}
                  className={`px-3 py-1.5 min-h-[40px] sm:min-h-[36px] rounded-md text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 disabled:opacity-50 ${
                    isSelected
                      ? 'bg-indigo-600/20 text-indigo-200 border border-indigo-500/50'
                      : 'bg-[#0D1422] text-slate-300 border border-slate-800 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  {example.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Main Request Textarea */}
        <div className="p-4 sm:p-6">
          <label htmlFor="client-request-textarea" className="sr-only">
            Client project request
          </label>
          <textarea
            id="client-request-textarea"
            value={requestText}
            onChange={(e) => onChangeText(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isAnalyzing}
            rows={8}
            maxLength={20000}
            placeholder="Paste the client's project email, chat message, or discovery notes here..."
            className="w-full rounded-lg border border-slate-800 bg-[#0B101B] px-3.5 sm:px-4 py-3.5 text-base text-slate-100 placeholder:text-slate-500 leading-relaxed resize-y min-h-[190px] focus:outline-none focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/60 disabled:opacity-60 transition-colors"
          />

          {/* Error Banner */}
          {error && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-sm text-rose-200"
            >
              <div className="flex items-start gap-3 min-w-0">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-1">
                  <p className="font-medium text-rose-100">Analysis could not be completed</p>
                  <p className="text-rose-200/90 leading-relaxed break-words">{error}</p>
                </div>
              </div>
              {canSubmit && (
                <button
                  type="button"
                  onClick={onAnalyze}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 text-xs font-medium text-rose-100 px-3 py-2 min-h-[38px] whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>Try Again</span>
                </button>
              )}
            </div>
          )}

          {/* Action Row */}
          <div className="mt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-xs text-slate-500">
              Press <kbd className="font-mono text-slate-400">Ctrl</kbd> /{' '}
              <kbd className="font-mono text-slate-400">Cmd + Enter</kbd> to analyze · Unconfirmed
              fields remain marked “To be confirmed”
            </p>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 w-full sm:w-auto">
              {(requestText.length > 0 || hasResults) && (
                <button
                  type="button"
                  onClick={onClear}
                  disabled={isAnalyzing}
                  className="inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium text-slate-300 border border-slate-700/80 bg-transparent hover:bg-slate-800/70 hover:text-white transition-colors duration-150 whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[42px] px-4 py-2 cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                >
                  <RotateCcw className="w-4 h-4 shrink-0" />
                  <span>{hasResults ? 'New Request' : 'Clear'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={onAnalyze}
                disabled={!canSubmit}
                className="inline-flex items-center justify-center gap-2 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 transition-colors duration-150 whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[42px] px-5 py-2.5 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
              >
                {isAnalyzing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Analyzing Request...</span>
                  </>
                ) : (
                  <>
                    <span>Analyze Request</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
