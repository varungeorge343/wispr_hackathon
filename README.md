# Private-Health Voice Intake

A woman with a private or embarrassing symptom speaks about it before her hospital appointment, in her own language, with no reading or typing. The app invites her once to add what a doctor usually needs, reads back a short summary in her own words, and sends it only if she agrees. Her doctor sees an English brief with everyday phrases mapped to clinical terms, shortly before the appointment. The brief is deleted when the consultation ends.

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

- **Patient**: a phone screen with only a waveform and one button. Beside it, outside the phone, are the demo aids: a typed-input box, a "Simulate second voice" button and captions with English glosses.
- **Doctor**: Dr. Rao's schedule. Badges read "Intake ready, unlocks 4:20" (no content) and then "Open intake". The brief has the "Not a diagnosis" banner, an urgent banner when flagged, a "Still to ask" box, the summary with tagged terms, and the history checklist (Covered, Patient did not share, Not asked). "End consultation" deletes it.
- **Demo panel**: the clock (3:30, 4:17, 4:19, 4:21, 4:31, 6:46 pm), the patient's location (sets her starting language), cancel / no-show, and reset.

## Two-minute walkthrough

1. **Patient**: tap the button. Answer `haan` (alone).
2. Say or type `teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai`. The invitation that follows names what is still missing and never mentions duration or severity, which she already gave.
3. `badh raha hai, ghar ka nuskha kiya tha, aur paani peela sa hai` → `soch leti hoon` (the app waits silently; the 2-minute check follows) → `bas`.
4. At the read-back, say `nahi`, then `do mahine, teen hafte nahi`. The summary is corrected and read again. Say `haan`.
5. **Doctor**: the badge says "Intake ready, unlocks 4:20". **Demo panel**: jump to 4:21. **Doctor**: Open intake, then End consultation. The brief is gone (the API returns 404).

Voice commands at any time: `ruko` (pause), `dobara` (repeat), `band karo` (discard everything). Silence brings a gentle line at 8 s, an offer to repeat at 20 s, and a pause at 45 s. Tapping the button during the conversation pauses it; tapping again resumes with "Chaliye, wahin se".

Other scenarios: `bahut zyada khoon aa raha hai aur chakkar aate hain` gives the same-day-care line and an urgent banner. `pati wali baat mat bhejo` at the read-back removes that part; the doctor sees it only as "Not asked". After sending, tap again: `wapas lo` withdraws, `kuch aur batana hai` adds to it, until the brief unlocks.

## How it works

- **The conversation engine runs in the browser** (`engine/`). It is deterministic: a state machine plus JSON files for the question bank (30 items), a colloquial glossary (44 entries, Hindi/Hinglish in both Devanagari and romanised spellings, plus Tamil, Bengali and Marathi), red flags and every spoken line. No language model.
- **The transcript never leaves the page.** Only the summary she approved, the term list and the history checklist are sent (`POST /api/intake/approve`). The transcript is cleared from memory when the intake ends.
- **The server** (`server/`) holds briefs in memory only and enforces the access window: unlock at the earlier of slot − 10 min or the previous patient finishing, never before slot − 30 min; delete on end consultation, next consultation started, cancel, no-show, withdrawal, or slot + 2 hours. Items she removed are shown to the doctor as "Not asked". It never logs request bodies.
- **Voice** uses the browser's Web Speech API: recognition in `hi-IN`, `ta-IN`, `bn-IN` or `mr-IN`, and a female voice at 0.85 speed. The mic is muted while the app speaks. A pause under 2.5 seconds counts as the same answer.
- **Second voice**: the app learns her pitch and loudness from her first answer. Speech at least 60% as loud with a clearly different pitch for over 1.5 seconds pauses the intake. "Simulate second voice" does the same on demand.

## Honest limits

- Chrome's Web Speech API sends audio to Google for recognition, which production must not do. The production plan is a private Sarvam deployment or self-hosted AI4Bharat models (IndicConformer, Indic Parler-TTS).
- Speech works in Chrome and Edge and needs internet. The typed input always works, including with the mic blocked.
- Language is set by location (Demo panel), not detected from speech.
- Without a model, only phrases in the glossary are understood and translated. Anything else is quoted to the doctor in her own words.
- Tamil, Bengali and Marathi lines are prototype translations, not yet checked by native speakers. Some browsers have no voice for them; Edge usually has more Indian voices.
- The second-voice check uses pitch and loudness, not a speaker model, so a second woman with a similar voice is not caught.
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
