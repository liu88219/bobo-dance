import { AudioMode, DEFAULT_CROP, FitMode, LayoutMode, VideoCrop } from '../types/dance';
import { computeSmoothSyncAction, computeSyncedPracticeTime, formatSpeedLabel } from '../utils/youtube';

export interface ExportComparisonOptions {
  mvUrl: string;
  practiceUrl: string;
  layout: LayoutMode;
  fitMode: FitMode;
  splitRatio: number;
  mvStartSec: number;
  practiceStartSec: number;
  mvSpeed: number;
  practiceSpeed: number;
  startMvSec: number;
  endMvSec: number;
  mirrorTop: boolean;
  mirrorBottom: boolean;
  topCrop: VideoCrop;
  bottomCrop: VideoCrop;
  audioMode: AudioMode;
  songTitle: string;
  showGrid: boolean;
  onProgress?: (pct: number, currentSec: number, totalSec: number) => void;
}

export interface ExportSoloPracticeOptions {
  practiceUrl: string;
  fitMode: FitMode;
  speed: number;
  startSec: number;
  endSec: number;
  mirror: boolean;
  crop: VideoCrop;
  includeAudio: boolean;
  songTitle: string;
  showGrid: boolean;
  onProgress?: (pct: number, currentSec: number, totalSec: number) => void;
}

export interface ExportComparisonHandle {
  stopEarly: () => void;
  cancel: () => void;
  promise: Promise<{ blob: Blob; ext: 'mp4' | 'webm'; mimeType: string; fileName: string }>;
}

function drawVideoToRect(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  x: number,
  y: number,
  w: number,
  h: number,
  fitMode: FitMode,
  mirror: boolean,
  crop: VideoCrop = DEFAULT_CROP
) {
  const vw = video.videoWidth || 16;
  const vh = video.videoHeight || 9;
  const videoRatio = vw / vh;
  const boxRatio = w / h;

  let sx = 0;
  let sy = 0;
  let sw = vw;
  let sh = vh;
  let dw = w;
  let dh = h;

  if (fitMode === 'cover') {
    if (videoRatio > boxRatio) {
      sw = vh * boxRatio;
      sx = (vw - sw) / 2;
    } else {
      sh = vw / boxRatio;
      sy = (vh - sh) / 2;
    }
  } else {
    if (videoRatio > boxRatio) {
      dh = w / videoRatio;
    } else {
      dw = h * videoRatio;
    }
  }

  const zoom = Math.max(1, Math.min(3, crop?.zoom || 1));
  const panPxX = ((crop?.panX || 0) / 100) * w;
  const panPxY = ((crop?.panY || 0) / 100) * h;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Match CSS outer translate(panX%, panY%) scale(zoom) + inner scaleX(-1)
  ctx.translate(x + w / 2 + panPxX, y + h / 2 + panPxY);
  ctx.scale(zoom, zoom);
  if (mirror) {
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

function drawGridOverlay(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  accent: string
) {
  ctx.save();
  ctx.strokeStyle = 'rgba(250, 248, 243, 0.16)';
  ctx.lineWidth = 1.5;
  for (const gx of [x + w / 3, x + (w * 2) / 3]) {
    ctx.beginPath();
    ctx.moveTo(gx, y);
    ctx.lineTo(gx, y + h);
    ctx.stroke();
  }
  for (const gy of [y + h / 3, y + (h * 2) / 3]) {
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.lineTo(x + w, gy);
    ctx.stroke();
  }
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = accent;
  ctx.beginPath();
  ctx.moveTo(x + w / 2, y);
  ctx.lineTo(x + w / 2, y + h);
  ctx.stroke();
  ctx.restore();
}

function pickBestRecorderMime(): { mimeType: string; ext: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: 'video/mp4', ext: 'mp4' };
  }
  const candidates: Array<{ mimeType: string; ext: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=h264,aac', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', ext: 'mp4' };
}

