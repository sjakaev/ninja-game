// Game simulation. Everything here mutates a plain `game` object and never touches React,
// so one requestAnimationFrame loop can drive it and re-render once per frame.
import {
  ABILITIES, CHASER_SIZE, CLONE_LIFETIME, CURSOR_SIZE, GRAVITY, LINE_LIFETIME,
  LINE_THICKNESS, MAX_LINES, PULL_FORCE, STUN_DURATION,
} from './config';

const FRAME_MS = 1000 / 60;
const CATCH_GRACE_MS = 1000;
const MAX_PARTICLES = 150;
const AI_ABILITIES = Object.keys(ABILITIES);

let nextId = 1;
const uid = () => nextId++;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// Frame-rate independent damping: `factor` is the per-60Hz-frame multiplier
const damp = (factor, dt) => Math.pow(factor, dt);

export const createGame = ({ width, height, mode, role, now, pointer = null }) => ({
  width,
  height,
  mode, // 'single' | 'multi'
  role, // role of the local player: 'ninja' | 'cursor'
  elapsed: 0,
  over: false,
  graceUntil: now + CATCH_GRACE_MS,
  ninja: { x: width * 0.2, y: height - CHASER_SIZE / 2, vx: 0, vy: 0, onSurface: 'ground' },
  cursor: pointer ? { ...pointer } : { x: width * 0.75, y: height * 0.35 },
  pointer, // last real mouse/touch position of a human cursor
  cursorOffset: { x: 0, y: 0 }, // displacement of a human cursor caused by pulls
  remoteNinja: null,
  remoteCursor: null,
  keys: {},
  ability: null, // { name, endsAt }
  cooldowns: {}, // name -> timestamp when fully recharged
  lastAiAbilityAt: now,
  slowUntil: 0,
  stunUntil: 0,
  clones: [],
  waves: [],
  particles: [],
  trails: [],
  lines: [],
  bunny: { streak: 0, lastLandTime: 0 },
  animTime: 0,
});

export const ninjaSize = (game) => CHASER_SIZE * (game.ability?.name === 'GROW' ? 1.8 : 1);
const isActive = (game, name) => game.ability?.name === name;

export const spawnParticles = (game, x, y, color, count = 15) => {
  for (let i = 0; i < count; i++) {
    game.particles.push({
      id: uid(), x, y, color,
      vx: (Math.random() - 0.5) * 8,
      vy: (Math.random() - 0.5) * 8,
      life: 1,
      size: 2 + Math.random() * 4,
    });
  }
  if (game.particles.length > MAX_PARTICLES) game.particles.splice(0, game.particles.length - MAX_PARTICLES);
};

// ---------- Abilities ----------

// An ability can be re-used once half of its cooldown has passed
export const abilityReadyAt = (game, name) => (game.cooldowns[name] || 0) - ABILITIES[name].cooldown / 2;
export const canUseAbility = (game, name, now) => !game.over && !game.ability && now >= abilityReadyAt(game, name);

