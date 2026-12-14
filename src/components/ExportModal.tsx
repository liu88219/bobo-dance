import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Film,
  Monitor,
  Share2,
  Square,
  Upload,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AudioMode, FitMode, LayoutMode, SourceMode, VideoCrop } from '../types/dance';
import {
  ExportComparisonHandle,
  isTabRegionCaptureSupported,
  shareOrDownloadVideo,
  startComparisonExport,
  startSoloPracticeExport,
} from '../services/videoExporter';
import {
  computeEffectiveEndMvSec,
  computeSyncedPracticeTime,
  formatSpeedLabel,
  formatTimecode,
} from '../utils/youtube';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  sourceMode: SourceMode;
  localMvUrl: string | null;
  practiceUrl: string | null;
  mvDuration: number;
  practiceDuration: number;
  currentMvTime: number;
  layout: LayoutMode;
  fitMode: FitMode;
  splitRatio: number;
  mvStartSec: number;
  mvEndSec: number | null;
  practiceStartSec: number;
  practiceEndSec: number | null;
  mvSpeed: number;
  practiceSpeed: number;
  practiceRecordedSpeed: number;
  loopA: number | null;
  loopB: number | null;
  mirrorTop: boolean;
  mirrorBottom: boolean;
  topCrop: VideoCrop;
  bottomCrop: VideoCrop;
  audioMode: AudioMode;
  songTitle: string;
  showGrid: boolean;
  onEnterCleanMode: () => void;
  onStartTabRegionCapture: () => void;
  onPickLocalMvFile: (file: File) => void;
  onPickPracticeFile: (file: File) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  localMvUrl,
  practiceUrl,
  mvDuration,
  practiceDuration,
  currentMvTime,
  layout,
  fitMode,
  splitRatio,
  mvStartSec,
  mvEndSec,
  practiceStartSec,
  practiceEndSec,
  mvSpeed,
  practiceSpeed,
  practiceRecordedSpeed,
  loopA,
  loopB,
  mirrorTop,
  mirrorBottom,
  topCrop,
  bottomCrop,
  audioMode,
  songTitle,
  showGrid,
  onEnterCleanMode,
  onStartTabRegionCapture,
  onPickLocalMvFile,
  onPickPracticeFile,
}) => {
  const canTabCapture = isTabRegionCaptureSupported();
  const effectiveEndMvSec = computeEffectiveEndMvSec(
    mvStartSec,
    mvEndSec ?? loopB,
    practiceStartSec,
    practiceEndSec,
    mvSpeed,
    practiceSpeed
  );
  const effectiveStartMvSec = mvStartSec > 0 ? mvStartSec : loopA ?? 0;
  const hasDualClipRange =
    effectiveEndMvSec !== null && effectiveEndMvSec > effectiveStartMvSec + 0.5;

  // Compute solo practice video end bound (explicit practiceEndSec, or mapped from mvEndSec)
  const soloEndSec: number | null = (() => {
    if (practiceEndSec !== null && practiceEndSec > practiceStartSec + 0.4) {
      return practiceEndSec;
    }
    if (effectiveEndMvSec !== null) {
      const mapped = computeSyncedPracticeTime(
        effectiveEndMvSec,
        mvStartSec,
        practiceStartSec,
        mvSpeed,
        practiceSpeed,
        practiceDuration > 0 ? practiceDuration : undefined
      );
      if (mapped.targetSec > practiceStartSec + 0.4) {
        return Math.round(mapped.targetSec * 100) / 100;
      }
    }
    return null;
  })();

  const [exportKind, setExportKind] = useState<'solo' | 'dual'>(localMvUrl ? 'dual' : 'solo');
  const [rangeMode, setRangeMode] = useState<'clip' | 'full'>(
    hasDualClipRange || soloEndSec !== null ? 'clip' : 'full'
  );
  const [exportAudio, setExportAudio] = useState<AudioMode>(audioMode);
  const [soloAudio, setSoloAudio] = useState<boolean>(true);
  const [includeGrid, setIncludeGrid] = useState<boolean>(showGrid);
  const [status, setStatus] = useState<'idle' | 'recording' | 'done' | 'error'>('idle');
  const [progressPct, setProgressPct] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [totalSec, setTotalSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState<{
    blob: Blob;
    previewUrl: string;
    fileName: string;
    mimeType: string;
  } | null>(null);
  const [saveToast, setSaveToast] = useState('');

  const handleRef = useRef<ExportComparisonHandle | null>(null);
  const modalMvInputRef = useRef<HTMLInputElement | null>(null);
  const modalPrInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setExportKind(localMvUrl ? 'dual' : 'solo');
      setRangeMode(hasDualClipRange || soloEndSec !== null ? 'clip' : 'full');
      setExportAudio(audioMode);
      setIncludeGrid(showGrid);
      setSaveToast('');
    } else {
      handleRef.current?.cancel();
      handleRef.current = null;
      if (result?.previewUrl) URL.revokeObjectURL(result.previewUrl);
      setResult(null);
      setStatus('idle');
      setProgressPct(0);
      setErrorMsg('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const handleStartSoloExport = async () => {
    if (!practiceUrl) return;
    setStatus('recording');
    setProgressPct(0);
    setErrorMsg('');
    setSaveToast('');

    const startSec = Math.max(0, practiceStartSec);
    const endSec =
      rangeMode === 'clip' && soloEndSec !== null
        ? soloEndSec
        : practiceDuration > 0
          ? practiceDuration
          : startSec + 30;

    const handle = startSoloPracticeExport({
      practiceUrl,
      fitMode,
      speed: practiceSpeed,
      startSec,
      endSec,
      mirror: mirrorBottom,
      crop: bottomCrop,
      includeAudio: soloAudio,
      songTitle,
      showGrid: includeGrid,
      onProgress: (pct, cur, tot) => {
        setProgressPct(pct);
        setElapsedSec(cur);
        setTotalSec(tot);
      },
    });
    handleRef.current = handle;

    try {
      const res = await handle.promise;
      const previewUrl = URL.createObjectURL(res.blob);
      setResult({
        blob: res.blob,
        previewUrl,
        fileName: res.fileName,
        mimeType: res.mimeType,
      });
      setStatus('done');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '匯出失敗');
      setStatus('error');
    } finally {
      handleRef.current = null;
    }
  };

  const handleStartDualExport = async () => {
    if (!localMvUrl || !practiceUrl) return;
    setStatus('recording');
    setProgressPct(0);
    setErrorMsg('');
    setSaveToast('');

    const startMvSec =
      rangeMode === 'clip' && hasDualClipRange
        ? effectiveStartMvSec
        : Math.max(0, mvStartSec > 0 ? mvStartSec : currentMvTime);
    const endMvSec =
      rangeMode === 'clip' && hasDualClipRange && effectiveEndMvSec !== null
        ? effectiveEndMvSec
        : mvDuration > 0
          ? mvDuration
          : startMvSec + 30;

    const handle = startComparisonExport({
      mvUrl: localMvUrl,
      practiceUrl,
      layout,
      fitMode,
      splitRatio,
      mvStartSec,
      practiceStartSec,
      mvSpeed,
      practiceSpeed,
      startMvSec,
      endMvSec,
      mirrorTop,
      mirrorBottom,
      topCrop,
      bottomCrop,
      audioMode: exportAudio,
      songTitle,
      showGrid: includeGrid,
      onProgress: (pct, cur, tot) => {
        setProgressPct(pct);
        setElapsedSec(cur);
        setTotalSec(tot);
      },
    });
    handleRef.current = handle;

    try {
      const res = await handle.promise;
      const previewUrl = URL.createObjectURL(res.blob);
      setResult({
        blob: res.blob,
        previewUrl,
        fileName: res.fileName,
        mimeType: res.mimeType,
      });
      setStatus('done');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '匯出失敗');
      setStatus('error');
    } finally {
      handleRef.current = null;
    }
  };

  const handleSave = async (forceDownload = false) => {
    if (!result) return;
    if (forceDownload) {
      const a = document.createElement('a');
      a.href = result.previewUrl;
      a.download = result.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setSaveToast('已開始下載影片檔！');
      return;
    }
    const mode = await shareOrDownloadVideo(result.blob, result.fileName, result.mimeType);
    setSaveToast(
      mode === 'shared'
        ? '已開啟分享選單（可點「儲存影片」進相簿，或直接傳 LINE 舞伴）'
        : '已下載影片檔！'
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-ink/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      {/* Hidden quick pickers right inside modal */}
      <input
        ref={modalMvInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            onPickLocalMvFile(f);
            setExportKind('dual');
          }
          e.target.value = '';
        }}
      />
      <input
        ref={modalPrInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onPickPracticeFile(f);
          e.target.value = '';
        }}
      />

      <div className="w-full max-w-md bg-card border-[1.5px] border-line rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-2xl bg-butter flex items-center justify-center text-ink">
              <Film className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-ink">直接匯出 MP4 影片</h3>
              <p className="text-xs text-oatgray">免螢幕錄影！完整保留速度、片段與放大裁切</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-card2 flex items-center justify-center text-cocoa"
            aria-label="關閉"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* No practice video loaded yet */}
        {!practiceUrl ? (
          <div className="p-4 rounded-2xl bg-card2 border border-line text-center space-y-3">
            <p className="text-sm font-extrabold text-ink">請先挑選妳的練舞影片</p>
            <p className="text-xs text-oatgray">選好影片後，就能直接一鍵匯出調整好速度＆片段的 MP4！</p>
            <button
              onClick={() => modalPrInputRef.current?.click()}
              className="btn-butter px-4 py-2.5 text-xs font-extrabold inline-flex items-center gap-1.5"
            >
              <Upload className="w-4 h-4" />
              從相簿挑選我的練舞影片
            </button>
          </div>
        ) : status === 'recording' ? (
          <div className="space-y-4 py-2 text-center">
            <div className="w-14 h-14 mx-auto rounded-3xl bg-[#FDF6E3] border border-butter flex items-center justify-center text-2xl animate-pulse">
              🎬
            </div>
            <div className="space-y-1">
              <div className="text-sm font-extrabold text-ink">
                {exportKind === 'solo'
                  ? `正在合成我的練舞影片（${formatSpeedLabel(practiceSpeed)}）`
                  : `正在合成上下對比影片（MV ${formatSpeedLabel(mvSpeed)} / 我的 ${formatSpeedLabel(practiceSpeed)}）`}
              </div>
              <div className="text-xs text-oatgray font-mono">
                {elapsedSec.toFixed(1)}s / {totalSec.toFixed(1)}s · {progressPct}%
              </div>
              <p className="text-[11px] text-oatgray">請保持螢幕亮著，勿切換到其他 App</p>
            </div>
            <div className="w-full h-3 rounded-full bg-card2 overflow-hidden border border-line">
              <div
                className="h-full bg-caramel rounded-full transition-all duration-150"
                style={{ width: `${Math.max(4, progressPct)}%` }}
              />
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                onClick={() => handleRef.current?.stopEarly()}
                className="btn-butter py-2.5 text-xs font-extrabold flex items-center justify-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                錄到這裡並輸出
              </button>
              <button
                onClick={() => {
                  handleRef.current?.cancel();
                  setStatus('idle');
                }}
                className="btn-bobo py-2.5 text-xs font-bold"
              >
                取消
              </button>
            </div>
          </div>
        ) : status === 'done' && result ? (
          <div className="space-y-3">
            <div className="text-xs font-extrabold text-[#2D5A35] bg-[#E8F2E6] px-3 py-2 rounded-2xl text-center">
              🎉 影片合成完成！（{(result.blob.size / (1024 * 1024)).toFixed(2)} MB）
            </div>
            <div className="rounded-2xl overflow-hidden bg-espresso border border-line">
              <video
                src={result.previewUrl}
                controls
                playsInline
                className="w-full max-h-64 object-contain mx-auto"
              />
            </div>
            <button
              onClick={() => void handleSave(false)}
              className="btn-butter w-full py-3 text-sm font-extrabold flex items-center justify-center gap-2"
            >
              <Share2 className="w-4 h-4" />
              存進相簿 ／ 傳給 LINE 舞伴
            </button>
            <button
              onClick={() => void handleSave(true)}
              className="btn-bobo w-full py-2.5 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              直接下載檔案 ({result.fileName})
            </button>
            <button
              onClick={() => {
                if (result.previewUrl) URL.revokeObjectURL(result.previewUrl);
                setResult(null);
                setStatus('idle');
              }}
              className="w-full py-1.5 text-xs font-bold text-oatgray hover:text-ink"
            >
              ← 返回重新選擇匯出方式
            </button>
            {saveToast && (
              <p className="text-xs font-bold text-center text-cocoa bg-card2 py-1.5 px-3 rounded-xl">
                {saveToast}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-3.5">
            {status === 'error' && (
              <div className="p-3 rounded-2xl bg-[#FCECEB] border border-[#ECC3C0] text-xs font-bold text-cupred">
                ⚠️ {errorMsg}
              </div>
            )}

            {/* 2-Tab Export Mode Switcher */}
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-card2 text-xs font-extrabold">
              <button
                onClick={() => setExportKind('solo')}
                className={`py-2 rounded-xl transition ${
                  exportKind === 'solo' ? 'bg-caramel text-[#FFFDF9] shadow-sm' : 'text-cocoa'
                }`}
              >
                💃 只匯出我的影片
              </button>
              <button
                onClick={() => setExportKind('dual')}
                className={`py-2 rounded-xl transition ${
                  exportKind === 'dual' ? 'bg-butter text-ink shadow-sm' : 'text-cocoa'
                }`}
              >
                🎬 上下並排對比片
              </button>
            </div>

            {exportKind === 'solo' ? (
              /* ---------- TAB A: SOLO PRACTICE MP4 (Works even in YouTube Mode!) ---------- */
              <div className="space-y-3">
                <div className="p-3.5 rounded-2xl bg-[#FDF6E3] border border-[#EBD494] space-y-1.5 text-xs">
                  <div className="font-extrabold text-ink">
                    ✨ 直接輸出妳調整後的個人影片（免 MV 檔！）
                  </div>
                  <div className="flex items-center justify-between text-cocoa">
                    <span>匯出倍速</span>
                    <span className="font-mono font-extrabold text-ink">
                      {formatSpeedLabel(practiceSpeed)}
                      {practiceRecordedSpeed < 1
                        ? `（原 ${practiceRecordedSpeed}x 還原）`
                        : ''}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-cocoa">
                    <span>片段範圍</span>
                    <span className="font-mono font-bold text-ink">
                      {formatTimecode(practiceStartSec, false)} ~{' '}
                      {soloEndSec !== null ? formatTimecode(soloEndSec, false) : '結尾'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-cocoa">
                    <span>畫面效果</span>
                    <span className="font-bold text-ink">
                      {bottomCrop.zoom > 1 ? `放大 ${bottomCrop.zoom.toFixed(1)}x` : '原比例'}
                      {mirrorBottom ? ' · 鏡像' : ''}
                    </span>
                  </div>
                </div>

                {/* Clip vs Full */}
                {soloEndSec !== null && (
                  <div className="grid grid-cols-2 gap-2 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setRangeMode('clip')}
                      className={`p-2.5 rounded-2xl border text-left ${
                        rangeMode === 'clip'
                          ? 'bg-[#FDF6E3] border-butter text-ink'
                          : 'bg-card border-line text-oatgray'
                      }`}
                    >
                      <div>✂️ 僅匯出設定片段</div>
                      <div className="font-mono text-[11px] mt-0.5">
                        {formatTimecode(practiceStartSec, false)} ~ {formatTimecode(soloEndSec, false)}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRangeMode('full')}
                      className={`p-2.5 rounded-2xl border text-left ${
                        rangeMode === 'full'
                          ? 'bg-[#FDF6E3] border-butter text-ink'
                          : 'bg-card border-line text-oatgray'
                      }`}
                    >
                      <div>🎬 從起點到結尾</div>
                      <div className="font-mono text-[11px] mt-0.5">隨時可按完成</div>
                    </button>
                  </div>
                )}

                {/* Audio & Grid toggles */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSoloAudio((v) => !v)}
                    className={`py-2 px-3 rounded-2xl border text-xs font-extrabold flex items-center justify-center gap-1.5 ${
                      soloAudio
                        ? 'bg-card border-caramel text-ink'
                        : 'bg-card2 border-line text-oatgray'
                    }`}
                  >
                    {soloAudio ? <Volume2 className="w-3.5 h-3.5 text-caramel" /> : <VolumeX className="w-3.5 h-3.5" />}
                    {soloAudio ? '保留原音' : '靜音輸出'}
                  </button>
                  <label className="py-2 px-3 rounded-2xl bg-card2 border border-line text-xs font-bold text-ink flex items-center justify-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeGrid}
                      onChange={(e) => setIncludeGrid(e.target.checked)}
                      className="w-4 h-4 accent-[#C48E63]"
                    />
                    保留對齊格線
                  </label>
                </div>

                <button
                  onClick={() => void handleStartSoloExport()}
                  className="btn-quokka w-full py-3 text-sm font-extrabold flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  立即合成並下載我的影片 (MP4)
                </button>
              </div>
            ) : !localMvUrl ? (
              /* ---------- TAB B-1: DUAL COMPARISON — Desktop Zero-Download Capture OR iPhone Quick 20s MV Clip ---------- */
              <div className="space-y-3">
                {canTabCapture && (
                  <div className="p-3.5 rounded-2xl bg-[#FDF6E3] border border-[#EBD494] space-y-2">
                    <div className="text-xs font-extrabold text-ink flex items-center gap-1.5">
                      <Monitor className="w-4 h-4 text-caramel" />
                      電腦版專屬：免下載 MV 一鍵直出！
                    </div>
                    <p className="text-[11px] text-cocoa leading-relaxed">
                      自動只擷取上下兩個影片框（不含按鈕與網址列）＋ YouTube 音樂，播到妳設的結束時間就自動下載！
                    </p>
                    <button
                      onClick={onStartTabRegionCapture}
                      className="btn-butter w-full py-2.5 px-3 text-xs font-extrabold flex items-center justify-center gap-1.5"
                    >
                      <Monitor className="w-4 h-4" />
                      🖥️ 免載 MV！一鍵錄製並排對比影片
                    </button>
                  </div>
                )}

                <div className="p-3.5 rounded-2xl bg-card2 border border-line text-xs text-cocoa leading-relaxed space-y-1.5">
                  <div className="font-extrabold text-ink">
                    📱 iPhone 省空間最快法（不用下載整首 MV！）
                  </div>
                  <p>
                    打開手機 YouTube App 只錄要練的<strong> 20 秒副歌</strong>（才約 8 MB），點下面選進來就能直接沿用全部起點、倍速與放大裁切合成 MP4，傳去 LINE 後刪掉就 0 空間！
                  </p>
                  {!canTabCapture && (
                    <p className="text-[11px] text-oatgray">
                      💡 小提醒：用<strong>電腦 Chrome</strong> 開同一個網址，還能免載 MV 一鍵直出對比影片！
                    </p>
                  )}
                </div>

                <button
                  onClick={() => modalMvInputRef.current?.click()}
                  className={
                    canTabCapture
                      ? 'btn-bobo w-full py-2.5 px-4 text-xs font-extrabold flex items-center justify-center gap-2'
                      : 'btn-butter w-full py-3 px-4 text-sm font-extrabold flex items-center justify-center gap-2'
                  }
                >
                  <Upload className="w-4 h-4" />
                  📂 選 20 秒 MV 片段 ➜ 立即合成上下對比 MP4
                </button>

                <button
                  onClick={() => {
                    onClose();
                    onEnterCleanMode();
                  }}
                  className="btn-bobo w-full py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 text-cocoa"
                >
                  <Video className="w-3.5 h-3.5" />
                  或改用「純淨錄影模式」搭配 iPhone 螢幕錄影
                </button>
              </div>
            ) : (
              /* ---------- TAB B-2: DUAL COMPARISON MP4 READY ---------- */
              <div className="space-y-3">
                <div className="p-3.5 rounded-2xl bg-card2 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-cocoa font-bold">目前對齊設定</span>
                    <span className="font-mono font-extrabold text-ink">
                      {layout === 'vertical' ? '上下 720×1280' : '左右 1280×720'} · MV{' '}
                      {formatSpeedLabel(mvSpeed)} / 我的 {formatSpeedLabel(practiceSpeed)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-cocoa font-bold">片段區間 / 構圖</span>
                    <span className="font-mono font-bold text-cocoa">
                      {formatTimecode(effectiveStartMvSec, false)} ~{' '}
                      {effectiveEndMvSec !== null ? formatTimecode(effectiveEndMvSec, false) : '結尾'}
                      {topCrop.zoom > 1 || bottomCrop.zoom > 1 ? ' · 含裁切放大' : ''}
                    </span>
                  </div>
                </div>

                {/* Segment Choice */}
                <div className="grid grid-cols-2 gap-2 text-xs font-bold">
                  <button
                    type="button"
                    disabled={!hasDualClipRange}
                    onClick={() => setRangeMode('clip')}
                    className={`p-2.5 rounded-2xl border text-left transition ${
                      rangeMode === 'clip' && hasDualClipRange
                        ? 'bg-[#FDF6E3] border-butter text-ink'
                        : 'bg-card border-line text-oatgray'
                    } disabled:opacity-45`}
                  >
                    <div>✂️ 僅匯出設定片段</div>
                    <div className="font-mono text-[11px] mt-0.5">
                      {hasDualClipRange && effectiveEndMvSec !== null
                        ? `${formatTimecode(effectiveStartMvSec, false)} ~ ${formatTimecode(effectiveEndMvSec, false)}`
                        : '尚未設定結束時間'}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRangeMode('full')}
                    className={`p-2.5 rounded-2xl border text-left transition ${
                      rangeMode === 'full' || !hasDualClipRange
                        ? 'bg-[#FDF6E3] border-butter text-ink'
                        : 'bg-card border-line text-oatgray'
                    }`}
                  >
                    <div>🎬 從起點播到結尾</div>
                    <div className="font-mono text-[11px] mt-0.5">
                      從 MV {formatTimecode(mvStartSec, false)} 開始
                    </div>
                  </button>
                </div>

                {/* Audio track choice */}
                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-cocoa">成品影片聲音來源</label>
                  <div className="grid grid-cols-4 gap-1.5 text-xs font-bold">
                    {(
                      [
                        ['mv', '只播 MV'],
                        ['practice', '只播練習'],
                        ['both', '雙聲混合'],
                        ['mute', '靜音'],
                      ] as const
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setExportAudio(m)}
                        className={`py-2 rounded-xl border transition ${
                          exportAudio === m
                            ? 'bg-butter border-[#DFB64E] text-ink'
                            : 'bg-card border-line text-cocoa'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center justify-between p-2.5 rounded-2xl bg-card2 text-xs font-bold text-ink cursor-pointer">
                  <span>在成品上保留九宮格對齊中線</span>
                  <input
                    type="checkbox"
                    checked={includeGrid}
                    onChange={(e) => setIncludeGrid(e.target.checked)}
                    className="w-4 h-4 accent-[#C48E63]"
                  />
                </label>

                <button
                  onClick={() => void handleStartDualExport()}
                  className="btn-butter w-full py-3 text-sm font-extrabold flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  開始合成上下並排對比 MP4
                </button>

                <div className="flex items-center justify-between text-[11px] font-bold text-oatgray px-1">
                  <button
                    onClick={() => modalMvInputRef.current?.click()}
                    className="underline hover:text-ink"
                  >
                    更換本機 MV 檔
                  </button>
                  <button
                    onClick={() => {
                      onClose();
                      onEnterCleanMode();
                    }}
                    className="underline hover:text-ink"
                  >
                    改用純淨錄影模式
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
