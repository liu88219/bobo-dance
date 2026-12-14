export type SourceMode = 'local' | 'youtube';
export type LayoutMode = 'vertical' | 'horizontal';
export type FitMode = 'contain' | 'cover';
export type AudioMode = 'mv' | 'practice' | 'both' | 'mute';

export const SPEED_OPTIONS = [0.5, 0.75, 0.8, 0.85, 0.9, 1] as const;
export type SpeedOption = (typeof SPEED_OPTIONS)[number];

export interface DanceNote {
  id: string;
  mvTimeSec: number;
  text: string;
  createdAt: number;
}

export interface SongPreset {
  id: string;
  title: string;
  sourceMode: SourceMode;
  youtubeUrl: string;
  youtubeId: string;
  /**
   * practiceTime = mvTime + offsetSec
   * Example: MV starts at 12.40s, practice video starts at 4.10s => offsetSec = -8.30
   */
  offsetSec: number;
  speed: number;
  loopA: number | null;
  loopB: number | null;
  loopEnabled: boolean;
  mirrorTop: boolean;
  mirrorBottom: boolean;
  fitMode: FitMode;
  audioMode: AudioMode;
  splitRatio: number; // 0.30 ~ 0.70, default 0.50
  showGrid: boolean;
  practiceFileName?: string;
  localMvFileName?: string;
  notes: DanceNote[];
  updatedAt: number;
}

export interface DanceWorkspaceState {
  songs: SongPreset[];
  activeSongId: string;
  deletedSongIds: Record<string, number>;
  updatedAt: number;
  isUneditedDefault?: boolean;
}

export interface SharedSongPayload {
  version: 1;
  title: string;
  sourceMode: SourceMode;
  youtubeUrl: string;
  youtubeId: string;
  offsetSec: number;
  speed: number;
  loopA: number | null;
  loopB: number | null;
  loopEnabled: boolean;
  mirrorTop: boolean;
  mirrorBottom: boolean;
  notes: DanceNote[];
  sharedAt: number;
}
