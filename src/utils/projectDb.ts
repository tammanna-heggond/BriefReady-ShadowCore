import type { WorkspaceProject } from '../types/workspace.ts';

export const WORKSPACE_DB_NAME = 'briefready_workspace_db';
export const WORKSPACE_DB_VERSION = 1;
const PROJECTS_STORE = 'projects';
const META_STORE = 'meta';
const ACTIVE_PROJECT_KEY = 'active_project_id';

export type WorkspaceStorageErrorCode =
  | 'QUOTA_EXCEEDED'
  | 'STORAGE_UNAVAILABLE'
  | 'TRANSACTION_FAILED'
  | 'SERIALIZATION_ERROR';

export class WorkspaceStorageError extends Error {
  readonly code: WorkspaceStorageErrorCode;
  readonly recoverable: boolean;

  constructor(
    code: WorkspaceStorageErrorCode,
    message: string,
    options?: { cause?: unknown; recoverable?: boolean }
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'WorkspaceStorageError';
    this.code = code;
    this.recoverable = options?.recoverable ?? code !== 'STORAGE_UNAVAILABLE';
  }
}

interface MetaRecord {
  key: string;
  value: string | null;
}

function getErrorName(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err && typeof err.name === 'string') {
    return err.name;
  }
  return '';
}

function getErrorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    return err.message;
  }
  return '';
}

export function classifyStorageError(err: unknown): WorkspaceStorageError {
  if (err instanceof WorkspaceStorageError) {
    return err;
  }

  const name = getErrorName(err);
  const message = getErrorMessage(err).toLowerCase();

  if (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    message.includes('quota') ||
    message.includes('storage full')
  ) {
    return new WorkspaceStorageError(
      'QUOTA_EXCEEDED',
      'Browser storage quota exceeded. Export a JSON backup and delete unused or archived projects to free space.',
      { cause: err, recoverable: true }
    );
  }

  if (name === 'DataCloneError') {
    return new WorkspaceStorageError(
      'SERIALIZATION_ERROR',
      'Project data could not be serialized for browser storage.',
      { cause: err, recoverable: true }
    );
  }

  if (
    name === 'SecurityError' ||
    name === 'InvalidStateError' ||
    message.includes('indexeddb is not available') ||
    message.includes('access is denied')
  ) {
    return new WorkspaceStorageError(
      'STORAGE_UNAVAILABLE',
      'IndexedDB browser storage is unavailable in this browsing context. Your changes will remain in memory until you export a JSON backup.',
      { cause: err, recoverable: false }
    );
  }

  return new WorkspaceStorageError(
    'TRANSACTION_FAILED',
    'Local browser storage could not complete this save operation. Export a JSON backup to protect your work.',
    { cause: err, recoverable: true }
  );
}

function cloneForStorage<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch (err) {
    throw classifyStorageError(err);
  }
}

export interface ProjectDatabaseOptions {
  idbFactory?: IDBFactory | null;
  dbName?: string;
}

export class ProjectDatabase {
  private readonly idbFactory: IDBFactory | null;
  private readonly dbName: string;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private openDb: IDBDatabase | null = null;

  constructor(options?: ProjectDatabaseOptions) {
    if (options && 'idbFactory' in options) {
      this.idbFactory = options.idbFactory ?? null;
    } else {
      this.idbFactory = typeof globalThis.indexedDB !== 'undefined' ? globalThis.indexedDB : null;
    }
    this.dbName = options?.dbName ?? WORKSPACE_DB_NAME;
  }

  isSupported(): boolean {
    return this.idbFactory !== null && typeof this.idbFactory.open === 'function';
  }