export const activateAbility = (game, name, now) => {
  if (!canUseAbility(game, name, now)) return false;
  const def = ABILITIES[name];
  const n = game.ninja;
  const c = game.cursor;
  const angle = Math.atan2(c.y - n.y, c.x - n.x);

  game.ability = { name, endsAt: now + def.duration };
  game.cooldowns[name] = now + def.cooldown;
  spawnParticles(game, n.x, n.y, def.glow, 20);

  switch (name) {
    case 'SUPER_JUMP':
      n.vy = -18;
      n.onSurface = null;
      break;
    case 'DASH':
      n.vx = Math.cos(angle) * 30;
      n.vy = Math.sin(angle) * 30;
      n.onSurface = null;
      break;
    case 'TELEPORT': {
      const dist = 100 + Math.random() * 80;
      const a = angle + Math.PI + (Math.random() - 0.5) * 0.8;
      n.x = clamp(c.x + Math.cos(a) * dist, CHASER_SIZE, game.width - CHASER_SIZE);
      n.y = clamp(c.y + Math.sin(a) * dist, CHASER_SIZE, game.height - CHASER_SIZE);
      n.vx = Math.cos(angle) * 5;
      n.vy = Math.sin(angle) * 5;
      n.onSurface = null;
      game.sweepFrom = null; // a teleport does not sweep through the cursor
      break;
    }
    case 'CLONE':
      for (let i = 0; i < 4; i++) {
        const a = (Math.PI / 2) * i;
        game.clones.push({
          id: uid(),
          x: clamp(n.x + Math.cos(a) * 80, CHASER_SIZE / 2, game.width - CHASER_SIZE / 2),
          y: clamp(n.y + Math.sin(a) * 80, CHASER_SIZE / 2, game.height - CHASER_SIZE / 2),
          vx: Math.cos(a) * 3,
          vy: Math.sin(a) * 3,
          createdAt: now,
        });
      }
      break;
    case 'SHOCKWAVE':
      for (let i = 0; i < 3; i++) {
        game.waves.push({ id: uid(), x: n.x, y: n.y, radius: 20 + i * 40, maxRadius: 250, speed: 10 });
      }
      break;
    case 'TIME_SLOW':
      game.slowUntil = now + def.duration;
      break;
    default:
      break; // GROW, GHOST, VORTEX, MAGNET are continuous effects
  }
  return true;
};

const updateAbility = (game, now) => {
  if (game.ability && now >= game.ability.endsAt) game.ability = null;
};

// ---------- Collisions ----------

export const lineCollision = (cx, cy, radius, line) => {
  const { x1, y1, x2, y2 } = line;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return null;

  const t = clamp(((cx - x1) * dx + (cy - y1) * dy) / lenSq, 0, 1);
  const distX = cx - (x1 + t * dx);
  const distY = cy - (y1 + t * dy);
  const dist = Math.hypot(distX, distY);
  const reach = radius + LINE_THICKNESS / 2;
  if (dist >= reach) return null;

  // Normal points from the line towards the circle centre
  let nx;
  let ny;
  if (dist > 0.0001) {
    nx = distX / dist;
    ny = distY / dist;
  } else {
    const len = Math.sqrt(lenSq);
    nx = -dy / len;
    ny = dx / len;
  }
  return { nx, ny, penetration: reach - dist };
};

// Moves a body in small sub-steps so fast bodies cannot tunnel through drawn lines
const moveBody = (game, body, size, dt, now, { bounceWalls }) => {
  const r = size / 2;
  const wasInAir = !body.onSurface;
  const prevSurface = body.onSurface;
  const travel = Math.hypot(body.vx, body.vy) * dt;
  const steps = clamp(Math.ceil(travel / (r * 0.5)), 1, 10);
  body.onSurface = null;

  for (let i = 0; i < steps; i++) {
    body.x += (body.vx * dt) / steps;
    body.y += (body.vy * dt) / steps;

    for (const line of game.lines) {
      const hit = lineCollision(body.x, body.y, r, line);
      if (!hit) continue;
      body.x += hit.nx * hit.penetration;
      body.y += hit.ny * hit.penetration;
      const dot = body.vx * hit.nx + body.vy * hit.ny;
      if (hit.ny < -0.7 && body.vy >= 0) {
        body.vy = 0; // standing on top of the line
        body.onSurface = 'line';
      } else if (dot < 0) {
        body.vx -= 1.5 * dot * hit.nx;
        body.vy -= 1.5 * dot * hit.ny;
      }
    }
  }

  if (body.y >= game.height - r) {
    body.y = game.height - r;
    if (body.vy > 0) body.vy = 0;
    body.onSurface = 'ground';
    if (wasInAir) game.bunny.lastLandTime = now;
  }
  if (body.y <= r) {
    body.y = r;
    body.vy = Math.abs(body.vy) * 0.3;
  }
  if (body.x <= r) {
    body.x = r;
    body.vx = bounceWalls ? Math.abs(body.vx) * 0.6 : 0;
    body.onSurface = 'left_wall';
  }
  if (body.x >= game.width - r) {
    body.x = game.width - r;
    body.vx = bounceWalls ? -Math.abs(body.vx) * 0.6 : 0;
    body.onSurface = 'right_wall';
  }
  // Touching a wall keeps the bunny-hop chain alive
  if (body.onSurface !== prevSurface && (body.onSurface === 'left_wall' || body.onSurface === 'right_wall')) {
    game.bunny.lastLandTime = now;
  }
};

