export const APP_VERSION = '2.2.0';

export const GRAVITY = 0.6;
export const CHASER_SIZE = 45;
export const CURSOR_SIZE = 24;
export const LINE_THICKNESS = 8;
export const LINE_LIFETIME = 5000;
export const MAX_LINES = 60;
export const CLONE_LIFETIME = 4000;
export const STUN_DURATION = 700;
export const NET_SEND_INTERVAL = 33; // ~30 messages per second

export const ABILITIES = {
  SUPER_JUMP: { name: 'Super Jump', cooldown: 1250, duration: 600, color: 'bg-blue-500', glow: '#3b82f6', emoji: '🚀', description: 'A powerful leap upwards. Use it to climb fast.' },
  DASH: { name: 'Dash', cooldown: 3000, duration: 400, color: 'bg-red-500', glow: '#ef4444', emoji: '⚡', description: 'A lightning-fast dash towards the cursor.' },
  TELEPORT: { name: 'Teleport', cooldown: 4500, duration: 200, color: 'bg-purple-600', glow: '#9333ea', emoji: '🌀', description: 'Teleports next to the cursor (AI only).' },
  GROW: { name: 'Giant', cooldown: 5000, duration: 2500, color: 'bg-yellow-500', glow: '#eab308', emoji: '💪', description: 'Makes the ninja 80% bigger. Easier to catch the cursor!' },
  CLONE: { name: 'Clones', cooldown: 6000, duration: 4000, color: 'bg-pink-500', glow: '#ec4899', emoji: '👥', description: '4 decoy clones: two hunt, one flees, one acts unpredictably. The cursor cannot tell them from the ninja.' },
  SHOCKWAVE: { name: 'Shockwave', cooldown: 3500, duration: 800, color: 'bg-indigo-600', glow: '#4f46e5', emoji: '💥', description: '3 shockwaves: a cursor hit by a wave is stunned.' },
  TIME_SLOW: { name: 'Chronos', cooldown: 7000, duration: 2000, color: 'bg-orange-500', glow: '#f97316', emoji: '⏱️', description: 'Slows the cursor down while the ninja moves as usual.' },
  MAGNET: { name: 'Magnet', cooldown: 4000, duration: 2500, color: 'bg-emerald-500', glow: '#10b981', emoji: '🧲', description: 'Pulls the cursor in like a magnet.' },
};

// Abilities bound to keys 1-7 for a human ninja (TELEPORT is AI-only)
export const ABILITY_KEYS = ['SUPER_JUMP', 'DASH', 'GROW', 'CLONE', 'SHOCKWAVE', 'TIME_SLOW', 'MAGNET'];

export const MAGNET_FORCE = 2.5;

// Clone behaviours, one clone each
export const CLONE_ROLES = ['hunter', 'hunter', 'runner', 'trickster'];

// Single-player AI tuning. `cursor` is the AI cursor (player is the ninja), `ninja` is the AI ninja
export const DIFFICULTIES = {
  easy: {
    label: 'Easy', emoji: '🟢',
    cursor: { awareness: 170, speed: 3.5, edgeAvoid: 1.5, predict: 0, dodge: 0 },
    ninja: { accel: 0.45, abilityChance: 0.01, abilityGap: 3000, jumpMul: 0.9, predict: 3, dashRange: 180, dashChance: 0.06, dashGap: 1000 },
  },
  normal: {
    label: 'Normal', emoji: '🟡',
    cursor: { awareness: 230, speed: 6.5, edgeAvoid: 2, predict: 4, dodge: 0.5 },
    ninja: { accel: 0.5, abilityChance: 0.015, abilityGap: 2000, jumpMul: 1.2, predict: 6, dashRange: 220, dashChance: 0.07, dashGap: 700 },
  },
  hard: {
    label: 'Hard', emoji: '🔴',
    cursor: { awareness: 320, speed: 9, edgeAvoid: 3, predict: 10, dodge: 1 },
    ninja: { accel: 0.65, abilityChance: 0.03, abilityGap: 1200, jumpMul: 1.8, predict: 12, dashRange: 320, dashChance: 0.1, dashGap: 400 },
  },
};
export const DIFFICULTY_KEYS = Object.keys(DIFFICULTIES);

// Physical key codes, so controls work with any keyboard layout
export const KEY_BINDINGS = {
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
};
