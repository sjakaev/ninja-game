// Game simulation. Everything here mutates a plain `game` object and never touches React,
// so one requestAnimationFrame loop can drive it and re-render once per frame.
import {
  ABILITIES, CHASER_SIZE, CLONE_LIFETIME, CLONE_ROLES, CURSOR_SIZE, DIFFICULTIES, GRAVITY,
  LINE_LIFETIME, LINE_THICKNESS, MAGNET_FORCE, MAX_LINES, STUN_DURATION,
} from './config';

const FRAME_MS = 1000 / 60;
const CATCH_GRACE_MS = 1000;
const MAX_PARTICLES = 200;
const AFTERIMAGE_MS = 260;
const TRAIL_MS = 220; // how far back the motion trail reaches
const AI_CURSOR_TOP = 80;
const AI_ABILITIES = Object.keys(ABILITIES);

let nextId = 1;
const uid = () => nextId++;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// Frame-rate independent damping: `factor` is the per-60Hz-frame multiplier
const damp = (factor, dt) => Math.pow(factor, dt);

export const createGame = ({ width, height, mode, role, now, pointer = null, difficulty = 'normal' }) => ({
  width,
  height,
  mode, // 'single' | 'multi'
  role, // role of the local player: 'ninja' | 'cursor'
  difficulty,
  elapsed: 0,
  over: false,
  graceUntil: now + CATCH_GRACE_MS,
  ninja: { x: width * 0.2, y: height - CHASER_SIZE / 2, vx: 0, vy: 0, onSurface: 'ground', scale: 1 },
  cursor: pointer ? { ...pointer } : { x: width * 0.75, y: height * 0.35 },
  cursorVel: { x: 0, y: 0 },
  pointer, // last real mouse/touch position of a human cursor
  cursorOffset: { x: 0, y: 0 }, // displacement of a human cursor caused by pulls
  remoteNinja: null,
  remoteCursor: null,
  netDelay: 8, // estimated one-way network delay in ms (half the ping), updated by the app
  keys: {},
  ability: null, // { name, endsAt }
  cooldowns: {}, // name -> timestamp when fully recharged
  lastAiAbilityAt: now,
  lastAiDashAt: now,
  slowUntil: 0,
  stunUntil: 0,
  clones: [],
  waves: [],
  particles: [],
  lines: [],
  fx: [], // short-lived visual effects: rings, smoke, portals...
  afterimages: [],
  lastAfterimageAt: 0,
  shakeUntil: 0,
  bunny: { streak: 0, lastLandTime: 0 },
  animTime: 0,
});

export const ninjaSize = (game) => CHASER_SIZE * (game.ability?.name === 'GROW' ? 1.8 : 1);
const isActive = (game, name) => game.ability?.name === name;
const ai = (game) => DIFFICULTIES[game.difficulty] || DIFFICULTIES.normal;
const pick = (list) => list[Math.floor(Math.random() * list.length)];

export const spawnFx = (game, fx, now) => {
  game.fx.push({ id: uid(), createdAt: now, ...fx });
};

const smokeAt = (game, x, y, now, size = 70) => {
  spawnFx(game, { type: 'smoke', x, y, size, duration: 650 }, now);
  for (let i = 0; i < 8; i++) {
    const a = Math.random() * Math.PI * 2;
    game.particles.push({
      id: uid(), x, y, color: '#cbd5e1',
      vx: Math.cos(a) * (1 + Math.random() * 3),
      vy: Math.sin(a) * (1 + Math.random() * 3) - 1,
      life: 0.8, size: 6 + Math.random() * 8, soft: true,
    });
  }
};

/**
 * Purely visual part of an ability. Runs where the ability is activated and, in multiplayer,
 * on the cursor side when a snapshot reports a new ability, so both players see the same show.
 */