async function waitLoadedAndSeek(video: HTMLVideoElement, targetSec: number): Promise<void> {
  if (video.readyState < 1) {
    await new Promise<void>((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error('無法載入匯出影片來源'));
      };
      const cleanup = () => {
        video.removeEventListener('loadedmetadata', onLoaded);
        video.removeEventListener('error', onErr);
      };
      video.addEventListener('loadedmetadata', onLoaded);
      video.addEventListener('error', onErr);
    });
  }
  const clamped = Math.max(
    0,
    Math.min(Number.isFinite(video.duration) && video.duration > 0 ? video.duration - 0.05 : targetSec, targetSec)
  );
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener('seeked', finish);
      resolve();
    };
    video.addEventListener('seeked', finish);
    try {
      video.currentTime = clamped;
    } catch {
      finish();
    }
    window.setTimeout(finish, 900);
  });
}

/**
 * Synthesize a dual-panel comparison video (MV + Practice Video) into an MP4/WebM Blob using
 * dedicated offscreen <video> instances so live preview playback & audio routing stay untouched.
 */
export function startComparisonExport(options: ExportComparisonOptions): ExportComparisonHandle {
  let cancelled = false;
  let stopRequested = false;
  let recorder: MediaRecorder | null = null;
  let rafId = 0;

  const stopEarly = () => {
    stopRequested = true;
  };

  const cancel = () => {
    cancelled = true;
    stopRequested = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
  };

  const promise = (async () => {
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('此瀏覽器不支援影片錄製匯出，請改用「🎬 純淨錄影模式」搭配 iPhone 內建螢幕錄影！');
    }

    const mvVid = document.createElement('video');
    const prVid = document.createElement('video');
    mvVid.src = options.mvUrl;
    prVid.src = options.practiceUrl;
    mvVid.playsInline = true;
    prVid.playsInline = true;
    mvVid.preload = 'auto';
    prVid.preload = 'auto';
    mvVid.crossOrigin = 'anonymous';
    prVid.crossOrigin = 'anonymous';

    // Hidden offscreen DOM mount improves iOS Safari hardware decoding stability
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0.01;pointer-events:none;';
    holder.appendChild(mvVid);
    holder.appendChild(prVid);
    document.body.appendChild(holder);

    let audioCtx: AudioContext | null = null;
    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      try {
        mvVid.pause();
        prVid.pause();
        mvVid.removeAttribute('src');
        prVid.removeAttribute('src');
        mvVid.load();
        prVid.load();
      } catch {
        // ignore
      }
      if (holder.parentNode) holder.parentNode.removeChild(holder);
      if (audioCtx) {
        audioCtx.close().catch(() => {});
      }
    };

    try {
      const startMv = Math.max(0, options.startMvSec);
      const mvRate = Math.max(0.25, Math.min(2, options.mvSpeed || 1));
      const prRate = Math.max(0.25, Math.min(2, options.practiceSpeed || 1));
      const initialSync = computeSyncedPracticeTime(
        startMv,
        options.mvStartSec,
        options.practiceStartSec,
        mvRate,
        prRate
      );
      const startPr = Math.max(0, initialSync.targetSec);
      await Promise.all([waitLoadedAndSeek(mvVid, startMv), waitLoadedAndSeek(prVid, startPr)]);

      if (cancelled) throw new Error('已取消匯出');

      const mvDur = Number.isFinite(mvVid.duration) && mvVid.duration > 0 ? mvVid.duration : 30;
      const endMv = Math.min(mvDur, Math.max(startMv + 1, options.endMvSec));
      const totalMvSpan = Math.max(0.5, endMv - startMv);

      const isVertical = options.layout === 'vertical';
      const canvas = document.createElement('canvas');
      canvas.width = isVertical ? 720 : 1280;
      canvas.height = isVertical ? 1280 : 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('無法初始化合成畫布');

      // Setup Web Audio mixing (avoids iOS silent-track bug)
      const AudioCtxClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const tracks: MediaStreamTrack[] = [];
      const canvasStream = canvas.captureStream(30);
      tracks.push(...canvasStream.getVideoTracks());

      if (AudioCtxClass && options.audioMode !== 'mute') {
        try {
          audioCtx = new AudioCtxClass();
          if (audioCtx.state === 'suspended') {
            await audioCtx.resume();
          }
          const dest = audioCtx.createMediaStreamDestination();
          if (options.audioMode === 'mv' || options.audioMode === 'both') {
            mvVid.muted = false;
            const srcMv = audioCtx.createMediaElementSource(mvVid);
            srcMv.connect(dest);
          } else {
            mvVid.muted = true;
          }
          if (options.audioMode === 'practice' || options.audioMode === 'both') {
            prVid.muted = false;
            const srcPr = audioCtx.createMediaElementSource(prVid);
            srcPr.connect(dest);
          } else {
            prVid.muted = true;
          }
          tracks.push(...dest.stream.getAudioTracks());
        } catch {
          // Fallback to video-only recording if AudioContext routing fails
          mvVid.muted = true;
          prVid.muted = true;
        }
      } else {
        mvVid.muted = true;
        prVid.muted = true;
      }

      const combinedStream = new MediaStream(tracks);
      const { mimeType, ext } = pickBestRecorderMime();
      const recorderOpts: MediaRecorderOptions = mimeType
        ? { mimeType, videoBitsPerSecond: 3200000 }
        : { videoBitsPerSecond: 3200000 };

      const chunks: Blob[] = [];
      recorder = new MediaRecorder(combinedStream, recorderOpts);
      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) chunks.push(evt.data);
      };

      const stoppedPromise = new Promise<Blob>((resolve, reject) => {
        if (!recorder) return reject(new Error('錄製器初始化失敗'));
        recorder.onstop = () => {
          const finalType = mimeType || recorder?.mimeType || (ext === 'mp4' ? 'video/mp4' : 'video/webm');
          const blob = new Blob(chunks, { type: finalType });
          if (blob.size === 0) {
            reject(new Error('匯出檔案為空，請確認影片可正常播放，或改用「純淨錄影模式」搭配 iPhone 螢幕錄影'));
            return;
          }
          resolve(blob);
        };
        recorder.onerror = () => reject(new Error('影片合成過程中發生錯誤'));
      });

      mvVid.playbackRate = mvRate;
      prVid.playbackRate = prRate;
      const speedBadgeText =
        Math.abs(mvRate - prRate) < 0.005
          ? formatSpeedLabel(mvRate)
          : `MV ${formatSpeedLabel(mvRate)} / 練習 ${formatSpeedLabel(prRate)}`;

      const footerH = 44;
      const gap = 8;
      const drawCompositeFrame = () => {
        ctx.fillStyle = '#1E1A17';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const usableH = canvas.height - footerH;
        if (isVertical) {
          const topH = Math.round((usableH - gap) * options.splitRatio);
          const botY = topH + gap;
          const botH = usableH - botY;

          drawVideoToRect(
            ctx,
            mvVid,
            0,
            0,
            canvas.width,
            topH,
            options.fitMode,
            options.mirrorTop,
            options.topCrop
          );
          if (options.showGrid) drawGridOverlay(ctx, 0, 0, canvas.width, topH, 'rgba(242,202,98,0.4)');

          drawVideoToRect(
            ctx,
            prVid,
            0,
            botY,
            canvas.width,
            botH,
            options.fitMode,
            options.mirrorBottom,
            options.bottomCrop
          );
          if (options.showGrid) drawGridOverlay(ctx, 0, botY, canvas.width, botH, 'rgba(196,142,99,0.4)');

          // Corner pills
          ctx.fillStyle = 'rgba(242, 202, 98, 0.92)';
          ctx.beginPath();
          ctx.roundRect(16, 16, 86, 30, 15);
          ctx.fill();
          ctx.fillStyle = '#2D251E';
          ctx.font = 'bold 16px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('MV 原版', 59, 31);

          ctx.fillStyle = 'rgba(196, 142, 99, 0.92)';
          ctx.beginPath();
          ctx.roundRect(16, botY + 16, 102, 30, 15);
          ctx.fill();
          ctx.fillStyle = '#FFFDF9';
          ctx.fillText('我的練習', 67, botY + 31);
        } else {
          const leftW = Math.round((canvas.width - gap) * options.splitRatio);
          const rightX = leftW + gap;
          const rightW = canvas.width - rightX;

          drawVideoToRect(
            ctx,
            mvVid,
            0,
            0,
            leftW,
            usableH,
            options.fitMode,
            options.mirrorTop,
            options.topCrop
          );
          if (options.showGrid) drawGridOverlay(ctx, 0, 0, leftW, usableH, 'rgba(242,202,98,0.4)');

          drawVideoToRect(
            ctx,
            prVid,
            rightX,
            0,
            rightW,
            usableH,
            options.fitMode,
            options.mirrorBottom,
            options.bottomCrop
          );
          if (options.showGrid) drawGridOverlay(ctx, rightX, 0, rightW, usableH, 'rgba(196,142,99,0.4)');

          ctx.fillStyle = 'rgba(242, 202, 98, 0.92)';
          ctx.beginPath();
          ctx.roundRect(16, 16, 86, 30, 15);
          ctx.fill();
          ctx.fillStyle = '#2D251E';
          ctx.font = 'bold 16px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('MV 原版', 59, 31);

          ctx.fillStyle = 'rgba(196, 142, 99, 0.92)';
          ctx.beginPath();
          ctx.roundRect(rightX + 16, 16, 102, 30, 15);
          ctx.fill();
          ctx.fillStyle = '#FFFDF9';
          ctx.fillText('我的練習', rightX + 67, 31);
        }

        // Bottom watermark strip
        ctx.fillStyle = '#28221D';
        ctx.fillRect(0, usableH, canvas.width, footerH);
        ctx.fillStyle = '#E7DFD2';
        ctx.font = 'bold 16px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`bobo-dance · ${options.songTitle || '練舞對比'}`, 18, usableH + footerH / 2);

        ctx.fillStyle = '#F2CA62';
        ctx.textAlign = 'right';
        ctx.fillText(`${speedBadgeText}  |  ${mvVid.currentTime.toFixed(1)}s`, canvas.width - 18, usableH + footerH / 2);
      };

      // Paint first frame BEFORE recorder.start() (critical for iOS Safari non-zero chunks)
      drawCompositeFrame();
      recorder.start(250);

      await mvVid.play();
      if (!initialSync.isBeforeStart) {
        await prVid.play().catch(() => {});
      }

      let lastSyncCheck = performance.now();
      let lastHardSeekTs = 0;
      const loop = () => {
        if (cancelled) return;
        drawCompositeFrame();

        const elapsed = Math.max(0, mvVid.currentTime - startMv);
        const pct = Math.min(100, Math.round((elapsed / totalMvSpan) * 100));
        options.onProgress?.(pct, elapsed, totalMvSpan);

        // Smooth PLL drift guard during recording (no repetitive hard-seek stuttering!)
        const now = performance.now();
        if (now - lastSyncCheck > 320) {
          lastSyncCheck = now;
          const synced = computeSyncedPracticeTime(
            mvVid.currentTime,
            options.mvStartSec,
            options.practiceStartSec,
            mvRate,
            prRate,
            prVid.duration
          );
          if (synced.isBeforeStart) {
            if (!prVid.paused) prVid.pause();
            if (prVid.currentTime > 0.05) prVid.currentTime = 0;
          } else if (!synced.isAfterEnd) {
            if (prVid.paused) prVid.play().catch(() => {});
            const decision = computeSmoothSyncAction(prVid.currentTime, synced.targetSec, prRate, false);
            if (decision.action === 'seek' && now - lastHardSeekTs > 1500) {
              lastHardSeekTs = now;
              prVid.currentTime = synced.targetSec;
              prVid.playbackRate = prRate;
            } else if (Math.abs(prVid.playbackRate - decision.rate) > 0.005) {
              prVid.playbackRate = decision.rate;
            }
          }
        }

        if (stopRequested || mvVid.ended || mvVid.currentTime >= endMv - 0.04) {
          mvVid.pause();
          prVid.pause();
          if (recorder && recorder.state !== 'inactive') {
            recorder.stop();
          }
          return;
        }
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);

      const blob = await stoppedPromise;
      if (cancelled) throw new Error('已取消匯出');

      const safeTitle = (options.songTitle || 'bobo-dance')
        .replace(/[^\w\u4e00-\u9fff-]+/g, '_')
        .slice(0, 32);
      const fileName = `${safeTitle}_${formatSpeedLabel(prRate)}_對比.${ext}`;

      return { blob, ext, mimeType: blob.type || mimeType || 'video/mp4', fileName };
    } finally {
      cleanup();
    }
  })();

  return { stopEarly, cancel, promise };
}

