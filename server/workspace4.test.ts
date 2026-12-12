import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import type { AnalysisResult, ClarificationAnswer } from '../src/types/brief.ts';
import { BACKUP_SCHEMA_VERSION } from '../src/types/workspace.ts';
import {
  classifyStorageError,
  ProjectDatabase,
  WorkspaceStorageError,
} from '../src/utils/projectDb.ts';
import {
  appendManualVersionSnapshot,
  appendRefinementVersionSnapshot,
  createEmptyProject,
  duplicateProject,
  exportProjectBackup,
  exportWorkspaceBackup,
  filterAndSortProjects,
  hasUnsavedVersionEdits,
  recordAnalysisVersion,
  restoreProjectVersion,
  sanitizeProjectName,
  validateAndParseBackupJson,
} from '../src/utils/projectWorkspace.ts';
import { computeRefinementDiff } from '../src/utils/refinementDiff.ts';

function makeInitialAnalysis(): AnalysisResult {
  return {
    sufficient_detail: false,
    sufficiency_note: 'Budget and launch date are still unconfirmed.',
    confirmed_requirements: [
      {
        id: 'req-1',
        category: 'Platform',
        requirement: 'Responsive web portal for client onboarding',
        evidence: 'Build a responsive web portal for client onboarding',
        source: 'original_request',
        evidence_verified: true,
        evidence_span: { start: 0, end: 49 },
      },
    ],
    unclear_requirements: [
      {
        id: 'unc-1',
        term_or_phrase: 'fast turnaround',
        issue_type: 'vague',
        explanation: 'No concrete target launch date was stated.',
        evidence: 'we need a fast turnaround',
        clarification_needed: 'What exact launch date is required?',
      },
    ],
    contradictions: [],
    missing_decisions: [
      {
        id: 'mis-1',
        area: 'Budget',
        description: 'No approved budget range provided.',
        why_it_matters: 'Determines engineering scope and staffing.',
        priority: 'High',
      },
    ],
    project_brief: {
      project_title: 'Client Onboarding Web Portal',
      project_summary: 'Responsive web portal for client onboarding.',
      project_objectives: ['Streamline client onboarding through a web portal'],
      target_audience: 'New B2B agency clients',
      platform_and_scope: 'Responsive web application',
      confirmed_features: ['Client onboarding intake form'],
      timeline_and_deadline: 'To be confirmed',
      budget: 'To be confirmed',
      content_and_assets: 'To be confirmed',
      responsibilities: 'To be confirmed',
      acceptance_criteria: 'To be confirmed',
    },
    deliverables_checklist: [
      {
        id: 'del-1',
        title: 'Responsive onboarding intake form',
        details: 'Multi-step intake UI for new clients',
        evidence: 'Build a responsive web portal for client onboarding',
        checked: false,
        source: 'original_request',
      },
    ],
    client_questions: [
      {
        id: 'q-1',
        priority: 'High',
        category: 'Budget',
        question: 'What is the approved budget range for this portal?',
        reason: 'Budget is currently unconfirmed.',
      },
      {
        id: 'q-2',
        priority: 'High',
        category: 'Timeline',
        question: 'What is the target launch date?',
        reason: '"Fast turnaround" does not specify a calendar deadline.',
      },
    ],
  };
}

function makeRefinedAnalysis(): AnalysisResult {
  const base = makeInitialAnalysis();
  return {
    ...base,
    sufficient_detail: true,
    sufficiency_note: 'Core scope, budget, and launch deadline are confirmed.',
    confirmed_requirements: [
      ...base.confirmed_requirements,
      {
        id: 'req-2',
        category: 'Budget',
        requirement: 'Approved fixed budget of $18,000',
        evidence: 'Approved budget is $18,000.',
        source: 'clarification',
        source_question_id: 'q-1',
        evidence_verified: true,
      },
      {
        id: 'req-3',
        category: 'Timeline',
        requirement: 'Target launch deadline is June 15, 2026',
        evidence: 'Target launch is June 15, 2026.',
        source: 'clarification',
        source_question_id: 'q-2',
        evidence_verified: true,
      },
    ],
    unclear_requirements: [],
    missing_decisions: [],
    project_brief: {
      ...base.project_brief,
      confirmed_features: [
        'Client onboarding intake form',
        'Automated onboarding confirmation email',
      ],
      timeline_and_deadline: 'Launch by June 15, 2026',
      budget: '$18,000 fixed',
    },
    deliverables_checklist: [
      ...base.deliverables_checklist,
      {
        id: 'del-2',
        title: 'Automated onboarding confirmation email workflow',
        details: 'Send summary confirmation upon intake completion',
        evidence: 'Include automated confirmation email upon intake completion.',
        checked: false,
        source: 'clarification',
      },
    ],
    client_questions: [],
  };
}

