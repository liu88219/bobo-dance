import { describe, expect, it } from 'vitest';
import {
  clampCrop,
  clampSpeed,
  computeNormalizedPracticeRate,
  computeOffsetFromAnchors,
  computePracticeTime,
  computeSyncedPracticeTime,
  extractYouTubeId,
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

  it('auto-normalizes practice videos filmed at 0.5/0.75/0.8/0.85/0.9 back to MV speed', () => {
    expect(computeNormalizedPracticeRate(1.0, 0.8)).toBe(1.25);
    expect(computeNormalizedPracticeRate(1.0, 0.85)).toBe(1.18);
    expect(computeNormalizedPracticeRate(1.0, 0.9)).toBe(1.11);
    expect(computeNormalizedPracticeRate(1.0, 0.75)).toBe(1.33);
    expect(computeNormalizedPracticeRate(1.0, 0.5)).toBe(2);
    expect(computeNormalizedPracticeRate(0.75, 0.85)).toBe(0.88);
    expect(computeNormalizedPracticeRate(1.0, 1.0)).toBe(1);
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