// ---------- Ninja ----------

const stepPlayerNinja = (game, dt, now) => {
  const n = game.ninja;
  const keys = game.keys;
  const size = ninjaSize(game);
  const onWall = n.onSurface === 'left_wall' || n.onSurface === 'right_wall';

  // Running acceleration: fast start that fades towards top speed
  const accel = 0.6 * Math.max(0.3, 1 - (Math.abs(n.vx) / 12) * 0.7);
  if (keys.left) n.vx -= accel * dt;
  if (keys.right) n.vx += accel * dt;

  if (n.onSurface === 'ground' && (keys.jump || keys.up)) {
    // Bunny hop: jumping again within 400ms of landing makes every jump higher
    const quick = game.bunny.lastLandTime > 0 && now - game.bunny.lastLandTime < 400;
    game.bunny.streak = quick ? Math.min(game.bunny.streak + 1, 10) : 0;
    n.vy = -14 - game.bunny.streak * 1.5;
    n.onSurface = null;
  } else if (onWall) {
    if (keys.jump) {
      n.vy = -12 - game.bunny.streak * 1.5;
      n.vx = n.onSurface === 'left_wall' ? 10 : -10;
      n.onSurface = null;
    } else if (keys.up) {
      n.vy = -6; // climb
    }
  } else if (n.onSurface === 'line' && (keys.jump || keys.up)) {
    n.vy = -14;
    n.onSurface = null;
  }

  n.vy += GRAVITY * (onWall && n.onSurface ? 0.2 : 1) * dt;
  n.vx *= damp(n.onSurface ? 0.92 : 0.99, dt);
  n.vy *= damp(0.99, dt);
  moveBody(game, n, size, dt, now, { bounceWalls: false });
};

const stepAiNinja = (game, dt, now) => {
  const n = game.ninja;
  const c = game.cursor;
  const size = ninjaSize(game);
  const dx = c.x - n.x;
  const dy = c.y - n.y;
  const distance = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);

  if (!game.ability && now - game.lastAiAbilityAt > 2000 && distance > 100 && Math.random() < 0.015 * dt) {
    const available = AI_ABILITIES.filter((name) => canUseAbility(game, name, now));
    if (available.length) {
      activateAbility(game, available[Math.floor(Math.random() * available.length)], now);
      game.lastAiAbilityAt = now;
    }
  }

  let speed = 0.4;
  if (isActive(game, 'DASH')) speed = 0;
  else if (isActive(game, 'VORTEX') || isActive(game, 'MAGNET')) speed = 0.6;
  if (now < game.slowUntil) speed *= 0.6; // the AI's own Chronos would be useless otherwise

  n.vx += Math.cos(angle) * speed * dt;
  n.vy += Math.sin(angle) * speed * dt;
  const onWall = n.onSurface === 'left_wall' || n.onSurface === 'right_wall';
  if (!onWall) n.vy += GRAVITY * dt;
  n.vx *= damp(n.onSurface ? 0.85 : 0.97, dt);
  n.vy *= damp(n.onSurface ? 0.85 : 0.99, dt);

  moveBody(game, n, size, dt, now, { bounceWalls: true });

  if (n.onSurface === 'ground') {
    if (Math.abs(dy) > 50 && Math.random() < 0.01 * dt) {
      n.vy = -12;
      n.vx += Math.cos(angle) * 4;
    }
    if (c.y < n.y - 100 && Math.random() < 0.025 * dt) {
      n.vx = c.x < game.width / 2 ? -12 : 12; // run at a wall to climb it
      n.vy = -16;
      spawnParticles(game, n.x, n.y, '#10b981', 12);
    }
  } else if (n.onSurface === 'left_wall' || n.onSurface === 'right_wall') {
    if (c.y < n.y - 30) n.vy = -4;
    const towardsCursor = n.onSurface === 'left_wall' ? c.x > n.x + 80 : c.x < n.x - 80;
    if (towardsCursor && Math.random() < 0.03 * dt) {
      n.vx = Math.cos(angle) * 16;
      n.vy = Math.sin(angle) * 16 - 3;
      spawnParticles(game, n.x, n.y, '#10b981', 15);
    }
  }
};

