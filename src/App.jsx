import React, { useCallback, useEffect, useRef, useState } from 'react';
import AnimatedChaser from './components/AnimatedChaser';
import { Afterimages, FxLayer, GrowAura, MagnetBeam, MotionTrails, TimeSlowOverlay } from './components/Effects';
import {
  ABILITIES, ABILITY_KEYS, APP_VERSION, CHASER_SIZE, CLONE_LIFETIME, CURSOR_SIZE, DIFFICULTIES,
  DIFFICULTY_KEYS, KEY_BINDINGS, LINE_LIFETIME, LINE_THICKNESS, NET_SEND_INTERVAL,
} from './game/config';
import {
  abilityReadyAt, activateAbility, addLine, applyNinjaSnapshot, canUseAbility, clampCursor, createGame,
  ninjaSnapshot, resizeGame, spawnParticles, stepGame,
} from './game/engine';
import { hostRoom, joinRoom, normalizeRoomCode, openStateChannel } from './game/network';

// ---------- Helpers ----------

const storage = {
  get(key, fallback) {
    try {
      return localStorage.getItem(key) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // storage may be blocked (private mode); settings just won't persist
    }
  },
};

const otherRole = (role) => (role === 'ninja' ? 'cursor' : 'ninja');
const formatTime = (ms) => `${(ms / 1000).toFixed(1)} с`;
const getInviteLink = (code) => `${window.location.origin}${window.location.pathname}?join=${code}`;
const isTouchDevice = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;

const actionForKey = (code) => Object.keys(KEY_BINDINGS).find((action) => KEY_BINDINGS[action].includes(code));
const HEARTBEAT_MS = 1000;
const CURSOR_SEND_INTERVAL = 15;
// One-way delay used for prediction: half the ping, capped so a bad link does not overshoot wildly
const netDelayFromRtt = (rtt) => Math.min(rtt / 2, 60);
const CONNECTION_TIMEOUT_MS = 15000;

// Records from before difficulty levels count as "normal"
for (const r of ['ninja', 'cursor']) {
  const old = storage.get(`best_${r}`, null);
  if (old != null && storage.get(`best_${r}_normal`, null) == null) storage.set(`best_${r}_normal`, old);
}

// Stable pseudo-random draw order, so the cursor player cannot spot the real ninja by which one is on top
const stackKey = (id) => (Math.imul(Number(id) | 0, 2654435761) >>> 0) % 40; // stays below the cursor (z-50)

// Single-player records: fastest catch as the ninja, longest survival as the cursor
const saveRecord = (role, difficulty, ms) => {
  const key = `best_${role}_${difficulty}`;
  const prev = Number(storage.get(key, 0)) || 0;
  const isRecord = prev === 0 || (role === 'ninja' ? ms < prev : ms > prev);
  if (isRecord) storage.set(key, String(Math.round(ms)));
  return { best: isRecord ? ms : prev, isRecord };
};

// ---------- Shared UI ----------

const Screen = ({ children, width = 'max-w-md' }) => (
  <div className="min-h-screen bg-gradient-to-b from-gray-900 via-slate-900 to-black flex items-center justify-center p-4">
    <div className={`bg-slate-800/90 rounded-2xl shadow-2xl p-6 sm:p-8 ${width} w-full border border-purple-500/50 relative max-h-[95vh] overflow-y-auto`}>
      <div className="absolute top-3 right-3 text-xs bg-purple-600 text-white px-2 py-1 rounded">v{APP_VERSION}</div>
      {children}
    </div>
  </div>
);

const Notice = ({ text, onClose }) =>
  text ? (
    <div className="mb-4 bg-red-500/20 border border-red-500/50 text-red-200 text-sm rounded-lg px-4 py-3 flex items-start gap-3">
      <span className="flex-1">{text}</span>
      <button onClick={onClose} className="text-red-300 hover:text-white" aria-label="Закрыть">✕</button>
    </div>
  ) : null;

const BackButton = ({ onClick, children = '← Назад' }) => (
  <button onClick={onClick} className="w-full mt-4 bg-slate-700 text-gray-300 px-5 py-2.5 rounded-lg hover:bg-slate-600 transition-colors">
    {children}
  </button>
);

const RoleCard = ({ role, onClick, disabled, children }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    className={`bg-gradient-to-b ${role === 'ninja' ? 'from-red-600 to-red-800 border-red-500/50' : 'from-blue-600 to-blue-800 border-blue-500/50'} p-4 sm:p-5 rounded-xl hover:opacity-90 transition-opacity border disabled:opacity-50 disabled:cursor-wait`}
  >
    <div className="text-5xl mb-2">{role === 'ninja' ? '🥷' : '🎯'}</div>
    <h3 className="text-lg font-bold text-white mb-2">{role === 'ninja' ? 'Ниндзя' : 'Курсор'}</h3>
    <div className="text-gray-200 text-xs space-y-1">{children}</div>
  </button>
);

const Kbd = ({ children }) => <span className="bg-white/20 px-1.5 py-0.5 rounded">{children}</span>;

const NinjaControls = () => (
  <>
    <p>Лови курсор!</p>
    <p><Kbd>A D</Kbd> / <Kbd>← →</Kbd> бег</p>
    <p><Kbd>Space</Kbd> / <Kbd>W</Kbd> прыжок</p>
    <p><Kbd>1-7</Kbd> способности</p>
  </>
);

const CursorControls = () => (
  <>
    <p>Убегай от ниндзя!</p>
    <p><Kbd>🖱️</Kbd> движение</p>
    <p><Kbd>ЛКМ</Kbd> зажать — рисовать стены</p>
  </>
);

// ---------- App ----------

