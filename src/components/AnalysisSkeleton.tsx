export function AnalysisSkeleton() {
  return (
    <div
      className="space-y-6 sm:space-y-8"
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label="Analyzing client request"
    >
      <div className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
        <div className="p-4 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-5 w-44 max-w-full rounded bg-slate-800 animate-pulse" />
              <div className="h-3.5 w-72 max-w-full rounded bg-slate-800/70 animate-pulse" />
            </div>
            <div className="h-10 w-32 shrink-0 rounded-lg bg-slate-800 animate-pulse" />
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-800/90 border-y border-slate-800">
          {[0, 1, 2, 3].map((slot) => (
            <div key={slot} className="bg-[#0D1422] px-4 py-3.5 sm:px-5 sm:py-4 space-y-2">
              <div className="h-3 w-20 max-w-full rounded bg-slate-800/80 animate-pulse" />
              <div className="h-7 w-10 rounded bg-slate-800 animate-pulse" />
            </div>
          ))}
        </div>

        <div className="p-4 sm:p-6 space-y-4">
          {[0, 1, 2].map((row) => (
            <div
              key={row}
              className="py-3.5 sm:py-4 border-b border-slate-800/70 last:border-b-0 space-y-2.5"
            >
              <div className="h-3.5 w-32 max-w-full rounded bg-slate-800/70 animate-pulse" />
              <div className="h-4 w-3/4 rounded bg-slate-800 animate-pulse" />
              <div className="h-10 w-full rounded bg-[#0D1422] border border-slate-800/70 animate-pulse" />
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-[#111827] p-4 sm:p-6 space-y-4">
        <div className="h-5 w-44 max-w-full rounded bg-slate-800 animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[0, 1, 2, 3].map((box) => (
            <div key={box} className="space-y-2">
              <div className="h-3 w-28 max-w-full rounded bg-slate-800/80 animate-pulse" />
              <div className="h-16 rounded-lg bg-[#0D1422] border border-slate-800/70 animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
