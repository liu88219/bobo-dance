const MEDIA_DB_NAME = 'BoboDanceMediaDB';
const MEDIA_STORE = 'videos';
const LOW_STORAGE_MODE_KEY = 'bobodance_low_storage_mode_v1';

export const MAX_CACHED_VIDEO_BYTES = 160 * 1024 * 1024; // 160 MB safety limit for iOS Safari

export function getLowStorageMode(): boolean {
  try {
    return localStorage.getItem(LOW_STORAGE_MODE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setLowStorageMode(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(LOW_STORAGE_MODE_KEY, '1');
    else localStorage.removeItem(LOW_STORAGE_MODE_KEY);
  } catch {
    // ignore
  }
}

export type VideoSlot = 'mv' | 'practice';

export interface CachedVideoRecord {
  key: string;
  songId: string;
  slot: VideoSlot;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  savedAt: number;
  blob: Blob;
}

export interface CachedVideoSummary {
  count: number;
  totalBytes: number;
  items: Array<{
    key: string;
    songId: string;
    slot: VideoSlot;
    fileName: string;
    sizeBytes: number;
    savedAt: number;
  }>;
}

export type SaveCachedVideoResult =
  | { saved: true; sizeBytes: number }
  | {
      saved: false;
      reason: 'low_storage_mode' | 'too_large' | 'quota_exceeded' | 'unavailable';
      sizeBytes: number;
    };

export function makeVideoCacheKey(songId: string, slot: VideoSlot): string {
  return `${songId}:${slot}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${mb.toFixed(1)} MB`;
}

// Persistent singleton IndexedDB connection (never db.close() per tx!)
let cachedMediaDbPromise: Promise<IDBDatabase | null> | null = null;

function getMediaDb(): Promise<IDBDatabase | null> {
  if (cachedMediaDbPromise) return cachedMediaDbPromise;
  cachedMediaDbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          cachedMediaDbPromise = null;
          resolve(null);
        }
      }, 8500);

      const req = indexedDB.open(MEDIA_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MEDIA_STORE)) {
          db.createObjectStore(MEDIA_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          cachedMediaDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        cachedMediaDbPromise = null;
        resolve(null);
      };
    } catch {
      cachedMediaDbPromise = null;
      resolve(null);
    }
  });
  return cachedMediaDbPromise;
}

/**
 * Save a user-selected video File into on-device IndexedDB so page reloads and
 * song switching restore it automatically (100% local, never uploaded).
 */
export async function saveCachedVideo(
  songId: string,
  slot: VideoSlot,
  file: File
): Promise<SaveCachedVideoResult> {
  if (getLowStorageMode()) {
    return { saved: false, reason: 'low_storage_mode', sizeBytes: file.size };
  }
  if (file.size > MAX_CACHED_VIDEO_BYTES) {
    return { saved: false, reason: 'too_large', sizeBytes: file.size };
  }

  const db = await getMediaDb();
  if (!db) {
    return { saved: false, reason: 'unavailable', sizeBytes: file.size };
  }

  const record: CachedVideoRecord = {
    key: makeVideoCacheKey(songId, slot),
    songId,
    slot,
    fileName: file.name,
    mimeType: file.type || 'video/mp4',
    sizeBytes: file.size,
    savedAt: Date.now(),
    blob: file,
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, 'readwrite');
      tx.objectStore(MEDIA_STORE).put(record);
      tx.oncomplete = () => resolve({ saved: true, sizeBytes: file.size });
      tx.onerror = () => {
        const errName = tx.error?.name || '';
        resolve({
          saved: false,
          reason: errName === 'QuotaExceededError' ? 'quota_exceeded' : 'unavailable',
          sizeBytes: file.size,
        });
      };
      tx.onabort = () => {
        const errName = tx.error?.name || '';
        resolve({
          saved: false,
          reason: errName === 'QuotaExceededError' ? 'quota_exceeded' : 'unavailable',
          sizeBytes: file.size,
        });
      };
    } catch (err) {
      const isQuota = err instanceof DOMException && err.name === 'QuotaExceededError';
      resolve({
        saved: false,
        reason: isQuota ? 'quota_exceeded' : 'unavailable',
        sizeBytes: file.size,
      });
    }
  });
}

export async function loadCachedVideo(
  songId: string,
  slot: VideoSlot
): Promise<CachedVideoRecord | null> {
  const db = await getMediaDb();
  if (!db) return null;
  const key = makeVideoCacheKey(songId, slot);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, 'readonly');
      const req = tx.objectStore(MEDIA_STORE).get(key);
      req.onsuccess = () => {
        const rec = req.result as CachedVideoRecord | undefined;
        if (rec && rec.blob instanceof Blob && rec.blob.size > 0) {
          resolve(rec);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteCachedVideo(songId: string, slot: VideoSlot): Promise<void> {
  const db = await getMediaDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, 'readwrite');
      tx.objectStore(MEDIA_STORE).delete(makeVideoCacheKey(songId, slot));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteCachedVideosForSong(songId: string): Promise<void> {
  await Promise.all([deleteCachedVideo(songId, 'mv'), deleteCachedVideo(songId, 'practice')]);
}

export async function getCachedVideoSummary(): Promise<CachedVideoSummary> {
  const db = await getMediaDb();
  if (!db) return { count: 0, totalBytes: 0, items: [] };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, 'readonly');
      const req = tx.objectStore(MEDIA_STORE).getAll();
      req.onsuccess = () => {
        const records = Array.isArray(req.result) ? (req.result as CachedVideoRecord[]) : [];
        let totalBytes = 0;
        const items = records
          .map((r) => {
            const size = r.sizeBytes || r.blob?.size || 0;
            totalBytes += size;
            return {
              key: r.key,
              songId: r.songId,
              slot: r.slot,
              fileName: r.fileName,
              sizeBytes: size,
              savedAt: r.savedAt || 0,
            };
          })
          .sort((a, b) => b.savedAt - a.savedAt);
        resolve({ count: items.length, totalBytes, items });
      };
      req.onerror = () => resolve({ count: 0, totalBytes: 0, items: [] });
    } catch {
      resolve({ count: 0, totalBytes: 0, items: [] });
    }
  });
}

export async function clearAllCachedVideos(): Promise<void> {
  const db = await getMediaDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, 'readwrite');
      tx.objectStore(MEDIA_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
