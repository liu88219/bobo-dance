import React, { useEffect, useRef, useState } from 'react';
import { Download, Film, Share2, Square, Video, X } from 'lucide-react';
import { AudioMode, FitMode, LayoutMode, SourceMode, VideoCrop } from '../types/dance';
import {
  ExportComparisonHandle,
  shareOrDownloadVideo,
  startComparisonExport,
} from '../services/videoExporter';
import { computeEffectiveEndMvSec, formatSpeedLabel, formatTimecode } from '../utils/youtube';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  sourceMode: SourceMode;
  localMvUrl: string | null;
  practiceUrl: string | null;
  mvDuration: number;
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
  onSwitchToLocalMode: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  sourceMode,
  localMvUrl,
  practiceUrl,
  mvDuration,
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
  onSwitchToLocalMode,
}) => {
  const effectiveEndSec = computeEffectiveEndMvSec(
    mvStartSec,
    mvEndSec ?? loopB,
    practiceStartSec,
    practiceEndSec,
    mvSpeed,
    practiceSpeed
  );
  const effectiveStartSec = mvStartSec > 0 ? mvStartSec : loopA ?? 0;
  const hasClipRange = effectiveEndSec !== null && effectiveEndSec > effectiveStartSec + 0.5;
  const [rangeMode, setRangeMode] = useState<'clip' | 'full'>(hasClipRange ? 'clip' : 'full');
  const [exportAudio, setExportAudio] = useState<AudioMode>(audioMode);
  const [includeGrid, setIncludeGrid] = useState(showGrid);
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

  useEffect(() => {
    if (open) {
      setRangeMode(hasClipRange ? 'clip' : 'full');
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

  const canSynthesize = sourceMode === 'local' && Boolean(localMvUrl) && Boolean(practiceUrl);

  const handleStartExport = async () => {
    if (!localMvUrl || !practiceUrl) return;
    setStatus('recording');
    setProgressPct(0);
    setErrorMsg('');
    setSaveToast('');

    const startMvSec =
      rangeMode === 'clip' && hasClipRange
        ? effectiveStartSec
        : Math.max(0, mvStartSec > 0 ? mvStartSec : currentMvTime);
    const endMvSec =
      rangeMode === 'clip' && hasClipRange && effectiveEndSec !== null
        ? effectiveEndSec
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

  const handleStopEarly = () => {
    handleRef.current?.stopEarly();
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
        ? '已開啟分享選單（可選「儲存影片」或直接傳給 LINE 舞伴）'
        : '已下載對比影片檔！'
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-ink/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-md bg-card border-[1.5px] border-line rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-2xl bg-butter flex items-center justify-center text-ink">
              <Film className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-ink">下載上下對比影片</h3>
              <p className="text-xs text-oatgray">合成一支完整影片傳給舞伴一起看</p>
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

        {/* Case 1: YouTube Mode — Honest explanation + 2 instant paths */}
        {sourceMode === 'youtube' ? (
          <div className="space-y-3">
            <div className="p-3.5 rounded-2xl bg-card2 border border-line text-xs text-cocoa leading-relaxed space-y-1.5">
              <p className="font-extrabold text-ink">💡 YouTube 網址模式匯出說明</p>
              <p>
                因瀏覽器跨網域安全規範，網頁無法直接擷取 YouTube 播放器內的畫面輸出檔案。
                妳有兩種超簡單的做法可以分享給大家看：
              </p>
            </div>

            <button
              onClick={() => {
                onClose();
                onEnterCleanMode();
              }}
              className="btn-butter w-full py-3 px-4 text-sm font-extrabold flex items-center justify-center gap-2"
            >
              <Video className="w-4 h-4" />
              方法 1：開啟「純淨錄影模式」＋ iPhone 螢幕錄影
            </button>

            <button
              onClick={() => {
                onClose();
                onSwitchToLocalMode();
              }}
              className="btn-bobo w-full py-3 px-4 text-xs font-bold flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              方法 2：改用「本機 MV 模式」直接一鍵合成下載 MP4
            </button>
          </div>
        ) : !canSynthesize ? (
          <div className="p-4 rounded-2xl bg-card2 border border-line text-center space-y-2">
            <p className="text-sm font-bold text-ink">請先載入「上方本機 MV」與「下方練習影片」</p>
            <p className="text-xs text-oatgray">兩支影片都就緒後，就能一鍵合成並排對比 MP4 下載！</p>
          </div>
        ) : status === 'idle' || status === 'error' ? (
          <div className="space-y-3.5">
            {status === 'error' && (
              <div className="p-3 rounded-2xl bg-[#FCECEB] border border-[#ECC3C0] text-xs font-bold text-cupred">
                ⚠️ {errorMsg}
              </div>
            )}

            <div className="p-3.5 rounded-2xl bg-card2 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-cocoa font-bold">目前對齊設定</span>
                <span className="font-mono font-extrabold text-ink">
                  {layout === 'vertical' ? '上下 720×1280' : '左右 1280×720'} · MV{' '}
                  {formatSpeedLabel(mvSpeed)} / 我的 {formatSpeedLabel(practiceSpeed)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-cocoa font-bold">片段區間 / 鏡像</span>
                <span className="font-mono font-bold text-cocoa">
                  {formatTimecode(effectiveStartSec, false)} ~{' '}
                  {effectiveEndSec !== null ? formatTimecode(effectiveEndSec, false) : '結尾'} ·{' '}
                  {mirrorTop ? 'MV鏡像 ' : ''}
                  {mirrorBottom ? '練習鏡像' : !mirrorTop ? '無鏡像' : ''}
                </span>
              </div>
            </div>

            {/* Segment Choice */}
            <div className="space-y-1.5">
              <label className="text-xs font-extrabold text-cocoa">匯出片段範圍</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!hasClipRange}
                  onClick={() => setRangeMode('clip')}
                  className={`p-2.5 rounded-2xl border text-left text-xs font-bold transition ${
                    rangeMode === 'clip' && hasClipRange
                      ? 'bg-[#FDF6E3] border-butter text-ink'
                      : 'bg-card border-line text-oatgray'
                  } disabled:opacity-45`}
                >
                  <div>✂️ 僅匯出設定片段</div>
                  <div className="font-mono text-[11px] mt-0.5">
                    {hasClipRange && effectiveEndSec !== null
                      ? `${formatTimecode(effectiveStartSec, false)} ~ ${formatTimecode(effectiveEndSec, false)}`
                      : '尚未設定結束時間'}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setRangeMode('full')}
                  className={`p-2.5 rounded-2xl border text-left text-xs font-bold transition ${
                    rangeMode === 'full' || !hasClipRange
                      ? 'bg-[#FDF6E3] border-butter text-ink'
                      : 'bg-card border-line text-oatgray'
                  }`}
                >
                  <div>🎬 從起點播到結尾</div>
                  <div className="font-mono text-[11px] mt-0.5">
                    從 MV {formatTimecode(mvStartSec, false)} 開始（隨時可停）
                  </div>
                </button>
              </div>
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
              onClick={handleStartExport}
              className="btn-butter w-full py-3 text-sm font-extrabold flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              開始合成並排對比影片（MV {formatSpeedLabel(mvSpeed)} / 我的{' '}
              {formatSpeedLabel(practiceSpeed)}）
            </button>

            <button
              onClick={() => {
                onClose();
                onEnterCleanMode();
              }}
              className="w-full py-2 text-xs font-bold text-oatgray hover:text-ink transition"
            >
              或點此改用「🎬 純淨錄影模式」搭配螢幕錄影
            </button>
          </div>
        ) : status === 'recording' ? (
          <div className="space-y-4 py-2 text-center">
            <div className="w-14 h-14 mx-auto rounded-3xl bg-[#FDF6E3] border border-butter flex items-center justify-center text-2xl animate-pulse">
              🎬
            </div>
            <div className="space-y-1">
              <div className="text-sm font-extrabold text-ink">
                正在即時合成對比影片（MV {formatSpeedLabel(mvSpeed)} / 我的{' '}
                {formatSpeedLabel(practiceSpeed)}）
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
                onClick={handleStopEarly}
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
        ) : (
          <div className="space-y-3">
            <div className="text-xs font-extrabold text-[#2D5A35] bg-[#E8F2E6] px-3 py-2 rounded-2xl text-center">
              🎉 對比影片合成完成！（{((result?.blob.size || 0) / (1024 * 1024)).toFixed(2)} MB）
            </div>
            {result && (
              <div className="rounded-2xl overflow-hidden bg-espresso border border-line">
                <video
                  src={result.previewUrl}
                  controls
                  playsInline
                  className="w-full max-h-64 object-contain mx-auto"
                />
              </div>
            )}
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
              直接下載檔案 ({result?.fileName})
            </button>
            {saveToast && (
              <p className="text-xs font-bold text-center text-cocoa bg-card2 py-1.5 px-3 rounded-xl">
                {saveToast}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
