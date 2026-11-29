export const APP_VERSION = '2.0.0';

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
  SUPER_JUMP: { name: 'Супер-прыжок', cooldown: 1250, duration: 600, color: 'bg-blue-500', glow: '#3b82f6', emoji: '🚀', description: 'Мощный прыжок вверх. Используй для быстрого подъёма.' },
  DASH: { name: 'Рывок', cooldown: 3000, duration: 400, color: 'bg-red-500', glow: '#ef4444', emoji: '⚡', description: 'Молниеносный рывок в направлении курсора.' },
  TELEPORT: { name: 'Телепорт', cooldown: 4500, duration: 200, color: 'bg-purple-600', glow: '#9333ea', emoji: '🌀', description: 'Телепортация рядом с курсором (только у AI).' },
  GROW: { name: 'Гигант', cooldown: 5000, duration: 2500, color: 'bg-yellow-500', glow: '#eab308', emoji: '💪', description: 'Увеличивает размер ниндзя на 80%. Легче поймать курсор!' },
  CLONE: { name: 'Клоны', cooldown: 6000, duration: 4000, color: 'bg-pink-500', glow: '#ec4899', emoji: '👥', description: 'Создаёт 4 клона, которые тоже ловят курсор.' },
  VORTEX: { name: 'Вихрь', cooldown: 4000, duration: 2000, color: 'bg-cyan-500', glow: '#06b6d4', emoji: '🌪️', description: 'Сильно притягивает курсор к ниндзя.' },
  GHOST: { name: 'Призрак', cooldown: 5500, duration: 3000, color: 'bg-gray-400', glow: '#9ca3af', emoji: '👻', description: 'Ниндзя почти невидим — AI-курсор перестаёт убегать.' },
  SHOCKWAVE: { name: 'Волна', cooldown: 3500, duration: 800, color: 'bg-indigo-600', glow: '#4f46e5', emoji: '💥', description: '3 ударные волны: курсор, попавший под волну, оглушён.' },
  TIME_SLOW: { name: 'Хронос', cooldown: 7000, duration: 2000, color: 'bg-orange-500', glow: '#f97316', emoji: '⏱️', description: 'Замедляет курсор, ниндзя двигается как обычно.' },
  MAGNET: { name: 'Магнит', cooldown: 4000, duration: 2500, color: 'bg-emerald-500', glow: '#10b981', emoji: '🧲', description: 'Притягивает курсор как магнит.' },
};

// Abilities bound to keys 1-9 for a human ninja (TELEPORT is AI-only)
export const ABILITY_KEYS = ['SUPER_JUMP', 'DASH', 'GROW', 'CLONE', 'VORTEX', 'GHOST', 'SHOCKWAVE', 'TIME_SLOW', 'MAGNET'];

export const PULL_FORCE = { VORTEX: 3, MAGNET: 2 };

// Physical key codes, so controls work with any keyboard layout
export const KEY_BINDINGS = {
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
};