export const abilityFx = (game, name, now, at = game.ninja) => {
  const def = ABILITIES[name];
  const { x, y } = at;
  switch (name) {
    case 'SUPER_JUMP':
      spawnFx(game, { type: 'ring', x, y: y + 18, size: 140, color: def.glow, duration: 500, flat: true }, now);
      for (let i = 0; i < 18; i++) {
        game.particles.push({ id: uid(), x: x + (Math.random() - 0.5) * 30, y: y + 15, color: def.glow, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 4, life: 1, size: 3 + Math.random() * 3 });
      }
      break;
    case 'DASH':
      spawnFx(game, { type: 'burst', x, y, size: 160, color: def.glow, duration: 350 }, now);
      spawnFx(game, { type: 'flash', color: 'rgba(239, 68, 68, 0.18)', duration: 180 }, now);
      break;
    case 'TELEPORT':
      spawnFx(game, { type: 'portal', x, y, size: 110, color: def.glow, duration: 600 }, now);
      break;
    case 'GROW':
      spawnFx(game, { type: 'ring', x, y, size: 260, color: def.glow, duration: 600 }, now);
      spawnFx(game, { type: 'ring', x, y, size: 180, color: '#fde68a', duration: 450 }, now);
      break;
    case 'CLONE':
      smokeAt(game, x, y, now, 110);
      break;
    case 'SHOCKWAVE':
      spawnFx(game, { type: 'flash', color: 'rgba(129, 140, 248, 0.35)', duration: 220 }, now);
      spawnFx(game, { type: 'ring', x, y, size: 120, color: '#e0e7ff', duration: 300 }, now);
      game.shakeUntil = now + 380;
      break;
    case 'TIME_SLOW':
      spawnFx(game, { type: 'clock', x, y, size: 420, color: def.glow, duration: 900 }, now);
      break;
    case 'MAGNET':
      spawnFx(game, { type: 'implode', x, y, size: 260, color: def.glow, duration: 500 }, now);
      break;
    default:
      break;
  }
};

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

  game.ability = { name, endsAt: now + def.duration, id: uid() };
  game.cooldowns[name] = now + def.cooldown;
  spawnParticles(game, n.x, n.y, def.glow, 20);
  abilityFx(game, name, now);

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
      spawnFx(game, { type: 'portal', x: n.x, y: n.y, size: 110, color: def.glow, duration: 600 }, now); // arrival
      break;
    }
    case 'CLONE': {
      // All five burst out of one smoke cloud with the same kind of hop, so nothing marks the real one
      const burst = () => ({ vx: (Math.random() < 0.5 ? -1 : 1) * (3 + Math.random() * 5), vy: -6 - Math.random() * 4 });
      Object.assign(n, burst(), { onSurface: null, scale: 1 });
      [...CLONE_ROLES].sort(() => Math.random() - 0.5).forEach((role) => {
        game.clones.push({
          id: uid(), role, x: n.x, y: n.y, ...burst(), onSurface: null, scale: 1, createdAt: now,
          flank: (Math.random() - 0.5) * 140, act: 'idle', nextActAt: 0,
        });
      });
      break;
    }
    case 'SHOCKWAVE':
      for (let i = 0; i < 3; i++) {
        game.waves.push({ id: uid(), x: n.x, y: n.y, radius: 20 + i * 40, maxRadius: 250, speed: 10 });
      }
      break;
    case 'TIME_SLOW':
      game.slowUntil = now + def.duration;
      break;
    default:
      break; // GROW and MAGNET are continuous effects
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
const moveBody = (game, body, size, dt, now, { bounceWalls, trackLanding = true }) => {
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
    if (wasInAir && trackLanding) game.bunny.lastLandTime = now;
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
  if (trackLanding && body.onSurface !== prevSurface && (body.onSurface === 'left_wall' || body.onSurface === 'right_wall')) {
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
  const cfg = ai(game).ninja;
  const n = game.ninja;
  // Harder AI aims where the cursor is heading, not where it is
  const c = { x: game.cursor.x + game.cursorVel.x * cfg.predict, y: game.cursor.y + game.cursorVel.y * cfg.predict };
  const size = ninjaSize(game);
  const dx = c.x - n.x;
  const dy = c.y - n.y;
  const distance = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);

  // Deliberate dash when the cursor is in range (stronger levels only)
  if (distance < cfg.dashRange && distance > 60 && now - game.lastAiDashAt > cfg.dashGap && Math.random() < cfg.dashChance * dt) {
    if (activateAbility(game, 'DASH', now)) game.lastAiDashAt = now;
  }

  if (!game.ability && now - game.lastAiAbilityAt > cfg.abilityGap && distance > 100 && Math.random() < cfg.abilityChance * dt) {
    const available = AI_ABILITIES.filter((name) => canUseAbility(game, name, now));
    if (available.length) {
      activateAbility(game, available[Math.floor(Math.random() * available.length)], now);
      game.lastAiAbilityAt = now;
    }
  }

  // While clones are out the real ninja moves exactly like a hunter clone, so it cannot be spotted
  if (game.clones.length) {
    n.role = 'hunter';
    n.flank = n.flank ?? 0;
    stepClone(game, n, dt, now, size, true);
    return;
  }

  let speed = cfg.accel;
  if (isActive(game, 'DASH')) speed = 0;
  else if (isActive(game, 'MAGNET')) speed *= 1.5;
  if (now < game.slowUntil) speed *= 0.6; // the AI's own Chronos would be useless otherwise

  n.vx += Math.cos(angle) * speed * dt;
  n.vy += Math.sin(angle) * speed * dt;
  const onWall = n.onSurface === 'left_wall' || n.onSurface === 'right_wall';
  if (!onWall) n.vy += GRAVITY * dt;
  n.vx *= damp(n.onSurface ? 0.85 : 0.97, dt);
  n.vy *= damp(n.onSurface ? 0.85 : 0.99, dt);

  moveBody(game, n, size, dt, now, { bounceWalls: true });

  if (n.onSurface === 'ground') {
    if (Math.abs(dy) > 50 && Math.random() < 0.01 * cfg.jumpMul * dt) {
      n.vy = -12;
      n.vx += Math.cos(angle) * 4;
    }
    if (c.y < n.y - 100 && Math.random() < 0.025 * cfg.jumpMul * dt) {
      n.vx = c.x < game.width / 2 ? -12 : 12; // run at a wall to climb it
      n.vy = -16;
      if (!game.clones.length) spawnParticles(game, n.x, n.y, '#10b981', 12);
    }
  } else if (n.onSurface === 'left_wall' || n.onSurface === 'right_wall') {
    if (c.y < n.y - 30) n.vy = -4;
    const towardsCursor = n.onSurface === 'left_wall' ? c.x > n.x + 80 : c.x < n.x - 80;
    if (towardsCursor && Math.random() < 0.03 * cfg.jumpMul * dt) {
      n.vx = Math.cos(angle) * 16;
      n.vy = Math.sin(angle) * 16 - 3;
      if (!game.clones.length) spawnParticles(game, n.x, n.y, '#10b981', 15);
    }
  }
};

