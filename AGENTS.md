# Agent guide: Private-Health Voice Intake

Instructions for any coding agent (Claude Code, Codex, Cursor and others) working in this repo. Read this first. The product is described in `PRODUCT.md`, the visual system in `DESIGN.md`, the build plan in `context/build_plan.md`, and its status in `docs/checklist.md`.

## What this is

A voice-only pre-visit intake for women with private health symptoms. She speaks in Hindi, Hinglish, Tamil, Bengali or Marathi. The app listens through her pauses, asks one short follow-up about what is still missing, reads back a summary in her language, and sends it only if she agrees. Her doctor gets an English history table shortly before the appointment, and the brief is deleted when the consultation ends. It never diagnoses.

Hackathon prototype: browser speech (Web Speech API), a rule engine, an optional language model (only when `SARVAM_API_KEY` is set), an in-memory server, one container.

## Run and check

```bash
npm install
npm run dev        # web on http://localhost:5173 (proxies /api), API on port 3000
npm run check      # typecheck + tests (vitest) + build. Must pass before every commit.
npm start          # serve the built app on port 3000 (run `npm run build` first)
docker compose up --build   # the app as judges run it, on http://localhost:3000
```

Use Chrome or Edge, with a microphone: the app is voice only, with no typed input.

## Try it end to end

1. **Patient** tab → tap the button → say `haan`.
2. Say `teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai`, then `bas`. The follow-up asks only about colour and smell, never duration or severity.
3. Say `ab paani peela sa ho gaya hai, badboo nahi hai` → `bas` → `badh raha hai, ghar ka nuskha kiya` → `bas`.
4. At the read-back say `nahi`, then `do mahine, teen hafte nahi` (corrects the duration), then `haan`.
5. **Doctor** tab: badge "Intake ready, unlocks 4:20". **Demo panel**: clock 4:21. **Doctor**: open Sunita's brief, then End consultation. `GET /api/doctor/brief/apt-sunita` now returns 404.

The same flow is listed on screen in the demo helper (`FLOW` in `PatientView.tsx`); change both together. It is kept simple so it also works without a key. Voice commands: `ruko`, `dobara`, `band karo`; a clearly different voice pauses.

After an answer the app waits for quiet (or `bas`) before moving on. A headless run needs a fake `SpeechRecognition` to feed her words, and a microphone: the patient view will not start without one (it says why, aloud). Launch Chrome with `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`.

When driving the UI with a headless browser, stub `speechSynthesis.speak` to fire `onend` quickly, or every spoken line takes seconds. Switching `#patient` / `#doctor` / `#demo` is a hash change, not a reload: reload the page after rebuilding or you will test stale CSS and JS.

## Layout

```
engine/     conversation engine, runs in the browser (no server calls)
  extract.ts      text → slots, glossary terms, modules, red flags (Devanagari + romanised)
  invitation.ts   the one short follow-up: the two most useful gaps
  summary.ts      builds BriefInput (both summaries, terms, coverage); applies read-back edits
  machine.ts      pure state machine: step(state, event) → { state, effects }
  *.json          question bank, glossary, red flags, every spoken line (script.json)
server/     Express API + in-memory store (unlock, delete, demo clock rules in store.ts)
shared/     the contract: types.ts, seed.ts, mockBrief.json
web/src/    patient/ (phone + demo helper; voice.ts, echo.ts for interrupting, speakerCheck.ts for the
            second-voice check), doctor/ (schedule + brief), demo/ (controls)
docs/       deck (HTML + PDF), video script, checklist
```

Also: `engine/ai.ts` (checks model output), `engine/detectLang.ts`, `server/routes/ai.ts`, `web/src/doctor/brief.ts`, `web/src/patient/earcons.ts`.

Tests: `engine/engine.test.ts`, `engine/mockBrief.test.ts`, `server/store.test.ts`, `web/src/patient/echo.test.ts`, `web/src/patient/speakerCheck.test.ts`. Add a test for any engine or rule change.

## Hard rules

- **The app must start with no keys and no `.env`.** The model is optional; every feature must work without it. Never commit a key, print it or read it into a log.
- **The model returns one record that quotes her** (`engine/ai.ts`): each complaint once, with its own place, duration and severity, plus other answers. The rules read durations and severity from her words, and one complaint cannot borrow another's detail. `engine/summary.ts` merges the record with the phrase list and assembles both summaries from templates. The only model text spoken to her is a short everyday name for each complaint and one sentence per other answer, in the reply language, checked in `everydayName` and `replySentence`. The model writes no summaries, cannot set urgency, and what only it found is marked "(AI)" and "Confirm". Do not loosen this: its free text invented history in testing.
- **Never log request bodies.** They hold health information. The audit log holds metadata only.
- **The transcript stays in the browser** in zero-key mode, and nothing is recorded. In AI mode the owner chose to send her words to the model (`POST /api/ai/extract`) and her audio to Sarvam speech (`/api/ai/stt`, `/api/ai/tts`, `web/src/patient/sarvamVoice.ts`); never store or log them. Never send a recording from a paused turn, or one holding the app's own voice. Only the approved `BriefInput` is stored (`POST /api/intake/approve`).
- **No new npm packages** without the owner's agreement. Commit `package.json` and the lock alone if one is added.
- **`shared/` is the contract** between the patient side and the server. Change it only deliberately, in its own commit.
- **Frozen files:** `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `web/index.html`, `web/src/main.tsx`, `web/src/App.tsx`, `server/index.ts`. The page frame (nav, background) is restyled from `web/src/doctor/doctor.css` because `index.html` is frozen.
- **One CSS file per view folder,** no shared stylesheet. Shared tokens are repeated per file (see `DESIGN.md`).
- **Patient screen shows no words:** only the kolam canvas and one button. The demo helper (the example flow only) sits beside the phone, outside it.
- **Doctor brief** has three zones (headline, "Her words → clinical meaning" with "Confirm and ask", history table), then Copy note, Helpful? and End consultation. Items she removed are shown only as "Not asked".
- **The doctor reads English only.** Never put her own words into `summary_en` or coverage answers; say "not understood: ask her".
- **Consent safety:** the greeting, urgent line, consent question and closing lines cannot be interrupted, and a "haan" spoken over the summary must not send.
- **Build only what is in the plan's scope table** (`context/build_plan.md` §2) or what the owner asked for since. The owner has since replaced its "one invitation" with one follow-up, and added interrupting. A pause on greeting words was added, then removed at the owner's request.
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

- Chrome speech recognition sends audio to Google, and key mode also sends it to Sarvam, so both are for the demo only. Production plan: private Sarvam or self-hosted AI4Bharat models.
- The starting language is set by location (Demo panel). It switches if she answers in another: by voice without a key only between Hindi and Marathi; with a key Saaras detects it.
- Without a model, only listed phrases are understood; the rest reaches the doctor as "not understood: ask her".
- The second-voice check compares pitch and loudness only. Similar voices and most talking-over are missed, and her own voice can trigger it.
- The question bank and glossary are not clinically validated.
