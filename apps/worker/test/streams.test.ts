import { describe, expect, it } from 'vitest';
import { decideAction, isStaleStart, parseStreamKey, redactLogs } from '../src/routes/streams';

describe('decideAction', () => {
  it('arrête une diffusion active quand l’utilisateur demande l’arrêt', () => {
    expect(decideAction('stopped', 'live')).toBe('stop');
    expect(decideAction('stopped', 'starting')).toBe('stop');
    expect(decideAction('stopped', 'idle')).toBeNull();
  });

  it('démarre seulement quand le moteur n’est pas en direct ni en cours de démarrage', () => {
    expect(decideAction('starting', 'idle')).toBe('start');
    expect(decideAction('starting', 'starting')).toBeNull();
    expect(decideAction('live', 'starting')).toBeNull();
    expect(decideAction('live', 'live')).toBeNull();
    expect(decideAction('live', 'error')).toBe('start');
  });

  it('gère pause et redémarrage', () => {
    expect(decideAction('paused', 'live')).toBe('pause');
    expect(decideAction('paused', 'stopped')).toBeNull();
    expect(decideAction('restarting', 'live')).toBe('restart');
    expect(decideAction('restarting', 'idle')).toBe('restart');
  });
});

describe('isStaleStart', () => {
  const started = Date.parse('2026-01-02T12:00:00Z');

  it('relance un démarrage resté sans heartbeat après le délai', () => {
    expect(
      isStaleStart(
        { desired_status: 'starting', reported_status: 'starting', started_at: new Date(started).toISOString() },
        started + 91_000,
      ),
    ).toBe(true);
  });

  it('attend tant que le délai n’est pas écoulé ou qu’un heartbeat existe', () => {
    const row = {
      desired_status: 'starting' as const,
      reported_status: 'starting' as const,
      started_at: new Date(started).toISOString(),
    };
    expect(isStaleStart(row, started + 60_000)).toBe(false);
    expect(isStaleStart({ ...row, last_heartbeat_at: new Date(started + 80_000).toISOString() }, started + 91_000)).toBe(
      false,
    );
    expect(isStaleStart({ ...row, desired_status: 'stopped' }, started + 91_000)).toBe(false);
  });
});

describe('parseStreamKey', () => {
  it('lit le format historique stocké en clair', () => {
    expect(parseStreamKey('abcd-1234-efgh')).toBe('abcd-1234-efgh');
  });

  it('lit le format canonique JSON', () => {
    expect(parseStreamKey('{"streamKey":"abcd-1234-efgh"}')).toBe('abcd-1234-efgh');
  });

  it('rejette une clé absente ou invalide', () => {
    expect(() => parseStreamKey('   ')).toThrow('Clé absente');
    expect(() => parseStreamKey('{"streamKey":""}')).toThrow('Clé absente');
  });
});

describe('redactLogs', () => {
  it('masque les URL RTMP et les jetons longs', () => {
    const redacted = redactLogs(
      'ffmpeg rtmp://a.rtmp.youtube.com/live2/abcdefghijklmnopqrstu a échoué',
    );
    expect(redacted).not.toContain('abcdefghijklmnopqrstu');
    expect(redacted).toContain('[URL RTMP masquée]');
  });
});
