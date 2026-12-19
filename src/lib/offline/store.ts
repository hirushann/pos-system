/*
 * The till's storage in the browser (IndexedDB): the local copy, this browser's till, the last
 * offline bill number used, and the outbox of bills waiting to sync. Browser-only.
 */
import type { OfflineSale, OfflineSnapshot, OutboxEntry, SnapshotTill } from './types';
import { formatOfflineReceipt, nextOfflineSeq } from './sale-math';

const DB_NAME = 'pos-offline-till';
const KV = 'kv';
const OUTBOX = 'outbox';

let dbPromise: Promise<IDBDatabase> | null = null;

function createStores(db: IDBDatabase) {
  if (!db.objectStoreNames.contains(KV)) db.createObjectStore(KV);
  if (!db.objectStoreNames.contains(OUTBOX)) db.createObjectStore(OUTBOX, { keyPath: 'sale.clientSaleId' });
}

function open(version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = version ? indexedDB.open(DB_NAME, version) : indexedDB.open(DB_NAME);
    req.onupgradeneeded = () => createStores(req.result);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open the till storage'));
    req.onblocked = () => reject(new Error('The till storage is busy in another tab. Close other tabs of this app.'));
  });
}

/** Opens at whatever version exists; adds any missing store by bumping the version (never drops data). */
function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = (async () => {
    let db = await open();
    if (!db.objectStoreNames.contains(KV) || !db.objectStoreNames.contains(OUTBOX)) {
      const next = db.version + 1;
      db.close();
      db = await open(next);
    }
    // Another tab upgrading: let it, and reopen on next use
    db.onversionchange = () => {
      db.close();
      dbPromise = null;
    };
    return db;
  })().catch((err) => {
    dbPromise = null;
    throw err;
  });
  return dbPromise;
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Storage write was cancelled'));
  });
}

async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  return done(db.transaction(KV).objectStore(KV).get(key)) as Promise<T | undefined>;
}

async function kvSet(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(KV, 'readwrite');
  tx.objectStore(KV).put(value, key);
  await txDone(tx);
}

async function kvDelete(key: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(KV, 'readwrite');
  tx.objectStore(KV).delete(key);
  await txDone(tx);
}

export const getSnapshot = () => kvGet<OfflineSnapshot>('snapshot');
export const saveSnapshot = (s: OfflineSnapshot) => kvSet('snapshot', s);
export const getTill = () => kvGet<SnapshotTill>('till');
export const saveTill = (t: SnapshotTill) => kvSet('till', t);

/** Signing out: drop the copy made for that person. The till and its unsynced bills stay. */
export async function forgetSnapshot(): Promise<void> {
  await kvDelete('snapshot');
}

/**
 * Saves a bill to the outbox and takes the next offline number in one step, so two bills can
 * never get the same number. `build` gets the number and returns the bill to store.
 */
export async function saveOfflineSale(
  till: SnapshotTill,
  build: (receiptNumber: string, seq: number) => OfflineSale,
): Promise<OfflineSale> {
  const db = await openDb();
  const tx = db.transaction([KV, OUTBOX], 'readwrite');
  const kv = tx.objectStore(KV);
  const localLast = ((await done(kv.get(`seq:${till.id}`))) as number | undefined) ?? 0;
  const seq = nextOfflineSeq(localLast, till.lastOfflineSeq);
  const sale = build(formatOfflineReceipt(till.code, seq), seq);
  kv.put(seq, `seq:${till.id}`);
  const entry: OutboxEntry = { sale, attempts: 0, lastError: null, lastTriedAt: null };
  tx.objectStore(OUTBOX).add(entry);
  await txDone(tx);
  return sale;
}

export async function listOutbox(): Promise<OutboxEntry[]> {
  const db = await openDb();
  const all = (await done(db.transaction(OUTBOX).objectStore(OUTBOX).getAll())) as OutboxEntry[];
  return all.sort(
    (a, b) => a.sale.createdAt.localeCompare(b.sale.createdAt) || a.sale.offlineSeq - b.sale.offlineSeq,
  );
}

export async function updateOutboxEntry(entry: OutboxEntry): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(OUTBOX, 'readwrite');
  tx.objectStore(OUTBOX).put(entry);
  await txDone(tx);
}

/** Only after the server confirmed it has the bill. */
export async function removeFromOutbox(clientSaleId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(OUTBOX, 'readwrite');
  tx.objectStore(OUTBOX).delete(clientSaleId);
  await txDone(tx);
}
