# Build checklist against `context/build_plan.md`

Status as of 29 Nov 2026. ✅ done and verified · 🟡 done, needs a human check · ⬜ not done (owner: you).
"Verified" means a unit test, a scripted browser run (headless Edge, with typed input, a fake recogniser or generated audio), or a fresh-clone Docker run. None of these uses a real voice.

## 1. Constraints (plan §1)

| Item                                                  | Status | Evidence                                                                                                   |
| ----------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------- |
| Starts with no keys and no `.env`                   | ✅     | Fresh clone, no `.env` → `docker compose build` → app responds                                       |
| Voice via browser Web Speech API, no Sarvam           | ✅     | `web/src/patient/voice.ts`                                                                               |
| Rule engine; optional model only with a key           | ✅     | `engine/*.ts` + JSON files                                                                               |
| One Node process, one container, port 3000, in-memory | ✅     | `server/store.ts`, `docker-compose.yml`                                                                |
| Never log request bodies                              | ✅     | `server/index.ts` logs only error messages; audit log holds metadata only (test checks no content in it) |

## 2. Scope table (plan §2), with changes the owner asked for

| #   | Feature                                                          | Status | Evidence                                                                                                                                             |
| --- | ---------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Patient screen: waveform + one mic button, no text               | ✅     | Phone frame has only the kolam canvas and one button                                                                                                 |
| 2   | Greeting + "are you alone" check                                 | ✅     | Machine test; "nahi" → waits for a tap                                                                                                              |
| 3   | Open question, waits through pauses                              | ✅     | About 6 s of quiet or "bas" moves on; "anything else?" once (test + browser run)                                                                     |
| 4   | **Changed:** one short follow-up, two most useful gaps    | ✅     | Test: never asks duration, severity or intimate (B) topics; at most two topics                                                                       |
| 5   | Regather with 2-minute think wait                                | ✅     | Test: "soch leti hoon" → silent wait → "Kuch aur yaad aaya?"; now offered once                                                                     |
| 6   | Glossary matching, High/Medium/Low                               | ✅     | 45 entries; Devanagari + romanised tests                                                                                                             |
| 7   | Red flags + same-day-care line                                   | ✅     | Test: urgent line plays before the summary; doctor sees the banner                                                                                   |
| 8   | Summary read-back, consent, "nahi" edit                          | ✅     | Tests: removal, duration correction (also inside quoted words), 3 unchanged rounds → nothing sent                                                   |
| 9   | Auto-pause on a second voice                                     | 🟡     | Pitch + loudness check, tested with generated tones. A phone video did not trigger it before it was made more sensitive; needs a real two-voice test |
| 10  | Voice commands ruko / dobara / band karo                         | ✅     | Machine test                                                                                                                                         |
| 11  | Silence timers 8 / 20 / 45 s                                     | ✅     | Machine test + UI timer (before she says anything)                                                                                                   |
| 12  | Doctor view                                                      | ✅     | **Changed:** banner, urgent banner, history table in English, End consultation (browser run)                                                   |
| 13  | Lock, unlock, open, delete on demo clock                         | ✅     | Store tests (4:20 unlock, previous-patient rule, 30-min guard, 6:46 deadline, end, next start, cancel, no-show)                                      |
| 14  | Demo panel: clock, location, cancel/no-show, reset               | ✅     | Browser run                                                                                                                                          |
| 14b | Second-voice button + typed input beside the patient screen      | ✅     | Demo aids panel, with the scripted flow                                                                                                              |
| 15  | Withdraw / add later before unlock                               | ✅     | Machine and store tests                                                                                                                              |
| +   | **Added:** she can interrupt the app                       | 🟡     | Browser run with a fake recogniser; needs a test on real speakers. Consent safety covered by tests                                                   |
| +   | **Added:** a greeting ("namaste") pauses                   | 🟡     | Tests + fake recogniser; needs a real voice                                                                                                          |
| +   | **Added:** doctor reads English only                       | ✅     | Test: no Devanagari in the summary or any answer                                                                                                     |

### Added on 30 Nov

| Feature | Status | Evidence |
|---|---|---|
| Optional model understanding (Sarvam-105B), facts must quote her | 🟡 | Tests + real calls with made-up sentences, typed; needs a spoken run |
| Three-zone doctor brief, copy note, helpful yes/no | ✅ | Tests + browser run |
| Privacy audit and pilot numbers on the demo panel | ✅ | Tests + browser run |
| One-letter mishearings, Devanagari English words | ✅ | Tests |
| Language switches to the one she answers in | ✅ | Tests; by voice only between Hindi and Marathi |
| One follow-up: two most useful gaps | ✅ | Tests + browser run |
| Sound cues | 🟡 | Needs a listening check |
| Constraint changed: engine has an optional model; her words leave the browser in AI mode | — | Owner's decision, stated in README and deck |

## 3. Contract and API (plan §4)

| Item                                                           | Status | Evidence                                                       |
| -------------------------------------------------------------- | ------ | -------------------------------------------------------------- |
| `shared/types.ts`, `seed.ts`, `mockBrief.json` unchanged | ✅     | No commits touch `shared/` since setup                       |
| All 11 API rows                                                | ✅     | Store tests + browser runs; 409 / 423 / 404 codes as specified |
| `removed` → `not_asked` on the server                     | ✅     | Store test; brief shows "Not asked"                            |
| Times are ISO with `+05:30`                                  | ✅     | `toIST()` in `server/store.ts`                             |

## 4. Dev A steps (plan §6)

