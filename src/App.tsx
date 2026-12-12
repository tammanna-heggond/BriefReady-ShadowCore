import {
  AlertTriangle,
  ArchiveRestore,
  Check,
  Download,
  FileDown,
  FolderKanban,
  FolderPlus,
  HardDrive,
  Pencil,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnalysisBreakdown } from './components/AnalysisBreakdown';
import { AnalysisSkeleton } from './components/AnalysisSkeleton';
import { ClientQuestions } from './components/ClientQuestions';
import { CompletenessCard } from './components/CompletenessCard';
import { ConfirmActionModal } from './components/ConfirmActionModal';
import { CopyButton } from './components/CopyButton';
import { DeliverablesChecklist } from './components/DeliverablesChecklist';
import { EditableBrief } from './components/EditableBrief';
import { Header } from './components/Header';
import { PdfPreviewModal } from './components/PdfPreviewModal';
import { ProjectWorkspaceSidebar } from './components/ProjectWorkspaceSidebar';
import { RefinementReviewModal } from './components/RefinementReviewModal';
import { RefinementWorkflow } from './components/RefinementWorkflow';
import { RequestInput } from './components/RequestInput';
import { VersionHistoryPanel } from './components/VersionHistoryPanel';
import { EXAMPLE_REQUESTS, type ExampleRequest } from './data/examples';
import type { AnalysisResult, ClarificationAnswer } from './types/brief';
import type {
  BriefVersionSnapshot,
  WorkspaceProject,
  WorkspaceSaveStatus,
} from './types/workspace';
import { parseAnalyzeApiResponse } from './utils/apiResponse';
import { evaluateBriefCompleteness } from './utils/completeness';
import { formatCompleteDocument } from './utils/formatters';
import { classifyStorageError, projectDb } from './utils/projectDb';
import {
  appendManualVersionSnapshot,
  appendRefinementVersionSnapshot,
  buildBackupFilename,
  createEmptyProject,
  downloadJsonBackup,
  duplicateProject,
  exportProjectBackup,
  exportWorkspaceBackup,
  hasUnsavedVersionEdits,
  MAX_PROJECT_NAME_LENGTH,
  recordAnalysisVersion,
  restoreProjectVersion,
  sanitizeProjectName,
  validateAndParseBackupJson,
} from './utils/projectWorkspace';

type PendingConfirmDialog =
  | { kind: 'delete_project'; project: WorkspaceProject }
  | { kind: 'clear_all_data' }
  | { kind: 'restore_version'; snapshot: BriefVersionSnapshot };

