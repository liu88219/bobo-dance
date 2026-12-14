import { SourceMode } from '../types/dance';

export const YT_DEFAULT_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

/**
 * Extract 11-char YouTube video ID from any YouTube URL (watch, youtu.be, shorts, embed, live, mobile, music) or raw ID.
 */
export function extractYouTubeId(raw: string): string | null {
  const input = (raw || '').trim();
  if (!input) return null;

  // Raw 11-char ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(input)) {
    return input;
  }

  try {
    const normalized = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    const url = new URL(normalized);
    const host = url.hostname.replace(/^www\./, '').toLowerCase();

    if (host === 'youtu.be') {
      const seg = url.pathname.split('/').filter(Boolean)[0];
      if (seg && /^[a-zA-Z0-9_-]{11}$/.test(seg)) return seg;
    }

    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      const vParam = url.searchParams.get('v');
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;

      const parts = url.pathname.split('/').filter(Boolean);
      const prefixes = ['shorts', 'embed', 'live', 'v'];
      if (parts.length >= 2 && prefixes.includes(parts[0])) {
        const candidate = parts[1];
        if (/^[a-zA-Z0-9_-]{11}$/.test(candidate)) return candidate;
      }
    }
  } catch {
    // fallback regex
  }

  const fallback = input.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([a-zA-Z0-9_-]{11})/);
  return fallback ? fallback[1] : null;
}

/**
 * Resolve the actual playback rate both videos must run at so they NEVER drift out of sync.
 * - In 'local' mode: HTML5 <video> natively supports exact decimal speeds (0.5, 0.75, 0.8, 0.85, 0.9, 1).
 * - In 'youtube' mode: YouTube IFrame API restricts speeds to its whitelist (typically 0.25, 0.5, 0.75, 1...).
 *   We snap to the nearest supported YouTube rate and apply that exact rate to the practice video too.
 */
export function resolveEffectiveRate(
  requestedRate: number,
  sourceMode: SourceMode,
  availableYtRates: number[] = YT_DEFAULT_RATES
): number {
  const safeReq = Number.isFinite(requestedRate) && requestedRate > 0 ? requestedRate : 1;
  if (sourceMode === 'local') {
    return Math.round(safeReq * 100) / 100;
  }

  const rates =
    Array.isArray(availableYtRates) && availableYtRates.length > 0
      ? availableYtRates
      : YT_DEFAULT_RATES;

  // Exact match
  const exact = rates.find((r) => Math.abs(r - safeReq) < 0.001);
  if (exact !== undefined) return exact;

  // Nearest supported YouTube rate
  let best = rates[0];
  let bestDist = Math.abs(rates[0] - safeReq);
  for (let i = 1; i < rates.length; i++) {
    const d = Math.abs(rates[i] - safeReq);
    if (d < bestDist) {
      bestDist = d;
      best = rates[i];
    }
  }
  return best;
}

/**
 * Given MV anchor timestamp & Practice anchor timestamp where the same dance beat happens,
 * compute offsetSec such that practiceTime = mvTime + offsetSec.
 */
export function computeOffsetFromAnchors(mvAnchorSec: number, practiceAnchorSec: number): number {
  return Math.round((practiceAnchorSec - mvAnchorSec) * 100) / 100;
}

/**
 * Compute target practice video timestamp given:
 * - Current MV timestamp (`mvTimeSec`)
 * - MV start anchor (`mvStartSec`) & Practice start anchor (`practiceStartSec`)
 * - Respective playback speeds (`mvSpeed`, `practiceSpeed`)
 *
 * Math: elapsedWallTime = (mvTimeSec - mvStartSec) / mvSpeed
 *       practiceTime    = practiceStartSec + elapsedWallTime * practiceSpeed
 */
