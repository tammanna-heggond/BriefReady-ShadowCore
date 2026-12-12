import type {
  AnalysisResult,
  ClarificationAnswer,
  CompletenessAssessment,
} from './brief.ts';

export type VersionSnapshotReason =
  | 'initial_analysis'
  | 'accepted_refinement'
  | 'manual_snapshot'
  | 'pre_restore_backup'
  | 'restored_version';

export interface BriefVersionSnapshot {
  id: string;
  version_number: number;
  created_at: string;
  reason: VersionSnapshotReason;
  label: string;
  analysis: AnalysisResult;
  completeness: CompletenessAssessment;
  applied_clarifications: ClarificationAnswer[];
  clarifications_count_in_update?: number;
  restored_from_version?: number;
}

export interface WorkspaceProject {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  archived: boolean;
  archived_at: string | null;
  request_text: string;
  analyzed_request_text: string;
  original_analysis: AnalysisResult | null;
  editable_analysis: AnalysisResult | null;
  draft_answers: Record<string, string>;
  applied_clarifications: ClarificationAnswer[];
  completeness: CompletenessAssessment | null;
  versions: BriefVersionSnapshot[];
  current_version_number: number;
}

export type ProjectSortOption =
  | 'updated_desc'
  | 'updated_asc'
  | 'name_asc'
  | 'completeness_desc';

export type ProjectFilterOption = 'active' | 'archived' | 'all';

export const BACKUP_SCHEMA_VERSION = 'briefready-backup-v1' as const;

export type BackupScope = 'single_project' | 'all_projects';

export interface BriefReadyBackupFile {
  schema: typeof BACKUP_SCHEMA_VERSION;
  exported_at: string;
  app: 'BriefReady';
  scope: BackupScope;
  projects: WorkspaceProject[];
}

export type WorkspaceSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export type BackupImportResult =
  | {
      ok: true;
      scope: BackupScope;
      projects: WorkspaceProject[];
      remappedIdsCount: number;
    }
  | {
      ok: false;
      error: string;
    };
