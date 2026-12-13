# ShanthamAI: Private-Health Voice Intake

A woman with a private or embarrassing symptom speaks about it before her hospital appointment, in her own language, with no reading or typing. The app listens through her pauses, asks one short follow-up, reads back a summary, and sends it only if she agrees. Her doctor sees a 15-second English brief shortly before the appointment. The brief is deleted when the consultation ends.

After the visit the doctor dictates the prescription, she sees and hears how to take each medicine in her language, and the pharmacist records what she buys, a few strips at a time if she wants.

It does not diagnose and does not replace the doctor.

This is a hackathon prototype: **there is no login (every view is a tab, and the API is open), and nothing is saved to disk**. A restart or **Reset demo** on `/demo` returns to the sample data.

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

To turn AI on, copy `.env.example` to `.env`, set `SARVAM_API_KEY`, and run `docker compose up --build` again. `LLM_BASE_URL` and `LLM_MODEL` can point at another OpenAI-style endpoint, such as a privately hosted model in production. The startup log and the privacy audit on `/demo` show which mode is on.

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

### Optional: phone line for a button phone

A woman without a smartphone calls a number and speaks: no key has to be pressed. The call is in Hindi. She says what she wants, and may answer over the menu or a question, which stops at once: `बताना` to tell or add to her problem, `समय` for her appointment, `दवाई` for her medicines, `बस` to hang up. The one exception: after "ruko", a long silence or "not alone", only a key press wakes the call. The greeting, privacy, consent and closing lines are always heard in full. Keys also work as a backup: 1, 2, 3 and 9 (again) on the menu; inside the intake 1 yes, 2 no, `#` finished, `*` again. It runs the same conversation engine and the same store as the web app.

It needs `SARVAM_API_KEY` (there is no browser speech on a call) and two more values in `.env`:

```bash
PHONE_STREAM_SECRET=    # make one up: openssl rand -hex 16
PHONE_PATIENT_NUMBER=   # the phone that may call, last ten digits compared
```

If the call drops partway through the intake, calling back within 10 minutes picks up where she was. Nothing is said or heard until she presses a key. Until then her unsent answers are held in server memory only.

Try it without a phone, with the app running: `node --import tsx server/phone/simulate.ts`, then type Hindi words and sentences (or keys).

For real calls with Exotel:

1. Expose the app over HTTPS, for example `cloudflared tunnel --url http://localhost:3000`.
2. In Exotel App Bazaar, make a flow: **Voicebot** applet with URL `wss://phone:<PHONE_STREAM_SECRET>@<tunnel-host>/api/phone/stream`, then **Hangup**. Leave **Record** off.
3. Assign the flow to the ExoPhone.

## One screen, one tab per workflow

No login. Each tab has its own address; open two windows to watch two tabs at once. Leaving a tab restarts that screen.

| Tab | Address | What is there |
|---|---|---|
| Patient | `/patient` | the voice intake (Sunita) |
| My care | `/care` | her appointment and medicines; choose Sunita, Lakshmi or Selvi |
| Doctor | `/doctor` | schedule, brief, prescription |
| Pharmacist | `/pharmacist` | the counter |
| Demo panel | `/demo` | the demo clock and reset |

- **Patient**: a phone screen with only a waveform and one button. It is voice only, so it needs a microphone.
- **Doctor**: Dr. Rao's schedule. Badges read "Intake ready, unlocks 4:20" (no content) and then "Open intake". The brief has three zones: the problem with since when, how bad and course; "Her words → clinical meaning" beside "Confirm and ask"; and the full history table. Below are "Copy note for record" (a plain note to paste into the hospital system), a one-tap "Helpful?" and "End consultation", which deletes it.
  Under the brief is the **prescription**: dictate with Wispr Flow (or type or paste) into the box, choose **Read it**, fill any field marked **Confirm**, check any row that lists words as **Not read**, preview what she will hear, and save. A saved prescription loads back for correction, also after the consultation; lines already sold cannot change.
- **My care** (`/care`): her screen after booking, with words, pictures and audio in Hindi, Tamil, Bengali, Marathi or English. She can add something she forgot (by voice or typing) until the brief unlocks, and see each medicine: what it is for, sun / noon / moon with `1-0-1`, before or after food, and how much is still to buy.
- **Pharmacist**: each prescription with timing and food, strips prescribed, sold and left, and the sales across visits, with **Undo last sale**. It is never sent the reason, a diagnosis or anything from the intake.
- **Demo panel** (`/demo`): the clock (today and tomorrow), the patient's location (her starting language), cancel / no-show, the **Sunita not booked yet** switch, reset, a **privacy audit** of events (never content), and pilot numbers: intakes, open rate, ratings, and our own uncertain phrases to review.

## No microphone? (about two minutes)

The intake is voice only. Everything after it works by typing, using **Lakshmi**, who is already booked for tomorrow with a brief sent.

1. **Demo panel → Reset**.
2. **My care:** choose **Lakshmi**. Type `bukhar bhi hai`, choose **check**, then **send** (the buttons are in the chosen language; switch to English at the top).
3. **Demo panel:** jump to **9:21 am** tomorrow.
4. **Doctor:** **Open intake** on Lakshmi. What she added is at the top and marked **New**. Under the brief choose **Use an example**, **Read it**, **Save prescription**.
5. **Care:** her medicines, with timing pictures and **Listen**.
6. **Pharmacist:** search `lakshmi`, **Record sale**; **Undo last sale** takes it back.
7. **Doctor:** **End consultation**. The brief is gone; the prescription stays.

