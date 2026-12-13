# ShanthamAI: Private-Health Voice Intake

A woman with a private or embarrassing symptom speaks about it before her hospital appointment, in her own language, with no reading or typing. The app listens through her pauses, asks one short follow-up, reads back a summary, and sends it only if she agrees. Her doctor sees a 15-second English brief shortly before the appointment. The brief is deleted when the consultation ends.

It does not diagnose and does not replace the doctor.

## Run it

```bash
docker compose up --build
```

Open **http://localhost:3000** in **Chrome or Edge**. No keys and no `.env` file are needed.

**The demo video uses the optional API key.** Started without it, the app runs the same screens on rules only and understands less, so its summaries differ from the video's. See below to turn the key on.

### Optional: AI understanding

**A key makes the app noticeably better at understanding free speech.** Both modes run the same screens and the same safety rules.

| | Zero-key (default) | AI (a key is set) |
|---|---|---|
| Understands | Our phrase lists, including one-letter mishearings | Free wording too: complaints our lists do not have, and where each one is |
| Reading the conversation | Phrase by phrase | The whole conversation, as one record: each complaint once, with its own place, duration and severity |
| Listens and speaks | The browser (Chrome or Edge) | Sarvam: Saaras writes out her speech and detects the language, Bulbul speaks. The browser still notices when she starts, stops or interrupts |
| Where her voice and words go | Audio to Google, for browser speech; no model is called | Audio to Google and Sarvam, and text to the model, during the intake. Our server stores none of it |