// Ninja controlled by the other player: follow the latest network position
const stepRemoteNinja = (game, dt) => {
  const target = game.remoteNinja;
  if (!target) return;
  const n = game.ninja;
  const k = 1 - damp(0.65, dt);
  n.x += (target.x - n.x) * k;
  n.y += (target.y - n.y) * k;
  n.vx = target.vx;
  n.vy = target.vy;
  n.onSurface = target.onSurface;
};

// ---------- Cursor ----------

const pullVector = (game, dt) => {
  const name = game.ability?.name;
  const force = PULL_FORCE[name];
  if (!force) return null;
  const dx = game.ninja.x - game.cursor.x;
  const dy = game.ninja.y - game.cursor.y;
  const dist = Math.max(Math.hypot(dx, dy), 1);
  return { x: (dx / dist) * force * dt, y: (dy / dist) * force * dt };
};

export const clampCursor = (game, c) => {
  c.x = clamp(c.x, CURSOR_SIZE / 2, game.width - CURSOR_SIZE / 2);
  c.y = clamp(c.y, CURSOR_SIZE / 2, game.height - CURSOR_SIZE / 2);
};

const stepAiCursor = (game, dt, now) => {
  const c = game.cursor;
  const n = game.ninja;

  if (now >= game.stunUntil) {
    const speedMul = now < game.slowUntil ? 0.4 : 1;
    const awareness = isActive(game, 'GHOST') ? 70 : 220;
    const dx = c.x - n.x;
    const dy = c.y - n.y;
    const dist = Math.max(Math.hypot(dx, dy), 1);
    let vx = 0;
    let vy = 0;

    if (dist < awareness) {
      const speed = 6 * (1 - dist / awareness) + 1;
      vx += (dx / dist) * speed;
      vy += (dy / dist) * speed;
      // Avoid getting cornered: steer back towards the middle near the edges
      const margin = 90;
      if (c.x < margin) vx += 2;
      if (c.x > game.width - margin) vx -= 2;
      if (c.y < margin) vy += 2;
      if (c.y > game.height - margin) vy -= 2;
      vx += (Math.random() - 0.5) * 2;
      vy += (Math.random() - 0.5) * 2;
    } else if (Math.random() < 0.02 * dt) {
      vx += (Math.random() - 0.5) * 50;
      vy += (Math.random() - 0.5) * 50;
    }
    c.x += vx * speedMul * dt;
    c.y += vy * speedMul * dt;
  }

  const pull = pullVector(game, dt);
  if (pull) {
    c.x += pull.x;
    c.y += pull.y;
  }
  clampCursor(game, c);
};

// Human cursor follows the pointer, except while slowed, stunned or pulled by the ninja
export const stepHumanCursor = (game, dt, now) => {
  const c = game.cursor;
  const off = game.cursorOffset;
  const pull = pullVector(game, dt);
  off.x *= damp(0.93, dt);
  off.y *= damp(0.93, dt);
  if (pull) {
    off.x += pull.x * 2;
    off.y += pull.y * 2;
  }
  if (!game.pointer) return;

  let follow = 1;
  if (now < game.stunUntil) follow = 0;
  else if (now < game.slowUntil) follow = 0.1;
  const k = follow >= 1 ? 1 : 1 - damp(1 - follow, dt);
  c.x += (game.pointer.x + off.x - c.x) * k;
  c.y += (game.pointer.y + off.y - c.y) * k;
  clampCursor(game, c);
};

