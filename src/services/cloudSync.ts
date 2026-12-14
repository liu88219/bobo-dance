import LZString from 'lz-string';
import { DanceWorkspaceState, DEFAULT_CROP, SharedSongPayload, SongPreset, VideoCrop } from '../types/dance';

const LOCAL_STATE_KEY = 'bobodance_workspace_v1';
const VAULT_PASSHASH_KEY = 'bobodance_vault_passhash_v1';
const VAULT_SEAL_KEY = 'bobodance_vault_seal_v1';

const TEXTDB_UPDATE_URL = 'https://api.textdb.online/update/';
const TEXTDB_READ_URL = 'https://textdb.online';
const TEXTDB_DEV_API_URL = 'https://textdb.dev/api/data';
const CLOUD_CHUNK_PREFIX = 'BDCHUNK1:';
const CLOUD_CHUNK_MAX_CHARS = 40000;

const IDB_NAME = 'BoboDanceDB';
const IDB_STORE = 'kv';
const IDB_STATE_KEY = 'workspace_v1';
const IDB_HISTORY_KEY = 'history_snapshots_v1';
const MAX_SNAPSHOTS = 6;

export interface HistorySnapshot {
  savedAt: number;
  songCount: number;
  noteCount: number;
  state: DanceWorkspaceState;
}

export function normalizeSongPreset(raw: Partial<SongPreset> & { id?: string }): SongPreset {
  const base = createDefaultSong(raw.id || `song-${Date.now()}`);
  const offsetSec = typeof raw.offsetSec === 'number' && Number.isFinite(raw.offsetSec) ? raw.offsetSec : 0;
  const hasExplicitStarts =
    typeof raw.mvStartSec === 'number' &&
    Number.isFinite(raw.mvStartSec) &&
    typeof raw.practiceStartSec === 'number' &&
    Number.isFinite(raw.practiceStartSec);

  const mvStartSec = hasExplicitStarts
    ? Math.max(0, raw.mvStartSec!)
    : offsetSec < 0
      ? Math.round(Math.abs(offsetSec) * 100) / 100
      : 0;
  const practiceStartSec = hasExplicitStarts
    ? Math.max(0, raw.practiceStartSec!)
    : offsetSec > 0
      ? Math.round(offsetSec * 100) / 100
      : 0;

  const legacySpeed = typeof raw.speed === 'number' && raw.speed > 0 ? raw.speed : 1;
  const mvSpeed = typeof raw.mvSpeed === 'number' && raw.mvSpeed > 0 ? raw.mvSpeed : legacySpeed;
  const practiceSpeed =
    typeof raw.practiceSpeed === 'number' && raw.practiceSpeed > 0
      ? raw.practiceSpeed
      : legacySpeed;
  const practiceRecordedSpeed =
    typeof raw.practiceRecordedSpeed === 'number' && raw.practiceRecordedSpeed > 0
      ? raw.practiceRecordedSpeed
      : 1;

  const normalizeCrop = (c?: Partial<VideoCrop>): VideoCrop => ({
    zoom: typeof c?.zoom === 'number' && Number.isFinite(c.zoom) ? Math.max(1, Math.min(3, c.zoom)) : 1,
    panX: typeof c?.panX === 'number' && Number.isFinite(c.panX) ? c.panX : 0,
    panY: typeof c?.panY === 'number' && Number.isFinite(c.panY) ? c.panY : 0,
  });

  return {
    ...base,
    ...raw,
    id: raw.id || base.id,
    mvStartSec,
    mvEndSec:
      typeof raw.mvEndSec === 'number' && Number.isFinite(raw.mvEndSec) && raw.mvEndSec > mvStartSec
        ? Math.round(raw.mvEndSec * 100) / 100
        : null,
    practiceStartSec,
    practiceEndSec:
      typeof raw.practiceEndSec === 'number' &&
      Number.isFinite(raw.practiceEndSec) &&
      raw.practiceEndSec > practiceStartSec
        ? Math.round(raw.practiceEndSec * 100) / 100
        : null,
    offsetSec: Math.round((practiceStartSec - mvStartSec) * 100) / 100,
    speed: practiceSpeed,
    mvSpeed,
    practiceSpeed,
    practiceRecordedSpeed,
    syncSpeeds: typeof raw.syncSpeeds === 'boolean' ? raw.syncSpeeds : true,
    topCrop: normalizeCrop(raw.topCrop),
    bottomCrop: normalizeCrop(raw.bottomCrop),
    notes: Array.isArray(raw.notes) ? raw.notes : [],
  };
}

