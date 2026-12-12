import type { StorageUsageEstimate, WorkspaceProject } from '../types/workspace.ts';

export const WORKSPACE_DB_NAME = 'BriefReadyWorkspaceDB';
export const WORKSPACE_DB_VERSION = 1;
export const PROJECTS_STORE = 'projects';
export const META_STORE = 'meta';
const ACTIVE_PROJECT_META_KEY = 'activeProjectId';

export type StorageErrorCode =
  | 'INDEXEDDB_UNAVAILABLE'
  | 'QUOTA_EXCEEDED'
  | 'STORAGE_READ_ERROR'
  | 'STORAGE_WRITE_ERROR'
  | 'TRANSACTION_ABORTED';

export interface StorageOptions {
  idbFactory?: IDBFactory;
  dbName?: string;
}

const FORBIDDEN_SECRET_KEYS = new Set([
  'apikey',
  'api_key',
  'geminiapikey',
  'gemini_api_key',
  'authorization',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'clientsecret',
  'client_secret',
  'secret',
  'password',
  '__proto__',
  'constructor',
  'prototype',
]);

export class StorageWorkspaceError extends Error {
  readonly code: StorageErrorCode;
  readonly userMessage: string;

  constructor(code: StorageErrorCode, userMessage: string, cause?: unknown) {
    super(userMessage);
    this.name = 'StorageWorkspaceError';
    this.code = code;
    this.userMessage = userMessage;
    if (cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = cause;
    }
  }
}

export function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; message?: string; code?: number };
  if (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014
  ) {
    return true;
  }
  if (typeof err.message === 'string' && /quota/i.test(err.message)) {
    return true;
  }
  return false;
}

export function classifyStorageError(
  error: unknown,
  fallbackCode: StorageErrorCode
): StorageWorkspaceError {
  if (error instanceof StorageWorkspaceError) {
    return error;
  }
  if (isQuotaError(error)) {
    return new StorageWorkspaceError(
      'QUOTA_EXCEEDED',
      'Browser storage quota has been reached. Export a JSON backup and delete unused projects or clear local storage to continue saving.',
      error
    );
  }
  if (fallbackCode === 'INDEXEDDB_UNAVAILABLE') {
    return new StorageWorkspaceError(
      'INDEXEDDB_UNAVAILABLE',
      'Browser IndexedDB storage is unavailable in this session (for example, in restricted private browsing). Your current work stays in memory until you export a JSON backup.',
      error
    );
  }
  if (fallbackCode === 'STORAGE_READ_ERROR') {
    return new StorageWorkspaceError(
      'STORAGE_READ_ERROR',
      'Could not read saved projects from browser storage. Refresh the page or import a saved JSON backup.',
      error
    );
  }
  if (fallbackCode === 'TRANSACTION_ABORTED') {
    return new StorageWorkspaceError(
      'TRANSACTION_ABORTED',
      'A local storage operation was interrupted before completing. Please retry or export a JSON backup.',
      error
    );
  }
  return new StorageWorkspaceError(
    'STORAGE_WRITE_ERROR',
    'Could not save changes to browser storage. Your workspace remains open in memory — export a JSON backup to avoid losing changes.',
    error
  );
}

function stripForbiddenKeys(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenKeys(item));
  }
  const source = value as Record<string, unknown>;
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    if (FORBIDDEN_SECRET_KEYS.has(key.toLowerCase())) {
      continue;
    }
    clean[key] = stripForbiddenKeys(source[key]);
  }
  return clean;
}

export function sanitizeProjectForStorage(project: WorkspaceProject): WorkspaceProject {
  const cloned = structuredClone(project);
  return stripForbiddenKeys(cloned) as WorkspaceProject;
}

function resolveIdbFactory(options?: StorageOptions): IDBFactory {
  const factory =
    options?.idbFactory ??
    (typeof globalThis !== 'undefined' ? (globalThis as { indexedDB?: IDBFactory }).indexedDB : undefined);
  if (!factory || typeof factory.open !== 'function') {
    throw classifyStorageError(null, 'INDEXEDDB_UNAVAILABLE');
  }
  return factory;
}

export function isIndexedDbAvailable(options?: StorageOptions): boolean {
  try {
    resolveIdbFactory(options);
    return true;
  } catch {
    return false;
  }
}

function openWorkspaceDb(options?: StorageOptions): Promise<IDBDatabase> {
  const factory = resolveIdbFactory(options);
  const dbName = options?.dbName ?? WORKSPACE_DB_NAME;

  return new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(dbName, WORKSPACE_DB_VERSION);
    } catch (err) {
      reject(classifyStorageError(err, 'INDEXEDDB_UNAVAILABLE'));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
        const projectStore = db.createObjectStore(PROJECTS_STORE, { keyPath: 'id' });
        projectStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        projectStore.createIndex('status', 'status', { unique: false });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(classifyStorageError(request.error, 'INDEXEDDB_UNAVAILABLE'));
    };

    request.onblocked = () => {
      reject(
        new StorageWorkspaceError(
          'TRANSACTION_ABORTED',
          'Browser storage is blocked by another open tab. Close duplicate BriefReady tabs and retry.'
        )
      );
    };
  });
}

