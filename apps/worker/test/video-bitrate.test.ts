import { describe, expect, it } from 'vitest';
import { MAX_VIDEO_BITRATE_KBPS, estimateBitrateKbps } from '@stream24/shared';

describe('estimateBitrateKbps', () => {
  it('calcule le débit moyen à partir de la taille et de la durée', () => {
    // 5 000 000 octets sur 10 s = 4 000 kbit/s.
    expect(estimateBitrateKbps(5_000_000, 10)).toBe(4000);
  });

  it('refixe une vidéo conforme au plafond Oracle', () => {
    // 3 125 000 octets sur 10 s = 2 500 kbit/s.
    expect(estimateBitrateKbps(3_125_000, 10)).toBe(MAX_VIDEO_BITRATE_KBPS);
  });

  it('rejette les durées invalides sans produire de débit infini', () => {
    expect(estimateBitrateKbps(1_000_000, 0)).toBe(0);
    expect(estimateBitrateKbps(1_000_000, Number.NaN)).toBe(0);
  });
});
