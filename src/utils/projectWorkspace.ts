import type {
  AnalysisResult,
  ClarificationAnswer,
  PriorityLevel,
} from '../types/brief.ts';
import {
  BACKUP_SCHEMA_VERSION,
  type BackupImportResult,
  type BackupScope,
  type BriefReadyBackupFile,
  type BriefVersionSnapshot,
  type ProjectFilterOption,
  type ProjectSortOption,
  type VersionSnapshotReason,
  type WorkspaceProject,
} from '../types/workspace.ts';
import { validateAnalysisResult } from './apiResponse.ts';
import { evaluateBriefCompleteness, isConfirmedBriefValue } from './completeness.ts';

export const DEFAULT_PROJECT_NAME = 'Untitled Project';
export const MAX_BACKUP_BYTES = 25 * 1024 * 1024;
export const MAX_BACKUP_PROJECTS = 500;
export const MAX_PROJECT_NAME_LENGTH = 120;

const VALID_SNAPSHOT_REASONS = new Set<VersionSnapshotReason>([
  'initial_analysis',
  'accepted_refinement',
  'manual_snapshot',
  'pre_restore_backup',
  'restored_version',
]);

const VALID_PRIORITIES = new Set<PriorityLevel>(['High', 'Medium', 'Low']);

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'gemini_api_key',
  'apikey',
  'api_key',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length < 10) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed);
}

export function generateWorkspaceId(prefix: string): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  const randomPart = Math.random().toString(36).slice(2, 10);
  const timePart = Date.now().toString(36);
  return `${prefix}_${timePart}_${randomPart}`;
}

export function sanitizeProjectName(name: string): string {
  const cleaned = name.replace(/\s+/g, ' ').trim().slice(0, MAX_PROJECT_NAME_LENGTH);
  return cleaned.length > 0 ? cleaned : DEFAULT_PROJECT_NAME;
}

export function deriveProjectName(
  requestText: string,
  analysis?: AnalysisResult | null
): string {
  const title = analysis?.project_brief?.project_title;
  if (title && isConfirmedBriefValue(title)) {
    return sanitizeProjectName(title);
  }
  const firstLine = requestText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length >= 3);
  if (firstLine) {
    const truncated = firstLine.length > 56 ? `${firstLine.slice(0, 56).trim()}…` : firstLine;
    return sanitizeProjectName(truncated);
  }
  return DEFAULT_PROJECT_NAME;
}

export function createEmptyProject(
  name: string = DEFAULT_PROJECT_NAME,
  nowIso: string = new Date().toISOString()
): WorkspaceProject {
  return {
    id: generateWorkspaceId('proj'),
    name: sanitizeProjectName(name),
    created_at: nowIso,
    updated_at: nowIso,
    archived: false,
    archived_at: null,
    request_text: '',
    analyzed_request_text: '',
    original_analysis: null,
    editable_analysis: null,
    draft_answers: {},
    applied_clarifications: [],
    completeness: null,
    versions: [],
    current_version_number: 0,
  };
}

export function duplicateProject(
  source: WorkspaceProject,
  existingIds?: Iterable<string>,
  nowIso: string = new Date().toISOString()
): WorkspaceProject {
  const usedIds = new Set(existingIds ?? []);
  usedIds.add(source.id);

  let nextId = generateWorkspaceId('proj');
  while (usedIds.has(nextId)) {
    nextId = generateWorkspaceId('proj');
  }

  const baseName = source.name.replace(/\s+\(Copy(?:\s+\d+)?\)$/i, '').trim() || DEFAULT_PROJECT_NAME;
  const copyName = sanitizeProjectName(`${baseName} (Copy)`);

  const clonedVersions: BriefVersionSnapshot[] = source.versions.map((snap) => ({
    ...structuredClone(snap),
    id: generateWorkspaceId('ver'),
  }));

  return {
    id: nextId,
    name: copyName,
    created_at: nowIso,
    updated_at: nowIso,
    archived: false,
    archived_at: null,
    request_text: source.request_text,
    analyzed_request_text: source.analyzed_request_text,
    original_analysis: source.original_analysis ? structuredClone(source.original_analysis) : null,
    editable_analysis: source.editable_analysis ? structuredClone(source.editable_analysis) : null,
    draft_answers: { ...source.draft_answers },
    applied_clarifications: structuredClone(source.applied_clarifications),
    completeness: source.completeness ? structuredClone(source.completeness) : null,
    versions: clonedVersions,
    current_version_number: source.current_version_number,
  };
}

