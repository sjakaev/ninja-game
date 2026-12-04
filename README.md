# 🥷 Ninja Chase

A browser arcade game: ninja versus cursor. One player is a ninja who runs, wall-jumps and uses abilities to catch the cursor. The other is the cursor, which runs away and draws walls to block the ninja. Play alone against the AI or online with a friend via a link.

**[▶️ Play online](https://sjakaev.github.io/ninja-game/)**

## Modes

| Mode | How it plays |
|---|---|
| **Single player — ninja** | You control the ninja with the keyboard; an AI cursor flees. Catch it as fast as you can. |
| **Single player — cursor** | Escape the AI ninja with your mouse (or finger). Survive as long as you can. |
| **Multiplayer** | Create a room, send your friend the link, pick roles. Peer-to-peer (WebRTC), no game server. |

### Difficulty (single player)

| Level | AI cursor (you are the ninja) | AI ninja (you are the cursor) |
|---|---|---|
| 🟢 Easy | Slow, only notices the ninja up close | Slow, rarely jumps or uses abilities |
| 🟡 Normal | Faster, sees further, sometimes dodges dashes | Predicts your movement, dashes when close |
| 🔴 Hard | Fast, predicts your movement, dodges dashes | Fast, jumps and uses abilities often |

Records (best time) are kept per role and difficulty. Multiplayer never uses AI.

## Controls

### 🥷 Ninja

| Key | Action |
|---|---|
| `A` / `D` or `←` / `→` | Run (you accelerate) |
| `Space`, `W` or `↑` | Jump |
| On a wall: `W` / `↑` | Climb |
| On a wall: `Space` | Wall jump |
| `S` or `↓` | Crouch |
| `1`–`7` | Abilities (see below); the on-screen icons are clickable too |

Jumping right after landing builds a **bunny hop combo** — each jump goes higher. Keys are bound to physical positions, so any keyboard layout works.

### 🎯 Cursor

| Action | How |
|---|---|
| Move | Mouse |
| Draw a wall | Hold the left button and drag. Walls are solid for the ninja (it bounces off or stands on them) and vanish after 5 seconds |

### 📱 Phones

On touch screens the cursor follows your finger (touching also draws a wall), and the ninja gets on-screen buttons: ◀ ▶ run, ▲ climb, ⤒ jump.

## Ninja abilities

| # | Ability | Effect | Lasts | Cooldown |
|---|---|---|---|---|
| 1 | 🚀 Super Jump | A powerful leap upwards | 0.6 s | 1.25 s |
| 2 | ⚡ Dash | Dash towards the cursor | 0.4 s | 3 s |
| 3 | 💪 Giant | The ninja smoothly grows by 80% | 2.5 s | 5 s |
| 4 | 👥 Clones | 4 decoy clones (see below) | 4 s | 6 s |
| 5 | 💥 Shockwave | 3 shockwaves and screen shake; a cursor hit by a wave is stunned for 0.7 s | 0.8 s | 3.5 s |
| 6 | ⏱️ Chronos | Slows the cursor while the ninja moves as usual | 2 s | 7 s |
| 7 | 🧲 Magnet | Pulls the cursor towards the ninja | 2.5 s | 4 s |

Only one ability is active at a time. It can be used again once half of its cooldown has passed. The AI ninja also has 🌀 **Teleport**.

### 👥 Clones

The ninja vanishes in a puff of smoke and four clones leap out. Each behaves differently:

- **two hunters** chase the cursor, jumping and climbing, from different sides;
- the **runner** flees away from the cursor;
- the **trickster** stands still, then suddenly bolts or jumps.

To the cursor player the clones look exactly like the real ninja: same colour, glow and animation. The ninja sees them pink and translucent. A clone that touches the cursor catches it. After 4 seconds the clones vanish in smoke.

### Animations

Every ability has its own animation: a ring and sparks for Super Jump, afterimages and a flash for Dash, a golden aura for Giant, smoke for Clones, a flash and screen shake for Shockwave, a clock dial and tint for Chronos, field lines for Magnet and portals for Teleport. A running ninja (and clones) leaves a trail that grows with speed and fades when stopping. In multiplayer the cursor player sees the same effects. With "reduce motion" enabled in the system, continuous animations are turned off.

## Settings

In **Settings** you can set your name (used in multiplayer), read the rules and ability list, and pick a hat. Everything is stored in `localStorage`.

## How multiplayer works

1. The host clicks **Create game** — a room is created with a 6-character code and a link like `…/ninja-game/?join=ABC123`.
2. The friend opens the link (or types the code); the connection is made automatically, with up to three attempts.
3. Either player picks a role and the other gets the remaining one. The host assigns roles, so simultaneous clicks cannot give both players the same one.
4. The ninja's machine is authoritative: it runs physics, abilities and catch detection and sends its state about 30 times a second; the cursor sends its position every frame. Positions travel over a separate unordered channel without retransmits (a lost packet does not delay later ones); events such as roles, walls and catches use the reliable channel. The opponent is drawn with velocity prediction that accounts for the measured ping. The game shows the ping and whether the link is `direct` or `relayed` (TURN). Coordinates are normalised (0…1), so players with different screens share the same field.
5. **Play again** takes both players back to role selection. If the guest leaves or the connection drops (checked every second, 15 s timeout), the host stays in the open room and can invite someone else.

[PeerJS](https://peerjs.com/) is used: its public broker lets players find each other and Google's STUN servers help set up a direct connection.

### TURN server

A direct connection works on most home networks. If one player's network blocks it (mobile data, work networks, some ISPs), a TURN relay is needed. Without one the game says: "Room found, but one player's network blocks direct connections".

TURN is configured through repository secrets, with no code changes:

1. Get TURN access from any provider, for example the free tier of [Metered](https://www.metered.ca/stun-turn) or [ExpressTURN](https://www.expressturn.com/). You need server URLs, a username and a password.
2. Add repository secrets (**Settings → Secrets and variables → Actions**) or run:
   ```bash
   gh secret set TURN_URLS --body "turn:host:80,turn:host:443?transport=tcp"
   gh secret set TURN_USERNAME
   gh secret set TURN_CREDENTIAL
   ```
3. Redeploy (**Actions → Deploy to GitHub Pages → Run workflow**) or push any commit.

For a local build, copy [`.env.example`](.env.example) to `.env.local` and fill in the same values. The TURN username and password end up in the page's code — that is how WebRTC works — so use a separate account with a traffic limit.

## Running locally

Requires Node.js 18+.

```bash
npm install
npm run dev
```

The game opens at <http://localhost:5173/ninja-game/>.

Build and preview the production version:

```bash
npm run build
npm run preview
```

## Deployment

Every push to `main` builds the project and publishes it to GitHub Pages through GitHub Actions ([`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)). In the repository, **Settings → Pages → Source** must be **GitHub Actions**.

If you fork under a different name, change `base` in [`vite.config.js`](vite.config.js) to `/<repository-name>/`.

## Tech stack

- [React 18](https://react.dev/) — UI and game loop
- [Vite 5](https://vitejs.dev/) — build tool
- [Tailwind CSS 3](https://tailwindcss.com/) — styling
- [PeerJS](https://peerjs.com/) — WebRTC peer-to-peer

## Project structure

```
src/
  App.jsx                       — screens, input, game loop, multiplayer protocol
  game/config.js                — constants, abilities, difficulty levels
  game/engine.js                — simulation: physics, AI, clones, abilities, effects
  game/network.js               — PeerJS rooms: create, join, retries
  components/AnimatedChaser.jsx — the SVG ninja
  components/Effects.jsx        — ability animations
  main.jsx, index.css           — entry point and styles
.github/workflows/deploy.yml    — GitHub Pages deployment
```

Game state lives in one mutable object outside React; a single `requestAnimationFrame` loop advances the simulation and redraws the frame. Physics is frame-rate independent (60 Hz and 120 Hz play the same).

## License

MIT
