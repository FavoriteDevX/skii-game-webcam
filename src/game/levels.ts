export type SectionKind =
  | 'open' | 'coins' | 'gates' | 'kicker' | 'bigkicker' | 'rails' | 'trees' | 'rocks' | 'logs' | 'snowmen' | 'ice' | 'pads' | 'power';
export type Mode = 'training' | 'freeride' | 'slalom' | 'slopestyle' | 'race' | 'avalanche' | 'summit' | 'endless';

export type Season = 'winter' | 'summer';

export interface Goal { kind: 'finish' | 'time' | 'score' | 'coins' | 'gates' | 'place' | 'crashes' | 'trick' | 'rails'; value: number; text: string }

export interface Theme {
  sun: [number, number, number]; sunColor: number; sunPower: number;
  zenith: number; horizon: number; ground: number; glow: number;
  ambient: number; fog: number; fogDensity: number; snow: number; shade: number;
  night: number; aurora: number; clouds: number; snowfall: number; wind: number; exposure: number;
  accent: number; sky?: string; skyTint?: number; bpm: number; key: number; mood: 'bright' | 'warm' | 'neon' | 'cold' | 'tense' | 'epic';
}

export interface Level {
  id: string; name: string; tag: string; blurb: string; mode: Mode; seed: number;
  length: number; grade: number; speed: number; width: number; curve: number; wall: number; trees: number;
  sections: Partial<Record<SectionKind, number>>; script?: [SectionKind, number][];
  goals: [Goal, Goal, Goal]; rivals?: number; avalanche?: number; lamps?: boolean; difficulty: number; theme: Theme; season?: Season;
}

const day: Theme = {
  sun: [-0.55, 0.62, -0.55], sunColor: 0xfff1d8, sunPower: 3.4, zenith: 0x1f62b8, horizon: 0xb9dcf2, ground: 0xdfeaf5, glow: 0xfff0cf,
  ambient: 0x9cc3ee, fog: 0xbcd9ee, fogDensity: 0.0016, snow: 0xffffff, shade: 0x6f9fdc, night: 0, aurora: 0, clouds: 0.5, snowfall: 0.12, wind: 0.6,
  exposure: 0.86, accent: 0xff4a1c, bpm: 104, key: 0, mood: 'bright',
};

