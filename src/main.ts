import '@fontsource/anton';
import '@fontsource-variable/archivo';
import './ui/style.css';
import { Audio } from './audio/audio';
import { clamp } from './core/math';
import { Bot } from './game/bot';
import { Game, type GameEvent } from './game/game';
import { BOARDS, forSeason, levelById, LEVELS, OUTFITS, type Season } from './game/levels';
import { ACHIEVEMENTS, bestKey, loadGhost, persist, save, saveGhost, starsOf, totalStars, unlocked } from './game/save';
import { Track } from './game/track';
import { Keyboard } from './motion/keyboard';
import { Tracker } from './motion/tracker';
import type { MotionState } from './motion/types';
import { loadArt } from './render/art';
import { Stage } from './render/stage';
import { UI } from './ui/ui';

const ui = new UI(), audio = new Audio(), tracker = new Tracker(), keys = new Keyboard();
const params = new URLSearchParams(location.search);
const demo = params.get('demo');

let stage: Stage;
try { stage = new Stage(document.getElementById('view') as HTMLCanvasElement); }
catch (e) { ui.loading('This game needs WebGL 2. Turn on hardware acceleration in your browser settings, then reload.'); throw e; }

let game: Game | null = null, bot: Bot | null = null;
let mode: 'title' | 'calibrate' | 'menu' | 'run' | 'paused' | 'resuming' | 'results' = 'title';
let useBody = false, lost = 0, endT = 0, resumeT = 0, wobbleT = 0;

const board = () => BOARDS.find((b) => b.id === save.board) ?? BOARDS[0];
const outfit = () => OUTFITS.find((o) => o.id === save.outfit) ?? OUTFITS[0];

function applySettings() {
  const s = save.settings;
  tracker.motion.sensitivity = s.sensitivity; tracker.motion.softJump = s.softJump;
  audio.volumes(s.music, s.sfx); stage.reduceMotion = s.reduceMotion;
  if (stage.quality !== s.quality) stage.quality = s.quality;
  stage.resize();
}

/** The hill behind the menus */
function backdrop() {
  const l = forSeason(levelById('pine'), save.season), t = new Track(l);
  t.ensure(700);
  stage.load(t, l, { outfit: outfit(), board: board() });
  audio.play(l.theme, save.season);
}
function goHome() { const back = !game; game = null; bot = null; ui.stopHud(); if (!back) backdrop(); stage.setCam('menu', !back); mode = 'menu'; ui.home(useBody); }

function startRun(id: string) {
  if (!unlocked(id) && !demo) return;
  const l = forSeason(levelById(id), save.season);
  game = new Game(l, board(), id === 'endless' ? (Math.random() * 1e9) | 0 : undefined);
  stage.load(game.track, l, { outfit: outfit(), board: board(), rivals: game.rivals, ghost: loadGhost(id) });
  stage.setCam('chase', true);
  ui.clear(); ui.startHud(game, useBody && save.settings.showCam); audio.play(l.theme, save.season);
  mode = 'run'; endT = 0; lost = 0;
  if (demo) bot = new Bot(game.body, { tricks: true, coins: true });
}

function finishRun() {
  const g = game!, r = g.result(), key = bestKey(r.level.id), old = save.best[key], done = !r.failed || r.level.mode === 'endless';
  const newStars = r.stars.filter((s, i) => s && !old?.stars[i]).length, earned = r.coins + newStars * 40;
  const record = done && r.score > (old?.score ?? 0);
  if (!demo) {
    save.coins += earned;
    const t = save.totals; t.runs++; t.tricks += r.tricks; t.flips += r.flips; t.coins += r.coins; t.meters += Math.round(r.meters);
    if (done) {
      if (r.level.mode !== 'endless' && (!old || r.time < old.time)) saveGhost(r.level.id, r.ghost);
      save.best[key] = { stars: r.stars.map((s, i) => s || !!old?.stars[i]), score: Math.max(r.score, old?.score ?? 0), time: Math.min(r.time, old?.time ?? Infinity) };
    }
  }
  const got: Record<string, boolean> = {
    first: !r.failed, flip: r.flips > 0, spin720: r.maxSpin >= 720, cork: r.corks > 0, combo5: r.maxCombo >= 5, big: r.maxAir >= 3, clean: !r.failed && r.crashes === 0,
    win: r.level.mode === 'race' && !r.failed && r.place === 1, outrun: r.level.mode === 'avalanche' && !r.failed, endless50: r.level.mode === 'endless' && r.score >= 50000,
    seasons: (['winter', 'summer'] as Season[]).every((s) => LEVELS.some((l) => starsOf(l.id, s) > 0)), stars12: totalStars() >= 12,
  };
  const news = ACHIEVEMENTS.filter((a) => got[a.id] && !save.achievements.includes(a.id) && !demo);
  save.achievements.push(...news.map((a) => a.id));
  persist();
  const i = LEVELS.findIndex((l) => l.id === r.level.id), n = !r.failed && i < LEVELS.length - 1 ? forSeason(LEVELS[i + 1], save.season) : null;
  ui.stopHud(); ui.results(r, earned, record, news.map((a) => a.name), n); mode = 'results';
}

