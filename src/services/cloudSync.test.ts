import { describe, expect, it } from 'vitest';
import {
  createDefaultSong,
  createDefaultWorkspace,
  mergeWorkspaces,
  parseWorkspaceBackupJson,
} from './cloudSync';
import { DanceWorkspaceState } from '../types/dance';

describe('cloudSync workspace merge & tombstones', () => {
  it('never lets an unedited default workspace overwrite remote edited songs', () => {
    const freshLocal = createDefaultWorkspace();
    const remoteSong = {
      ...createDefaultSong('song-supernova'),
      title: 'Supernova',
      offsetSec: -8.3,
      updatedAt: 5000,
    };
    const remote: DanceWorkspaceState = {
      songs: [remoteSong],
      activeSongId: 'song-supernova',
      deletedSongIds: {},
      updatedAt: 5000,
      isUneditedDefault: false,
    };

    const merged = mergeWorkspaces(freshLocal, remote);
    expect(merged.isUneditedDefault).toBe(false);
    expect(merged.songs).toHaveLength(1);
    expect(merged.songs[0].title).toBe('Supernova');
    expect(merged.songs[0].offsetSec).toBe(-8.3);
  });

  it('respects deletedSongIds tombstones so deleted songs stay deleted across browsers', () => {
    const songA = { ...createDefaultSong('a'), title: 'Song A', updatedAt: 1000 };
    const songB = { ...createDefaultSong('b'), title: 'Song B', updatedAt: 2000 };

    const local: DanceWorkspaceState = {
      songs: [songB],
      activeSongId: 'b',
      deletedSongIds: { a: 3000 },
      updatedAt: 3000,
      isUneditedDefault: false,
    };
    const remote: DanceWorkspaceState = {
      songs: [songA, songB],
      activeSongId: 'a',
      deletedSongIds: {},
      updatedAt: 2000,
      isUneditedDefault: false,
    };

    const merged = mergeWorkspaces(local, remote);
    expect(merged.songs.map((s) => s.id)).toEqual(['b']);
    expect(merged.deletedSongIds.a).toBe(3000);
  });

  it('parses exported JSON backup cleanly', () => {
    const ws: DanceWorkspaceState = {
      songs: [{ ...createDefaultSong('x'), title: 'Magnetic', updatedAt: 999 }],
      activeSongId: 'x',
      deletedSongIds: {},
      updatedAt: 999,
      isUneditedDefault: false,
    };
    const parsed = parseWorkspaceBackupJson(JSON.stringify({ app: 'bobo-dance', workspace: ws }));
    expect(parsed?.songs[0].title).toBe('Magnetic');
  });
});
