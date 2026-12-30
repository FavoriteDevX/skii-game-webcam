import { mulberry } from '../core/math';
import type { Game, Result } from '../game/game';
import { BOARDS, forSeason, LEVELS, OUTFITS, type Level, type Season } from '../game/levels';
import { ACHIEVEMENTS, bestKey, save, totalStars, unlocked } from '../game/save';
import type { Tracker } from '../motion/tracker';

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const num = (n: number) => Math.round(n).toLocaleString('en-US');
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 3 6.6 7.1.8-5.3 4.8 1.5 7L12 17.7 5.7 21.2l1.5-7L1.9 9.4 9 8.6z"/></svg>';
const COIN = '<i class="coin" aria-hidden="true"></i>';
const stars = (on: boolean[] | number) => `<span class="stars" role="img" aria-label="${typeof on === 'number' ? on : on.filter(Boolean).length} of 3 stars">${[0, 1, 2].map((i) => `<b class="${(typeof on === 'number' ? i < on : on[i]) ? 'on' : ''}">${STAR}</b>`).join('')}</span>`;

/** Stick figure for each move, so instructions read from across the room */
const FIG: Record<string, string> = {
  left: 'M32 14 36 34M36 34l-7 20M36 34l9 20M33 20 18 27M33 20l17 2', right: 'M32 14 28 34M28 34l-9 20M28 34l7 20M31 20 14 22M31 20l15 7',
  tuck: 'M32 26 30 40M30 40l-12 3 4 13M30 40l13 2-3 14M32 31l-13 6M32 31l13 6', jump: 'M32 12v18M32 30l-8 9 3 9M32 30l8 9-3 9M32 17 18 10M32 17l14-7M20 58h24',
  spin: 'M32 14v20M32 34l-6 18M32 34l6 18M32 19l-14 6M32 19l14 6M12 46c6 9 34 9 40 0m0 0-1 7m1-7-7 1', flip: 'M32 20v18M32 38l-6 18M32 38l6 18M32 24 20 6M32 24 44 6',
  grab: 'M32 16v19M32 35l-6 19M32 35l6 19M32 21 46 6M32 21l-13 9', balance: 'M32 14v19M32 33l-5 16M32 33l5 16M32 19H12M32 19h20M10 54h44',
};
export const figure = (k: string) => { const hy = { tuck: 19, flip: 13, jump: 5, grab: 9 }[k] ?? 7, hx = { left: 30, right: 34 }[k] ?? 32; return `<svg class="fig" viewBox="0 0 64 62" aria-hidden="true"><circle cx="${hx}" cy="${hy}" r="5.5"/><path d="${FIG[k]}"/></svg>`; };

/** Small landscape for each level card, drawn from the level's own palette */
function scenery(l: Level) {
  const t = l.theme, r = mulberry(l.seed + 3), id = `g${l.id}${l.season}`, sx = 100 + t.sun[0] * 90, sy = 62 - t.sun[1] * 58;
  const ridge = (y: number, a: number, n: number) => { let d = `M0 120V${y}`; for (let i = 0; i <= n; i++) d += `L${(i / n) * 200} ${(y + (i % 2 ? -a : a * 0.4) * (0.5 + r())).toFixed(1)}`; return d + 'V120Z'; };
  const summer = l.season === 'summer', near = summer ? (l.id === 'glacier' ? '#b8683a' : t.night ? '#1d3a2a' : '#5c8a34') : t.night ? hex(t.shade) : '#f7fbff', far = `color-mix(in srgb, ${hex(t.shade)} 60%, ${hex(t.horizon)})`;
  return `<svg class="scene" viewBox="0 0 200 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="${hex(t.zenith)}"/><stop offset=".75" stop-color="${hex(t.horizon)}"/></linearGradient></defs>
  <path fill="url(#${id})" d="M0 0h200v120H0z"/><circle cx="${sx}" cy="${sy}" r="${t.night ? 6 : 10}" fill="${hex(t.sunColor)}"/>${t.aurora > 0.5 ? '<path d="M0 34C40 10 70 46 110 24s60-8 90-18v16c-40 8-60 18-90 26S40 34 0 56z" fill="#4dffb0" opacity=".5"/>' : ''}
  <path d="${ridge(66, 18, 9)}" fill="${far}"/><path d="${ridge(86, 9, 7)}" fill="${near}"/><path d="M96 78c18 8-26 14 6 22s-20 12-34 20h84c14-12 6-18-14-24s10-12-34-18z" fill="${summer ? '#2b2f36' : t.night ? '#7fa3d8' : '#d5e6f5'}"/>${summer ? '<path d="M100 80c14 8-18 14 12 21s2 12-2 19" fill="none" stroke="#ffb20f" stroke-width="1.6" stroke-dasharray="5 4"/>' : ''}</svg>`;
}

