# Private-Health Voice Intake

A woman with a private or embarrassing symptom speaks about it before her hospital appointment, in her own language, with no reading or typing. The app listens through her pauses, asks one short follow-up, reads back a summary in her language, and sends it only if she agrees. Her doctor sees an English history table shortly before the appointment. The brief is deleted when the consultation ends.

It does not diagnose and does not replace the doctor.

## Run it

```bash
docker compose up --build
```

Open **http://localhost:3000** in **Chrome or Edge**. No keys and no `.env` file are needed.

Without Docker (Node 22+):

```bash
npm install
npm run dev      # web on http://localhost:5173, API on port 3000
npm run check    # typecheck, tests, build
```

## The three views

The top switch has **Patient**, **Doctor** and **Demo panel**. Open the doctor view in a second window to watch both sides at once.

- **Patient**: a phone screen with only a waveform and one button. Beside it, outside the phone, are the demo aids: a typed-input box, "Simulate second voice", "Send sample brief", switches for auto-pause, interrupting and captions, live readings from the second-voice check, captions with English glosses, and the scripted flow to follow.
- **Doctor**: Dr. Rao's schedule. Badges read "Intake ready, unlocks 4:20" (no content) and then "Open intake". The brief shows the "Not a diagnosis" line, an urgent banner when flagged, the history table (Covered, Patient did not share, Not asked, Confirm) with the English summary under "What the problem is", and "End consultation", which deletes it.
- **Demo panel**: the clock (3:30, 4:17, 4:19, 4:21, 4:31, 6:46 pm), the patient's location (sets her starting language), cancel / no-show, and reset.

## Two-minute walkthrough

Start with **Demo panel → Reset**. On **Patient**, tap the button and answer each question by voice or in the typed-input box. The same list is on screen under "Follow this flow".

| The app asks | Say or type |
|---|---|
| Are you alone? | `haan` |
| What is troubling you? | `teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai` |
| *(you have finished)* | `bas` |
| Colour and smell of the discharge? | `paani peela sa hai, badboo nahi hai` |
| *(you have finished)* | `bas` |
| Anything more? | `badh raha hai, ghar ka nuskha kiya` |
| *(you have finished)* | `bas` |
| Summary read back. Shall I send it? | `nahi` |
| What should I change? | `do mahine, teen hafte nahi` |
| Corrected summary. Shall I send it? | `haan` |

Then, on **Doctor**, the badge says "Intake ready, unlocks 4:20". On **Demo panel**, jump to 4:21. On **Doctor**, choose **Open intake**:

> For 2 months: vaginal discharge and itching, severe. Getting worse. Has tried a home remedy. Discharge is yellowish. No foul smell.

Choose **End consultation**. The brief is gone (the API returns 404).

## How the conversation behaves

- **Waiting:** pauses are fine. After about 6 seconds of quiet it moves on (after the first answer it asks "Anything else?" once). `bas` moves on at once. Before she says anything it offers a gentle line at 8 s, an offer to repeat at 20 s, and pauses at 45 s.
- **One follow-up:** at most two topics about what comes with the problem, skipping anything she has already said. Then "Anything more?" once. `soch leti hoon` makes it wait silently for two minutes.
- **Interrupting:** she can talk over the app. The greeting, the urgent warning, the consent question and the closing lines always finish, and a "haan" spoken over the summary does not send it.
- **Pausing for privacy:** a clearly different voice, or a greeting such as `namaste`, `namaskar` or `pranam`, pauses the intake. Greetings are ignored at the opening "are you alone?" question. Tapping the button or saying `ruko` also pauses; tapping again resumes.
- **Other commands:** `dobara` (repeat), `band karo` (discard everything).

Other scenarios:

- **Urgent:** `bahut zyada khoon aa raha hai aur chakkar aate hain` gives the same-day-care line and an urgent banner.
- **Remove something:** at "Anything more?" say `pati ko bhi khujli hai`, then at the read-back `pati wali baat mat bhejo`. The doctor sees that row only as "Not asked".
- **Withdraw or add:** after sending, and before the brief unlocks, tap again: `wapas lo` withdraws, `kuch aur batana hai` adds to it.

## How it works

- **The conversation engine runs in the browser** (`engine/`). It is deterministic: a state machine plus JSON files for the question bank (30 items), a colloquial glossary (45 entries, Hindi/Hinglish in both Devanagari and romanised spellings, plus a few in Tamil, Bengali and Marathi), 6 red-flag rules and every spoken line. No language model.
- **The transcript is not sent to our server.** Only the summary she approved, the term list and the history checklist are sent (`POST /api/intake/approve`). The transcript is cleared from memory when the intake ends.
- **English for the doctor:** the brief uses clinical terms. Where an answer was not understood it says "not understood: ask her" instead of guessing. Matches that could mean more than one thing are marked "Confirm".
- **The server** (`server/`) holds briefs in memory only and enforces the access window: unlock at the earlier of slot − 10 min or the previous patient finishing, never before slot − 30 min; delete on end consultation, next consultation started, cancel, no-show, withdrawal, or slot + 2 hours. Items she removed are shown to the doctor as "Not asked". It never logs request bodies.
- **Voice** uses the browser's Web Speech API: recognition in `hi-IN`, `ta-IN`, `bn-IN` or `mr-IN`, and a female voice at 0.85 speed. To allow interrupting, recognition stays on while the app speaks, and words matching the app's own sentence are ignored.
- **Second voice:** the app learns her pitch and loudness from the first 2 seconds she speaks. About 0.8 seconds of clearly different pitch (over 30%), at a quarter of her loudness or more, within the last 3 seconds of voice, pauses the intake. "Simulate second voice" does the same on demand.

## Honest limits

- Chrome's Web Speech API sends audio to Google for recognition, which production must not do. The production plan is a private Sarvam deployment or self-hosted AI4Bharat models (IndicConformer, Indic Parler-TTS).
- Speech works in Chrome and Edge and needs internet. The typed input always works, including with the mic blocked.
- Language is set by location (Demo panel), not detected from speech.
- Without a model, only phrases in the lists are understood. The walkthrough wording works; other wording often reaches the doctor as "not understood: ask her". A language model is the planned fix.
- The prototype asks one follow-up only. Questions about how the problem is changing and about general health are left for the doctor unless she brings them up.
- The second-voice check uses pitch and loudness, not a speaker model. A similar voice is not caught, someone talking over her mostly is not, and her own voice can trigger it if her pitch changes a lot. Someone who enters silently cannot be detected.
- Interrupting depends on the speakers and the room. If the app cuts itself off, switch off "Let her interrupt".
- Tamil, Bengali and Marathi lines are prototype translations, not yet checked by native speakers. Some browsers have no voice for them; Edge usually has more Indian voices.
- The question bank and glossary are not clinically validated.

## Built with Wispr Flow

<!-- TODO (team): replace with what is true, e.g. which parts were dictated with Wispr Flow. -->
Wispr Flow is the team's build and dictation tool. It is not part of the patient's speech stack.

## Project layout

```
engine/     conversation engine, question bank, glossary, red flags, script (runs in the browser)
server/     Express API, in-memory store with unlock and deletion rules
shared/     types and seed data shared by both sides
web/src/    patient, doctor and demo views
docs/       pitch deck and video script
```
