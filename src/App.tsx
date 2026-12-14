import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cloud,
  Columns2,
  Crop,
  Download,
  FlipHorizontal2,
  Grid3X3,
  Link2,
  Maximize2,
  Minimize2,
  Minus,
  Music,
  Pause,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  RotateCcw,
  Rows2,
  Share2,
  SlidersHorizontal,
  Trash2,
  Unlink2,
  Upload,
  Video,
  Volume2,
  VolumeX,
  X,
  Youtube,
} from 'lucide-react';
import {
  AudioMode,
  DanceNote,
  DanceWorkspaceState,
  DEFAULT_CROP,
  LayoutMode,
  RECORDED_SPEED_OPTIONS,
  SongPreset,
  SPEED_OPTIONS,
  VideoCrop,
  YT_SPEED_BUTTONS,
} from './types/dance';
import {
  clampCrop,
  clampSpeed,
  computeEffectiveEndMvSec,
  computeNormalizedPracticeRate,
  computeOffsetFromAnchors,
  computeSmoothSyncAction,
  computeSyncedPracticeTime,
  extractYouTubeId,
  formatSpeedLabel,
  formatTimecode,
  isIOSDevice,
  loadYouTubeIframeApi,
  resolveEffectiveRate,
  YT_DEFAULT_RATES,
  YTPlayerInstance,
} from './utils/youtube';
import {
  createDefaultSong,
  fetchSharedSong,
  getSavedVaultInfo,
  loadLocalWorkspaceSync,
  loadMergedLocalWorkspace,
  mergeWorkspaces,
  normalizeSongPreset,
  pullWorkspaceFromCloud,
  pushWorkspaceToCloud,
  requestPersistentStorage,
  saveLocalWorkspace,
} from './services/cloudSync';
import { ExportModal } from './components/ExportModal';
import { ShareSongModal } from './components/ShareSongModal';
import { CloudSyncModal } from './components/CloudSyncModal';
import { SongLibraryModal } from './components/SongLibraryModal';
import { CropGestureOverlay } from './components/CropGestureOverlay';
import {
  clearAllCachedVideos,
  deleteCachedVideosForSong,
  formatBytes,
  getLowStorageMode,
  loadCachedVideo,
  saveCachedVideo,
  setLowStorageMode,
} from './services/videoCache';
import {
  shareOrDownloadVideo,
  startStageRegionCapture,
  TabCaptureHandle,
} from './services/videoExporter';

const FRAME_STEP_SEC = 1 / 30; // ~0.033s single-frame step

const AUDIO_LABELS: Record<AudioMode, string> = {
  mv: '🔊 只聽 MV 聲音',
  practice: '🎙 只聽練習聲音',
  both: '🔊 雙邊同時出聲',
  mute: '🔇 全部靜音',
};

const AUDIO_ORDER: AudioMode[] = ['mv', 'practice', 'both', 'mute'];