const stepRemoteCursor = (game, dt) => {
  const target = game.remoteCursor;
  if (!target) return;
  const k = 1 - damp(0.6, dt);
  game.cursor.x += (target.x - game.cursor.x) * k;
  game.cursor.y += (target.y - game.cursor.y) * k;
};

// ---------- Effects ----------

const updateClones = (game, dt, now) => {
  const c = game.cursor;
  let caught = false;
  game.clones = game.clones.filter((clone) => now - clone.createdAt < CLONE_LIFETIME);
  for (const clone of game.clones) {
    const angle = Math.atan2(c.y - clone.y, c.x - clone.x);
    clone.vx = (clone.vx + Math.cos(angle) * 0.3 * dt) * damp(0.98, dt);
    clone.vy += GRAVITY * dt;
    clone.x += clone.vx * dt;
    clone.y += clone.vy * dt;
    const r = CHASER_SIZE / 2;
    if (clone.y >= game.height - r) {
      clone.y = game.height - r;
      clone.vy = -Math.abs(clone.vy) * 0.6;
    }
    if (clone.x <= r || clone.x >= game.width - r) {
      clone.vx *= -0.8;
      clone.x = clamp(clone.x, r, game.width - r);
    }
    if (Math.hypot(c.x - clone.x, c.y - clone.y) < (CHASER_SIZE + CURSOR_SIZE) / 2) caught = true;
  }
  return caught;
};

const updateWaves = (game, dt, now) => {
  const c = game.cursor;
  game.waves = game.waves.filter((wave) => {
    wave.radius += wave.speed * dt;
    if (wave.radius > wave.maxRadius) return false;
    if (Math.abs(Math.hypot(c.x - wave.x, c.y - wave.y) - wave.radius) < 30) {
      game.stunUntil = now + STUN_DURATION;
    }
    return true;
  });
};

const updateCosmetics = (game, dt, now) => {
  game.particles = game.particles.filter((p) => {
    p.life -= 0.015 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt + GRAVITY * 0.2 * dt;
    p.vx *= damp(0.98, dt);
    p.vy *= damp(0.98, dt);
    return p.life > 0;
  });
  const n = game.ninja;
  if (!game.over && Math.hypot(n.vx, n.vy) > 3 && Math.random() < 0.3 * dt) {
    game.trails.push({ id: uid(), x: n.x, y: n.y, size: ninjaSize(game), createdAt: now });
  }
  game.trails = game.trails.filter((t) => now - t.createdAt < 500).slice(-25);
  game.lines = game.lines.filter((l) => now - l.createdAt < LINE_LIFETIME);
};

export const addLine = (game, line, now) => {
  game.lines.push({ id: uid(), ...line, createdAt: now });
  if (game.lines.length > MAX_LINES) game.lines.shift();
};

// Distance from the cursor to the path the ninja travelled this frame, so a fast dash cannot skip over it
const isCaught = (game) => {
  const n = game.ninja;
  const c = game.cursor;
  const from = game.sweepFrom || n;
  const dx = n.x - from.x;
  const dy = n.y - from.y;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq ? clamp(((c.x - from.x) * dx + (c.y - from.y) * dy) / lenSq, 0, 1) : 1;
  return Math.hypot(c.x - (from.x + t * dx), c.y - (from.y + t * dy)) < (ninjaSize(game) + CURSOR_SIZE) / 2;
};

// ---------- Main step ----------

/**
 * Advances the simulation by `dtMs`. Runs the authoritative simulation for single player
 * and for the ninja side of a multiplayer match, and the light client-side simulation for
 * the cursor side of a match. Returns true on the frame the cursor gets caught.
 */
