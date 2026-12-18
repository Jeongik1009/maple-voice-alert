/**
 * IndexedDB 저장소.
 * - frames: 의심 프레임·수동 저장 프레임(PNG Blob). 최대 개수를 넘으면 오래된 것부터 지운다(FR-11.2).
 * - templates: 버프 아이콘 템플릿(M1 "템플릿 등록"에서 사용). M0에서는 저장소만 만든다.
 */
const DB_NAME = "maple-voice-alert";
const DB_VERSION = 1;

export interface SavedFrame {
  id?: number;
  ts: number;
  reason: string;
  width: number;
  height: number;
  png: Blob;
}

export interface IconTemplate {
  id: string;
  cls: string;
  width: number;
  height: number;
  png: Blob;
  createdAt: number;
}

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("frames")) db.createObjectStore("frames", { keyPath: "id", autoIncrement: true });
      if (!db.objectStoreNames.contains("templates")) db.createObjectStore("templates", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function wrap<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function store(name: "frames" | "templates", mode: IDBTransactionMode) {
  return (await open()).transaction(name, mode).objectStore(name);
}

export const DEFAULT_MAX_FRAMES = 50;

export async function addFrame(f: Omit<SavedFrame, "id">, max = DEFAULT_MAX_FRAMES): Promise<void> {
  await wrap((await store("frames", "readwrite")).add(f));
  const s = await store("frames", "readwrite");
  const keys = (await wrap(s.getAllKeys())) as number[];
  for (const k of keys.slice(0, Math.max(0, keys.length - max))) s.delete(k);
}

export async function listFrames(): Promise<SavedFrame[]> {
  return wrap((await store("frames", "readonly")).getAll()) as Promise<SavedFrame[]>;
}

export async function countFrames(): Promise<number> {
  return wrap((await store("frames", "readonly")).count());
}

export async function clearFrames(): Promise<void> {
  await wrap((await store("frames", "readwrite")).clear());
}

export async function putTemplate(t: IconTemplate): Promise<void> {
  await wrap((await store("templates", "readwrite")).put(t));
}

export async function listTemplates(): Promise<IconTemplate[]> {
  return wrap((await store("templates", "readonly")).getAll()) as Promise<IconTemplate[]>;
}

export async function deleteTemplate(id: string): Promise<void> {
  await wrap((await store("templates", "readwrite")).delete(id));
}
