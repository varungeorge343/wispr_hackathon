# Round 2 build plan: Private-Health Voice Intake

**Deadline: 30 Nov, 11:59 pm IST. One submission only.**
**Dev A = Varun. Dev B = teammate.** Find your name, build only your part.

## 1. What we are building

A working prototype of the intake in `context/Idea 1 Private-Health Voice Intake, Architecture v4.md`. v4 is the finale-scale design; this file says what we build now.

- No Sarvam key, and the app must start with no keys at all. Voice uses the browser's Web Speech API.
- The conversation engine is deterministic (rules and JSON files, no LLM).
- One Node process, one container, port 3000, in-memory storage (briefs are meant to be deleted anyway).

**Submit:** public GitHub repo with `docker-compose.yml`, YouTube demo (3 min or less), pitch deck PDF. Live link is optional; skip it unless everything else is done.

## 2. Scope and owners

If it is not in this table, we do not build it.

| # | Feature | v4 ref | Owner |
|---|---|---|---|
| 1 | Patient screen: waveform + one mic button, no text | 2.1 | A |
| 2 | Greeting + "are you alone" check | 4.2 | A |
| 3 | Open question, waits through pauses | 4.3 | A |
| 4 | **One invitation naming only the missing groups** | 4.4 | A |
| 5 | Regather, with the 2-minute think wait | 4.5 | A |
| 6 | Glossary term matching, High/Medium/Low | 2.3, 4.6 | A |
| 7 | Red-flag check and same-day-care line | 4.7 | A |
| 8 | Summary read-back, consent, "nahi" edit | 4.8 | A |
| 9 | Auto-pause on a second voice | 8 | A |
| 10 | Voice commands: ruko / dobara / band karo | 4.9 | A |
| 11 | Silence timers 8s / 20s / 45s | 4.9 | A |
| 12 | Doctor view | 6 | B |
| 13 | Lock, unlock, open, delete on a demo clock | 5 | B |
| 14 | Demo panel: clock, location, cancel/no-show, reset | 13 | B |
| 14b | Second-voice button and typed-input box (beside the patient screen) | 13 | A |
| 15 | Withdraw / add later before unlock | 4.9 | A (voice) + B (server) |

**Not building (deck calls these the production path):** Sarvam APIs, 22-language detection, server denoising, speaker-embedding model, dictionary scraping, fine-tuning, private deployment, real booking, auth, encryption. Languages: Hindi/Hinglish first, then Tamil, Bengali, Marathi from a static file.

## 3. Who owns which files

**Edit only your own files.** This is what keeps the merge clean.

```
package.json, tsconfig.json, vite.config.ts   frozen after setup
shared/types.ts, seed.ts, mockBrief.json      CONTRACT (change only after both agree)
Dockerfile, docker-compose.yml, .env.example  A
.dockerignore                                 A
.gitignore, .gitattributes, CLAUDE.md         A
engine/**                                     A
web/src/patient/**                            A
web/index.html, src/main.tsx, src/App.tsx     frozen after setup
web/src/doctor/**                             B
web/src/demo/**                               B
server/index.ts                               frozen after setup
server/store.ts                               B
server/routes/intake.ts, doctor.ts, demo.ts   B
README.md, docs/**                            B
```

Each folder keeps its own CSS file. There is no shared stylesheet.

## 4. The contract between A and B

The engine runs in the browser, so the transcript never leaves the page. A and B meet only at these types and API calls.

### `shared/types.ts`

```ts
export type Confidence = 'High' | 'Medium' | 'Low';
export type SlotStatus = 'covered' | 'did_not_share' | 'not_asked' | 'removed';
export type LocationState = 'UP' | 'TN' | 'WB' | 'MH' | 'unknown'; // Hindi, Tamil, Bengali, Marathi, Hindi

export interface Term { her_phrase: string; clinical_term: string; confidence: Confidence; source: 'dictionary' | 'model' }
export interface CoverageItem { item_id: string; label_en: string; status: SlotStatus; answer: string }

export interface BriefInput {            // A sends
  appointment_id: string; language_spoken: string;
  summary_patient: string; summary_en: string;
  terms: Term[]; coverage: CoverageItem[];   // history-taking order, applicable items only
  urgent_flag: boolean; urgent_reason?: string; // English
}

export interface DoctorBrief extends Omit<BriefInput, 'summary_patient' | 'coverage'> { // B returns
  coverage: (Omit<CoverageItem, 'status'> & { status: Exclude<SlotStatus, 'removed'> })[];
  state: 'locked' | 'unlocked' | 'opened'; unlock_at: string; delete_by: string;
}

export interface IntakeStatus { status: 'none' | 'locked' | 'unlocked'; brief?: BriefInput } // brief only while locked
export interface ScheduleRow {
  appointment_id: string; patient_name: string; slot_start: string; queue_position: number;
  status: 'booked' | 'in_consult' | 'completed' | 'cancelled' | 'no_show';
  intake: 'none' | 'locked' | 'unlocked'; unlock_at?: string;
}
export interface DemoState { now: string; location_state: LocationState }
```

