import { FileCheck2, FileDown } from 'lucide-react';

interface HeaderProps {
  hasResults: boolean;
  onLoadQuickExample: () => void;
  onOpenPdfPreview: () => void;
}

const SECTION_LINKS = [
  { href: '#request-input', label: 'Request', alwaysEnabled: true },
  { href: '#analysis-breakdown', label: 'Analysis', alwaysEnabled: false },
  { href: '#refinement-workflow', label: 'Refine', alwaysEnabled: false },
  { href: '#project-brief', label: 'Brief', alwaysEnabled: false },
  { href: '#version-history', label: 'Versions', alwaysEnabled: false },
] as const;

export function Header({
  hasResults,
  onLoadQuickExample,
  onOpenPdfPreview,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0B101B]/95 backdrop-blur-sm">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-3 sm:gap-6 md:gap-8">
        {/* Zone 1: Brand wordmark (single line, fits comfortably at 320px+) */}
        <a
          href="#request-input"
          className="inline-flex items-center gap-2 sm:gap-2.5 text-base sm:text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-indigo-500 rounded-md"
        >
          <span className="w-7 h-7 rounded-md bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center text-indigo-400 shrink-0">
            <FileCheck2 className="w-4 h-4" />
          </span>
          <span>BriefReady</span>
        </a>

        {/* Zone 2: Desktop single-line navigation links */}
        <nav
          aria-label="Workspace sections"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400"
        >
          {SECTION_LINKS.map((link) => {
            const enabled = link.alwaysEnabled || hasResults;
            return (
              <a
                key={link.href}
                href={enabled ? link.href : '#request-input'}
                className={`transition-colors whitespace-nowrap shrink-0 ${
                  enabled ? 'hover:text-slate-100' : 'text-slate-600 pointer-events-none'
                }`}
                aria-disabled={!enabled}
              >
                {link.label}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center shrink-0">
          {hasResults ? (
            <button
              type="button"
              onClick={onOpenPdfPreview}
              className="inline-flex items-center justify-center gap-2 rounded-lg text-xs sm:text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-500 transition-colors duration-150 whitespace-nowrap shrink-0 min-h-[40px] px-3 sm:px-4 py-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
            >
              <FileDown className="w-4 h-4 shrink-0" />
              <span className="sm:hidden">Export PDF</span>
              <span className="hidden sm:inline">Preview &amp; Export PDF</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onLoadQuickExample}
              className="inline-flex items-center justify-center rounded-lg text-xs sm:text-sm font-medium bg-[#161F31] text-slate-200 border border-slate-700/80 hover:bg-[#1C273D] hover:text-white transition-colors duration-150 whitespace-nowrap shrink-0 min-h-[40px] px-3 sm:px-4 py-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
            >
              Load Example
            </button>
          )}
        </div>
      </div>

      {/* Compact mobile jump bar when analysis results exist */}
      {hasResults && (
        <nav
          aria-label="Jump to brief section"
          className="md:hidden border-t border-slate-800/70 bg-[#0D1422]/95"
        >
          <div className="max-w-6xl mx-auto px-3 flex items-center gap-1 overflow-x-auto py-1">
            {SECTION_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="inline-flex items-center justify-center min-h-[36px] px-2.5 rounded-md text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800/70 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
              >
                {link.label}
              </a>
            ))}
          </div>
        </nav>
      )}
    </header>
  );
}