export const LEVELS: Level[] = [
  {
    id: 'bunny', name: 'Bunny Hill', tag: 'Training', mode: 'training', seed: 11, difficulty: 0,
    blurb: 'Learn to ride with your body: lean, tuck, hop and spin.',
    length: 1150, grade: 0.2, speed: 17, width: 15, curve: 10, wall: 0.5, trees: 0.8,
    sections: { coins: 1 },
    script: [['open', 90], ['coins', 150], ['coins', 90], ['open', 80], ['logs', 70], ['logs', 80], ['coins', 60], ['kicker', 130], ['kicker', 130], ['kicker', 130], ['rails', 120]],
    goals: [{ kind: 'finish', value: 1, text: 'Reach the lodge' }, { kind: 'coins', value: 25, text: 'Collect 25 coins' }, { kind: 'trick', value: 1, text: 'Land any trick' }],
    theme: { ...day, sky: 'partly', zenith: 0x2a74c8, horizon: 0xd3e9f5 },
  },
  {
    id: 'pine', name: 'Pine Valley', tag: 'Freeride', mode: 'freeride', seed: 207, difficulty: 1,
    blurb: 'A wide forest run. Find your line between the pines.',
    length: 1900, grade: 0.27, speed: 23, width: 13, curve: 26, wall: 0.6, trees: 1.3,
    sections: { coins: 3, trees: 3, logs: 2, kicker: 2.5, snowmen: 1.4, power: 1, pads: 1 },
    goals: [{ kind: 'finish', value: 1, text: 'Reach the finish' }, { kind: 'score', value: 6000, text: 'Score 6,000' }, { kind: 'crashes', value: 1, text: 'Crash no more than once' }],
    theme: { ...day, sky: 'clear' },
  },
  {
    id: 'sunset', name: 'Sunset Slalom', tag: 'Slalom', mode: 'slalom', seed: 31, difficulty: 2,
    blurb: 'Golden hour, tight gates. Every miss adds two seconds.',
    length: 2000, grade: 0.29, speed: 25, width: 13, curve: 30, wall: 0.55, trees: 0.9,
    sections: { gates: 7, kicker: 1.4, coins: 0.7, pads: 1.2, power: 0.5 },
    goals: [{ kind: 'finish', value: 1, text: 'Reach the finish' }, { kind: 'gates', value: 0.85, text: 'Clear 85% of the gates' }, { kind: 'time', value: 78, text: 'Finish under 1:18' }],
    theme: {
      ...day, sky: 'golden', sun: [-0.42, 0.17, -0.88], sunColor: 0xffa35c, sunPower: 4.2, zenith: 0x37407f, horizon: 0xff9d62, ground: 0xd98a86, glow: 0xffb066,
      ambient: 0x8f86c9, fog: 0xe59a7c, fogDensity: 0.0019, shade: 0x6a63b4, clouds: 0.75, exposure: 0.84, accent: 0xffd23e, bpm: 112, key: 3, mood: 'warm', snowfall: 0.05,
    },
  },
  {
    id: 'neon', name: 'Neon Park', tag: 'Slopestyle', mode: 'slopestyle', seed: 88, difficulty: 3,
    blurb: 'Night park under the floodlights. Kickers, rails, no excuses.',
    length: 1900, grade: 0.26, speed: 24, width: 15, curve: 12, wall: 0.45, trees: 0.5, lamps: true,
    sections: { kicker: 3, bigkicker: 3, rails: 4, coins: 1, power: 1, pads: 0.8 },
    goals: [{ kind: 'score', value: 12000, text: 'Score 12,000' }, { kind: 'rails', value: 4, text: 'Grind 4 rails' }, { kind: 'score', value: 30000, text: 'Score 30,000' }],
    theme: {
      ...day, sun: [0.5, 0.6, -0.4], sunColor: 0x8fb0ff, sunPower: 0.95, zenith: 0x050716, horizon: 0x2a1a55, ground: 0x141a38, glow: 0x6a4cff,
      ambient: 0x3a4c9a, fog: 0x1b1644, fogDensity: 0.0024, shade: 0x2b3f92, night: 1, clouds: 0.35, exposure: 1.15, accent: 0x29f3d0, bpm: 122, key: 5, mood: 'neon', snowfall: 0.2,
    },
  },
  {
    id: 'glacier', name: 'Glacier Cross', tag: 'Race', mode: 'race', seed: 512, difficulty: 3, rivals: 3,
    blurb: 'Three rivals, blue ice, canyon walls. First to the bottom.',
    length: 2300, grade: 0.32, speed: 27, width: 11, curve: 34, wall: 1.9, trees: 0.15,
    sections: { ice: 3, rocks: 2.6, kicker: 2.2, pads: 2.4, coins: 1.4, power: 1.3, logs: 0.8 },
    goals: [{ kind: 'finish', value: 1, text: 'Reach the finish' }, { kind: 'place', value: 2, text: 'Finish on the podium: top 2' }, { kind: 'place', value: 1, text: 'Win the race' }],
    theme: {
      ...day, sky: 'mountain', sun: [0.35, 0.42, -0.8], sunColor: 0xe6f4ff, sunPower: 3.3, zenith: 0x0f4b86, horizon: 0x9fd8e8, ground: 0xbfe3ee, glow: 0xdff8ff,
      ambient: 0x7fc4e6, fog: 0x9fd0e0, fogDensity: 0.0021, snow: 0xf2fbff, shade: 0x3f93c9, clouds: 0.3, exposure: 0.84, accent: 0x00c2e0, bpm: 128, key: 7, mood: 'cold',
    },
  },
  {
    id: 'whiteout', name: 'Whiteout', tag: 'Survival', mode: 'avalanche', seed: 99, difficulty: 4, avalanche: 24.5,
    blurb: 'The slab has broken. Stay ahead of the avalanche.',
    length: 2200, grade: 0.36, speed: 28, width: 12, curve: 30, wall: 1.1, trees: 0.7,
    sections: { trees: 2.6, rocks: 2.6, logs: 2.4, pads: 2.4, kicker: 1.4, coins: 1, power: 1.4 },
    goals: [{ kind: 'finish', value: 1, text: 'Outrun the avalanche' }, { kind: 'crashes', value: 1, text: 'Crash no more than once' }, { kind: 'coins', value: 70, text: 'Collect 70 coins on the run' }],
    theme: {
      ...day, sky: 'overcast', skyTint: 0xdfe9f5, sun: [-0.3, 0.5, -0.7], sunColor: 0xdfe6ee, sunPower: 1.5, zenith: 0x5f7488, horizon: 0xb4c2cd, ground: 0xaebdc9, glow: 0xd5dee6,
      ambient: 0x9db2c6, fog: 0xaebcc8, fogDensity: 0.0062, snow: 0xf4f7fa, shade: 0x7e97b4, clouds: 1, snowfall: 1, wind: 2.4, exposure: 0.92, accent: 0xff3b30, bpm: 138, key: 2, mood: 'tense',
    },
  },
  {
    id: 'aurora', name: 'Aurora Summit', tag: 'Final descent', mode: 'summit', seed: 1207, difficulty: 5, rivals: 1,
    blurb: 'Everything you know, top to bottom, against the reigning champion.',
    length: 3200, grade: 0.33, speed: 28, width: 13, curve: 32, wall: 1.0, trees: 0.8, lamps: true,
    sections: { gates: 2, kicker: 2, bigkicker: 2, rails: 2, trees: 2, rocks: 1.6, logs: 1.4, ice: 1.4, pads: 1.6, coins: 1.4, power: 1.2 },
    goals: [{ kind: 'finish', value: 1, text: 'Reach the bottom' }, { kind: 'score', value: 25000, text: 'Score 25,000' }, { kind: 'place', value: 1, text: 'Beat the champion' }],
    theme: {
      ...day, sun: [-0.45, 0.55, -0.6], sunColor: 0xa9c8ff, sunPower: 1.25, zenith: 0x020814, horizon: 0x0e3a4c, ground: 0x0f2438, glow: 0x3df2a6,
      ambient: 0x2f6c8f, fog: 0x0d2f40, fogDensity: 0.0019, shade: 0x1d5a86, night: 1, aurora: 1, clouds: 0.1, snowfall: 0.12, exposure: 1.2, accent: 0x4dffb0, bpm: 126, key: 9, mood: 'epic',
    },
  },
  {
    id: 'endless', name: 'Infinite Line', tag: 'Endless', mode: 'endless', seed: 0, difficulty: 4,
    blurb: 'Three hearts, a mountain with no bottom, and it keeps getting faster.',
    length: Infinity, grade: 0.3, speed: 23, width: 13, curve: 28, wall: 0.7, trees: 1,
    sections: { trees: 2.4, rocks: 2, logs: 2, kicker: 2, bigkicker: 1, rails: 1.4, coins: 2, pads: 1.2, power: 1.4, ice: 1, snowmen: 0.8 },
    goals: [{ kind: 'score', value: 15000, text: 'Score 15,000' }, { kind: 'score', value: 50000, text: 'Score 50,000' }, { kind: 'score', value: 120000, text: 'Score 120,000' }],
    theme: {
      ...day, sky: 'dusk', sun: [0.55, 0.3, -0.78], sunColor: 0xffd0b8, sunPower: 3.3, zenith: 0x3b5fae, horizon: 0xf6bccb, ground: 0xd8bfdc, glow: 0xffd3c2,
      ambient: 0x9aa6e0, fog: 0xdcb9d3, fogDensity: 0.002, shade: 0x7a86cf, clouds: 0.6, exposure: 0.85, accent: 0xff2f6d, bpm: 118, key: 10, mood: 'warm',
    },
  },
];
export const levelById = (id: string) => LEVELS.find((l) => l.id === id)!;