async function startCamera() {
  audio.unlock();
  ui.loading('Starting the camera and the body tracker…');
  await tracker.start();
  if (tracker.status === 'error') { mode = 'title'; ui.title(tracker.error); return; }
  useBody = true; recalibrate();
}
function recalibrate() { tracker.motion.startCalibration(); mode = 'calibrate'; ui.calibrate(); }

let garageTab: 'boards' | 'outfits' = 'boards';
function act(a: string) {
  audio.unlock(); audio.fx('select');
  const [verb, arg, dir] = a.split(':'), s = save.settings;
  switch (verb) {
    case 'camera': void startCamera(); break;
    case 'keyboard': useBody = false; goHome(); break;
    case 'recalibrate': recalibrate(); break;
    case 'home': goHome(); break;
    case 'levels': ui.levels(); break;
    case 'season': if (save.season !== arg) { save.season = arg as Season; persist(); backdrop(); } if (ui.current === 'levels') ui.levels(); else ui.home(useBody); break;
    case 'play': startRun(arg); break;
    case 'retry': if (game) startRun(game.level.id); break;
    case 'quit': goHome(); break;
    case 'resume': ui.clear(); mode = 'resuming'; resumeT = 3; ui.count(3); audio.fx('count'); break;
    case 'garage': garageTab = (arg as typeof garageTab) ?? garageTab; stage.setCam('garage'); ui.garage(garageTab); break;
    case 'board': case 'outfit': {
      const item = verb === 'board' ? BOARDS.find((b) => b.id === arg)! : OUTFITS.find((o) => o.id === arg)!, own = verb === 'board' ? save.boards : save.outfits;
      if (!own.includes(arg)) { if (save.coins < item.price) break; save.coins -= item.price; own.push(arg); audio.fx('power'); }
      save[verb] = arg; persist(); backdrop(); ui.garage(garageTab); break;
    }
    case 'settings': stage.setCam('menu'); ui.settings(useBody); break;
    case 'trophies': ui.trophies(); break;
    case 'set': {
      const d = dir === '+' ? 0.1 : -0.1;
      if (arg === 'sensitivity') s.sensitivity = clamp(s.sensitivity + d, 0.5, 2);
      else if (arg === 'music' || arg === 'sfx') s[arg] = clamp(s[arg] + d, 0, 1);
      else if (arg === 'quality') s.quality = s.quality === 'auto' ? 'high' : s.quality === 'high' ? 'low' : 'auto';
      else if (arg === 'softJump' || arg === 'reduceMotion') s[arg] = !s[arg];
      applySettings(); persist(); ui.settings(useBody); break;
    }
  }
}
ui.onAction = act;
ui.onTick = () => audio.fx('tick');

function pause(why: 'lost' | 'menu') { if (mode !== 'run' && mode !== 'resuming') return; mode = 'paused'; ui.pause(why); }
window.addEventListener('keydown', (e) => { if (e.code === 'Escape' || e.code === 'KeyP') { if (mode === 'paused') act('resume'); else pause('menu'); } });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause('menu'); });
addEventListener('pointerdown', () => audio.unlock());

function onEvent(e: GameEvent, g: Game) {
  stage.onEvent(e);
  switch (e.type) {
    case 'countdown': ui.count(e.n); audio.fx(e.n ? 'count' : 'go'); break;
    case 'coin': audio.fx('coin', e.chain); break;
    case 'jump': case 'launch': audio.fx('jump'); break;
    case 'land': {
      audio.fx('land', e.impact);
      if (g.level.season === 'summer' && e.impact > 0.25) wobbleT = 0.3;
      const t = e.trick; if (!t) break;
      ui.pop(t.name, `${{ stomped: 'Stomped', clean: 'Clean', sketchy: 'Sketchy' }[t.grade]}, +${t.points.toLocaleString('en-US')}`, t.grade === 'sketchy' ? 'bad' : t.points > 1500 ? 'gold' : '');
      audio.fx(t.points > 1500 ? 'big' : 'trick', Math.min(12, g.combo)); break;
    }
    case 'crash': ui.pop('Wipeout', e.why, 'bad'); audio.fx('crash'); wobbleT = 0.2; break;
    case 'gate': audio.fx(e.hit ? 'gate' : 'miss', g.gatesHit); if (!e.hit) ui.pop('Missed gate', g.level.mode === 'slalom' ? '+2 seconds' : '', 'bad small'); break;
    case 'pad': case 'boost': audio.fx('boost'); break;
    case 'power': audio.fx('power'); ui.pop({ shield: 'Shield', magnet: 'Coin magnet', double: 'Double score', rocket: 'Rocket' }[e.kind], '', 'small'); break;
    case 'smash': audio.fx('smash'); ui.pop('Smash', '+200', 'small'); break;
    case 'near': audio.fx('near'); ui.pop('Close call', '+80', 'small'); break;
    case 'shieldBreak': audio.fx('smash'); ui.pop('Shield saved you', '', 'small'); break;
    case 'grind': audio.fx('grind'); break;
    case 'grindEnd': if (e.meters > 8) { ui.pop(e.clean ? 'Clean grind' : 'Slipped off', `+${e.points}`, e.clean ? 'gold small' : 'bad small'); audio.fx('trick'); } break;
    case 'bump': audio.fx('smash'); break;
    case 'lesson': ui.lesson(g.currentLesson); break;
    case 'lessonDone': ui.lesson(g.currentLesson, true); audio.fx('power'); setTimeout(() => { if (game === g && g.lessonDone) ui.lesson(null); }, 1300); break;
    case 'finish': audio.fx('win'); ui.pop('Finish', '', 'gold'); stage.setCam('finish'); break;
    case 'fail': audio.fx('fail'); ui.pop(e.why, '', 'bad'); stage.setCam('finish'); break;
  }
}

