import { describe, expect, it } from 'vitest';
import {
  clampCrop,
  clampSpeed,
  computeEffectiveEndMvSec,
  computeNormalizedPracticeRate,
  computeOffsetFromAnchors,
  computePracticeTime,
  computeSmoothSyncAction,
  computeSyncedPracticeTime,
  extractYouTubeId,
  formatSpeedLabel,
  formatTimecode,
  resolveEffectiveRate,
} from './youtube';

describe('youtube & sync math helpers', () => {
  it('extracts YouTube IDs across watch, shorts, youtu.be, embed, music and raw IDs', () => {
    expect(extractYouTubeId('https://www.youtube.com/watch?v=phuiiNCxRMg&t=12s')).toBe('phuiiNCxRMg');
    expect(extractYouTubeId('https://youtu.be/phuiiNCxRMg?si=abc123')).toBe('phuiiNCxRMg');
    expect(extractYouTubeId('https://youtube.com/shorts/dQw4w9WgXcQ?feature=share')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeId('https://m.youtube.com/watch?v=9bZkp7q19f0')).toBe('9bZkp7q19f0');
    expect(extractYouTubeId('https://music.youtube.com/watch?v=9bZkp7q19f0')).toBe('9bZkp7q19f0');
    expect(extractYouTubeId('phuiiNCxRMg')).toBe('phuiiNCxRMg');
    expect(extractYouTubeId('not-a-valid-link')).toBeNull();
  });

  it('keeps fine decimal speeds in local mode and snaps safely in youtube mode', () => {
    expect(resolveEffectiveRate(0.8, 'local')).toBe(0.8);
    expect(resolveEffectiveRate(0.85, 'local')).toBe(0.85);
    expect(resolveEffectiveRate(0.9, 'local')).toBe(0.9);
    expect(resolveEffectiveRate(0.5, 'youtube')).toBe(0.5);
    expect(resolveEffectiveRate(0.75, 'youtube')).toBe(0.75);
    expect(resolveEffectiveRate(0.8, 'youtube')).toBe(0.75);
    expect(resolveEffectiveRate(0.9, 'youtube')).toBe(1);
    expect(clampSpeed(0.1)).toBe(0.25);
    expect(clampSpeed(2.5)).toBe(2);
    expect(clampSpeed(0.85)).toBe(0.85);
  });

  it('auto-normalizes practice videos filmed at 0.5/0.75/0.8/0.85/0.9 back to MV speed with high precision', () => {
    expect(computeNormalizedPracticeRate(1.0, 0.8)).toBe(1.25);
    expect(computeNormalizedPracticeRate(1.0, 0.85)).toBeCloseTo(1.1765, 4);
    expect(formatSpeedLabel(computeNormalizedPracticeRate(1.0, 0.85))).toBe('1.18x');
    expect(computeNormalizedPracticeRate(1.0, 0.9)).toBeCloseTo(1.1111, 4);
    expect(computeNormalizedPracticeRate(1.0, 0.75)).toBeCloseTo(1.3333, 4);
    expect(computeNormalizedPracticeRate(1.0, 0.5)).toBe(2);
    expect(computeNormalizedPracticeRate(0.75, 0.85)).toBeCloseTo(0.8824, 4);
    expect(computeNormalizedPracticeRate(1.0, 1.0)).toBe(1);
  });

  it('uses smooth PLL rate nudging before ever falling back to a hard seek', () => {
    // Within deadband -> pure nominal rate, no stutter
    expect(computeSmoothSyncAction(10.1, 10.0, 1.25, true)).toEqual({ action: 'none', rate: 1.25 });
    // Moderate drift ahead -> gentle 4% slowdown, NO hard seek!
    const slow = computeSmoothSyncAction(10.4, 10.0, 1.25, true);
    expect(slow.action).toBe('nudge');
    expect(slow.rate).toBeLessThan(1.25);
    // Moderate drift behind -> gentle 4% speedup, NO hard seek!
    const fast = computeSmoothSyncAction(9.6, 10.0, 1.25, true);
    expect(fast.action).toBe('nudge');
    expect(fast.rate).toBeGreaterThan(1.25);
    // Large jump (e.g. user scrubbed YouTube) -> seek
    expect(computeSmoothSyncAction(12.0, 10.0, 1.25, true)).toEqual({ action: 'seek', rate: 1.25 });
  });

  it('computes effective MV end time from MV end and/or Practice end cleanly', () => {
    // Only MV end set
    expect(computeEffectiveEndMvSec(10, 35, 2, null, 1, 1)).toBe(35);
    // Only Practice end set (recorded at 0.8x => practice plays at 1.25x, 25s of practice = 20s of MV => 10 + 20 = 30)
    expect(computeEffectiveEndMvSec(10, null, 2, 27, 1, 1.25)).toBe(30);
    // Both set -> picks whichever finishes earlier
    expect(computeEffectiveEndMvSec(10, 35, 2, 27, 1, 1.25)).toBe(30);
    expect(computeEffectiveEndMvSec(10, 25, 2, 27, 1, 1.25)).toBe(25);
    // Neither set
    expect(computeEffectiveEndMvSec(10, null, 2, null, 1, 1)).toBeNull();
  });

  it('clamps zoom and pan crop bounds cleanly', () => {
    expect(clampCrop({ zoom: 0.5, panX: 99, panY: -99 })).toEqual({ zoom: 1, panX: 20, panY: -20 });
    expect(clampCrop({ zoom: 2.0, panX: 45, panY: -60 })).toEqual({ zoom: 2, panX: 45, panY: -60 });
    expect(clampCrop({ zoom: 5.0, panX: 150, panY: 0 })).toEqual({ zoom: 3, panX: 100, panY: 0 });
  });

  it('computes anchor offset and clamped practice timestamps cleanly', () => {
    const offset = computeOffsetFromAnchors(12.4, 4.1);
    expect(offset).toBe(-8.3);

    expect(computePracticeTime(12.4, offset, 30)).toEqual({
      targetSec: 4.1,
      isBeforeStart: false,
      isAfterEnd: false,
    });

    expect(computePracticeTime(2.0, offset, 30)).toEqual({
      targetSec: 0,
      isBeforeStart: true,
      isAfterEnd: false,
    });

    expect(computePracticeTime(50.0, offset, 30)).toEqual({
      targetSec: 30,
      isBeforeStart: false,
      isAfterEnd: true,
    });
  });

  it('syncs independent MV start, Practice start, and independent speeds accurately', () => {
    // MV starts at 12.0s at 1.0x; Practice starts at 4.0s at 0.85x
    // After 10s of MV playback (mvTime = 22.0s), wall time elapsed = 10s -> practice should be at 4.0 + 10 * 0.85 = 12.5s
    const res = computeSyncedPracticeTime(22.0, 12.0, 4.0, 1.0, 0.85, 60);
    expect(res.targetSec).toBeCloseTo(12.5, 4);
    expect(res.isBeforeStart).toBe(false);

    // At exact MV start (12.0s), practice is at exact Practice start (4.0s)
    const atStart = computeSyncedPracticeTime(12.0, 12.0, 4.0, 1.0, 0.85, 60);
    expect(atStart.targetSec).toBeCloseTo(4.0, 4);

    // MV at 0.75x, Practice at 1.15x: 7.5s of MV elapsed => 10s wall time => practice advances 11.5s
    const fastPr = computeSyncedPracticeTime(17.5, 10.0, 2.0, 0.75, 1.15, 60);
    expect(fastPr.targetSec).toBeCloseTo(13.5, 4);
  });

  it('formats timecodes cleanly', () => {
    expect(formatTimecode(12.4)).toBe('00:12.40');
    expect(formatTimecode(65.05)).toBe('01:05.05');
    expect(formatTimecode(65.05, false)).toBe('01:05');
  });
});