/** Summer: the same mountain with the snow gone, a road down the middle and a skateboard underfoot. */
const SUMMER: Record<string, { name: string; tag?: string; blurb: string; goal0?: string; theme: Partial<Theme> }> = {
  bunny: { name: 'Lemonade Lane', blurb: 'Learn to skate with your body: lean, tuck, hop and spin.', goal0: 'Reach the bottom of the lane', theme: { shade: 0x4c7fc4, sky: 'partly' } },
  pine: { name: 'Jacaranda Valley', blurb: 'Fresh asphalt, warm breeze and very solid trees in the way.', theme: { sky: 'partly', zenith: 0x1673c9, horizon: 0xc4ecf0, fog: 0xc2e6ea } },
  sunset: { name: 'Sunset Boulevard', blurb: 'Golden hour, tight gates. Every miss adds two seconds.', theme: {} },
  neon: { name: 'Neon Plaza', blurb: 'Night session under the floodlights. Kickers, rails, no excuses.', theme: {} },
  glacier: { name: 'Canyon Cross', blurb: 'Three rivals, wet patches, red rock walls. First to the bottom.', theme: { sky: 'veld', sunColor: 0xffe2b8, zenith: 0x2a6fb5, horizon: 0xf1d3a8, fog: 0xe6c39b, glow: 0xffe3b0, ambient: 0xc7a98f, shade: 0x8a5a4a, accent: 0xffb300 } },
  whiteout: { name: 'Dust Storm', blurb: 'The hillside is coming down. Stay ahead of the landslide.', goal0: 'Outrun the landslide', theme: { skyTint: 0xffc48a, sunColor: 0xffd9a0, zenith: 0x8c6a45, horizon: 0xcfa676, fog: 0xc39b6c, fogDensity: 0.0052, glow: 0xe7c08c, ambient: 0xb99a77, shade: 0x8a6238 } },
  aurora: { name: 'Starlight Pass', blurb: 'Everything you know, top to bottom, against the reigning champion.', theme: { aurora: 0.35, horizon: 0x3b2a66, fog: 0x231c4a, glow: 0xb18cff, ambient: 0x4b4f9c, accent: 0xffc24d } },
  endless: { name: 'Endless Summer', blurb: 'Three hearts, a road with no end, and it keeps getting faster.', theme: { horizon: 0xffc9a0, fog: 0xf2c2a4, ambient: 0xb8a8d8, zenith: 0x3a78c0 } },
};
export function forSeason(l: Level, season: Season): Level {
  if (season === 'winter') return { ...l, season };
  const s = SUMMER[l.id], goals = l.goals.map((g) => ({ ...g })) as Level['goals'];
  if (s.goal0) goals[0].text = s.goal0;
  return { ...l, season, name: s.name, tag: s.tag ?? l.tag, blurb: s.blurb, goals, seed: l.seed + 5000, theme: { ...l.theme, ...s.theme, snowfall: l.id === 'whiteout' ? 1 : 0.08 } };
}