let last = performance.now();
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000)); last = now;
  keys.update(dt);
  const tracked = useBody && tracker.status === 'running' && !!tracker.motion.base;
  const m: MotionState = tracked && !keys.keys.size ? tracker.motion.state : keys.state;
  if (useBody && tracker.status === 'error' && mode !== 'title') { useBody = false; if (game) pause('menu'); else { mode = 'title'; ui.title(tracker.error); } }

  if (mode === 'calibrate') {
    ui.updateCalibration(tracker);
    if (tracker.motion.base) { audio.fx('win'); if (tracker.motion.seated) ui.toast('Seated mode: rise quickly from a crouch to jump'); goHome(); }
  }
  ui.point(useBody && ['menu', 'paused', 'results'].includes(mode) ? tracker.motion.cursor : null, dt);

  if (game && ['run', 'paused', 'resuming', 'results'].includes(mode)) {
    const g = game;
    if (mode === 'resuming') { const n = Math.ceil(resumeT); resumeT -= dt; if (tracked) tracker.motion.recenter(dt); if (Math.ceil(resumeT) < n) { ui.count(Math.max(0, n - 1)); audio.fx(n > 1 ? 'count' : 'go'); } if (resumeT <= 0) { mode = 'run'; m.jump = false; } }
    const live = mode === 'run' || mode === 'results';
    if (live) {
      if (g.phase === 'countdown' && tracked) tracker.motion.recenter(dt);
      g.update(dt, bot ? bot.update() : m);
      for (const e of g.events) onEvent(e, g);
      g.events.length = 0;
      if (tracked && !tracker.motion.state.tracked && mode === 'run' && g.phase === 'run' && !bot) { lost += dt; if (lost > 0.9) { lost = 0; pause('lost'); } } else lost = 0;
      if (g.phase === 'done' && mode === 'run' && (endT += dt) > 2.4) finishRun();
    }
    const shown = bot ? { ...keys.state, steer: g.body.steer, roll: g.body.steer * 0.35, arms: m.arms } : m;
    stage.render(g, shown, dt, !live);
    if (mode !== 'results') ui.updateHud(g, g.body.steer, dt);
    if (ui.pip.isConnected) tracker.draw(ui.pip.getContext('2d')!, ui.pip.width, ui.pip.height, '#ff4a1c', 0.12);
    if (wobbleT > 0 && (wobbleT -= dt) <= 0 && stage.wobble > 0.012) audio.fx('wobble', stage.wobble * 8);
    const b = g.body;
    audio.update({ speed: live ? b.speed : 0, carve: b.heading, ground: b.mode === 'ride', grind: b.mode === 'grind', energy: g.phase === 'run' ? clamp(0.45 + b.speed / 70 + g.combo * 0.04) : 0.35, duck: mode === 'paused' });
  } else {
    stage.renderMenu(m, dt);
    audio.update({ speed: 0, carve: 0, ground: false, grind: false, energy: 0.2, duck: false });
  }
  m.jump = false; keys.state.jump = false;
}

async function boot() {
  const s = params.get('season'); if (s === 'winter' || s === 'summer') save.season = s;
  await Promise.all([document.fonts.load('40px Anton'), document.fonts.load('700 16px "Archivo Variable"')]).catch(() => {});
  try { await loadArt((f) => ui.loading(`Loading the mountain… ${Math.round(f * 100)}%`)); }
  catch (e) { ui.loading('The scenery could not be downloaded. Check your connection, then reload the page.'); throw e; }
  applySettings(); backdrop();
  if (demo && LEVELS.some((l) => l.id === demo)) { startRun(demo); }
  else {
    ui.title();
    // Returning players who already allowed the camera go straight in, no click needed.
    const p = await navigator.permissions?.query({ name: 'camera' as PermissionName }).catch(() => null);
    if (p?.state === 'granted') void startCamera();
  }
  requestAnimationFrame(frame);
}
if (import.meta.env.DEV) Object.assign(window, { fullLean: { tracker, stage, save, act, get game() { return game; }, get mode() { return mode; } } });
void boot();
