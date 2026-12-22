import { describe, expect, it } from 'vitest';
import { createStreamSchema } from '@stream24/shared';

const base = {
  name: 'Playlist de Noël',
  channelId: 'bd6907eb-dfa7-4b82-8bb6-ded26ba9e9f7',
  streamKey: 'live_abcdefghijklmnop',
  repeatEnabled: true,
};

describe('createStreamSchema', () => {
  it('accepte une playlist de vidéos muettes + playlist MP3', () => {
    const parsed = createStreamSchema.safeParse({
      ...base,
      mode: 'video_playlist',
      videoIds: ['05024e95-a25d-4f4a-880f-20e9b5cd7e83'],
      audioMediaIds: ['bd6907eb-dfa7-4b82-8bb6-ded26ba9e9f7'],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.mode).toBe('video_playlist');
  });

  it('refuse une playlist vidéo sans vidéo ni MP3', () => {
    expect(
      createStreamSchema.safeParse({ ...base, mode: 'video_playlist', videoIds: [], audioMediaIds: [] }).success,
    ).toBe(false);
  });
});
