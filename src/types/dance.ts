export type SourceMode = 'local' | 'youtube';
export type LayoutMode = 'vertical' | 'horizontal';
export type FitMode = 'contain' | 'cover';
export type AudioMode = 'mv' | 'practice' | 'both' | 'mute';

export const SPEED_OPTIONS = [0.5, 0.75, 0.8, 0.85, 0.9, 1] as const;
export const RECORDED_SPEED_OPTIONS = [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.5] as const;
export const YT_SPEED_BUTTONS = [0.5, 0.75, 1, 1.25] as const;
export type SpeedOption = (typeof SPEED_OPTIONS)[number];

export interface VideoCrop {
  /** 1.0 ~ 3.0 magnification */
  zoom: number;
  /** Horizontal shift in percentage of viewport width (-100 ~ 100) */
  panX: number;
  /** Vertical shift in percentage of viewport height (-100 ~ 100) */
  panY: number;
}

export const DEFAULT_CROP: VideoCrop = { zoom: 1, panX: 0, panY: 0 };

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
  mvStartSec: number;
  mvEndSec: number | null;
  practiceStartSec: number;
  practiceEndSec: number | null;
  offsetSec: number;
  speed: number;
  mvSpeed: number;
  practiceSpeed: number;
  /**
   * Speed at which the user originally filmed their practice video (e.g. 0.8, 0.85, 0.9 in dance class).
   * When set to 0.85 and MV plays at 1.0x, practice automatically plays at 1.0 / 0.85 ≈ 1.18x!
   */
  practiceRecordedSpeed: number;
  syncSpeeds: boolean;
  topCrop: VideoCrop;
  bottomCrop: VideoCrop;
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
  mvEndSec?: number | null;
  practiceStartSec?: number;
  practiceEndSec?: number | null;
  offsetSec: number;
  speed: number;
  mvSpeed?: number;
  practiceSpeed?: number;
  practiceRecordedSpeed?: number;
  syncSpeeds?: boolean;
  topCrop?: VideoCrop;
  bottomCrop?: VideoCrop;
  loopA: number | null;
  loopB: number | null;
  loopEnabled: boolean;
  mirrorTop: boolean;
  mirrorBottom: boolean;
  notes: DanceNote[];
  sharedAt: number;
}
