
Round 2 build plan — Private-Health Voice Intake
Context
Round 1 is submitted (Idea 1, Healthcare track). Round 2 wants a working prototype, not a product, and is due 30 Nov 11:59 pm IST — roughly 46 wall-clock hours from now, of which maybe 30 are real working hours across two people. The repo is currently empty except context/.

The gap to close is not design — context/Idea 1 Private-Health Voice Intake, Architecture v4.md is a finished 17-section architecture. The gap is that v4 is a finale-scale spec and cannot be built in 46 hours, and two of its load-bearing assumptions are gone:

No Sarvam key. v4's listening, speaking, translation and LLM all route through Sarvam. Without it there is no per-segment auto language detection and no Bulbul voice.
The brief forbids depending on keys at all — "your app must start and show its main screen without any secret keys." So a key-free path is not a fallback, it is the path judges will run.
So the plan is: build the conversation engine deterministically (no LLM needed for the demo path), do voice with the browser's own Web Speech API, and make Sarvam/LLM a drop-in upgrade that is off by default. The engine — slot tracker, question bank, glossary, invitation builder, red-flag check, summary writer — is where the real IP is and it is also the part that works with zero keys. That is a lucky alignment: the thing judges can run is the thing that differentiates the idea.

Intended outcome: a public GitHub repo that boots with docker compose up on port 3000 with no .env, a 3-minute demo video of the voice loop working end to end, and a text-heavy PDF deck covering the four required points honestly.

Scope decision (the most important part of this plan)
In scope — the demo spine. Every item below appears in the 3-minute video. Nothing else gets built.

# Feature	v4 ref

1	Patient screen: waveform + one mic button, zero text	2.1
2	Greeting + "are you alone" gate	4.2
3	Open question, waits through pauses, never interrupts	4.3
4	One invitation naming only the groups with gaps — the signature mechanic	4.4
5	Regather, offered once, with the 2-minute think-wait	4.5
6	Glossary term matching with High/Medium/Low	2.3, 4.6
7	Silent red-flag check → same-day-care line	4.7, scenario F
8	Summary read-back + consent in one turn, incl. "nahi → kya badalna hai" edit	4.8
9	Auto-pause on a second voice in the room	8
10	Voice commands: ruko / dobara / band karo	4.9
11	Silence timers 8s / 20s / 45s	4.9
12	Doctor view: not-a-diagnosis banner, urgent banner, EN summary with tagged terms + Confirm, history checklist with 3 statuses, Still to ask box, End consultation	6
13	Lock → unlock → opened → deleted, driven by the demo clock + sweeper	5
14	Demo panel: clock jump, location override, language override, Simulate second voice, typed-input mode	13
15	Withdraw / add-later before unlock	4.9
Cut — say so in the deck as the production path, do not build.

Sarvam Saaras / Bulbul / Translate runtime calls (optional env-gated stub only)
Per-segment auto language detection across 22 languages → ship 5: Hindi, English/Hinglish, Tamil, Bengali, Marathi, with lines pre-translated into a static JSON file
Server-side denoise / DeepFilterNet (§9) — demo panel toggle shows the decision, calls nothing
Speaker-embedding model (§8) — loudness + voice-activity + Simulate button instead, exactly as v4's own prototype note allows
The dictionary scraping pipeline (§2.3) — hand-write ~35 seed entries instead; scraping is a 6-hour hole with no on-screen payoff
Fine-tuning (§17), plan A/B deployment (§11), real booking, real encryption, doctor rollout briefing (§16.4)
Real auth. Patient and doctor are two tabs.
Honest-limits list — write these down now, they become deck slide 3 and a README section; judges explicitly ask "what it depends on":

