export type SourceMode = 'local' | 'youtube';
export type LayoutMode = 'vertical' | 'horizontal';
export type FitMode = 'contain' | 'cover';
export type AudioMode = 'mv' | 'practice' | 'both' | 'mute';

export const SPEED_OPTIONS = [0.5, 0.75, 0.8, 0.85, 0.9, 1] as const;
export const YT_SPEED_BUTTONS = [0.5, 0.75, 1, 1.25] as const;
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
   * Independent start points (in seconds) for each video where the matching beat begins.
   * Backward-compatible with legacy `offsetSec` (= practiceStartSec - mvStartSec).
   */
  mvStartSec: number;
  practiceStartSec: number;
  /** Legacy field preserved for lossless backward compatibility */
  offsetSec: number;
  /** Legacy field preserved for lossless backward compatibility */
  speed: number;
  /** Independent playback speeds so user can ALWAYS adjust practice video speed (0.25x ~ 1.5x) */
  mvSpeed: number;
  practiceSpeed: number;
  /** When true, selecting a common speed updates both MV & Practice together */
  syncSpeeds: boolean;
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
  mvStartSec?: number;
  practiceStartSec?: number;
  offsetSec: number;
  speed: number;
  mvSpeed?: number;
  practiceSpeed?: number;
  syncSpeeds?: boolean;
  loopA: number | null;
  loopB: number | null;
  loopEnabled: boolean;
  mirrorTop: boolean;
  mirrorBottom: boolean;
  notes: DanceNote[];
  sharedAt: number;
}