/**
 * Synthesize ONLY the user's own practice video (applying restored speed e.g. 1.18x/1.25x,
 * exact start-end clip trim, zoom/pan crop, mirror flip, and optional audio) into an MP4/WebM Blob.
 * Works 100% independently of YouTube mode!
 */
export function startSoloPracticeExport(options: ExportSoloPracticeOptions): ExportComparisonHandle {
  let cancelled = false;
  let stopRequested = false;
  let recorder: MediaRecorder | null = null;
  let rafId = 0;

  const stopEarly = () => {
    stopRequested = true;
  };

  const cancel = () => {
    cancelled = true;
    stopRequested = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
  };

  const promise = (async () => {
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('此瀏覽器不支援影片匯出，請改用 iOS Safari 最新版或桌面 Chrome');
    }

    const prVid = document.createElement('video');
    prVid.src = options.practiceUrl;
    prVid.playsInline = true;
    prVid.preload = 'auto';
    prVid.crossOrigin = 'anonymous';

    const holder = document.createElement('div');
    holder.style.cssText =
      'position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0.01;pointer-events:none;';
    holder.appendChild(prVid);
    document.body.appendChild(holder);

    let audioCtx: AudioContext | null = null;
    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      try {
        prVid.pause();
        prVid.removeAttribute('src');
        prVid.load();
      } catch {
        // ignore
      }
      if (holder.parentNode) holder.parentNode.removeChild(holder);
      if (audioCtx) audioCtx.close().catch(() => {});
    };

    try {
      const startSec = Math.max(0, options.startSec);
      await waitLoadedAndSeek(prVid, startSec);
      if (cancelled) throw new Error('已取消匯出');

      const dur = Number.isFinite(prVid.duration) && prVid.duration > 0 ? prVid.duration : 30;
      const endSec = Math.min(dur, Math.max(startSec + 0.5, options.endSec));
      const totalSpan = Math.max(0.5, endSec - startSec);

      // Match video's natural aspect ratio cleanly (portrait 720x1280, landscape 1280x720, or square 960x960)
      const vw = prVid.videoWidth || 720;
      const vh = prVid.videoHeight || 1280;
      const ratio = vw / vh;
      const canvas = document.createElement('canvas');
      if (ratio < 0.85) {
        canvas.width = 720;
        canvas.height = 1280;
      } else if (ratio > 1.15) {
        canvas.width = 1280;
        canvas.height = 720;
      } else {
        canvas.width = 960;
        canvas.height = 960;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('無法初始化匯出畫布');

      const tracks: MediaStreamTrack[] = [];
      const canvasStream = canvas.captureStream(30);
      tracks.push(...canvasStream.getVideoTracks());

      const AudioCtxClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

      // Preserve natural pitch when exporting with audio
      const pEl = prVid as HTMLVideoElement & {
        preservesPitch?: boolean;
        webkitPreservesPitch?: boolean;
      };
      if ('preservesPitch' in pEl) pEl.preservesPitch = options.includeAudio;
      if ('webkitPreservesPitch' in pEl) pEl.webkitPreservesPitch = options.includeAudio;

      if (AudioCtxClass && options.includeAudio) {
        try {
          audioCtx = new AudioCtxClass();
          if (audioCtx.state === 'suspended') await audioCtx.resume();
          const dest = audioCtx.createMediaStreamDestination();
          prVid.muted = false;
          const srcPr = audioCtx.createMediaElementSource(prVid);
          srcPr.connect(dest);
          tracks.push(...dest.stream.getAudioTracks());
        } catch {
          prVid.muted = true;
        }
      } else {
        prVid.muted = true;
      }

      const combinedStream = new MediaStream(tracks);
      const { mimeType, ext } = pickBestRecorderMime();
      const recorderOpts: MediaRecorderOptions = mimeType
        ? { mimeType, videoBitsPerSecond: 3500000 }
        : { videoBitsPerSecond: 3500000 };

      const chunks: Blob[] = [];
      recorder = new MediaRecorder(combinedStream, recorderOpts);
      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) chunks.push(evt.data);
      };

      const stoppedPromise = new Promise<Blob>((resolve, reject) => {
        if (!recorder) return reject(new Error('錄製器初始化失敗'));
        recorder.onstop = () => {
          const finalType =
            mimeType || recorder?.mimeType || (ext === 'mp4' ? 'video/mp4' : 'video/webm');
          const blob = new Blob(chunks, { type: finalType });
          if (blob.size === 0) {
            reject(new Error('匯出檔案為空，請確認影片可正常播放後重試'));
            return;
          }
          resolve(blob);
        };
        recorder.onerror = () => reject(new Error('影片合成過程中發生錯誤'));
      });

      const rate = Math.max(0.25, Math.min(2, options.speed || 1));
      prVid.playbackRate = rate;

      const drawFrame = () => {
        ctx.fillStyle = '#1E1A17';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        drawVideoToRect(
          ctx,
          prVid,
          0,
          0,
          canvas.width,
          canvas.height,
          options.fitMode,
          options.mirror,
          options.crop
        );
        if (options.showGrid) {
          drawGridOverlay(ctx, 0, 0, canvas.width, canvas.height, 'rgba(196,142,99,0.45)');
        }
      };

      drawFrame();
      recorder.start(250);
      await prVid.play();

      const loop = () => {
        if (cancelled) return;
        drawFrame();

        const elapsed = Math.max(0, prVid.currentTime - startSec);
        const pct = Math.min(100, Math.round((elapsed / totalSpan) * 100));
        options.onProgress?.(pct, elapsed, totalSpan);

        if (stopRequested || prVid.ended || prVid.currentTime >= endSec - 0.04) {
          prVid.pause();
          if (recorder && recorder.state !== 'inactive') {
            recorder.stop();
          }
          return;
        }
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);

      const blob = await stoppedPromise;
      if (cancelled) throw new Error('已取消匯出');

      const safeTitle = (options.songTitle || 'bobo-dance')
        .replace(/[^\w\u4e00-\u9fff-]+/g, '_')
        .slice(0, 32);
      const fileName = `${safeTitle}_${formatSpeedLabel(rate)}_我的練舞.${ext}`;

      return { blob, ext, mimeType: blob.type || mimeType || 'video/mp4', fileName };
    } finally {
      cleanup();
    }
  })();

  return { stopEarly, cancel, promise };
}