// Ninja controlled by the other player: follow the latest network position
// How far ahead (in 60 Hz frames) to extrapolate a remote body from its last packet: the time the
// packet spent on the network (half the measured ping) plus the time since it arrived. Capped so a
// stalled stream does not send the body flying.
// The ninja gets more lookahead (smooth display); the cursor less, because catches are judged on it
const NINJA_LOOKAHEAD_MS = 100;
const CURSOR_LOOKAHEAD_MS = 50;
const lookahead = (game, recvAt, now, maxMs) => Math.min(now - recvAt + game.netDelay, maxMs) / FRAME_MS;
const round = (v) => Math.round(v * 1e4) / 1e4; // ~0.1 px precision, keeps packets small

// Moves a drawn body towards where the remote one is now (dead reckoning from position + velocity)
const followRemote = (game, body, target, vx, vy, ahead, dt, r) => {
  const k = 1 - damp(0.4, dt);
  const tx = clamp(target.x + vx * ahead, r, game.width - r);
  const ty = clamp(target.y + vy * ahead, r, game.height - r);
  body.x += (tx - body.x) * k;
  body.y += (ty - body.y) * k;
};

// Ninja controlled by the other player
const stepRemoteNinja = (game, dt, now) => {
  const target = game.remoteNinja;
  if (!target) return;
  const n = game.ninja;
  const ahead = lookahead(game, target.recvAt ?? now, now, NINJA_LOOKAHEAD_MS);
  // Bodies standing on something do not keep moving vertically (no sinking or floating on landings)
  followRemote(game, n, target, target.vx, target.onSurface ? 0 : target.vy, ahead, dt, ninjaSize(game) / 2);
  n.vx = target.vx;
  n.vy = target.vy;
  n.onSurface = target.onSurface;
  for (const clone of game.clones) {
    if (clone.target) followRemote(game, clone, clone.target, clone.vx, clone.onSurface ? 0 : clone.vy, ahead, dt, CHASER_SIZE / 2);
  }
};