export function getLatestVersionSnapshot(project: WorkspaceProject): BriefVersionSnapshot | null {
  if (project.versions.length === 0) return null;
  return project.versions.reduce((latest, current) =>
    current.version_number > latest.version_number ? current : latest
  );
}

export function getNextVersionNumber(project: WorkspaceProject): number {
  const latest = getLatestVersionSnapshot(project);
  return latest ? latest.version_number + 1 : 1;
}

export function hasUnsavedVersionEdits(project: WorkspaceProject): boolean {
  if (!project.editable_analysis) return false;
  const latest = getLatestVersionSnapshot(project);
  if (!latest) return true;
  return JSON.stringify(latest.analysis) !== JSON.stringify(project.editable_analysis);
}

/**
 * Records an initial or re-run analysis as an immutable version snapshot without ever overwriting
 * prior snapshots. If the working brief has unsaved edits relative to the latest snapshot, those
 * edits are preserved in an automatic pre-analysis backup snapshot first.
 */
export function recordAnalysisVersion(
  project: WorkspaceProject,
  analyzedRequestText: string,
  analysis: AnalysisResult,
  nowIso: string = new Date().toISOString()
): WorkspaceProject {
  const existingVersions = project.versions.map((v) => structuredClone(v));
  let nextVersionNumber = getNextVersionNumber(project);

  if (existingVersions.length > 0 && hasUnsavedVersionEdits(project) && project.editable_analysis) {
    const workingClone = structuredClone(project.editable_analysis);
    existingVersions.push({
      id: generateWorkspaceId('ver'),
      version_number: nextVersionNumber,
      created_at: nowIso,
      reason: 'pre_restore_backup',
      label: 'Auto-saved edits before new analysis',
      analysis: workingClone,
      completeness: evaluateBriefCompleteness(workingClone, nowIso),
      applied_clarifications: structuredClone(project.applied_clarifications),
    });
    nextVersionNumber += 1;
  }

  const analysisClone = structuredClone(analysis);
  const completeness = evaluateBriefCompleteness(analysisClone, nowIso);
  const isFirstVersion = existingVersions.length === 0;

  const newSnapshot: BriefVersionSnapshot = {
    id: generateWorkspaceId('ver'),
    version_number: nextVersionNumber,
    created_at: nowIso,
    reason: 'initial_analysis',
    label: isFirstVersion ? 'Initial AI Analysis' : 'Re-analyzed Client Request',
    analysis: analysisClone,
    completeness,
    applied_clarifications: [],
  };

  existingVersions.push(newSnapshot);

  const shouldAutoName =
    project.name === DEFAULT_PROJECT_NAME || project.name.trim().length === 0;

  return {
    ...project,
    name: shouldAutoName ? deriveProjectName(analyzedRequestText, analysisClone) : project.name,
    updated_at: nowIso,
    request_text: analyzedRequestText,
    analyzed_request_text: analyzedRequestText,
    original_analysis: structuredClone(analysisClone),
    editable_analysis: structuredClone(analysisClone),
    draft_answers: {},
    applied_clarifications: [],
    completeness,
    versions: existingVersions,
    current_version_number: newSnapshot.version_number,
  };
}

/**
 * Appends an immutable snapshot when the user accepts a refined brief. Never mutates prior versions.
 */