export function isTabRegionCaptureSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

export interface TabCaptureHandle {
  stop: () => void;
  promise: Promise<{ blob: Blob; ext: 'mp4' | 'webm'; mimeType: string; fileName: string }>;
}

/**
 * Desktop Chrome/Edge zero-download dual-video capture using getDisplayMedia({ preferCurrentTab: true })
 * + Region Capture (CropTarget.fromElement) so YouTube + Practice Video + Tab Audio are recorded cleanly
 * straight from the dual stage box without ever downloading the MV file!
 */
export async function startStageRegionCapture(
  stageElement: HTMLElement,
  songTitle: string,
  onReadyToPlay: () => void
): Promise<TabCaptureHandle> {
  if (!isTabRegionCaptureSupported()) {
    throw new Error('此瀏覽器不支援分頁直接擷取，請使用電腦版 Chrome / Edge');
  }

  const displayOpts = {
    video: {
      displaySurface: 'browser',
      frameRate: { ideal: 30, max: 60 },
    },
    audio: true,
    preferCurrentTab: true,
    selfBrowserSurface: 'include',
    surfaceSwitching: 'exclude',
  } as DisplayMediaStreamOptions;

  const stream = await navigator.mediaDevices.getDisplayMedia(displayOpts);
  const [videoTrack] = stream.getVideoTracks();

  // Apply Chrome Region Capture CropTarget to strictly crop ONLY the dual video stage box!
  try {
    const CropTargetApi = (
      window as unknown as {
        CropTarget?: { fromElement: (el: Element) => Promise<unknown> };
      }
    ).CropTarget;
    const cropTrack = videoTrack as MediaStreamTrack & {
      cropTo?: (target: unknown) => Promise<void>;
    };
    if (CropTargetApi && typeof CropTargetApi.fromElement === 'function' && typeof cropTrack.cropTo === 'function') {
      const target = await CropTargetApi.fromElement(stageElement);
      await cropTrack.cropTo(target);
    }
  } catch {
    // Graceful fallback: still records current tab even if user picked another surface or cropTo unavailable
  }

  const { mimeType, ext } = pickBestRecorderMime();
  const recorderOpts: MediaRecorderOptions = mimeType
    ? { mimeType, videoBitsPerSecond: 4000000 }
    : { videoBitsPerSecond: 4000000 };

  const chunks: Blob[] = [];
  const recorder = new MediaRecorder(stream, recorderOpts);
  recorder.ondataavailable = (evt) => {
    if (evt.data && evt.data.size > 0) chunks.push(evt.data);
  };

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    stream.getTracks().forEach((t) => t.stop());
  };

  // Stop cleanly if user clicks browser's native "Stop sharing" bar
  videoTrack.addEventListener('ended', stop, { once: true });

  const promise = new Promise<{
    blob: Blob;
    ext: 'mp4' | 'webm';
    mimeType: string;
    fileName: string;
  }>((resolve, reject) => {
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const finalType =
        mimeType || recorder.mimeType || (ext === 'mp4' ? 'video/mp4' : 'video/webm');
      const blob = new Blob(chunks, { type: finalType });
      if (blob.size === 0) {
        reject(new Error('錄製檔案為空，請確認有勾選「分享此分頁」並播放影片'));
        return;
      }
      const safeTitle = (songTitle || 'bobo-dance')
        .replace(/[^\w\u4e00-\u9fff-]+/g, '_')
        .slice(0, 32);
      resolve({
        blob,
        ext,
        mimeType: finalType,
        fileName: `${safeTitle}_YouTube對比.${ext}`,
      });
    };
    recorder.onerror = () => {
      stream.getTracks().forEach((t) => t.stop());
      reject(new Error('分頁擷取錄製時發生錯誤'));
    };
  });

  recorder.start(250);
  onReadyToPlay();

  return { stop, promise };
}

/**
 * Trigger native iOS Share Sheet (Save Video to Photos / Send to LINE) when supported,
 * with automatic fallback to standard file download.
 */
export async function shareOrDownloadVideo(
  blob: Blob,
  fileName: string,
  mimeType: string
): Promise<'shared' | 'downloaded'> {
  try {
    const file = new File([blob], fileName, { type: mimeType });
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.canShare === 'function' &&
      typeof navigator.share === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      await navigator.share({
        files: [file],
        title: fileName,
        text: '用 bobo-dance 合成的練舞上下對比影片 🧸',
      });
      return 'shared';
    }
  } catch (err) {
    // If user canceled native share sheet, don't force duplicate download
    if (err instanceof Error && err.name === 'AbortError') {
      return 'shared';
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1500);
  return 'downloaded';
}