test('IndexedDB persists full project state and restores identically after simulated refresh', async () => {
  const sharedIdbFactory = new IDBFactory();
  const dbName = 'briefready_test_refresh';

  const dbBeforeRefresh = new ProjectDatabase({ idbFactory: sharedIdbFactory, dbName });

  const initialReq = 'Build a responsive web portal for client onboarding; we need a fast turnaround.';
  let project = createEmptyProject('Untitled Project', '2026-04-01T10:00:00.000Z');
  project = recordAnalysisVersion(
    project,
    initialReq,
    makeInitialAnalysis(),
    '2026-04-01T10:05:00.000Z'
  );

  // Save draft clarification answers + apply refinement
  project.draft_answers = { 'q-1': 'Approved budget is $18,000.' };
  const answers: ClarificationAnswer[] = [
    {
      question_id: 'q-1',
      question: 'What is the approved budget range for this portal?',
      answer: 'Approved budget is $18,000.',
      category: 'Budget',
      priority: 'High',
      answered_at: '2026-04-01T10:10:00.000Z',
    },
    {
      question_id: 'q-2',
      question: 'What is the target launch date?',
      answer: 'Target launch is June 15, 2026.',
      category: 'Timeline',
      priority: 'High',
      answered_at: '2026-04-01T10:10:00.000Z',
    },
  ];

  project = appendRefinementVersionSnapshot(
    project,
    makeRefinedAnalysis(),
    answers,
    '2026-04-01T10:12:00.000Z'
  );
  // Keep an in-progress draft answer as well to verify draft persistence
  project = { ...project, draft_answers: { 'extra-note': 'Confirm brand font file.' } };

  await dbBeforeRefresh.saveProject(project);
  await dbBeforeRefresh.setActiveProjectId(project.id);
  dbBeforeRefresh.close();

  // Simulate full browser reload with a fresh ProjectDatabase instance on the same IndexedDB backend
  const dbAfterRefresh = new ProjectDatabase({ idbFactory: sharedIdbFactory, dbName });
  const restoredProjects = await dbAfterRefresh.listProjects();
  const restoredActiveId = await dbAfterRefresh.getActiveProjectId();

  assert.equal(restoredProjects.length, 1);
  assert.equal(restoredActiveId, project.id);

  const restored = restoredProjects[0];
  assert.equal(restored.name, 'Client Onboarding Web Portal');
  assert.equal(restored.analyzed_request_text, initialReq);
  assert.equal(restored.applied_clarifications.length, 2);
  assert.equal(restored.draft_answers['extra-note'], 'Confirm brand font file.');
  assert.equal(restored.versions.length, 2);
  assert.equal(restored.versions[0].version_number, 1);
  assert.equal(restored.versions[1].version_number, 2);
  assert.equal(restored.current_version_number, 2);
  assert.ok(restored.completeness);
  assert.equal(restored.completeness.score, restored.versions[1].completeness.score);
  assert.ok(restored.versions[1].completeness.score > restored.versions[0].completeness.score);

  dbAfterRefresh.close();
});