export interface Board { id: string; name: string; price: number; speed: number; carve: number; pop: number; colors: [string, string, string] }
export const BOARDS: Board[] = [
  { id: 'rental', name: 'Rental 154', price: 0, speed: 1, carve: 1, pop: 1, colors: ['#f4f1ea', '#ff4a1c', '#14202e'] },
  { id: 'magpie', name: 'Magpie', price: 150, speed: 1.02, carve: 1.12, pop: 1, colors: ['#10151d', '#f7f7f2', '#2f6bff'] },
  { id: 'springbok', name: 'Springbok', price: 300, speed: 1, carve: 1.04, pop: 1.22, colors: ['#ffc928', '#1d2b1f', '#e8452c'] },
  { id: 'kingfisher', name: 'Kingfisher', price: 500, speed: 1.06, carve: 1.12, pop: 1.08, colors: ['#0b7f8c', '#ff7a2f', '#f3f6ee'] },
  { id: 'comet', name: 'Comet', price: 850, speed: 1.12, carve: 1.05, pop: 1.1, colors: ['#e01e5a', '#ffe9d6', '#33104a'] },
  { id: 'nightjar', name: 'Nightjar', price: 1400, speed: 1.12, carve: 1.18, pop: 1.24, colors: ['#181433', '#4dffb0', '#8a5bff'] },
];
export interface Outfit { id: string; name: string; price: number; jacket: number; panel: number; pants: number; helmet: number; lens: number; scarf: number }
export const OUTFITS: Outfit[] = [
  { id: 'signal', name: 'Signal', price: 0, jacket: 0xff4a1c, panel: 0x18283a, pants: 0x1c2b3b, helmet: 0xf2f0ea, lens: 0xffa21a, scarf: 0xf6c945 },
  { id: 'glacier', name: 'Glacier', price: 120, jacket: 0x1f9ed1, panel: 0xeaf6fb, pants: 0x27313d, helmet: 0x15222e, lens: 0x35e0ff, scarf: 0xffffff },
  { id: 'moss', name: 'Moss', price: 220, jacket: 0x5f7f3a, panel: 0xe8ddc0, pants: 0x4b3b2c, helmet: 0xd9a441, lens: 0xc8ff5e, scarf: 0xc4482f },
  { id: 'berry', name: 'Berry', price: 380, jacket: 0xc2185b, panel: 0x3b1246, pants: 0xe9dfe6, helmet: 0x3b1246, lens: 0xff8ad1, scarf: 0x35d6c4 },
  { id: 'voltage', name: 'Voltage', price: 700, jacket: 0x111318, panel: 0xd7ff2e, pants: 0x111318, helmet: 0xd7ff2e, lens: 0x8cff2e, scarf: 0xd7ff2e },
];
export const RIVALS: { name: string; outfit: Outfit; board: [string, string, string]; skill: number }[] = [
  { name: 'Juno', skill: 0.985, board: ['#f4f1ea', '#1f9ed1', '#101820'], outfit: { ...OUTFITS[1], id: 'juno' } },
  { name: 'Bastian', skill: 0.955, board: ['#ffc928', '#101820', '#e8452c'], outfit: { ...OUTFITS[2], id: 'bastian', jacket: 0xe3b505, scarf: 0x101820 } },
  { name: 'Kaya', skill: 0.925, board: ['#c2185b', '#ffffff', '#3b1246'], outfit: { ...OUTFITS[3], id: 'kaya' } },
];
export const CHAMPION = { name: 'The Champion', skill: 1.0, board: ['#d9b64a', '#0c0c10', '#ffffff'] as [string, string, string], outfit: { ...OUTFITS[4], id: 'champ', panel: 0xd9b64a, helmet: 0xd9b64a, scarf: 0xffffff, lens: 0xffe08a } };
