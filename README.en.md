# 🎯 Xiangqi Online · Zero-dependency Web Xiangqi Platform

[简体中文](README.md) | **English**

A Chinese chess (Xiangqi) web platform with **zero npm dependencies**: over-the-board assistance, Pikafish hints, Jieqi (hidden-piece) mode, LAN multiplayer, game review, endgame puzzles, dramatic checkmate effects and voice announcements.

![Lobby](assets/lobby.jpg)

---

## ♟ Over-the-Board Assistance — your "strongest advisor" for face-to-face games

Playing on a physical board with a friend? Type your opponent's move into the screen and **Pikafish (NNUE) plays the best reply directly on the page** — just copy it onto the real board.

- 🤖 **Auto-play**: Pikafish plays the move for you, with animation, notation, depth and score
- ✍️ **Manual entry**: only a suggestion arrow is drawn; you make and record your own moves
- Real-time **win-rate bar**, one-click **review analysis** after the game
- Undo protection: in auto mode the engine pauses and asks before recalculating
- Continue after the end by taking back the final move — no dead ends in casual analysis

![Offline assistance](assets/offline.jpg)

---

## 🎴 Jieqi (揭棋) — hidden pieces, revealed by moving

Every piece except the General starts face down. A dark piece moves like the piece whose starting point it occupies, and is revealed when it moves. Revealed Advisors may leave the palace and revealed Elephants may cross the river. Three AI levels plus a dedicated online room pool, with the full standard ruleset:

- The identity of a captured dark piece is **disclosed only to the capturer**
- Draw after 40 rounds without a capture or reveal; a third repetition loses for perpetual check, otherwise draws; resign/draw offers are locked for the first 7 rounds
- **Press D** to peek at all hidden pieces, **press H** for an omniscient Pikafish hint (cheat mode, visible only on your screen)
- Per-viewer capture tray: your own captures show the real identity, your dark pieces captured by the opponent show only the back
- Concentric-ring piece backs, gold-ring reveal animation with a dedicated sound, and a big "吃" (capture) effect

![Jieqi](assets/jieqi.jpg)

---

## 🌐 LAN Multiplayer — real opponents with social features

Create a room, join by code, or quick-match. Auto-reconnect, 15-minute clocks (+30s per move), and an optional Pikafish bot to fill a seat.

