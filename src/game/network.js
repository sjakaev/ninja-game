import Peer from 'peerjs';

// Prefix keeps our room IDs apart from other apps on the shared public PeerJS broker
const PEER_PREFIX = 'ninja-chase-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I look-alikes
const MAX_ATTEMPTS = 3;

// STUN for direct connections, TURN relay as a fallback when NAT blocks peer-to-peer
const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.relay.metered.ca:80' },
  { urls: 'turn:global.relay.metered.ca:80', username: 'e8dd65b92f6799b2b8d0b994', credential: 'uUvwbnxPCXb/KPRi' },
  { urls: 'turn:global.relay.metered.ca:443', username: 'e8dd65b92f6799b2b8d0b994', credential: 'uUvwbnxPCXb/KPRi' },
  { urls: 'turn:global.relay.metered.ca:443?transport=tcp', username: 'e8dd65b92f6799b2b8d0b994', credential: 'uUvwbnxPCXb/KPRi' },
];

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
    timer = setTimeout(() => retry(conn, 'Не удалось подключиться: время ожидания истекло.'), 8000);
    conn.on('open', () => {
      if (destroyed || conn !== current) return;
      clearTimeout(timer);
      current = null;
      connected = true;
      onOpen(conn);
    });
    conn.on('error', () => retry(conn, 'Не удалось подключиться к комнате.'));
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
