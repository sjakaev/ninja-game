import Peer from 'peerjs';

// Prefix keeps our room IDs apart from other apps on the shared public PeerJS broker
const PEER_PREFIX = 'ninja-chase-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I look-alikes
const MAX_ATTEMPTS = 3;

// STUN finds a direct route between the players. When a NAT blocks it (mobile internet, office
// networks, many ISPs) only a TURN relay helps; its credentials come from the build environment
// (see README → "TURN-сервер"), so they are not hard-coded and can be rotated.
const env = import.meta.env;
const TURN_SERVERS = env.VITE_TURN_URLS
  ? [{
      urls: env.VITE_TURN_URLS.split(',').map((url) => url.trim()).filter(Boolean),
      username: env.VITE_TURN_USERNAME,
      credential: env.VITE_TURN_CREDENTIAL,
    }]
  : [];
export const hasTurnServer = TURN_SERVERS.length > 0;

const ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ...TURN_SERVERS,
];

const DIRECT_CONNECTION_FAILED = hasTurnServer
  ? 'Комната найдена, но соединиться не удалось даже через ретранслятор. Проверь интернет и попробуй ещё раз.'
  : 'Комната найдена, но сеть одного из игроков не пускает прямое соединение (так бывает с мобильным интернетом и рабочими сетями). Попробуйте подключиться к одной Wi-Fi сети.';

const PEER_OPTIONS = { debug: import.meta.env.DEV ? 1 : 0, config: { iceServers: ICE_SERVERS } };

export const normalizeRoomCode = (code) => (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

const generateRoomCode = () =>
  Array.from({ length: 6 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');

/**
 * Opens a room. Calls onReady(code) once players can join and onConnection(conn) for every
 * incoming connection. onError(message) is called at most once, only if the room cannot be created.
 */
export const hostRoom = ({ onReady, onConnection, onError }) => {
  let peer = null;
  let timer = null;
  let destroyed = false;
  let opened = false;
  let attempts = 0;

  const fail = (message) => {
    if (destroyed) return;
    destroyed = true;
    clearTimeout(timer);
    peer?.destroy();
    onError(message);
  };

  const start = () => {
    attempts += 1;
    const code = generateRoomCode();
    peer = new Peer(PEER_PREFIX + code, PEER_OPTIONS);
    timer = setTimeout(() => fail('Не удалось создать комнату: сервер не отвечает.'), 10000);

    peer.on('open', () => {
      clearTimeout(timer);
      opened = true;
      onReady(code);
    });
    peer.on('connection', (conn) => !destroyed && onConnection(conn));
    // Losing the broker does not break an established match; keep the room reachable with backoff
    let reconnects = 0;
    peer.on('open', () => { reconnects = 0; });
    peer.on('disconnected', () => {
      if (destroyed || reconnects >= 5) return;
      reconnects += 1;
      setTimeout(() => !destroyed && peer.disconnected && !peer.destroyed && peer.reconnect(), 1000 * reconnects);
    });
    peer.on('error', (err) => {
      if (destroyed || opened) return;
      clearTimeout(timer);
      if (err.type === 'unavailable-id' && attempts < MAX_ATTEMPTS) {
        peer.destroy();
        start();
      } else {
        fail('Не удалось создать комнату. Проверь интернет и попробуй ещё раз.');
      }
    });
  };

  start();
  return {
    destroy() {
      destroyed = true;
      clearTimeout(timer);
      peer?.destroy();
    },
  };
};

/**
 * Connects to a room, retrying a few times (the host may still be starting up).
 * Calls onOpen(conn) on success or onError(message) once after all attempts fail.
 */
export const joinRoom = (code, { onOpen, onError }) => {
  const peer = new Peer(PEER_OPTIONS);
  let timer = null;
  let destroyed = false;
  let attempt = 0;
  let current = null; // connection of the attempt in progress
  let connected = false; // once the data channel is open the broker is no longer needed

  const fail = (message) => {
    if (destroyed) return;
    destroyed = true;
    clearTimeout(timer);
    peer.destroy();
    onError(message);
  };

  const retry = (conn, message) => {
    if (destroyed || !conn || conn !== current) return; // stale attempt
    current = null;
    clearTimeout(timer);
    conn?.close();
    if (++attempt < MAX_ATTEMPTS) timer = setTimeout(connect, 1500);
    else fail(message);
  };

  const connect = () => {
    if (destroyed) return;
    const conn = peer.connect(PEER_PREFIX + code, { reliable: true });
    current = conn;
    let iceStarted = false; // the host replied and both sides are trying network routes
    timer = setTimeout(() => {
      if (iceStarted && conn === current) fail(DIRECT_CONNECTION_FAILED);
      else retry(conn, 'Не удалось подключиться: время ожидания истекло.');
    }, 12000);
    conn.on('open', () => {
      if (destroyed || conn !== current) return;
      clearTimeout(timer);
      current = null;
      connected = true;
      onOpen(conn);
    });
    conn.on('error', (err) => {
      // PeerJS reports ICE failure as 'negotiation-failed' before the state event
      if (err?.type === 'negotiation-failed' && conn === current) fail(DIRECT_CONNECTION_FAILED);
      else retry(conn, 'Не удалось подключиться к комнате.');
    });
    // The host answered but no network route works: retrying will not help, so say why right away
    conn.on('iceStateChanged', (state) => {
      iceStarted = true;
      if (state === 'failed' && conn === current) fail(DIRECT_CONNECTION_FAILED);
    });
  };

  timer = setTimeout(() => fail('Сервер не отвечает. Попробуй ещё раз.'), 10000);
  peer.on('open', () => {
    clearTimeout(timer);
    connect();
  });
  peer.on('error', (err) => {
    if (destroyed || connected) return;
    if (err.type === 'peer-unavailable') retry(current, 'Комната не найдена. Проверь код или ссылку.');
    else if (current || !peer.open) fail('Ошибка соединения с сервером. Попробуй ещё раз.');
  });
  peer.on('disconnected', () => !destroyed && !connected && peer.reconnect());

  return {
    destroy() {
      destroyed = true;
      clearTimeout(timer);
      peer.destroy();
    },
  };
};

// Positions are sent ~30-60 times a second. On PeerJS's reliable, ordered channel one lost packet
// holds back every later message (head-of-line blocking) and the opponent freezes, then jumps.
// Fresh state makes old state worthless, so it goes over an extra unordered channel without
// retransmits, created on the same connection by both players (pre-negotiated id, no signalling).
const STATE_CHANNEL_ID = 100;

export const openStateChannel = (conn, onMessage) => {
  let channel = null;
  try {
    channel = conn.peerConnection.createDataChannel('state', {
      negotiated: true, id: STATE_CHANNEL_ID, ordered: false, maxRetransmits: 0,
    });
    channel.onmessage = (e) => {
      try {
        onMessage(JSON.parse(e.data));
      } catch {
        // ignore malformed packets
      }
    };
  } catch {
    channel = null; // fall back to the reliable channel
  }
  let seq = 0;
  return {
    send(msg) {
      const packet = { ...msg, s: ++seq };
      if (channel?.readyState === 'open') channel.send(JSON.stringify(packet));
      else if (conn.open) conn.send(packet);
    },
    close() {
      channel?.close();
    },
  };
};