export function computeSyncedPracticeTime(
  mvTimeSec: number,
  mvStartSec: number,
  practiceStartSec: number,
  mvSpeed = 1,
  practiceSpeed = 1,
  practiceDuration?: number
): { targetSec: number; isBeforeStart: boolean; isAfterEnd: boolean; waitWallSec: number } {
  const safeMvSpeed = mvSpeed > 0 ? mvSpeed : 1;
  const safePrSpeed = practiceSpeed > 0 ? practiceSpeed : 1;
  const elapsedWall = (mvTimeSec - mvStartSec) / safeMvSpeed;
  const raw = practiceStartSec + elapsedWall * safePrSpeed;

  if (raw < 0) {
    return {
      targetSec: 0,
      isBeforeStart: true,
      isAfterEnd: false,
      waitWallSec: Math.abs(raw) / safePrSpeed,
    };
  }
  if (
    typeof practiceDuration === 'number' &&
    Number.isFinite(practiceDuration) &&
    practiceDuration > 0 &&
    raw > practiceDuration
  ) {
    return {
      targetSec: practiceDuration,
      isBeforeStart: false,
      isAfterEnd: true,
      waitWallSec: 0,
    };
  }
  return {
    targetSec: raw,
    isBeforeStart: false,
    isAfterEnd: false,
    waitWallSec: 0,
  };
}

/**
 * Legacy helper kept for backward compatibility.
 */
export function computePracticeTime(
  mvTimeSec: number,
  offsetSec: number,
  practiceDuration?: number
): { targetSec: number; isBeforeStart: boolean; isAfterEnd: boolean } {
  const res = computeSyncedPracticeTime(mvTimeSec, 0, offsetSec, 1, 1, practiceDuration);
  return {
    targetSec: res.targetSec,
    isBeforeStart: res.isBeforeStart,
    isAfterEnd: res.isAfterEnd,
  };
}

export function clampSpeed(rate: number, precision = 4): number {
  const clamped = Math.max(0.25, Math.min(2.0, rate));
  const factor = Math.pow(10, precision);
  return Math.round(clamped * factor) / factor;
}

/**
 * Given the MV's target playback speed and the original speed at which the practice video
 * was filmed (e.g., 0.8, 0.85, 0.9 in dance class), compute the exact playbackRate for the
 * practice video (4-decimal precision so long clips have zero rounding drift!).
 */
export function computeNormalizedPracticeRate(
  mvSpeed: number,
  practiceRecordedSpeed: number
): number {
  const safeMv = mvSpeed > 0 ? mvSpeed : 1;
  const safeRec = practiceRecordedSpeed > 0 ? practiceRecordedSpeed : 1;
  return clampSpeed(safeMv / safeRec, 4);
}

/**
 * Smooth PLL sync decision (prevents iOS Safari hardware decoder stuttering!).
 * - |drift| < deadbandSec: keep pure nominal rate (zero jitter, 60fps smooth)
 * - deadbandSec <= |drift| < hardSeekSec: gentle ±4% micro-rate nudge (zero frame drops!)
 * - |drift| >= hardSeekSec: one-shot hard seek (respecting cooldown outside)
 */
export function computeSmoothSyncAction(
  actualPracticeSec: number,
  expectedPracticeSec: number,
  nominalRate: number,
  isYouTubeMaster: boolean
): { action: 'none' | 'nudge' | 'seek'; rate: number } {
  const drift = actualPracticeSec - expectedPracticeSec; // positive = practice is ahead
  const absDrift = Math.abs(drift);
  const deadband = isYouTubeMaster ? 0.22 : 0.14;
  const hardSeek = isYouTubeMaster ? 0.85 : 0.65;

  if (absDrift < deadband) {
    return { action: 'none', rate: nominalRate };
  }
  if (absDrift < hardSeek) {
    const factor = drift > 0 ? 0.96 : 1.04;
    return { action: 'nudge', rate: clampSpeed(nominalRate * factor, 4) };
  }
  return { action: 'seek', rate: nominalRate };
}