export function appendRefinementVersionSnapshot(
  project: WorkspaceProject,
  acceptedAnalysis: AnalysisResult,
  newlySubmittedClarifications: ClarificationAnswer[],
  nowIso: string = new Date().toISOString()
): WorkspaceProject {
  const existingVersions = project.versions.map((v) => structuredClone(v));
  const nextVersionNumber = getNextVersionNumber(project);
  const combinedClarifications = [
    ...structuredClone(project.applied_clarifications),
    ...structuredClone(newlySubmittedClarifications),
  ];

  const analysisClone = structuredClone(acceptedAnalysis);
  const completeness = evaluateBriefCompleteness(analysisClone, nowIso);
  const addedCount = newlySubmittedClarifications.length;

  const newSnapshot: BriefVersionSnapshot = {
    id: generateWorkspaceId('ver'),
    version_number: nextVersionNumber,
    created_at: nowIso,
    reason: 'accepted_refinement',
    label: `Accepted Refinement (+${addedCount} ${addedCount === 1 ? 'answer' : 'answers'})`,
    analysis: analysisClone,
    completeness,
    applied_clarifications: structuredClone(combinedClarifications),
    clarifications_count_in_update: addedCount,
  };

  existingVersions.push(newSnapshot);

  return {
    ...project,
    updated_at: nowIso,
    original_analysis: structuredClone(analysisClone),
    editable_analysis: structuredClone(analysisClone),
    draft_answers: {},
    applied_clarifications: combinedClarifications,
    completeness,
    versions: existingVersions,
    current_version_number: newSnapshot.version_number,
  };
}

/**
 * Saves the current working brief (including inline manual edits) as a new immutable version.
 */
export function appendManualVersionSnapshot(
  project: WorkspaceProject,
  customLabel?: string,
  nowIso: string = new Date().toISOString()
): WorkspaceProject {
  if (!project.editable_analysis) {
    return project;
  }

  const existingVersions = project.versions.map((v) => structuredClone(v));
  const nextVersionNumber = getNextVersionNumber(project);
  const analysisClone = structuredClone(project.editable_analysis);
  const completeness = evaluateBriefCompleteness(analysisClone, nowIso);

  const label = customLabel?.trim()
    ? customLabel.trim().slice(0, 80)
    : 'Manual Brief Snapshot';

  const newSnapshot: BriefVersionSnapshot = {
    id: generateWorkspaceId('ver'),
    version_number: nextVersionNumber,
    created_at: nowIso,
    reason: 'manual_snapshot',
    label,
    analysis: analysisClone,
    completeness,
    applied_clarifications: structuredClone(project.applied_clarifications),
  };

  existingVersions.push(newSnapshot);

  return {
    ...project,
    updated_at: nowIso,
    original_analysis: structuredClone(analysisClone),
    editable_analysis: structuredClone(analysisClone),
    completeness,
    versions: existingVersions,
    current_version_number: newSnapshot.version_number,
  };
}

/**
 * Restores a previous version non-destructively:
 * 1. Never overwrites or deletes any existing snapshot.
 * 2. If the current working brief has unsaved edits that differ from the latest snapshot,
 *    automatically captures a `pre_restore_backup` snapshot first.
 * 3. Appends a new `restored_version` snapshot referencing `restored_from_version`.
 */
export function restoreProjectVersion(
  project: WorkspaceProject,
  targetVersionNumber: number,
  nowIso: string = new Date().toISOString()
): WorkspaceProject {
  const target = project.versions.find((v) => v.version_number === targetVersionNumber);
  if (!target) {
    throw new Error(`Version v${targetVersionNumber} was not found in this project's history.`);
  }

  const existingVersions = project.versions.map((v) => structuredClone(v));
  let nextVersionNumber = getNextVersionNumber(project);

  if (hasUnsavedVersionEdits(project) && project.editable_analysis) {
    const workingClone = structuredClone(project.editable_analysis);
    existingVersions.push({
      id: generateWorkspaceId('ver'),
      version_number: nextVersionNumber,
      created_at: nowIso,
      reason: 'pre_restore_backup',
      label: `Auto-saved edits before restoring v${targetVersionNumber}`,
      analysis: workingClone,
      completeness: evaluateBriefCompleteness(workingClone, nowIso),
      applied_clarifications: structuredClone(project.applied_clarifications),
    });
    nextVersionNumber += 1;
  }

  const restoredAnalysis = structuredClone(target.analysis);
  const restoredClarifications = structuredClone(target.applied_clarifications);
  const completeness = evaluateBriefCompleteness(restoredAnalysis, nowIso);

  const restoredSnapshot: BriefVersionSnapshot = {
    id: generateWorkspaceId('ver'),
    version_number: nextVersionNumber,
    created_at: nowIso,
    reason: 'restored_version',
    label: `Restored from v${targetVersionNumber}`,
    analysis: restoredAnalysis,
    completeness,
    applied_clarifications: restoredClarifications,
    restored_from_version: targetVersionNumber,
  };

  existingVersions.push(restoredSnapshot);

  return {
    ...project,
    updated_at: nowIso,
    original_analysis: structuredClone(restoredAnalysis),
    editable_analysis: structuredClone(restoredAnalysis),
    draft_answers: {},
    applied_clarifications: restoredClarifications,
    completeness,
    versions: existingVersions,
    current_version_number: restoredSnapshot.version_number,
  };
}