export function createDefaultSong(id = 'song-default-1'): SongPreset {
  return {
    id,
    title: '我的練舞曲目',
    sourceMode: 'local',
    youtubeUrl: '',
    youtubeId: '',
    mvStartSec: 0,
    mvEndSec: null,
    practiceStartSec: 0,
    practiceEndSec: null,
    offsetSec: 0,
    speed: 1,
    mvSpeed: 1,
    practiceSpeed: 1,
    practiceRecordedSpeed: 1,
    syncSpeeds: true,
    topCrop: { ...DEFAULT_CROP },
    bottomCrop: { ...DEFAULT_CROP },
    loopA: null,
    loopB: null,
    loopEnabled: false,
    mirrorTop: false,
    mirrorBottom: false,
    fitMode: 'contain',
    audioMode: 'mv',
    splitRatio: 0.5,
    showGrid: false,
    notes: [],
    updatedAt: 0,
  };
}

export function createDefaultWorkspace(): DanceWorkspaceState {
  const first = createDefaultSong();
  return {
    songs: [first],
    activeSongId: first.id,
    deletedSongIds: {},
    updatedAt: 0,
    isUneditedDefault: true,
  };
}

// Persistent singleton IndexedDB connection (never db.close() per tx!)
let cachedDbPromise: Promise<IDBDatabase | null> | null = null;

function getDb(): Promise<IDBDatabase | null> {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          cachedDbPromise = null;
          resolve(null);
        }
      }, 8500);

      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          cachedDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        cachedDbPromise = null;
        resolve(null);
      };
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });
  return cachedDbPromise;
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await getDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut<T>(key: string, value: T): Promise<void> {
  const db = await getDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator?.storage?.persist) {
      const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      if (persisted) return true;
      return await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
  return false;
}

export function loadLocalWorkspaceSync(): DanceWorkspaceState {
  try {
    const raw = localStorage.getItem(LOCAL_STATE_KEY);
    if (!raw) return createDefaultWorkspace();
    const parsed = JSON.parse(raw) as DanceWorkspaceState;
    if (parsed && Array.isArray(parsed.songs) && parsed.songs.length > 0) {
      return {
        ...parsed,
        songs: parsed.songs.map((s) => normalizeSongPreset(s)),
      };
    }
  } catch {
    // ignore
  }
  return createDefaultWorkspace();
}

export async function loadMergedLocalWorkspace(): Promise<DanceWorkspaceState> {
  const ls = loadLocalWorkspaceSync();
  const idb = await idbGet<DanceWorkspaceState>(IDB_STATE_KEY);
  if (!idb || !Array.isArray(idb.songs) || idb.songs.length === 0) {
    return ls;
  }
  return mergeWorkspaces(ls, idb);
}

export function saveLocalWorkspace(state: DanceWorkspaceState): void {
  try {
    const raw = JSON.stringify(state);
    // Keep shared github.io 5MB localStorage quota clean (< 85KB)
    if (raw.length <= 85000) {
      localStorage.setItem(LOCAL_STATE_KEY, raw);
    }
  } catch {
    // ignore quota errors; IndexedDB holds full state
  }
  void idbPut(IDB_STATE_KEY, state);
  if (!state.isUneditedDefault && state.updatedAt > 0) {
    void appendHistorySnapshot(state);
  }
}

async function appendHistorySnapshot(state: DanceWorkspaceState): Promise<void> {
  const existing = (await idbGet<HistorySnapshot[]>(IDB_HISTORY_KEY)) || [];
  const last = existing[0];
  // Avoid spamming identical snapshots within 20s
  if (last && Date.now() - last.savedAt < 20000 && last.state.updatedAt === state.updatedAt) {
    return;
  }
  const noteCount = state.songs.reduce((acc, s) => acc + s.notes.length, 0);
  const next: HistorySnapshot[] = [
    { savedAt: Date.now(), songCount: state.songs.length, noteCount, state },
    ...existing,
  ].slice(0, MAX_SNAPSHOTS);
  await idbPut(IDB_HISTORY_KEY, next);
}

export async function loadHistorySnapshots(): Promise<HistorySnapshot[]> {
  return (await idbGet<HistorySnapshot[]>(IDB_HISTORY_KEY)) || [];
}

