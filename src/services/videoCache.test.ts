import { describe, expect, it } from 'vitest';
import { formatBytes, makeVideoCacheKey, MAX_CACHED_VIDEO_BYTES, saveCachedVideo } from './videoCache';

describe('videoCache helpers & iOS size guardrail', () => {
  it('builds deterministic per-song slot keys and formats sizes cleanly', () => {
    expect(makeVideoCacheKey('song-1', 'practice')).toBe('song-1:practice');
    expect(makeVideoCacheKey('song-1', 'mv')).toBe('song-1:mv');
    expect(formatBytes(0)).toBe('0 MB');
    expect(formatBytes(512 * 1024)).toBe('512 KB');
    expect(formatBytes(48.2 * 1024 * 1024)).toBe('48.2 MB');
  });

  it('rejects oversized >160MB files gracefully without throwing', async () => {
    const fakeLargeFile = {
      name: 'huge_4k.mov',
      type: 'video/quicktime',
      size: MAX_CACHED_VIDEO_BYTES + 1024,
    } as File;

    const res = await saveCachedVideo('song-1', 'practice', fakeLargeFile);
    expect(res).toEqual({
      saved: false,
      reason: 'too_large',
      sizeBytes: MAX_CACHED_VIDEO_BYTES + 1024,
    });
  });
});
