import React, { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  CloudOff,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  History,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DanceWorkspaceState } from '../types/dance';
import {
  bindPasscodeVault,
  clearSavedVault,
  exportWorkspaceBackupJson,
  HistorySnapshot,
  loadHistorySnapshots,
  parseWorkspaceBackupJson,
} from '../services/cloudSync';
import {
  CachedVideoSummary,
  formatBytes,
  getCachedVideoSummary,
} from '../services/videoCache';

interface CloudSyncModalProps {
  open: boolean;
  onClose: () => void;
  workspace: DanceWorkspaceState;
  vaultSeal: string | null;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'pending';
  onVaultBound: (vaultKey: string, seal: string, remoteState: DanceWorkspaceState | null) => void;
  onVaultUnbound: () => void;
  onManualSyncNow: () => Promise<void>;
  onRestoreWorkspace: (ws: DanceWorkspaceState, label: string) => void;
  lowStorageMode: boolean;
  onToggleLowStorageMode: (enabled: boolean) => Promise<void>;
  onClearVideoCache: () => Promise<void>;
}

export const CloudSyncModal: React.FC<CloudSyncModalProps> = ({
  open,
  onClose,
  workspace,
  vaultSeal,
  syncStatus,
  onVaultBound,
  onVaultUnbound,
  onManualSyncNow,
  onRestoreWorkspace,
  lowStorageMode,
  onToggleLowStorageMode,
  onClearVideoCache,
}) => {
  const [passcode, setPasscode] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [snapshots, setSnapshots] = useState<HistorySnapshot[]>([]);
  const [videoSummary, setVideoSummary] = useState<CachedVideoSummary>({
    count: 0,
    totalBytes: 0,
    items: [],
  });
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setMsg('');
      void loadHistorySnapshots().then(setSnapshots);
      void getCachedVideoSummary().then(setVideoSummary);
    }
  }, [open]);

  if (!open) return null;

  const handleBind = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passcode.trim().length < 3) {
      setMsg('通關密語請至少輸入 3 個字元');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const res = await bindPasscodeVault(passcode);
      setPasscode('');
      onVaultBound(res.vaultKey, res.seal, res.remoteState);
      setMsg(
        res.remoteState
          ? `已連線雲端保險箱 ${res.seal}，並自動合併既有的練舞歌單與筆記！`
          : `已建立雲端保險箱 ${res.seal}！在 Safari 與「加入主畫面」輸入同一組密語就會自動同步。`
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '同步設定失敗');
    } finally {
      setBusy(false);
    }
  };

  const handleUnbind = () => {
    clearSavedVault();
    onVaultUnbound();
    setMsg('已中斷雲端同步，資料仍安全保留在本機。');
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = parseWorkspaceBackupJson(txt);
      if (!parsed) {
        setMsg('備份檔格式不正確，請選擇 bobo-dance 匯出的 .json 檔案');
        return;
      }
      onRestoreWorkspace(parsed, 'JSON 備份檔');
      setMsg(`已成功匯入 ${parsed.songs.length} 首練舞歌單與筆記！`);
    } catch {
      setMsg('讀取備份檔失敗');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-ink/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-md bg-card border-[1.5px] border-line rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-2xl bg-butter flex items-center justify-center text-ink">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-ink">跨瀏覽器雲端同步＆備份</h3>
              <p className="text-xs text-oatgray">iPhone Safari ↔ 主畫面 App 歌單筆記自動互通</p>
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

        {/* Vault Binding Section */}
        {vaultSeal ? (
          <div className="p-3.5 rounded-2xl bg-[#FDF6E3] border border-butter space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-bold text-cocoa">已連結雲端印記</div>
                <div className="text-base font-extrabold text-ink font-mono">{vaultSeal}</div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-extrabold ${
                  syncStatus === 'synced'
                    ? 'bg-[#E6F0E4] text-[#2D5A35]'
                    : syncStatus === 'pending'
                      ? 'bg-[#FCECEB] text-cupred'
                      : 'bg-card2 text-cocoa'
                }`}
              >
                {syncStatus === 'synced'
                  ? '✓ 已同步'
                  : syncStatus === 'syncing'
                    ? '同步中...'
                    : syncStatus === 'pending'
                      ? '待同步（已存本機）'
                      : '就緒'}
              </span>
            </div>
            <p className="text-xs text-cocoa leading-relaxed">
              確認 Safari 與主畫面 App 顯示相同的印記 <strong>{vaultSeal}</strong>，即代表連上同一個空間（僅同步歌單、對齊秒數與筆記，影片絕不上傳）。
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => void onManualSyncNow()}
                disabled={syncStatus === 'syncing'}
                className="btn-butter py-2.5 text-xs font-extrabold flex items-center justify-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                立即雲端同步
              </button>
              <button
                onClick={handleUnbind}
                className="btn-bobo py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 text-cocoa"
              >
                <CloudOff className="w-3.5 h-3.5" />
                解除連結
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleBind} className="p-3.5 rounded-2xl bg-card2 border border-line space-y-2.5">
            <div className="text-xs font-extrabold text-ink">
              設定一組自訂同步密語（在 Safari 和主畫面 App 輸入同一組即可自動同步）
            </div>
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <input
                  type={showPass ? 'text' : 'password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="輸入專屬同步密語（至少 3 字）"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="cream-input w-full px-3 py-2.5 pr-10 text-xs font-bold"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-oatgray"
                  aria-label="顯示或隱藏密語"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="btn-quokka px-4 py-2.5 text-xs font-extrabold shrink-0"
              >
                {busy ? '連線中' : '啟用同步'}
              </button>
            </div>
          </form>
        )}

        {msg && (
          <div className="p-2.5 rounded-xl bg-[#E8F2E6] text-xs font-bold text-[#2D5A35]">
            {msg}
          </div>
        )}

        {/* On-Device Cached Videos Storage Manager */}
        <div className="space-y-2 pt-1 border-t border-line">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-cocoa">
              <HardDrive className="w-3.5 h-3.5" />
              手機本機暫存影片管理
            </div>
            <span className="text-[11px] font-mono font-bold text-oatgray">
              {videoSummary.count} 支 · {formatBytes(videoSummary.totalBytes)}
            </span>
          </div>

          <label className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-[#FDF6E3] border border-[#EBD494] text-xs font-extrabold text-ink cursor-pointer">
            <div>
              <div>🪶 省空間模式（低容量手機推薦）</div>
              <div className="text-[11px] font-normal text-cocoa mt-0.5">
                開啟後不複製影片進瀏覽器快取，徹底省下手機空間
              </div>
            </div>
            <input
              type="checkbox"
              checked={lowStorageMode}
              onChange={async (e) => {
                const next = e.target.checked;
                await onToggleLowStorageMode(next);
                if (next) setVideoSummary({ count: 0, totalBytes: 0, items: [] });
              }}
              className="w-5 h-5 accent-[#C48E63] shrink-0"
            />
          </label>

          <button
            disabled={videoSummary.count === 0}
            onClick={async () => {
              await onClearVideoCache();
              setVideoSummary({ count: 0, totalBytes: 0, items: [] });
              setMsg('🧹 已清除所有本機暫存影片並釋放手機空間！');
            }}
            className="btn-bobo w-full py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 text-cocoa"
          >
            <Trash2 className="w-3.5 h-3.5 text-cupred" />
            🧹 清除本機暫存影片（釋放 {formatBytes(videoSummary.totalBytes)}）
          </button>
        </div>

        {/* Local Backup & JSON Export/Import */}
        <div className="space-y-2 pt-1 border-t border-line">
          <div className="text-xs font-extrabold text-cocoa">本機備份檔 (.json)</div>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => exportWorkspaceBackupJson(workspace)}
              className="btn-bobo py-2.5 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              下載 JSON 備份
            </button>
            <button
              onClick={() => fileRef.current?.click()}
              className="btn-bobo py-2.5 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              匯入 JSON 備份
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportJson}
              className="hidden"
            />
          </div>
        </div>

        {/* Rolling IndexedDB History Snapshots Rescue */}
        <div className="space-y-2 pt-1 border-t border-line">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-cocoa">
            <History className="w-3.5 h-3.5" />
            🛟 本機歷史快照救援（最近 {snapshots.length} 份）
          </div>
          {snapshots.length === 0 ? (
            <p className="text-xs text-oatgray">編輯歌單或筆記後，會自動在手機 IndexedDB 保留歷史快照。</p>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {snapshots.map((snap) => (
                <div
                  key={snap.savedAt}
                  className="flex items-center justify-between px-3 py-2 rounded-xl bg-card2 text-xs"
                >
                  <div>
                    <div className="font-bold text-ink">
                      {new Date(snap.savedAt).toLocaleString('zh-TW', {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                    <div className="text-[11px] text-oatgray">
                      {snap.songCount} 首歌 · {snap.noteCount} 則筆記
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      onRestoreWorkspace(snap.state, '歷史快照');
                      setMsg('已從本機歷史快照還原！');
                    }}
                    className="px-2.5 py-1 rounded-xl bg-card border border-line font-extrabold text-ink"
                  >
                    還原
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