async function runTransaction<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  fallbackErrorCode: StorageErrorCode,
  operation: (tx: IDBTransaction) => Promise<T> | T,
  options?: StorageOptions
): Promise<T> {
  const db = await openWorkspaceDb(options);
  try {
    return await new Promise<T>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(storeNames, mode);
      } catch (err) {
        reject(classifyStorageError(err, fallbackErrorCode));
        return;
      }

      let resultValue: T;
      let hasResult = false;
      let settled = false;

      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(classifyStorageError(err, fallbackErrorCode));
      };

      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(hasResult ? resultValue : (undefined as T));
      };

      tx.onerror = () => {
        fail(tx.error);
      };

      tx.onabort = () => {
        fail(tx.error ?? new Error('Transaction aborted'));
      };

      Promise.resolve()
        .then(() => operation(tx))
        .then((val) => {
          resultValue = val;
          hasResult = true;
        })
        .catch((err) => {
          try {
            tx.abort();
          } catch {
            // Ignore secondary abort error if transaction already finished
          }
          fail(err);
        });
    });
  } finally {
    db.close();
  }
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listProjects(options?: StorageOptions): Promise<WorkspaceProject[]> {
  return runTransaction(
    [PROJECTS_STORE],
    'readonly',
    'STORAGE_READ_ERROR',
    async (tx) => {
      const store = tx.objectStore(PROJECTS_STORE);
      const records = (await requestToPromise(store.getAll())) as WorkspaceProject[];
      return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    options
  );
}

export async function getProject(
  projectId: string,
  options?: StorageOptions
): Promise<WorkspaceProject | null> {
  return runTransaction(
    [PROJECTS_STORE],
    'readonly',
    'STORAGE_READ_ERROR',
    async (tx) => {
      const store = tx.objectStore(PROJECTS_STORE);
      const record = (await requestToPromise(store.get(projectId))) as
        | WorkspaceProject
        | undefined;
      return record ?? null;
    },
    options
  );
}

export async function saveProject(
  project: WorkspaceProject,
  options?: StorageOptions
): Promise<void> {
  const sanitized = sanitizeProjectForStorage(project);
  await runTransaction(
    [PROJECTS_STORE],
    'readwrite',
    'STORAGE_WRITE_ERROR',
    async (tx) => {
      const store = tx.objectStore(PROJECTS_STORE);
      await requestToPromise(store.put(sanitized));
    },
    options
  );
}

export async function saveProjectsBulk(
  projects: WorkspaceProject[],
  options?: StorageOptions
): Promise<void> {
  if (projects.length === 0) return;
  const sanitizedList = projects.map((project) => sanitizeProjectForStorage(project));
  await runTransaction(
    [PROJECTS_STORE],
    'readwrite',
    'STORAGE_WRITE_ERROR',
    async (tx) => {
      const store = tx.objectStore(PROJECTS_STORE);
      for (const project of sanitizedList) {
        await requestToPromise(store.put(project));
      }
    },
    options
  );
}

export async function deleteProject(
  projectId: string,
  options?: StorageOptions
): Promise<void> {
  await runTransaction(
    [PROJECTS_STORE],
    'readwrite',
    'STORAGE_WRITE_ERROR',
    async (tx) => {
      const store = tx.objectStore(PROJECTS_STORE);
      await requestToPromise(store.delete(projectId));
    },
    options
  );
}

export async function getActiveProjectId(options?: StorageOptions): Promise<string | null> {
  return runTransaction(
    [META_STORE],
    'readonly',
    'STORAGE_READ_ERROR',
    async (tx) => {
      const store = tx.objectStore(META_STORE);
      const record = (await requestToPromise(store.get(ACTIVE_PROJECT_META_KEY))) as
        | { key: string; value: string | null }
        | undefined;
      return record && typeof record.value === 'string' ? record.value : null;
    },
    options
  );
}

export async function setActiveProjectId(
  projectId: string | null,
  options?: StorageOptions
): Promise<void> {
  await runTransaction(
    [META_STORE],
    'readwrite',
    'STORAGE_WRITE_ERROR',
    async (tx) => {
      const store = tx.objectStore(META_STORE);
      await requestToPromise(
        store.put({
          key: ACTIVE_PROJECT_META_KEY,
          value: projectId,
        })
      );
    },
    options
  );
}

export async function clearAllWorkspaceData(options?: StorageOptions): Promise<void> {
  await runTransaction(
    [PROJECTS_STORE, META_STORE],
    'readwrite',
    'STORAGE_WRITE_ERROR',
    async (tx) => {
      await requestToPromise(tx.objectStore(PROJECTS_STORE).clear());
      await requestToPromise(tx.objectStore(META_STORE).clear());
    },
    options
  );
}

export async function estimateStorageUsage(): Promise<StorageUsageEstimate | null> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.estimate !== 'function'
  ) {
    return null;
  }
  try {
    const estimate = await navigator.storage.estimate();
    if (typeof estimate.usage === 'number' && typeof estimate.quota === 'number') {
      return {
        usageBytes: estimate.usage,
        quotaBytes: estimate.quota,
      };
    }
    return null;
  } catch {
    return null;
  }
}
