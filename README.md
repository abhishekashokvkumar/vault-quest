# Vault Quest — 1–8 Player LAN Party Game

A co-op 2D dungeon game where **phones & iPads are the controllers** and a **TV shows one big shared map** with everyone on it. Zero external npm dependencies — runs on Node.js 18+.

## Quick Start on Your LAN

1. On the computer connected to your TV (Mac, Linux, or Windows with Node.js 18+):
   ```bash
   ./start.sh
   ```
   *(Default port is `8090`, binding to `0.0.0.0`. Override port with `PORT=3000 ./start.sh`, or set the join URL shown on the TV with `PUBLIC_URL=http://192.168.1.42:8090 ./start.sh`. Otherwise the server automatically picks the first non-internal LAN IPv4 address, preferring `192.168.x`/`10.x` over Docker/bridge `172.17–172.31` addresses.)*

   *(Plain LAN play uses WebSocket. Behind HTTP-only reverse proxies that do not forward WebSocket upgrades, clients automatically fall back after ~2 s to Server-Sent Events `GET es` + `POST in`.)*

2. **On the TV browser**, open:
   ```
   http://localhost:8090/tv
   ```
   *(Opening `/index.html` also redirects straight to `/tv`.)*

3. **On each phone or iPad** (connected to the same Wi-Fi), open the LAN URL printed in the terminal and shown in the top-right corner of the TV:
   ```
   http://<YOUR-COMPUTER-LAN-IP>:8090/
   ```
   - Each phone is automatically assigned the next free player slot (`P1`–`P8`).
   - Reloading a phone keeps your player slot (the token is kept per tab in `sessionStorage`, so two tabs never share a player).
   - Phones reconnect by themselves: after a Wi-Fi drop or a server restart they retry with backoff (0.5 s → 8 s), and at once when the tab comes back to the foreground. A ping every 3 s catches dead connections. An old/unknown token (e.g. after a restart) silently gets a fresh slot.
   - A dropped phone keeps its slot (and gear) for **20 s** (`DISCONNECT_GRACE_MS`); the TV card shows **OFFLINE 15s** counting down, then the slot is freed.
   - A 9th visitor sees **GAME FULL (8/8)**, stays connected and joins automatically when a slot frees.
   - USB/Bluetooth gamepads plugged into the TV computer also work directly on `/tv` (press any button to join).
   - For testing, the TV page also takes the keyboard: arrows / WASD move, Space = attack, B = bow, Q = drop (the first key press joins a player).

## How to Play

