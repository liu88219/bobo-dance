import { describe, expect, it } from 'vitest';
import {
  computeOffsetFromAnchors,
  computePracticeTime,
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

  it('formats timecodes cleanly', () => {
    expect(formatTimecode(12.4)).toBe('00:12.40');
    expect(formatTimecode(65.05)).toBe('01:05.05');
    expect(formatTimecode(65.05, false)).toBe('01:05');
  });
});