// ---------- Cursor ----------

const pullVector = (game, dt) => {
  if (!isActive(game, 'MAGNET')) return null;
  const force = MAGNET_FORCE;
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
    const cfg = ai(game).cursor;
    const speedMul = now < game.slowUntil ? 0.4 : 1;
    let vx = 0;
    let vy = 0;
    let threatened = false;

    // The AI cursor cannot tell clones from the ninja either, so it runs from all of them
    for (const t of [n, ...game.clones]) {
      const tx = t.x + t.vx * cfg.predict;
      const ty = t.y + t.vy * cfg.predict;
      const dx = c.x - tx;
      const dy = c.y - ty;
      const dist = Math.max(Math.hypot(dx, dy), 1);
      if (dist >= cfg.awareness) continue;
      threatened = true;
      const speed = cfg.speed * (1 - dist / cfg.awareness) + 1;
      vx += (dx / dist) * speed;
      vy += (dy / dist) * speed;
    }

    // Sidestep an incoming dash instead of running straight ahead of it
    if (cfg.dodge && isActive(game, 'DASH')) {
      const sp = Math.hypot(n.vx, n.vy) || 1;
      const side = (c.x - n.x) * -n.vy + (c.y - n.y) * n.vx >= 0 ? 1 : -1;
      vx += (-n.vy / sp) * side * cfg.speed * cfg.dodge;
      vy += (n.vx / sp) * side * cfg.speed * cfg.dodge;
      threatened = true;
    }

    if (threatened) {
      // Avoid getting cornered: steer back towards the middle near the edges
      const margin = 90;
      if (c.x < margin) vx += cfg.edgeAvoid;
      if (c.x > game.width - margin) vx -= cfg.edgeAvoid;
      if (c.y < margin) vy += cfg.edgeAvoid;
      if (c.y > game.height - margin) vy -= cfg.edgeAvoid;
      const len = Math.hypot(vx, vy);
      const max = cfg.speed * (1 + cfg.dodge * 0.5) + 1;
      if (len > max) {
        vx = (vx / len) * max;
        vy = (vy / len) * max;
      }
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
  c.y = Math.max(c.y, AI_CURSOR_TOP); // stay below the HUD where the player can see it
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

// Cursor of the other player. It arrives every frame, so follow it tightly; the catch check uses
// this position, so lag here would mean unfair "it never touched me" catches
const stepRemoteCursor = (game, dt, now) => {
  const target = game.remoteCursor;
  if (!target) return;
  const ahead = lookahead(game, target.recvAt ?? now, now, CURSOR_LOOKAHEAD_MS);
  const k = 1 - damp(0.2, dt);
  game.cursor.x += (target.x + (target.vx || 0) * ahead - game.cursor.x) * k;
  game.cursor.y += (target.y + (target.vy || 0) * ahead - game.cursor.y) * k;
  clampCursor(game, game.cursor);
};

// ---------- Effects ----------

// Each clone runs, jumps and climbs like a ninja, with its own goal
const stepClone = (game, clone, dt, now, size = CHASER_SIZE, isNinja = false) => {
  const c = game.cursor;
  const grounded = clone.onSurface === 'ground' || clone.onSurface === 'line';
  const onWall = clone.onSurface === 'left_wall' || clone.onSurface === 'right_wall';
  let dir = 0;
  let accel = 0.5;

  switch (clone.role) {
    case 'hunter': {
      const tx = c.x + clone.flank * Math.min(1, Math.abs(c.x - clone.x) / 200);
      if (Math.abs(tx - clone.x) > 12) dir = Math.sign(tx - clone.x);
      accel = 0.55;
      if (grounded && c.y < clone.y - 70 && Math.random() < 0.06 * dt) clone.vy = -14 - Math.random() * 3;
      if (onWall && c.y < clone.y - 30) clone.vy = -5;
      break;
    }
    case 'runner':
      dir = c.x > clone.x ? -1 : 1;
      if (grounded && Math.random() < 0.02 * dt) clone.vy = -13;
      if (onWall && Math.random() < 0.1 * dt) {
        clone.vy = -12;
        clone.vx = clone.onSurface === 'left_wall' ? 9 : -9;
      }
      break;
    default: // trickster: stands still, then bolts or jumps at random
      if (now >= clone.nextActAt) {
        clone.act = pick(['idle', 'idle', 'left', 'right', 'jump', 'dash']);
        clone.nextActAt = now + 300 + Math.random() * 900;
        if (clone.act === 'jump' && grounded) clone.vy = -15 - Math.random() * 4;
        if (clone.act === 'dash') clone.vx = (Math.random() < 0.5 ? -1 : 1) * 14;
      }
      dir = clone.act === 'left' ? -1 : clone.act === 'right' ? 1 : 0;
      accel = 0.6;
      break;
  }

  clone.vx += dir * accel * dt;
  clone.vy += GRAVITY * (onWall ? 0.2 : 1) * dt;
  clone.vx *= damp(grounded ? 0.9 : 0.99, dt);
  clone.vy *= damp(0.99, dt);
  moveBody(game, clone, size, dt, now, { bounceWalls: false, trackLanding: isNinja });
};

const updateClones = (game, dt, now) => {
  const c = game.cursor;
  let caught = false;
  game.clones = game.clones.filter((clone) => {
    if (now - clone.createdAt < CLONE_LIFETIME) return true;
    smokeAt(game, clone.x, clone.y, now);
    return false;
  });
  for (const clone of game.clones) {
    stepClone(game, clone, dt, now);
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
  const n = game.ninja;
  const targetScale = isActive(game, 'GROW') ? 1.8 : 1;
  n.scale = isActive(game, 'CLONE') ? 1 : (n.scale || 1) + (targetScale - (n.scale || 1)) * (1 - damp(0.8, dt));

  // Afterimages only during Dash and Super jump, so they always mean the same thing
  const fast = isActive(game, 'DASH') || isActive(game, 'SUPER_JUMP');
  if (!game.over && fast && now - game.lastAfterimageAt > 55) {
    game.lastAfterimageAt = now;
    game.afterimages.push({ id: uid(), x: n.x, y: n.y, vx: n.vx, vy: n.vy, onSurface: n.onSurface, scale: n.scale, color: ABILITIES[game.ability?.name]?.glow || '#ef4444', createdAt: now });
  }
  game.afterimages = game.afterimages.filter((a) => now - a.createdAt < AFTERIMAGE_MS);
  game.fx = game.fx.filter((f) => now - f.createdAt < f.duration);

  game.particles = game.particles.filter((p) => {
    p.life -= 0.015 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt + GRAVITY * 0.2 * dt;
    p.vx *= damp(0.98, dt);
    p.vy *= damp(0.98, dt);
    return p.life > 0;
  });
  // Motion trail: every body records its recent path every frame; the trail's strength follows
  // speed smoothly, so it grows while running and fades out when stopping instead of flickering
  for (const body of [n, ...game.clones]) {
    body.trail = (body.trail || []).filter((p) => now - p.t < TRAIL_MS);
    if (!game.over) body.trail.push({ x: body.x, y: body.y, t: now });
    const speed = Math.hypot(body.x - (body.prevX ?? body.x), body.y - (body.prevY ?? body.y)) / Math.max(dt, 0.01);
    body.prevX = body.x;
    body.prevY = body.y;
    const target = game.over ? 0 : clamp((speed - 1.5) / 5, 0, 1);
    body.trailAlpha = (body.trailAlpha || 0) + (target - (body.trailAlpha || 0)) * (1 - damp(0.85, dt));
  }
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

// Smoothed cursor velocity in px per 60 Hz frame (AI prediction and network extrapolation)
const trackCursorVelocity = (game, prev, dt) => {
  if (dt <= 0) return;
  const k = 1 - damp(0.8, dt);
  game.cursorVel.x += ((game.cursor.x - prev.x) / dt - game.cursorVel.x) * k;
  game.cursorVel.y += ((game.cursor.y - prev.y) / dt - game.cursorVel.y) * k;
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
    stepRemoteNinja(game, dt, now);
    const prevCursor = { x: game.cursor.x, y: game.cursor.y };
    stepHumanCursor(game, dt, now);
    trackCursorVelocity(game, prevCursor, dt); // sent to the ninja for extrapolation
    updateCosmetics(game, dt, now);
    return false;
  }

  updateAbility(game, now);
  game.elapsed += dtMs;
  game.sweepFrom = { x: game.ninja.x, y: game.ninja.y };
  const prevCursor = { x: game.cursor.x, y: game.cursor.y };

  if (game.role === 'ninja') {
    stepPlayerNinja(game, dt, now);
    if (game.mode === 'single') stepAiCursor(game, dt, now);
    else stepRemoteCursor(game, dt, now);
  } else {
    stepHumanCursor(game, dt, now);
    stepAiNinja(game, dt, now);
  }

  trackCursorVelocity(game, prevCursor, dt);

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
  [game.ninja, game.cursor, ...game.clones, ...game.waves, ...game.fx, ...game.afterimages, ...game.particles].forEach(scale);
  [game.ninja, ...game.clones].forEach((b) => {
    (b.trail || []).forEach(scale);
    b.prevX = b.x;
    b.prevY = b.y;
  });
  game.clones.forEach((c) => c.target && scale(c.target));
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
    n: [round(n.x / w), round(n.y / h), round(n.vx / w), round(n.vy / h), n.onSurface],
    a: game.ability ? [game.ability.name, Math.round(Math.max(0, game.ability.endsAt - now)), game.ability.id] : null,
    slow: Math.round(Math.max(0, game.slowUntil - now)),
    stun: Math.round(Math.max(0, game.stunUntil - now)),
    cl: game.clones.map((c) => [c.id, round(c.x / w), round(c.y / h), round(c.vx / w), round(c.vy / h), c.onSurface, Math.round(now - c.createdAt)]),
    wv: game.waves.map((v) => [round(v.x / w), round(v.y / h), round(v.radius / w), round(v.maxRadius / w)]),
    t: Math.round(game.elapsed),
  };
};

export const applyNinjaSnapshot = (game, s, now) => {
  const { width: w, height: h } = game;
  game.remoteNinja = { x: s.n[0] * w, y: s.n[1] * h, vx: s.n[2] * w, vy: s.n[3] * h, onSurface: s.n[4], recvAt: now };
  const prevId = game.ability?.id;
  game.ability = s.a ? { name: s.a[0], endsAt: now + s.a[1], id: s.a[2] } : null;
  const started = game.ability && game.ability.id !== prevId && ABILITIES[game.ability.name] ? game.ability.name : null;
  if (started === 'TELEPORT') {
    spawnFx(game, { type: 'portal', x: game.ninja.x, y: game.ninja.y, size: 110, color: ABILITIES.TELEPORT.glow, duration: 600 }, now);
    abilityFx(game, started, now, game.remoteNinja);
  } else if (started) {
    abilityFx(game, started, now);
  }
  game.slowUntil = s.slow ? now + s.slow : 0;
  game.stunUntil = s.stun ? now + s.stun : 0;
  // Keep clone objects across snapshots so they glide instead of jumping 30 times a second
  const previous = new Map(game.clones.map((c) => [c.id, c]));
  game.clones = s.cl.map(([id, x, y, vx, vy, onSurface, age]) => {
    const target = { x: x * w, y: y * h };
    const clone = previous.get(id);
    previous.delete(id);
    if (!clone && started !== 'CLONE') smokeAt(game, target.x, target.y, now);
    return { ...(clone || target), id, target, vx: vx * w, vy: vy * h, onSurface, scale: 1, createdAt: clone ? clone.createdAt : now - age };
  });
  previous.forEach((gone) => smokeAt(game, gone.x, gone.y, now));
  game.waves = s.wv.map(([x, y, r, max], i) => ({ id: `w${i}`, x: x * w, y: y * h, radius: r * w, maxRadius: max * w }));
  game.elapsed = s.t;
};
