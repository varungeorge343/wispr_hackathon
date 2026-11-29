# Agent guide: Private-Health Voice Intake

Instructions for any coding agent (Claude Code, Codex, Cursor and others) working in this repo. Read this first. The product is described in `PRODUCT.md`, the visual system in `DESIGN.md`, the build plan in `context/build_plan.md`, and its status in `docs/checklist.md`.

## What this is

A voice-only pre-visit intake for women with private health symptoms. She speaks in Hindi, Hinglish, Tamil, Bengali or Marathi. The app invites her once to add what is still missing, reads back a summary in her own words, and sends it only if she agrees. Her doctor gets an English brief shortly before the appointment, and the brief is deleted when the consultation ends. It never diagnoses.

Hackathon prototype: browser speech (Web Speech API), a deterministic engine (no LLM), an in-memory server, one container.

## Run and check

```bash
npm install
npm run dev        # web on http://localhost:5173 (proxies /api), API on port 3000
npm run check      # typecheck + tests (vitest) + build. Must pass before every commit.
npm start          # serve the built app on port 3000 (run `npm run build` first)
docker compose up --build   # the app as judges run it, on http://localhost:3000
```

Use Chrome or Edge for voice. Everything works without a mic through the **typed input** in the Patient view's demo aids panel.

## Try it end to end (typed)

1. **Patient** tab → tap the button → type `haan`.
2. Type `teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai`. The invitation must not mention duration or severity.
3. Type `badh raha hai, ghar ka nuskha kiya tha, aur paani peela sa hai` → `bas` → `bas`.
4. At the read-back type `nahi`, then `do mahine, teen hafte nahi` (corrects the duration), then `haan`.
5. **Doctor** tab: badge "Intake ready, unlocks 4:20". **Demo panel**: clock 4:21. **Doctor**: open Sunita's brief, then End consultation. `GET /api/doctor/brief/apt-sunita` now returns 404.

Shortcut: "Send sample brief" in the demo aids posts `shared/mockBrief.json`. Voice commands: `ruko`, `dobara`, `band karo`.

When driving the UI with a headless browser, stub `speechSynthesis.speak` to fire `onend` quickly, or every spoken line takes seconds. Switching `#patient` / `#doctor` / `#demo` is a hash change, not a reload: reload the page after rebuilding or you will test stale CSS and JS.

## Layout

```
engine/     conversation engine, runs in the browser (no server calls)
  extract.ts      text → slots, glossary terms, modules, red flags (Devanagari + romanised)
  invitation.ts   the one invitation naming only missing topic groups
  summary.ts      builds BriefInput (both summaries, terms, coverage); applies read-back edits
  machine.ts      pure state machine: step(state, event) → { state, effects }
  *.json          question bank, glossary, red flags, every spoken line (script.json)
server/     Express API + in-memory store (unlock, delete, demo clock rules in store.ts)
shared/     the contract: types.ts, seed.ts, mockBrief.json
web/src/    patient/ (phone + voice.ts + demo aids), doctor/ (schedule + brief), demo/ (controls)
docs/       deck (HTML + PDF), video script, checklist
```

Tests: `engine/engine.test.ts`, `engine/mockBrief.test.ts`, `server/store.test.ts`. Add a test for any engine or rule change.

## Hard rules

- **The app must start with no keys and no `.env`.** Do not add API keys or external services.
- **Never log request bodies.** They hold health information. The audit log holds metadata only.
- **The transcript never leaves the browser.** Only the approved `BriefInput` is sent (`POST /api/intake/approve`).
- **No new npm packages** without the owner's agreement. Commit `package.json` and the lock alone if one is added.
- **`shared/` is the contract** between the patient side and the server. Change it only deliberately, in its own commit.
- **Frozen files:** `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `web/index.html`, `web/src/main.tsx`, `web/src/App.tsx`, `server/index.ts`. The page frame (nav, background) is restyled from `web/src/doctor/doctor.css` because `index.html` is frozen.
- **One CSS file per view folder,** no shared stylesheet. Shared tokens are repeated per file (see `DESIGN.md`).
- **Patient screen shows no words:** only the kolam canvas and one button. Demo aids sit beside the phone, outside it.
- **Doctor brief content is fixed** by v4 section 6 (`context/Idea 1 Private-Health Voice Intake, Architecture v4.md`). Items she removed are shown only as "Not asked".
- **Build only what is in the plan's scope table** (`context/build_plan.md` §2). Anything else is out of scope unless the owner asks.
- Hindi lines in `engine/script.json` are written in Devanagari so the voice reads them correctly. Glossary, red flags and commands need both Devanagari and romanised spellings.

## Design

Follow `DESIGN.md` ("Kolam at the Threshold"):
- red-oxide shell
- lime-washed ground with a pulli dot grid
- soot ink
- turmeric only for Confirm
- indigo for links, focus and her voice
- Mukta everywhere

Status is a dot, never a coloured pill. Check the rendered result at desktop (1440 wide) and phone (390 wide) widths.

## Git

- Work on `main`. Pull with rebase, run `npm run check`, then push. Never force-push.
- Never commit `.env` or `node_modules`.
- **Commit prefixes follow file ownership:** `A:` for `engine/`, `web/src/patient/`, Docker and repo config; `B:` for `server/`, `web/src/doctor/`, `web/src/demo/`, `README.md` and `docs/`. See the table in `CLAUDE.md`.
- Commit and push only when the owner asks.

## Honest limits (do not hide them)

- Chrome speech recognition sends audio to Google, so it is for the demo only. Production plan: private Sarvam or self-hosted AI4Bharat models.
- Language is set by location (Demo panel), not detected from speech.
- Without a model, only glossary phrases are understood and translated.
- The question bank and glossary are not clinically validated.