All times are ISO strings with `+05:30`.

### API (B builds, A calls the intake and demo-state ones)

| Call | Body | Returns |
|---|---|---|
| `POST /api/intake/approve` | `BriefInput` (replaces any earlier one) | `IntakeStatus`; 409 if already unlocked or past slot start |
| `GET /api/intake/:appointmentId` | | `IntakeStatus` |
| `POST /api/intake/withdraw` | `{appointment_id}` | `IntakeStatus`; 409 if unlocked |
| `GET /api/doctor/schedule` | | `ScheduleRow[]` |
| `GET /api/doctor/brief/:appointmentId` | | `DoctorBrief`; 423 `{unlock_at}`; 404 |
| `POST /api/doctor/start` | `{appointment_id}` | 200 |
| `POST /api/doctor/end` | `{appointment_id}` | 200, brief deleted |
| `GET /api/demo/state` | | `DemoState` |
| `POST /api/demo/state` | partial `DemoState` | `DemoState`, runs the sweeper |
| `POST /api/demo/appointment` | `{appointment_id, status}` | 200 |
| `POST /api/demo/reset` | | 200 |

### `shared/seed.ts`

Dr. Rao (`dr-rao`). Demo day 30 Nov, clock starts 15:30. Two earlier patients at 16:00 and 16:15; Sunita (`apt-sunita`) at 16:30, 15 minutes, third in queue. Location `UP`.

## 5. Setup (Dev A, first)

**Status: setup is done and on `main`.** Dev B can clone and start at section 8, then section 7.

1. Invite B: GitHub → repo → Settings → Collaborators.
2. Create every file in section 3 as a stub, so all imports resolve. `App.tsx` has the Patient | Doctor | Demo switch.
3. One root `package.json` with **all** dependencies installed: React, Vite, TypeScript, Express, tsx, Vitest, concurrently.
4. Scripts: `dev` (Vite + server, `/api` proxied to 3000), `build`, `start`, `test`, `check` (typecheck + tests + build).
5. Write `shared/` exactly as in section 4, plus `mockBrief.json` (a Sunita `BriefInput` with one Low term, one urgent-free case, all coverage statuses).
6. `Dockerfile` (node:24-alpine, build web, run server with tsx), `docker-compose.yml` with `"3000:3000"`, `.env.example` with `PORT=3000`. Compose must not require `.env`.
7. `.gitignore` (node_modules, dist, .env), `.gitattributes` (`* text=auto eol=lf`).
8. `CLAUDE.md`: section 3, the rule "ask which dev you are helping and edit only their files", and section 8.
9. `npm run check` and `docker compose up --build` both pass, then commit and push.

**B meanwhile:** accept the invite, check Node 24 and Docker run, draft deck sections 1 and 2.

## 6. Dev A tasks: engine, patient voice, video

Build in this order.

| Step | Build | Done when |
|---|---|---|
| A1 | `questionBank.json` (~20 items), `glossary.json` (~35 entries), `redFlags.json`, `script.json`, `extract.ts`. A temporary button that posts `mockBrief.json` | Test passes on the Sunita sentence: problem, duration, severity covered; discharge module picked |
| A2 | `invitation.ts`, `summary.ts`, `machine.ts`, typed-input box wired to approve | Typed intake reaches the doctor view. Invitation never mentions duration or severity. "pati wali baat mat bhejo" removes it; "do mahine, teen hafte nahi" corrects it |
| A3 | `voice.ts` (recognition, speech at 0.85 rate, mic muted while speaking, waveform), `PatientView`, silence timers, voice commands, second-voice detection and button, withdraw / add later | Full spoken intake in Chrome |
| A4 | Scenarios A, D, F, G (v4 section 7); second languages; fixes | All four run without touching code |
| A5 | Script and record the video | Uploaded to YouTube |

Test sentence: `teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai`

Watch for:
- Chrome's `hi-IN` recognition returns **Devanagari**. Glossary, red flags and commands need both Devanagari and romanised spellings. Test both.
- Write Hindi lines in `script.json` in Devanagari so the voice reads them correctly.
- Check `speechSynthesis.getVoices()` early. Edge has more Indian voices if Chrome lacks Tamil, Bengali or Marathi.
- No model means no free translation: build `summary_en` from templates and glossary terms, and quote unmatched words as she said them.
- Removed items: status `removed`, and keep them out of both summaries and `terms`.

If A falls behind, cut in this order: extra languages, real second-voice detection (keep the button), silence timers.

## 7. Dev B tasks: server, doctor view, demo panel, deck, README

Build in this order.

| Step | Build | Done when |
|---|---|---|
| B1 | `store.ts` with seed data; approve, schedule, brief routes; doctor view showing `mockBrief.json` | A posted brief appears in the doctor view |
| B2 | Full doctor view (v4 section 6), unlock and delete rules, demo clock | Clock jump unlocks the brief; End consultation deletes it |
| B3 | Status, withdraw, cancel / no-show, reset, location override, 30-second first-use walkthrough, styling | Every API row works |
| B4 | Fixes; fresh-clone Docker test; README | Starts from a new folder with no `.env` |
| B5 | Deck PDF | All four required sections, written as text |

