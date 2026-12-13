# How the system works

Written for: the two developers and anyone tuning the prototype. It describes what the code does today, step by step, with real output from running the engine and server on the demo data. File names are links; line numbers are as of this writing and drift as code changes.

Read the README first for what the product is. This file is the mechanics.

---

## 1. The whole system on one page

The diagram is in [docs/system-flow.drawio](system-flow.drawio). Open it in VS Code with the draw.io extension, or drag it onto [app.diagrams.net](https://app.diagrams.net). It has three columns: the patient's browser, the server, and the doctor's browser. Each box names the file that does the work. Each arrow says what passes along it.

Three rules hold everywhere:

1. **Nothing is stored on disk.** The server keeps briefs in a `Map` in `store.ts`. A restart empties it.
2. **The patient's transcript lives only in page memory.** It is cleared when the intake ends (`end()` in `machine.ts`). Only the approved summary reaches the server.
3. **Request bodies are never logged.** The error handler in `server/index.ts` logs only the error message for 5xx responses.

---

## 2. The lifecycle of one appointment

The demo data is in [shared/seed.ts](../shared/seed.ts):

| Patient | Appointment id | Slot start (IST) | Queue position |
| ------- | -------------- | ---------------- | -------------- |
| Meena   | `apt-meena`  | 16:00            | 1              |
| Farida  | `apt-farida` | 16:15            | 2              |
| Sunita  | `apt-sunita` | 16:30            | 3              |

Every slot is 15 minutes. The demo clock starts at **15:30** (`INITIAL_DEMO_STATE`), in location `UP`.

A brief for an appointment moves through four states. These are computed by `briefState()` in [server/store.ts](../server/store.ts#L107), not stored:

| State        | Meaning                                      | What the doctor sees                      |
| ------------ | -------------------------------------------- | ----------------------------------------- |
| `none`     | No brief sent, or it was deleted             | No intake row content                     |
| `locked`   | Brief received, but now < unlock time        | "Intake ready, unlocks 4:20" (no content) |
| `unlocked` | Now ≥ unlock time, doctor has not opened it | "Open intake"                             |
| `opened`   | Doctor has opened it once                    | Brief shown                               |

### When it unlocks

```
unlockAt = max( min(slot − 10 min, previous patient's completed_at), slot − 30 min )
```

So for Sunita (slot 16:30):

- If Farida (queue position 2) is still in consultation, unlock is **16:20**.
- If Farida is marked completed at **16:12**, unlock moves earlier to **16:12**.
- It never goes earlier than **16:00** (slot − 30 min), even if the previous patient finishes at 15:50.

### When it is deleted

`deleteBy = slot + (slot_minutes + 120) min`. For Sunita that is **18:45**.

A brief is removed immediately, with a reason logged, if any of these happen:

| Reason in audit log           | Trigger                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `cancelled`                 | Demo panel: cancel                                                             |
| `no-show`                   | Demo panel: no-show                                                            |
| `consultation ended`        | Doctor taps **End consultation**, or the appointment is marked completed |
| `next consultation started` | Doctor starts the next patient without ending this one                         |
| `withdrawn`                 | Patient says "wapas lo" before unlock                                          |
| `deadline passed`           | Clock reaches slot start + slot length + 2 h (18:45 for Sunita)                |
| `appointment missing`       | Appointment id unknown                                                         |

The check is `sweep()` in [store.ts](../server/store.ts#L92). It runs at the start of **every** read and write. There is no timer. A brief is deleted the first time anything touches the store after its deadline.

### The audit log

Every change appends one row. It never holds content.

```
2026-11-30T15:30:00+05:30 created
2026-11-30T16:21:00+05:30 unlocked
2026-11-30T16:21:00+05:30 opened
2026-11-30T16:21:00+05:30 deleted (consultation ended)
```

The demo panel's operations view (`GET /api/demo/ops`) counts these rows: created, opened, deleted, withdrawn, and an open rate (opened ÷ unlocked).

---

## 3. A full intake, step by step

This is real output. It comes from driving `engine/machine.ts` with each event below, in Hindi, on Sunita's appointment. Each `effect` is something the page then does: speak a line, start listening, or call the server.

### 3.1 Tap and the server check

```
# tap -> checking
   effect: fetchStatus          → GET /api/intake/apt-sunita
# no brief yet -> greeting
   effect: say[greeting] "नमस्ते। आप अपनी परेशानी यहाँ अकेले में, आराम से बता सकती हैं। क्या आप अभी अकेली हैं?"
   effect: listen(normal)
```

If the server answers `locked`, the patient is offered **withdraw or add** (`postMenu`) and does not restart. If it answers `unlocked`, the page ends with `locked_out`. See [machine.ts](../engine/machine.ts#L291).

### 3.2 Greeting and the open question

```
# haan -> open
   say[open_question] "बताइए, क्या तकलीफ़ है? जितना समय चाहिए, लीजिए।"
```

- Yes-words such as `haan` move on. `nahi` (≤ 4 words) ends the intake with `not_alone` and does not record anything.
- If she starts with **five or more words** that are not a yes, the greeting step takes that sentence as her answer and skips the open question. See `case 'greeting'` in [machine.ts](../engine/machine.ts#L352).

### 3.3 Her story

```
# story -> open
   effect: listen(normal, quiet=4s)
```

Each utterance is added to `data.utterances`. Pauses shorter than 2.5 s are part of one turn (`END_OF_ANSWER_MS` in [voice.ts](../web/src/patient/voice.ts#L14)). A later utterance in the same answer is joined with a comma.

The utterance is then **not** interpreted yet. The engine only waits. After 4 s of quiet, it advances:

```
# quiet for 4 s -> open
   say[anything_else] "और कुछ?"
   listen(normal, quiet=6s)
```

### 3.4 Ending her answer

Ways she can say she has finished:

| Input                                                         | Effect                                         |
| ------------------------------------------------------------- | ---------------------------------------------- |
| `bas`, `bas itna hi`, `इतना ही` (whole utterance) | Done (`FINISHED` list)                       |
| `aur kuch nahi hai`, `bas itna hi hai ji` (≤ 5 words, starting with a `FINISHED` phrase, nothing found in it) | Done |
| `that's all`, `nothing else` at the start of ≤ 7 words   | Done (`DONE_IN_ENGLISH`)                     |
| `nahi, bas itna hi hai`                                     | Done. The leading `nahi,` is stripped first. |
| `kuch nahi hai`, `nahi ji` (a bare "no" with `hai` or `ji` after it) | Nothing to add. In a follow-up, only a bare `nahi` skips it; `nahi hai` is kept as her answer. |
| 6 s of quiet after "anything else?"                           | Moves on automatically                         |

`bas pet mein dard hai` and `bukhar nahi` are **not** done: when the rules find something in the reply, it is an answer. The tests are `isDone()` and `isNothing()` in [machine.ts](../engine/machine.ts), with examples in `engine/offscript.test.ts`.

Real output after `bas`:

```
# bas -> invite
   say[followup] "आप चाहें तो ही बताइए, कुछ भी छोड़ सकती हैं। पानी का रंग कैसा है? क्या उसमें बदबू है?"
```

### 3.5 The one follow-up

`buildFollowUp()` in [engine/invitation.ts](../engine/invitation.ts) picks **at most two** missing topics. It goes through a fixed priority list (`PRIORITY`: since when, how bad, then colour, smell, and so on). It never asks about intimate (`privacy: 'B'`) topics. Topics she has already covered are skipped.

In the run above, "since when" and "how bad" were already covered by her story, so the follow-up asks about discharge colour and smell (D1, D2).

Her answer is stored against those item ids, so the doctor's row can say what was asked. Then:

```
# bas (invite done) -> regather
   say[regather] "अगर आपको इसके बारे में और कुछ बताना है, तो टाइम लेकर, सोच कर बताइए। मैं इंतज़ार कर सकती हूँ।"
```

`regather` is asked **once** (`regatherOffers`). Saying `soch leti hoon` (or similar) enters a silent 2-minute `think` wait, then asks "kuch aur yaad aaya?". Anything else goes to the read-back.

### 3.6 Read-back

```
# bas (regather done) -> readback
   say[summary_intro] "डॉक्टर को यह बताएँगे:"
   say[summary] "आपको तीन हफ़्ते से नीचे से पानी आने और खुजली की तकलीफ़ है, तकलीफ़ बहुत ज़्यादा है। पानी पीला-सा है। बदबू नहीं है।"
   say[summary_outro] "यह सिर्फ़ डॉ. राव देखेंगे, आपके अपॉइंटमेंट से थोड़ी देर पहले, और बाद में यह मिटा दिया जाएगा।"
```

The summary is built by `buildBrief()` in [engine/summary.ts](../engine/summary.ts#L495) from **all** her utterances, every time. Nothing is patched in place, so an edit always rebuilds from scratch.

Her options at read-back:

| She says                                        | What happens                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------ |
| `haan`, `haan ji theek hai bhej dijiye` (a yes with nothing else in it, not over the app's own speech) | Send (see 3.7) |
| `haan lekin teen hafte nahi do mahine se hai` (a yes carrying a correction) | Not consent. The "haan lekin" is dropped, the correction is applied, and the read-back repeats with "2 months". |
| `nahi`                                        | Asks "kya badalna hai?" (phase `edit`)                                       |
| `nahi, do mahine se hai` / any ≥ 3 words     | `applyEdit()` tries to change the matching fact. Read-back is repeated.      |
| `pati wali baat mat bhejo` (a removal)        | That item is marked `removed`. The doctor sees "Not asked", never "removed". |
| Three replies that change nothing             | Intake ends as `not_sent`. A correction that works resets the count to zero. |

A yes "carries a correction" (`yesWithCorrection()` in [extract.ts](../engine/extract.ts)) when it contains "lekin", "par", "magar" or "but", or when the rules find a fact in it, such as a duration. A long yes with nothing in it still sends.

A `haan` spoken **over** the summary (interrupting it) does not send. The app first repeats the outro and waits. See the `ev.interrupted` branch in [machine.ts](../engine/machine.ts#L347).

### 3.7 Sending

```
# haan (confirm summary) -> sending
   effect: approve(apt-sunita)     → POST /api/intake/approve
# approved ok from server -> idle
   say[sent] "हाँ, भेज दिया।"
   ended(sent)                     → transcript cleared from memory
```

The body sent to the server is the `BriefInput` below. Real output, trimmed for the table fields:

```json
{
  "appointment_id": "apt-sunita",
  "language_spoken": "Hindi",
  "summary_patient": "आपको तीन हफ़्ते से नीचे से पानी आने और खुजली की तकलीफ़ है, ...",
  "summary_en": "For 3 weeks: vaginal discharge and itching, severe. Discharge is yellowish. No foul smell.",
  "terms": [
    { "her_phrase": "neeche safed paani", "clinical_term": "vaginal discharge", "confidence": "Medium", "source": "dictionary" },
    { "her_phrase": "khujli", "clinical_term": "itching", "confidence": "High", "source": "dictionary" }
  ],
  "coverage": [
    { "item_id": "C1", "label_en": "What the problem is", "status": "covered", "answer": "Vaginal discharge, itching" },
    { "item_id": "C2", "label_en": "Since when", "status": "covered", "answer": "3 weeks" },
    { "item_id": "C3", "label_en": "How bad", "status": "covered", "answer": "Severe" },
    { "item_id": "C5", "label_en": "Getting better, worse or the same", "status": "not_asked", "answer": "" },
    { "item_id": "D1", "label_en": "Discharge colour", "status": "covered", "answer": "Yellowish" },
    { "item_id": "D2", "label_en": "Discharge smell", "status": "covered", "answer": "No foul smell" },
    { "item_id": "D4", "label_en": "Itching or burning with it", "status": "covered", "answer": "Itching" }
  ],
  "urgent_flag": false
}
```

Points to notice:

- `terms` holds only the phrase-list matches. `source` says whether the phrase came from the dictionary or the model.
- `coverage` lists every applicable question-bank item. `answer` is kept only when `status` is `covered`.
- `summary_patient` is stored on the server but **removed** from what the doctor gets (`doctorBrief()` strips it).

---

## 4. The server's response to that send

Real output from [store.ts](../server/store.ts), at the demo clock 15:30:

```
POST /api/intake/approve  → 200  {"status":"locked"}
GET  /api/doctor/schedule → Sunita: intake "locked", unlock_at "16:20"
POST /api/doctor/brief    → 423  {"unlock_at": "2026-11-30T16:20:00+05:30"}
```

`approve` answers with the status only; the brief she sent is not sent back. Her own brief is returned only by `GET /api/intake/:id` while it is locked, for the "withdraw or add" menu.

The demo clock is then moved to 16:21 (demo panel, or `POST /api/demo/state`):

```
GET  /api/doctor/brief/apt-sunita → 200, state "opened", delete_by "2026-11-30T18:45:00+05:30"
POST /api/doctor/end              → status "completed", brief removed ("consultation ended")
GET  /api/doctor/brief/apt-sunita → 404
```

`approve` refuses a brief in these cases:

| Condition                     | Response                        |
| ----------------------------- | ------------------------------- |
| Body fails validation         | 400 `bad brief`               |
| Unknown appointment           | 404                             |
| Appointment is not `booked` | 409 `appointment is not open` |
| Clock is past slot start      | 409 `past slot start`         |
| Already unlocked or opened    | 409 `already unlocked`        |

In the engine, `already unlocked` ends the intake with `locked_out` ("the doctor can see it now"). A cancelled or past appointment ends with `appointment_closed`. A network failure while sending returns her to read-back with `send_failed`; while withdrawing, it says `network_failed` and keeps the "withdraw or add" menu open.

### One demo per browser

On a shared live link, every browser gets its own demo: its own clock, schedule, briefs and audit log. The page keeps a random id in `localStorage` (`web/src/demoSession.ts`) and sends it as the `x-demo-session` header on every call. `storeFor(req)` in [store.ts](../server/store.ts) gives each id its own `createStore()`, and forgets it after 2 hours idle. A doctor window in the same browser shares the id, so it sees that browser's patient. Another mentor's browser, or an incognito window, gets a separate demo, and its Reset never reaches anyone else. A request with no id uses one shared demo.

---

## 5. The conversation engine in detail

[engine/machine.ts](../engine/machine.ts) is a pure function: `step(state, event) → { state, effects }`. It does no I/O. The page does everything else.

### 5.1 Events in, effects out

| Event                        | Sent by                  | Example                                              |
| ---------------------------- | ------------------------ | ---------------------------------------------------- |
| `tap`                      | button                   | first tap, or tap to pause                           |
| `utterance`                | speech recognition       | `{ text: "haan", lang: "hi", interrupted: false }` |
| `silence`                  | page timer               | `{ seconds: 8 }`                                   |
| `secondVoice`              | speaker check            | another voice in the room                            |
| `status`                   | server response          | `{ status: "none" }`                               |
| `approved` / `withdrawn` | server response          | `{ ok: true }`                                     |
| `enriched`                 | model response (AI mode) | `{ result: {...} }` or `null`                    |
| `lines`                    | translation              | `{ lang: "te", lines: { greeting: "..." }, failed: [] }` |
| `classified`               | model (what a reply meant) | `{ intent: "alone" }` or `null`                |
| `english`                  | translation              | `{ index: 0, source: "...", text: "I have had fever..." }` |
| `understood`               | the model (her story)    | `{ result: { modules, covered, flags } }` or `null` |

| Effect                                     | What the page does                                         |
| ------------------------------------------ | ---------------------------------------------------------- |
| `say`                                    | speak the line (Bulbul or browser voice), show the text    |
| `listen`                                 | open the microphone; `quietAfter` sets the silence timer |
| `stop`                                   | cut speech and recognition at once                         |
| `fetchStatus`, `approve`, `withdraw` | call the server                                            |
| `enrich`                                 | call `POST /api/ai/extract`                              |
| `translate`                              | call `POST /api/ai/translate` for her language's lines, or her summary |
| `classify`                               | call `POST /api/ai/intent`: which of a few answers did she mean? |
| `toEnglish`                              | call `POST /api/ai/translate` (`direction: "to_en"`): her words in English, in the background |
| `understand`                             | call `POST /api/ai/understand`: which complaints, topics and red flags did she say? |
| `ended`                                  | clear the transcript and reset the screen                  |

### 5.2 Phases

| Phase           | Waiting for             | Moves on when                                                     |
| --------------- | ----------------------- | ----------------------------------------------------------------- |
| `idle`        | a tap                   | tap → `checking`                                               |
| `checking`    | server status           | status arrives                                                    |
| `greeting`    | "are you alone?"        | alone → `open`; someone with her → end; a story (≥ 5 words) → collected into `open` |
| `waitAlone`   | a tap after "not alone" | tap → `open`                                                   |
| `open`        | her story               | done-word or quiet after "anything else?" → `invite`           |
| `invite`      | answer to one follow-up | done → `regather`; "nahi" → next follow-up                    |
| `regather`    | "anything more?"        | done → `readback`                                              |
| `think`       | silent 2 min            | speech → collected; 120 s → `thinkCheck`                      |
| `readback`    | yes / no / edit         | yes → `sending`; nahi → `edit`; other → `applyAndReread` |
| `edit`        | the correction          | short yes → send; otherwise apply and re-read                    |
| `summarising` | model (AI mode)         | `enriched` → `readback`                                      |
| `understanding` | the model, for one reply | `classified` → whatever the answer says to do                |
| `translating` | a translation           | `lines` with the line it needs → carries on                  |
| `reading`     | the model reading her story | `understood` → the follow-up is chosen                       |
| `sending`     | server                  | `approved` → end                                               |
| `postMenu`    | withdraw or add         | "wapas lo" → withdraw; "kuch aur" → add                         |

### 5.3 Timers (page side)

| Timer                  | Value                        | Effect                           |
| ---------------------- | ---------------------------- | -------------------------------- |
| Before she speaks      | 8 s                          | "silence_8" line, listen again   |
| Before she speaks      | 20 s                         | "silence_20" line, offers repeat |
| Before she speaks      | 45 s                         | pause (`paused: true`)         |
| After she has spoken   | 4 s (`QUIET_AFTER`)        | advance                          |
| After "anything else?" | 6 s (`QUIET_AFTER_PROMPT`) | advance                          |
| Think wait             | 120 s                        | "kuch aur yaad aaya?"            |

Timers are reset whenever she speaks (`silence.current.sec = 0` in [PatientView.tsx](../web/src/patient/PatientView.tsx#L262)).

### 5.4 How a sentence is classified

Her words are matched in this order, in `step()`:

1. **Commands** (`command()`), only if the utterance is ≤ 4 words: `ruko` (pause), `dobara` (repeat), `band karo` (discard everything).
2. **"dobara"-offer answer**: if the app offered to repeat, a yes-word repeats.
3. **Language**: if the speech service heard the language (any of the 22 it can hear) and the answer has ≥ 3 words, its guess wins. Otherwise `detectLanguage()` guesses from the text, including from a script only one language uses. This only changes the conversation language during `greeting` and `open`. See section 5.5.
4. **Interrupt guard**: a `haan` spoken over the summary is not consent.
5. **Phase switch**: each phase has its own rules (section 5.2).

The short words are matched as **whole utterances**, so the risk is small. `nahi` only counts as "no" when it is the whole answer or among ≤ 3 words in a yes/no question.

### 5.5 Any language Sarvam can hear

[engine/languages.ts](../engine/languages.ts) lists all 22 Indian languages Saaras v4 can detect, plus English: what each is called, its script, and how it can be spoken. There are three levels of support:

| Level | Languages | Lines | How her words are read |
|---|---|---|---|
| Core | Hindi, Tamil, Bengali, Marathi | hand-written in `script.json` | the rules (word lists, glossary) |
| Spoken | the other 18 | translated by Sarvam-Translate the first time they are needed, then kept | the model reads each short reply; the rules read it as the core language of the same script |
| English | | already in `script.json` | the rules |

**What happens when she answers the greeting in another language** (Hindi location, she replies in Telugu):

1. Saaras reports `te`. The machine switches to Telugu (`switchTo`) and asks for Telugu's lines in the background (`translate`).
2. The rules know no Telugu words, so the model is asked which route she meant (`classify`, kind `greeting`). It answers with the route and nothing else, never its reasoning:
   - **proceed**: she is alone. The open question follows, in her language; the greeting is not repeated.
   - **pause**: someone is with her, or she said no, or she asked to wait ("wait, yes I am alone" is a pause: a request to wait beats the answer). The app says "press the button when you are alone" and waits for a tap.
   - **repeat**: she did not understand, or the model cannot tell. The machine waits for the Telugu greeting, then says it again in Telugu.
   - **story**: she skipped the question and started telling her problem. Her words are kept and the conversation goes on.
3. The rules still go first for Hindi, Tamil, Bengali and Marathi, and "wait" words (`WAIT` in `machine.ts`) are checked before an answer even there.
4. If the translation cannot be had, the line is said in **English** and marked as English, so it is spoken with an English voice.

Two replies it could not understand are asked again; a third ends the intake as "not alone". It never carries on to the private questions on an answer it could not read: if the model is unsure, gives anything other than the four routes, or cannot be reached, the answer is *repeat*. The prompt (`server/intent.ts`) holds four examples and two rules: a request to wait beats everything, and unsure means repeat.

**After that**, in a language the rules do not know, every short reply (under 12 words) is first sent to `/api/ai/intent`: it chooses one of a few answers (*done*, *nothing*, *yes*, *no*, *correction*, *withdraw* and so on), and the machine acts on that exactly as it does on the rules' reading of the four languages. A long reply is her telling it and is not asked. If the model cannot be reached, the rules read it as well as they can.

**The summary** is the English one, translated for her by `/api/ai/translate` (not kept, and translated again after any change she makes). The doctor always reads English, and the brief says which language she spoke.

**Checked live** (Sarvam, December 2026): Saaras reported `te` and `ml` on real Telugu and Malayalam audio with the language left open; Bulbul spoke Hindi, Telugu, Malayalam (v3), Nepali (the Hindi voice), Punjabi (v3), Odia (v3), Gujarati and Kannada; Sarvam-Translate did Telugu, Odia, Santali and Urdu; the model read 11 short replies in Telugu, Kannada, Malayalam and Tamil correctly. A first-time language costs about 1.1 s to translate its first three lines (in parallel with the model reading her reply), then about 1 s to speak the new greeting. The next patient in that language gets both from the cache. This was a spot check of 11 replies, not an accuracy measurement.

**Voices** (`voiceFor()` in `server/routes/ai.ts`): Bulbul speaks 11 languages. The others borrow the voice of a language written in the same script (Hindi for Devanagari, Bengali for Assamese), or have none: Urdu, Kashmiri, Sindhi, Santali and Manipuri use the browser's voice if it has one, and are otherwise only shown on screen.

### 5.6 Reading what she said, in any language

The rules know Hindi, English and a few phrases of three other languages. In any other language they read nothing, so three things make sure nothing she says is lost. Each works on its own.

**1. Her words in English.** In the background, each chunk she says is translated to English (`toEnglish`, a few hundred milliseconds). It is done for every language except Hindi, and for Hindi only when the rules read nothing from the chunk. `derive()` in `summary.ts` then runs the rules on her own words **and** on the English, and merges what they find: complaints, topics, how long, how bad, and red flags. Her own words always come first. A term found only through the English is marked **Low confidence, "(AI)"** for the doctor to confirm, and shows the English words that matched. The English side of the rules (`glossary.json`, `redFlags.json`) was widened for this: vomiting, back pain, "passed out", "soaking pads" and about 130 more.

**Which translator.** Her words are translated by Mayura in colloquial mode for the 11 languages it covers (Hindi, Bengali, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil, Telugu), and by Sarvam-Translate for the rest. A live check on three sentences showed why: Sarvam-Translate turned "fever" into "flu", "bleeding" into "vomiting" and "dizzy" into a headache, while Mayura kept all three. The check was three sentences, not a measure. `server/lines.ts` (`DEFAULT_TO_ENGLISH`) holds the choice.

**A translation can still be wrong, so it does not add complaints on its own.** Once the model has read her story (step 2), a term found only in the English counts only if it fits a complaint the model named. Anything read only through the English (a complaint, a duration, how bad, a topic answer) is marked "(AI)" for the doctor to confirm. If the model could not be reached, the translation is used as it is.

Example: Telugu "నాకు మూడు రోజులుగా జ్వరం మరియు కడుపు నొప్పి ఉంది, చాలా తీవ్రంగా ఉంది" was read as nothing. With its English ("I have had fever and stomach pain for three days, it is very severe") the rules find fever, abdominal pain, 3 days and severe, all marked "(AI)".

**2. The model reads her story before the follow-up.** When she finishes the open story, the machine enters `reading` and calls `/api/ai/understand`. The model answers with **ids from fixed lists only, no text**: the complaints she described (`modules`), the topics she already answered (`covered`), and the red flags she clearly said (`flags`). An id not on the list is dropped. `derive()` unions this with the rules: the complaint's own topics apply, covered topics are not asked again (they show "Answered, not understood" until the read-back fills them in), and red flags flag the doctor. It waits at most about 3 seconds; if the call fails, the follow-up is chosen from the rules alone.

**3. The model's own answers are no longer thrown away.** At the read-back, `cleanAiResult()` checks each answer against word lists. Those lists only know Hindi and English, so a correct Telugu reading used to lose its duration, severity and topic answers. They are now checked against the **English of the utterance the quote comes from**. The quote must still be her own words, and a duration or severity is kept only when the rules also read it from the English (two independent readings agree). If the English gives two different durations, none is guessed.

**Indirect words, slang and "month".** Both model calls are told that she may say things indirectly (`INDIRECT_WORDS` in `server/understand.ts`): "the month did not come", "the date is late", "water coming down there", "burning in the private part", and that a word for "month" can mean her period, so the model decides from the whole sentence. Anything it reads that the phrase list has no word for reaches the doctor as Low confidence and "(AI)", for every language, as before.

**A length of time with nothing to confirm it.** The model also gives a number and a unit for her words about how long (`since_n`, `since_unit`). When neither the rules nor the English can read it, it is kept and shown as "(AI)" ("3 days (AI)", "For 3 days (AI): ..."), so the doctor confirms it instead of losing it. How bad stays strict: the model guessed it in earlier testing, so it is only kept when the English supports it.

Privacy: her words now also go to Sarvam-Translate (to English), as they already go to Saaras and the model. Nothing is stored or logged on our server.

### 5.7 What gets turned into data

`collect()` appends her words to `utterances`. Nothing is understood yet at this point. Understanding happens when the summary is built:

- **Rules** (`engine/extract.ts`): the phrase list, `glossary.json` (45 entries) and `questionBank.json` (30 items). Variants include Devanagari and romanised spellings.
- **Red flags** (`engine/redFlags.json`): six rules, each a list of words that must all appear. For example, `heavy_bleeding` needs one word from "bahut zyada khoon" / "heavy bleeding" / "बहुत खून" and so on.

Example: `"bahut zyada khoon aa raha hai aur chakkar aate hain"` matches `heavy_bleeding` (bleeding) and `bleeding_dizzy` (dizziness with bleeding). `urgentReason()` in [summary.ts](../engine/summary.ts#L484) combines them as "heavy bleeding with dizziness".

---

## 6. The urgent path

Real output with that sentence as her story:

```
# her story -> open        (nothing is said: she is still talking)
# bas -> invite            (follow-up asked: since when? how bad?)
# bas -> regather          (anything more?)
# bas -> readback
   say[urgent] "आपने जो बताया, उसके लिए आज ही डॉक्टर को दिखाना ज़रूरी हो सकता है। कृपया आज ही अस..."
   say[summary_intro] ...
   say[summary] "आपको बहुत ज़्यादा खून की तकलीफ़ है। साथ में चक्कर भी है।"
brief: urgent_flag = true, urgent_reason = "heavy bleeding with dizziness"
```

What matters is that **the doctor is flagged**: `buildBrief()` sets `urgent_flag` and `urgent_reason` from the red-flag rules, and the doctor view shows the urgent banner. She is not interrupted while she tells it. She hears the same-day-care line once, when the read-back starts (`toReadback()`).

**Limit:** the red-flag rules (`redFlags.json`) know words in Hindi, Tamil, Bengali, Marathi and English. In the other 18 languages the rules find nothing, so the brief is not flagged unless the model is taught to report red flags. See section 10.

---

## 7. AI mode

Without a `SARVAM_API_KEY`, everything above runs on the rules. With a key, two things change.

### 7.1 Understanding: `POST /api/ai/extract`

- Sent once, just before the read-back, with all utterances (`enrich` effect). Limits: 40 utterances, 2,000 characters each, 30 requests a minute for the whole link and 10 per browser.
- While it waits, she hears `one_moment` ("एक पल।", just "one moment"). The server allows 10 s for both tries together, and the page gives up at 11 s. After that the rules write the summary, so she never waits in silence.
- The model is asked for a strict JSON shape (`SCHEMA` in [server/routes/ai.ts](../server/routes/ai.ts#L60)): symptoms (with `clinical_term`, `quote`, `her_phrase`, `location`, `since_quote`, `severity_quote`) and slots (one per topic she spoke about).
- If the strict shape fails, the request is retried once as plain `json_object`. If that fails too, the response is 502 with `fallback: true`, and the page uses the rules.
- The reply goes through `cleanAiResult()` in [engine/ai.ts](../engine/ai.ts), which checks it against her utterances before the summary is built.
- The model's result is used only while she has removed nothing (`data.ai`, [summary.ts](../engine/summary.ts#L38)).

### 7.2 Listening and speaking: `/api/ai/stt` and `/api/ai/tts`

- **Listening:** one of her turns is recorded in page memory, sent once to Saaras (`saaras:v4`, mode `codemix`), then dropped. A turn longer than 28 s is sent in pieces. Limit: 60 a minute and 600 a day.
- **Speaking:** each line goes to Bulbul (`bulbul:v4-flash`) with a fixed voice per language. Its limit is counted separately, also 60 a minute and 600 a day.
- Each browser may use at most 30 a minute and 150 a day of each, so one tester cannot use up the link.
- The app's fixed lines from `script.json` are kept as audio after their first use, so they play at once and cost nothing again. Nothing built from her words is kept.
- Any failure returns a status the page treats as "use the browser's voice instead".
- An interrupted reply is spoken with the browser's voice. The app's own audio is never recorded back.

Without a key, the browser's Web Speech API does both (`voice.ts`). Chrome sends that audio to Google.

---

## 8. Second voice

`speakerCheck.ts` compares pitch and loudness, not voices:

1. The first **20 voiced frames** (about 2 s at 10 per second) set her pitch and loudness (median).
2. After that, each frame is "other" when it is at least **25%** as loud as her and its pitch differs by over **30%**.
3. **8 of the last 30** frames being "other" triggers `secondVoice`. The engine stops and speaks nothing until she taps or says `ruko`.

It does not catch a similar voice, a quieter voice, or someone entering silently. Its limits are listed in the README.

---

## 9. The doctor side

[DoctorView.tsx](../web/src/doctor/DoctorView.tsx) polls `GET /api/doctor/schedule` and `GET /api/demo/state` **every 2 seconds** (line 76). That is the only way it learns of a change. There are no websockets.

- The schedule shows each row's `intake` (`none`, `locked`, `unlocked`, `opened` shown as `unlocked`) and `unlock_at` when there is a brief.
- Opening a brief calls `GET /api/doctor/brief/:id`. The response is `Cache-Control: no-store`.
- `brief.ts` decides what goes at the top. The complaint (C1) comes first. Then since when, how bad, and direction (C2, C3, C5). Items the patient did not share are listed as "Still to ask", most useful first (`ASK_FIRST`).
- "Copy note for record" (`soapNote()`) builds a plain note from the same fields.
- Rating: `POST /api/doctor/feedback` accepts yes/no only, and only once the brief has been opened (409 otherwise).

---

## 10. Things to look at, in order

These come from running the flow above. None is a bug in a test; each changes what a user sees.

1. **Restarting the server empties everything.** Fine for the demo; production needs a store with the same unlock and deletion rules.
2. **Deletion happens on access, not on time.** A brief past its deadline stays in memory until the next read or write. Every read sweeps first, so no endpoint returns it past its deadline. The audit row is written at that moment.
3. **The clock is the demo clock**, not wall time. `now` in `store.ts` only moves when the demo panel sets it. Production must use the real clock and a scheduled sweep.
4. **Turn-taking needs the browser's Web Speech API**, even with a key, so Firefox cannot hear her. With a key, the loudness meter in `voice.ts` could end turns instead, sending the clip to Saaras.
5. **There is no login.** The demo sandbox per browser keeps mentors apart, but anyone who learned a session id could read that demo. Production needs real doctor sign-in.
6. **Language can flip while she is still answering the first questions.** Saaras reports one language per turn. During the greeting and the open question, a turn of three words or more that reports a different language switches the conversation to it, so a patient who mixes two Indian languages (Hindi and Marathi, say) could flip back and forth between turns. The language is locked once the follow-up questions start. Not tested live. A guard (switch only after two turns in a row) is not built.
7. **Urgent symptoms in the 18 translated languages depend on the English and the model.** The red-flag rules run on the English of what she said (section 5.6) and the model also names red flags. Neither has been measured on real speech; a miss in translation would be a miss here.

---


## 11. Endpoints

| Method | Path                           | Caller             | Purpose                                                     |
| ------ | ------------------------------ | ------------------ | ----------------------------------------------------------- |
| GET    | `/api/intake/:appointmentId` | patient            | status: `none`, `locked` (with own brief), `unlocked` |
| POST   | `/api/intake/approve`        | patient            | send the summary (`BriefInput`)                           |
| POST   | `/api/intake/withdraw`       | patient            | withdraw before unlock                                      |
| GET    | `/api/doctor/schedule`       | doctor             | rows with intake state and unlock time                      |
| GET    | `/api/doctor/brief/:id`      | doctor             | the brief (423 while locked, 404 if none)                   |
| POST   | `/api/doctor/start`          | doctor             | start a consultation                                        |
| POST   | `/api/doctor/end`            | doctor             | end it and delete the brief                                 |
| POST   | `/api/doctor/feedback`       | doctor             | helpful yes/no                                              |
| GET    | `/api/demo/state`            | demo               | the clock and location                                      |
| POST   | `/api/demo/state`            | demo               | set the clock or location                                   |
| POST   | `/api/demo/appointment`      | demo               | cancel, no-show, or rebook                                  |
| POST   | `/api/demo/reset`            | demo               | back to the seed data                                       |
| GET    | `/api/demo/ops`              | demo               | counts and audit log, never content                         |
| GET    | `/api/ai/capabilities`       | all                | `{ mode: "ai" \| "zero-key" }`                             |
| POST   | `/api/ai/extract`            | patient (AI mode)  | model reads her utterances                                  |
| POST   | `/api/ai/stt?lang=`          | patient (key mode) | audio clip to text                                          |
| POST   | `/api/ai/tts`                | patient (key mode) | line to audio                                               |
| POST   | `/api/ai/translate`          | patient (key mode) | the app's lines in her language, her summary in it, or (`direction: "to_en"`) her words in English |
| POST   | `/api/ai/intent`             | patient (key mode) | which of a few answers a short reply meant           |
| POST   | `/api/ai/understand`         | patient (key mode) | which complaints, topics and red flags she described: ids only |

Every route is in [server/routes/](../server/routes/). The entry point is [server/index.ts](../server/index.ts).

---

## 12. What is logged, and what is not

- **Logged:** the audit rows (appointment id, event, timestamp, reason). Counts for the demo's operations view. Our own listed phrases the doctor saw as "Low confidence", counted per phrase, never her words.
- **Never logged:** request bodies, utterances, summaries, audio, transcripts, the API key. The 5xx handler logs the error message only.
- **Never stored on disk.** Everything is in memory and is gone on restart.

---

## 13. Where the code is

| Concern                                  | File                                                                                                                                     |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Server start, routes, error handling     | [server/index.ts](../server/index.ts)                                                                                                     |
| Briefs, unlock and deletion rules, audit | [server/store.ts](../server/store.ts)                                                                                                     |
| Model and speech proxy                   | [server/routes/ai.ts](../server/routes/ai.ts)                                                                                             |
| Conversation (pure)                      | [engine/machine.ts](../engine/machine.ts)                                                                                                 |
| Understanding from her words             | [engine/extract.ts](../engine/extract.ts), [engine/redFlags.json](../engine/redFlags.json), [engine/glossary.json](../engine/glossary.json) |
| Summary, read-back edits                 | [engine/summary.ts](../engine/summary.ts)                                                                                                 |
| Follow-up question choice                | [engine/invitation.ts](../engine/invitation.ts)                                                                                           |
| Spoken lines, the four hand-written languages | [engine/script.json](../engine/script.json)                                                                                               |
| Patient page and effect runner           | [web/src/patient/PatientView.tsx](../web/src/patient/PatientView.tsx)                                                                     |
| Voice in and out                         | [web/src/patient/voice.ts](../web/src/patient/voice.ts), [sarvamVoice.ts](../web/src/patient/sarvamVoice.ts)                               |
| Second voice                             | [web/src/patient/speakerCheck.ts](../web/src/patient/speakerCheck.ts)                                                                     |
| Echo of its own speech                   | [web/src/patient/echo.ts](../web/src/patient/echo.ts)                                                                                     |
| Doctor page                              | [web/src/doctor/DoctorView.tsx](../web/src/doctor/DoctorView.tsx), [brief.ts](../web/src/doctor/brief.ts)                                  |
| Demo panel                               | [web/src/demo/DemoPanel.tsx](../web/src/demo/DemoPanel.tsx)                                                                               |
| Shared types and seed data               | [shared/types.ts](../shared/types.ts), [shared/seed.ts](../shared/seed.ts)                                                                 |
