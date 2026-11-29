# Build checklist against `context/build_plan.md`

Status as of 29 Nov 2026. ✅ done and verified · 🟡 done, needs a human check · ⬜ not done (owner: you).
"Verified" means a unit test, a scripted browser run (Playwright, typed input), or a fresh-clone Docker run.

## 1. Constraints (plan §1)

| Item | Status | Evidence |
|---|---|---|
| Starts with no keys and no `.env` | ✅ | Fresh clone → `docker compose build` → app on port 3000 |
| Voice via browser Web Speech API, no Sarvam | ✅ | `web/src/patient/voice.ts` |
| Deterministic engine, no LLM | ✅ | `engine/*.ts` + JSON files |
| One Node process, one container, port 3000, in-memory | ✅ | `server/store.ts`, `docker-compose.yml` |
| Never log request bodies | ✅ | `server/index.ts` logs only error messages; audit log holds metadata only (test checks no content in it) |

## 2. Scope table (plan §2)

| # | Feature | Status | Evidence |
|---|---|---|---|
| 1 | Patient screen: waveform + one mic button, no text | ✅ | Phone frame has only the kolam canvas and one button |
| 2 | Greeting + "are you alone" check | ✅ | Machine test; "nahi" → waits for a tap |
| 3 | Open question, waits through pauses | ✅ | Answer ends only after 2.5 s without new speech (`voice.ts`) |
| 4 | One invitation naming only missing groups | ✅ | Test: never mentions duration/severity after the Sunita sentence; never names intimate (B) topics |
| 5 | Regather with 2-minute think wait | ✅ | Test: "soch leti hoon" → silent wait → "Kuch aur yaad aaya?"; offered at most twice |
| 6 | Glossary matching, High/Medium/Low | ✅ | 44 entries, both scripts; Devanagari + romanised tests |
| 7 | Red flags + same-day-care line | ✅ | Test: urgent line plays before the summary; doctor sees red banner |
| 8 | Summary read-back, consent, "nahi" edit | ✅ | Tests: removal, duration correction, 3 unchanged rounds → nothing sent |
| 9 | Auto-pause on a second voice | 🟡 | Pitch + loudness check in `voice.ts`; machine test passes. Needs a real two-voice test in Chrome |
| 10 | Voice commands ruko / dobara / band karo | ✅ | Machine test |
| 11 | Silence timers 8 / 20 / 45 s | ✅ | Machine test + UI timer |
| 12 | Doctor view | ✅ | Browser run; all v4 §6 elements present |
| 13 | Lock, unlock, open, delete on demo clock | ✅ | 9 store tests (4:20 unlock, previous-patient rule, 30-min guard, 6:46 deadline, end, next start, cancel, no-show) |
| 14 | Demo panel: clock, location, cancel/no-show, reset | ✅ | Browser run |
| 14b | Second-voice button + typed input beside the patient screen | ✅ | Demo aids panel |
| 15 | Withdraw / add later before unlock | ✅ | Browser run: "wapas lo" → status none; machine test for "kuch aur batana hai"; locked-out line after unlock |

## 3. Contract and API (plan §4)

| Item | Status | Evidence |
|---|---|---|
| `shared/types.ts`, `seed.ts`, `mockBrief.json` unchanged | ✅ | No commits touch `shared/` |
| All 11 API rows | ✅ | Store tests + browser runs; 409 / 423 / 404 codes as specified |
| `removed` → `not_asked` on the server | ✅ | Store test; brief shows "Not asked" |
| Times are ISO with `+05:30` | ✅ | `toIST()` in `server/store.ts` |

## 4. Dev A steps (plan §6)

| Step | Done when | Status |
|---|---|---|
| A1 | Sunita sentence test passes; temporary button posts `mockBrief.json` | ✅ ("Send sample brief" in the demo aids) |
| A2 | Typed intake reaches doctor; invitation skips duration/severity; "pati wali baat mat bhejo" removes; "do mahine, teen hafte nahi" corrects | ✅ |
| A3 | Full spoken intake in Chrome | 🟡 Built; needs your real-mic run |
| A4 | Scenarios A, D, F, G run without touching code; second languages | ✅ typed (A, F, G scripted; D via button). Tamil/Bengali/Marathi lines + tests |
| A5 | Video recorded and uploaded | ⬜ Script ready: `docs/video_script.md` |
| Watch: Devanagari and romanised both work | ✅ | Tests in both scripts |
| Watch: Hindi lines in Devanagari | ✅ | `engine/script.json` |
| Watch: check `getVoices()` early | ✅ | Called on load; a note appears if the language has no voice |
| Watch: `summary_en` from templates, unmatched words quoted | ✅ | `engine/summary.ts` |
| Watch: removed items out of both summaries and terms | ✅ | Test |

## 5. Dev B steps (plan §7)

| Step | Done when | Status |
|---|---|---|
| B1 | Posted brief appears in doctor view | ✅ |
| B2 | Clock jump unlocks; End consultation deletes | ✅ |
| B3 | Every API row works; walkthrough; styling | ✅ (redesigned: kolam world, see `.impeccable/`) |
| B4 | Fresh-clone Docker test; README | ✅ |
| B5 | Deck PDF with four sections as text | ✅ `docs/deck.pdf` |
| Doctor view items (banner, urgent banner, tip, tagged terms, Low = "Confirm with patient", checklist, Still to ask, language, not-validated note, End consultation, badge texts) | ✅ |
| README: one-command start, Chrome/Edge, typed fallback, honest limits, Wispr Flow use | 🟡 Wispr Flow line has a TODO for you |

## 6. Checkpoints (plan §9)

| Tag | Status |
|---|---|
| `cp1`, `cp2` | ✅ tagged and pushed |
| `cp3` (by voice + withdraw) | 🟡 tag after your Chrome voice run |
| `demo-ready` (A, D, F, G) | 🟡 tag after the same run |

## 7. Submit (plan §10)

| Item | Status |
|---|---|
| Repo set to public (check `context/` first) | ⬜ you |
| Fresh clone, no `.env`, `docker compose up` → port 3000 | ✅ |
| `npm test` passes | ✅ 34 tests |
| Typed intake completes with the mic blocked | ✅ (mic denied + no recognition → brief sent) |
| Opened brief returns 404 after End consultation | ✅ |
| Low term shows "Confirm with patient"; removed item shows "Not asked" | ✅ |
| Video public or unlisted, ≤3 min | ⬜ you |
| Deck PDF has all four sections | ✅ |
| Submit once | ⬜ you |

## 8. Honest limits stated (plan §11)

| Limit | README | Deck |
|---|---|---|
| Chrome speech sends audio to Google | ✅ | ✅ |
| Chrome/Edge + internet; typed input always works | ✅ | ✅ |
| Language set by location, not detected | ✅ | — (README only) |
| Only known phrases understood | ✅ | ✅ |
| Not clinically validated | ✅ | doctor view footer |

## Deliberately not built (outside the plan's scope table)

Reply language switching by speech (v4 2.1), 6/12-minute pacing (v4 15.1), "is it serious?" reply (v4 10), low-confidence segment re-ask (v4 9.5), doctor reassignment (v4 5). The plan's rule: "If it is not in this table, we do not build it."