Chrome's Web Speech API sends audio to Google, which contradicts the privacy pitch. The prototype is a prototype; plan A/B is the production answer. Saying this plainly is worth more than hiding it.
Web Speech is Chrome/Edge-only and needs internet. Typed-input mode is always available so the app is never dead in Firefox or offline.
No auto language detection without Sarvam — start language comes from the state override and the demo panel switches it.
The question bank is not clinically validated (v4 §15 already says this). Keep that disclaimer on the doctor view.
Architecture
One Node process, one container, no database service. Deliberately boring so docker compose up cannot fail.

/                      docker-compose.yml, Dockerfile, .env.example, README.md
/server                Express (TypeScript)
  index.ts             static serve + API, port 3000 (PORT env, default 3000)
  store.ts             in-memory intake store + demo clock + deletion sweeper
  routes.ts            POST /api/intake/turn, /approve, /withdraw
                       GET  /api/doctor/schedule, /api/doctor/brief/:id
                       POST /api/demo/clock, /api/demo/location
  llm.ts               env-gated. No key -> returns null, engine stays deterministic
/engine                PURE, NO I/O — the actual IP, shared by server and tests
  questionBank.json    ~20 items: C1-C9, discharge/pain/periods/urinary modules, B1-B10
  glossary.json        ~35 Hindi/Hinglish entries + a few Tamil/Bengali
  redFlags.json
  script.json          hi + en hand-written; ta/bn/mr pre-translated
  extract.ts           transcript -> filled slots + matched terms (glossary-first, regex/keyword)
  invitation.ts        gap groups -> the single invitation line
  summary.ts           slots -> summary_patient + summary_en
  machine.ts           the state machine from v4 section 4
/web                   Vite + React + TS
  PatientView.tsx      waveform + one button, no text
  DoctorView.tsx       schedule + brief
  DemoPanel.tsx        clock / location / language / second voice / typed input
  voice.ts             SpeechRecognition + speechSynthesis + AnalyserNode wrapper
Key choices:

/engine is pure functions with no network and no DOM. It is unit-testable without a browser, which is the only way to be confident in 46 hours, and it is also the bulk of the "300+ lines of your own code" requirement.
Vite builds to static files that Express serves. Single port, single container, no CORS, no nginx.
In-memory store, no Postgres. Briefs are meant to be deleted anyway (§5) — ephemerality is the feature, so volatile storage is architecturally correct, not a shortcut. Say that in the README.
llm.ts returns null with no key and every caller already has a deterministic path. A key only improves paraphrase-heavy extraction; it never gates a demo step.
Timeline (hour offsets from now; freeze 30 Nov 20:00, ~4h buffer)
H+0 → H+2 · Foundations (both, together)
Do this before splitting, so neither of you is blocked.

git init, public repo via gh repo create, first commit
Dockerfile (node:24-alpine, multi-stage: vite build → express serve), docker-compose.yml with ports: - "3000:3000", .env.example with SARVAM_API_KEY= and LLM_API_KEY= placeholders
Express serving a page on 3000 with the Patient | Doctor | Demo switch shell
Verify docker compose up from a clean clone with no .env renders the switch. This is pass/fail for the whole submission — prove it in hour one, not hour forty.
Paste the scope table above into docs/scope.md; it is the deck's skeleton.
H+2 → H+9 · Engine + doctor view (split)
You — /engine, typed-input only, no voice yet. Write questionBank.json, glossary.json, redFlags.json, script.json, then extract.ts → invitation.ts → summary.ts → machine.ts. Drive it from a text box.

Acceptance test, straight out of Activity 2 and v4 §15.5 — write it as a real unit test first:

Input "teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai" → slots C1/C2/C3 covered, discharge module selected, and the invitation must not mention duration or severity, only "better or worse / what you tried", "colour / smell", "periods / pregnancy / medicines".

If that test passes, the differentiator is real. Everything else is presentation.

Teammate — doctor view against a hand-written mockBrief.json. Banners, EN summary with term → clinical (Confidence) tags, Low adds "Confirm with patient", history checklist with Covered / Patient did not share / Not asked, Still to ask box, End consultation button, schedule badge in all three states (none / "Intake ready, unlocks 4:20" / "Open intake"). Plus the 30-second first-use walkthrough modal (§16.1) — it is cheap and it is a direct answer to Activity 3's stated main risk.

