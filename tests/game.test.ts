import { describe, expect, it } from 'vitest';
import { Bot } from '../src/game/bot';
import { Game } from '../src/game/game';
import { BOARDS, forSeason, LEVELS, levelById } from '../src/game/levels';

function play(id: string, opts: { tricks?: boolean; idle?: boolean } = {}, seed?: number, season: 'winter' | 'summer' = 'winter') {
  const g = new Game(forSeason(levelById(id), season), BOARDS[0], seed);
  const bot = new Bot(g.body, { tricks: opts.tricks ?? true, coins: true });
  const idle = { steer: 0, crouch: 0, jump: false, leftUp: false, rightUp: false, spread: false };
  let t = 0;
  const ev: Record<string, number> = {};
  const why: string[] = [];
  while (g.phase !== 'done' && t < 400) {
    g.update(1 / 60, opts.idle ? idle : bot.update());
    for (const e of g.events) { ev[e.type] = (ev[e.type] ?? 0) + 1; if (e.type === 'crash') why.push(`${e.why}@${g.body.d.toFixed(0)}`); }
    g.events.length = 0;
    t += 1 / 60;
  }
  return { g, r: g.result(), t, ev, why };
}

describe('every run can be finished', () => {
  for (const season of ['winter', 'summer'] as const) for (const l of LEVELS.filter((x) => x.id !== 'endless'))
    it(`${season} ${l.id}`, () => {
      const { r, why } = play(l.id, {}, undefined, season);
      console.log(season, l.id, `t=${r.time.toFixed(0)} score=${r.score} coins=${r.coins} crashes=${r.crashes} place=${r.place} gates=${r.gates}/${r.gateTotal} stars=${r.stars} vmax=${r.maxSpeed.toFixed(0)} air=${r.maxAir.toFixed(1)}`, why.join(' '));
      expect(r.failed).toBeNull();
      expect(r.crashes).toBeLessThan(5);
    });
});
it('an idle player still reaches the finish on the training hill', () => { expect(play('bunny', { idle: true }).r.failed).toBeNull(); });
it('an idle player is caught by the avalanche', () => { expect(play('whiteout', { idle: true }).r.failed).toBeTruthy(); });
it('endless ends when hearts run out', () => {
  const { r } = play('endless', { idle: true }, 5);
  expect(r.failed).toBe('Out of hearts'); expect(r.crashes).toBe(3);
});
it('same seed, same mountain', () => {
  const a = new Game(LEVELS[1], BOARDS[0]), b = new Game(LEVELS[1], BOARDS[0]);
  a.track.ensure(1800); b.track.ensure(600); b.track.ensure(1800);
  expect(JSON.stringify(a.track.chunks)).toBe(JSON.stringify(b.track.chunks));
});
