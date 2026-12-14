import React, { useState } from 'react';
import { Music, Plus, Trash2, X } from 'lucide-react';
import { SongPreset } from '../types/dance';
import { formatTimecode } from '../utils/youtube';

interface SongLibraryModalProps {
  open: boolean;
  onClose: () => void;
  songs: SongPreset[];
  activeSongId: string;
  onSelectSong: (id: string) => void;
  onCreateSong: (title: string) => void;
  onDeleteSong: (id: string) => void;
}

export const SongLibraryModal: React.FC<SongLibraryModalProps> = ({
  open,
  onClose,
  songs,
  activeSongId,
  onSelectSong,
  onCreateSong,
  onDeleteSong,
}) => {
  const [newTitle, setNewTitle] = useState('');

  if (!open) return null;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim() || `新練舞曲目 ${songs.length + 1}`;
    onCreateSong(title);
    setNewTitle('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-ink/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-md bg-card border-[1.5px] border-line rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[85vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-2xl bg-butter flex items-center justify-center text-ink">
              <Music className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-ink">我的練舞歌單</h3>
              <p className="text-xs text-oatgray">記住每首歌的 MV、對齊秒數與落差筆記</p>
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

        <form onSubmit={handleAdd} className="flex items-center gap-2">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="輸入新歌名稱（例：Supernova 副歌）"
            className="cream-input flex-1 px-3.5 py-2.5 text-xs font-bold"
          />
          <button
            type="submit"
            className="btn-butter px-3.5 py-2.5 text-xs font-extrabold flex items-center gap-1 shrink-0"
          >
            <Plus className="w-4 h-4" />
            新增
          </button>
        </form>

        <div className="space-y-2">
          {songs.map((song) => {
            const isActive = song.id === activeSongId;
            return (
              <div
                key={song.id}
                className={`p-3 rounded-2xl border flex items-center justify-between gap-2 transition ${
                  isActive
                    ? 'bg-[#FDF6E3] border-butter'
                    : 'bg-card2 border-transparent hover:border-line'
                }`}
              >
                <button
                  onClick={() => {
                    onSelectSong(song.id);
                    onClose();
                  }}
                  className="flex-1 text-left min-w-0"
                >
                  <div className="text-sm font-extrabold text-ink truncate">
                    {isActive ? '🧸 ' : ''}
                    {song.title}
                  </div>
                  <div className="text-[11px] text-oatgray flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                    <span>{song.sourceMode === 'youtube' ? '▶ YouTube' : '🎬 本機 MV'}</span>
                    <span className="font-mono">
                      起點 {formatTimecode(song.mvStartSec ?? 0, false)} ↔{' '}
                      {formatTimecode(song.practiceStartSec ?? 0, false)}
                    </span>
                    <span>{song.notes.length} 則筆記</span>
                  </div>
                </button>
                {songs.length > 1 && (
                  <button
                    onClick={() => onDeleteSong(song.id)}
                    className="w-8 h-8 rounded-xl bg-card border border-line flex items-center justify-center text-oatgray hover:text-cupred shrink-0"
                    title="刪除歌單"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