  async open(): Promise<IDBDatabase> {
    if (this.openDb) {
      return this.openDb;
    }
    if (this.dbPromise) {
      return this.dbPromise;
    }
    if (!this.isSupported() || !this.idbFactory) {
      throw new WorkspaceStorageError(
        'STORAGE_UNAVAILABLE',
        'IndexedDB browser storage is unavailable in this environment. Export a JSON backup to save your work.',
        { recoverable: false }
      );
    }

    const factory = this.idbFactory;
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = factory.open(this.dbName, WORKSPACE_DB_VERSION);
      } catch (err) {
        this.dbPromise = null;
        reject(classifyStorageError(err));
        return;
      }

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
          const store = db.createObjectStore(PROJECTS_STORE, { keyPath: 'id' });
          store.createIndex('by_updated_at', 'updated_at', { unique: false });
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: 'key' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          if (this.openDb === db) {
            this.openDb = null;
            this.dbPromise = null;
          }
        };
        this.openDb = db;
        resolve(db);
      };

      request.onerror = () => {
        this.dbPromise = null;
        reject(classifyStorageError(request.error));
      };

      request.onblocked = () => {
        this.dbPromise = null;
        reject(
          new WorkspaceStorageError(
            'TRANSACTION_FAILED',
            'Browser storage upgrade was blocked by another open tab. Close other BriefReady tabs and retry.',
            { recoverable: true }
          )
        );
      };
    });

    return this.dbPromise;
  }

  close(): void {
    if (this.openDb) {
      this.openDb.close();
      this.openDb = null;
    }
    this.dbPromise = null;
  }

  private async runTransaction<T>(
    storeNames: string[],
    mode: IDBTransactionMode,
    executor: (tx: IDBTransaction) => Promise<T> | T
  ): Promise<T> {
    const db = await this.open();

    return new Promise<T>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(storeNames, mode);
      } catch (err) {
        reject(classifyStorageError(err));
        return;
      }

      let settled = false;
      let resultValue: T;
      let hasResult = false;

      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(classifyStorageError(err));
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
        fail(tx.error ?? new Error('IndexedDB transaction aborted.'));
      };

      Promise.resolve()
        .then(() => executor(tx))
        .then((val) => {
          resultValue = val;
          hasResult = true;
        })
        .catch((err) => {
          try {
            tx.abort();
          } catch {
            // Transaction may already be inactive
          }
          fail(err);
        });
    });
  }

  private wrapRequest<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(classifyStorageError(request.error));
    });
  }

  async listProjects(): Promise<WorkspaceProject[]> {
    return this.runTransaction([PROJECTS_STORE], 'readonly', async (tx) => {
      const store = tx.objectStore(PROJECTS_STORE);
      const records = await this.wrapRequest(store.getAll() as IDBRequest<WorkspaceProject[]>);
      return [...records].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    });
  }

  async getProject(id: string): Promise<WorkspaceProject | null> {
    return this.runTransaction([PROJECTS_STORE], 'readonly', async (tx) => {
      const store = tx.objectStore(PROJECTS_STORE);
      const record = await this.wrapRequest(
        store.get(id) as IDBRequest<WorkspaceProject | undefined>
      );
      return record ?? null;
    });
  }

  async saveProject(project: WorkspaceProject): Promise<void> {
    const safeCopy = cloneForStorage(project);
    await this.runTransaction([PROJECTS_STORE], 'readwrite', async (tx) => {
      const store = tx.objectStore(PROJECTS_STORE);
      await this.wrapRequest(store.put(safeCopy));
    });
  }

  async saveProjectsBatch(projects: WorkspaceProject[]): Promise<void> {
    if (projects.length === 0) return;
    const safeCopies = projects.map((p) => cloneForStorage(p));
    await this.runTransaction([PROJECTS_STORE], 'readwrite', async (tx) => {
      const store = tx.objectStore(PROJECTS_STORE);
      for (const item of safeCopies) {
        await this.wrapRequest(store.put(item));
      }
    });
  }

  async deleteProject(id: string): Promise<void> {
    await this.runTransaction([PROJECTS_STORE], 'readwrite', async (tx) => {
      const store = tx.objectStore(PROJECTS_STORE);
      await this.wrapRequest(store.delete(id));
    });
  }

  async clearAllData(): Promise<void> {
    await this.runTransaction([PROJECTS_STORE, META_STORE], 'readwrite', async (tx) => {
      await this.wrapRequest(tx.objectStore(PROJECTS_STORE).clear());
      await this.wrapRequest(tx.objectStore(META_STORE).clear());
    });
  }

  async getActiveProjectId(): Promise<string | null> {
    return this.runTransaction([META_STORE], 'readonly', async (tx) => {
      const store = tx.objectStore(META_STORE);
      const record = await this.wrapRequest(
        store.get(ACTIVE_PROJECT_KEY) as IDBRequest<MetaRecord | undefined>
      );
      return record && typeof record.value === 'string' ? record.value : null;
    });
  }

  async setActiveProjectId(id: string | null): Promise<void> {
    await this.runTransaction([META_STORE], 'readwrite', async (tx) => {
      const store = tx.objectStore(META_STORE);
      const record: MetaRecord = { key: ACTIVE_PROJECT_KEY, value: id };
      await this.wrapRequest(store.put(record));
    });
  }
}

export const projectDb = new ProjectDatabase();