H+9 → H+18 · Voice + lifecycle (split)
You — /web/voice.ts and PatientView. SpeechRecognition continuous with lang from the state override; speechSynthesis female Indian voice at rate 0.85; mic muted while speaking; waveform from AnalyserNode; silence timers 8/20/45s; ruko/dobara/band karo; auto-pause when another voice exceeds 60% of her average loudness for >1.5s, plus the Simulate second voice button. Typed input must drive the identical machine.ts — same code path, so the fallback can never diverge from the voice path.

Teammate — store.ts lifecycle. unlock_at = earlier of slot_start − 10min or previous consult ending, never before slot_start − 30min; delete_by = slot_start + slot_minutes + 2h; sweeper on every clock change; delete on End consultation / cancel / no-show / withdraw. Wire the patient→doctor handoff and withdraw/add-later. Seed Sunita, Dr. Rao, two earlier patients, appointment 4:30 pm.

H+18 → H+26 · Integrate and rehearse (both)
Run scenarios A (happy path), B (Marathi start → Odia... use Tamil or Bengali, whichever has a working browser voice), D (second voice), F (urgent), G (summary edit). Fix what breaks. Then rehearse the video on the real app and bend the demo panel to whatever the script needs — the panel exists to make a 3-minute take possible.

Re-verify clean-clone docker compose up. Do this at every phase boundary, not once at the end.

H+26 → H+38 · Deliverables (split — these are ~50% of the grade)
Teammate — deck PDF, text-heavy (judges read words, not pictures). Four required sections:

Problem + solution — reuse the Activity 1 text, it is already strong
Who it is for + how many — reuse Activity 3's PLFS 74.6% / 100M+ figures
What it depends on — Web Speech now; Sarvam plan A / AI4Bharat plan B in production; the Google-audio caveat stated plainly; what happens if Sarvam gets costly (open weights, MIT/Apache) — this is the section where honesty scores
Launch plan — one hospital chain pilot, ASHA/NHM channel, the >70% doctor-open-rate gate from Activity 3
Also add one slide on the §14 change from Round 1's QR/PIN to the in-app handoff, so judges comparing activities see it was deliberate.

You — 3-minute video. Budget: 20s problem · 100s patient flow · 40s doctor view · 20s privacy + deletion. Do not narrate the architecture; show the invitation skipping what she already said, show her editing the summary by voice, show End consultation deleting the brief. Script it, then record 2–3 takes.

README — one-command start, Chrome requirement, the no-key behaviour, why storage is in-memory, the honest-limits list, and a note that the build was dictated with Wispr Flow (Round 2 asks for it; make sure it is true).

H+38 → 30 Nov 20:00 · Freeze
Fresh clone on the teammate's machine → docker compose up → walk the demo. Submit. Then stop touching it.

Verification
docker compose up from a fresh clone, no .env present → port 3000 shows the view switch and the patient screen. Repeat at every phase boundary.
npm test in /engine → the §15.5 acceptance test plus one test per complaint module and one per red flag.
Manual scenario walk: A, B, D, F, G from v4 §7.
Doctor view: a Low-confidence term always renders "Confirm with patient"; an item the patient removed at read-back shows as "Not asked" and nothing anywhere reveals that she removed it (§3, §6).
End consultation → GET /api/doctor/brief/:id 404s afterwards.
Typed-input mode completes a full intake in Firefox with the mic blocked.
The three ways this fails
Scope. v4 is seductive and there is no time. If something is not in the 15-row table, it does not get built, however small it looks.
The Docker start. "If it does not start, your build cannot move ahead." Test it in hour one and at every boundary.
Leaving the deck and video to the last 4 hours. They are half the submission and they always take longer than the estimate. They get their own 12-hour block at H+26, with the build already frozen.