export default function NinjaGame() {
  const [screen, setScreen] = useState('menu');
  const [role, setRole] = useState(null);
  const [playerName, setPlayerName] = useState(() => storage.get('playerName', ''));
  const [selectedHat, setSelectedHat] = useState(() => storage.get('selectedHat', 'none'));
  const [difficulty, setDifficulty] = useState(() => {
    const saved = storage.get('difficulty', 'normal');
    return DIFFICULTIES[saved] ? saved : 'normal';
  });
  const [settingsTab, setSettingsTab] = useState('name');
  const [notice, setNotice] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [inputRoomCode, setInputRoomCode] = useState('');
  const [isHost, setIsHost] = useState(false);
  const [opponentName, setOpponentName] = useState('');
  const [requestedRole, setRequestedRole] = useState(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [, setFrame] = useState(0); // bumped once per animation frame to re-render from gameRef

  const gameRef = useRef(null);
  const gameAreaRef = useRef(null);
  const sessionRef = useRef(null); // hostRoom/joinRoom handle
  const connRef = useRef(null);
  const onMessageRef = useRef(() => {});
  const lastPointerRef = useRef(null);
  const drawingRef = useRef(null); // last point of the line being drawn
  const lastSendRef = useRef(0);
  const stateChannelRef = useRef(null); // unordered channel for positions
  const lastStateSeqRef = useRef(0);
  const rttRef = useRef(null); // smoothed round-trip time in ms
  const [netInfo, setNetInfo] = useState(null); // { ping, relay } for the HUD
  const touch = useRef(isTouchDevice()).current;
  const reduceMotion = useRef(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false).current;

  const game = gameRef.current;
  const name = playerName.trim() || 'Игрок';

  // ---------- Networking ----------

  const send = useCallback((msg) => {
    const conn = connRef.current;
    if (conn?.open) conn.send(msg);
  }, []);

  const closeNetwork = useCallback(() => {
    const conn = connRef.current;
    connRef.current = null; // detach first so our own close does not look like a disconnect
    if (conn?.open) {
      try {
        conn.send({ type: 'bye' });
      } catch {
        // connection already going down
      }
    }
    conn?.close();
    stateChannelRef.current?.close();
    stateChannelRef.current = null;
    sessionRef.current?.destroy();
    sessionRef.current = null;
  }, []);

  const resetToMenu = useCallback((message = '') => {
    closeNetwork();
    gameRef.current = null;
    drawingRef.current = null;
    setScreen('menu');
    setRole(null);
    setRequestedRole(null);
    setOpponentName('');
    setRoomCode('');
    setIsHost(false);
    setNotice(message);
  }, [closeNetwork]);

  const startMatch = (matchRole, mode) => {
    gameRef.current = createGame({
      width: window.innerWidth,
      height: window.innerHeight,
      mode,
      difficulty: mode === 'single' ? difficulty : 'normal',
      role: matchRole,
      now: performance.now(),
      pointer: matchRole === 'cursor' ? lastPointerRef.current : null,
    });
    if (mode === 'multi' && rttRef.current != null) gameRef.current.netDelay = netDelayFromRtt(rttRef.current);
    drawingRef.current = null;
    setRole(matchRole);
    setRequestedRole(null);
    setScreen('playing');
  };

  const backToRoleSelect = () => {
    gameRef.current = null;
    setRole(null);
    setRequestedRole(null);
    setScreen('role-select');
  };

  const attachConnection = (conn) => {
    connRef.current = conn;
    gameRef.current = null;
    drawingRef.current = null;
    let lastReceived = performance.now();
    const receive = (msg) => {
      lastReceived = performance.now();
      if (connRef.current === conn) onMessageRef.current(msg);
    };
    conn.on('data', receive);
    stateChannelRef.current?.close();
    stateChannelRef.current = openStateChannel(conn, receive);
    lastStateSeqRef.current = 0;
    // Heartbeat: notice an opponent that vanished without closing the connection
    rttRef.current = null;
    setNetInfo(null);
    let relay = null;
    const heartbeat = setInterval(() => {
      if (connRef.current !== conn) {
        clearInterval(heartbeat);
        return;
      }
      // Ping on the fast channel measures the latency positions actually see
      stateChannelRef.current?.send({ type: 'ping', t: performance.now() });
      // Is the route direct or through the TURN relay?
      conn.peerConnection?.getStats().then((stats) => {
        let pair = null;
        stats.forEach((r) => {
          if (r.type === 'transport' && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId);
        });
        // Firefox has no transport.selectedCandidatePairId; it marks the pair itself
        if (!pair) {
          stats.forEach((r) => {
            if (r.type === 'candidate-pair' && (r.selected || (r.nominated && r.state === 'succeeded'))) pair = r;
          });
        }
        const local = pair && stats.get(pair.localCandidateId);
        if (local) relay = local.candidateType === 'relay';
        if (rttRef.current != null && connRef.current === conn) setNetInfo({ ping: Math.round(rttRef.current), relay });
      }).catch(() => {});
      if (performance.now() - lastReceived > CONNECTION_TIMEOUT_MS) {
        clearInterval(heartbeat);
        onMessageRef.current({ type: 'bye', lost: true });
      }
    }, HEARTBEAT_MS);
    conn.on('close', () => {
      clearInterval(heartbeat);
      if (connRef.current === conn) onMessageRef.current({ type: 'bye', lost: true });
    });
    conn.send({ type: 'hello', name });
    setNotice('');
    setScreen('role-select');
  };

  // Re-assigned every render so the handler always sees current state
  onMessageRef.current = (msg) => {
    const g = gameRef.current;
    const now = performance.now();
    switch (msg?.type) {
      case 'hello':
        setOpponentName(String(msg.name || 'Игрок').slice(0, 20));
        break;
      case 'busy':
        resetToMenu('В этой комнате уже идёт игра.');
        break;
      case 'bye': {
        const text = msg.lost ? 'Соединение с соперником потеряно.' : 'Соперник вышел из игры.';
        if (isHost && sessionRef.current) {
          // The host keeps the room open and waits for the next player
          const conn = connRef.current;
          connRef.current = null;
          conn?.close();
          gameRef.current = null;
          setRole(null);
          setRequestedRole(null);
          setOpponentName('');
          setScreen('hosting');
          setNotice(`${text} Комната открыта — можно пригласить снова.`);
        } else {
          resetToMenu(text);
        }
        break;
      }
      case 'roleRequest':
        // The host decides roles so that simultaneous clicks cannot give both players the same one
        if (isHost && !gameRef.current && (msg.role === 'ninja' || msg.role === 'cursor')) {
          send({ type: 'roleAssign', role: msg.role });
          startMatch(otherRole(msg.role), 'multi');
        }
        break;
      case 'roleAssign':
        if (!isHost && !gameRef.current) startMatch(msg.role, 'multi');
        break;
      case 'ping':
        stateChannelRef.current?.send({ type: 'pong', t: msg.t });
        break;
      case 'pong': {
        const rtt = now - msg.t;
        if (rtt >= 0 && rtt < 5000) {
          // Clamp spikes so one slow ping does not throw prediction off for seconds
          const sample = rttRef.current == null ? rtt : Math.min(rtt, rttRef.current * 2 + 30);
          rttRef.current = rttRef.current == null ? sample : rttRef.current * 0.7 + sample * 0.3;
          if (g) g.netDelay = netDelayFromRtt(rttRef.current);
        }
        break;
      }
      case 'ninjaState':
      case 'cursorState':
        // Unordered delivery: an older position must never overwrite a newer one
        if (msg.s <= lastStateSeqRef.current) break;
        lastStateSeqRef.current = msg.s;
        if (msg.type === 'ninjaState' && g?.role === 'cursor' && !g.over) applyNinjaSnapshot(g, msg, now);
        if (msg.type === 'cursorState' && g?.role === 'ninja') {
          g.remoteCursor = { x: msg.x * g.width, y: msg.y * g.height, vx: msg.vx * g.width, vy: msg.vy * g.height, recvAt: now };
        }
        break;
      case 'line':
        if (g?.role === 'ninja') {
          const [x1, y1, x2, y2] = msg.l;
          addLine(g, { x1: x1 * g.width, y1: y1 * g.height, x2: x2 * g.width, y2: y2 * g.height }, now);
        }
        break;
      case 'gameOver':
        if (g?.role === 'cursor' && !g.over) {
          g.over = true;
          g.elapsed = msg.t;
          spawnParticles(g, g.cursor.x, g.cursor.y, '#dc2626', 40);
        }
        break;
      case 'restart':
        // Only a finished match can be restarted; a late message must not interrupt a new one
        if (gameRef.current?.over) backToRoleSelect();
        break;
      default:
        break;
    }
  };

  const hostGame = () => {
    closeNetwork();
    setIsHost(true);
    setNotice('');
    setRoomCode('');
    setLinkCopied(false);
    setScreen('hosting');
    sessionRef.current = hostRoom({
      onReady: setRoomCode,
      onConnection: (conn) => {
        conn.on('open', () => {
          if (connRef.current) {
            conn.send({ type: 'busy' });
            setTimeout(() => conn.close(), 500);
          } else {
            attachConnection(conn);
          }
        });
      },
      onError: (message) => resetToMenu(message),
    });
  };

  const joinGame = (rawCode) => {
    const code = normalizeRoomCode(rawCode);
    if (code.length !== 6) {
      setNotice('Код комнаты — 6 символов.');
      return;
    }
    closeNetwork();
    setIsHost(false);
    setNotice('');
    setRoomCode(code);
    setScreen('joining');
    sessionRef.current = joinRoom(code, {
      onOpen: attachConnection,
      onError: (message) => {
        sessionRef.current = null;
        setScreen('mp-menu');
        setNotice(message);
      },
    });
  };

  const chooseMultiplayerRole = (selected) => {
    if (requestedRole) return;
    if (isHost) {
      send({ type: 'roleAssign', role: otherRole(selected) });
      startMatch(selected, 'multi');
    } else {
      setRequestedRole(selected);
      send({ type: 'roleRequest', role: selected });
    }
  };

  const restartMultiplayer = () => {
    send({ type: 'restart' });
    backToRoleSelect();
  };

  const copyInviteLink = async () => {
    try {
      await navigator.clipboard.writeText(getInviteLink(roomCode));
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 3000);
    } catch {
      setNotice('Не получилось скопировать — выдели ссылку вручную.');
    }
  };

  // Grows the wall being drawn along the in-game cursor (which may be slowed or pulled)
  const extendLine = (g, now) => {
    const from = drawingRef.current;
    if (!from || g.over) return;
    const to = { x: g.cursor.x, y: g.cursor.y };
    if (Math.hypot(to.x - from.x, to.y - from.y) < 10) return;
    addLine(g, { x1: from.x, y1: from.y, x2: to.x, y2: to.y }, now);
    if (g.mode === 'multi') {
      send({ type: 'line', l: [from.x / g.width, from.y / g.height, to.x / g.width, to.y / g.height] });
    }
    drawingRef.current = to;
  };

  // Join straight away when opened from an invite link (?join=CODE)
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('join');
    if (!code) return;
    window.history.replaceState({}, '', window.location.pathname);
    setInputRoomCode(normalizeRoomCode(code));
    joinGame(code);
  }, []);

  useEffect(() => {
    window.addEventListener('beforeunload', closeNetwork);
    return () => window.removeEventListener('beforeunload', closeNetwork);
  }, [closeNetwork]);

  // ---------- Game loop ----------

  useEffect(() => {
    if (screen !== 'playing') return undefined;
    let raf = 0;
    let last = performance.now();

    const tick = (now) => {
      const g = gameRef.current;
      if (!g) return;
      const dtMs = Math.min(now - last, 50);
      last = now;

      const caught = stepGame(g, dtMs, now);
      if (g.role === 'cursor') extendLine(g, now);
      if (caught) {
        if (g.mode === 'single') g.result = saveRecord(g.role, g.difficulty, g.elapsed);
        else send({ type: 'gameOver', t: g.elapsed });
      }

      // The cursor is light and latency-critical, so it goes every frame; the ninja ~30 times a second
      const interval = g.role === 'cursor' ? CURSOR_SEND_INTERVAL : NET_SEND_INTERVAL;
      if (g.mode === 'multi' && !g.over && stateChannelRef.current && now - lastSendRef.current >= interval) {
        lastSendRef.current = Math.max(lastSendRef.current + interval, now - interval);
        if (g.role === 'ninja') stateChannelRef.current.send(ninjaSnapshot(g, now));
        else {
          stateChannelRef.current.send({
            type: 'cursorState',
            x: g.cursor.x / g.width,
            y: g.cursor.y / g.height,
            vx: g.cursorVel.x / g.width,
            vy: g.cursorVel.y / g.height,
          });
        }
      }

      setFrame((f) => f + 1);
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [screen, send]);

  // Window resize keeps the field fullscreen
  useEffect(() => {
    const onResize = () => {
      if (gameRef.current) resizeGame(gameRef.current, window.innerWidth, window.innerHeight);
      setFrame((f) => f + 1);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // ---------- Input: ninja ----------

  const triggerAbility = useCallback((abilityName) => {
    const g = gameRef.current;
    if (g?.role === 'ninja') activateAbility(g, abilityName, performance.now());
  }, []);

  useEffect(() => {
    if (screen !== 'playing' || role !== 'ninja') return undefined;

    const onKeyDown = (e) => {
      const g = gameRef.current;
      if (!g) return;
      const digit = /^(Digit|Numpad)([1-9])$/.exec(e.code);
      if (digit) {
        const abilityName = ABILITY_KEYS[Number(digit[2]) - 1];
        if (abilityName) triggerAbility(abilityName);
        return;
      }
      const action = actionForKey(e.code);
      if (action) {
        g.keys[action] = true;
        e.preventDefault(); // stop Space/arrows from scrolling or pressing focused buttons
      }
    };
    const onKeyUp = (e) => {
      const action = actionForKey(e.code);
      if (action && gameRef.current) gameRef.current.keys[action] = false;
    };
    const releaseAll = () => {
      if (gameRef.current) gameRef.current.keys = {};
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAll);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAll);
    };
  }, [screen, role, triggerAbility]);

  // ---------- Input: cursor (mouse and touch) ----------

  useEffect(() => {
    const toLocal = (e) => {
      const rect = gameAreaRef.current?.getBoundingClientRect();
      if (!rect) return { x: e.clientX, y: e.clientY };
      return {
        x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
        y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
      };
    };

    const onMove = (e) => {
      const p = toLocal(e);
      lastPointerRef.current = p;
      // A missed pointerup (e.g. released outside the window) must not leave drawing on
      if (e.pointerType === 'mouse' && !(e.buttons & 1)) drawingRef.current = null;
      const g = gameRef.current;
      if (g?.role === 'cursor') g.pointer = p;
    };

    const onUp = () => {
      drawingRef.current = null;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, []);

  const onGamePointerDown = (e) => {
    const g = gameRef.current;
    if (!g || g.role !== 'cursor' || g.over || e.button !== 0) return;
    const rect = gameAreaRef.current.getBoundingClientRect();
    const p = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    lastPointerRef.current = p;
    g.pointer = p;
    // A new touch can land far from where the finger lifted: jump there instead of drawing a long wall
    const now = performance.now();
    if (now >= g.stunUntil && now >= g.slowUntil) {
      g.cursor.x = p.x + g.cursorOffset.x;
      g.cursor.y = p.y + g.cursorOffset.y;
      clampCursor(g, g.cursor);
    }
    drawingRef.current = { x: g.cursor.x, y: g.cursor.y };
  };

  // ---------- Single player ----------

  const startSinglePlayer = (selected) => {
    startMatch(selected, 'single');
  };

  // ---------- Settings ----------

  const updateName = (value) => {
    setPlayerName(value);
    storage.set('playerName', value.trim());
  };

  const chooseDifficulty = (level) => {
    setDifficulty(level);
    storage.set('difficulty', level);
  };

  const chooseHat = (hat) => {
    setSelectedHat(hat);
    storage.set('selectedHat', hat);
  };

  // ============== RENDER ==============

  if (screen === 'menu') {
    return (
      <Screen>
        <div className="text-center mb-6">
          <span className="text-7xl">🥷</span>
        </div>
        <h1 className="text-3xl font-bold text-white mb-2 text-center">НИНДЗЯ ПОГОНЯ</h1>
        <p className="text-gray-400 text-center mb-6">Выбери режим игры</p>
        <Notice text={notice} onClose={() => setNotice('')} />

        <div className="space-y-3">
          <MenuButton gradient="from-orange-500 to-red-600" icon="🎮" title="Одиночная игра" subtitle="Играй за ниндзя или курсор против AI" onClick={() => { setNotice(''); setScreen('sp-select'); }} />
          <MenuButton gradient="from-blue-500 to-purple-600" icon="👥" title="Мультиплеер" subtitle="Играй с другом онлайн" onClick={() => { setNotice(''); setScreen('mp-menu'); }} />
          <MenuButton gradient="from-gray-600 to-gray-700" icon="⚙️" title="Настройки" subtitle="Имя, правила, способности и шапки" onClick={() => setScreen('settings')} />
        </div>

        <div className="mt-6 text-center">
          <div className="inline-flex items-center gap-3 text-gray-500 text-sm">
            <span>🥷 Ниндзя</span>
            <span className="text-purple-400">VS</span>
            <span>🎯 Курсор</span>
          </div>
        </div>
      </Screen>
    );
  }

  if (screen === 'sp-select') {
    return (
      <Screen width="max-w-xl">
        <div className="text-center mb-4"><span className="text-5xl">🎮</span></div>
        <h1 className="text-2xl font-bold text-white mb-1 text-center">Одиночная игра</h1>
        <p className="text-gray-400 text-center mb-4 text-sm">Выбери сложность и за кого играть</p>
        <div className="grid grid-cols-3 gap-2 mb-4" role="radiogroup" aria-label="Сложность">
          {DIFFICULTY_KEYS.map((level) => (
            <button
              key={level}
              role="radio"
              aria-checked={difficulty === level}
              onClick={() => chooseDifficulty(level)}
              className={`px-2 py-2.5 rounded-lg border-2 text-sm font-bold transition-colors ${difficulty === level ? 'border-purple-400 bg-purple-500/25 text-white' : 'border-slate-600 bg-slate-700/50 text-gray-400 hover:border-slate-500'}`}
            >
              {DIFFICULTIES[level].emoji} {DIFFICULTIES[level].label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <RoleCard role="ninja" onClick={() => startSinglePlayer('ninja')}>
            <NinjaControls />
            <p className="text-yellow-300/80">Поймай как можно быстрее!</p>
          </RoleCard>
          <RoleCard role="cursor" onClick={() => startSinglePlayer('cursor')}>
            <CursorControls />
            <p className="text-yellow-300/80">Продержись дольше!</p>
          </RoleCard>
        </div>
        <BackButton onClick={() => setScreen('menu')} />
      </Screen>
    );
  }

  if (screen === 'settings') {
    const tabs = [['name', 'Имя'], ['rules', 'Правила'], ['abilities', 'Способности'], ['hats', 'Шапки']];
    return (
      <Screen width="max-w-3xl">
        <div className="text-center mb-4"><span className="text-5xl">⚙️</span></div>
        <h1 className="text-3xl font-bold text-white mb-6 text-center">Настройки</h1>

        <div className="flex flex-wrap gap-1 sm:gap-2 mb-6 border-b border-gray-700">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              onClick={() => setSettingsTab(id)}
              className={`px-3 sm:px-4 py-2 font-semibold transition-colors ${settingsTab === id ? 'text-purple-400 border-b-2 border-purple-400' : 'text-gray-400 hover:text-gray-300'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {settingsTab === 'name' && (
          <div>
            <label className="block text-gray-300 mb-2 text-sm font-medium" htmlFor="player-name">Твоё имя</label>
            <input
              id="player-name"
              type="text"
              value={playerName}
              onChange={(e) => updateName(e.target.value)}
              placeholder="Введи своё имя"
              className="w-full bg-slate-700 text-white px-4 py-3 rounded-lg border border-gray-600 focus:border-purple-500 focus:outline-none"
              maxLength={20}
            />
            <p className="text-gray-400 text-xs mt-2">Сохраняется автоматически. Соперник увидит его в мультиплеере.</p>
          </div>
        )}

        {settingsTab === 'rules' && (
          <div className="space-y-4 text-gray-300">
            <RulesBlock icon="🥷" title='Роль "Ниндзя"'>
              <li>• Бег: <b className="text-purple-400">A/D</b> или <b className="text-purple-400">← →</b> (с разгоном)</li>
              <li>• Прыжок: <b className="text-purple-400">Space</b>, <b className="text-purple-400">W</b> или <b className="text-purple-400">↑</b></li>
              <li>• У стены: <b className="text-purple-400">W/↑</b> — карабкаться, <b className="text-purple-400">Space</b> — прыжок от стены</li>
              <li>• <b className="text-purple-400">S/↓</b> — присесть, <b className="text-purple-400">1-7</b> — способности</li>
              <li>• <span className="text-yellow-400">Банни-хоп:</span> прыгай сразу после приземления — каждый прыжок выше</li>
              <li>• Цель: поймать курсор как можно быстрее</li>
            </RulesBlock>
            <RulesBlock icon="🎯" title='Роль "Курсор"'>
              <li>• Управление: мышь (на телефоне — палец)</li>
              <li>• Зажми <b className="text-purple-400">ЛКМ</b> и веди — нарисуешь стену, она исчезнет через {LINE_LIFETIME / 1000} с</li>
              <li>• Ниндзя может стоять на линиях и отскакивает от них</li>
              <li>• Цель: продержаться как можно дольше</li>
            </RulesBlock>
            <RulesBlock icon="🎚️" title="Сложность (одиночная игра)">
              <li>• <b>🟢 Лёгкий</b> — AI медленный и редко использует способности</li>
              <li>• <b>🟡 Нормальный</b> — сбалансированный AI</li>
              <li>• <b>🔴 Сложный</b> — AI быстрый, предугадывает движение и часто применяет способности</li>
              <li>• Рекорды хранятся отдельно для каждой сложности</li>
            </RulesBlock>
            <RulesBlock icon="👥" title="Мультиплеер">
              <li>• Один игрок создаёт комнату и отправляет ссылку, второй открывает её</li>
              <li>• Каждый выбирает роль — второму достаётся оставшаяся</li>
              <li>• Соединение напрямую между браузерами (WebRTC), без сервера</li>
            </RulesBlock>
          </div>
        )}

        {settingsTab === 'abilities' && (
          <div>
            <p className="text-gray-400 text-sm mb-4">Способность можно применить снова, когда прошла половина перезарядки.</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {ABILITY_KEYS.map((key, index) => {
                const ability = ABILITIES[key];
                return (
                  <div key={key} className="bg-slate-700/50 p-4 rounded-lg">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-2xl">{ability.emoji}</span>
                      <div className="flex-1">
                        <h4 className="text-white font-bold">{ability.name}</h4>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-gray-400">
                          <span className="bg-purple-600/30 px-2 py-0.5 rounded">Клавиша {index + 1}</span>
                          <span>Перезарядка: {(ability.cooldown / 1000).toFixed(1)} с</span>
                          <span>Длится: {(ability.duration / 1000).toFixed(1)} с</span>
                        </div>
                      </div>
                    </div>
                    <p className="text-gray-300 text-sm">{ability.description}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {settingsTab === 'hats' && (
          <div>
            <p className="text-gray-400 text-sm mb-4">Шапка появится на твоём персонаже — ниндзя или курсоре, смотря за кого играешь.</p>
            <div className="grid grid-cols-2 gap-4">
              {[['none', '🚫', 'Без шапки', 'Классический вид'], ['tophat', '🎩', 'Цилиндр', 'Элегантный стиль']].map(([id, icon, title, subtitle]) => (
                <button
                  key={id}
                  onClick={() => chooseHat(id)}
                  className={`p-6 rounded-lg border-2 transition-all ${selectedHat === id ? 'border-purple-500 bg-purple-500/20' : 'border-gray-600 bg-slate-700/50 hover:border-gray-500'}`}
                >
                  <div className="text-5xl mb-2">{icon}</div>
                  <h4 className="text-white font-bold mb-1">{title}</h4>
                  <p className="text-gray-400 text-xs">{subtitle}</p>
                </button>
              ))}
            </div>
          </div>
        )}

        <BackButton onClick={() => setScreen('menu')}>← Назад в меню</BackButton>
      </Screen>
    );
  }

  if (screen === 'mp-menu') {
    return (
      <Screen>
        <div className="text-center mb-4"><span className="text-5xl">👥</span></div>
        <h1 className="text-2xl font-bold text-white mb-1 text-center">Мультиплеер</h1>
        <p className="text-gray-400 text-center mb-5 text-sm">Играй с другом онлайн</p>
        <Notice text={notice} onClose={() => setNotice('')} />

        <div className="mb-4">
          <label className="text-gray-400 text-sm mb-1 block" htmlFor="mp-name">Твоё имя</label>
          <input
            id="mp-name"
            type="text"
            placeholder="Игрок"
            value={playerName}
            maxLength={20}
            onChange={(e) => updateName(e.target.value)}
            className="w-full px-4 py-2.5 rounded-lg bg-slate-700 text-white border border-slate-600 focus:border-purple-400 outline-none"
          />
        </div>

        <button onClick={hostGame} className="w-full bg-gradient-to-r from-green-500 to-emerald-600 text-white px-5 py-3 rounded-lg text-lg font-bold hover:opacity-90 transition-opacity">
          🎮 Создать игру
        </button>

        <div className="relative my-4">
          <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-slate-600" /></div>
          <div className="relative flex justify-center"><span className="px-3 bg-slate-800 text-gray-500 text-sm">или</span></div>
        </div>

        <form onSubmit={(e) => { e.preventDefault(); joinGame(inputRoomCode); }}>
          <label className="text-gray-400 text-sm mb-1 block" htmlFor="room-code">Код комнаты</label>
          <input
            id="room-code"
            type="text"
            placeholder="XXXXXX"
            value={inputRoomCode}
            onChange={(e) => setInputRoomCode(normalizeRoomCode(e.target.value))}
            className="w-full px-4 py-2.5 mb-3 rounded-lg bg-slate-700 text-white border border-slate-600 focus:border-blue-400 outline-none uppercase tracking-widest text-center font-mono"
          />
          <button type="submit" className="w-full bg-gradient-to-r from-blue-500 to-indigo-600 text-white px-5 py-3 rounded-lg text-lg font-bold hover:opacity-90 transition-opacity">
            🚀 Присоединиться
          </button>
        </form>

        <BackButton onClick={() => resetToMenu()} />
      </Screen>
    );
  }

  if (screen === 'hosting' || screen === 'joining') {
    const hosting = screen === 'hosting';
    return (
      <Screen>
        <div className="text-center mb-4"><span className="text-5xl">{hosting ? '⏳' : '🔌'}</span></div>
        <h2 className="text-2xl font-bold text-white mb-5 text-center">
          {hosting ? (roomCode ? 'Ожидание игрока...' : 'Создаём комнату...') : 'Подключение...'}
        </h2>

        {hosting && roomCode && (
          <div className="bg-slate-700 rounded-xl p-5 mb-4">
            <p className="text-gray-400 text-sm text-center">Код комнаты</p>
            <p className="text-4xl text-center text-white font-mono tracking-[0.3em] mb-3">{roomCode}</p>
            <p className="text-gray-400 text-sm mb-1 text-center">Ссылка для друга:</p>
            <p className="text-sm text-center text-purple-400 mb-3 font-mono break-all px-2 select-all">{getInviteLink(roomCode)}</p>
            <button
              onClick={copyInviteLink}
              className={`w-full px-4 py-2.5 rounded-lg transition-colors text-white ${linkCopied ? 'bg-green-600' : 'bg-purple-600 hover:bg-purple-500'}`}
            >
              {linkCopied ? '✓ Ссылка скопирована!' : '📋 Скопировать ссылку'}
            </button>
          </div>
        )}
        <Notice text={notice} onClose={() => setNotice('')} />

        {(!hosting || !roomCode) && (
          <div className="flex flex-col items-center gap-3">
            <div className="animate-spin rounded-full h-12 w-12 border-4 border-purple-500/30 border-t-purple-500" />
            {!hosting && <p className="text-gray-400">Ищем комнату {roomCode}...</p>}
          </div>
        )}

        <BackButton onClick={() => resetToMenu()} />
      </Screen>
    );
  }

  if (screen === 'role-select') {
    return (
      <Screen width="max-w-xl">
        <div className="text-center mb-2"><span className="text-5xl">🎭</span></div>
        <h2 className="text-2xl font-bold text-white mb-2 text-center">Выбери роль</h2>
        <div className="flex items-center justify-center gap-2 mb-5">
          <span className="text-gray-400 text-sm">Играешь с:</span>
          <span className="bg-purple-600 text-white px-3 py-0.5 rounded text-sm font-bold">{opponentName || '...'}</span>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <RoleCard role="ninja" disabled={!!requestedRole} onClick={() => chooseMultiplayerRole('ninja')}>
            <NinjaControls />
          </RoleCard>
          <RoleCard role="cursor" disabled={!!requestedRole} onClick={() => chooseMultiplayerRole('cursor')}>
            <CursorControls />
          </RoleCard>
        </div>
        {requestedRole && <p className="text-gray-400 text-center text-sm mt-4">Ждём подтверждения от соперника...</p>}
        <BackButton onClick={() => resetToMenu()}>← Выйти</BackButton>
      </Screen>
    );
  }

  if (screen !== 'playing' || !game) return null;

  // ---------- Game screen ----------

  const now = performance.now();
  const isSingle = game.mode === 'single';
  const isNinja = game.role === 'ninja';
  const ability = game.ability ? ABILITIES[game.ability.name] : null;
  const size = CHASER_SIZE * (game.ninja.scale || 1);
  const shaking = !reduceMotion && now < game.shakeUntil;
  const shake = shaking ? `translate(${(Math.random() - 0.5) * 12}px, ${(Math.random() - 0.5) * 12}px)` : 'none';
  const slowed = now < game.slowUntil;
  const stunned = now < game.stunUntil;
  const crouching = isNinja && game.keys.down && !!game.ninja.onSurface;

  let result = null;
  if (game.over) {
    if (isSingle && isNinja) result = { icon: '🎉', title: 'ПОЙМАЛ!', label: 'Время поимки:' };
    else if (isSingle) result = { icon: '💀', title: 'ПОЙМАН!', label: 'Ты продержался:' };
    else if (isNinja) result = { icon: '🎉', title: 'ПОБЕДА!', label: `Ты поймал ${opponentName} за:` };
    else result = { icon: '💀', title: 'ПОЙМАН!', label: 'Ты продержался:' };
  }

  return (
    <div className="fixed inset-0 bg-black overflow-hidden select-none touch-none">
      {/* HUD */}
      <div className="absolute top-3 left-24 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-50 flex flex-wrap justify-center items-center gap-2 pointer-events-none">
        <div className="bg-black/80 border border-yellow-500 px-4 py-1.5 rounded-full text-white font-bold text-lg tabular-nums">
          ⏱ {formatTime(game.elapsed)}
        </div>
        {isSingle && (
          <div className="bg-black/70 border border-slate-600 px-3 py-1.5 rounded-full text-white text-sm">
            {DIFFICULTIES[game.difficulty].emoji} {DIFFICULTIES[game.difficulty].label}
          </div>
        )}
        {isNinja && game.bunny.streak > 0 && game.ninja.onSurface !== 'ground' && (
          <div className="bg-gradient-to-r from-orange-500 to-red-500 px-3 py-1.5 rounded-full text-white font-bold text-sm">🔥 COMBO x{game.bunny.streak}</div>
        )}
        {ability && (
          <div className={`${ability.color} px-3 py-1.5 rounded-full text-white font-bold text-sm`}>{ability.emoji} {ability.name}</div>
        )}
        {slowed && <div className="bg-orange-500 px-3 py-1.5 rounded-full text-white font-bold text-sm">⏱️ ЗАМЕДЛЕНИЕ</div>}
        {stunned && <div className="bg-indigo-600 px-3 py-1.5 rounded-full text-white font-bold text-sm">💫 ОГЛУШЁН</div>}
        {!isSingle && (
          <div className="bg-purple-600/80 px-3 py-1.5 rounded-full text-white text-sm">vs <span className="font-bold">{opponentName}</span></div>
        )}
        {!isSingle && netInfo && (
          <div
            className="bg-black/70 border border-slate-600 px-3 py-1.5 rounded-full text-sm tabular-nums"
            title={netInfo.relay ? 'Соединение идёт через TURN-сервер' : 'Прямое соединение между игроками'}
          >
            <span className={netInfo.ping < 80 ? 'text-green-400' : netInfo.ping < 160 ? 'text-yellow-400' : 'text-red-400'}>📶 {netInfo.ping} мс</span>
            {netInfo.relay != null && <span className="text-gray-400"> · {netInfo.relay ? 'через сервер' : 'напрямую'}</span>}
          </div>
        )}
      </div>

      <button
        onClick={() => resetToMenu()}
        className="absolute top-3 left-3 z-50 bg-black/80 border border-gray-600 text-white px-3 py-2 rounded-lg hover:bg-gray-800 transition-colors text-sm"
      >
        ← Меню
      </button>

      {/* Field */}
      <div
        ref={gameAreaRef}
        onPointerDown={onGamePointerDown}
        onContextMenu={(e) => e.preventDefault()}
        className={`relative w-full h-full touch-none ${game.over || isNinja ? 'cursor-default' : 'cursor-none'}`}
        style={{
          background: 'linear-gradient(to bottom, #1a1a2e 0%, #16213e 50%, #0f3460 100%)',
        }}
      >
        {/* Shake moves this inner layer only, so pointer coordinates of the field stay stable */}
        <div className="absolute inset-0" style={{ transform: shake }}>
        <div
          className="absolute inset-0 pointer-events-none opacity-10"
          style={{
            backgroundImage: 'linear-gradient(rgba(139, 92, 246, 0.3) 1px, transparent 1px), linear-gradient(90deg, rgba(139, 92, 246, 0.3) 1px, transparent 1px)',
            backgroundSize: '50px 50px',
          }}
        />

        <MotionTrails
          bodies={[game.ninja, ...game.clones].map((b, i) => ({
            key: i === 0 ? 'ninja' : b.id,
            trail: b.trail,
            alpha: b.trailAlpha || 0,
            size: CHASER_SIZE * (b.scale || 1),
            // Clones keep the ninja's colour for the cursor player, pink for the ninja player
            color: i > 0 && isNinja ? '#ec4899' : '#ef4444',
          }))}
        />

        {/* Particles: a soft radial gradient instead of box-shadow/blur, moved with transform (no layout, cheap paint) */}
        {game.particles.map((p) => (
          <div
            key={p.id}
            className="absolute left-0 top-0 rounded-full pointer-events-none"
            style={{
              width: p.size * 2,
              height: p.size * 2,
              transform: `translate(${p.x - p.size}px, ${p.y - p.size}px)`,
              background: `radial-gradient(circle, ${p.color} 0%, ${p.color} 35%, transparent 70%)`,
              opacity: p.life * (p.soft ? 0.5 : 0.9),
            }}
          />
        ))}

        {game.waves.map((wave) => (
          <div
            key={wave.id}
            className="absolute rounded-full pointer-events-none"
            style={{
              left: wave.x - wave.radius,
              top: wave.y - wave.radius,
              width: wave.radius * 2,
              height: wave.radius * 2,
              border: '4px solid rgba(165, 180, 252, 0.9)',
              background: 'radial-gradient(circle, transparent 55%, rgba(99, 102, 241, 0.25) 75%, transparent 80%)',
              opacity: (1 - wave.radius / wave.maxRadius) * 0.95,
              boxShadow: '0 0 24px rgba(129, 140, 248, 0.8), inset 0 0 24px rgba(129, 140, 248, 0.5)',
            }}
          />
        ))}

        <svg className="absolute inset-0 w-full h-full pointer-events-none z-10">
          {game.lines.map((line) => {
            const opacity = Math.max(0, 1 - (now - line.createdAt) / LINE_LIFETIME);
            // Glow is a wide translucent stroke underneath: much cheaper than a drop-shadow filter per segment
            return (
              <g key={line.id} stroke="rgb(34, 211, 238)" strokeLinecap="round">
                <line x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} strokeOpacity={opacity * 0.25} strokeWidth={LINE_THICKNESS * 2.5} />
                <line x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} strokeOpacity={opacity} strokeWidth={LINE_THICKNESS} />
              </g>
            );
          })}
        </svg>

        {!game.over && (
          <>
            <div
              className={`absolute pointer-events-none z-50 rounded-full ${stunned ? 'bg-indigo-300 animate-pulse' : slowed ? 'bg-orange-300' : 'bg-yellow-400'}`}
              style={{
                left: game.cursor.x - CURSOR_SIZE / 2,
                top: game.cursor.y - CURSOR_SIZE / 2,
                width: CURSOR_SIZE,
                height: CURSOR_SIZE,
                boxShadow: stunned ? '0 0 18px rgba(165, 180, 252, 0.9)' : slowed ? '0 0 22px rgba(249, 115, 22, 0.9)' : '0 0 15px rgba(251, 191, 36, 0.8)',
              }}
            />
            {stunned && (
              <div className="absolute pointer-events-none z-50 text-lg animate-spin" style={{ left: game.cursor.x - 10, top: game.cursor.y - CURSOR_SIZE - 6 }}>💫</div>
            )}
            {!isNinja && selectedHat === 'tophat' && (
              <div
                className="absolute pointer-events-none z-50 text-xl"
                style={{ left: game.cursor.x, top: game.cursor.y - CURSOR_SIZE / 2 - 10, transform: 'translate(-50%, -50%)' }}
              >
                🎩
              </div>
            )}
          </>
        )}

        <Afterimages items={game.afterimages} now={now} animTime={game.animTime} />
        {game.ability?.name === 'GROW' && <GrowAura x={game.ninja.x} y={game.ninja.y} size={size} />}
        {game.ability?.name === 'MAGNET' && !game.over && <MagnetBeam from={game.ninja} to={game.cursor} />}

        {/* The ninja player sees translucent pink clones; the cursor player cannot tell them from the ninja */}
        {game.clones.map((clone) => (
          <div key={clone.id} className="absolute inset-0 pointer-events-none" style={{ zIndex: isNinja ? 1 : 1 + stackKey(clone.id) }}>
          <AnimatedChaser
            x={clone.x}
            y={clone.y}
            size={CHASER_SIZE}
            opacity={isNinja ? Math.max(0.25, 0.85 - ((now - clone.createdAt) / CLONE_LIFETIME) * 0.6) : 1}
            ability={isNinja ? null : game.ability?.name}
            isClone={isNinja}
            vx={clone.vx}
            vy={clone.vy}
            onSurface={clone.onSurface}
            animTime={game.animTime + clone.createdAt}
            cursorX={game.cursor.x}
            cursorY={game.cursor.y}
          />
          </div>
        ))}

        <div className="absolute inset-0 pointer-events-none" style={{ zIndex: isNinja || !game.clones.length ? 41 : 1 + stackKey((game.clones[0].id | 0) ^ 0x5bd1e995) }}>
        <AnimatedChaser
          x={game.ninja.x}
          y={game.ninja.y}
          size={size}
          opacity={1}
          ability={game.ability?.name}
          isClone={false}
          vx={game.ninja.vx}
          vy={game.ninja.vy}
          onSurface={game.ninja.onSurface}
          animTime={game.animTime}
          isCrouching={crouching}
          cursorX={game.cursor.x}
          cursorY={game.cursor.y}
          selectedHat={isNinja ? selectedHat : 'none'}
        />
        </div>

        {isNinja && game.ninja.onSurface === 'left_wall' && <div className="absolute left-0 top-1/2 -translate-y-1/2 w-2 h-32 bg-green-400 opacity-70" />}
        {isNinja && game.ninja.onSurface === 'right_wall' && <div className="absolute right-0 top-1/2 -translate-y-1/2 w-2 h-32 bg-green-400 opacity-70" />}

        <FxLayer fx={game.fx} />
        {slowed && <TimeSlowOverlay />}

        <div
          className="absolute bottom-0 left-0 right-0 h-2"
          style={{ background: 'linear-gradient(to top, #10b981, #059669)', boxShadow: '0 0 20px rgba(16, 185, 129, 0.5)' }}
        />

        {!game.over && game.elapsed < 4000 && (
          <div className={`absolute ${isNinja ? 'top-[13rem] sm:top-32' : 'top-24 sm:top-20'} left-1/2 -translate-x-1/2 z-20 pointer-events-none px-4 w-max max-w-full`}>
            <div className="bg-black/70 px-5 py-2.5 rounded-full border border-purple-500/50 text-white text-sm sm:text-base text-center">
              {isNinja
                ? (touch ? '🥷 Кнопки внизу — бег и прыжок, иконки сверху — способности' : '🥷 Лови курсор! A/D — бег, Space — прыжок, 1-7 — способности')
                : (touch ? '🎯 Води пальцем — убегай и рисуй стены!' : '🎯 Убегай мышкой! Зажми ЛКМ — рисуй стены')}
            </div>
          </div>
        )}

        </div>

        {result && (
          <div className="absolute inset-0 bg-black/80 flex z-40 p-4 overflow-y-auto touch-pan-y" onPointerDown={(e) => e.stopPropagation()}>
            <div className="bg-gradient-to-br from-red-900 via-red-800 to-red-900 rounded-3xl p-6 sm:p-10 text-center border-4 border-red-600 max-w-md w-full m-auto">
              <div className="text-7xl mb-4">{result.icon}</div>
              <h2 className="text-4xl sm:text-5xl font-bold text-white mb-4">{result.title}</h2>
              <p className="text-xl sm:text-2xl text-red-200 mb-2">{result.label}</p>
              <p className="text-5xl font-bold text-yellow-400 mb-3 tabular-nums">{formatTime(game.elapsed)}</p>
              {game.result && (
                <p className="text-red-100 mb-6">
                  {game.result.isRecord ? '🏆 Новый рекорд!' : `Рекорд: ${formatTime(game.result.best)}`}
                </p>
              )}
              <button
                onClick={isSingle ? () => startSinglePlayer(game.role) : restartMultiplayer}
                className="mt-2 w-full bg-gradient-to-r from-green-500 to-green-600 text-white px-8 py-4 rounded-2xl text-2xl font-bold hover:scale-105 transition-transform"
              >
                🔄 {isSingle ? 'Ещё раз!' : 'Играть ещё!'}
              </button>
              {isSingle && (
                <button onClick={() => { gameRef.current = null; setScreen('sp-select'); }} className="block w-full mt-3 bg-slate-700 text-white px-8 py-3 rounded-xl text-lg hover:bg-slate-600 transition-colors">
                  🎭 Сменить роль
                </button>
              )}
              <button onClick={() => resetToMenu()} className="block w-full mt-3 bg-slate-800 text-white px-8 py-3 rounded-xl text-lg hover:bg-slate-700 transition-colors">
                ← Главное меню
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Ability bar (ninja only) — clickable/tappable as well as keys 1-7 */}
      {isNinja && !game.over && (
        <div className="absolute top-[6.5rem] sm:top-16 left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-50 flex flex-wrap justify-center gap-1.5 sm:gap-2">
          {ABILITY_KEYS.map((key, i) => {
            const def = ABILITIES[key];
            const active = game.ability?.name === key;
            const ready = canUseAbility(game, key, now);
            const remaining = Math.max(0, abilityReadyAt(game, key) - now);
            const cooldownShare = Math.min(1, remaining / (def.cooldown / 2));
            return (
              <button
                key={key}
                onPointerDown={(e) => {
                  e.preventDefault();
                  triggerAbility(key);
                }}
                title={def.name}
                className={`relative ${def.color} text-white w-10 h-10 sm:w-12 sm:h-12 rounded-lg flex flex-col items-center justify-center transition-transform ${active ? 'ring-2 ring-white scale-110' : ready ? 'opacity-90' : 'opacity-40'}`}
                style={{ boxShadow: active ? `0 0 20px ${def.glow}` : 'none' }}
              >
                <span className="text-base sm:text-lg leading-none">{def.emoji}</span>
                <span className="text-[10px] sm:text-xs opacity-80">{i + 1}</span>
                {remaining > 0 && (
                  <span className="absolute bottom-0 left-0 right-0 bg-black/50 rounded-b-lg" style={{ height: `${cooldownShare * 100}%` }} />
                )}
              </button>
            );
          })}
        </div>
      )}

      {isNinja && touch && !game.over && <TouchPad game={game} />}
    </div>
  );
}

const MenuButton = ({ gradient, icon, title, subtitle, onClick }) => (
  <button
    onClick={onClick}
    className={`w-full bg-gradient-to-r ${gradient} text-white px-5 py-4 rounded-xl text-lg font-bold hover:opacity-90 transition-opacity flex items-center justify-center gap-3`}
  >
    <span className="text-2xl">{icon}</span>
    <div className="text-left">
      <div>{title}</div>
      <div className="text-xs opacity-80 font-normal">{subtitle}</div>
    </div>
  </button>
);

const RulesBlock = ({ icon, title, children }) => (
  <div className="bg-slate-700/50 p-4 rounded-lg">
    <h3 className="text-xl font-bold text-white mb-3 flex items-center gap-2"><span>{icon}</span> {title}</h3>
    <ul className="space-y-2 text-sm">{children}</ul>
  </div>
);

// On-screen buttons for playing the ninja on a touch screen
const TouchPad = ({ game }) => {
  const hold = (action) => ({
    onPointerDown: (e) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      game.keys[action] = true;
    },
    onPointerUp: () => { game.keys[action] = false; },
    onPointerCancel: () => { game.keys[action] = false; },
  });
  const btn = 'w-16 h-16 rounded-full bg-white/10 border border-white/25 text-white text-2xl flex items-center justify-center active:bg-white/30 touch-none';
  return (
    <>
      <div className="absolute bottom-6 left-4 z-50 flex gap-3">
        <button className={btn} {...hold('left')} aria-label="Влево">◀</button>
        <button className={btn} {...hold('right')} aria-label="Вправо">▶</button>
      </div>
      <div className="absolute bottom-6 right-4 z-50 flex gap-3">
        <button className={btn} {...hold('up')} aria-label="Карабкаться">▲</button>
        <button className={btn} {...hold('jump')} aria-label="Прыжок">⤒</button>
      </div>
    </>
  );
};