/**
 * Compute the effective end timestamp (in MV time) considering optional MV end,
 * optional Practice end, and legacy loopB. Returns whichever valid boundary arrives first.
 */
export function computeEffectiveEndMvSec(
  mvStartSec: number,
  mvEndSec: number | null,
  practiceStartSec: number,
  practiceEndSec: number | null,
  mvSpeed: number,
  practiceSpeed: number
): number | null {
  const safeMvSpeed = mvSpeed > 0 ? mvSpeed : 1;
  const safePrSpeed = practiceSpeed > 0 ? practiceSpeed : 1;
  const candidates: number[] = [];

  if (typeof mvEndSec === 'number' && Number.isFinite(mvEndSec) && mvEndSec > mvStartSec + 0.25) {
    candidates.push(mvEndSec);
  }
  if (
    typeof practiceEndSec === 'number' &&
    Number.isFinite(practiceEndSec) &&
    practiceEndSec > practiceStartSec + 0.25
  ) {
    const mappedMvEnd =
      mvStartSec + ((practiceEndSec - practiceStartSec) * safeMvSpeed) / safePrSpeed;
    if (mappedMvEnd > mvStartSec + 0.25) {
      candidates.push(Math.round(mappedMvEnd * 100) / 100);
    }
  }

  if (candidates.length === 0) return null;
  return Math.min(...candidates);
}

export function formatSpeedLabel(rate: number): string {
  return `${(Math.round(rate * 100) / 100).toFixed(2).replace(/\.?0+$/, '')}x`;
}

export function clampCrop(crop: { zoom: number; panX: number; panY: number }): {
  zoom: number;
  panX: number;
  panY: number;
} {
  const zoom = Math.round(Math.max(1, Math.min(3, crop.zoom || 1)) * 100) / 100;
  const maxPan = Math.min(100, Math.round((zoom - 1) * 50 + 20));
  const panX = Math.round(Math.max(-maxPan, Math.min(maxPan, crop.panX || 0)) * 10) / 10;
  const panY = Math.round(Math.max(-maxPan, Math.min(maxPan, crop.panY || 0)) * 10) / 10;
  return { zoom, panX, panY };
}

export function formatTimecode(sec: number, showCentiseconds = true): string {
  if (!Number.isFinite(sec) || sec < 0) {
    return showCentiseconds ? '00:00.00' : '00:00';
  }
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (!showCentiseconds) {
    return `${String(mins).padStart(2, '0')}:${String(Math.floor(rem)).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}`;
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

// Singleton loader for YouTube IFrame API
let ytApiPromise: Promise<void> | null = null;

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement | string,
        config: {
          videoId: string;
          width?: string | number;
          height?: string | number;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (event: { target: YTPlayerInstance }) => void;
            onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
            onPlaybackRateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
            onError?: (event: { data: number }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState?: {
        UNSTARTED: number;
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
        BUFFERING: number;
        CUED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

export interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  setPlaybackRate: (suggestedRate: number) => void;
  getPlaybackRate: () => number;
  getAvailablePlaybackRates: () => number[];
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  loadVideoById: (videoId: string, startSeconds?: number) => void;
  cueVideoById: (videoId: string, startSeconds?: number) => void;
  destroy: () => void;
}

export function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve();
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve, reject) => {
    const existingCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (existingCallback) existingCallback();
      resolve();
    };

    const existingScript = document.querySelector(
      'script[src*="youtube.com/iframe_api"]'
    ) as HTMLScriptElement | null;
    if (!existingScript) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => {
        ytApiPromise = null;
        reject(new Error('YouTube IFrame API 載入失敗'));
      };
      document.head.appendChild(tag);
    }

    // Timeout safety in case YouTube is blocked
    window.setTimeout(() => {
      if (window.YT && typeof window.YT.Player === 'function') {
        resolve();
      }
    }, 8000);
  });

  return ytApiPromise;
}
