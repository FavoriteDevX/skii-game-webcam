import { LEVELS, type Season } from './levels';

export interface Best { stars: boolean[]; score: number; time: number }
export interface SaveData {
  v: 1; coins: number; season: Season; best: Record<string, Best>; boards: string[]; outfits: string[]; board: string; outfit: string;
  achievements: string[]; totals: { runs: number; tricks: number; flips: number; coins: number; meters: number };
  settings: { sensitivity: number; music: number; sfx: number; quality: 'auto' | 'low' | 'high'; softJump: boolean; showCam: boolean; reduceMotion: boolean };
}
const KEY = 'full-lean-save';
const fresh = (): SaveData => ({
  v: 1, coins: 0, season: 'winter', best: {}, boards: ['rental'], outfits: ['signal'], board: 'rental', outfit: 'signal', achievements: [],
  totals: { runs: 0, tricks: 0, flips: 0, coins: 0, meters: 0 },
  settings: { sensitivity: 1, music: 0.6, sfx: 0.8, quality: 'auto', softJump: false, showCam: true, reduceMotion: matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false },
});
function load(): SaveData {
  const f = fresh();
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (s?.v === 1) return { ...f, ...s, totals: { ...f.totals, ...s.totals }, settings: { ...f.settings, ...s.settings } };
  } catch { /* storage blocked or damaged: play without a save */ }
  return f;
}
export const save: SaveData = load();
export function persist() { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* private mode */ } }

export const bestKey = (id: string, season = save.season) => `${season}:${id}`;
export const starsOf = (id: string, season = save.season) => save.best[bestKey(id, season)]?.stars.filter(Boolean).length ?? 0;
export const totalStars = (season = save.season) => LEVELS.reduce((n, l) => n + starsOf(l.id, season), 0);
/** Each run opens once the one before it is finished. Endless opens with Sunset Slalom. */
export function unlocked(id: string, season = save.season) {
  const i = LEVELS.findIndex((l) => l.id === id);
  if (i <= 1) return true;
  const need = id === 'endless' ? 'pine' : LEVELS[i - 1].id;
  return !!save.best[bestKey(need, season)];
}

export type Ghost = number[]; // d, u, altitude, heading, spin, flip, crouch, repeating every 0.1 s
const gkey = (id: string) => `full-lean-ghost-${bestKey(id)}`;
export function loadGhost(id: string): Ghost | null { try { return JSON.parse(localStorage.getItem(gkey(id)) ?? 'null'); } catch { return null; } }
export function saveGhost(id: string, g: Ghost) { try { localStorage.setItem(gkey(id), JSON.stringify(g.map((v) => Math.round(v * 100) / 100))); } catch { /* full */ } }

export const ACHIEVEMENTS: { id: string; name: string; text: string }[] = [
  { id: 'first', name: 'First Tracks', text: 'Finish any run' },
  { id: 'flip', name: 'Upside Down', text: 'Land a flip' },
  { id: 'spin720', name: 'Dizzy', text: 'Land a 720' },
  { id: 'cork', name: 'Off Axis', text: 'Land a flip and a spin together' },
  { id: 'combo5', name: 'On a Roll', text: 'Reach a x5 combo' },
  { id: 'big', name: 'Hang Time', text: 'Stay in the air for 3 seconds' },
  { id: 'clean', name: 'Untouchable', text: 'Finish a run without crashing' },
  { id: 'win', name: 'Top Step', text: 'Win a race' },
  { id: 'outrun', name: 'Not Today', text: 'Outrun the slide' },
  { id: 'seasons', name: 'All Weather', text: 'Finish a run in winter and in summer' },
  { id: 'stars12', name: 'Local Legend', text: 'Earn 12 stars in one season' },
  { id: 'endless50', name: 'No Bottom', text: 'Score 50,000 in endless' },
];