export default function App() {
  // Persistent workspace state
  const [projects, setProjects] = useState<WorkspaceProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [isHydratingWorkspace, setIsHydratingWorkspace] = useState(true);
  const [saveStatus, setSaveStatus] = useState<WorkspaceSaveStatus>('idle');
  const [storageError, setStorageError] = useState<string | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [backupFeedback, setBackupFeedback] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<PendingConfirmDialog | null>(null);
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);

  // Inline header rename state for active project
  const [isRenamingActive, setIsRenamingActive] = useState(false);
  const [activeRenameDraft, setActiveRenameDraft] = useState('');

  // Transient UI state (not persisted per-project)
  const [activeExampleId, setActiveExampleId] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isRefining, setIsRefining] = useState(false);
  const [refineError, setRefineError] = useState<string | null>(null);
  const [refineSuccessMessage, setRefineSuccessMessage] = useState<string | null>(null);
  const [pendingRefinement, setPendingRefinement] = useState<{
    proposed: AnalysisResult;
    submitted: ClarificationAnswer[];
  } | null>(null);
  const [isPdfPreviewOpen, setIsPdfPreviewOpen] = useState(false);

  const resultsRef = useRef<HTMLDivElement | null>(null);
  const inFlightRef = useRef(false);
  const refineInFlightRef = useRef(false);
  const autosaveTimerRef = useRef<number | null>(null);
  const pendingAutosaveProjectRef = useRef<WorkspaceProject | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [projects, activeProjectId]
  );

  const requestText = activeProject?.request_text ?? '';
  const analyzedRequestText = activeProject?.analyzed_request_text ?? '';
  const originalAnalysis = activeProject?.original_analysis ?? null;
  const editableAnalysis = activeProject?.editable_analysis ?? null;
  const draftAnswers = activeProject?.draft_answers ?? {};
  const appliedClarifications = activeProject?.applied_clarifications ?? [];

  const completeBriefText = useMemo(
    () => (editableAnalysis ? formatCompleteDocument(editableAnalysis) : ''),
    [editableAnalysis]
  );

  const completenessAssessment = useMemo(() => {
    if (!editableAnalysis) return null;
    return activeProject?.completeness ?? evaluateBriefCompleteness(editableAnalysis);
  }, [editableAnalysis, activeProject?.completeness]);

  const isBriefModified = useMemo(() => {
    if (!originalAnalysis || !editableAnalysis) return false;
    return (
      JSON.stringify(originalAnalysis.project_brief) !==
      JSON.stringify(editableAnalysis.project_brief)
    );
  }, [originalAnalysis, editableAnalysis]);

  const unsavedVersionEdits = useMemo(
    () => (activeProject ? hasUnsavedVersionEdits(activeProject) : false),
    [activeProject]
  );

  const persistProjectNow = useCallback(async (project: WorkspaceProject) => {
    if (
      autosaveTimerRef.current !== null &&
      pendingAutosaveProjectRef.current?.id === project.id
    ) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
      pendingAutosaveProjectRef.current = null;
    }

    setSaveStatus('saving');
    try {
      await projectDb.saveProject(project);
      setSaveStatus('saved');
      setStorageError(null);
    } catch (err) {
      const classified = classifyStorageError(err);
      setSaveStatus('error');
      setStorageError(classified.message);
    }
  }, []);

  const flushPendingAutosave = useCallback(async () => {
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    const queued = pendingAutosaveProjectRef.current;
    pendingAutosaveProjectRef.current = null;
    if (queued) {
      await persistProjectNow(queued);
    }
  }, [persistProjectNow]);

  const scheduleProjectAutosave = useCallback(
    (project: WorkspaceProject) => {
      pendingAutosaveProjectRef.current = project;
      setSaveStatus('saving');
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
      }
      autosaveTimerRef.current = window.setTimeout(() => {
        const toSave = pendingAutosaveProjectRef.current;
        autosaveTimerRef.current = null;
        pendingAutosaveProjectRef.current = null;
        if (toSave) {
          void persistProjectNow(toSave);
        }
      }, 300);
    },
    [persistProjectNow]
  );

  // Hydrate workspace from IndexedDB on initial mount
  useEffect(() => {
    let cancelled = false;

    const hydrate = async () => {
      try {
        const [storedProjects, storedActiveId] = await Promise.all([
          projectDb.listProjects(),
          projectDb.getActiveProjectId(),
        ]);

        if (cancelled) return;

        if (storedProjects.length > 0) {
          const validActive =
            storedProjects.find((p) => p.id === storedActiveId) ??
            storedProjects.find((p) => !p.archived) ??
            storedProjects[0];

          setProjects(storedProjects);
          setActiveProjectId(validActive.id);
          setSaveStatus('saved');
          setStorageError(null);
        } else {
          const initialProject = createEmptyProject();
          await projectDb.saveProject(initialProject);
          await projectDb.setActiveProjectId(initialProject.id);
          if (cancelled) return;
          setProjects([initialProject]);
          setActiveProjectId(initialProject.id);
          setSaveStatus('saved');
          setStorageError(null);
        }
      } catch (err) {
        if (cancelled) return;
        const classified = classifyStorageError(err);
        const fallback = createEmptyProject();
        setProjects([fallback]);
        setActiveProjectId(fallback.id);
        setSaveStatus('error');
        setStorageError(classified.message);
      } finally {
        if (!cancelled) {
          setIsHydratingWorkspace(false);
        }
      }
    };

    void hydrate();

    return () => {
      cancelled = true;
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
      }
    };
  }, []);

  // Flush any pending debounced write before tab closes
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (pendingAutosaveProjectRef.current) {
        void projectDb.saveProject(pendingAutosaveProjectRef.current);
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  const resetTransientStates = () => {
    setActiveExampleId(null);
    setError(null);
    setRefineError(null);
    setRefineSuccessMessage(null);
    setPendingRefinement(null);
    setIsPdfPreviewOpen(false);
    setIsRenamingActive(false);
  };

  const updateActiveProject = useCallback(
    (
      updater: (current: WorkspaceProject) => WorkspaceProject,
      options?: { immediate?: boolean }
    ) => {
      if (!activeProject) return;
      const updated = updater(activeProject);
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      if (options?.immediate) {
        void persistProjectNow(updated);
      } else {
        scheduleProjectAutosave(updated);
      }
    },
    [activeProject, persistProjectNow, scheduleProjectAutosave]
  );

  // Project Management Handlers
  const handleSelectProject = async (projectId: string) => {
    if (projectId === activeProjectId || inFlightRef.current || refineInFlightRef.current) {
      return;
    }
    await flushPendingAutosave();
    setActiveProjectId(projectId);
    resetTransientStates();
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setIsSidebarOpen(false);
    }
    try {
      await projectDb.setActiveProjectId(projectId);
    } catch (err) {
      setStorageError(classifyStorageError(err).message);
    }
  };

  const handleCreateProject = async () => {
    if (inFlightRef.current || refineInFlightRef.current) return;
    await flushPendingAutosave();
    const fresh = createEmptyProject();
    setProjects((prev) => [fresh, ...prev]);
    setActiveProjectId(fresh.id);
    resetTransientStates();
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setIsSidebarOpen(false);
    }
    await persistProjectNow(fresh);
    try {
      await projectDb.setActiveProjectId(fresh.id);
    } catch (err) {
      setStorageError(classifyStorageError(err).message);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleRenameProject = async (projectId: string, newName: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    const sanitized = sanitizeProjectName(newName);
    if (sanitized === target.name) return;

    const updated: WorkspaceProject = {
      ...target,
      name: sanitized,
      updated_at: new Date().toISOString(),
    };
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
    await persistProjectNow(updated);
  };

  const handleDuplicateProject = async (projectId: string) => {
    if (inFlightRef.current || refineInFlightRef.current) return;
    const source = projects.find((p) => p.id === projectId);
    if (!source) return;
    await flushPendingAutosave();

    const copy = duplicateProject(
      source,
      projects.map((p) => p.id)
    );
    setProjects((prev) => [copy, ...prev]);
    setActiveProjectId(copy.id);
    resetTransientStates();
    await persistProjectNow(copy);
    try {
      await projectDb.setActiveProjectId(copy.id);
    } catch (err) {
      setStorageError(classifyStorageError(err).message);
    }
  };

  const handleToggleArchiveProject = async (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    const nowIso = new Date().toISOString();
    const updated: WorkspaceProject = {
      ...target,
      archived: !target.archived,
      archived_at: !target.archived ? nowIso : null,
      updated_at: nowIso,
    };
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
    await persistProjectNow(updated);
  };

  const handleConfirmDeleteProject = async (target: WorkspaceProject) => {
    setIsConfirmBusy(true);
    try {
      await flushPendingAutosave();
      await projectDb.deleteProject(target.id);

      const remaining = projects.filter((p) => p.id !== target.id);
      if (remaining.length === 0) {
        const fresh = createEmptyProject();
        await projectDb.saveProject(fresh);
        await projectDb.setActiveProjectId(fresh.id);
        setProjects([fresh]);
        setActiveProjectId(fresh.id);
        resetTransientStates();
      } else {
        setProjects(remaining);
        if (activeProjectId === target.id) {
          const nextActive = remaining.find((p) => !p.archived) ?? remaining[0];
          setActiveProjectId(nextActive.id);
          resetTransientStates();
          await projectDb.setActiveProjectId(nextActive.id);
        }
      }
      setSaveStatus('saved');
      setStorageError(null);
      setConfirmDialog(null);
    } catch (err) {
      const classified = classifyStorageError(err);
      setSaveStatus('error');
      setStorageError(classified.message);
      setConfirmDialog(null);
    } finally {
      setIsConfirmBusy(false);
    }
  };

  const handleConfirmClearAllData = async () => {
    setIsConfirmBusy(true);
    try {
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      pendingAutosaveProjectRef.current = null;

      await projectDb.clearAllData();
      const fresh = createEmptyProject();
      await projectDb.saveProject(fresh);
      await projectDb.setActiveProjectId(fresh.id);

      setProjects([fresh]);
      setActiveProjectId(fresh.id);
      resetTransientStates();
      setBackupFeedback({
        tone: 'success',
        message: 'Cleared all locally saved projects from browser storage.',
      });
      setSaveStatus('saved');
      setStorageError(null);
      setConfirmDialog(null);
    } catch (err) {
      const classified = classifyStorageError(err);
      setSaveStatus('error');
      setStorageError(classified.message);
      setConfirmDialog(null);
    } finally {
      setIsConfirmBusy(false);
    }
  };

  // Backup Export & Import Handlers
  const handleExportProjectJson = async (project: WorkspaceProject) => {
    await flushPendingAutosave();
    const latest = projects.find((p) => p.id === project.id) ?? project;
    const backup = exportProjectBackup(latest);
    const filename = buildBackupFilename('single_project', latest.name, backup.exported_at);
    downloadJsonBackup(backup, filename);
    setBackupFeedback({
      tone: 'success',
      message: `Exported "${latest.name}" as JSON backup.`,
    });
  };

  const handleExportAllJson = async () => {
    await flushPendingAutosave();
    if (projects.length === 0) return;
    const backup = exportWorkspaceBackup(projects);
    const filename = buildBackupFilename('all_projects', undefined, backup.exported_at);
    downloadJsonBackup(backup, filename);
    setBackupFeedback({
      tone: 'success',
      message: `Exported ${projects.length} ${projects.length === 1 ? 'project' : 'projects'} as JSON backup.`,
    });
  };

  const handleImportJsonFile = async (file: File) => {
    setBackupFeedback(null);
    try {
      const rawText = await file.text();
      const parsed = validateAndParseBackupJson(
        rawText,
        projects.map((p) => p.id)
      );

      if (!parsed.ok) {
        setBackupFeedback({ tone: 'error', message: parsed.error });
        return;
      }

      await flushPendingAutosave();
      await projectDb.saveProjectsBatch(parsed.projects);

      const importedFirst = parsed.projects[0];
      setProjects((prev) => [...parsed.projects, ...prev]);
      setActiveProjectId(importedFirst.id);
      resetTransientStates();
      await projectDb.setActiveProjectId(importedFirst.id);

      const remapNote =
        parsed.remappedIdsCount > 0
          ? ` (${parsed.remappedIdsCount} duplicate ${
              parsed.remappedIdsCount === 1 ? 'ID was' : 'IDs were'
            } safely remapped)`
          : '';
      setBackupFeedback({
        tone: 'success',
        message: `Imported ${parsed.projects.length} ${
          parsed.projects.length === 1 ? 'project' : 'projects'
        }${remapNote}.`,
      });
      setSaveStatus('saved');
      setStorageError(null);
    } catch (err) {
      const classified = classifyStorageError(err);
      setBackupFeedback({ tone: 'error', message: classified.message });
      setStorageError(classified.message);
    }
  };

  // Version History Handlers
  const handleSaveManualSnapshot = () => {
    if (!activeProject || !activeProject.editable_analysis) return;
    const nextProject = appendManualVersionSnapshot(activeProject);
    setProjects((prev) => prev.map((p) => (p.id === nextProject.id ? nextProject : p)));
    void persistProjectNow(nextProject);
    setRefineSuccessMessage(
      `Saved manual snapshot v${nextProject.current_version_number} to this project's version history.`
    );
  };

  const handleConfirmRestoreVersion = async (snapshot: BriefVersionSnapshot) => {
    if (!activeProject) return;
    setIsConfirmBusy(true);
    try {
      await flushPendingAutosave();
      const hadUnsaved = hasUnsavedVersionEdits(activeProject);
      const restored = restoreProjectVersion(activeProject, snapshot.version_number);
      setProjects((prev) => prev.map((p) => (p.id === restored.id ? restored : p)));
      await persistProjectNow(restored);
      setPendingRefinement(null);
      setRefineError(null);
      setRefineSuccessMessage(
        `Restored v${snapshot.version_number} as new snapshot v${restored.current_version_number}.${
          hadUnsaved ? ' Your previous unsaved edits were preserved automatically.' : ''
        }`
      );
      setConfirmDialog(null);
    } catch (err) {
      setRefineError(err instanceof Error ? err.message : 'Failed to restore version.');
      setConfirmDialog(null);
    } finally {
      setIsConfirmBusy(false);
    }
  };

  // Request Input & Analysis Handlers (Round 3 preserved + IndexedDB persistence)
  const handleChangeText = (value: string) => {
    updateActiveProject((curr) => ({
      ...curr,
      request_text: value,
      updated_at: new Date().toISOString(),
    }));
    if (activeExampleId) {
      const currentExample = EXAMPLE_REQUESTS.find((ex) => ex.id === activeExampleId);
      if (!currentExample || currentExample.text !== value) {
        setActiveExampleId(null);
      }
    }
    if (error) setError(null);
  };

  const handleSelectExample = (example: ExampleRequest) => {
    updateActiveProject((curr) => ({
      ...curr,
      request_text: example.text,
      updated_at: new Date().toISOString(),
    }));
    setActiveExampleId(example.id);
    setError(null);
  };

  const handleLoadQuickExample = () => {
    handleSelectExample(EXAMPLE_REQUESTS[0]);
    const el = document.getElementById('client-request-textarea');
    el?.focus();
  };

  const handleClear = () => {
    if (inFlightRef.current || refineInFlightRef.current) return;
    // If the active project already has saved analysis/versions, start a clean new project so
    // saved history is never wiped accidentally.
    if (activeProject && (activeProject.versions.length > 0 || activeProject.editable_analysis)) {
      void handleCreateProject();
      return;
    }

    updateActiveProject(
      (curr) => ({
        ...curr,
        request_text: '',
        analyzed_request_text: '',
        original_analysis: null,
        editable_analysis: null,
        draft_answers: {},
        applied_clarifications: [],
        completeness: null,
        updated_at: new Date().toISOString(),
      }),
      { immediate: true }
    );
    resetTransientStates();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleAnalyze = async () => {
    if (inFlightRef.current || !activeProject) {
      return;
    }

    const trimmed = requestText.trim();
    if (trimmed.length < 3) {
      setError('Please paste a client project request (at least 3 characters) before analyzing.');
      return;
    }

    const targetProjectSnapshot = activeProject;
    inFlightRef.current = true;
    setIsAnalyzing(true);
    setError(null);
    setRefineError(null);
    setRefineSuccessMessage(null);
    setPendingRefinement(null);

    try {
      const response = await fetch('/api/analyze', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_text: trimmed }),
      });

      const rawText = await response.text();
      const parsed = parseAnalyzeApiResponse({
        ok: response.ok,
        status: response.status,
        contentType: response.headers.get('content-type'),
        redirected: response.redirected,
        rawText,
      });

      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }

      const updatedProject = recordAnalysisVersion(targetProjectSnapshot, trimmed, parsed.analysis);
      setProjects((prev) =>
        prev.map((p) => (p.id === updatedProject.id ? updatedProject : p))
      );
      await persistProjectNow(updatedProject);

      window.setTimeout(() => {
        resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    } catch {
      setError(
        'Could not connect to the BriefReady analysis backend. Ensure the server is running and try again.'
      );
    } finally {
      inFlightRef.current = false;
      setIsAnalyzing(false);
    }
  };

  // Interactive Requirement Refinement Handlers
  const handleChangeDraftAnswer = (questionId: string, answer: string) => {
    updateActiveProject((curr) => ({
      ...curr,
      draft_answers: { ...curr.draft_answers, [questionId]: answer },
      updated_at: new Date().toISOString(),
    }));
    if (refineError) setRefineError(null);
    if (refineSuccessMessage) setRefineSuccessMessage(null);
  };

  const handleClearDrafts = () => {
    if (refineInFlightRef.current) return;
    updateActiveProject(
      (curr) => ({
        ...curr,
        draft_answers: {},
        updated_at: new Date().toISOString(),
      }),
      { immediate: true }
    );
    setRefineError(null);
  };

  const buildSubmittedClarifications = (analysis: AnalysisResult): ClarificationAnswer[] => {
    const items: ClarificationAnswer[] = [];
    const nowIso = new Date().toISOString();

    for (const q of analysis.client_questions) {
      const ans = (draftAnswers[q.id] ?? '').trim();
      if (ans) {
        items.push({
          question_id: q.id,
          question: q.question,
          answer: ans,
          category: q.category,
          priority: q.priority,
          answered_at: nowIso,
        });
      }
    }

    for (const c of analysis.contradictions) {
      const key = `refine-contra-${c.id}`;
      const ans = (draftAnswers[key] ?? '').trim();
      if (ans) {
        items.push({
          question_id: key,
          question: `Resolve contradiction: ${c.description}`,
          answer: ans,
          category: 'Contradiction',
          priority: 'High',
          answered_at: nowIso,
        });
      }
    }

    for (const u of analysis.unclear_requirements) {
      const key = `refine-unclear-${u.id}`;
      const ans = (draftAnswers[key] ?? '').trim();
      if (ans) {
        items.push({
          question_id: key,
          question: `Clarify "${u.term_or_phrase}": ${u.explanation}`,
          answer: ans,
          category: 'Unclear Requirement',
          priority: 'Medium',
          answered_at: nowIso,
        });
      }
    }

    for (const m of analysis.missing_decisions) {
      const key = `refine-missing-${m.id}`;
      const ans = (draftAnswers[key] ?? '').trim();
      if (ans) {
        items.push({
          question_id: key,
          question: `Missing decision (${m.area}): ${m.description}`,
          answer: ans,
          category: m.area,
          priority: m.priority,
          answered_at: nowIso,
        });
      }
    }

    return items;
  };

  const handleGenerateRefinedBrief = async () => {
    if (!editableAnalysis || refineInFlightRef.current) return;

    const newlySubmitted = buildSubmittedClarifications(editableAnalysis);
    if (newlySubmitted.length === 0) {
      setRefineError('Enter at least one clarification answer before regenerating the brief.');
      return;
    }

    const combinedClarifications = [...appliedClarifications, ...newlySubmitted];

    refineInFlightRef.current = true;
    setIsRefining(true);
    setRefineError(null);
    setRefineSuccessMessage(null);

    try {
      const response = await fetch('/api/refine', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          original_request: analyzedRequestText || requestText.trim(),
          previous_analysis: editableAnalysis,
          clarifications: combinedClarifications,
        }),
      });

      const rawText = await response.text();
      const parsed = parseAnalyzeApiResponse({
        ok: response.ok,
        status: response.status,
        contentType: response.headers.get('content-type'),
        redirected: response.redirected,
        rawText,
      });

      if (!parsed.ok) {
        setRefineError(parsed.error);
        return;
      }

      setPendingRefinement({
        proposed: parsed.analysis,
        submitted: newlySubmitted,
      });
    } catch {
      setRefineError(
        'Could not connect to the BriefReady refinement endpoint. Ensure the server is running and try again.'
      );
    } finally {
      refineInFlightRef.current = false;
      setIsRefining(false);
    }
  };

  const handleAcceptRefinement = () => {
    if (!pendingRefinement || !activeProject) return;
    const { proposed, submitted } = pendingRefinement;

    const updatedProject = appendRefinementVersionSnapshot(activeProject, proposed, submitted);
    setProjects((prev) =>
      prev.map((p) => (p.id === updatedProject.id ? updatedProject : p))
    );
    void persistProjectNow(updatedProject);

    setPendingRefinement(null);
    setRefineError(null);
    setRefineSuccessMessage(
      `Saved v${updatedProject.current_version_number}: applied ${submitted.length} clarification ${
        submitted.length === 1 ? 'answer' : 'answers'
      } and updated your project brief, requirement statuses, and deliverables checklist.`
    );
  };

  const handleEditRefinementAnswers = () => {
    setPendingRefinement(null);
  };

  const handleDiscardRefinement = () => {
    setPendingRefinement(null);
  };

  const handleUpdateEditableAnalysis = (nextAnalysis: AnalysisResult) => {
    const nowIso = new Date().toISOString();
    const nextCompleteness = evaluateBriefCompleteness(nextAnalysis, nowIso);
    updateActiveProject((curr) => ({
      ...curr,
      editable_analysis: nextAnalysis,
      completeness: nextCompleteness,
      updated_at: nowIso,
    }));
  };

  const startActiveInlineRename = () => {
    if (!activeProject) return;
    setActiveRenameDraft(activeProject.name);
    setIsRenamingActive(true);
  };

  const commitActiveInlineRename = () => {
    if (!activeProject) return;
    const trimmed = activeRenameDraft.trim();
    if (trimmed) {
      void handleRenameProject(activeProject.id, trimmed);
    }
    setIsRenamingActive(false);
  };

  const isBusyOperations = isAnalyzing || isRefining || isConfirmBusy;

  return (
    <div className="min-h-screen flex flex-col bg-[#0B101B] text-[#F1F5F9] overflow-x-clip">
      <Header
        hasResults={Boolean(editableAnalysis)}
        onLoadQuickExample={handleLoadQuickExample}
        onOpenPdfPreview={() => setIsPdfPreviewOpen(true)}
      />

      <div className="flex-1 flex min-w-0">
        <ProjectWorkspaceSidebar
          isOpen={isSidebarOpen}
          projects={projects}
          activeProjectId={activeProject?.id ?? null}
          isBusy={isBusyOperations}
          backupFeedback={backupFeedback}
          onClose={() => setIsSidebarOpen(false)}
          onSelectProject={(id) => void handleSelectProject(id)}
          onCreateProject={() => void handleCreateProject()}
          onRenameProject={(id, name) => void handleRenameProject(id, name)}
          onDuplicateProject={(id) => void handleDuplicateProject(id)}
          onToggleArchiveProject={(id) => void handleToggleArchiveProject(id)}
          onRequestDeleteProject={(project) =>
            setConfirmDialog({ kind: 'delete_project', project })
          }
          onExportProjectJson={(project) => void handleExportProjectJson(project)}
          onExportAllJson={() => void handleExportAllJson()}
          onImportJsonFile={(file) => void handleImportJsonFile(file)}
          onRequestClearAllData={() => setConfirmDialog({ kind: 'clear_all_data' })}
          onDismissBackupFeedback={() => setBackupFeedback(null)}
        />

        <div className="flex-1 flex flex-col min-w-0">
          <main className="flex-1 w-full max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-8 space-y-6 sm:space-y-8">
            {/* Workspace Context Bar */}
            <section
              aria-label="Active project workspace controls"
              className="rounded-xl border border-slate-800/90 bg-[#111827] px-3.5 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => setIsSidebarOpen((open) => !open)}
                  aria-expanded={isSidebarOpen}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-700/80 bg-[#0D1422] hover:bg-slate-800 text-xs sm:text-sm font-medium text-slate-200 min-h-[38px] px-3 shrink-0 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                >
                  <FolderKanban className="w-4 h-4 text-indigo-400 shrink-0" />
                  <span>Projects</span>
                  <span className="font-mono text-slate-400 tabular-nums">({projects.length})</span>
                </button>

                <div className="min-w-0 flex-1">
                  {isRenamingActive ? (
                    <div className="flex items-center gap-1.5 max-w-md">
                      <input
                        type="text"
                        value={activeRenameDraft}
                        maxLength={MAX_PROJECT_NAME_LENGTH}
                        autoFocus
                        onChange={(e) => setActiveRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitActiveInlineRename();
                          if (e.key === 'Escape') setIsRenamingActive(false);
                        }}
                        aria-label="Rename active project"
                        className="flex-1 min-w-0 rounded-md border border-indigo-500/70 bg-[#0B101B] px-2.5 py-1 text-sm text-slate-100 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={commitActiveInlineRename}
                        aria-label="Save active project name"
                        className="p-1.5 rounded-md bg-indigo-600 text-white hover:bg-indigo-500 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsRenamingActive(false)}
                        aria-label="Cancel active project rename"
                        className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 min-w-0">
                      <h1 className="text-sm sm:text-base font-semibold text-slate-100 truncate">
                        {isHydratingWorkspace
                          ? 'Loading workspace…'
                          : activeProject?.name ?? 'Untitled Project'}
                      </h1>
                      {activeProject && (
                        <button
                          type="button"
                          onClick={startActiveInlineRename}
                          title="Rename project"
                          aria-label="Rename active project"
                          className="p-1 rounded-md text-slate-500 hover:text-slate-200 hover:bg-slate-800/80 transition-colors shrink-0 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  {activeProject && (
                    <p className="text-xs text-slate-400 font-mono tabular-nums truncate">
                      {activeProject.versions.length > 0
                        ? `v${activeProject.current_version_number} (${activeProject.versions.length} ${
                            activeProject.versions.length === 1 ? 'snapshot' : 'snapshots'
                          })`
                        : 'Draft'}
                      {completenessAssessment ? ` · ${completenessAssessment.score}% ready` : ''}
                      {' · '}
                      {saveStatus === 'saving'
                        ? 'Saving to browser…'
                        : saveStatus === 'error'
                        ? 'Local save failed'
                        : 'Saved locally'}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {activeProject?.archived && (
                  <button
                    type="button"
                    onClick={() => void handleToggleArchiveProject(activeProject.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-medium text-amber-300 min-h-[36px] px-3 transition-colors cursor-pointer"
                  >
                    <ArchiveRestore className="w-3.5 h-3.5 shrink-0" />
                    <span>Restore Project</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleCreateProject()}
                  disabled={isBusyOperations}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0D1422] hover:bg-slate-800 text-xs font-medium text-slate-200 min-h-[36px] px-3 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span className="hidden sm:inline">New</span>
                </button>

                {activeProject && (
                  <button
                    type="button"
                    onClick={() => void handleExportProjectJson(activeProject)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0D1422] hover:bg-slate-800 text-xs font-medium text-slate-200 min-h-[36px] px-3 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    <span className="hidden sm:inline">Export JSON</span>
                  </button>
                )}
              </div>
            </section>

            {/* Storage / Quota Error Banner */}
            {storageError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <div className="text-xs sm:text-sm text-rose-100 leading-relaxed">
                    <span className="font-semibold">Browser storage warning: </span>
                    {storageError}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleExportAllJson()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white min-h-[36px] px-3 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Backup</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStorageError(null)}
                    aria-label="Dismiss storage warning"
                    className="p-1.5 rounded-md text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            <RequestInput
              requestText={requestText}
              activeExampleId={activeExampleId}
              isAnalyzing={isAnalyzing}
              error={error}
              hasResults={Boolean(editableAnalysis)}
              onChangeText={handleChangeText}
              onSelectExample={handleSelectExample}
              onAnalyze={handleAnalyze}
              onClear={handleClear}
            />

            {isAnalyzing && <AnalysisSkeleton />}

            {!isAnalyzing && !editableAnalysis && (
              <section
                aria-label="How BriefReady structures client requests"
                className="rounded-xl border border-slate-800/80 bg-[#111827]/60 p-6 sm:p-8"
              >
                <h2 className="text-sm font-semibold text-slate-200 mb-5">
                  What BriefReady extracts and preserves for every project
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-8">
                  <div className="space-y-1.5">
                    <p className="text-xs font-mono text-emerald-400">01. Verified Evidence</p>
                    <h3 className="text-sm font-semibold text-slate-100">
                      Deterministic verification &amp; assumption blocking
                    </h3>
                    <p className="text-sm text-slate-400 leading-relaxed">
                      Every confirmed requirement is traced verbatim to source input. Speculative
                      assumptions, contradictions, and vague wording are reclassified as Unclear.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-xs font-mono text-amber-400">02. Interactive Refinement</p>
                    <h3 className="text-sm font-semibold text-slate-100">
                      Answer questions, compare diffs, and snapshot versions
                    </h3>
                    <p className="text-sm text-slate-400 leading-relaxed">
                      Resolve unclear items step by step, inspect proposed changes before accepting,
                      and compare or restore earlier brief snapshots without losing prior versions.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-xs font-mono text-indigo-400">03. Persistent Local Workspace</p>
                    <h3 className="text-sm font-semibold text-slate-100">
                      IndexedDB autosave, JSON backups, and executive PDF export
                    </h3>
                    <p className="text-sm text-slate-400 leading-relaxed">
                      Projects stay saved in this browser across refreshes with validated JSON
                      export/import and client-ready PDF reporting.
                    </p>
                  </div>
                </div>
              </section>
            )}

            {!isAnalyzing &&
              activeProject &&
              editableAnalysis &&
              originalAnalysis &&
              completenessAssessment && (
                <div
                  ref={resultsRef}
                  className="space-y-8 sm:space-y-10 scroll-mt-28 md:scroll-mt-24"
                >
                  <CompletenessCard
                    assessment={completenessAssessment}
                    onOpenPdfPreview={() => setIsPdfPreviewOpen(true)}
                  />

                  <AnalysisBreakdown
                    analysis={editableAnalysis}
                    originalRequest={analyzedRequestText}
                  />

                  <RefinementWorkflow
                    analysis={editableAnalysis}
                    originalRequest={analyzedRequestText}
                    draftAnswers={draftAnswers}
                    appliedClarifications={appliedClarifications}
                    isRefining={isRefining}
                    refineError={refineError}
                    refineSuccessMessage={refineSuccessMessage}
                    onChangeAnswer={handleChangeDraftAnswer}
                    onClearDrafts={handleClearDrafts}
                    onGenerateRefinedBrief={handleGenerateRefinedBrief}
                  />

                  <EditableBrief
                    brief={editableAnalysis.project_brief}
                    isModified={isBriefModified}
                    onChange={(updatedBrief) =>
                      handleUpdateEditableAnalysis({
                        ...editableAnalysis,
                        project_brief: updatedBrief,
                      })
                    }
                    onReset={() =>
                      handleUpdateEditableAnalysis({
                        ...editableAnalysis,
                        project_brief: structuredClone(originalAnalysis.project_brief),
                      })
                    }
                  />

                  <DeliverablesChecklist
                    items={editableAnalysis.deliverables_checklist}
                    onChange={(updatedChecklist) =>
                      handleUpdateEditableAnalysis({
                        ...editableAnalysis,
                        deliverables_checklist: updatedChecklist,
                      })
                    }
                  />

                  <ClientQuestions
                    questions={editableAnalysis.client_questions}
                    onChange={(updatedQuestions) =>
                      handleUpdateEditableAnalysis({
                        ...editableAnalysis,
                        client_questions: updatedQuestions,
                      })
                    }
                  />

                  <VersionHistoryPanel
                    versions={activeProject.versions}
                    currentWorkingAnalysis={editableAnalysis}
                    currentVersionNumber={activeProject.current_version_number}
                    hasUnsavedEdits={unsavedVersionEdits}
                    onSaveManualSnapshot={handleSaveManualSnapshot}
                    onRequestRestoreVersion={(snapshot) =>
                      setConfirmDialog({ kind: 'restore_version', snapshot })
                    }
                  />

                  {/* Export & New Project Action Strip */}
                  <section className="rounded-xl border border-slate-800 bg-[#111827] px-4 sm:px-6 py-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-semibold text-slate-100">
                        Ready to share, archive, or back up your brief?
                      </h2>
                      <p className="mt-0.5 text-xs sm:text-sm text-slate-400">
                        Download an executive PDF, export this project as JSON, or start a new
                        project without losing your saved history.
                      </p>
                    </div>
                    <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCreateProject()}
                        className="inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium text-slate-300 border border-slate-700/80 hover:bg-slate-800/70 hover:text-white transition-colors whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[40px] px-4 py-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                      >
                        <FolderPlus className="w-4 h-4 shrink-0" />
                        <span>New Project</span>
                      </button>
                      <CopyButton
                        text={completeBriefText}
                        label="Copy Complete Brief"
                        copiedLabel="Complete Brief Copied"
                        variant="secondary"
                        className="w-full sm:w-auto"
                      />
                      <button
                        type="button"
                        onClick={() => setIsPdfPreviewOpen(true)}
                        className="inline-flex items-center justify-center gap-2 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-500 transition-colors whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[40px] px-4 py-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                      >
                        <FileDown className="w-4 h-4 shrink-0" />
                        <span>Preview &amp; Export PDF</span>
                      </button>
                    </div>
                  </section>
                </div>
              )}
          </main>

          <footer className="border-t border-slate-800/70 py-6 mt-8">
            <div className="max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500 text-center sm:text-left">
              <span>BriefReady 4.0 · Team ShadowCore · Persistent Project Workspace</span>
              <span className="inline-flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-slate-600" />
                <span>Stored locally in IndexedDB · Does not sync across devices</span>
              </span>
            </div>
          </footer>
        </div>
      </div>

      {pendingRefinement && editableAnalysis && (
        <RefinementReviewModal
          currentAnalysis={editableAnalysis}
          proposedAnalysis={pendingRefinement.proposed}
          submittedClarifications={pendingRefinement.submitted}
          onAccept={handleAcceptRefinement}
          onEditAnswers={handleEditRefinementAnswers}
          onDiscard={handleDiscardRefinement}
        />
      )}

      {isPdfPreviewOpen && editableAnalysis && (
        <PdfPreviewModal
          analysis={editableAnalysis}
          appliedClarifications={appliedClarifications}
          onClose={() => setIsPdfPreviewOpen(false)}
        />
      )}

      {confirmDialog?.kind === 'delete_project' && (
        <ConfirmActionModal
          title="Delete project?"
          description={`Permanently remove "${confirmDialog.project.name}" and its ${confirmDialog.project.versions.length} saved version ${
            confirmDialog.project.versions.length === 1 ? 'snapshot' : 'snapshots'
          } from this browser's IndexedDB storage.`}
          details={[
            'This action cannot be undone unless you previously exported a JSON backup.',
            'Other saved projects in your workspace will remain untouched.',
          ]}
          confirmLabel="Delete Project"
          tone="danger"
          isBusy={isConfirmBusy}
          onConfirm={() => void handleConfirmDeleteProject(confirmDialog.project)}
          onCancel={() => setConfirmDialog(null)}
        />
      )}

      {confirmDialog?.kind === 'clear_all_data' && (
        <ConfirmActionModal
          title="Clear all browser data?"
          description={`Permanently delete all ${projects.length} saved ${
            projects.length === 1 ? 'project' : 'projects'
          } and version history stored in this browser's IndexedDB.`}
          details={[
            'Consider clicking "Export All" first if you want a local JSON backup.',
            'A fresh blank workspace will be initialized immediately after clearing.',
          ]}
          confirmLabel="Clear All Data"
          tone="danger"
          isBusy={isConfirmBusy}
          onConfirm={() => void handleConfirmClearAllData()}
          onCancel={() => setConfirmDialog(null)}
        />
      )}

      {confirmDialog?.kind === 'restore_version' && (
        <ConfirmActionModal
          title={`Restore version v${confirmDialog.snapshot.version_number}?`}
          description={`Restore "${confirmDialog.snapshot.label}" (${confirmDialog.snapshot.completeness.score}% ready) as the active working brief.`}
          details={[
            'No previous snapshots will be overwritten or deleted.',
            unsavedVersionEdits
              ? 'Your current unsaved brief edits will be auto-saved as a backup snapshot before restoring.'
              : 'A new restored version snapshot will be appended to your version history.',
          ]}
          confirmLabel={`Restore v${confirmDialog.snapshot.version_number}`}
          tone="primary"
          isBusy={isConfirmBusy}
          onConfirm={() => void handleConfirmRestoreVersion(confirmDialog.snapshot)}
          onCancel={() => setConfirmDialog(null)}
        />
      )}
    </div>
  );
}