An example from a real run (the model's wording can vary). She says: *"दो हफ्ते से कमर के नीचे वाले हिस्से में बहुत दर्द रहता है, और रात को बिल्कुल नींद नहीं आती"*, then *"घर पर गरम पानी से सेंक किया था"*.

| Mode | What the doctor reads |
|---|---|
| Zero-key | For 2 weeks: pain, severe. |
| AI | For 2 weeks: pain in the lower back (severe) and insomnia (AI). Treatment tried: hot water fomentation at home (AI). |

To turn AI on, copy `.env.example` to `.env`, set `SARVAM_API_KEY`, and run `docker compose up --build` again. `LLM_BASE_URL` and `LLM_MODEL` can point at another OpenAI-style endpoint, such as a privately hosted model in production. The startup log and the privacy audit on the Demo panel show which mode is on.

With a key, Sarvam listens and speaks. If a speech call fails or is slow, the app falls back to the browser by itself. Speech costs far more than understanding (our estimate: a few rupees a conversation), so the server caps speech calls per minute and per day.

How the model is kept honest:

- It returns **one record** of the conversation. Each part must quote her own words, or it is dropped.
- The rules read durations and severity from those words, and one complaint cannot borrow another's place, duration or severity.
- The **app assembles both summaries** from the record with its own sentence templates. It never lets the model write a summary: in testing, free-written text added facts nobody had said.
- So that she hears everything in her own language, even when she mixes in English, the model supplies two kinds of short text that are read back: an **everyday name** for each complaint, and **one sentence for each other answer**. Each is checked for script and length, may not add a "not", and she hears it before anything is sent. Without it, her own words are quoted.
- With a key the model's record is read first; the phrase list adds any complaint it missed, and keeps its own wording where it understood her. Findings the list lacks are marked **Confirm** and **(AI)**. The model never raises or clears an urgent warning.
- If the service fails or is slow, the app carries on with the rules.

Without Docker (Node 22+):

```bash
npm install
npm run dev      # web on http://localhost:5173, API on port 3000
npm run check    # typecheck, tests, build
```

## The three views

The top switch has **Patient**, **Doctor** and **Demo panel**. Open the doctor view in a second window to watch both sides at once.

- **Patient**: a phone screen with only a waveform and one button. Beside it, outside the phone, is the demo helper: the example flow to speak. It is voice only, so it needs a microphone.
- **Doctor**: Dr. Rao's schedule. Badges read "Intake ready, unlocks 4:20" (no content) and then "Open intake". The brief has three zones: the problem with since when, how bad and course; "Her words → clinical meaning" beside "Confirm and ask"; and the full history table. Below are "Copy note for record" (a plain note to paste into the hospital system), a one-tap "Helpful?" and "End consultation", which deletes it.
- **Demo panel**: the clock (3:30, 4:17, 4:19, 4:21, 4:31, 6:46 pm), the patient's location (her starting language), cancel / no-show, reset, a **privacy audit** of events (never content), and pilot numbers: intakes, open rate, ratings, and our own uncertain phrases to review.

## Two-minute walkthrough

Start with **Demo panel → Reset**. On **Patient**, tap the button and answer each question by voice. The same list is on screen in the demo helper.

| The app asks | Say |
|---|---|
| Are you alone? | `haan` |
| What is troubling you? | `teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai` |
| *(you have finished)* | `bas` |
| Colour and smell of the discharge? | `ab paani peela sa ho gaya hai, badboo nahi hai` |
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
- **One follow-up:** the two most useful topics she has not covered (since when and how bad first, then the complaint's own details), never an intimate topic. Then "Anything more?" once. `soch leti hoon` makes it wait silently for two minutes.
- **Interrupting:** she can talk over the app. The greeting, the urgent warning, the consent question and the closing lines always finish, and a "haan" spoken over the summary does not send it.
- **Pausing for privacy:** a clearly different voice in the room pauses the intake. Tapping the button or saying `ruko` also pauses; tapping again resumes.
- **Sound cues:** a soft sound when it is her turn, on a pause, and when the summary is sent.
- **Language:** the start follows her location. If she answers in another language, the app notices which one, says the greeting again in it, and goes on in it. With a key this covers every language Sarvam can hear (22 Indian languages and English): Hindi, Tamil, Bengali and Marathi have hand-written lines; for the others the lines are translated the first time they are needed. If she answers the first question in a way it cannot understand, it asks again instead of carrying on.
- **Other commands:** `dobara` (repeat), `band karo` (discard everything).

Other scenarios:

- **Urgent:** `bahut zyada khoon aa raha hai aur chakkar aate hain` gives the same-day-care line and an urgent banner.
- **Remove something:** at "Anything more?" say `pati ko bhi khujli hai`, then at the read-back `pati wali baat mat bhejo`. The doctor sees that row only as "Not asked".
- **Withdraw or add:** after sending, and before the brief unlocks, tap again: `wapas lo` withdraws, `kuch aur batana hai` adds to it.

## How it works

The full mechanics, with a worked example for each step, are in [docs/how-the-system-works.md](docs/how-the-system-works.md). The summary:

- **The conversation engine runs in the browser** (`engine/`): a state machine plus JSON files for the question bank (30 items), a colloquial glossary (45 entries, Hindi/Hinglish in both Devanagari and romanised spellings, plus a few in Tamil, Bengali and Marathi), 6 red-flag rules and every spoken line.
- **What is sent:** only the summary she approved, the term list and the history checklist (`POST /api/intake/approve`). In AI mode, her words also go to the model service (`POST /api/ai/extract`), and her audio and the app's lines to Sarvam speech (`/api/ai/stt`, `/api/ai/tts`); our server neither stores nor logs them. The transcript is cleared from memory when the intake ends.
- **English for the doctor:** the brief uses clinical terms. Her own phrase appears only in Latin letters. Where an answer was not understood it says so instead of guessing.
- **The server** (`server/`) holds briefs in memory only and enforces the access window: unlock at the earlier of slot − 10 min or the previous patient finishing, never before slot − 30 min; delete on end consultation, next consultation started, cancel, no-show, withdrawal, or slot start + slot length + 2 hours (for a 15-minute slot at 16:30, 18:45). Items she removed are shown to the doctor as "Not asked". It never logs request bodies.
- **Voice** uses the browser's Web Speech API: recognition in `hi-IN`, `ta-IN`, `bn-IN` or `mr-IN`, and a female voice at 1x speed. To allow interrupting, recognition stays on while the app speaks, and words matching the app's own sentence are ignored. With a key, each of her turns is recorded in the page, sent once to Saaras (`saaras:v4`) and dropped, and lines are spoken by Bulbul (`bulbul:v4-flash`). An interrupted reply uses the browser's text, so the app's own voice is never sent.
- **Second voice:** the app learns her pitch and loudness from the first 2 seconds she speaks. About 0.8 seconds of clearly different pitch (over 30%), at a quarter of her loudness or more, within the last 3 seconds of voice, pauses the intake.

## Honest limits

- Chrome's Web Speech API sends audio to Google for recognition, and key mode sends it to Sarvam's hosted service too. Production must do neither. The production plan is a private Sarvam deployment or self-hosted AI4Bharat models (IndicConformer, Indic Parler-TTS).
- AI mode sends her words to a hosted model service. That is for the demo and live link only; production would host the model privately.
- Speech works in Chrome and Edge and needs internet. It also needs a microphone: there is no typed input.
- Zero-key mode understands only listed phrases; other wording often reaches the doctor as "not understood: ask her". AI mode understands more, but can still miss or misread things, which is why its findings are marked to confirm. In AI mode, once she asks to remove something, the brief is rebuilt from the rules alone.
- Without a key, the recogniser writes in the language it was started with, so switching language by voice works between Hindi and Marathi; the other languages need a key. With a key, Saaras detects the language at the start of the conversation; this was tested with generated speech, not yet with native speakers.
- The prototype asks one follow-up only. The rest is listed for the doctor to ask.
- The second-voice check uses pitch and loudness, not a speaker model. A similar voice is not caught, someone talking over her mostly is not, and her own voice can trigger it if her pitch changes a lot. Someone who enters silently cannot be detected.
- Interrupting depends on the speakers and the room. If the app cuts itself off, use headphones.
- Tamil, Bengali and Marathi lines are prototype translations, not yet checked by native speakers. Some browsers have no voice for them; Edge usually has more Indian voices.
- Every other language is translated by machine (Sarvam-Translate) and not checked by native speakers. Bulbul can speak 11 languages; Nepali, Konkani, Maithili, Dogri, Bodo, Sanskrit and Assamese borrow the voice of Hindi or Bengali, which share their script. Urdu, Kashmiri, Sindhi, Santali and Manipuri have no voice, so the browser's voice is used if it has one, and the text is only shown if not. In these languages the rules know no words, so the model reads each short reply, which adds about a second to it.
- In key mode, what she says is also translated to English (Sarvam-Translate) so the phrase list, which knows English, can read it in any language, and the model reads her story once before the follow-up question. Things found only through the translation are marked Low confidence for the doctor to confirm. Both depend on translation quality, which has not been measured on real speech.
- The question bank and glossary are not clinically validated. The pilot numbers on the demo panel count this demo only.

## Project layout

```
engine/     conversation engine, question bank, glossary, red flags, script (runs in the browser)
server/     Express API, in-memory store with unlock and deletion rules
shared/     types and seed data shared by both sides
web/src/    patient, doctor and demo views
docs/       pitch deck and video script
```