export type Action = string;

/** DOM layer: menus, HUD and the hand-driven pointer. */
export class UI {
  readonly root = document.getElementById('ui')!;
  private screen = document.createElement('div');
  private hud = document.createElement('div');
  private pointer = document.createElement('div');
  private toastBox = document.createElement('div');
  readonly pip = document.createElement('canvas');
  onAction: (a: Action) => void = () => {};
  onTick: () => void = () => {};
  private dwellEl: HTMLElement | null = null; private dwell = 0; private cool = 0;
  private el: Record<string, HTMLElement> = {};
  private popT = 0;
  current = '';

  constructor() {
    this.screen.className = 'screen'; this.hud.className = 'hud'; this.pointer.className = 'pointer'; this.toastBox.className = 'toasts'; this.toastBox.setAttribute('role', 'status');
    this.pointer.innerHTML = '<svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="33"/><circle class="p" cx="40" cy="40" r="33" pathLength="100"/></svg><i></i>';
    this.pip.className = 'pip'; this.pip.width = 320; this.pip.height = 240;
    this.root.append(this.hud, this.screen, this.toastBox, this.pointer);
    this.screen.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-do]'); if (b && !b.hasAttribute('disabled')) this.onAction(b.dataset.do!); });
    this.hud.hidden = true;
  }

  private set(name: string, html: string) { this.current = name; this.screen.className = `screen s-${name}`; this.screen.innerHTML = html; this.screen.hidden = !html; this.dwellEl = null; this.dwell = 0; this.cool = 0.45; }
  clear() { this.set('', ''); }

  // ---------------------------------------------------------------- pointer

  /** Hold the hand over a button to press it. The pointer snaps to the closest one. */
  point(c: { x: number; y: number } | null, dt: number) {
    this.cool -= dt;
    const on = !!c && !this.screen.hidden;
    this.pointer.classList.toggle('on', on);
    if (!on) { this.leave(); return; }
    let x = c!.x * innerWidth, y = c!.y * innerHeight, best: HTMLElement | null = null, bd = 70;
    for (const b of this.screen.querySelectorAll<HTMLElement>('[data-do]:not([disabled])')) {
      const r = b.getBoundingClientRect(), dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom), d = Math.hypot(dx, dy) - (b === this.dwellEl ? 24 : 0);
      if (d < bd) { bd = d; best = b; }
    }
    if (best) { const r = best.getBoundingClientRect(); x += (Math.min(r.right - 12, Math.max(r.left + 12, x)) - x) * 0.7; y += (Math.min(r.bottom - 12, Math.max(r.top + 12, y)) - y) * 0.7; }
    this.pointer.style.transform = `translate(${x}px,${y}px)`;
    if (best !== this.dwellEl) { this.leave(); this.dwellEl = best; best?.classList.add('hot'); if (best) this.onTick(); }
    if (best && this.cool <= 0) this.dwell += dt / 0.95;
    this.pointer.style.setProperty('--p', String(Math.min(100, this.dwell * 100)));
    if (this.dwell >= 1 && best) { const a = best.dataset.do!; this.dwell = 0; this.cool = 0.8; best.classList.remove('hot'); this.dwellEl = null; this.onAction(a); }
  }
  private leave() { this.dwellEl?.classList.remove('hot'); this.dwellEl = null; this.dwell = 0; this.pointer.style.setProperty('--p', '0'); }

  // ---------------------------------------------------------------- screens

  title(error = '') {
    this.set('title', `<div class="panel hero"><h1>Full<br> Lean</h1><p class="lead">Snowboard down a mountain with your whole body. Your webcam is the controller.</p>
      ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
      <div class="row"><button class="btn primary" data-do="camera">${error ? 'Try the camera again' : 'Turn on the camera'}</button><button class="btn quiet" data-do="keyboard">Use the keyboard</button></div>
      <p class="fine">Tracking runs inside this browser. No picture is recorded or sent anywhere.</p></div>`);
  }
  loading(text: string) { this.set('loading', `<div class="panel hero"><h1>Full<br> Lean</h1><p class="lead" role="status">${esc(text)}</p><div class="bar"><i></i></div></div>`); }

  calibrate() {
    this.set('calibrate', `<div class="calib"><div class="feed"><canvas width="960" height="720"></canvas><svg class="guide" viewBox="0 0 96 72" aria-hidden="true"><path d="M48 9c4 0 6 3 6 7s-2 7-6 7-6-3-6-7 2-7 6-7zM35 34c0-6 5-9 13-9s13 3 13 9l-2 14-3 1-2 19H42l-2-19-3-1z"/></svg></div>
      <div class="side"><h2>Find your spot</h2><p class="lead" id="hint" role="status"></p><div class="meter"><i id="cal"></i></div>
      <ol class="tips"><li>Stand two or three steps back, facing the camera.</li><li>Clear about a metre on each side of you, and remove anything you could hit or trip on.</li><li>Playing seated works too: head and shoulders are enough.</li></ol></div></div>`);
  }
  updateCalibration(t: Tracker) {
    const c = this.screen.querySelector('canvas'); if (!c) return;
    t.draw(c.getContext('2d')!, c.width, c.height, '#ff4a1c');
    const m = t.motion, text = { ok: 'Hold still. Reading your stance…', none: 'Step into view so I can see your shoulders.', far: 'Come a little closer.', close: 'Take a step back.', 'off-center': 'Move towards the middle of the picture.' }[m.hint];
    const h = this.screen.querySelector('#hint')!; if (h.textContent !== text) h.textContent = text;
    (this.screen.querySelector('#cal') as HTMLElement).style.width = `${m.calibration * 100}%`;
  }

  private seasonSwitch() {
    const b = (s: Season, a: string, z: string) => `<button class="${save.season === s ? 'on' : ''}" data-do="season:${s}" aria-pressed="${save.season === s}"><b>${a}</b><span>${z}</span></button>`;
    return `<div class="season" role="group" aria-label="Season">${b('winter', 'Winter', 'Snowboard')}${b('summer', 'Summer', 'Skateboard')}</div>`;
  }
  home(body: boolean) {
    const n = LEVELS.filter((l) => l.id !== 'endless' && unlocked(l.id) && !save.best[bestKey(l.id)])[0] ?? LEVELS[7], l = forSeason(n, save.season);
    this.set('home', `<div class="panel hero"><h1>Full<br> Lean</h1>${this.seasonSwitch()}
      <div class="stack"><button class="btn primary big" data-do="play:${l.id}"><b>Ride</b><span>${esc(l.name)}</span></button>
      <div class="row"><button class="btn" data-do="levels">All runs</button><button class="btn" data-do="garage">Garage</button><button class="btn" data-do="settings">Settings</button></div></div>
      <p class="fine">${body ? 'Raise a hand to point. Hold it over a button to press it.' : 'Arrow keys to ride, Space to hop, Q and E for grabs, Up for a backflip.'}</p></div>
      <div class="purse"><span>${STAR}${totalStars()}/24</span><span>${COIN}${num(save.coins)}</span></div>`);
  }
  levels() {
    this.set('levels', `<header class="bar-top"><button class="btn" data-do="home">Back</button><h2>Pick a run</h2>${this.seasonSwitch()}</header><div class="grid">${LEVELS.map((b) => {
      const l = forSeason(b, save.season), open = unlocked(l.id), best = save.best[bestKey(l.id)], i = LEVELS.indexOf(b), need = l.id === 'endless' ? 'pine' : LEVELS[i - 1]?.id;
      return `<button class="card" data-do="play:${l.id}" ${open ? '' : 'disabled'}>${scenery(l)}<span class="tag">${l.tag}</span><span class="meta"><b>${esc(l.name)}</b>${open ? `<span class="line">${stars(best?.stars ?? 0)}${best ? `<em>${l.mode === 'slalom' || l.mode === 'race' ? clock(best.time) : num(best.score)}</em>` : ''}</span>` : `<span class="line"><em>Finish ${esc(forSeason(LEVELS.find((x) => x.id === need)!, save.season).name)} to open</em></span>`}</span></button>`;
    }).join('')}</div>`);
  }
  garage(tab: 'boards' | 'outfits') {
    const summer = save.season === 'summer';
    const stat = (n: string, v: number) => `<span class="stat"><i style="--v:${((v - 0.92) / 0.34) * 100}%"></i>${n}</span>`;
    const items = tab === 'boards' ? BOARDS.map((b) => ({ id: b.id, name: b.name, price: b.price, own: save.boards.includes(b.id), on: save.board === b.id, art: `<span class="deck${summer ? ' skate' : ''}" style="background:linear-gradient(160deg,${b.colors[0]} 38%,${b.colors[1]} 38% 62%,${b.colors[2]} 62% 70%,${b.colors[0]} 70%)"></span>`, info: stat('Speed', b.speed) + stat('Edge', b.carve) + stat('Pop', b.pop) }))
      : OUTFITS.map((o) => ({ id: o.id, name: o.name, price: o.price, own: save.outfits.includes(o.id), on: save.outfit === o.id, art: `<span class="kit"><i style="background:${hex(o.jacket)}"></i><i style="background:${hex(summer ? o.scarf : o.panel)}"></i><i style="background:${hex(summer ? 0xd9966c : o.pants)}"></i></span>`, info: '' }));
    this.set('garage', `<div class="panel wide"><header><button class="btn" data-do="home">Back</button><h2>Garage</h2><span class="coins">${COIN}${num(save.coins)}</span></header>
      <div class="season" role="group" aria-label="Shelf"><button class="${tab === 'boards' ? 'on' : ''}" data-do="garage:boards"><b>Boards</b></button><button class="${tab === 'outfits' ? 'on' : ''}" data-do="garage:outfits"><b>Outfits</b></button></div>
      <div class="shelf">${items.map((i) => `<button class="item${i.on ? ' on' : ''}" data-do="${tab === 'boards' ? 'board' : 'outfit'}:${i.id}" ${!i.own && save.coins < i.price ? 'disabled' : ''}>${i.art}<span class="what"><b>${i.name}</b>${i.info}</span><em>${i.on ? 'In use' : i.own ? 'Use' : `${COIN}${i.price}`}</em></button>`).join('')}</div></div>`);
  }
  settings(camera: boolean) {
    const s = save.settings, pct = (v: number) => `${Math.round(v * 100)}%`;
    const step = (k: string, name: string, v: string) => `<div class="opt"><span>${name}</span><span class="step"><button class="btn sq" data-do="set:${k}:-" aria-label="${name} down">−</button><b>${v}</b><button class="btn sq" data-do="set:${k}:+" aria-label="${name} up">+</button></span></div>`;
    const flip = (k: string, name: string, on: boolean) => `<div class="opt"><span>${name}</span><button class="btn toggle${on ? ' on' : ''}" data-do="set:${k}" aria-pressed="${on}">${on ? 'On' : 'Off'}</button></div>`;
    this.set('settings', `<div class="panel wide"><header><button class="btn" data-do="home">Back</button><h2>Settings</h2></header>
      ${step('sensitivity', 'Lean sensitivity', pct(s.sensitivity))}${step('music', 'Music', pct(s.music))}${step('sfx', 'Effects', pct(s.sfx))}
      <div class="opt"><span>Graphics</span><button class="btn toggle" data-do="set:quality">${{ auto: 'Automatic', low: 'Fast', high: 'Best' }[s.quality]}</button></div>
      ${flip('softJump', 'Low-impact jump: rise quickly from a crouch', s.softJump)}${flip('reduceMotion', 'Calmer camera', s.reduceMotion)}
      <div class="row">${camera ? '<button class="btn" data-do="recalibrate">Set my stance again</button>' : '<button class="btn" data-do="camera">Turn on the camera</button>'}<button class="btn" data-do="trophies">Achievements</button></div></div>`);
  }
  trophies() {
    this.set('settings', `<div class="panel wide"><header><button class="btn" data-do="settings">Back</button><h2>Achievements</h2></header><ul class="trophies">${ACHIEVEMENTS.map((a) => `<li class="${save.achievements.includes(a.id) ? 'on' : ''}">${STAR}<b>${a.name}</b><span>${a.text}</span></li>`).join('')}</ul></div>`);
  }
  pause(why: 'lost' | 'menu') {
    this.set('pause', `<div class="panel center"><h2>${why === 'lost' ? 'I lost sight of you' : 'Paused'}</h2><p class="lead">${why === 'lost' ? 'Step back into view, then raise a hand to continue.' : 'Take a breath.'}</p><div class="stack"><button class="btn primary big" data-do="resume"><b>Resume</b></button><div class="row"><button class="btn" data-do="retry">Restart</button><button class="btn" data-do="quit">Leave the run</button></div></div></div>`);
  }
  results(r: Result, earned: number, record: boolean, news: string[], next: Level | null) {
    const cell = (a: string, b: string) => `<div><dt>${a}</dt><dd>${b}</dd></div>`, race = r.level.mode === 'race' || r.level.mode === 'summit';
    const head = r.failed ? (r.level.mode === 'endless' ? 'Run over' : r.failed) : race ? ['1st place', '2nd place', '3rd place', '4th place'][r.place - 1] : 'Run complete';
    this.set('results', `<div class="panel center"><p class="over">${esc(r.level.name)}</p><h2>${head}</h2>${stars(r.stars)}
      <ul class="goals">${r.level.goals.map((g, i) => `<li class="${r.stars[i] ? 'on' : ''}">${STAR}${esc(g.text)}</li>`).join('')}</ul>
      <dl class="figures">${cell(record ? 'Score, new best' : 'Score', num(r.score))}${r.level.mode === 'endless' ? cell('Distance', `${num(r.meters)} m`) : cell('Time', clock(r.time))}${cell('Best trick', r.bestTrick ? esc(r.bestTrick.name) : 'None')}${r.gateTotal > 10 ? cell('Gates', `${r.gates}/${r.gateTotal}`) : cell('Longest air', `${r.maxAir.toFixed(1)} s`)}${cell('Top speed', `${Math.round(r.maxSpeed * 3.6)} km/h`)}${cell('Coins earned', `${COIN}${num(earned)}`)}</dl>
      ${news.length ? `<p class="news">${news.map(esc).join(' · ')}</p>` : ''}
      <div class="row">${next ? `<button class="btn primary" data-do="play:${next.id}">Next: ${esc(next.name)}</button>` : ''}<button class="btn${next ? '' : ' primary'}" data-do="retry">Ride again</button><button class="btn" data-do="home">Menu</button></div></div>`);
  }

  // ---------------------------------------------------------------- hud

  startHud(g: Game, cam: boolean) {
    const L = g.level, race = g.rivals.length > 0;
    this.hud.hidden = false;
    this.hud.innerHTML = `<div class="tl"><div class="score" id="score">0</div><div class="combo" id="combo"><b></b><span></span><i></i></div><div class="powers" id="powers"></div></div>
      <div class="tc">${L.mode === 'endless' ? '<div class="big" id="dist"></div>' : `<div class="progress"><i id="prog"></i><b id="me"></b>${g.rivals.map((r, i) => `<b class="rv" id="rv${i}" style="background:${hex(r.def.outfit.jacket)}"></b>`).join('')}</div>`}${L.avalanche ? `<div class="slide"><span>${L.season === 'summer' ? 'Landslide' : 'Avalanche'}</span><div><i id="slide"></i></div><b id="slideM"></b></div>` : ''}</div>
      <div class="tr">${race ? '<div class="place" id="place"></div>' : ''}${L.mode === 'endless' ? '<div class="hearts" id="hearts"></div>' : '<div class="time" id="time"></div>'}<div class="coins">${COIN}<span id="coins">0</span></div>${L.mode === 'slalom' ? '<div class="gates" id="gates"></div>' : ''}</div>
      <div class="pop" id="pop" role="status"></div><div class="lesson" id="lesson" hidden></div><div class="count" id="count"></div><div class="balance" id="balance" hidden><i></i></div>
      <div class="bc"><div class="lean"><i id="lean"></i></div><div class="speed"><b id="speed">0</b><span>km/h</span></div><div class="boost" id="boost"><i></i><span>Hands up to boost</span></div></div><div class="bl" id="pip"></div><p class="brief" id="brief"><b>${esc(L.name)}</b>${L.goals.map((q) => `<span>${STAR}${esc(q.text)}</span>`).join('')}</p>`;
    this.el = {}; this.hud.querySelectorAll<HTMLElement>('[id]').forEach((e) => (this.el[e.id] = e));
    if (cam) this.el.pip.append(this.pip);
    this.hud.classList.toggle('dark', L.theme.night > 0); this.hud.style.setProperty('--accent', hex(L.theme.accent));
  }
  stopHud() { this.hud.hidden = true; this.hud.innerHTML = ''; this.el = {}; }
  private text(id: string, v: string) { const e = this.el[id]; if (e && e.textContent !== v) e.textContent = v; }

  updateHud(g: Game, steer: number, dt: number) {
    const e = this.el, b = g.body; if (!e.score) return;
    this.text('score', num(g.score)); this.text('coins', String(g.coins)); this.text('time', clock(g.totalTime)); this.text('speed', String(Math.round(b.speed * 3.6))); this.text('dist', `${num(g.distance)} m`);
    e.combo.classList.toggle('on', g.pending > 0);
    if (g.pending > 0) { e.combo.children[0].textContent = `×${g.combo}`; e.combo.children[1].textContent = num(g.pending); (e.combo.children[2] as HTMLElement).style.transform = `scaleX(${Math.max(0, g.comboT / 3.2)})`; }
    if (e.prog) { e.prog.style.width = e.me.style.left = `${g.progress * 100}%`; g.rivals.forEach((r, i) => (e[`rv${i}`].style.left = `${Math.min(1, r.body.d / g.level.length) * 100}%`)); }
    if (e.place) this.text('place', ['1st', '2nd', '3rd', '4th'][g.place - 1]);
    if (e.hearts && e.hearts.dataset.n !== String(g.hearts)) { e.hearts.dataset.n = String(g.hearts); e.hearts.setAttribute('aria-label', `${g.hearts} hearts left`); e.hearts.innerHTML = [0, 1, 2].map((i) => `<svg viewBox="0 0 24 24" class="${i < g.hearts ? 'on' : ''}"><path d="M12 21C4 15 2 11 2 7.6A5.2 5.2 0 0 1 12 5a5.2 5.2 0 0 1 10 2.6C22 11 20 15 12 21z"/></svg>`).join(''); }
    if (e.gates) this.text('gates', `${g.gatesHit}/${g.gatesSeen} gates${g.penalty ? ` +${g.penalty}s` : ''}`);
    if (e.slide) { e.slide.style.width = `${Math.min(100, (g.slideGap / 95) * 100)}%`; this.text('slideM', `${Math.max(0, Math.round(g.slideGap))} m`); e.slide.parentElement!.parentElement!.classList.toggle('danger', g.slideGap < 35); }
    e.lean.style.transform = `translateX(${steer * 50}%)`;
    (e.boost.children[0] as HTMLElement).style.width = `${(b.boost > 0 ? b.boost / 3.5 : b.meter) * 100}%`; e.boost.classList.toggle('ready', b.meter >= 1 && b.boost <= 0); e.boost.classList.toggle('firing', b.boost > 0);
    const pw = [b.shield && 'Shield', g.magnet > 0 && `Magnet ${Math.ceil(g.magnet)}`, g.double > 0 && `Double ${Math.ceil(g.double)}`].filter(Boolean).join('|');
    if (e.powers.dataset.v !== pw) { e.powers.dataset.v = pw; e.powers.innerHTML = pw ? pw.split('|').map((p) => `<span>${p}</span>`).join('') : ''; }
    e.balance.hidden = b.mode !== 'grind'; if (b.mode === 'grind') (e.balance.children[0] as HTMLElement).style.transform = `rotate(${b.balance * 48}deg)`;
    e.brief.classList.toggle('off', g.phase !== 'countdown');
    this.popT -= dt; if (this.popT <= 0) e.pop.classList.remove('on');
  }
  pop(title: string, sub = '', kind = '') { const p = this.el.pop; if (!p) return; p.className = 'pop'; void p.offsetWidth; p.innerHTML = `<b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}`; p.className = `pop on ${kind}`; this.popT = 1.7; }
  count(n: number) { const c = this.el.count; if (!c) return; c.textContent = n ? String(n) : 'Go'; c.classList.remove('on'); void c.offsetWidth; c.classList.add('on'); }
  lesson(l: { title: string; text: string; icon: string } | null, done = false) {
    const e = this.el.lesson; if (!e) return;
    if (!l) { e.hidden = true; return; }
    e.hidden = false; e.classList.toggle('done', done); if (!done) e.innerHTML = `${figure(l.icon)}<span><b>${l.title}</b>${l.text}</span>`; else e.querySelector('b')!.textContent = 'Nice';
  }
  toast(text: string) { const d = document.createElement('div'); d.innerHTML = `${STAR}${esc(text)}`; this.toastBox.append(d); setTimeout(() => d.remove(), 4200); }
}