test('Project CRUD: create, rename, duplicate, archive/restore, search, sort, delete, and clearAllData', async () => {
  const db = new ProjectDatabase({
    idbFactory: new IDBFactory(),
    dbName: 'briefready_test_crud',
  });

  const p1 = recordAnalysisVersion(
    createEmptyProject('Alpha CRM', '2026-04-01T09:00:00.000Z'),
    'Build Alpha CRM dashboard',
    makeInitialAnalysis(),
    '2026-04-01T09:05:00.000Z'
  );
  const p2 = recordAnalysisVersion(
    createEmptyProject('Beta Portal', '2026-04-02T09:00:00.000Z'),
    'Build Beta client portal',
    makeRefinedAnalysis(),
    '2026-04-02T09:05:00.000Z'
  );

  // Rename p1
  const renamedP1 = {
    ...p1,
    name: sanitizeProjectName('  Alpha Enterprise CRM  '),
    updated_at: '2026-04-03T12:00:00.000Z',
  };
  assert.equal(renamedP1.name, 'Alpha Enterprise CRM');

  // Duplicate p2 and verify deep isolation
  const dupP2 = duplicateProject(p2, [renamedP1.id, p2.id], '2026-04-04T08:00:00.000Z');
  assert.notEqual(dupP2.id, p2.id);
  assert.equal(dupP2.name, 'Beta Portal (Copy)');
  assert.notEqual(dupP2.versions[0].id, p2.versions[0].id);
  dupP2.editable_analysis!.project_brief.budget = '$25,000';
  assert.equal(p2.editable_analysis!.project_brief.budget, '$18,000 fixed');

  // Archive p2
  const archivedP2 = {
    ...p2,
    archived: true,
    archived_at: '2026-04-04T09:00:00.000Z',
  };

  await db.saveProjectsBatch([renamedP1, archivedP2, dupP2]);
  const all = await db.listProjects();
  assert.equal(all.length, 3);

  // Filter active vs archived
  const activeOnly = filterAndSortProjects(all, {
    search: '',
    filter: 'active',
    sort: 'updated_desc',
  });
  assert.equal(activeOnly.length, 2);
  assert.equal(activeOnly[0].id, dupP2.id);

  const archivedOnly = filterAndSortProjects(all, {
    search: '',
    filter: 'archived',
    sort: 'updated_desc',
  });
  assert.equal(archivedOnly.length, 1);
  assert.equal(archivedOnly[0].id, archivedP2.id);

  // Search by name / request text
  const searchAlpha = filterAndSortProjects(all, {
    search: 'enterprise',
    filter: 'all',
    sort: 'name_asc',
  });
  assert.equal(searchAlpha.length, 1);
  assert.equal(searchAlpha[0].id, renamedP1.id);

  // Sort by name A-Z and completeness descending
  const sortedByName = filterAndSortProjects(all, {
    search: '',
    filter: 'all',
    sort: 'name_asc',
  });
  assert.equal(sortedByName[0].name, 'Alpha Enterprise CRM');

  const sortedByCompleteness = filterAndSortProjects(all, {
    search: '',
    filter: 'all',
    sort: 'completeness_desc',
  });
  assert.ok(
    (sortedByCompleteness[0].completeness?.score ?? 0) >=
      (sortedByCompleteness[2].completeness?.score ?? 0)
  );

  // Delete single project
  await db.deleteProject(dupP2.id);
  assert.equal((await db.listProjects()).length, 2);
  assert.equal(await db.getProject(dupP2.id), null);

  // Clear all browser data
  await db.setActiveProjectId(renamedP1.id);
  await db.clearAllData();
  assert.equal((await db.listProjects()).length, 0);
  assert.equal(await db.getActiveProjectId(), null);

  db.close();
});