## Two-minute walkthrough

Start with **Demo panel → Reset**. On the **Patient** tab, tap the button and answer each question by voice.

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

## The whole visit

Start with **Demo panel → Reset**, then tick **Sunita not booked yet**.

1. **Patient:** speak the walkthrough above. After `haan` it offers two times tomorrow; say `subah` (10:00).
2. **Care:** write or say `peshab mein jalan bhi hai`, check it, and send.
3. **Demo panel:** jump to **9:51 am** tomorrow.
4. **Doctor:** open Sunita's brief. The addition is at the top and marked **New**. Choose **Use an example** (or dictate), **Read it**, **Save prescription**, then **End consultation**.
5. **Care:** her medicines, in her language, with **Listen**.
6. **Pharmacist:** search `sunita`, sell one strip, later the rest.

Already there after a reset: **Lakshmi**, booked tomorrow with a symptom added later, and **Selvi**, a finished prescription with 1 of 3 strips bought.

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
- **What is sent:** only the summary she approved, the term list and the history checklist (`POST /api/intake/approve`; something added later goes alone to `POST /api/intake/add` and the server merges it). No route reads a brief back to the patient side, and the doctor's route answers 423 until it unlocks. In AI mode, her words also go to the model service (`POST /api/ai/extract`), and her audio and the app's lines to Sarvam speech (`/api/ai/stt`, `/api/ai/tts`); our server neither stores nor logs them. The transcript is cleared from memory when the intake ends.
- **English for the doctor:** the brief uses clinical terms. Her own phrase appears only in Latin letters. Where an answer was not understood it says so instead of guessing.
- **The server** (`server/`) holds briefs in memory only and enforces the access window: unlock at the earlier of slot − 10 min or the previous patient finishing, never before slot − 30 min; delete on end consultation, next consultation started, cancel, no-show, withdrawal, or slot start + slot length + 2 hours (for a 15-minute slot at 16:30, 18:45). Items she removed are shown to the doctor as "Not asked". It never logs request bodies.
- **Voice** uses the browser's Web Speech API: recognition in `hi-IN`, `ta-IN`, `bn-IN` or `mr-IN`, and a female voice at 1x speed. To allow interrupting, recognition stays on while the app speaks, and words matching the app's own sentence are ignored. With a key, each of her turns is recorded in the page, sent once to Saaras (`saaras:v4`) and dropped, and lines are spoken by Bulbul (`bulbul:v4-flash`). An interrupted reply uses the browser's text, so the app's own voice is never sent.
- **Prescriptions** are read by rules (`engine/prescription.ts`). A field the words do not clearly give stays empty: not stated, negated ("not after food"), tapered ("then"), or said two ways. Words the rules did not use are listed and the row must be ticked. Weekly and as-needed medicines are refused, not guessed. Wording for her comes only from fixed translations (`engine/care.json`), including about 20 reasons. A reason that is not on the list reads "ask your doctor what this is for"; no model translates anything about medicines.
- **What outlives the visit:** the brief is deleted as before. The prescription and its sales stay: medicines, timing, food, counts and a reason chosen from the fixed list. The doctor's own wording is not saved. A medicine name can still hint at a condition.
- **Second voice:** the app learns her pitch and loudness from the first 2 seconds she speaks. About 0.8 seconds of clearly different pitch (over 30%), at a quarter of her loudness or more, within the last 3 seconds of voice, pauses the intake.

## Honest limits

- The phone line knows her by caller number only, so anyone holding her phone hears her appointment and medicines. It has no second-voice check, and her voice passes through Exotel and Sarvam. She cannot talk over a line that asks a question or reads something out; a key cuts it off. A one-word spoken yes or no can be misheard (Tamil "ஆம்" came back as another word in testing), so the keys are the reliable fallback. The line is silent for a few seconds while her words are read. While paused, or after "not alone", the call hears nothing and waits for a key. Not tested on a speakerphone, where the app's own voice could be taken as her choice. The phone allows 600 listens a day, and noise counts. Demo only.
- Chrome's Web Speech API sends audio to Google for recognition, and key mode sends it to Sarvam's hosted service too. Production must do neither. The production plan is a private Sarvam deployment or self-hosted AI4Bharat models (IndicConformer, Indic Parler-TTS).
- AI mode sends her words to a hosted model service. That is for the demo and live link only; production would host the model privately.
- Speech works in Chrome and Edge and needs internet. The intake needs a microphone and has no typed input; the Care screen also takes typing.
- There is no login. Anyone with the link can open any view, including another patient's Care screen, and can move the demo clock to unlock a brief. Medicine reasons show on a shared phone, and medicine names alone can hint at a condition.
- Booking offers two fixed times tomorrow. Everything is held in memory: a restart or Reset returns to the sample data.
- The dictation reader understands English and listed patterns only; the doctor checks every row. Dictating needs a machine with Wispr Flow installed, otherwise type or paste.
- The medicine wording in all four Indian languages has not been checked by native speakers or a clinician.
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
engine/     conversation engine, question bank, glossary, red flags, script, prescription reader and wording
server/     Express API, in-memory store with unlock and deletion rules
shared/     types and seed data shared by both sides
web/src/    patient, care, doctor, pharmacist and demo views
docs/       pitch deck and video script
```