**Doctor view:** "Patient-reported summary. Not a diagnosis." banner; red banner if urgent; one-line tip; English summary with each term as `phrase → clinical term (confidence)`; Low adds "Confirm with patient"; history checklist (Covered / Patient did not share / Not asked); "Still to ask" box (not-asked items + Low terms as yes/no); language spoken; "not clinically validated" note; End consultation. Schedule badge: none, "Intake ready, unlocks 4:20" (no content), "Open intake".

**Rules:**
- `unlock_at` = earlier of (slot start − 10 min) or previous patient completed, never before slot start − 30 min. Sent after that: unlocked on arrival.
- Delete on: end consultation, next consultation started, cancel, no-show, withdraw, or `delete_by` = slot start + slot length + 2 hours.
- The server turns `removed` into `not_asked`. Nothing shows that something was removed.

**Deck:** (1) problem and solution (Activity 1 text); (2) users and numbers (Activity 3: 74.6% female literacy, 100M+ women); (3) dependencies: browser speech now, Sarvam or AI4Bharat open models in production, what happens if they get costly or stop; (4) launch plan: one hospital pilot, ASHA/NHM channel, redesign if doctors open under 70% of briefs. Add one slide: why Round 1's QR/PIN became an in-app handoff.

**README:** one-command start, use Chrome or Edge, typed-input fallback, honest limits (section 11), Wispr Flow use (only what is true).

## 8. Commit and push

Both push straight to `main`. Separate files mean conflicts should be rare.

**Once per machine** (B clones first; A already has the folder, so A skips `clone` and `cd`):

```bash
git clone https://github.com/varungeorge343/wispr_hackathon.git
cd wispr_hackathon
git config pull.rebase true
git config rebase.autoStash true
npm install
```

**Each time a small piece works:**

```bash
git status                 # check only your files changed
git add engine web/src/patient                                  # Dev A
git add server web/src/doctor web/src/demo README.md docs       # Dev B
git commit -m "A: add invitation builder"                       # prefix A: or B:
git pull                   # brings in the other person's work
npm run check              # test the combined code
git push
```

Run only your own `git add` line, and include only paths that exist. After pushing, tell the other person: "pushed, pull when ready".

| Problem | Do this |
|---|---|
| Push rejected | `git pull`, `npm run check`, `git push` |
| Check fails in your files | Fix, commit, then push |
| Check fails in their files | Do not push. Message them |
| Conflict in your file | Fix it, `git add <file>`, `git rebase --continue` |
| Conflict you don't understand | `git rebase --abort`, fix it together |
| Need a new package | Tell the other person. `npm install <name>`, commit `package.json` + lock alone, push at once |
| Lockfile conflict | Fix `package.json`, `npm install`, `git add package.json package-lock.json`, `git rebase --continue` |
| Need a contract change | Agree first. One commit with only `shared/`, push at once, other pulls |

**Never:** `git push --force`, commit `.env` or `node_modules`, edit the other person's files, push code that fails `npm run check`.

**If using Claude Code, start with:** "Read context/build_plan.md. I am Dev B. Build only my tasks and edit only my files." (A says Dev A.)

## 9. Combine checkpoints

At each one: both push, both pull, run `docker compose up --build`, walk the step together, each fixes their own bugs. When it passes, A tags it: `git tag cp1`, `git push origin cp1`.

| Tag | After steps | Must work |
|---|---|---|
| `cp1` | A1, B1 | A's button posts the mock brief and the doctor sees it |
| `cp2` | A2, B2 | Type the Sunita sentence → approve → jump clock → open → end → gone |
| `cp3` | A3, B3 | Same by voice, plus withdraw |
| `demo-ready` | A4, B4 | Scenarios A, D, F, G. **Feature freeze:** only bug fixes after this, then A5 and B5 |

## 10. Submit (both)

- [ ] Repo set to **public** (it is private now; `context/` becomes public too, so check it first)
- [ ] Fresh clone on B's machine, no `.env`, `docker compose up` → app on port 3000
- [ ] `npm test` passes
- [ ] Typed-input intake completes with the mic blocked
- [ ] Opened brief returns 404 after End consultation
- [ ] Low term shows "Confirm with patient"; removed item shows "Not asked"
- [ ] Video public or unlisted, 3 min or less
- [ ] Deck PDF has all four sections
- [ ] Submit once

**Video order:** problem, patient flow, doctor view, privacy and deletion. Show the invitation skipping what she already said, a spoken edit, and End consultation deleting the brief.

## 11. Honest limits (deck and README)

- Chrome's Web Speech API sends audio to Google, which production must not do. Plan: private Sarvam deployment or self-hosted AI4Bharat models.
- Speech works in Chrome and Edge and needs internet. Typed input always works.
- Language is set by location, not detected from speech.
- Without a model, only known phrases are understood and translated.
- Question bank and glossary are not clinically validated.