export function filterAndSortProjects(
  projects: WorkspaceProject[],
  options: {
    search: string;
    filter: ProjectFilterOption;
    sort: ProjectSortOption;
  }
): WorkspaceProject[] {
  const query = options.search.trim().toLowerCase();

  const filtered = projects.filter((project) => {
    if (options.filter === 'active' && project.archived) return false;
    if (options.filter === 'archived' && !project.archived) return false;

    if (!query) return true;
    const titleMatch = project.name.toLowerCase().includes(query);
    const briefTitleMatch = (project.editable_analysis?.project_brief.project_title ?? '')
      .toLowerCase()
      .includes(query);
    const requestMatch = project.request_text.toLowerCase().includes(query);
    return titleMatch || briefTitleMatch || requestMatch;
  });

  return [...filtered].sort((a, b) => {
    switch (options.sort) {
      case 'updated_asc':
        return a.updated_at.localeCompare(b.updated_at);
      case 'name_asc':
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      case 'completeness_desc': {
        const scoreA = a.completeness?.score ?? -1;
        const scoreB = b.completeness?.score ?? -1;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return b.updated_at.localeCompare(a.updated_at);
      }
      case 'updated_desc':
      default:
        return b.updated_at.localeCompare(a.updated_at);
    }
  });
}

export function exportProjectBackup(
  project: WorkspaceProject,
  exportedAt: string = new Date().toISOString()
): BriefReadyBackupFile {
  return {
    schema: BACKUP_SCHEMA_VERSION,
    exported_at: exportedAt,
    app: 'BriefReady',
    scope: 'single_project',
    projects: [structuredClone(project)],
  };
}

export function exportWorkspaceBackup(
  projects: WorkspaceProject[],
  exportedAt: string = new Date().toISOString()
): BriefReadyBackupFile {
  return {
    schema: BACKUP_SCHEMA_VERSION,
    exported_at: exportedAt,
    app: 'BriefReady',
    scope: 'all_projects',
    projects: projects.map((p) => structuredClone(p)),
  };
}

export function buildBackupFilename(
  scope: BackupScope,
  projectName?: string,
  exportedAt: string = new Date().toISOString()
): string {
  const datePart = exportedAt.slice(0, 10);
  if (scope === 'all_projects') {
    return `briefready-workspace-backup-${datePart}.json`;
  }
  const slug = (projectName ?? 'project')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `briefready-${slug || 'project'}-${datePart}.json`;
}