- **Pause & resume**: board, side to move and both clocks are saved; both players can resume by name within 7 days
- **Chat & interactions**: side chat panel, emoji, water / tomato / egg / slipper / cake / bouquet (petal rain)
- **Cheers**: 👍 like, 👏 applause, 🔔 hurry-up (opponent's avatar shakes with a bell)
- **Quick voice lines**: "好棋!" / "妙啊!" / "哎呀!" / "承让!" (prerecorded cloud voice, audible to your opponent)
- Both players' avatars and names above and below the board

![Online match](assets/pvp.jpg)

---

## 🤖 Versus AI — five built-in engine levels

Five levels from beginner to master, a live evaluation bar, and Pikafish hints on demand. **The AI interacts too**: it occasionally praises your capture with "Nice move!", says "You're too kind" when it captures, and "Oh no!" when it loses.

## 🧩 Endgame Puzzles

Ten classic mating patterns (back-rank chariot, horse-cannon, iron bolt, double chariots, double cannon, smothered mate, "sleeping horse"…), unlocked one by one, with Pikafish defending at full strength.

## 📊 Game Review — move-by-move judgement

After the game Pikafish re-analyzes every position: loss-based grading (good / normal / imprecise / mistake / blunder / losing move), better moves, a loss curve, a style profile, position replay, and one-click copy of the report. The last 40 games are archived locally with a "deviation rate" growth curve.

## 📸 Screenshot Import

Stuck in another app (e.g. JJ Xiangqi)? Paste a screenshot, click the four board corners, and the position is recognized and imported (cells can be corrected). Pikafish then only suggests — never plays for you.

## ⚔ Sandbox Analysis

A separate board: auto-play the mating line, step back and forth, jump to any move in the notation, or try to mate yourself while Pikafish defends in real time.

---

## 🎆 Effects & Sound

- **Full-screen checkmate shows** classified by mating pattern — double cannon!!, horse-cannon!!, double chariots!!, smothered mate!!, sleeping horse!! and 21 styles, each with its own colors, screen shake and seal
- **Voice announcements**: the mating pattern on checkmate, "Check!" on check, "Stalemated!" on stalemate — 26 prerecorded cloud-voice (Yunxi) clips
- **Procedural SFX**: moves, captures, reveals, check gong, mate drums, applause, bells and win/lose jingles (all synthesized with WebAudio, no audio assets)
- Slash effects, ripples, celebration fireworks and falling leaves

![Checkmate show](assets/mate.jpg)

---

## 🚀 Quick Start

**Requirements**: Windows + Node.js (any recent version). No npm dependencies.

```bash
git clone https://github.com/daihengdh/XiangQi-online.git
cd XiangQi-online
```

Double-click **`start.bat`** and open the printed address (default `http://localhost:8080`). The Pikafish engine and NNUE weights ship with the repository; if the weights are missing the server falls back to the built-in engine.

**Play over the internet**: double-click `start-public.bat` to start a temporary Cloudflare tunnel, and send the address to your friend (the address changes on every start).

On mobile: open the LAN address in a phone browser — narrow screens switch to a single-column layout.

---

## 🧠 Architecture

```text
Browser (vanilla JS)                 node server (zero deps)            Pikafish
┌──────────────────────┐   HTTP   ┌─────────────────────┐    UCI    ┌────────────────┐
│ Canvas board / rules │ ───────► │ static files + WS   │ ────────► │ pikafish.exe   │
│ rules.js rules-jieqi │ ◄─────── │ rooms / clocks /    │ ◄──────── │ + .nnue        │
└──────────────────────┘  JSON    │ saves (JSON)        │  bestmove └────────────────┘
```

- **Rule engines**: `rules.js` (full Xiangqi: horse legs, elephant eyes, flying general, stalemate, move limit, repetition/perpetual-check verdict) and `rules-jieqi.js` (Jieqi: dark pieces move in role, reveal on move, revealed Advisor/Elephant freedom, information isolation)
- **Server**: `server.js` implements HTTP + WebSocket by hand on `node:http`, users in `node:sqlite`, rooms and paused games in atomically written JSON
- **Pikafish**: `tools/pikafish-uci.js` UCI bridge with queueing, timeout fallback and auto-restart; defaults to `logical cores − 4` threads and a 2 GB hash
- **AI opponents**: built-in negamax engine (teaching level) and a PIMC sampling AI for Jieqi that only uses public information — it never peeks at hidden pieces
- **Frontend**: Canvas board, WebAudio procedural SFX, prerecorded cloud voice, CSS effects

---

## 🗂 Project Layout

```text
象棋对战/
├── server.js               # zero-dependency server: static files + WebSocket rooms + Pikafish hosting
├── start.bat               # one-click local/LAN start
├── start-public.bat        # one-click public tunnel
├── public/                 # web app (single page)
│   ├── index.html          # lobby / game / endgame / OTB scenes
│   ├── css/ js/            # styles and logic (rules.js / rules-jieqi.js / app.js / effects.js …)
│   └── audio/voice/        # prerecorded voice clips (mate names, check, stalemate, quick lines)
├── engines/
│   ├── pikafish/           # Pikafish engine + NNUE weights
│   └── xqwlight/           # light JS comparison engine
├── tools/                  # UCI bridge and engine benchmark scripts
├── test/                   # automated tests (rules 31 / jieqi 118 / server 16 = 165 assertions)
├── assets/                 # README screenshots
└── docs/                   # design docs and older screenshots
```

---

## 🧪 Tests

```bash
node test/test-rules.js     # Xiangqi rules, 31 assertions
node test/test-jieqi.js     # Jieqi rules, 118 assertions
node test/test-server.js    # online protocol, 16 assertions (perpetual check, capture-tray isolation, interaction cooldowns)
```

---

## ⚠️ Fair Play

The over-the-board assistant is meant for **casual face-to-face games and post-game self-improvement**. Please do not use it to cheat on any online platform — it breaks the platform's rules and ruins the fun of the game.

## 📄 License

- Original code (`public/`, `server.js`, `tools/` and others) is copyright the project author
- `engines/pikafish/` engine and NNUE weights are distributed under [GPL-3.0](engines/pikafish/Copying.txt) (source: [official-pikafish/Pikafish](https://github.com/official-pikafish/Pikafish)); the weights are additionally covered by [NNUE-License.md](engines/pikafish/NNUE-License.md)
- `engines/xqwlight/` is under [GPL-2.0](engines/xqwlight/LICENSE) (source: [xqbase/xqwlight](https://github.com/xqbase/xqwlight))