| Step                                                 | Done when                                                                                                                                 | Status                                                                         |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| A1                                                   | Sunita sentence test passes; temporary button posts `mockBrief.json`                                                                    | ✅ ("Send sample brief" in the demo aids)                                      |
| A2                                                   | Typed intake reaches doctor; follow-up skips duration/severity; "pati wali baat mat bhejo" removes; "do mahine, teen hafte nahi" corrects | ✅                                                                             |
| A3                                                   | Full spoken intake in Chrome                                                                                                              | 🟡 Spoken runs done during testing; repeat on the final build                  |
| A4                                                   | Scenarios A, D, F, G run without touching code; second languages                                                                          | ✅ typed (A, F, G scripted; D via button). Tamil/Bengali/Marathi lines + tests |
| A5                                                   | Video recorded and uploaded                                                                                                               | ⬜ Script ready: `docs/video_script.md`                                      |
| Watch: Devanagari and romanised both work            | ✅                                                                                                                                        | Tests in both scripts                                                          |
| Watch: Hindi lines in Devanagari                     | ✅                                                                                                                                        | `engine/script.json`                                                         |
| Watch: check `getVoices()` early                   | ✅                                                                                                                                        | Called on load; a note appears if the language has no voice                    |
| Watch: `summary_en` from templates                 | ✅                                                                                                                                        | English only; what is not understood says "ask her"                            |
| Watch: removed items out of both summaries and terms | ✅                                                                                                                                        | Test                                                                           |

## 5. Dev B steps (plan §7)

| Step                                                                                  | Done when                                                                                              | Status                                                                           |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| B1                                                                                    | Posted brief appears in doctor view                                                                    | ✅                                                                               |
| B2                                                                                    | Clock jump unlocks; End consultation deletes                                                           | ✅                                                                               |
| B3                                                                                    | Every API row works; walkthrough; styling                                                              | ✅                                                                               |
| B4                                                                                    | Fresh-clone Docker test; README                                                                        | ✅                                                                               |
| B5                                                                                    | Deck PDF with four sections as text                                                                    | ✅ `docs/deck.pdf`                                                             |
| Doctor view items                                                                     | "Not a diagnosis" line, urgent banner, history table with Confirm marks, End consultation, badge texts | ✅ (tip, term list, Still to ask, language and footer note removed by the owner) |
| README: one-command start, Chrome/Edge, typed fallback, honest limits | ✅ (Wispr Flow section removed by the owner) |

## 6. Checkpoints (plan §9)

| Tag                           | Status                                           |
| ----------------------------- | ------------------------------------------------ |
| `cp1`, `cp2`              | ✅ tagged and pushed                             |
| `cp3` (by voice + withdraw) | 🟡 tag after runs 1 and 4 below pass            |
| `demo-ready` (A, D, F, G)   | 🟡 tag after runs 1, 2 and 3 below pass          |

## 6a. Final voice test

**Set up:** open http://localhost:3000 in Chrome or Edge and press Ctrl+Shift+R. Quiet room, **Captions** ticked, a second person ready. Choose **Demo panel → Reset** before each run.

| Run | What to do | Passes if | Result |
| --- | ---------- | --------- | ------ |
| **1. Normal flow and correction** (A, G) | Speak every line under **Follow this flow**. Set the clock to 4:21, open the brief, then **End consultation** | The duration changes to 2 months, the brief is in English, and it disappears at the end | ⬜ |
| **2. Interrupting and privacy** (D) | Answer the open question alone for 5 seconds or more. Talk over the follow-up. At "anything more?", the second person says "namaste". Tap to resume, stay silent, and let them talk normally | The app stops when talked over, pauses on "namaste", and pauses again on their voice | ⬜ |
| **3. Urgent symptom** (F) | `haan` → `bahut zyada khoon aa raha hai aur chakkar aate hain` → `bas` three times → `haan`. Open the brief at 4:21 | The same-day-care line is spoken and the doctor sees the red banner | ⬜ |
| **4. Withdraw** | Send an intake (`haan` → the problem → `bas` three times → `haan`). Before 4:20, tap the mic and say `wapas lo` | The doctor's badge disappears | ⬜ |

**If a run fails:** note the run number, the captions, and for a voice-pause failure the **Others** reading. If speech is misheard, retry the line once, or type it to see whether only the listening failed. If the second person's voice does not pause the app but "namaste" and **Simulate second voice** do, run 2 can still pass: do not show voice detection in the video, and keep it listed as a limit.

After `demo-ready`, only bug fixes.

## 7. Submit (plan §10)

| Item                                                           | Status      |
| -------------------------------------------------------------- | ----------- |
| Repo set to public (check `context/` first)                  | ⬜ you      |
| Fresh clone, no `.env`, Docker build → app responds         | ✅          |
| `npm test` passes                                            | ✅ 74 tests |
| Typed intake completes with the mic blocked                    | ✅          |
| Opened brief returns 404 after End consultation                | ✅          |
| Uncertain term shows "Confirm"; removed item shows "Not asked" | ✅          |
| Video public or unlisted, ≤3 min                              | ⬜ you      |
| Deck PDF has all four sections                                 | ✅          |
| Submit once                                                    | ⬜ you      |

## 8. Honest limits stated (plan §11)

| Limit                                            | README | Deck             |
| ------------------------------------------------ | ------ | ---------------- |
| Chrome speech sends audio to Google              | ✅     | ✅               |
| Chrome/Edge + internet; typed input always works | ✅     | ✅               |
| Language set by location, not detected           | ✅     | — (README only) |
| Only known phrases understood                    | ✅     | ✅               |
| Second-voice check misses similar voices         | ✅     | ✅               |
| Not clinically validated                         | ✅     | — (README only) |

## Deliberately not built

More than one follow-up question, reply language switching by speech (v4 2.1), 6/12-minute pacing (v4 15.1), "is it serious?" reply (v4 10), low-confidence segment re-ask (v4 9.5), doctor reassignment (v4 5), a speaker model, model-written summaries, model speech (STT/TTS).