test('Version history comparison and non-destructive restoration never overwrite prior snapshots', () => {
  let project = createEmptyProject('Portal Brief', '2026-04-01T10:00:00.000Z');
  project = recordAnalysisVersion(
    project,
    'Build a responsive web portal for client onboarding.',
    makeInitialAnalysis(),
    '2026-04-01T10:01:00.000Z'
  );
  project = appendRefinementVersionSnapshot(
    project,
    makeRefinedAnalysis(),
    [
      {
        question_id: 'q-1',
        question: 'What is the approved budget?',
        answer: '$18,000 fixed',
      },
    ],
    '2026-04-01T10:10:00.000Z'
  );

  // Compare v1 vs v2 using computeRefinementDiff
  const diff = computeRefinementDiff(project.versions[0].analysis, project.versions[1].analysis);
  assert.equal(diff.hasChanges, true);
  assert.ok(diff.completenessDelta > 0);
  assert.ok(diff.briefFieldChanges.some((c) => c.field === 'budget' && c.resolvedFromTbc));
  assert.ok(diff.briefFieldChanges.some((c) => c.field === 'timeline_and_deadline' && c.resolvedFromTbc));
  assert.equal(diff.addedDeliverables.length, 1);

  // Save a manual snapshot v3
  const editedForManual = structuredClone(project.editable_analysis!);
  editedForManual.project_brief.responsibilities = 'Client approves copy; agency builds portal.';
  project = { ...project, editable_analysis: editedForManual };
  assert.equal(hasUnsavedVersionEdits(project), true);
  project = appendManualVersionSnapshot(project, 'Added responsibilities', '2026-04-01T10:15:00.000Z');
  assert.equal(project.versions.length, 3);
  assert.equal(project.current_version_number, 3);

  // Make an unsaved inline edit on top of v3, then restore v1
  const unsavedWorking = structuredClone(project.editable_analysis!);
  unsavedWorking.project_brief.acceptance_criteria = 'Passes WCAG AA and mobile QA.';
  project = { ...project, editable_analysis: unsavedWorking };
  assert.equal(hasUnsavedVersionEdits(project), true);

  const restored = restoreProjectVersion(project, 1, '2026-04-01T10:20:00.000Z');

  // Must NOT overwrite v1, v2, or v3:
  // v4 = pre_restore_backup capturing the unsaved edits
  // v5 = restored_version pointing back to v1
  assert.equal(restored.versions.length, 5);
  assert.equal(restored.versions[0].version_number, 1);
  assert.equal(restored.versions[1].version_number, 2);
  assert.equal(restored.versions[2].version_number, 3);
  assert.equal(restored.versions[3].version_number, 4);
  assert.equal(restored.versions[3].reason, 'pre_restore_backup');
  assert.equal(
    restored.versions[3].analysis.project_brief.acceptance_criteria,
    'Passes WCAG AA and mobile QA.'
  );
  assert.equal(restored.versions[4].version_number, 5);
  assert.equal(restored.versions[4].reason, 'restored_version');
  assert.equal(restored.versions[4].restored_from_version, 1);
  assert.equal(restored.current_version_number, 5);
  assert.equal(restored.editable_analysis!.project_brief.budget, 'To be confirmed');

  // Original v2 must still remain intact
  assert.equal(restored.versions[1].analysis.project_brief.budget, '$18,000 fixed');
});