/**
 * Lossless anti-overwrite merge using updatedAt + deletedSongIds tombstones.
 */
export function mergeWorkspaces(
  local: DanceWorkspaceState,
  remote: DanceWorkspaceState
): DanceWorkspaceState {
  if (local.isUneditedDefault && !remote.isUneditedDefault) {
    return { ...remote, isUneditedDefault: false };
  }
  if (remote.isUneditedDefault && !local.isUneditedDefault) {
    return { ...local, isUneditedDefault: false };
  }

  const deleted: Record<string, number> = { ...(local.deletedSongIds || {}) };
  for (const [id, ts] of Object.entries(remote.deletedSongIds || {})) {
    deleted[id] = Math.max(deleted[id] || 0, ts);
  }

  const map = new Map<string, SongPreset>();
  for (const rawSong of [...local.songs, ...remote.songs]) {
    const s = normalizeSongPreset(rawSong);
    const delTs = deleted[s.id] || 0;
    if (delTs > (s.updatedAt || 0)) continue;
    const prev = map.get(s.id);
    if (!prev || (s.updatedAt || 0) >= (prev.updatedAt || 0)) {
      map.set(s.id, s);
    }
  }

  let songs = Array.from(map.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (songs.length === 0) {
    songs = [createDefaultSong()];
  }

  const newestUpdatedAt = Math.max(local.updatedAt || 0, remote.updatedAt || 0);
  const preferredActive =
    (remote.updatedAt || 0) > (local.updatedAt || 0) ? remote.activeSongId : local.activeSongId;
  const activeSongId = songs.some((s) => s.id === preferredActive) ? preferredActive : songs[0].id;

  return {
    songs,
    activeSongId,
    deletedSongIds: deleted,
    updatedAt: newestUpdatedAt,
    isUneditedDefault: Boolean(local.isUneditedDefault && remote.isUneditedDefault),
  };
}

// ---------- Dual-Cloud Permanent KV (textdb.online + textdb.dev mirror) ----------

async function writeTextDbOnlineSingle(key: string, value: string): Promise<boolean> {
  try {
    const body = new URLSearchParams({ key, value }).toString();
    const res = await fetch(TEXTDB_UPDATE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) return false;
    const txt = (await res.text()).trim();
    if (!txt) return true;
    try {
      const parsed = JSON.parse(txt) as { status?: number };
      if (parsed && typeof parsed === 'object' && 'status' in parsed) {
        return Number(parsed.status) === 1;
      }
    } catch {
      // non-JSON 200 fallback
    }
    return true;
  } catch {
    return false;
  }
}

async function writeTextDbDevSingle(key: string, value: string): Promise<boolean> {
  try {
    const res = await fetch(`${TEXTDB_DEV_API_URL}/${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: value }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function writeChunkedToProvider(
  baseKey: string,
  fullValue: string,
  writeSingle: (k: string, v: string) => Promise<boolean>
): Promise<boolean> {
  if (fullValue.length <= CLOUD_CHUNK_MAX_CHARS) {
    return writeSingle(baseKey, fullValue);
  }
  const chunks: string[] = [];
  for (let i = 0; i < fullValue.length; i += CLOUD_CHUNK_MAX_CHARS) {
    chunks.push(fullValue.slice(i, i + CLOUD_CHUNK_MAX_CHARS));
  }
  for (let idx = 1; idx < chunks.length; idx++) {
    if (!(await writeSingle(`${baseKey}_p${idx}`, chunks[idx]))) return false;
  }
  return writeSingle(baseKey, `${CLOUD_CHUNK_PREFIX}${chunks.length}:${chunks[0]}`);
}

async function writeTextDb(key: string, value: string): Promise<boolean> {
  const [okOnline, okDev] = await Promise.all([
    writeChunkedToProvider(key, value, writeTextDbOnlineSingle),
    writeChunkedToProvider(key, value, writeTextDbDevSingle),
  ]);
  return okOnline || okDev;
}

async function readTextDbOnlineSingle(key: string): Promise<string | null> {
  try {
    const res = await fetch(`${TEXTDB_READ_URL}/${encodeURIComponent(key)}?t=${Date.now()}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const text = (await res.text()).trim();
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

async function readTextDbDevSingle(key: string): Promise<string | null> {
  try {
    const res = await fetch(`${TEXTDB_DEV_API_URL}/${encodeURIComponent(key)}?t=${Date.now()}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const text = (await res.text()).trim();
    if (!text) return null;
    let parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'string') parsed = JSON.parse(parsed);
    if (parsed && typeof parsed === 'object' && 'payload' in parsed) {
      const p = (parsed as { payload?: unknown }).payload;
      return typeof p === 'string' && p.trim().length > 0 ? p.trim() : null;
    }
    return null;
  } catch {
    return null;
  }
}

async function readChunkedFromProvider(
  baseKey: string,
  readSingle: (k: string) => Promise<string | null>
): Promise<string | null> {
  const head = await readSingle(baseKey);
  if (!head) return null;
  if (!head.startsWith(CLOUD_CHUNK_PREFIX)) return head;
  const rest = head.slice(CLOUD_CHUNK_PREFIX.length);
  const colonIdx = rest.indexOf(':');
  if (colonIdx <= 0) return null;
  const totalChunks = Number.parseInt(rest.slice(0, colonIdx), 10);
  const chunk0 = rest.slice(colonIdx + 1);
  if (!Number.isFinite(totalChunks) || totalChunks < 2 || totalChunks > 60) return null;
  const tails = await Promise.all(
    Array.from({ length: totalChunks - 1 }, (_, i) => readSingle(`${baseKey}_p${i + 1}`))
  );
  if (tails.some((p) => !p)) return null;
  return chunk0 + tails.join('');
}

async function readTextDb(key: string): Promise<string | null> {
  const [onlineVal, devVal] = await Promise.all([
    readChunkedFromProvider(key, readTextDbOnlineSingle),
    readChunkedFromProvider(key, readTextDbDevSingle),
  ]);
  return onlineVal || devVal || null;
}

// ---------- Deterministic Passcode Vault (Cross-Browser iPhone Safari <-> Home Screen PWA) ----------

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic hash for non-secure test contexts
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash).toString(16).padStart(16, '0').repeat(4);
}

export async function deriveVaultFromPasscode(passcode: string): Promise<{
  vaultKey: string;
  seal: string;
}> {
  const hex = await sha256Hex(`bobodance_vault_v1:${passcode.trim()}`);
  return {
    vaultKey: `bobodance_vault_v1_${hex.slice(0, 32)}`,
    seal: `🧸🎵 #${hex.slice(0, 4).toUpperCase()}`,
  };
}

export function getSavedVaultInfo(): { vaultKey: string; seal: string } | null {
  try {
    const vaultKey = localStorage.getItem(VAULT_PASSHASH_KEY);
    const seal = localStorage.getItem(VAULT_SEAL_KEY);
    if (vaultKey && seal) return { vaultKey, seal };
  } catch {
    // ignore
  }
  return null;
}

export function clearSavedVault(): void {
  try {
    localStorage.removeItem(VAULT_PASSHASH_KEY);
    localStorage.removeItem(VAULT_SEAL_KEY);
  } catch {
    // ignore
  }
}

/**
 * Bind passcode with automatic iOS first-letter capitalization variant detection
 * so typing "Mona..." vs "mona..." automatically aligns to an existing cloud vault.
 */
export async function bindPasscodeVault(rawPasscode: string): Promise<{
  vaultKey: string;
  seal: string;
  remoteState: DanceWorkspaceState | null;
}> {
  const trimmed = rawPasscode.trim();
  if (trimmed.length < 3) {
    throw new Error('同步通關密語請至少輸入 3 個字元');
  }

  const primary = await deriveVaultFromPasscode(trimmed);
  const candidates = [primary];

  // iOS keyboard auto-cap variant check
  const first = trimmed[0];
  const toggledFirst =
    first === first.toUpperCase() ? first.toLowerCase() : first.toUpperCase();
  if (toggledFirst !== first) {
    const altPass = toggledFirst + trimmed.slice(1);
    candidates.push(await deriveVaultFromPasscode(altPass));
  }

  for (const cand of candidates) {
    const remote = await pullWorkspaceFromCloud(cand.vaultKey);
    if (remote) {
      localStorage.setItem(VAULT_PASSHASH_KEY, cand.vaultKey);
      localStorage.setItem(VAULT_SEAL_KEY, cand.seal);
      return { ...cand, remoteState: remote };
    }
  }

  localStorage.setItem(VAULT_PASSHASH_KEY, primary.vaultKey);
  localStorage.setItem(VAULT_SEAL_KEY, primary.seal);
  return { ...primary, remoteState: null };
}

export async function pullWorkspaceFromCloud(
  vaultKey: string
): Promise<DanceWorkspaceState | null> {
  const raw = await readTextDb(vaultKey);
  if (!raw) return null;
  try {
    const json = LZString.decompressFromEncodedURIComponent(raw.trim());
    if (!json) return null;
    const parsed = JSON.parse(json) as DanceWorkspaceState;
    if (parsed && Array.isArray(parsed.songs) && parsed.songs.length > 0) {
      return { ...parsed, isUneditedDefault: false };
    }
  } catch {
    // ignore corrupted data
  }
  return null;
}

export async function pushWorkspaceToCloud(
  vaultKey: string,
  state: DanceWorkspaceState
): Promise<boolean> {
  if (state.isUneditedDefault) return true;
  const payload = LZString.compressToEncodedURIComponent(JSON.stringify(state));
  return writeTextDb(vaultKey, payload);
}

// ---------- Short Crew Share Link (?share=<id>, < 100 chars!) ----------

function generateShortId(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const arr = new Uint8Array(9);
    crypto.getRandomValues(arr);
    for (const b of arr) out += chars[b % chars.length];
    return out;
  }
  for (let i = 0; i < 9; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export async function createSongShareLink(song: SongPreset): Promise<{
  url: string;
  shortId: string;
  ok: boolean;
}> {
  const shortId = generateShortId();
  const payload: SharedSongPayload = {
    version: 1,
    title: song.title,
    sourceMode: song.youtubeId ? 'youtube' : song.sourceMode,
    youtubeUrl: song.youtubeUrl,
    youtubeId: song.youtubeId,
    mvStartSec: song.mvStartSec,
    mvEndSec: song.mvEndSec,
    practiceStartSec: song.practiceStartSec,
    practiceEndSec: song.practiceEndSec,
    offsetSec: song.offsetSec,
    speed: song.practiceSpeed,
    mvSpeed: song.mvSpeed,
    practiceSpeed: song.practiceSpeed,
    practiceRecordedSpeed: song.practiceRecordedSpeed,
    syncSpeeds: song.syncSpeeds,
    topCrop: song.topCrop,
    bottomCrop: song.bottomCrop,
    loopA: song.loopA,
    loopB: song.loopB,
    loopEnabled: song.loopEnabled,
    mirrorTop: song.mirrorTop,
    mirrorBottom: song.mirrorBottom,
    notes: song.notes,
    sharedAt: Date.now(),
  };

  const compressed = LZString.compressToEncodedURIComponent(JSON.stringify(payload));
  const ok = await writeTextDb(`bobodance_share_v1_${shortId}`, compressed);

  const base =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://liu88219.github.io/bobo-dance/';

  return {
    url: `${base}?share=${shortId}`,
    shortId,
    ok,
  };
}

export async function fetchSharedSong(shortId: string): Promise<SharedSongPayload | null> {
  const safe = shortId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safe || safe.length < 4) return null;
  const raw = await readTextDb(`bobodance_share_v1_${safe}`);
  if (!raw) return null;
  try {
    const json = LZString.decompressFromEncodedURIComponent(raw.trim());
    if (!json) return null;
    const parsed = JSON.parse(json) as SharedSongPayload;
    if (parsed && typeof parsed.title === 'string' && Array.isArray(parsed.notes)) {
      return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

// ---------- JSON Backup Export / Import ----------

export function exportWorkspaceBackupJson(state: DanceWorkspaceState): void {
  const payload = {
    app: 'bobo-dance',
    version: 1,
    exportedAt: new Date().toISOString(),
    workspace: state,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bobo-dance_練舞備份_${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function parseWorkspaceBackupJson(rawText: string): DanceWorkspaceState | null {
  try {
    const parsed = JSON.parse(rawText);
    const ws = parsed?.workspace ?? parsed;
    if (ws && Array.isArray(ws.songs) && ws.songs.length > 0) {
      return {
        songs: ws.songs,
        activeSongId: ws.activeSongId || ws.songs[0].id,
        deletedSongIds: ws.deletedSongIds || {},
        updatedAt: ws.updatedAt || Date.now(),
        isUneditedDefault: false,
      };
    }
  } catch {
    // ignore
  }
  return null;
}
