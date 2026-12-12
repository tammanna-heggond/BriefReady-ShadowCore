import {
  Archive,
  ArchiveRestore,
  Check,
  Copy,
  Download,
  FolderPlus,
  HardDrive,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import type {
  ProjectFilterOption,
  ProjectSortOption,
  WorkspaceProject,
} from '../types/workspace';
import {
  filterAndSortProjects,
  formatWorkspaceTimestamp,
  MAX_PROJECT_NAME_LENGTH,
} from '../utils/projectWorkspace';

interface ProjectWorkspaceSidebarProps {
  isOpen: boolean;
  projects: WorkspaceProject[];
  activeProjectId: string | null;
  isBusy: boolean;
  backupFeedback: { tone: 'success' | 'error'; message: string } | null;
  onClose: () => void;
  onSelectProject: (projectId: string) => void;
  onCreateProject: () => void;
  onRenameProject: (projectId: string, newName: string) => void;
  onDuplicateProject: (projectId: string) => void;
  onToggleArchiveProject: (projectId: string) => void;
  onRequestDeleteProject: (project: WorkspaceProject) => void;
  onExportProjectJson: (project: WorkspaceProject) => void;
  onExportAllJson: () => void;
  onImportJsonFile: (file: File) => void;
  onRequestClearAllData: () => void;
  onDismissBackupFeedback: () => void;
}

export function ProjectWorkspaceSidebar({
  isOpen,
  projects,
  activeProjectId,
  isBusy,
  backupFeedback,
  onClose,
  onSelectProject,
  onCreateProject,
  onRenameProject,
  onDuplicateProject,
  onToggleArchiveProject,
  onRequestDeleteProject,
  onExportProjectJson,
  onExportAllJson,
  onImportJsonFile,
  onRequestClearAllData,
  onDismissBackupFeedback,
}: ProjectWorkspaceSidebarProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ProjectFilterOption>('active');
  const [sort, setSort] = useState<ProjectSortOption>('updated_desc');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const counts = useMemo(() => {
    let active = 0;
    let archived = 0;
    for (const project of projects) {
      if (project.archived) archived += 1;
      else active += 1;
    }
    return { active, archived, all: projects.length };
  }, [projects]);

  const visibleProjects = useMemo(
    () => filterAndSortProjects(projects, { search, filter, sort }),
    [projects, search, filter, sort]
  );

  const startRename = (project: WorkspaceProject) => {
    setEditingId(project.id);
    setEditingName(project.name);
  };

  const commitRename = () => {
    if (!editingId) return;
    const trimmed = editingName.trim();
    if (trimmed) {
      onRenameProject(editingId, trimmed);
    }
    setEditingId(null);
    setEditingName('');
  };

  const cancelRename = () => {
    setEditingId(null);
    setEditingName('');
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onImportJsonFile(file);
    }
    event.target.value = '';
  };

  if (!isOpen) return null;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0D1422] border-r border-slate-800/90 text-slate-100">
      {/* Sidebar Header */}
      <div className="px-4 py-3.5 border-b border-slate-800/80 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-100 tracking-tight">
            Project Workspace
          </h2>
          <p className="text-xs text-slate-400 tabular-nums">
            {counts.active} active · {counts.archived} archived
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close projects panel"
          className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary Action + Search + Filter + Sort */}
      <div className="p-3.5 space-y-3 border-b border-slate-800/80 shrink-0">
        <button
          type="button"
          onClick={onCreateProject}
          disabled={isBusy}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-500 transition-colors min-h-[42px] px-3.5 cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
        >
          <FolderPlus className="w-4 h-4 shrink-0" />
          <span>New Project</span>
        </button>

        {/* Search */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search saved projects…"
            aria-label="Search saved projects"
            className="w-full rounded-lg border border-slate-800 bg-[#111827] pl-8 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500/70"
          />
        </div>

        {/* Filter & Sort */}
        <div className="flex flex-col gap-2">
          <div
            role="tablist"
            aria-label="Filter projects by status"
            className="grid grid-cols-3 rounded-lg border border-slate-800 bg-[#111827] p-0.5 text-xs"
          >
            {(
              [
                { id: 'active', label: `Active (${counts.active})` },
                { id: 'archived', label: `Archived (${counts.archived})` },
                { id: 'all', label: `All (${counts.all})` },
              ] as const
            ).map((tab) => {
              const selected = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setFilter(tab.id)}
                  className={`py-1.5 px-1.5 rounded-md font-medium transition-colors tabular-nums cursor-pointer ${
                    selected
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <label className="flex items-center justify-between gap-2 text-xs text-slate-400">
            <span className="shrink-0">Sort by</span>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as ProjectSortOption)}
              aria-label="Sort saved projects"
              className="flex-1 rounded-md border border-slate-800 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500/70 cursor-pointer"
            >
              <option value="updated_desc">Recently updated</option>
              <option value="updated_asc">Oldest updated</option>
              <option value="name_asc">Name (A–Z)</option>
              <option value="completeness_desc">Highest completeness</option>
            </select>
          </label>
        </div>
      </div>

      {/* Saved Projects List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {visibleProjects.length === 0 ? (
          <div className="rounded-lg border border-slate-800/80 bg-[#111827]/70 p-4 text-center space-y-1.5">
            <p className="text-xs font-medium text-slate-300">
              {search.trim()
                ? 'No projects match your search'
                : filter === 'archived'
                ? 'No archived projects'
                : 'No projects in this view'}
            </p>
            <p className="text-xs text-slate-500 leading-relaxed">
              {search.trim()
                ? 'Try another search phrase or switch the filter above.'
                : filter === 'archived'
                ? 'Archived projects appear here and can be restored anytime.'
                : 'Create a new project or import a BriefReady JSON backup.'}
            </p>
          </div>
        ) : (
          visibleProjects.map((project) => {
            const isSelected = project.id === activeProjectId;
            const isEditing = editingId === project.id;
            const score = project.completeness?.score;
            const versionCount = project.versions.length;

            return (
              <div
                key={project.id}
                className={`rounded-lg border transition-colors ${
                  isSelected
                    ? 'border-indigo-500/50 bg-indigo-500/10'
                    : 'border-slate-800/90 bg-[#111827] hover:border-slate-700'
                }`}
              >
                <div className="p-3">
                  {isEditing ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={editingName}
                        maxLength={MAX_PROJECT_NAME_LENGTH}
                        autoFocus
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename();
                          if (e.key === 'Escape') cancelRename();
                        }}
                        aria-label="Rename project"
                        className="flex-1 min-w-0 rounded-md border border-indigo-500/70 bg-[#0B101B] px-2 py-1 text-xs text-slate-100 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={commitRename}
                        aria-label="Save project name"
                        className="p-1.5 rounded-md bg-indigo-600 text-white hover:bg-indigo-500 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={cancelRename}
                        aria-label="Cancel rename"
                        className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectProject(project.id)}
                      className="w-full text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 rounded-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100 leading-snug line-clamp-2 break-words">
                          {project.name}
                        </span>
                        {project.archived && (
                          <span className="text-[11px] font-medium text-amber-400 shrink-0">
                            Archived
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-400 font-mono tabular-nums">
                        {versionCount > 0 ? `v${project.current_version_number}` : 'Draft'}
                        {' · '}
                        {typeof score === 'number' ? `${score}% ready` : 'Not analyzed'}
                        {' · '}
                        {formatWorkspaceTimestamp(project.updated_at)}
                      </p>
                    </button>
                  )}

                  {/* Project Actions */}
                  {!isEditing && (
                    <div className="mt-2.5 pt-2 border-t border-slate-800/80 flex items-center justify-between gap-1">
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => startRename(project)}
                          title="Rename project"
                          aria-label={`Rename ${project.name}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateProject(project.id)}
                          disabled={isBusy}
                          title="Duplicate project"
                          aria-label={`Duplicate ${project.name}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleArchiveProject(project.id)}
                          disabled={isBusy}
                          title={project.archived ? 'Restore from archive' : 'Archive project'}
                          aria-label={
                            project.archived
                              ? `Restore ${project.name} from archive`
                              : `Archive ${project.name}`
                          }
                          className="p-1.5 rounded-md text-slate-400 hover:text-amber-300 hover:bg-slate-800/80 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {project.archived ? (
                            <ArchiveRestore className="w-3.5 h-3.5" />
                          ) : (
                            <Archive className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onExportProjectJson(project)}
                          title="Export project as JSON"
                          aria-label={`Export ${project.name} as JSON`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-indigo-300 hover:bg-slate-800/80 transition-colors cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => onRequestDeleteProject(project)}
                        disabled={isBusy}
                        title="Delete project"
                        aria-label={`Delete ${project.name}`}
                        className="p-1.5 rounded-md text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Backup, Import, Clear Data & Browser-Local Notice */}
      <div className="p-3.5 border-t border-slate-800/90 bg-[#0B101B] space-y-3 shrink-0">
        {backupFeedback && (
          <div
            role={backupFeedback.tone === 'error' ? 'alert' : 'status'}
            className={`rounded-lg border px-3 py-2 text-xs flex items-start justify-between gap-2 ${
              backupFeedback.tone === 'error'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
            }`}
          >
            <span className="leading-relaxed">{backupFeedback.message}</span>
            <button
              type="button"
              onClick={onDismissBackupFeedback}
              aria-label="Dismiss notification"
              className="text-current opacity-70 hover:opacity-100 shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onExportAllJson}
            disabled={projects.length === 0}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#111827] hover:bg-slate-800 text-xs font-medium text-slate-200 min-h-[38px] px-2.5 transition-colors cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Export All</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isBusy}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#111827] hover:bg-slate-800 text-xs font-medium text-slate-200 min-h-[38px] px-2.5 transition-colors cursor-pointer disabled:opacity-40"
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span>Import JSON</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="hidden"
            aria-label="Import BriefReady JSON backup file"
          />
        </div>

        <button
          type="button"
          onClick={onRequestClearAllData}
          disabled={isBusy}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/15 text-xs font-medium text-rose-300 min-h-[36px] px-3 transition-colors cursor-pointer disabled:opacity-40"
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" />
          <span>Clear All Browser Data</span>
        </button>

        <div className="flex items-start gap-2 text-[11px] text-slate-400 leading-relaxed pt-0.5">
          <HardDrive className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
          <p>
            Saved locally in this browser&apos;s IndexedDB. Data does not sync across devices —
            export a JSON backup to transfer or safeguard projects.
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile / Tablet Drawer Overlay */}
      <div className="lg:hidden fixed inset-0 z-40 flex">
        <div
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
          onClick={onClose}
          aria-hidden="true"
        />
        <aside
          aria-label="Project workspace sidebar"
          className="relative z-10 w-[86vw] max-w-[330px] h-full shadow-2xl"
        >
          {sidebarContent}
        </aside>
      </div>

      {/* Desktop Docked Sidebar */}
      <aside
        aria-label="Project workspace sidebar"
        className="hidden lg:block w-80 shrink-0 sticky top-16 h-[calc(100vh-4rem)]"
      >
        {sidebarContent}
      </aside>
    </>
  );
}
