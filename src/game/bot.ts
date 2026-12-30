import type { Body, Controls } from './body';

/** Rides the course on its own: rivals, the menu backdrop and automated tests. */
export class Bot {
  readonly out: Controls = { steer: 0, crouch: 0, jump: false, leftUp: false, rightUp: false, spread: false };
  private target = 0;
  private trick = 0;
  private wasAir = false;
  constructor(private b: Body, private opts: { tricks?: boolean; coins?: boolean; home?: number } = {}) {}

  update(): Controls {
    const b = this.b, o = this.out, t = b.track;
    o.jump = false; o.leftUp = o.rightUp = o.spread = false;
    if (b.mode === 'grind') { o.steer = Math.max(-1, Math.min(1, -b.balance * 1.6)); o.crouch = 0.2; this.wasAir = false; return o; }
    if (b.mode === 'air') {
      if (!this.wasAir) { this.wasAir = true; this.trick = (this.trick * 7 + 3 + Math.floor(b.d)) % 5; }
      const left = b.timeToLand();
      o.crouch = left < 0.3 ? 0.6 : 0.1;
      o.steer = 0;
      if (this.opts.tricks && b.airMax > 1.2 && left > 0.55) {
        if (this.trick === 0 || this.trick === 3) o.steer = left > 0.8 ? (this.trick ? 1 : -1) : 0;
        if (this.trick === 1 && b.airT < 0.5) o.leftUp = o.rightUp = true;
        if (this.trick === 2) o.leftUp = true;
        if (this.trick === 4) o.spread = true;
      }
      return o;
    }
    this.wasAir = false;
    this.target = this.choose();
    const ahead = (this.target - b.u) / 7;
    o.steer = Math.max(-1, Math.min(1, ahead - b.heading * 0.35 + t.curvature(b.d + 8) * b.speed * 0.45));
    o.crouch = Math.abs(ahead) < 0.35 ? 0.7 : 0;
    const reach = b.speed * 0.32;
    for (const c of t.near(b.d, b.d + reach + 2)) for (const q of c.obstacles)
      if (q.kind === 'log' && !q.gone && q.d > b.d && q.d - b.d < reach && Math.abs(q.u - b.u) < q.hw + 1) o.jump = true;
    return o;
  }

  private choose() {
    const b = this.b, t = b.track, w = t.halfWidth(b.d) - 1.5, look = b.speed * 1.9;
    for (const c of t.near(b.d, b.d + 45)) for (const g of c.gates) if (g.d > b.d + 1 && g.d < b.d + 34) return g.u;
    let best = 0, cost = Infinity;
    for (let u = -w; u <= w; u += 1) {
      let k = Math.abs(u - b.u) * 0.12 + Math.abs(u - (this.opts.home ?? 0)) * 0.05;
      for (const c of t.near(b.d, b.d + look)) {
        for (const q of c.obstacles) {
          const dd = q.d - b.d;
          if (dd < 0 || dd > look || q.gone || q.kind === 'log') continue;
          const near = q.hw + 1.7 - Math.abs(q.u - u);
          if (near > 0) k += (near + 1) * 40 * (1 - dd / look) + 6;
          // Would we have to cross it to get there?
          if (dd < 14 && (q.u - b.u) * (q.u - u) < 0) k += 30;
        }
        if (this.opts.coins) for (const q of c.coins) if (!q.taken && q.d > b.d + 3 && q.d < b.d + 30 && Math.abs(q.u - u) < 1.2) k -= 0.8;
        if (this.opts.tricks) for (const q of c.kickers) if (q.d0 > b.d && Math.abs(q.u - u) < 1.5) k -= 3;
      }
      if (k < cost) { cost = k; best = u; }
    }
    return best;
  }
}