export default function App() {
  // ---------- Persistent Workspace State ----------
  const [workspace, setWorkspace] = useState<DanceWorkspaceState>(() => loadLocalWorkspaceSync());
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const activeSong: SongPreset = useMemo(() => {
    const raw =
      workspace.songs.find((s) => s.id === workspace.activeSongId) ||
      workspace.songs[0] ||
      createDefaultSong();
    return normalizeSongPreset(raw);
  }, [workspace]);

  // ---------- Session Media State (local Object URLs + IndexedDB auto-restore — NEVER uploaded!) ----------
  const [localMvUrl, setLocalMvUrl] = useState<string | null>(null);
  const [practiceUrl, setPracticeUrl] = useState<string | null>(null);
  const [restoringCache, setRestoringCache] = useState<boolean>(true);
  const localMvUrlRef = useRef<string | null>(null);
  const practiceUrlRef = useRef<string | null>(null);

  const replaceLocalMvUrl = useCallback((nextUrl: string | null) => {
    if (localMvUrlRef.current && localMvUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(localMvUrlRef.current);
    }
    localMvUrlRef.current = nextUrl;
    setLocalMvUrl(nextUrl);
  }, []);

  const replacePracticeUrl = useCallback((nextUrl: string | null) => {
    if (practiceUrlRef.current && practiceUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(practiceUrlRef.current);
    }
    practiceUrlRef.current = nextUrl;
    setPracticeUrl(nextUrl);
  }, []);

  const [ytInput, setYtInput] = useState<string>(activeSong.youtubeUrl || '');
  const [ytAvailableRates, setYtAvailableRates] = useState<number[]>(YT_DEFAULT_RATES);
  const [ytError, setYtError] = useState<string>('');
  const [ytReady, setYtReady] = useState<boolean>(false);

  // ---------- Live Playback State ----------
  const [layout, setLayout] = useState<LayoutMode>('vertical');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [mvTime, setMvTime] = useState<number>(activeSong.mvStartSec || 0);
  const [mvDuration, setMvDuration] = useState<number>(0);
  const [practiceTime, setPracticeTime] = useState<number>(activeSong.practiceStartSec || 0);
  const [practiceDuration, setPracticeDuration] = useState<number>(0);
  const [waitingGapSec, setWaitingGapSec] = useState<number>(0);

  // ---------- UI / Modals / Tabs ----------
  const [showStartPanel, setShowStartPanel] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<'loop' | 'notes' | 'share'>('loop');
  const [cleanMode, setCleanMode] = useState<boolean>(false);
  const [showExportModal, setShowExportModal] = useState<boolean>(false);
  const [showShareModal, setShowShareModal] = useState<boolean>(false);
  const [showSyncModal, setShowSyncModal] = useState<boolean>(false);
  const [showLibraryModal, setShowLibraryModal] = useState<boolean>(false);
  const [noteInput, setNoteInput] = useState<string>('');
  const [bannerToast, setBannerToast] = useState<string>('');
  const [showStageTools, setShowStageTools] = useState<boolean>(false);
  const [cropEditMode, setCropEditMode] = useState<boolean>(false);
  const [cropTarget, setCropTarget] = useState<'top' | 'bottom'>('bottom');
  const [mvBoundaryTab, setMvBoundaryTab] = useState<'start' | 'end'>('start');
  const [prBoundaryTab, setPrBoundaryTab] = useState<'start' | 'end'>('start');
  const [lowStorageMode, setLowStorageModeState] = useState<boolean>(() => getLowStorageMode());
  const [isTabCapturing, setIsTabCapturing] = useState<boolean>(false);

  // ---------- Cloud Sync State ----------
  const savedVault = useMemo(() => getSavedVaultInfo(), []);
  const [vaultKey, setVaultKey] = useState<string | null>(savedVault?.vaultKey ?? null);
  const [vaultSeal, setVaultSeal] = useState<string | null>(savedVault?.seal ?? null);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'pending'>('idle');
  const pushPendingRef = useRef<boolean>(false);
  const syncTimerRef = useRef<number | null>(null);

  // ---------- Media Refs ----------
  const localMvRef = useRef<HTMLVideoElement | null>(null);
  const practiceRef = useRef<HTMLVideoElement | null>(null);
  const ytHostRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const mvInputRef = useRef<HTMLInputElement | null>(null);
  const practiceInputRef = useRef<HTMLInputElement | null>(null);
  const stageCaptureBoxRef = useRef<HTMLDivElement | null>(null);
  const tabCaptureRef = useRef<TabCaptureHandle | null>(null);

  const iosDevice = useMemo(() => isIOSDevice(), []);

  // Effective MV speed (YouTube-safe in youtube mode; exact decimal in local mode)
  const effectiveMvSpeed = useMemo(() => {
    return resolveEffectiveRate(activeSong.mvSpeed, activeSong.sourceMode, ytAvailableRates);
  }, [activeSong.mvSpeed, activeSong.sourceMode, ytAvailableRates]);

  // Practice video speed is ALWAYS 100% freely adjustable (0.25x ~ 2.0x) with 4-decimal precision!
  const effectivePracticeSpeed = useMemo(() => {
    return clampSpeed(activeSong.practiceSpeed, 4);
  }, [activeSong.practiceSpeed]);

  // Unified effective clip end time (considering MV end, Practice end, and legacy loopB)
  const effectiveEndMvSec = useMemo(() => {
    return computeEffectiveEndMvSec(
      activeSong.mvStartSec,
      activeSong.mvEndSec ?? activeSong.loopB,
      activeSong.practiceStartSec,
      activeSong.practiceEndSec,
      effectiveMvSpeed,
      effectivePracticeSpeed
    );
  }, [
    activeSong.mvStartSec,
    activeSong.mvEndSec,
    activeSong.loopB,
    activeSong.practiceStartSec,
    activeSong.practiceEndSec,
    effectiveMvSpeed,
    effectivePracticeSpeed,
  ]);

  const showToast = useCallback((text: string) => {
    setBannerToast(text);
    window.setTimeout(() => {
      setBannerToast((prev) => (prev === text ? '' : prev));
    }, 3400);
  }, []);

  // Keep ytInput synced when switching songs
  useEffect(() => {
    setYtInput(activeSong.youtubeUrl || '');
    setYtError('');
  }, [activeSong.id, activeSong.youtubeUrl]);

  // ---------- Workspace Mutator Helper ----------
  const commitWorkspace = useCallback(
    (updater: (prev: DanceWorkspaceState) => DanceWorkspaceState, shouldPush = true) => {
      setWorkspace((prev) => {
        const next = updater(prev);
        saveLocalWorkspace(next);
        if (shouldPush && vaultKey && !next.isUneditedDefault) {
          pushPendingRef.current = true;
          if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
          syncTimerRef.current = window.setTimeout(() => {
            setSyncStatus('syncing');
            void pushWorkspaceToCloud(vaultKey, workspaceRef.current).then((ok) => {
              pushPendingRef.current = !ok;
              setSyncStatus(ok ? 'synced' : 'pending');
            });
          }, 700);
        }
        return next;
      });
    },
    [vaultKey]
  );

  const updateActiveSong = useCallback(
    (patch: Partial<SongPreset>) => {
      const now = Date.now();
      commitWorkspace((prev) => ({
        ...prev,
        updatedAt: now,
        isUneditedDefault: false,
        songs: prev.songs.map((s) => {
          if (s.id !== activeSong.id) return s;
          const merged = { ...s, ...patch, updatedAt: now };
          const mvStart = Math.max(0, Math.round((merged.mvStartSec ?? 0) * 100) / 100);
          const prStart = Math.max(0, Math.round((merged.practiceStartSec ?? 0) * 100) / 100);
          return {
            ...merged,
            mvStartSec: mvStart,
            practiceStartSec: prStart,
            offsetSec: computeOffsetFromAnchors(mvStart, prStart),
            speed: merged.practiceSpeed ?? merged.speed,
          };
        }),
      }));
    },
    [activeSong.id, commitWorkspace]
  );

  // ---------- Pull & Merge Cloud Sync (Startup + visibilitychange + focus + online) ----------
  const syncWithCloudNow = useCallback(
    async (explicitKey?: string) => {
      const key = explicitKey || vaultKey;
      if (!key) return;
      setSyncStatus('syncing');
      try {
        const remote = await pullWorkspaceFromCloud(key);
        let merged = workspaceRef.current;
        if (remote) {
          merged = mergeWorkspaces(workspaceRef.current, remote);
          setWorkspace(merged);
          saveLocalWorkspace(merged);
        }
        if (
          !merged.isUneditedDefault &&
          (pushPendingRef.current || !remote || merged.updatedAt > remote.updatedAt)
        ) {
          const ok = await pushWorkspaceToCloud(key, merged);
          pushPendingRef.current = !ok;
          setSyncStatus(ok ? 'synced' : 'pending');
        } else {
          setSyncStatus('synced');
        }
      } catch {
        setSyncStatus('pending');
      }
    },
    [vaultKey]
  );

  // Startup: request persistent storage, hydrate IndexedDB, check ?share= param, sync cloud
  useEffect(() => {
    void requestPersistentStorage();
    void loadMergedLocalWorkspace().then((merged) => {
      setWorkspace(merged);
      saveLocalWorkspace(merged);
      if (vaultKey) {
        void syncWithCloudNow(vaultKey);
      }
    });

    const params = new URLSearchParams(window.location.search);
    const shareId = params.get('share');
    if (shareId) {
      void fetchSharedSong(shareId).then((shared) => {
        if (!shared) {
          showToast('找不到這個分享歌單，請確認連結是否完整');
          return;
        }
        const now = Date.now();
        const importedSong = normalizeSongPreset({
          ...createDefaultSong(`shared-${shareId}`),
          title: shared.title || '舞伴分享歌單',
          sourceMode: shared.youtubeId ? 'youtube' : shared.sourceMode,
          youtubeUrl: shared.youtubeUrl || '',
          youtubeId: shared.youtubeId || '',
          mvStartSec: shared.mvStartSec,
          mvEndSec: shared.mvEndSec,
          practiceStartSec: shared.practiceStartSec,
          practiceEndSec: shared.practiceEndSec,
          offsetSec: shared.offsetSec || 0,
          speed: shared.speed || 1,
          mvSpeed: shared.mvSpeed,
          practiceSpeed: shared.practiceSpeed,
          practiceRecordedSpeed: shared.practiceRecordedSpeed,
          syncSpeeds: shared.syncSpeeds,
          topCrop: shared.topCrop,
          bottomCrop: shared.bottomCrop,
          loopA: shared.loopA,
          loopB: shared.loopB,
          loopEnabled: shared.loopEnabled,
          mirrorTop: shared.mirrorTop,
          mirrorBottom: shared.mirrorBottom,
          notes: shared.notes || [],
          updatedAt: now,
        });
        commitWorkspace((prev) => {
          const filtered = prev.songs.filter((s) => s.id !== importedSong.id);
          return {
            ...prev,
            songs: [importedSong, ...filtered],
            activeSongId: importedSong.id,
            updatedAt: now,
            isUneditedDefault: false,
          };
        });
        showToast(`🧸 已載入舞伴分享的《${importedSong.title}》！選好妳的練舞影片就能開始比對`);
        const cleanUrl = `${window.location.origin}${window.location.pathname}`;
        window.history.replaceState({}, '', cleanUrl);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-sync when switching between iPhone Safari <-> Home Screen PWA or reconnecting online
  useEffect(() => {
    if (!vaultKey) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void syncWithCloudNow(vaultKey);
      }
    };
    const onFocus = () => void syncWithCloudNow(vaultKey);
    const onOnline = () => void syncWithCloudNow(vaultKey);

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  }, [vaultKey, syncWithCloudNow]);

  // Auto-restore cached on-device videos on page reload & whenever switching songs!
  useEffect(() => {
    let alive = true;
    setRestoringCache(true);

    void Promise.all([
      loadCachedVideo(activeSong.id, 'mv'),
      loadCachedVideo(activeSong.id, 'practice'),
    ])
      .then(([mvRec, prRec]) => {
        if (!alive) return;
        replaceLocalMvUrl(mvRec ? URL.createObjectURL(mvRec.blob) : null);
        replacePracticeUrl(prRec ? URL.createObjectURL(prRec.blob) : null);
      })
      .finally(() => {
        if (alive) setRestoringCache(false);
      });

    return () => {
      alive = false;
    };
  }, [activeSong.id, replaceLocalMvUrl, replacePracticeUrl]);

  // Revoke any active object URLs cleanly on unmount
  useEffect(() => {
    return () => {
      if (localMvUrlRef.current) URL.revokeObjectURL(localMvUrlRef.current);
      if (practiceUrlRef.current) URL.revokeObjectURL(practiceUrlRef.current);
    };
  }, []);

  // ---------- Helper: Read & Apply Audio Modes ----------
  const applyAudioSettings = useCallback(
    (mode: AudioMode) => {
      const mvMuted = mode === 'practice' || mode === 'mute';
      const prMuted = mode === 'mv' || mode === 'mute';

      if (localMvRef.current) {
        localMvRef.current.muted = mvMuted;
      }
      if (ytPlayerRef.current && ytReady) {
        try {
          if (mvMuted) ytPlayerRef.current.mute();
          else ytPlayerRef.current.unMute();
        } catch {
          // ignore
        }
      }
      if (practiceRef.current) {
        practiceRef.current.muted = prMuted;
        // On iPhone Safari, disabling pitch-shift DSP when muted significantly reduces speed-change stutter!
        const pEl = practiceRef.current as HTMLVideoElement & {
          preservesPitch?: boolean;
          webkitPreservesPitch?: boolean;
        };
        if ('preservesPitch' in pEl) pEl.preservesPitch = !prMuted;
        if ('webkitPreservesPitch' in pEl) pEl.webkitPreservesPitch = !prMuted;
      }
    },
    [ytReady]
  );

  useEffect(() => {
    applyAudioSettings(activeSong.audioMode);
  }, [activeSong.audioMode, applyAudioSettings]);

  // Apply independent playbackRates immediately whenever speeds change!
  useEffect(() => {
    if (localMvRef.current) {
      localMvRef.current.playbackRate = effectiveMvSpeed;
    }
    if (activeSong.sourceMode === 'youtube' && ytPlayerRef.current && ytReady) {
      try {
        ytPlayerRef.current.setPlaybackRate(effectiveMvSpeed);
      } catch {
        // ignore
      }
    }
  }, [effectiveMvSpeed, activeSong.sourceMode, ytReady]);

  useEffect(() => {
    if (practiceRef.current) {
      practiceRef.current.playbackRate = effectivePracticeSpeed;
    }
  }, [effectivePracticeSpeed]);

  // ---------- Helper: Master Time Access & Sync Practice Video ----------
  const getMasterTime = useCallback((): number => {
    if (activeSong.sourceMode === 'youtube' && ytPlayerRef.current && ytReady) {
      try {
        const t = ytPlayerRef.current.getCurrentTime();
        return Number.isFinite(t) ? t : mvTime;
      } catch {
        return mvTime;
      }
    }
    if (localMvRef.current) {
      return localMvRef.current.currentTime || 0;
    }
    return mvTime;
  }, [activeSong.sourceMode, ytReady, mvTime]);

  const syncPracticeToMvTime = useCallback(
    (targetMvSec: number, shouldPlay: boolean) => {
      const pr = practiceRef.current;
      if (!pr || !practiceUrl) return;
      const synced = computeSyncedPracticeTime(
        targetMvSec,
        activeSong.mvStartSec,
        activeSong.practiceStartSec,
        effectiveMvSpeed,
        effectivePracticeSpeed,
        pr.duration
      );
      pr.playbackRate = effectivePracticeSpeed;

      if (synced.isBeforeStart) {
        setWaitingGapSec(synced.waitWallSec);
        if (!pr.paused) pr.pause();
        if (Math.abs(pr.currentTime) > 0.05) pr.currentTime = 0;
        setPracticeTime(0);
        return;
      }

      setWaitingGapSec(0);
      if (synced.isAfterEnd) {
        if (!pr.paused) pr.pause();
        setPracticeTime(pr.duration || synced.targetSec);
        return;
      }

      if (Math.abs(pr.currentTime - synced.targetSec) > 0.08) {
        try {
          pr.currentTime = synced.targetSec;
        } catch {
          // ignore
        }
      }
      setPracticeTime(synced.targetSec);
      if (shouldPlay) {
        pr.play().catch(() => {});
      } else if (!pr.paused) {
        pr.pause();
      }
    },
    [
      activeSong.mvStartSec,
      activeSong.practiceStartSec,
      effectiveMvSpeed,
      effectivePracticeSpeed,
      practiceUrl,
    ]
  );

  // ---------- Mount & Manage YouTube IFrame Player ----------
  const activeSongRef = useRef(activeSong);
  activeSongRef.current = activeSong;
  const effMvSpeedRef = useRef(effectiveMvSpeed);
  effMvSpeedRef.current = effectiveMvSpeed;
  const effPrSpeedRef = useRef(effectivePracticeSpeed);
  effPrSpeedRef.current = effectivePracticeSpeed;

  useEffect(() => {
    if (activeSong.sourceMode !== 'youtube' || !activeSong.youtubeId) {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
      }
      setYtReady(false);
      return;
    }

    let cancelled = false;
    setYtError('');
    setYtReady(false);

    void loadYouTubeIframeApi()
      .then(() => {
        if (cancelled || !ytHostRef.current || !window.YT) return;
        if (ytPlayerRef.current) {
          try {
            ytPlayerRef.current.destroy();
          } catch {
            // ignore
          }
          ytPlayerRef.current = null;
        }

        ytHostRef.current.innerHTML = '';
        const mountEl = document.createElement('div');
        mountEl.className = 'w-full h-full';
        ytHostRef.current.appendChild(mountEl);

        const player = new window.YT.Player(mountEl, {
          videoId: activeSong.youtubeId,
          width: '100%',
          height: '100%',
          playerVars: {
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            fs: 0,
            controls: 1,
            enablejsapi: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (evt) => {
              if (cancelled) return;
              const target = evt.target;
              setYtReady(true);
              const rates = target.getAvailablePlaybackRates?.() || YT_DEFAULT_RATES;
              setYtAvailableRates(rates.length > 0 ? rates : YT_DEFAULT_RATES);
              const dur = target.getDuration?.() || 0;
              if (dur > 0) setMvDuration(dur);
              const s = activeSongRef.current;
              const effMv = resolveEffectiveRate(s.mvSpeed, 'youtube', rates);
              target.setPlaybackRate(effMv);
              if (s.mvStartSec > 0) {
                target.seekTo(s.mvStartSec, true);
                setMvTime(s.mvStartSec);
              }
              if (s.audioMode === 'practice' || s.audioMode === 'mute') target.mute();
              else target.unMute();
            },
            onStateChange: (evt) => {
              if (cancelled) return;
              const st = evt.data;
              const pr = practiceRef.current;
              if (st === 1) {
                setIsPlaying(true);
                const dur = evt.target.getDuration?.() || 0;
                if (dur > 0) setMvDuration(dur);
                const actualYtRate = evt.target.getPlaybackRate?.() || effMvSpeedRef.current;
                const s = activeSongRef.current;
                const desiredPrRate = s.syncSpeeds
                  ? computeNormalizedPracticeRate(actualYtRate, s.practiceRecordedSpeed)
                  : effPrSpeedRef.current;
                if (pr) {
                  pr.playbackRate = desiredPrRate;
                  const nowMv = evt.target.getCurrentTime?.() || 0;
                  const synced = computeSyncedPracticeTime(
                    nowMv,
                    s.mvStartSec,
                    s.practiceStartSec,
                    actualYtRate,
                    desiredPrRate,
                    pr.duration
                  );
                  if (!synced.isBeforeStart && !synced.isAfterEnd) {
                    if (Math.abs(pr.currentTime - synced.targetSec) > 0.14) {
                      pr.currentTime = synced.targetSec;
                    }
                    pr.play().catch(() => {});
                  } else {
                    pr.pause();
                  }
                }
              } else if (st === 2 || st === 0 || st === 3) {
                if (st !== 3) setIsPlaying(false);
                if (pr && !pr.paused) pr.pause();
              }
            },
            onPlaybackRateChange: (evt) => {
              if (cancelled) return;
              // Only sync practice rate to YouTube if user kept "syncSpeeds" enabled!
              const s = activeSongRef.current;
              if (s.syncSpeeds && practiceRef.current && evt.data > 0) {
                practiceRef.current.playbackRate = computeNormalizedPracticeRate(
                  evt.data,
                  s.practiceRecordedSpeed
                );
              }
            },
            onError: (evt) => {
              if (cancelled) return;
              if (evt.data === 101 || evt.data === 150) {
                setYtError(
                  '這支官方 MV 限制無法嵌入外部網頁！建議改用「本機 MV 模式」（iPhone 螢幕錄影副歌最穩又能下載 MP4）。'
                );
              } else {
                setYtError('YouTube 影片載入失敗，請確認網址是否正確或改用本機 MV 模式。');
              }
            },
          },
        });
        ytPlayerRef.current = player;
      })
      .catch(() => {
        if (!cancelled) setYtError('無法連線 YouTube 播放器，請檢查網路或切換至本機 MV 模式。');
      });

    return () => {
      cancelled = true;
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
      }
    };
  }, [activeSong.sourceMode, activeSong.youtubeId]);

  // ---------- Unified Anti-Stutter RAF Sync & Smooth PLL Drift Guard ----------
  useEffect(() => {
    let rafId = 0;
    let lastUiUpdate = 0;
    let lastDriftCheck = performance.now();
    let lastHardSeekTs = 0;

    const tick = (now: number) => {
      const s = activeSongRef.current;
      const pr = practiceRef.current;
      let curMv = 0;

      if (s.sourceMode === 'youtube' && ytPlayerRef.current && ytReady) {
        try {
          curMv = ytPlayerRef.current.getCurrentTime?.() || 0;
        } catch {
          curMv = 0;
        }
      } else if (localMvRef.current) {
        curMv = localMvRef.current.currentTime || 0;
      }

      // Throttle React state updates to ~10Hz (110ms) instead of 60fps so iPhone video decoder stays glass-smooth!
      if (now - lastUiUpdate >= 110) {
        lastUiUpdate = now;
        setMvTime(curMv);
        if (pr && practiceUrl) {
          setPracticeTime(pr.currentTime || 0);
        }
      }

      // Enforce Clip End Time (MV end OR Practice end -> Loop or Stop cleanly!)
      const actualMvRateForEnd =
        s.sourceMode === 'youtube' && ytPlayerRef.current
          ? ytPlayerRef.current.getPlaybackRate?.() || effMvSpeedRef.current
          : effMvSpeedRef.current;
      const targetPrRateForEnd = effPrSpeedRef.current;
      const clipEndMv = computeEffectiveEndMvSec(
        s.mvStartSec,
        s.mvEndSec ?? s.loopB,
        s.practiceStartSec,
        s.practiceEndSec,
        actualMvRateForEnd,
        targetPrRateForEnd
      );
      const hitPrEnd =
        Boolean(pr && practiceUrl && s.practiceEndSec !== null && pr.currentTime >= s.practiceEndSec - 0.04);
      const hitMvEnd = clipEndMv !== null && curMv >= clipEndMv - 0.04;

      if (isPlaying && (hitMvEnd || hitPrEnd)) {
        if (s.loopEnabled) {
          const loopStartMv = s.mvStartSec > 0 ? s.mvStartSec : s.loopA ?? 0;
          if (s.sourceMode === 'youtube' && ytPlayerRef.current) {
            ytPlayerRef.current.seekTo(loopStartMv, true);
          } else if (localMvRef.current) {
            localMvRef.current.currentTime = loopStartMv;
          }
          syncPracticeToMvTime(loopStartMv, true);
          lastHardSeekTs = now;
        } else {
          // Stop both cleanly right at the user-defined clip end!
          setIsPlaying(false);
          if (s.sourceMode === 'youtube' && ytPlayerRef.current) {
            try {
              ytPlayerRef.current.pauseVideo();
            } catch {
              // ignore
            }
          }
          localMvRef.current?.pause();
          pr?.pause();
          setMvTime(curMv);
          if (pr) setPracticeTime(pr.currentTime || 0);
          // If desktop Region Capture is active, automatically finish & download right at clip end!
          if (tabCaptureRef.current) {
            tabCaptureRef.current.stop();
          }
          return;
        }
      }

      // Smooth PLL drift guard every 360ms (micro-rate nudge instead of hard-seeking -> ZERO stutter on iPhone!)
      if (isPlaying && pr && practiceUrl && now - lastDriftCheck > 360) {
        lastDriftCheck = now;
        const isYt = s.sourceMode === 'youtube';
        const actualMvRate =
          isYt && ytPlayerRef.current
            ? ytPlayerRef.current.getPlaybackRate?.() || effMvSpeedRef.current
            : effMvSpeedRef.current;
        const targetPrRate = effPrSpeedRef.current;

        const synced = computeSyncedPracticeTime(
          curMv,
          s.mvStartSec,
          s.practiceStartSec,
          actualMvRate,
          targetPrRate,
          pr.duration
        );

        if (synced.isBeforeStart) {
          setWaitingGapSec(synced.waitWallSec);
          if (!pr.paused) pr.pause();
          if (pr.currentTime > 0.05) pr.currentTime = 0;
        } else if (synced.isAfterEnd) {
          setWaitingGapSec(0);
          if (!pr.paused) pr.pause();
        } else {
          setWaitingGapSec(0);
          if (pr.paused) {
            pr.playbackRate = targetPrRate;
            pr.play().catch(() => {});
          } else {
            const decision = computeSmoothSyncAction(
              pr.currentTime,
              synced.targetSec,
              targetPrRate,
              isYt
            );
            if (decision.action === 'seek' && now - lastHardSeekTs > 1500) {
              lastHardSeekTs = now;
              pr.currentTime = synced.targetSec;
              pr.playbackRate = targetPrRate;
            } else if (Math.abs(pr.playbackRate - decision.rate) > 0.005) {
              pr.playbackRate = decision.rate;
            }
          }
        }
      }

      if (isPlaying) {
        rafId = requestAnimationFrame(tick);
      }
    };

    if (isPlaying) {
      rafId = requestAnimationFrame(tick);
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
      };
    }

    // While paused in YouTube mode, lightly poll YouTube time so dragging YouTube's native bar updates our timecode live
    if (activeSong.sourceMode === 'youtube' && ytReady) {
      const id = window.setInterval(() => {
        if (!ytPlayerRef.current) return;
        try {
          const t = ytPlayerRef.current.getCurrentTime?.();
          if (typeof t === 'number' && Number.isFinite(t)) {
            setMvTime((prev) => (Math.abs(prev - t) > 0.05 ? t : prev));
          }
          const d = ytPlayerRef.current.getDuration?.();
          if (typeof d === 'number' && d > 0) {
            setMvDuration((prev) => (Math.abs(prev - d) > 0.5 ? d : prev));
          }
        } catch {
          // ignore
        }
      }, 400);
      return () => window.clearInterval(id);
    }

    return undefined;
  }, [isPlaying, activeSong.sourceMode, ytReady, practiceUrl, syncPracticeToMvTime]);

  // ---------- Pause Helper ----------
  const pauseAll = useCallback(() => {
    setIsPlaying(false);
    if (activeSong.sourceMode === 'youtube' && ytPlayerRef.current) {
      try {
        ytPlayerRef.current.pauseVideo();
      } catch {
        // ignore
      }
    }
    localMvRef.current?.pause();
    practiceRef.current?.pause();
  }, [activeSong.sourceMode]);

  // ---------- Unified Transport Actions ----------
  const handleSeekBoth = useCallback(
    (targetMvSec: number) => {
      const clamped = Math.max(0, mvDuration > 0 ? Math.min(mvDuration, targetMvSec) : targetMvSec);
      setMvTime(clamped);
      if (activeSong.sourceMode === 'youtube' && ytPlayerRef.current && ytReady) {
        ytPlayerRef.current.seekTo(clamped, true);
      } else if (localMvRef.current) {
        localMvRef.current.currentTime = clamped;
      }
      syncPracticeToMvTime(clamped, isPlaying);
    },
    [activeSong.sourceMode, ytReady, mvDuration, isPlaying, syncPracticeToMvTime]
  );

  const playFromCurrentPosition = useCallback(() => {
    const hasTop =
      activeSong.sourceMode === 'youtube'
        ? Boolean(activeSong.youtubeId && ytReady)
        : Boolean(localMvUrl && localMvRef.current);
    const hasBottom = Boolean(practiceUrl && practiceRef.current);

    if (!hasTop && !hasBottom) {
      showToast('請先載入 MV 影片（或貼 YouTube 連結）與妳的練舞影片喔！');
      return;
    }

    applyAudioSettings(activeSong.audioMode);
    const curMv = getMasterTime();

    if (hasTop) {
      if (activeSong.sourceMode === 'youtube' && ytPlayerRef.current) {
        ytPlayerRef.current.setPlaybackRate(effectiveMvSpeed);
        ytPlayerRef.current.playVideo();
      } else if (localMvRef.current) {
        localMvRef.current.playbackRate = effectiveMvSpeed;
        localMvRef.current.play().catch(() => {});
      }
      syncPracticeToMvTime(curMv, true);
    } else if (practiceRef.current) {
      practiceRef.current.playbackRate = effectivePracticeSpeed;
      practiceRef.current.play().catch(() => {});
    }
    setIsPlaying(true);
  }, [
    activeSong.sourceMode,
    activeSong.youtubeId,
    activeSong.audioMode,
    ytReady,
    localMvUrl,
    practiceUrl,
    applyAudioSettings,
    getMasterTime,
    effectiveMvSpeed,
    effectivePracticeSpeed,
    syncPracticeToMvTime,
    showToast,
  ]);

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      pauseAll();
      return;
    }
    playFromCurrentPosition();
  }, [isPlaying, pauseAll, playFromCurrentPosition]);

  // Jump BOTH directly to their own independent start points and start playing immediately!
  const handlePlayFromStartPoints = useCallback(() => {
    const hasTop =
      activeSong.sourceMode === 'youtube'
        ? Boolean(activeSong.youtubeId && ytReady)
        : Boolean(localMvUrl && localMvRef.current);
    const hasBottom = Boolean(practiceUrl && practiceRef.current);

    if (!hasTop && !hasBottom) {
      showToast('請先載入 MV 影片（或貼 YouTube 連結）與妳的練舞影片喔！');
      return;
    }

    applyAudioSettings(activeSong.audioMode);
    const startMv = activeSong.mvStartSec;
    const startPr = activeSong.practiceStartSec;
    setMvTime(startMv);
    setPracticeTime(startPr);
    setWaitingGapSec(0);

    if (hasTop) {
      if (activeSong.sourceMode === 'youtube' && ytPlayerRef.current) {
        ytPlayerRef.current.setPlaybackRate(effectiveMvSpeed);
        ytPlayerRef.current.seekTo(startMv, true);
        ytPlayerRef.current.playVideo();
      } else if (localMvRef.current) {
        localMvRef.current.playbackRate = effectiveMvSpeed;
        localMvRef.current.currentTime = startMv;
        localMvRef.current.play().catch(() => {});
      }
    }

    if (hasBottom && practiceRef.current) {
      practiceRef.current.playbackRate = effectivePracticeSpeed;
      practiceRef.current.currentTime = startPr;
      practiceRef.current.play().catch(() => {});
    }

    setIsPlaying(true);
  }, [
    activeSong.sourceMode,
    activeSong.youtubeId,
    activeSong.audioMode,
    activeSong.mvStartSec,
    activeSong.practiceStartSec,
    ytReady,
    localMvUrl,
    practiceUrl,
    applyAudioSettings,
    effectiveMvSpeed,
    effectivePracticeSpeed,
    showToast,
  ]);

  const handleJumpToStartPoints = useCallback(() => {
    const targetMv =
      activeSong.loopEnabled && activeSong.loopA !== null
        ? activeSong.loopA
        : activeSong.mvStartSec;
    handleSeekBoth(targetMv);
  }, [activeSong.loopEnabled, activeSong.loopA, activeSong.mvStartSec, handleSeekBoth]);

  const handleStepFrame = useCallback(
    (dir: -1 | 1) => {
      if (isPlaying) pauseAll();
      const step = activeSong.sourceMode === 'youtube' ? 0.05 : FRAME_STEP_SEC;
      handleSeekBoth(Math.max(0, getMasterTime() + dir * step));
    },
    [isPlaying, pauseAll, activeSong.sourceMode, getMasterTime, handleSeekBoth]
  );

  // ---------- Independent Start-Point Controls (MV & Practice completely separate!) ----------
  const handleAdjustMvStart = useCallback(
    (newMvSec: number) => {
      if (isPlaying) pauseAll();
      const maxMv = mvDuration > 0 ? mvDuration : 600;
      const clamped = Math.max(0, Math.min(maxMv, Math.round(newMvSec * 100) / 100));
      setMvTime(clamped);
      if (activeSong.sourceMode === 'youtube' && ytPlayerRef.current && ytReady) {
        ytPlayerRef.current.seekTo(clamped, true);
      } else if (localMvRef.current) {
        localMvRef.current.currentTime = clamped;
      }
      updateActiveSong({ mvStartSec: clamped });
      setWaitingGapSec(0);
    },
    [isPlaying, pauseAll, mvDuration, activeSong.sourceMode, ytReady, updateActiveSong]
  );

  const handleAdjustPracticeStart = useCallback(
    (newPrSec: number) => {
      if (isPlaying) pauseAll();
      const maxPr = practiceDuration > 0 ? practiceDuration : 600;
      const clamped = Math.max(0, Math.min(maxPr, Math.round(newPrSec * 100) / 100));
      setPracticeTime(clamped);
      if (practiceRef.current) {
        try {
          practiceRef.current.currentTime = clamped;
        } catch {
          // ignore
        }
      }
      updateActiveSong({ practiceStartSec: clamped });
      setWaitingGapSec(0);
    },
    [isPlaying, pauseAll, practiceDuration, updateActiveSong]
  );

  const handleUseCurrentMvAsStart = useCallback(() => {
    const cur = Math.round(getMasterTime() * 100) / 100;
    updateActiveSong({ mvStartSec: cur });
    setMvTime(cur);
    showToast(`📍 已設上方 MV 起點為 ${formatTimecode(cur)}`);
  }, [getMasterTime, updateActiveSong, showToast]);

  const handleUseCurrentPracticeAsStart = useCallback(() => {
    const cur = Math.round((practiceRef.current?.currentTime ?? practiceTime) * 100) / 100;
    updateActiveSong({ practiceStartSec: cur });
    setPracticeTime(cur);
    showToast(`📍 已設下方我的開始時間為 ${formatTimecode(cur)}`);
  }, [practiceTime, updateActiveSong, showToast]);

  const handleAdjustMvEnd = useCallback(
    (newMvEnd: number | null) => {
      if (isPlaying) pauseAll();
      if (newMvEnd === null) {
        updateActiveSong({ mvEndSec: null, loopB: null });
        showToast('已清除 MV 結束時間（將播到結尾）');
        return;
      }
      const maxMv = mvDuration > 0 ? mvDuration : 600;
      const minEnd = activeSong.mvStartSec + 0.5;
      const clamped = Math.max(minEnd, Math.min(maxMv, Math.round(newMvEnd * 100) / 100));
      setMvTime(clamped);
      if (activeSong.sourceMode === 'youtube' && ytPlayerRef.current && ytReady) {
        ytPlayerRef.current.seekTo(clamped, true);
      } else if (localMvRef.current) {
        localMvRef.current.currentTime = clamped;
      }
      updateActiveSong({ mvEndSec: clamped, loopB: clamped });
    },
    [
      isPlaying,
      pauseAll,
      mvDuration,
      activeSong.mvStartSec,
      activeSong.sourceMode,
      ytReady,
      updateActiveSong,
      showToast,
    ]
  );

  const handleAdjustPracticeEnd = useCallback(
    (newPrEnd: number | null) => {
      if (isPlaying) pauseAll();
      if (newPrEnd === null) {
        updateActiveSong({ practiceEndSec: null });
        showToast('已清除我的影片結束時間（將播到結尾）');
        return;
      }
      const maxPr = practiceDuration > 0 ? practiceDuration : 600;
      const minEnd = activeSong.practiceStartSec + 0.5;
      const clamped = Math.max(minEnd, Math.min(maxPr, Math.round(newPrEnd * 100) / 100));
      setPracticeTime(clamped);
      if (practiceRef.current) {
        try {
          practiceRef.current.currentTime = clamped;
        } catch {
          // ignore
        }
      }
      updateActiveSong({ practiceEndSec: clamped });
    },
    [isPlaying, pauseAll, practiceDuration, activeSong.practiceStartSec, updateActiveSong, showToast]
  );

  const handleUseCurrentMvAsEnd = useCallback(() => {
    const cur = Math.round(getMasterTime() * 100) / 100;
    if (cur <= activeSong.mvStartSec + 0.3) {
      showToast('結束時間必須晚於開始時間喔！');
      return;
    }
    updateActiveSong({ mvEndSec: cur, loopB: cur });
    setMvTime(cur);
    showToast(`🏁 已設上方 MV 結束時間為 ${formatTimecode(cur)}`);
  }, [getMasterTime, activeSong.mvStartSec, updateActiveSong, showToast]);

  const handleUseCurrentPracticeAsEnd = useCallback(() => {
    const cur = Math.round((practiceRef.current?.currentTime ?? practiceTime) * 100) / 100;
    if (cur <= activeSong.practiceStartSec + 0.3) {
      showToast('結束時間必須晚於開始時間喔！');
      return;
    }
    updateActiveSong({ practiceEndSec: cur });
    setPracticeTime(cur);
    showToast(`🏁 已設下方我的結束時間為 ${formatTimecode(cur)}`);
  }, [practiceTime, activeSong.practiceStartSec, updateActiveSong, showToast]);

  // ---------- Speed Controls (Recorded-Speed Auto-Normalizer + Always-Unlocked Manual Control!) ----------
  const handleSelectRecordedSpeed = useCallback(
    (recordedRate: number) => {
      const normalizedPrSpeed = computeNormalizedPracticeRate(effectiveMvSpeed, recordedRate);
      updateActiveSong({
        practiceRecordedSpeed: recordedRate,
        practiceSpeed: normalizedPrSpeed,
        syncSpeeds: true,
      });
      if (recordedRate < 1) {
        showToast(
          `✨ 原本 ${recordedRate}x 拍的影片 ➜ 已自動調為 ${formatSpeedLabel(normalizedPrSpeed)}，直接跟 MV (${formatSpeedLabel(effectiveMvSpeed)}) 完美合拍！`
        );
      } else {
        showToast(`✓ 已設回原速拍攝（1x），我的影片速度同步為 ${formatSpeedLabel(normalizedPrSpeed)}`);
      }
    },
    [effectiveMvSpeed, updateActiveSong, showToast]
  );

  const handleSelectPracticeSpeed = useCallback(
    (rawRate: number) => {
      const rate = clampSpeed(rawRate);
      if (activeSong.syncSpeeds && activeSong.practiceRecordedSpeed === 1) {
        if (activeSong.sourceMode === 'local') {
          updateActiveSong({ practiceSpeed: rate, mvSpeed: rate });
        } else {
          const ytSupports = ytAvailableRates.some((r) => Math.abs(r - rate) < 0.001);
          if (ytSupports) {
            updateActiveSong({ practiceSpeed: rate, mvSpeed: rate });
          } else {
            updateActiveSong({ practiceSpeed: rate, syncSpeeds: false });
            showToast(
              `⚡ 已將「我的影片」調為 ${rate}x（YouTube 維持 ${effectiveMvSpeed}x，已切為分開調速）`
            );
          }
        }
      } else {
        updateActiveSong({ practiceSpeed: rate, syncSpeeds: false });
      }
    },
    [
      activeSong.syncSpeeds,
      activeSong.practiceRecordedSpeed,
      activeSong.sourceMode,
      ytAvailableRates,
      effectiveMvSpeed,
      updateActiveSong,
      showToast,
    ]
  );

  const handleSelectMvSpeed = useCallback(
    (rawRate: number) => {
      const rate = resolveEffectiveRate(rawRate, activeSong.sourceMode, ytAvailableRates);
      if (activeSong.syncSpeeds) {
        const autoPr = computeNormalizedPracticeRate(rate, activeSong.practiceRecordedSpeed);
        updateActiveSong({ mvSpeed: rate, practiceSpeed: autoPr });
      } else {
        updateActiveSong({ mvSpeed: rate });
      }
    },
    [
      activeSong.sourceMode,
      activeSong.syncSpeeds,
      activeSong.practiceRecordedSpeed,
      ytAvailableRates,
      updateActiveSong,
    ]
  );

  const handleUpdateCrop = useCallback(
    (side: 'top' | 'bottom', nextCrop: VideoCrop) => {
      const clamped = clampCrop(nextCrop);
      updateActiveSong(side === 'top' ? { topCrop: clamped } : { bottomCrop: clamped });
    },
    [updateActiveSong]
  );

  // ---------- File Pickers & YouTube Loader ----------
  const loadLocalMvFile = useCallback(
    (file: File, keepCurrentMode = false) => {
      const url = URL.createObjectURL(file);
      replaceLocalMvUrl(url);
      setIsPlaying(false);
      const targetSongId = activeSong.id;
      updateActiveSong({
        ...(keepCurrentMode ? {} : { sourceMode: 'local' }),
        localMvFileName: file.name,
        title:
          activeSong.title === '我的練舞曲目'
            ? file.name.replace(/\.[^.]+$/, '').slice(0, 28)
            : activeSong.title,
      });
      void saveCachedVideo(targetSongId, 'mv', file).then((res) => {
        if (res.saved) {
          showToast(`🧸 已記住這支 MV（${formatBytes(res.sizeBytes)}），重整也會自動保留！`);
        } else if (res.reason === 'low_storage_mode') {
          showToast('🪶 省空間模式已啟用：本次直接播放，不佔用手機瀏覽器快取');
        } else if (res.reason === 'too_large') {
          showToast(
            `⚠️ MV 檔案 ${formatBytes(res.sizeBytes)} 超過 160MB 暫存上限，本次可正常播放，但重整需重選`
          );
        } else if (res.reason === 'quota_exceeded') {
          showToast('⚠️ 手機瀏覽器暫存空間不足，本次可正常播放；可至右上角 ☁️ 清除舊暫存影片');
        }
      });
    },
    [activeSong.id, activeSong.title, replaceLocalMvUrl, updateActiveSong, showToast]
  );

  const loadPracticeFile = useCallback(
    (file: File) => {
      const url = URL.createObjectURL(file);
      replacePracticeUrl(url);
      setIsPlaying(false);
      const targetSongId = activeSong.id;

      const matchedPrev =
        activeSong.practiceFileName &&
        activeSong.practiceFileName === file.name &&
        (activeSong.mvStartSec > 0 || activeSong.practiceStartSec > 0);
      if (!matchedPrev) {
        updateActiveSong({ practiceFileName: file.name });
      }

      void saveCachedVideo(targetSongId, 'practice', file).then((res) => {
        if (res.saved) {
          showToast(
            matchedPrev
              ? `🧸 已記住練舞片（${formatBytes(res.sizeBytes)}）並套用上次起點，重整不會消失！`
              : `🧸 已記住妳的練舞片（${formatBytes(res.sizeBytes)}），重整也會自動保留！`
          );
        } else if (res.reason === 'low_storage_mode') {
          showToast('🪶 省空間模式：本次直接播放，不額外複製影片佔手機空間');
        } else if (res.reason === 'too_large') {
          showToast(
            `⚠️ 影片 ${formatBytes(res.sizeBytes)} 超過 160MB 保護上限，本次可正常播放，但重整需重選`
          );
        } else if (res.reason === 'quota_exceeded') {
          showToast('⚠️ 手機瀏覽器暫存空間不足，本次可正常播放；可至右上角 ☁️ 清除舊暫存影片');
        }
      });
    },
    [
      activeSong.id,
      activeSong.practiceFileName,
      activeSong.mvStartSec,
      activeSong.practiceStartSec,
      replacePracticeUrl,
      updateActiveSong,
      showToast,
    ]
  );

  const handlePickLocalMv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) loadLocalMvFile(file, false);
    e.target.value = '';
  };

  const handlePickPractice = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) loadPracticeFile(file);
    e.target.value = '';
  };

  const handleApplyYouTubeUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const id = extractYouTubeId(ytInput);
    if (!id) {
      setYtError('請貼上有效的 YouTube 網址（支援一般 MV、Shorts 或 youtu.be 短連結）');
      return;
    }
    setYtError('');
    setIsPlaying(false);
    updateActiveSong({
      sourceMode: 'youtube',
      youtubeUrl: ytInput.trim(),
      youtubeId: id,
    });
  };

  // Desktop Chrome/Edge zero-download YouTube + Practice dual-stage Region Capture
  const handleStartTabRegionCapture = useCallback(async () => {
    const el = stageCaptureBoxRef.current;
    if (!el) return;
    setShowExportModal(false);
    setCropEditMode(false);
    // Ensure loop is off during auto-stop recording if end time is set, or user can press stop anytime
    try {
      setIsTabCapturing(true);
      const handle = await startStageRegionCapture(el, activeSong.title, () => {
        // Start playing from exact configured start points right after capture locks on!
        window.setTimeout(() => {
          handlePlayFromStartPoints();
        }, 200);
      });
      tabCaptureRef.current = handle;

      const res = await handle.promise;
      tabCaptureRef.current = null;
      setIsTabCapturing(false);
      pauseAll();
      await shareOrDownloadVideo(res.blob, res.fileName, res.mimeType);
      showToast(`🎉 免載 MV 並排對比影片已下載！（${res.fileName}）`);
    } catch (err) {
      tabCaptureRef.current = null;
      setIsTabCapturing(false);
      if (err instanceof Error && err.name !== 'NotAllowedError') {
        showToast(`⚠️ ${err.message}`);
      }
    }
  }, [activeSong.title, handlePlayFromStartPoints, pauseAll, showToast]);

  const handleStopTabRegionCapture = useCallback(() => {
    pauseAll();
    tabCaptureRef.current?.stop();
  }, [pauseAll]);

  // ---------- Dance Notes ----------
  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    const txt = noteInput.trim();
    if (!txt) return;
    const curMv = getMasterTime();
    const newNote: DanceNote = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      mvTimeSec: Math.round(curMv * 100) / 100,
      text: txt,
      createdAt: Date.now(),
    };
    const nextNotes = [...activeSong.notes, newNote].sort((a, b) => a.mvTimeSec - b.mvTimeSec);
    updateActiveSong({ notes: nextNotes });
    setNoteInput('');
  };

  const handleDeleteNote = (noteId: string) => {
    updateActiveSong({ notes: activeSong.notes.filter((n) => n.id !== noteId) });
  };

  // ---------- Song Library Actions ----------
  const handleCreateSong = (title: string) => {
    const now = Date.now();
    const nextSong: SongPreset = {
      ...createDefaultSong(`song-${now}`),
      title,
      updatedAt: now,
    };
    commitWorkspace((prev) => ({
      ...prev,
      songs: [nextSong, ...prev.songs],
      activeSongId: nextSong.id,
      updatedAt: now,
      isUneditedDefault: false,
    }));
    setIsPlaying(false);
  };

  const handleDeleteSong = (songId: string) => {
    const now = Date.now();
    void deleteCachedVideosForSong(songId);
    commitWorkspace((prev) => {
      const remaining = prev.songs.filter((s) => s.id !== songId);
      const safeSongs = remaining.length > 0 ? remaining : [createDefaultSong()];
      return {
        ...prev,
        songs: safeSongs,
        activeSongId: prev.activeSongId === songId ? safeSongs[0].id : prev.activeSongId,
        deletedSongIds: { ...prev.deletedSongIds, [songId]: now },
        updatedAt: now,
        isUneditedDefault: false,
      };
    });
  };

  // ---------- Stage Height Calculation ----------
  const topFlexPercent = Math.round(activeSong.splitRatio * 100);
  const bottomFlexPercent = 100 - topFlexPercent;
  const mvSliderMax = Math.max(10, mvDuration || 240);
  const practiceSliderMax = Math.max(10, practiceDuration || 120);

  return (
    <div className="min-h-screen bg-canvas text-ink pb-8">
      {/* Hidden File Inputs */}
      <input
        ref={mvInputRef}
        type="file"
        accept="video/*"
        onChange={handlePickLocalMv}
        className="hidden"
      />
      <input
        ref={practiceInputRef}
        type="file"
        accept="video/*"
        onChange={handlePickPractice}
        className="hidden"
      />

      {/* Main Centered Mobile-First Shell */}
      <div className="max-w-lg mx-auto px-3 pt-2.5 space-y-2.5">
        {/* Top App Bar */}
        {!cleanMode && (
          <header className="flex items-center justify-between gap-2">
            <button
              onClick={() => setShowLibraryModal(true)}
              className="flex items-center gap-2.5 min-w-0 text-left group"
              title="切換或新增練舞歌單"
            >
              <img
                src="./assets/bobo-dance-icon.webp"
                alt="bobo-dance"
                className="w-10 h-10 rounded-2xl object-cover border border-line shadow-sm shrink-0"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-base font-extrabold leading-tight truncate text-ink">
                    {activeSong.title}
                  </span>
                  <ChevronDown className="w-4 h-4 text-oatgray shrink-0 group-hover:text-ink" />
                </div>
                <div className="text-[11px] font-bold text-oatgray flex items-center gap-1.5">
                  <span>bobo-dance</span>
                  {vaultSeal && (
                    <span className="px-1.5 py-0.2 rounded-full bg-card2 text-cocoa font-mono">
                      {vaultSeal}
                    </span>
                  )}
                </div>
              </div>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => setShowSyncModal(true)}
                className="btn-bobo w-9 h-9 flex items-center justify-center relative"
                title="跨瀏覽器雲端同步＆備份"
              >
                {syncStatus === 'syncing' ? (
                  <RefreshCw className="w-4 h-4 animate-spin text-caramel" />
                ) : (
                  <Cloud className="w-4 h-4 text-cocoa" />
                )}
                {syncStatus === 'pending' && (
                  <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-cupred border border-card" />
                )}
              </button>

              <button
                onClick={() => setLayout((l) => (l === 'vertical' ? 'horizontal' : 'vertical'))}
                className="btn-bobo px-2.5 h-9 text-xs font-extrabold flex items-center gap-1"
                title="切換上下／左右並排"
              >
                {layout === 'vertical' ? (
                  <>
                    <Rows2 className="w-3.5 h-3.5" />
                    <span>上下</span>
                  </>
                ) : (
                  <>
                    <Columns2 className="w-3.5 h-3.5" />
                    <span>左右</span>
                  </>
                )}
              </button>

              <button
                onClick={() => setShowExportModal(true)}
                className="btn-butter px-3 h-9 text-xs font-extrabold flex items-center gap-1"
                title="下載上下對比影片"
              >
                <Download className="w-3.5 h-3.5" />
                <span>匯出</span>
              </button>
            </div>
          </header>
        )}

        {/* Toast Notification */}
        {bannerToast && !cleanMode && (
          <div className="px-3.5 py-2 rounded-2xl bg-[#FDF6E3] border border-butter text-xs font-bold text-ink shadow-sm flex items-center justify-between gap-2">
            <span>{bannerToast}</span>
            <button onClick={() => setBannerToast('')} className="text-oatgray shrink-0">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Source Mode Switcher Pill */}
        {!cleanMode && (
          <div className="p-1 rounded-2xl bg-stage grid grid-cols-2 gap-1 text-xs font-extrabold">
            <button
              onClick={() => {
                pauseAll();
                updateActiveSong({ sourceMode: 'local' });
              }}
              className={`py-2 rounded-xl flex items-center justify-center gap-1.5 transition ${
                activeSong.sourceMode === 'local'
                  ? 'bg-card text-ink shadow-sm'
                  : 'text-cocoa hover:text-ink'
              }`}
            >
              <Video className="w-3.5 h-3.5 text-caramel" />
              <span>本機 MV（可下載 MP4）</span>
            </button>
            <button
              onClick={() => {
                pauseAll();
                updateActiveSong({ sourceMode: 'youtube' });
              }}
              className={`py-2 rounded-xl flex items-center justify-center gap-1.5 transition ${
                activeSong.sourceMode === 'youtube'
                  ? 'bg-card text-ink shadow-sm'
                  : 'text-cocoa hover:text-ink'
              }`}
            >
              <Youtube className="w-3.5 h-3.5 text-cupred" />
              <span>YouTube 網址</span>
            </button>
          </div>
        )}

        {/* YouTube URL Input Strip */}
        {!cleanMode && activeSong.sourceMode === 'youtube' && (
          <form onSubmit={handleApplyYouTubeUrl} className="flex items-center gap-1.5">
            <input
              type="url"
              value={ytInput}
              onChange={(e) => setYtInput(e.target.value)}
              placeholder="貼上 YouTube MV / Shorts / 鏡像版網址..."
              className="cream-input flex-1 px-3.5 py-2 text-xs font-bold min-w-0"
            />
            <button
              type="submit"
              className="btn-butter px-3.5 py-2 text-xs font-extrabold shrink-0"
            >
              載入 MV
            </button>
          </form>
        )}

        {/* Live Desktop Tab Region Capture Banner (placed OUTSIDE stageCaptureBoxRef so it never appears in the recording!) */}
        {isTabCapturing && (
          <div className="px-3.5 py-2.5 rounded-2xl bg-[#FCECEB] border-[1.5px] border-cupred flex items-center justify-between gap-2 shadow-md">
            <span className="text-xs font-extrabold text-cupred flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-cupred animate-pulse inline-block" />
              正在免載 MV 錄製上下並排影片（
              {effectiveEndMvSec !== null ? '播到結束時間自動下載' : '跳完按右邊停止下載'}）
            </span>
            <button
              onClick={handleStopTabRegionCapture}
              className="px-3 py-1.5 rounded-xl bg-cupred text-white text-xs font-extrabold shrink-0"
            >
              ⏹ 停止並下載
            </button>
          </div>
        )}

        {/* DUAL VIDEO STAGE */}
        <section
          className={
            cleanMode
              ? 'fixed inset-0 z-40 bg-espresso p-2 flex flex-col gap-1.5'
              : 'rounded-3xl bg-espresso p-1.5 border border-[#3B322B] shadow-lg flex flex-col gap-1.5'
          }
        >
          <div
            ref={stageCaptureBoxRef}
            className={`flex gap-1.5 bg-espresso rounded-2xl ${
              layout === 'vertical' ? 'flex-col' : 'flex-row'
            } ${
              cleanMode
                ? 'flex-1 min-h-0'
                : layout === 'vertical'
                  ? 'h-[410px] sm:h-[470px]'
                  : 'h-[260px] sm:h-[310px]'
            }`}
          >
            {/* TOP / LEFT PANE: Reference MV */}
            <div
              style={{ flexBasis: `${topFlexPercent}%` }}
              className="relative flex-1 min-h-0 min-w-0 rounded-2xl overflow-hidden bg-[#161310] flex items-center justify-center"
            >
              <div className="absolute top-2 left-2 z-20 flex items-center gap-1.5 pointer-events-none">
                <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-butter/95 text-ink shadow-sm">
                  {activeSong.sourceMode === 'youtube' ? 'YT MV' : 'MV 原版'} · {effectiveMvSpeed}x
                </span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-ink/75 text-card">
                  {formatTimecode(mvTime)}
                </span>
              </div>

              {!cleanMode && !isTabCapturing && (
                <div className="absolute top-2 right-2 z-20 flex items-center gap-1">
                  {activeSong.sourceMode === 'local' && (
                    <button
                      onClick={() => mvInputRef.current?.click()}
                      className="px-2 py-1 rounded-full text-[11px] font-bold bg-card/20 hover:bg-card/30 text-card backdrop-blur-sm flex items-center gap-1"
                    >
                      <Upload className="w-3 h-3" />
                      {localMvUrl ? '換片' : '選片'}
                    </button>
                  )}
                  <button
                    onClick={() => updateActiveSong({ mirrorTop: !activeSong.mirrorTop })}
                    className={`px-2 py-1 rounded-full text-[11px] font-bold backdrop-blur-sm flex items-center gap-1 ${
                      activeSong.mirrorTop
                        ? 'bg-butter text-ink'
                        : 'bg-card/20 text-card hover:bg-card/30'
                    }`}
                  >
                    <FlipHorizontal2 className="w-3 h-3" />
                    鏡像
                  </button>
                </div>
              )}

              {activeSong.sourceMode === 'local' ? (
                localMvUrl ? (
                  <div
                    className={`w-full h-full flex items-center justify-center ${
                      activeSong.topCrop.zoom > 1 ||
                      activeSong.topCrop.panX !== 0 ||
                      activeSong.topCrop.panY !== 0
                        ? 'will-change-transform'
                        : ''
                    }`}
                    style={
                      activeSong.topCrop.zoom > 1 ||
                      activeSong.topCrop.panX !== 0 ||
                      activeSong.topCrop.panY !== 0
                        ? {
                            transform: `translate(${activeSong.topCrop.panX}%, ${activeSong.topCrop.panY}%) scale(${activeSong.topCrop.zoom})`,
                            transformOrigin: 'center center',
                          }
                        : undefined
                    }
                  >
                    <video
                      ref={localMvRef}
                      src={localMvUrl}
                      playsInline
                      preload="auto"
                      onLoadedMetadata={(e) => {
                        const v = e.currentTarget;
                        setMvDuration(v.duration || 0);
                        v.playbackRate = effectiveMvSpeed;
                        if (activeSong.mvStartSec > 0 && activeSong.mvStartSec < (v.duration || 0)) {
                          v.currentTime = activeSong.mvStartSec;
                          setMvTime(activeSong.mvStartSec);
                        }
                        applyAudioSettings(activeSong.audioMode);
                      }}
                      onEnded={() => {
                        setIsPlaying(false);
                        practiceRef.current?.pause();
                      }}
                      className={`w-full h-full ${
                        activeSong.fitMode === 'cover' ? 'object-cover' : 'object-contain'
                      } ${activeSong.mirrorTop ? '-scale-x-100' : ''}`}
                    />
                  </div>
                ) : (
                  <button
                    onClick={() => mvInputRef.current?.click()}
                    className="w-full h-full flex flex-col items-center justify-center gap-2 p-4 text-center hover:bg-white/[0.03] transition"
                  >
                    <div className="w-11 h-11 rounded-2xl bg-butter/15 border-[1.5px] border-dashed border-butter/70 flex items-center justify-center text-butter">
                      <Video className="w-5 h-5" />
                    </div>
                    <div className="text-xs font-extrabold text-card">
                      從相簿挑選 MV（或螢幕錄影副歌 / 舞伴影片）
                    </div>
                    <div className="text-[11px] text-[#A69B8D]">
                      本機 MV 支援一鍵下載 MP4 對比影片
                    </div>
                  </button>
                )
              ) : ytError ? (
                <div className="p-4 text-center space-y-2.5 max-w-xs">
                  <p className="text-xs font-bold text-[#F5C1BD] leading-relaxed">{ytError}</p>
                  <button
                    onClick={() => {
                      setYtError('');
                      updateActiveSong({ sourceMode: 'local' });
                      mvInputRef.current?.click();
                    }}
                    className="btn-butter px-3.5 py-2 text-xs font-extrabold"
                  >
                    🔄 改選本機 MV 影片
                  </button>
                </div>
              ) : activeSong.youtubeId ? (
                <div
                  className={`w-full h-full ${
                    activeSong.topCrop.zoom > 1 ||
                    activeSong.topCrop.panX !== 0 ||
                    activeSong.topCrop.panY !== 0
                      ? 'will-change-transform'
                      : ''
                  }`}
                  style={
                    activeSong.topCrop.zoom > 1 ||
                    activeSong.topCrop.panX !== 0 ||
                    activeSong.topCrop.panY !== 0
                      ? {
                          transform: `translate(${activeSong.topCrop.panX}%, ${activeSong.topCrop.panY}%) scale(${activeSong.topCrop.zoom})`,
                          transformOrigin: 'center center',
                        }
                      : undefined
                  }
                >
                  <div
                    ref={ytHostRef}
                    className={`w-full h-full ${activeSong.mirrorTop ? '-scale-x-100' : ''}`}
                  />
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 p-4 text-center">
                  <div className="w-11 h-11 rounded-2xl bg-cupred/20 border-[1.5px] border-dashed border-cupred/70 flex items-center justify-center text-[#F5A8A2]">
                    <Youtube className="w-5 h-5" />
                  </div>
                  <div className="text-xs font-extrabold text-card">在上方貼上 YouTube MV 網址</div>
                  <div className="text-[11px] text-[#A69B8D]">
                    支援 Dance Practice、鏡像教學、Shorts
                  </div>
                </div>
              )}

              {cropEditMode && !cleanMode && (localMvUrl || activeSong.youtubeId) && (
                <CropGestureOverlay
                  crop={activeSong.topCrop}
                  selected={cropTarget === 'top'}
                  accentColor="butter"
                  label="上方 MV"
                  onSelect={() => setCropTarget('top')}
                  onChange={(next) => handleUpdateCrop('top', next)}
                />
              )}

              {activeSong.showGrid && (
                <div className="pointer-events-none absolute inset-0 z-10">
                  <div className="absolute inset-y-0 left-1/3 border-l border-card/15" />
                  <div className="absolute inset-y-0 left-2/3 border-l border-card/15" />
                  <div className="absolute inset-x-0 top-1/3 border-t border-card/15" />
                  <div className="absolute inset-x-0 top-2/3 border-t border-card/15" />
                  <div className="absolute inset-y-0 left-1/2 border-l border-dashed border-butter/55" />
                </div>
              )}
            </div>

            {/* BOTTOM / RIGHT PANE: My Practice Video */}
            <div
              style={{ flexBasis: `${bottomFlexPercent}%` }}
              className="relative flex-1 min-h-0 min-w-0 rounded-2xl overflow-hidden bg-[#14110E] flex items-center justify-center"
            >
              <div className="absolute top-2 left-2 z-20 flex items-center gap-1.5 pointer-events-none">
                <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-caramel/95 text-[#FFFDF9] shadow-sm">
                  我的練習 · {formatSpeedLabel(effectivePracticeSpeed)}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-ink/75 text-card">
                  {formatTimecode(practiceTime)}
                </span>
              </div>

              {practiceUrl && waitingGapSec > 0.05 && (
                <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-full bg-ink/85 border border-caramel/60 text-[11px] font-bold text-butter whitespace-nowrap">
                  ⏳ 等待對齊起跳拍點（還有 {waitingGapSec.toFixed(1)}s）
                </div>
              )}

              {!cleanMode && !isTabCapturing && (
                <div className="absolute top-2 right-2 z-20 flex items-center gap-1">
                  <button
                    onClick={() => practiceInputRef.current?.click()}
                    className="px-2 py-1 rounded-full text-[11px] font-bold bg-card/20 hover:bg-card/30 text-card backdrop-blur-sm flex items-center gap-1"
                  >
                    <Upload className="w-3 h-3" />
                    {practiceUrl ? '換片' : '選片'}
                  </button>
                  <button
                    onClick={() => updateActiveSong({ mirrorBottom: !activeSong.mirrorBottom })}
                    className={`px-2 py-1 rounded-full text-[11px] font-bold backdrop-blur-sm flex items-center gap-1 ${
                      activeSong.mirrorBottom
                        ? 'bg-butter text-ink'
                        : 'bg-card/20 text-card hover:bg-card/30'
                    }`}
                  >
                    <FlipHorizontal2 className="w-3 h-3" />
                    鏡像
                  </button>
                </div>
              )}

              {practiceUrl ? (
                <div
                  className={`w-full h-full flex items-center justify-center ${
                    activeSong.bottomCrop.zoom > 1 ||
                    activeSong.bottomCrop.panX !== 0 ||
                    activeSong.bottomCrop.panY !== 0
                      ? 'will-change-transform'
                      : ''
                  }`}
                  style={
                    activeSong.bottomCrop.zoom > 1 ||
                    activeSong.bottomCrop.panX !== 0 ||
                    activeSong.bottomCrop.panY !== 0
                      ? {
                          transform: `translate(${activeSong.bottomCrop.panX}%, ${activeSong.bottomCrop.panY}%) scale(${activeSong.bottomCrop.zoom})`,
                          transformOrigin: 'center center',
                        }
                      : undefined
                  }
                >
                  <video
                    ref={practiceRef}
                    src={practiceUrl}
                    playsInline
                    muted={activeSong.audioMode === 'mv' || activeSong.audioMode === 'mute'}
                    preload="auto"
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      setPracticeDuration(v.duration || 0);
                      v.playbackRate = effectivePracticeSpeed;
                      applyAudioSettings(activeSong.audioMode);
                      if (
                        activeSong.practiceStartSec > 0 &&
                        activeSong.practiceStartSec < (v.duration || 0)
                      ) {
                        v.currentTime = activeSong.practiceStartSec;
                        setPracticeTime(activeSong.practiceStartSec);
                      } else {
                        syncPracticeToMvTime(getMasterTime(), false);
                      }
                    }}
                    className={`w-full h-full ${
                      activeSong.fitMode === 'cover' ? 'object-cover' : 'object-contain'
                    } ${activeSong.mirrorBottom ? '-scale-x-100' : ''}`}
                  />
                </div>
              ) : (
                <button
                  onClick={() => practiceInputRef.current?.click()}
                  className="w-full h-full flex flex-col items-center justify-center gap-2 p-4 text-center hover:bg-white/[0.03] transition"
                >
                  <div className="w-11 h-11 rounded-2xl bg-caramel/20 border-[1.5px] border-dashed border-caramel/80 flex items-center justify-center text-[#DFB189]">
                    <Upload className="w-5 h-5" />
                  </div>
                  <div className="text-xs font-extrabold text-card">
                    {restoringCache
                      ? '正在載入上次保留的練舞影片...'
                      : '從 iPhone 相簿挑選我的練舞影片'}
                  </div>
                  <div className="text-[11px] text-[#A69B8D]">
                    自動保留在手機本機（重整不消失），絕不上傳雲端
                  </div>
                </button>
              )}

              {cropEditMode && !cleanMode && practiceUrl && (
                <CropGestureOverlay
                  crop={activeSong.bottomCrop}
                  selected={cropTarget === 'bottom'}
                  accentColor="caramel"
                  label="我的影片"
                  onSelect={() => setCropTarget('bottom')}
                  onChange={(next) => handleUpdateCrop('bottom', next)}
                />
              )}

              {activeSong.showGrid && (
                <div className="pointer-events-none absolute inset-0 z-10">
                  <div className="absolute inset-y-0 left-1/3 border-l border-card/15" />
                  <div className="absolute inset-y-0 left-2/3 border-l border-card/15" />
                  <div className="absolute inset-x-0 top-1/3 border-t border-card/15" />
                  <div className="absolute inset-x-0 top-2/3 border-t border-card/15" />
                  <div className="absolute inset-y-0 left-1/2 border-l border-dashed border-caramel/65" />
                </div>
              )}
            </div>
          </div>

          {/* Stage Footer Strip */}
          {cleanMode ? (
            <div className="flex items-center justify-between px-2.5 py-1.5 text-xs text-[#D6CEC2]">
              <div className="flex items-center gap-2 font-bold truncate">
                <span>🧸 bobo-dance · {activeSong.title}</span>
                <span className="px-2 py-0.5 rounded-full bg-[#382F27] text-butter font-mono">
                  {effectiveMvSpeed === effectivePracticeSpeed
                    ? `${effectivePracticeSpeed}x`
                    : `MV ${effectiveMvSpeed}x / 我的 ${effectivePracticeSpeed}x`}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={handlePlayFromStartPoints}
                  className="px-2.5 py-1 rounded-full bg-card/15 text-card font-bold"
                  title="從各自起點重播"
                >
                  ↺
                </button>
                <button
                  onClick={handleTogglePlay}
                  className="px-3 py-1 rounded-full bg-caramel text-card font-extrabold"
                >
                  {isPlaying ? '⏸' : '▶'}
                </button>
                <button
                  onClick={() => setCleanMode(false)}
                  className="px-3 py-1 rounded-full bg-card/90 text-ink font-extrabold"
                >
                  ✕ 結束
                </button>
              </div>
            </div>
          ) : (
            <div className="px-2 py-0.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#E7DFD2]">
                <span className="flex items-center gap-1.5 font-bold truncate">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      practiceUrl && (localMvUrl || activeSong.youtubeId)
                        ? 'bg-[#86C68C]'
                        : 'bg-butter'
                    }`}
                  />
                  起點 MV <span className="font-mono text-butter">{formatTimecode(activeSong.mvStartSec, false)}</span>
                  {' ↔ '}我的 <span className="font-mono text-[#E3B48D]">{formatTimecode(activeSong.practiceStartSec, false)}</span>
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => setCropEditMode((v) => !v)}
                    className={`px-2 py-0.5 rounded-full font-bold flex items-center gap-1 ${
                      cropEditMode ||
                      activeSong.topCrop.zoom > 1 ||
                      activeSong.bottomCrop.zoom > 1
                        ? 'bg-butter text-ink'
                        : 'bg-[#332B24] text-[#D6CEC2]'
                    }`}
                    title="局部放大並拖曳裁切畫面"
                  >
                    <Crop className="w-3 h-3" />
                    {cropEditMode ? '完成裁切' : '裁切放大'}
                  </button>
                  <button
                    onClick={() => updateActiveSong({ showGrid: !activeSong.showGrid })}
                    className={`px-2 py-0.5 rounded-full font-bold flex items-center gap-1 ${
                      activeSong.showGrid ? 'bg-butter text-ink' : 'bg-[#332B24] text-[#D6CEC2]'
                    }`}
                  >
                    <Grid3X3 className="w-3 h-3" />
                    格線
                  </button>
                  <button
                    onClick={() =>
                      updateActiveSong({
                        fitMode: activeSong.fitMode === 'contain' ? 'cover' : 'contain',
                      })
                    }
                    className="px-2 py-0.5 rounded-full font-bold bg-[#332B24] text-[#D6CEC2] flex items-center gap-1"
                  >
                    {activeSong.fitMode === 'contain' ? (
                      <>
                        <Minimize2 className="w-3 h-3" />
                        完整
                      </>
                    ) : (
                      <>
                        <Maximize2 className="w-3 h-3" />
                        填滿
                      </>
                    )}
                  </button>
                  <button
                    onClick={() => setShowStageTools((v) => !v)}
                    className={`px-2 py-0.5 rounded-full font-bold flex items-center gap-1 ${
                      showStageTools ? 'bg-butter text-ink' : 'bg-[#332B24] text-[#D6CEC2]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    比例
                  </button>
                </div>
              </div>

              {showStageTools && (
                <div className="flex items-center gap-2 px-1 pb-1 text-[11px] text-[#D6CEC2]">
                  <span>MV {topFlexPercent}%</span>
                  <input
                    type="range"
                    min={30}
                    max={70}
                    value={topFlexPercent}
                    onChange={(e) =>
                      updateActiveSong({ splitRatio: Number(e.target.value) / 100 })
                    }
                    className="dance-range flex-1 h-1.5"
                  />
                  <span>練習 {bottomFlexPercent}%</span>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Playback Controls & Main Panels (Hidden in Clean Mode) */}
        {!cleanMode && (
          <div className="space-y-2.5">
            {/* INTERACTIVE ZOOM & CROP PANEL (shown when 🔍 裁切放大 is active) */}
            {cropEditMode && (() => {
              const curCrop = cropTarget === 'top' ? activeSong.topCrop : activeSong.bottomCrop;
              const maxPan = Math.min(100, Math.round((curCrop.zoom - 1) * 50 + 20));
              return (
                <div className="cream-card-soft px-3.5 py-3 space-y-2.5 border-butter bg-[#FDF9EE]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-ink flex items-center gap-1.5">
                      <Crop className="w-3.5 h-3.5 text-caramel" />
                      局部放大與移位裁切（可直接在影片上拖曳 / 雙指放大）
                    </span>
                    <button
                      onClick={() => setCropEditMode(false)}
                      className="px-2.5 py-1 rounded-xl bg-butter text-ink text-xs font-extrabold shrink-0"
                    >
                      ✓ 完成
                    </button>
                  </div>

                  {/* Select Top MV or Bottom Practice */}
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-card2 text-xs font-extrabold">
                    <button
                      onClick={() => setCropTarget('top')}
                      className={`py-1.5 rounded-xl transition ${
                        cropTarget === 'top' ? 'bg-butter text-ink shadow-sm' : 'text-cocoa'
                      }`}
                    >
                      🎵 上方 MV ({activeSong.topCrop.zoom.toFixed(1)}x)
                    </button>
                    <button
                      onClick={() => setCropTarget('bottom')}
                      className={`py-1.5 rounded-xl transition ${
                        cropTarget === 'bottom' ? 'bg-caramel text-[#FFFDF9] shadow-sm' : 'text-cocoa'
                      }`}
                    >
                      💃 我的影片 ({activeSong.bottomCrop.zoom.toFixed(1)}x)
                    </button>
                  </div>

                  {/* Quick Zoom Pills */}
                  <div className="grid grid-cols-5 gap-1">
                    {[1, 1.3, 1.6, 2, 2.5].map((z) => {
                      const active = Math.abs(curCrop.zoom - z) < 0.05;
                      return (
                        <button
                          key={z}
                          onClick={() => handleUpdateCrop(cropTarget, { ...curCrop, zoom: z })}
                          className={`py-1.5 rounded-xl text-xs font-extrabold ${
                            active ? 'bg-ink text-card' : 'bg-card border border-line text-cocoa'
                          }`}
                        >
                          {z}x
                        </button>
                      );
                    })}
                  </div>

                  {/* Fine Sliders */}
                  <div className="space-y-1.5 text-[11px] font-bold text-cocoa">
                    <div className="flex items-center gap-2">
                      <span className="w-14 shrink-0">放大 {curCrop.zoom.toFixed(2)}x</span>
                      <input
                        type="range"
                        min={1}
                        max={3}
                        step={0.05}
                        value={curCrop.zoom}
                        onChange={(e) =>
                          handleUpdateCrop(cropTarget, { ...curCrop, zoom: Number(e.target.value) })
                        }
                        className="dance-range flex-1 h-2"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-14 shrink-0">左右 {Math.round(curCrop.panX)}%</span>
                      <input
                        type="range"
                        min={-maxPan}
                        max={maxPan}
                        step={1}
                        value={curCrop.panX}
                        onChange={(e) =>
                          handleUpdateCrop(cropTarget, { ...curCrop, panX: Number(e.target.value) })
                        }
                        className="dance-range flex-1 h-2"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-14 shrink-0">上下 {Math.round(curCrop.panY)}%</span>
                      <input
                        type="range"
                        min={-maxPan}
                        max={maxPan}
                        step={1}
                        value={curCrop.panY}
                        onChange={(e) =>
                          handleUpdateCrop(cropTarget, { ...curCrop, panY: Number(e.target.value) })
                        }
                        className="dance-range flex-1 h-2"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-0.5">
                    <button
                      onClick={() => handleUpdateCrop(cropTarget, { ...DEFAULT_CROP })}
                      className="text-xs font-bold text-oatgray hover:text-ink underline"
                    >
                      ↺ 重置這格構圖
                    </button>
                    <span className="text-[11px] text-oatgray">匯出 MP4 會自動套用裁切畫面</span>
                  </div>
                </div>
              );
            })()}

            {/* 1. Unified Transport Bar */}
            <div className="cream-card-soft px-3.5 py-2.5 space-y-2">
              <div className="space-y-1">
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, mvDuration || practiceDuration || 60)}
                  step={0.05}
                  value={Math.min(mvTime, Math.max(1, mvDuration || practiceDuration || 60))}
                  onChange={(e) => handleSeekBoth(Number(e.target.value))}
                  className="dance-range w-full h-2 cursor-pointer"
                />
                <div className="flex items-center justify-between text-[11px] font-mono text-oatgray">
                  <span>同步進度 {formatTimecode(mvTime, false)}</span>
                  {effectiveEndMvSec !== null && (
                    <span className="text-caramel font-bold">
                      {activeSong.loopEnabled ? '🔁' : '✂️'} {formatTimecode(activeSong.mvStartSec, false)} ~{' '}
                      {formatTimecode(effectiveEndMvSec, false)}
                    </span>
                  )}
                  <span>{formatTimecode(mvDuration || practiceDuration, false)}</span>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => handleStepFrame(-1)}
                  className="btn-bobo px-2 py-2 text-xs font-extrabold flex items-center gap-0.5"
                  title="定格後退一格"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>1格</span>
                </button>
                <button
                  onClick={handlePlayFromStartPoints}
                  className="btn-butter px-2.5 py-2 text-xs font-extrabold flex items-center gap-1 shrink-0"
                  title="同時跳到各自設定的起點並立即開播"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>從起點播</span>
                </button>
                <button
                  onClick={handleTogglePlay}
                  className="btn-quokka flex-1 py-2.5 text-sm font-extrabold flex items-center justify-center gap-1.5"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-4 h-4 fill-current" />
                      <span>暫停</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 fill-current" />
                      <span>同步播放</span>
                    </>
                  )}
                </button>
                <button
                  onClick={() => handleStepFrame(1)}
                  className="btn-bobo px-2 py-2 text-xs font-extrabold flex items-center gap-0.5"
                  title="定格前進一格"
                >
                  <span>1格</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* 2. PROMINENT INDEPENDENT START & END TIME PANEL (Top MV & Bottom Practice!) */}
            <div className="cream-card-soft px-3.5 py-2.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  onClick={() => setShowStartPanel((v) => !v)}
                  className="flex items-center gap-1 text-left"
                >
                  <span className="text-xs font-extrabold text-ink">
                    ✂️ 設定各自開始 ＆ 結束時間
                  </span>
                  {showStartPanel ? (
                    <ChevronUp className="w-3.5 h-3.5 text-oatgray" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-oatgray" />
                  )}
                </button>
                <button
                  onClick={() => updateActiveSong({ loopEnabled: !activeSong.loopEnabled })}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold flex items-center gap-1 border transition shrink-0 ${
                    activeSong.loopEnabled
                      ? 'bg-butter border-[#DFB64E] text-ink'
                      : 'bg-card2 border-line text-cocoa'
                  }`}
                  title="播到結束時間時自動循環重播，或自動停止"
                >
                  <Repeat className="w-3 h-3" />
                  {activeSong.loopEnabled ? '到結束循環' : '到結束停止'}
                </button>
              </div>

              {showStartPanel && (
                <div className="space-y-2.5">
                  {/* Top MV Independent Start / End Control */}
                  <div className="p-2.5 rounded-2xl bg-[#FDF6E3] border border-[#EBD494] space-y-2">
                    <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-[#F3E6BE] text-[11px] font-extrabold">
                      <button
                        onClick={() => setMvBoundaryTab('start')}
                        className={`py-1 rounded-lg transition ${
                          mvBoundaryTab === 'start' ? 'bg-card text-ink shadow-sm' : 'text-cocoa'
                        }`}
                      >
                        📍 MV 開始 {formatTimecode(activeSong.mvStartSec, false)}
                      </button>
                      <button
                        onClick={() => setMvBoundaryTab('end')}
                        className={`py-1 rounded-lg transition ${
                          mvBoundaryTab === 'end' ? 'bg-card text-ink shadow-sm' : 'text-cocoa'
                        }`}
                      >
                        🏁 MV 結束{' '}
                        {activeSong.mvEndSec !== null
                          ? formatTimecode(activeSong.mvEndSec, false)
                          : '到結尾'}
                      </button>
                    </div>

                    {mvBoundaryTab === 'start' ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-ink font-mono">
                            開始：{formatTimecode(activeSong.mvStartSec)}
                          </span>
                          <button
                            onClick={handleUseCurrentMvAsStart}
                            className="px-2 py-1 rounded-xl bg-butter text-ink text-[11px] font-extrabold flex items-center gap-1 shrink-0"
                          >
                            <Pin className="w-3 h-3" />
                            設目前畫面
                          </button>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={mvSliderMax}
                          step={0.05}
                          value={Math.min(activeSong.mvStartSec, mvSliderMax)}
                          onChange={(e) => handleAdjustMvStart(Number(e.target.value))}
                          className="dance-range w-full h-2 cursor-pointer"
                        />
                        <div className="grid grid-cols-4 gap-1">
                          {[-1, -0.1, 0.1, 1].map((d) => (
                            <button
                              key={d}
                              onClick={() => handleAdjustMvStart(activeSong.mvStartSec + d)}
                              className="py-1.5 rounded-xl bg-card border border-[#E6D6A8] text-xs font-extrabold text-ink active:translate-y-[1px]"
                            >
                              {d > 0 ? `+${d}s` : `${d}s`}
                            </button>
                          ))}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-ink font-mono">
                            結束：
                            {activeSong.mvEndSec !== null
                              ? formatTimecode(activeSong.mvEndSec)
                              : '未設（到結尾）'}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {activeSong.mvEndSec !== null && (
                              <button
                                onClick={() => handleAdjustMvEnd(null)}
                                className="px-2 py-1 rounded-xl bg-card border border-[#E6D6A8] text-oatgray text-[11px] font-bold"
                              >
                                清除
                              </button>
                            )}
                            <button
                              onClick={handleUseCurrentMvAsEnd}
                              className="px-2 py-1 rounded-xl bg-butter text-ink text-[11px] font-extrabold flex items-center gap-1"
                            >
                              <Pin className="w-3 h-3" />
                              設目前畫面
                            </button>
                          </div>
                        </div>
                        <input
                          type="range"
                          min={activeSong.mvStartSec + 0.5}
                          max={Math.max(activeSong.mvStartSec + 2, mvSliderMax)}
                          step={0.05}
                          value={
                            activeSong.mvEndSec !== null
                              ? Math.min(activeSong.mvEndSec, Math.max(activeSong.mvStartSec + 2, mvSliderMax))
                              : Math.max(activeSong.mvStartSec + 2, mvSliderMax)
                          }
                          onChange={(e) => handleAdjustMvEnd(Number(e.target.value))}
                          className="dance-range w-full h-2 cursor-pointer"
                        />
                        <div className="grid grid-cols-4 gap-1">
                          {[-1, -0.1, 0.1, 1].map((d) => (
                            <button
                              key={d}
                              onClick={() =>
                                handleAdjustMvEnd(
                                  (activeSong.mvEndSec ?? Math.min(mvSliderMax, activeSong.mvStartSec + 15)) + d
                                )
                              }
                              className="py-1.5 rounded-xl bg-card border border-[#E6D6A8] text-xs font-extrabold text-ink active:translate-y-[1px]"
                            >
                              {d > 0 ? `+${d}s` : `${d}s`}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Bottom Practice Video Independent Start / End Control */}
                  <div className="p-2.5 rounded-2xl bg-card2 border border-line space-y-2">
                    <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-[#E3DED2] text-[11px] font-extrabold">
                      <button
                        onClick={() => setPrBoundaryTab('start')}
                        className={`py-1 rounded-lg transition ${
                          prBoundaryTab === 'start' ? 'bg-card text-ink shadow-sm' : 'text-cocoa'
                        }`}
                      >
                        📍 我的開始 {formatTimecode(activeSong.practiceStartSec, false)}
                      </button>
                      <button
                        onClick={() => setPrBoundaryTab('end')}
                        className={`py-1 rounded-lg transition ${
                          prBoundaryTab === 'end' ? 'bg-card text-ink shadow-sm' : 'text-cocoa'
                        }`}
                      >
                        🏁 我的結束{' '}
                        {activeSong.practiceEndSec !== null
                          ? formatTimecode(activeSong.practiceEndSec, false)
                          : '到結尾'}
                      </button>
                    </div>

                    {prBoundaryTab === 'start' ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-ink font-mono">
                            開始：{formatTimecode(activeSong.practiceStartSec)}
                          </span>
                          <button
                            onClick={handleUseCurrentPracticeAsStart}
                            className="px-2 py-1 rounded-xl bg-caramel text-[#FFFDF9] text-[11px] font-extrabold flex items-center gap-1 shrink-0"
                          >
                            <Pin className="w-3 h-3" />
                            設目前畫面
                          </button>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={practiceSliderMax}
                          step={0.02}
                          value={Math.min(activeSong.practiceStartSec, practiceSliderMax)}
                          onChange={(e) => handleAdjustPracticeStart(Number(e.target.value))}
                          className="dance-range w-full h-2 cursor-pointer"
                        />
                        <div className="grid grid-cols-4 gap-1">
                          {[-1, -0.1, 0.1, 1].map((d) => (
                            <button
                              key={d}
                              onClick={() => handleAdjustPracticeStart(activeSong.practiceStartSec + d)}
                              className="py-1.5 rounded-xl bg-card border border-line text-xs font-extrabold text-ink active:translate-y-[1px]"
                            >
                              {d > 0 ? `+${d}s` : `${d}s`}
                            </button>
                          ))}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-ink font-mono">
                            結束：
                            {activeSong.practiceEndSec !== null
                              ? formatTimecode(activeSong.practiceEndSec)
                              : '未設（到結尾）'}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {activeSong.practiceEndSec !== null && (
                              <button
                                onClick={() => handleAdjustPracticeEnd(null)}
                                className="px-2 py-1 rounded-xl bg-card border border-line text-oatgray text-[11px] font-bold"
                              >
                                清除
                              </button>
                            )}
                            <button
                              onClick={handleUseCurrentPracticeAsEnd}
                              className="px-2 py-1 rounded-xl bg-caramel text-[#FFFDF9] text-[11px] font-extrabold flex items-center gap-1"
                            >
                              <Pin className="w-3 h-3" />
                              設目前畫面
                            </button>
                          </div>
                        </div>
                        <input
                          type="range"
                          min={activeSong.practiceStartSec + 0.5}
                          max={Math.max(activeSong.practiceStartSec + 2, practiceSliderMax)}
                          step={0.02}
                          value={
                            activeSong.practiceEndSec !== null
                              ? Math.min(
                                  activeSong.practiceEndSec,
                                  Math.max(activeSong.practiceStartSec + 2, practiceSliderMax)
                                )
                              : Math.max(activeSong.practiceStartSec + 2, practiceSliderMax)
                          }
                          onChange={(e) => handleAdjustPracticeEnd(Number(e.target.value))}
                          className="dance-range w-full h-2 cursor-pointer"
                        />
                        <div className="grid grid-cols-4 gap-1">
                          {[-1, -0.1, 0.1, 1].map((d) => (
                            <button
                              key={d}
                              onClick={() =>
                                handleAdjustPracticeEnd(
                                  (activeSong.practiceEndSec ??
                                    Math.min(practiceSliderMax, activeSong.practiceStartSec + 15)) + d
                                )
                              }
                              className="py-1.5 rounded-xl bg-card border border-line text-xs font-extrabold text-ink active:translate-y-[1px]"
                            >
                              {d > 0 ? `+${d}s` : `${d}s`}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* 3. ALWAYS-UNLOCKED PLAYBACK SPEED CARD (Recorded-Speed Auto-Normalizer + Practice Speed + MV Speed!) */}
            <div className="cream-card-soft px-3.5 py-2.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-ink">⚡ 播放速度調整</span>
                <button
                  onClick={() => {
                    const nextSync = !activeSong.syncSpeeds;
                    if (nextSync) {
                      const alignedMv = resolveEffectiveRate(
                        activeSong.mvSpeed,
                        activeSong.sourceMode,
                        ytAvailableRates
                      );
                      const autoPr = computeNormalizedPracticeRate(
                        alignedMv,
                        activeSong.practiceRecordedSpeed
                      );
                      updateActiveSong({
                        syncSpeeds: true,
                        mvSpeed: alignedMv,
                        practiceSpeed: autoPr,
                      });
                    } else {
                      updateActiveSong({ syncSpeeds: false });
                    }
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold flex items-center gap-1 border transition ${
                    activeSong.syncSpeeds
                      ? 'bg-[#FDF6E3] border-butter text-ink'
                      : 'bg-card2 border-line text-cocoa'
                  }`}
                >
                  {activeSong.syncSpeeds ? (
                    <>
                      <Link2 className="w-3 h-3 text-caramel" />
                      自動換算同步
                    </>
                  ) : (
                    <>
                      <Unlink2 className="w-3 h-3 text-oatgray" />
                      各自獨立調速
                    </>
                  )}
                </button>
              </div>

              {/* RECORDED-SPEED AUTO-NORMALIZER ("我原本是 0.8 / 0.85 / 0.9 拍的 ➜ 自動變 1x!") */}
              <div className="p-2.5 rounded-2xl bg-[#FDF6E3] border border-[#EBD494] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-ink">
                    🎯 我這支練習片「原本是用幾倍速拍的」？
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {RECORDED_SPEED_OPTIONS.map((rec) => {
                    const active = Math.abs(activeSong.practiceRecordedSpeed - rec) < 0.005;
                    return (
                      <button
                        key={rec}
                        onClick={() => handleSelectRecordedSpeed(rec)}
                        className={`py-1.5 rounded-xl text-[11px] font-extrabold transition ${
                          active
                            ? 'bg-caramel text-[#FFFDF9] shadow-sm'
                            : 'bg-card border border-[#E6D6A8] text-cocoa hover:text-ink'
                        }`}
                      >
                        {rec === 1 ? '原速' : `${rec}x`}
                      </button>
                    );
                  })}
                </div>
                <div className="text-[11px] font-bold text-cocoa">
                  {activeSong.practiceRecordedSpeed < 1 ? (
                    <span>
                      ✨ 原本 <strong className="text-ink">{activeSong.practiceRecordedSpeed}x</strong> 拍 ➜ 自動以{' '}
                      <strong className="font-mono text-caramel">
                        {formatSpeedLabel(effectivePracticeSpeed)}
                      </strong>{' '}
                      播放，直接對齊 MV（{formatSpeedLabel(effectiveMvSpeed)}）！
                    </span>
                  ) : (
                    <span>
                      若上課是用 0.8 / 0.85 / 0.9 慢速錄的，點上面對應數字就能<strong>免心算一鍵還原成 1x 同步</strong>！
                    </span>
                  )}
                </div>
              </div>

              {/* MY PRACTICE VIDEO SPEED (ALWAYS 100% ENABLED — NEVER GREYED OUT!) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-caramel">
                    💃 我的影片實際播放速度（0.25x ~ 2x）
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleSelectPracticeSpeed(effectivePracticeSpeed - 0.05)}
                      className="w-7 h-7 rounded-lg bg-card2 border border-line flex items-center justify-center text-ink"
                      title="減慢 0.05x"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="min-w-[46px] text-center font-mono text-xs font-extrabold text-ink">
                      {formatSpeedLabel(effectivePracticeSpeed)}
                    </span>
                    <button
                      onClick={() => handleSelectPracticeSpeed(effectivePracticeSpeed + 0.05)}
                      className="w-7 h-7 rounded-lg bg-card2 border border-line flex items-center justify-center text-ink"
                      title="加快 0.05x（最高 2x）"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {SPEED_OPTIONS.map((rate) => {
                    const active = Math.abs(effectivePracticeSpeed - rate) < 0.005;
                    return (
                      <button
                        key={rate}
                        onClick={() => handleSelectPracticeSpeed(rate)}
                        className={`py-2 rounded-xl text-xs font-extrabold transition ${
                          active
                            ? 'bg-caramel text-[#FFFDF9] shadow-sm'
                            : 'bg-card2 text-cocoa hover:bg-[#E7E2D7]'
                        }`}
                      >
                        {rate}x
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* TOP MV SPEED */}
              <div className="space-y-1.5 pt-2 border-t border-line/70">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-cocoa">
                    🎵 上方 MV 速度（{activeSong.sourceMode === 'youtube' ? 'YouTube 支援檔位' : '本機 MV'}）
                  </span>
                  <span className="font-mono text-xs font-extrabold text-ink">
                    {effectiveMvSpeed}x
                  </span>
                </div>
                <div
                  className={`grid gap-1 ${
                    activeSong.sourceMode === 'youtube' ? 'grid-cols-4' : 'grid-cols-6'
                  }`}
                >
                  {(activeSong.sourceMode === 'youtube' ? YT_SPEED_BUTTONS : SPEED_OPTIONS).map(
                    (rate) => {
                      const active = Math.abs(effectiveMvSpeed - rate) < 0.005;
                      return (
                        <button
                          key={rate}
                          onClick={() => handleSelectMvSpeed(rate)}
                          className={`py-1.5 rounded-xl text-xs font-extrabold transition ${
                            active
                              ? 'bg-butter text-ink shadow-sm'
                              : 'bg-card2 text-cocoa hover:bg-[#E7E2D7]'
                          }`}
                        >
                          {rate}x
                        </button>
                      );
                    }
                  )}
                </div>
              </div>
            </div>

            {/* 4. Secondary Feature Tabs (Loop/Audio, Notes, Share/Export) */}
            <div className="cream-card-soft p-3 space-y-3">
              <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-card2 text-xs font-extrabold">
                <button
                  onClick={() => setActiveTab('loop')}
                  className={`py-2 rounded-xl transition ${
                    activeTab === 'loop' ? 'bg-card text-ink shadow-sm' : 'text-cocoa'
                  }`}
                >
                  🔁 循環與聲音
                </button>
                <button
                  onClick={() => setActiveTab('notes')}
                  className={`py-2 rounded-xl transition ${
                    activeTab === 'notes' ? 'bg-card text-ink shadow-sm' : 'text-cocoa'
                  }`}
                >
                  📝 落差筆記 ({activeSong.notes.length})
                </button>
                <button
                  onClick={() => setActiveTab('share')}
                  className={`py-2 rounded-xl transition ${
                    activeTab === 'share' ? 'bg-card text-ink shadow-sm' : 'text-cocoa'
                  }`}
                >
                  ⬇️ 下載＆共用
                </button>
              </div>

              {/* TAB 1: A-B Loop & Audio */}
              {activeTab === 'loop' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      onClick={() => {
                        const a = Math.round(getMasterTime() * 100) / 100;
                        updateActiveSong({
                          loopA: a,
                          loopB:
                            activeSong.loopB !== null && activeSong.loopB <= a
                              ? null
                              : activeSong.loopB,
                        });
                        showToast(`已設循環起點 A：${formatTimecode(a, false)}`);
                      }}
                      className="btn-bobo py-2 text-xs font-bold"
                    >
                      設 A 點{' '}
                      {activeSong.loopA !== null ? `(${formatTimecode(activeSong.loopA, false)})` : ''}
                    </button>
                    <button
                      onClick={() => {
                        const b = Math.round(getMasterTime() * 100) / 100;
                        const a = activeSong.loopA ?? activeSong.mvStartSec;
                        if (b <= a + 0.3) {
                          showToast('終點 B 必須晚於起點 A 喔！');
                          return;
                        }
                        updateActiveSong({ loopA: a, loopB: b, loopEnabled: true });
                        showToast(
                          `已開啟 A-B 循環：${formatTimecode(a, false)} ~ ${formatTimecode(b, false)}`
                        );
                      }}
                      className="btn-bobo py-2 text-xs font-bold"
                    >
                      設 B 點{' '}
                      {activeSong.loopB !== null ? `(${formatTimecode(activeSong.loopB, false)})` : ''}
                    </button>
                    <button
                      onClick={() => updateActiveSong({ loopEnabled: !activeSong.loopEnabled })}
                      className={`py-2 rounded-2xl text-xs font-extrabold border flex items-center justify-center gap-1 ${
                        activeSong.loopEnabled
                          ? 'bg-butter border-[#DFB64E] text-ink'
                          : 'bg-card border-line text-cocoa'
                      }`}
                    >
                      <Repeat className="w-3.5 h-3.5" />
                      {activeSong.loopEnabled ? '循環：開' : '循環：關'}
                    </button>
                  </div>

                  <div className="space-y-1">
                    <button
                      onClick={() => {
                        const nextIdx =
                          (AUDIO_ORDER.indexOf(activeSong.audioMode) + 1) % AUDIO_ORDER.length;
                        updateActiveSong({ audioMode: AUDIO_ORDER[nextIdx] });
                      }}
                      className="btn-bobo w-full py-2.5 px-3 text-xs font-extrabold flex items-center justify-between"
                    >
                      <span className="flex items-center gap-1.5">
                        {activeSong.audioMode === 'mute' ? (
                          <VolumeX className="w-4 h-4 text-oatgray" />
                        ) : (
                          <Volume2 className="w-4 h-4 text-caramel" />
                        )}
                        {AUDIO_LABELS[activeSong.audioMode]}
                      </span>
                      <span className="text-[11px] text-oatgray">點我切換</span>
                    </button>
                    {iosDevice && activeSong.audioMode === 'both' && (
                      <p className="text-[11px] font-bold text-cupred px-1">
                        ⚠️ iPhone 同時開雙聲可能會讓系統自動暫停其中一支影片，建議切回「只聽 MV 聲音」最順！
                      </p>
                    )}
                  </div>

                  <button
                    onClick={handleJumpToStartPoints}
                    className="w-full py-1.5 text-[11px] font-bold text-oatgray hover:text-ink"
                  >
                    ↺ 兩支影片回到對齊起點停住（不自動播）
                  </button>
                </div>
              )}

              {/* TAB 2: Timestamped Dance Gap Notes */}
              {activeTab === 'notes' && (
                <div className="space-y-2.5">
                  <form onSubmit={handleAddNote} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      placeholder={`在 ${formatTimecode(mvTime, false)} 記下動作落差（例：右手慢半拍）`}
                      className="cream-input flex-1 px-3 py-2 text-xs font-bold min-w-0"
                    />
                    <button
                      type="submit"
                      className="btn-butter px-3 py-2 text-xs font-extrabold flex items-center gap-1 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      記錄
                    </button>
                  </form>

                  {activeSong.notes.length === 0 ? (
                    <div className="p-4 rounded-2xl bg-card2 text-center space-y-1.5">
                      <img
                        src="./assets/bobo-dance-banner.webp"
                        alt="Quokka & BOBO 練舞筆記"
                        className="w-48 mx-auto rounded-xl border border-line"
                      />
                      <div className="text-xs font-extrabold text-ink pt-1">
                        看到哪裡拍子不準，馬上按上方記錄！
                      </div>
                      <div className="text-[11px] text-oatgray">
                        點筆記可以直接跳回那一秒重播比對，還能分享給舞伴一起看
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-52 overflow-y-auto">
                      {activeSong.notes.map((note) => (
                        <div
                          key={note.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-card2"
                        >
                          <button
                            onClick={() => handleSeekBoth(note.mvTimeSec)}
                            className="flex-1 text-left text-xs min-w-0"
                          >
                            <span className="font-mono font-extrabold text-caramel mr-2">
                              {formatTimecode(note.mvTimeSec)}
                            </span>
                            <span className="font-bold text-ink break-words">{note.text}</span>
                          </button>
                          <button
                            onClick={() => handleDeleteNote(note.id)}
                            className="text-oatgray hover:text-cupred p-1 shrink-0"
                            title="刪除筆記"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: Download Comparison Video & Friend Collaboration */}
              {activeTab === 'share' && (
                <div className="space-y-2.5">
                  <button
                    onClick={() => setShowExportModal(true)}
                    className="btn-butter w-full py-3 text-sm font-extrabold flex items-center justify-center gap-2"
                  >
                    <Download className="w-4 h-4" />
                    匯出 MP4（我的調整版 ／ 上下對比片）
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setShowShareModal(true)}
                      className="btn-bobo py-2.5 text-xs font-extrabold flex items-center justify-center gap-1.5"
                    >
                      <Share2 className="w-3.5 h-3.5 text-caramel" />
                      分享歌單＆筆記
                    </button>
                    <button
                      onClick={() => setCleanMode(true)}
                      className="btn-bobo py-2.5 text-xs font-extrabold flex items-center justify-center gap-1.5"
                    >
                      <Video className="w-3.5 h-3.5 text-navy" />
                      純淨錄影模式
                    </button>
                  </div>

                  <div className="p-3 rounded-2xl bg-card2 text-[11px] text-cocoa leading-relaxed space-y-1">
                    <div className="font-extrabold text-ink">👥 怎麼跟舞伴一起用？</div>
                    <div>1. 傳「分享歌單」給團員，大家免安裝打開就是同一首 MV＋起點＋筆記。</div>
                    <div>
                      2. 把舞伴傳來的練舞片放上方、自己跳的放下方，就能做<strong>雙人團舞對齊</strong>並合成 MP4！
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Subtle Footer */}
            <footer className="flex items-center justify-between px-2 pt-1 text-[11px] text-oatgray font-bold">
              <button
                onClick={() => setShowLibraryModal(true)}
                className="flex items-center gap-1 hover:text-ink"
              >
                <Music className="w-3.5 h-3.5" />
                共 {workspace.songs.length} 首曲目
              </button>
              <button
                onClick={() => setShowSyncModal(true)}
                className="flex items-center gap-1 hover:text-ink"
              >
                <RefreshCw className="w-3 h-3" />
                {vaultSeal
                  ? syncStatus === 'synced'
                    ? `雲端已同步 ${vaultSeal}`
                    : syncStatus === 'pending'
                      ? '待同步（已存本機）'
                      : '雲端同步就緒'
                  : '啟用跨瀏覽器同步'}
              </button>
            </footer>
          </div>
        )}
      </div>

      {/* Modals */}
      <ExportModal
        open={showExportModal}
        onClose={() => setShowExportModal(false)}
        sourceMode={activeSong.sourceMode}
        localMvUrl={localMvUrl}
        practiceUrl={practiceUrl}
        mvDuration={mvDuration}
        practiceDuration={practiceDuration}
        currentMvTime={mvTime}
        layout={layout}
        fitMode={activeSong.fitMode}
        splitRatio={activeSong.splitRatio}
        mvStartSec={activeSong.mvStartSec}
        mvEndSec={activeSong.mvEndSec}
        practiceStartSec={activeSong.practiceStartSec}
        practiceEndSec={activeSong.practiceEndSec}
        mvSpeed={effectiveMvSpeed}
        practiceSpeed={effectivePracticeSpeed}
        practiceRecordedSpeed={activeSong.practiceRecordedSpeed}
        loopA={activeSong.loopA}
        loopB={activeSong.loopB}
        mirrorTop={activeSong.mirrorTop}
        mirrorBottom={activeSong.mirrorBottom}
        topCrop={activeSong.topCrop}
        bottomCrop={activeSong.bottomCrop}
        audioMode={activeSong.audioMode}
        songTitle={activeSong.title}
        showGrid={activeSong.showGrid}
        onEnterCleanMode={() => setCleanMode(true)}
        onStartTabRegionCapture={() => void handleStartTabRegionCapture()}
        onPickLocalMvFile={(file) => loadLocalMvFile(file, true)}
        onPickPracticeFile={(file) => loadPracticeFile(file)}
      />

      <ShareSongModal
        open={showShareModal}
        onClose={() => setShowShareModal(false)}
        song={activeSong}
      />

      <CloudSyncModal
        open={showSyncModal}
        onClose={() => setShowSyncModal(false)}
        workspace={workspace}
        vaultSeal={vaultSeal}
        syncStatus={syncStatus}
        onVaultBound={(key, seal, remote) => {
          setVaultKey(key);
          setVaultSeal(seal);
          if (remote) {
            const merged = mergeWorkspaces(workspaceRef.current, remote);
            setWorkspace(merged);
            saveLocalWorkspace(merged);
            if (!merged.isUneditedDefault && merged.updatedAt > remote.updatedAt) {
              void pushWorkspaceToCloud(key, merged).then((ok) =>
                setSyncStatus(ok ? 'synced' : 'pending')
              );
            } else {
              setSyncStatus('synced');
            }
          } else if (!workspaceRef.current.isUneditedDefault) {
            void pushWorkspaceToCloud(key, workspaceRef.current).then((ok) =>
              setSyncStatus(ok ? 'synced' : 'pending')
            );
          } else {
            setSyncStatus('synced');
          }
        }}
        onVaultUnbound={() => {
          setVaultKey(null);
          setVaultSeal(null);
          setSyncStatus('idle');
        }}
        onManualSyncNow={async () => {
          await syncWithCloudNow();
          showToast('🔄 雲端同步檢查完成！');
        }}
        onRestoreWorkspace={(ws, label) => {
          const restored: DanceWorkspaceState = {
            ...ws,
            updatedAt: Date.now(),
            isUneditedDefault: false,
          };
          commitWorkspace(() => restored);
          showToast(`🛟 已從「${label}」成功還原 ${ws.songs.length} 首曲目！`);
        }}
        lowStorageMode={lowStorageMode}
        onToggleLowStorageMode={async (enabled) => {
          setLowStorageMode(enabled);
          setLowStorageModeState(enabled);
          if (enabled) {
            await clearAllCachedVideos();
            showToast('🪶 已開啟省空間模式並清除舊快取！影片不再重複佔用手機容量');
          } else {
            showToast('🧸 已關閉省空間模式：之後選的影片會自動保留在手機本機');
          }
        }}
        onClearVideoCache={async () => {
          pauseAll();
          await clearAllCachedVideos();
          replaceLocalMvUrl(null);
          replacePracticeUrl(null);
          showToast('🧹 已清除手機本機暫存影片並釋放空間（歌單與筆記皆完整保留）');
        }}
      />

      <SongLibraryModal
        open={showLibraryModal}
        onClose={() => setShowLibraryModal(false)}
        songs={workspace.songs}
        activeSongId={activeSong.id}
        onSelectSong={(id) => {
          pauseAll();
          commitWorkspace((prev) => ({ ...prev, activeSongId: id }));
        }}
        onCreateSong={handleCreateSong}
        onDeleteSong={handleDeleteSong}
      />
    </div>
  );
}