export const stepGame = (game, dtMs, now) => {
  const dt = clamp(dtMs / FRAME_MS, 0, 3);
  game.animTime += dtMs;

  if (game.over) {
    updateCosmetics(game, dt, now);
    return false;
  }

  if (game.mode === 'multi' && game.role === 'cursor') {
    // The ninja's machine owns the match: ability, clones, waves and time come from its snapshots
    stepRemoteNinja(game, dt);
    stepHumanCursor(game, dt, now);
    updateCosmetics(game, dt, now);
    return false;
  }

  updateAbility(game, now);
  game.elapsed += dtMs;
  game.sweepFrom = { x: game.ninja.x, y: game.ninja.y };

  if (game.role === 'ninja') {
    stepPlayerNinja(game, dt, now);
    if (game.mode === 'single') stepAiCursor(game, dt, now);
    else stepRemoteCursor(game, dt);
  } else {
    stepHumanCursor(game, dt, now);
    stepAiNinja(game, dt, now);
  }

  const cloneCaught = updateClones(game, dt, now);
  updateWaves(game, dt, now);
  updateCosmetics(game, dt, now);

  if (now >= game.graceUntil && (cloneCaught || isCaught(game))) {
    game.over = true;
    spawnParticles(game, game.cursor.x, game.cursor.y, '#22c55e', 40);
    return true;
  }
  return false;
};

// Keeps everything in place relative to the field when the window is resized
export const resizeGame = (game, width, height) => {
  const sx = width / game.width;
  const sy = height / game.height;
  const scale = (p) => {
    p.x *= sx;
    p.y *= sy;
  };
  [game.ninja, game.cursor, ...game.clones, ...game.waves].forEach(scale);
  if (game.pointer) scale(game.pointer);
  if (game.remoteNinja) scale(game.remoteNinja);
  if (game.remoteCursor) scale(game.remoteCursor);
  game.lines.forEach((l) => {
    l.x1 *= sx; l.x2 *= sx; l.y1 *= sy; l.y2 *= sy;
  });
  game.width = width;
  game.height = height;
  game.ninja.y = Math.min(game.ninja.y, height - ninjaSize(game) / 2);
  clampCursor(game, game.cursor);
};

// ---------- Network snapshots (coordinates normalised to 0..1) ----------

export const ninjaSnapshot = (game, now) => {
  const { width: w, height: h, ninja: n } = game;
  return {
    type: 'ninjaState',
    n: [n.x / w, n.y / h, n.vx / w, n.vy / h, n.onSurface],
    a: game.ability ? [game.ability.name, Math.max(0, game.ability.endsAt - now)] : null,
    slow: Math.max(0, game.slowUntil - now),
    stun: Math.max(0, game.stunUntil - now),
    cl: game.clones.map((c) => [c.x / w, c.y / h, now - c.createdAt]),
    wv: game.waves.map((v) => [v.x / w, v.y / h, v.radius / w, v.maxRadius / w]),
    t: game.elapsed,
  };
};

export const applyNinjaSnapshot = (game, s, now) => {
  const { width: w, height: h } = game;
  game.remoteNinja = { x: s.n[0] * w, y: s.n[1] * h, vx: s.n[2] * w, vy: s.n[3] * h, onSurface: s.n[4] };
  game.ability = s.a ? { name: s.a[0], endsAt: now + s.a[1] } : null;
  game.slowUntil = s.slow ? now + s.slow : 0;
  game.stunUntil = s.stun ? now + s.stun : 0;
  game.clones = s.cl.map(([x, y, age], i) => ({ id: `c${i}`, x: x * w, y: y * h, vx: 0, vy: 0, createdAt: now - age }));
  game.waves = s.wv.map(([x, y, r, max], i) => ({ id: `w${i}`, x: x * w, y: y * h, radius: r * w, maxRadius: max * w }));
  game.elapsed = s.t;
};