export function downloadJsonBackup(backup: BriefReadyBackupFile, filename: string): void {
  const json = JSON.stringify(backup, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function containsForbiddenKey(value: unknown, depth = 0): string | null {
  if (depth > 30) return 'excessive nesting depth';
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = containsForbiddenKey(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (isRecord(value)) {
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key.toLowerCase())) {
        return key;
      }
      const found = containsForbiddenKey(value[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function parseClarificationAnswers(value: unknown): ClarificationAnswer[] | null {
  if (!Array.isArray(value)) return null;
  const items: ClarificationAnswer[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      !isNonEmptyString(entry.question_id) ||
      !isNonEmptyString(entry.question) ||
      !isNonEmptyString(entry.answer)
    ) {
      return null;
    }
    const item: ClarificationAnswer = {
      question_id: entry.question_id.trim(),
      question: entry.question.trim(),
      answer: entry.answer.trim(),
    };
    if (typeof entry.category === 'string' && entry.category.trim()) {
      item.category = entry.category.trim();
    }
    if (
      typeof entry.priority === 'string' &&
      VALID_PRIORITIES.has(entry.priority as PriorityLevel)
    ) {
      item.priority = entry.priority as PriorityLevel;
    }
    if (isValidIsoTimestamp(entry.answered_at)) {
      item.answered_at = entry.answered_at;
    }
    items.push(item);
  }
  return items;
}

function parseDraftAnswers(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null;
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v !== 'string') return null;
    result[k] = v;
  }
  return result;
}

function parseVersionSnapshots(value: unknown): BriefVersionSnapshot[] | null {
  if (!Array.isArray(value)) return null;
  const snapshots: BriefVersionSnapshot[] = [];
  const seenVersionNumbers = new Set<number>();

  for (const entry of value) {
    if (!isRecord(entry)) return null;
    if (!isNonEmptyString(entry.id)) return null;
    if (
      typeof entry.version_number !== 'number' ||
      !Number.isInteger(entry.version_number) ||
      entry.version_number < 1 ||
      seenVersionNumbers.has(entry.version_number)
    ) {
      return null;
    }
    if (!isValidIsoTimestamp(entry.created_at)) return null;
    if (
      typeof entry.reason !== 'string' ||
      !VALID_SNAPSHOT_REASONS.has(entry.reason as VersionSnapshotReason)
    ) {
      return null;
    }
    if (!isNonEmptyString(entry.label)) return null;

    const validatedAnalysis = validateAnalysisResult(entry.analysis);
    if (!validatedAnalysis) return null;

    const appliedClarifications = parseClarificationAnswers(entry.applied_clarifications ?? []);
    if (!appliedClarifications) return null;

    seenVersionNumbers.add(entry.version_number);

    const snapshot: BriefVersionSnapshot = {
      id: entry.id.trim(),
      version_number: entry.version_number,
      created_at: entry.created_at,
      reason: entry.reason as VersionSnapshotReason,
      label: entry.label.trim().slice(0, 120),
      analysis: validatedAnalysis,
      completeness: evaluateBriefCompleteness(validatedAnalysis, entry.created_at),
      applied_clarifications: appliedClarifications,
    };

    if (
      typeof entry.clarifications_count_in_update === 'number' &&
      Number.isInteger(entry.clarifications_count_in_update) &&
      entry.clarifications_count_in_update >= 0
    ) {
      snapshot.clarifications_count_in_update = entry.clarifications_count_in_update;
    }

    if (
      typeof entry.restored_from_version === 'number' &&
      Number.isInteger(entry.restored_from_version) &&
      entry.restored_from_version >= 1
    ) {
      snapshot.restored_from_version = entry.restored_from_version;
    }

    snapshots.push(snapshot);
  }

  snapshots.sort((a, b) => a.version_number - b.version_number);
  return snapshots;
}

function parseImportedProject(value: unknown): WorkspaceProject | null {
  if (!isRecord(value)) return null;
  if (!isNonEmptyString(value.id)) return null;
  if (typeof value.name !== 'string') return null;
  if (!isValidIsoTimestamp(value.created_at) || !isValidIsoTimestamp(value.updated_at)) {
    return null;
  }
  if (typeof value.archived !== 'boolean') return null;
  if (value.archived_at !== null && !isValidIsoTimestamp(value.archived_at)) return null;
  if (typeof value.request_text !== 'string' || typeof value.analyzed_request_text !== 'string') {
    return null;
  }

  let originalAnalysis: AnalysisResult | null = null;
  if (value.original_analysis !== null) {
    originalAnalysis = validateAnalysisResult(value.original_analysis);
    if (!originalAnalysis) return null;
  }

  let editableAnalysis: AnalysisResult | null = null;
  if (value.editable_analysis !== null) {
    editableAnalysis = validateAnalysisResult(value.editable_analysis);
    if (!editableAnalysis) return null;
  }

  if (editableAnalysis && !originalAnalysis) {
    originalAnalysis = structuredClone(editableAnalysis);
  }

  const draftAnswers = parseDraftAnswers(value.draft_answers ?? {});
  if (!draftAnswers) return null;

  const appliedClarifications = parseClarificationAnswers(value.applied_clarifications ?? []);
  if (!appliedClarifications) return null;

  const versions = parseVersionSnapshots(value.versions ?? []);
  if (!versions) return null;

  const maxVersion = versions.reduce((max, s) => Math.max(max, s.version_number), 0);
  const currentVersionNumber =
    typeof value.current_version_number === 'number' &&
    Number.isInteger(value.current_version_number) &&
    value.current_version_number >= 0
      ? Math.max(value.current_version_number, maxVersion)
      : maxVersion;

  const completeness = editableAnalysis
    ? evaluateBriefCompleteness(editableAnalysis, value.updated_at)
    : null;

  return {
    id: value.id.trim(),
    name: sanitizeProjectName(value.name),
    created_at: value.created_at,
    updated_at: value.updated_at,
    archived: value.archived,
    archived_at: value.archived ? value.archived_at ?? value.updated_at : null,
    request_text: value.request_text,
    analyzed_request_text: value.analyzed_request_text,
    original_analysis: originalAnalysis,
    editable_analysis: editableAnalysis,
    draft_answers: draftAnswers,
    applied_clarifications: appliedClarifications,
    completeness,
    versions,
    current_version_number: currentVersionNumber,
  };
}

/**
 * Strictly validates a BriefReady JSON backup file and remaps any duplicate project IDs
 * (colliding either with existing workspace projects or within the same backup file).
 */
export function validateAndParseBackupJson(
  rawText: string,
  existingProjectIds: Iterable<string> = []
): BackupImportResult {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return { ok: false, error: 'The selected backup file is empty.' };
  }

  if (new TextEncoder().encode(rawText).length > MAX_BACKUP_BYTES) {
    return { ok: false, error: 'Backup file exceeds the 25 MB maximum supported size.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: 'Invalid JSON file. Please select a valid BriefReady JSON backup.',
    };
  }

  const forbidden = containsForbiddenKey(parsed);
  if (forbidden) {
    return {
      ok: false,
      error: `Backup file rejected because it contains an unsupported or disallowed property ("${forbidden}").`,
    };
  }

  if (!isRecord(parsed)) {
    return {
      ok: false,
      error: 'Unsupported backup format. Expected a BriefReady backup JSON object.',
    };
  }

  if (parsed.schema !== BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported backup schema version. Expected "${BACKUP_SCHEMA_VERSION}".`,
    };
  }

  if (parsed.app !== 'BriefReady') {
    return {
      ok: false,
      error: 'This JSON file was not exported by BriefReady.',
    };
  }

  const scope: BackupScope =
    parsed.scope === 'single_project' || parsed.scope === 'all_projects'
      ? parsed.scope
      : 'all_projects';

  if (!Array.isArray(parsed.projects) || parsed.projects.length === 0) {
    return {
      ok: false,
      error: 'Backup file does not contain any projects to import.',
    };
  }

  if (parsed.projects.length > MAX_BACKUP_PROJECTS) {
    return {
      ok: false,
      error: `Backup file contains too many projects (maximum ${MAX_BACKUP_PROJECTS} per import).`,
    };
  }

  const existingSet = new Set(existingProjectIds);
  const usedIds = new Set(existingSet);
  const validatedProjects: WorkspaceProject[] = [];
  let remappedIdsCount = 0;

  for (let i = 0; i < parsed.projects.length; i += 1) {
    const project = parseImportedProject(parsed.projects[i]);
    if (!project) {
      return {
        ok: false,
        error: `Backup file failed validation at project #${i + 1}. Ensure the file was not corrupted or manually altered.`,
      };
    }

    if (usedIds.has(project.id)) {
      let newId = generateWorkspaceId('proj');
      while (usedIds.has(newId)) {
        newId = generateWorkspaceId('proj');
      }
      const collidedWithExisting = existingSet.has(project.id);
      project.id = newId;
      if (collidedWithExisting && !/\(Imported\)$/i.test(project.name)) {
        project.name = sanitizeProjectName(`${project.name} (Imported)`);
      }
      // Also regenerate snapshot IDs on remapped projects for clean isolation
      project.versions = project.versions.map((snap) => ({
        ...snap,
        id: generateWorkspaceId('ver'),
      }));
      remappedIdsCount += 1;
    }

    usedIds.add(project.id);
    validatedProjects.push(project);
  }

  return {
    ok: true,
    scope,
    projects: validatedProjects,
    remappedIdsCount,
  };
}

export function formatVersionReasonLabel(reason: VersionSnapshotReason): string {
  switch (reason) {
    case 'initial_analysis':
      return 'AI Analysis';
    case 'accepted_refinement':
      return 'Accepted Refinement';
    case 'manual_snapshot':
      return 'Manual Snapshot';
    case 'pre_restore_backup':
      return 'Auto Backup';
    case 'restored_version':
      return 'Restored Version';
  }
}

export function formatWorkspaceTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
