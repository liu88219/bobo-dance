import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Link2, Share2, Users, X } from 'lucide-react';
import { SongPreset } from '../types/dance';
import { createSongShareLink } from '../services/cloudSync';

interface ShareSongModalProps {
  open: boolean;
  onClose: () => void;
  song: SongPreset;
}

export const ShareSongModal: React.FC<ShareSongModalProps> = ({ open, onClose, song }) => {
  const [loading, setLoading] = useState(false);
  const [shareUrl, setShareUrl] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) {
      setShareUrl('');
      setQrDataUrl('');
      setCopied(false);
      setErrorMsg('');
      return;
    }

    let alive = true;
    const run = async () => {
      setLoading(true);
      setErrorMsg('');
      try {
        const res = await createSongShareLink(song);
        if (!alive) return;
        if (!res.ok) {
          setErrorMsg('目前網路無法寫入雲端，請確認網路連線後再試一次');
        }
        setShareUrl(res.url);
        const qr = await QRCode.toDataURL(res.url, {
          width: 240,
          margin: 2,
          color: { dark: '#2D251E', light: '#FAF8F3' },
        });
        if (alive) setQrDataUrl(qr);
      } catch {
        if (alive) setErrorMsg('產生分享連結時發生錯誤，請稍後重試');
      } finally {
        if (alive) setLoading(false);
      }
    };
    void run();

    return () => {
      alive = false;
    };
  }, [open, song]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // ignore
    }
  };

  const handleNativeShare = async () => {
    if (!shareUrl) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `bobo-dance 團練歌單：${song.title}`,
          text: `一起用 bobo-dance 對齊練《${song.title}》吧！（含 MV、段落標記與落差筆記）`,
          url: shareUrl,
        });
        return;
      } catch {
        // user cancelled or unavailable
      }
    }
    await handleCopy();
  };

  return (
    <div className="fixed inset-0 z-50 bg-ink/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-md bg-card border-[1.5px] border-line rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-2xl bg-butter flex items-center justify-center text-ink">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-ink">分享歌單＆筆記給舞伴</h3>
              <p className="text-xs text-oatgray">免安裝、點連結直接一起練同一首歌</p>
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

        <div className="p-3 rounded-2xl bg-card2 text-xs text-cocoa space-y-1">
          <div className="font-extrabold text-ink">🎵 分享內容：《{song.title}》</div>
          <div>
            • 包含：YouTube MV 連結、對齊秒數、A-B 副歌標記、{song.notes.length} 則落差筆記
          </div>
          <div>• 隱私保護：妳的本機練舞影片檔<strong>不會</strong>被上傳；舞伴打開後可挑自己的影片比對！</div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-xs font-bold text-oatgray animate-pulse">
            正在產生精簡分享連結與 QR Code...
          </div>
        ) : (
          <div className="space-y-3">
            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-[#FCECEB] text-xs font-bold text-cupred">
                ⚠️ {errorMsg}
              </div>
            )}

            {qrDataUrl && (
              <div className="flex flex-col items-center gap-2 p-4 rounded-2xl bg-stage/70 border border-line">
                <img
                  src={qrDataUrl}
                  alt="bobo-dance 分享 QR Code"
                  className="w-44 h-44 rounded-2xl border-2 border-card shadow-sm"
                />
                <span className="text-xs font-bold text-cocoa">讓舞伴掃碼就能直接打開這首歌</span>
              </div>
            )}

            {shareUrl && (
              <div className="flex items-center gap-2 p-2.5 rounded-2xl bg-card2 border border-line">
                <Link2 className="w-4 h-4 text-caramel shrink-0" />
                <input
                  readOnly
                  value={shareUrl}
                  className="flex-1 bg-transparent text-xs font-mono text-ink outline-none min-w-0"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  onClick={handleCopy}
                  className="px-3 py-1.5 rounded-xl bg-card border border-line text-xs font-extrabold text-ink flex items-center gap-1 shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-[#2D5A35]" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? '已複製' : '複製'}
                </button>
              </div>
            )}

            <button
              onClick={handleNativeShare}
              disabled={!shareUrl}
              className="btn-butter w-full py-3 text-sm font-extrabold flex items-center justify-center gap-2"
            >
              <Share2 className="w-4 h-4" />
              傳送給 LINE 群組 ／ 舞伴
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