- **One shared map (48 × 27 tiles, 37 px tiles on a 1920 × 1080 TV)** fills the TV. Every corridor, maze path, the diagonal and both gates are **2 tiles wide**, so players can pass each other. Every layer is visible: walls, the Lock / Iron Fence / Vault (open or closed), crates, dropped loot and keys, every enemy and boss with its health bar, and all players. A slim top bar shows the team keys, the objective, each player's hearts, revives and gear, and the join URL; during play the QR code sits in the dark bottom-left corner of the map.
- **Controls (phone):** a big 4-way **arrow pad**. Tap = one tile, hold = keep walking (4 tiles/s), let go = stop. Hold an arrow with one thumb and press ATTACK / BOW with the other. **Use joystick** switches to a joystick (dead zone, snaps to 4 directions, no drift); the choice is remembered.
- **RESET (TV top bar)** asks first, then starts a fresh run without restarting the server: offline players are removed, connected phones stay in with fresh gear at the start, the leaderboard is kept. **RESET & KICK EVERYONE** frees every slot; phones that are really there rejoin by themselves. PLAY AGAIN also drops offline players.
- **Colour = armour.** Everyone starts in **wooden** armour (brown). The token, the TV card and the phone header take the colour of your best armour: wooden brown, copper orange, iron silver-grey, diamond cyan, netherite near-black with a light outline. Players are told apart by the big number on the token and a thin ring (P1 blue, P2 red, P3 green, P4 yellow, P5 purple, P6 pink, P7 teal, P8 white). A respawn loses the loot: back to wooden and brown.
- **Bow auto-aim:** BOW shoots the nearest living enemy within 3 tiles that you can see. With nothing in range you get "No target" and no cooldown is spent.
- **Nothing hits through walls.** A sword only hits an enemy on your tile or a neighbouring tile (diagonals only if the corner isn't two walls). Walls and closed gates block the bow's target choice and break an arrow in flight. Enemies follow the same rule: no damage through a wall.
- **Supply crates keep coming.** From the moment the first player joins, a new crate drops on a random free floor tile every `CRATE_SPAWN_SECONDS` (default 20 s), preferring places the team can reach right now. The TV top bar shows **NEXT CRATE m:ss** and the crate pops in with a gold ring. At most `MAX_CRATES_ON_MAP` (20) unopened crates are on the map.
- **Enemies are slower than you** (minion 0.9 s per tile, maze boss 1.2 s, iron giant 1.6 s, mega boss 1.8 s; you take 0.25 s) and show a red wind-up ring before they hit, so you can step away.
- **Stage 1, the maze (right):** start bottom-right. Open crates for swords, armour and bows (5 tiers; better gear is put on at once; **DROP** shares extras). Beat the **3 Maze Bosses** (`✱`) for **3 Boss Keys** to open the **Lock** at the bottom-left of the maze.
- **Stage 2, the open area (top-left):** follow the diagonal path up-left. Beat the **3 Iron Giants** for **3 Iron Keys** and open the **Iron Fence** on the diagonal's lower wall.
- **Stage 3, the plain battle field (bottom-left):** beat the **Mega Boss** (`M`) and his minions for the **Diamond Key**.
- **Then the portal:** carry the Diamond Key to the **Diamond Vault** at the top of the maze and step into the portal.
- **Level 2, the gold stage:** beat all 20 bandits before they steal the gold. Three villagers thank the team and give everyone **diamond** armour, sword and bow; whatever is as good or better stays.
- **Level 3, the laser maze:** three lasers block the way. Each quest (defeat the guards, walk up to the levers) switches off its own laser. A laser that is on blocks and hurts. Behind the last one wait **three big bosses**, one after another.
- **Win:** beat the third boss.
- **Gear drops:** when you get a better piece, the old one falls to the floor beside you. Anyone for whom it is better picks it up by walking over it. Wooden armour does not drop: everybody has it already.

## Leaderboard: fastest wins

When the team beats the last boss of level 3 the run is recorded: the time from the first player joining (or from RESET / PLAY AGAIN) to the win, the number of players, each slot's armour at the end, and the date. It is saved to `$APP_DATA/leaderboard.json` (or `./data/leaderboard.json`), written atomically (temp file + fsync + rename), so it survives restarts; a broken file is moved aside as `leaderboard.json.bad-<time>`.

- **TV lobby:** a big **FASTEST WINS** board with tabs **1 player … 8 players, All** (top 10 by least time each). It rotates through the tabs on its own; click a tab to stay on it.
- **Win screen:** the board for your player count with your run highlighted, and **NEW RECORD!** when it is the best time for that number of players ("Fastest win ever" when it is also #1 overall). If the run is outside the top 10 you see its rank under the list.
- **Phone:** a **TOP TIMES** button in the header (and **SEE TOP TIMES** on the victory banner) opens a sheet with the same tabs (1P … 8P / ALL).
- `GET api/leaderboard` returns all tabs as JSON. Players cannot reset it: only the debug hook and the script below can.
- **Scenes for screenshots:** `node scripts/scene.js` lists them; each starts its own test server and freezes the game in that scene.
- **Fresh start:** stop the server, then run `node scripts/reset-leaderboard.js [data folder]`. The old file moves to a dated backup beside it.

## The map

The map is hand-drawn as ASCII in [`lib/map.js`](lib/map.js) (`#` wall, `L` Lock, `F` Iron Fence, `V` Vault, `S` Start, `c` crate, `m` minion, `b` boss, `g` giant, `M` mega boss). Zones are worked out by flood fill. `npm run test:map` checks with a BFS that the route is forced: before the Lock only the maze is reachable, after the Lock the giants and the fence, after the fence the mega boss. It also checks that every walkable tile is reachable and sits in a 2 × 2 block of floor (no 1-tile-wide paths), and prints the map. The gold arena and the laser maze are in the same file, with their own checks.

The levels are listed in order in [`lib/stages.js`](lib/stages.js). A new level is one more entry there plus its map.

## Tests

`npm test` runs the map check and the unit tests in `test/` (Node's built-in test runner, no packages): `test/walls.test.js` (sword, bow, arrows and enemies can't hit through a 1-tile wall, a closed gate or a two-wall corner), `test/crates.test.js` (crate spawning with a 0.5–3 s `CRATE_SPAWN_SECONDS`, free tiles, the cap) and `test/leaderboard.test.js` (tabs, top 10, records, persistence across a restart) `test/slots.test.js` (8 slots and start tiles, full, old tokens, the 20 s grace, RESET / kick all, 8-player leaderboard runs) and `test/tv-snapshot.test.js` (6 minutes of chaotic 8-player play: every TV snapshot stays drawable).

The TV keeps itself alive (VQ4): a bad frame is skipped instead of stopping the loop, the walls/floors layer is rebuilt if the browser drops it (lost GPU context, display sleep), and the TV reconnects with backoff and shows RECONNECTING TO THE GAME SERVER… while the server is away. On `/tv?debug=1`, `__GAME_DEBUG__.loseMapLayer()`, `breakFrames(n)` and `isReconnecting()` exercise this.

## Tuning Speed & Stats

All gameplay numbers live in [`lib/config.js`](lib/config.js): player speed `PLAYER_SPEED_TILES_PER_SEC` (default `4` tiles/s), `CRATE_SPAWN_SECONDS` (default `20`; the env var of the same name overrides it, e.g. `CRATE_SPAWN_SECONDS=5 ./start.sh`) and `MAX_CRATES_ON_MAP` (default `20`), each enemy's `stepSeconds` (seconds per tile) and `windup`, bow range and arrow speed, and the armour colours (`TIER_META`, mirrored in `public/shared.js`).

## Debug hooks (only with `?debug=1`)

`POST api/debug?debug=1` with a JSON action: `giveKeys`, `teleport {playerId,x,y}`, `openLock`, `openIronFence`, `openVault`, `giveGear {playerId,kind,tier}`, `hurtPlayer {playerId,amount}`, `moveEnemy {enemyId,x,y}`, `reset`, `spawnCrate`, `setElapsed {seconds}` (pretend the run started that long ago), and for the leaderboard `addFakeRun {players (1-8), timeSec?, armours?, date?}`, `getLeaderboard`, `resetLeaderboard` (clears it without a backup). To jump ahead: `enterGoldDefence`, `saveGold` (beats the bandits), `enterLaserMaze`, `finishQuest` (switches off the next laser), `winMatch`. `GET api/debug?debug=1` returns the full state. On `/tv?debug=1`, `window.__GAME_DEBUG__` has `getState()`, `getMap()`, `getLayout()`, `getLeaderboard()`, `setLobbyTab('1'|'2'|'3'|'4'|'all')` and `send(cmd)`.