test('JSON backup export, valid import, duplicate ID remapping, and malformed file rejection', async () => {
  let project = createEmptyProject('Backup Test Project', '2026-04-05T10:00:00.000Z');
  project = recordAnalysisVersion(
    project,
    'Build a responsive web portal for client onboarding.',
    makeInitialAnalysis(),
    '2026-04-05T10:05:00.000Z'
  );

  // 1. Single project export + clean import into empty workspace
  const singleBackup = exportProjectBackup(project, '2026-04-05T10:10:00.000Z');
  assert.equal(singleBackup.schema, BACKUP_SCHEMA_VERSION);
  assert.equal(singleBackup.scope, 'single_project');
  const serializedSingle = JSON.stringify(singleBackup);
  assert.equal(serializedSingle.includes('GEMINI_API_KEY'), false);

  const cleanImport = validateAndParseBackupJson(serializedSingle, []);
  assert.equal(cleanImport.ok, true);
  if (cleanImport.ok) {
    assert.equal(cleanImport.projects.length, 1);
    assert.equal(cleanImport.remappedIdsCount, 0);
    assert.equal(cleanImport.projects[0].id, project.id);
    assert.equal(cleanImport.projects[0].versions.length, 1);
  }

  // 2. Duplicate ID collision against existing workspace IDs must remap safely
  const collidingImport = validateAndParseBackupJson(serializedSingle, [project.id]);
  assert.equal(collidingImport.ok, true);
  if (collidingImport.ok) {
    assert.equal(collidingImport.remappedIdsCount, 1);
    assert.notEqual(collidingImport.projects[0].id, project.id);
    assert.match(collidingImport.projects[0].name, /\(Imported\)$/);
  }

  // 3. Duplicate IDs inside the same all-projects backup file must also remap safely
  const dupInsideBackup = exportWorkspaceBackup([project, structuredClone(project)]);
  const dupInsideImport = validateAndParseBackupJson(JSON.stringify(dupInsideBackup), []);
  assert.equal(dupInsideImport.ok, true);
  if (dupInsideImport.ok) {
    assert.equal(dupInsideImport.projects.length, 2);
    assert.equal(dupInsideImport.remappedIdsCount, 1);
    assert.notEqual(dupInsideImport.projects[0].id, dupInsideImport.projects[1].id);
  }

  // 4. Reject malformed JSON
  const malformed = validateAndParseBackupJson('{ not valid json');
  assert.equal(malformed.ok, false);

  // 5. Reject unsupported schema version
  const wrongSchema = validateAndParseBackupJson(
    JSON.stringify({ ...singleBackup, schema: 'briefready-backup-v999' })
  );
  assert.equal(wrongSchema.ok, false);

  // 6. Reject empty projects array
  const emptyProjects = validateAndParseBackupJson(
    JSON.stringify({ ...singleBackup, projects: [] })
  );
  assert.equal(emptyProjects.ok, false);

  // 7. Reject corrupted nested AnalysisResult
  const corrupted = structuredClone(singleBackup);
  (corrupted.projects[0].editable_analysis as unknown as Record<string, unknown>).project_brief =
    'invalid';
  const corruptedResult = validateAndParseBackupJson(JSON.stringify(corrupted));
  assert.equal(corruptedResult.ok, false);

  // 8. Reject prototype pollution keys and disallowed API key fields
  const protoInjection = `{"schema":"${BACKUP_SCHEMA_VERSION}","app":"BriefReady","scope":"single_project","__proto__":{"polluted":true},"projects":[]}`;
  const protoResult = validateAndParseBackupJson(protoInjection);
  assert.equal(protoResult.ok, false);

  const apiKeyPayload = JSON.stringify({
    ...singleBackup,
    GEMINI_API_KEY: 'AIzaSyFakeKeyDoNotAllow',
  });
  const apiKeyResult = validateAndParseBackupJson(apiKeyPayload);
  assert.equal(apiKeyResult.ok, false);
});

test('Storage quota exceeded and unavailable IndexedDB errors are classified gracefully', async () => {
  // 1. Unavailable IndexedDB
  const unavailableDb = new ProjectDatabase({ idbFactory: null });
  assert.equal(unavailableDb.isSupported(), false);
  await assert.rejects(
    () => unavailableDb.listProjects(),
    (err: unknown) => {
      assert.ok(err instanceof WorkspaceStorageError);
      assert.equal(err.code, 'STORAGE_UNAVAILABLE');
      assert.match(err.message, /JSON backup/i);
      return true;
    }
  );

  // 2. Direct classification of QuotaExceededError
  const quotaDomErr = Object.assign(new Error('The quota has been exceeded.'), {
    name: 'QuotaExceededError',
  });
  const classifiedQuota = classifyStorageError(quotaDomErr);
  assert.equal(classifiedQuota.code, 'QUOTA_EXCEEDED');
  assert.equal(classifiedQuota.recoverable, true);
  assert.match(classifiedQuota.message, /storage quota exceeded/i);

  // 3. Simulated QuotaExceededError thrown from an IndexedDB write transaction
  const baseFactory = new IDBFactory();
  const dbName = 'briefready_test_quota';
  const db = new ProjectDatabase({ idbFactory: baseFactory, dbName });
  const rawDb = await db.open();

  const originalTransaction = rawDb.transaction.bind(rawDb);
  rawDb.transaction = ((storeNames: string | string[], mode?: IDBTransactionMode) => {
    const tx = originalTransaction(storeNames, mode);
    if (mode === 'readwrite') {
      const originalObjectStore = tx.objectStore.bind(tx);
      tx.objectStore = ((name: string) => {
        const store = originalObjectStore(name);
        store.put = (() => {
          throw quotaDomErr;
        }) as typeof store.put;
        return store;
      }) as typeof tx.objectStore;
    }
    return tx;
  }) as typeof rawDb.transaction;

  const project = createEmptyProject('Quota Test');
  await assert.rejects(
    () => db.saveProject(project),
    (err: unknown) => {
      assert.ok(err instanceof WorkspaceStorageError);
      assert.equal(err.code, 'QUOTA_EXCEEDED');
      return true;
    }
  );

  db.close();
});
