# Idea 1: Private-Health Voice Intake, Architecture v4

Status: for team review, 28 Nov 2026. Replaces v3. Revised the same day to add the question bank (section 15), doctor education (section 16) and fine-tuning of the open models (section 17). Follow-ups were changed from one-by-one questions to a single invitation (section 4.4). Booking is assumed to exist already and is out of scope for the prototype.

## 1. Core idea

The intake is a voice-only module inside a hospital or clinic app where the patient has already booked an appointment with a specific doctor. Before the visit, she taps one button and talks about her problem in whatever language she speaks. After she has spoken, it invites her once, in her language and everyday words, to share anything still missing, and leaves the rest for the doctor to ask in person. It reads her a short summary of what the doctor will see and asks if it can send it. If she agrees, the summary goes to that one doctor. The doctor can read it only shortly before the appointment, and it is deleted when the consultation ends.

Five principles drive every design choice:

- **Voice only for the patient.** No reading, no menus, as few taps as possible.
- **Spare her the embarrassment.** The app never asks her to name a body part or condition in clinical words, and never asks her to explain a word. Unclear terms are confirmed by the doctor in person.
- **Never ask twice.** Anything she has already said is never asked again.
- **Invite, don't interrogate.** After she has spoken, the app names, once, the topics a doctor routinely covers that are still missing (section 15) and lets her share what she likes. It never runs through questions one by one or feels like a form. Anything left over, the doctor asks in person.
- **Keep as little as possible, privately.** No audio, no transcript, only an approved summary, processed on infrastructure used only by this app, and deleted when the consultation ends.

## 2. Components

### 2.1 Patient side (inside the host app, mobile web)

**Screen.** One screen only: a waveform and one large tap button. No words on the intake screen. The entry point is a mic icon on her appointment in the host app.

**Speech in (listening).**

- Automatic language detection on every segment, covering 22 Indian languages plus English, including mixed speech and mid-sentence switches.
- Each transcribed segment comes back with a language code. The app tracks how many seconds she has spoken in each language.
- Engine depends on the deployment plan (section 11): Sarvam Saaras for the prototype and plan A; AI4Bharat IndicConformer for plan B.

**Speech out (speaking).**

- Female voice, pace about 0.85x.
- **Starting language (before she has spoken):** taken from her approximate location, worked out from the network connection at state level. No permission pop-up and no extra tap. The state's main language is used (e.g. Tamil Nadu → Tamil, West Bengal → Bengali, Maharashtra → Marathi, Bihar or Uttar Pradesh → Hindi). If the location is unknown or outside India, the app starts in Hindi. The location is used only for this and is not stored.
- **Reply language (once she has spoken):** the language she has spoken most so far, by seconds of speech, recalculated after each answer. It usually settles within one or two answers, so a migrant worker in Pune who speaks Odia is answered in Odia, not Marathi.
- **Languages the voice can speak:** depends on the plan.
  - Prototype and plan A use Sarvam Bulbul, which speaks 11 languages: Hindi, English, Bengali, Gujarati, Kannada, Marathi, Punjabi, Tamil, Telugu, Malayalam and Odia. For the other languages, it replies in the nearest one it can speak, while she keeps answering in her own:

| She speaks | App speaks |
| --- | --- |
| Maithili, Dogri, Kashmiri, Sindhi, Nepali, Bodo, Sanskrit, Urdu | Hindi |
| Assamese, Manipuri | Bengali |
| Konkani | Marathi |
| Santali | Hindi, or Bengali if she mixes in Bengali |

- Plan B uses AI4Bharat Indic Parler-TTS, which officially speaks 20 Indian languages plus English, including Assamese, Maithili, Konkani, Santali and Manipuri. Punjabi and Kashmiri are only unofficially supported, so the nearest-language rule then applies mainly to those.

**Conversation engine.** A fixed state machine (section 4). It speaks only pre-written lines.

- The master script is written in Hindi and English. For production, each line is translated into every spoken language and checked by native speakers.
- For the prototype, Hindi and English are hand-written. Other languages are produced by Sarvam Translate when the app loads, then filled with words from the colloquial dictionary.
- **Word choice for sensitive topics:** mirror her word first. If she said "MC" or "mahina", the app uses that word. If she hasn't named it, it uses the most common everyday term for her language from the colloquial dictionary (section 2.3).

**Slot tracker (never ask twice).** The engine keeps one slot per item in the question bank (section 15), starting with the core four: what the problem is, since when, how bad, and where (only if it applies). After every answer, including the open answer, the regather step and any later addition, the LLM marks which slots her words have filled. The tracker decides which groups appear in the one invitation (4.4). Nothing is asked slot by slot. If she answers "pata nahi" (don't know), that slot is marked "did not share" and never asked again.

**Audio capture and noise (on the phone).**

- At the start, the app checks whether the phone's browser supports built-in noise suppression and echo cancellation. If it does, they are switched on.
- If it doesn't, the audio is cleaned on the server before recognition (section 9), so older phones still work.
- A voice activity detector sends only speech segments to the server. Silence is not sent.
- A speaker check learns her voice from her first answer and compares every later segment against it (section 8).

**Memory rule.** Raw audio is never saved, on the phone or the server. The transcript lives only in page memory during the intake. It is discarded when the summary is sent or the intake is abandoned. There is no "resume later" draft.

### 2.2 Backend (private infrastructure)

All of the following runs in a closed cloud environment used only by this app (section 11). No third-party public AI APIs are called in production.

- **Appointments service** (owned by the host app; mocked in the prototype): patient, doctor, slot time, status, queue position.
- **Audio cleaner:** server-side noise suppression (an open-source denoiser such as DeepFilterNet or RNNoise), used when the phone could not clean the audio itself.
- **Speech recognition and speech synthesis:** see 2.1 and section 11.
- **LLM helper (stateless, private):** after each answer, it receives the transcript so far and returns JSON. It has four narrow jobs:
  1. Update the slot tracker: which slots her words have filled, which complaint modules apply (section 15.3), and which groups still have gaps (4.4).
  2. Match colloquial phrases to clinical terms, using the colloquial dictionary first (section 2.3).
  3. Check the red-flag list.
  4. Write **one summary** in her reply language, in her own everyday words, plus an English translation of that same summary for the doctor.

  It never writes the questions she hears and never diagnoses. Nothing it receives is logged or used for training.
- **Intake service:** stores only the approved summary (both language versions), the term list and the urgent flag, encrypted at rest, linked to one appointment and one doctor. Enforces the access window and deletion rules (section 5).
- **Deletion sweeper:** runs every minute and hard-deletes any brief past its `delete_by` time or whose appointment is cancelled, no-show or reassigned.
- **Audit log:** metadata only, never content (created, unlocked, opened, withdrawn, deleted, with reason).

### 2.3 Colloquial dictionary

A mapping from everyday words to clinical terms, per language, built ahead of time and shipped with the backend.

**How it is built (offline, before release):**

1. **Scrape** public sources in each language: government and NHM health-awareness material, ASHA and ANM training material, NGO sexual and reproductive health content, regional-language health articles, Wikipedia and Wiktionary entries, and public health Q&A forums.
2. **Extract** candidate pairs (everyday phrase → clinical term) with an LLM, keeping the source of each pair.
3. **Merge** duplicates and spelling variants, including romanised forms such as "safed pani" and "safed paani".
4. **Grade** each pair:
   - **High:** found in at least two independent sources, with one clear meaning.
   - **Medium:** a single source, or the phrase has more than one common meaning.
   - **Low:** forum-only, or sources disagree.
5. **Review** by a clinician and a native speaker for each language before an entry ships. Low entries can ship, but they always trigger "confirm" for the doctor.
6. **Version and refresh** the dictionary periodically. New phrases that the LLM sees often (section 2.2) are added to the review queue. Each reviewed release of the dictionary also becomes training data for the fine-tuned open models (section 17).

**Fields per entry:** language, everyday phrase, variants, clinical term (English), confidence (High/Medium/Low), sources, reviewed-by, version.

**At runtime:**

- A phrase found in the dictionary takes the dictionary's clinical term and confidence.
- A phrase not in the dictionary is matched by the LLM. LLM-only matches are capped at Medium, and are Low when the LLM is unsure. They are also logged anonymously, as the phrase only with no patient data, for dictionary review.
- The dictionary also supplies the default everyday words the app speaks (2.1).

**Prototype:** a scraping script builds a seed dictionary of about 50 to 100 entries for Hindi and Hinglish, plus a few entries for Tamil and Bengali to show multi-language support. Entries are hand-checked by the team.

### 2.4 Doctor side (inside the host app, desktop or tablet web)

- **Schedule view:** each appointment shows an intake badge: none, "Intake ready, unlocks 4:20" (locked), or "Open intake" (unlocked). A locked badge shows nothing about the content.
- **Brief view:** the English version of her approved summary, with tagged terms (section 6).
- **End consultation:** one button. Tapping it deletes the brief immediately. No further prompt. Recording anything in the patient's notes is the doctor's own duty.

## 3. Data model

**appointment** (host app, mocked)

- `id`, `patient_id`, `doctor_id`, `slot_start`, `slot_minutes` (default 15)
- `status`: `booked` → `checked_in` → `in_consult` → `completed`; or `cancelled`, `no_show`, `rescheduled`
- `queue_position`

**intake\_brief** (the only stored content)

- `id`, `appointment_id`, `doctor_id`
- `language_spoken`: e.g. "Hindi (mixed with English)"
- `summary_patient`: the summary she approved, in her reply language and her words
- `summary_en`: English translation of the same summary, for the doctor
- `terms`: list of `{her_phrase, clinical_term, confidence: High|Medium|Low, source: dictionary|model}`
- `coverage`: one entry per question-bank item that applies to her, `{item_id, status: covered|did_not_share|not_asked|removed, answer}`. The `answer` is the approved wording and is empty unless the status is `covered`. The `removed` status (an item she removed at read-back) is held only on the server and is shown to the doctor as "Not asked", so nothing reveals that she removed it. It also stops the app from asking that item again if she adds to her note later.
- `urgent_flag`, `urgent_reason`
- `created_at`, `unlock_at`, `delete_by`
- `state`: `locked` → `unlocked` → `opened` → `deleted`; or `withdrawn`

**Held in memory during the intake only (never stored):** transcript, slot tracker, language-seconds counter, voice profile.

## 4. Patient conversation, state by state

Lines are shown in Hindi; each is spoken in her current reply language.

**4.1 Entry.** She taps the mic on her appointment. The screen shows the waveform and tap button. Starting language comes from her approximate location.

**4.2 Greeting and privacy (one line).** "Namaste. Aap apni pareshani yahan akele mein, aaram se bata sakti hain. Jo aap bolengi woh kahin save nahi hoga. Kya aap abhi akeli hain?"

- "Haan" → 4.3.
- "Nahi" → "Koi baat nahi. Jab akeli hon, button dabaiye." The app waits; the waveform stops.
- If she answers in another language, the reply language switches before the next line.

**4.3 Open question.** "Bataiye, kya takleef hai? Jitna samay chahiye, lijiye." She speaks. A pause under 2.5 seconds counts as the same answer. The app never cuts her off. The slot tracker is updated from this answer.

**4.4 One invitation for what is still missing.** After the open answer, the app does not ask questions one by one and does not run through a form. The LLM sorts what is still missing into three groups, in everyday words:

- **About this problem** (core items): since when, how bad, where, better or worse, what she has tried.
- **What goes with it** (other symptoms and the complaint's own details, for example discharge colour and smell, or bleeding between periods).
- **Her general health** (last period, pregnancy, medicines, allergies, long-term illness, operations).

The app names only the groups that still have gaps, with one or two examples each, in a single turn: "Agar aap chahein toh yeh bhi bata sakti hain: is takleef ke baare mein, jaise yeh badh raha hai ya kam, aur koi dawa li; iske saath aur kya hota hai, jaise paani ka rang ya badboo; aur aapki sehat ke baare mein, jaise mahine, garbh, dawa ya allergy. Jo theek lage, bataiye."

- She answers freely, in any order, in her own words. The tracker (2.1) updates from what she says. The app does not follow up on what she leaves out.
- Whatever she does not cover is marked "Not asked" and appears under "Still to ask" for the doctor, who asks it in person. Nothing is asked twice and the invitation is not repeated.
- Topics she has already covered are not mentioned. Example: if she opened with "teen hafte se bahut khujli ho rahi hai", "since when" and "how bad" are covered, so the first group names only "better or worse" and "what she tried".
- Private topics (periods, pregnancy) are named plainly, with the line that she may skip anything. Intimate topics (sexual relations, contraception) are never named by the app (15.1).
- She can say "dobara" to hear the invitation again.

**4.5 Regather.** "Agar aapko iske baare mein aur kuch batana hai, toh time lekar, soch kar bataiye. Main wait kar sakti hoon."

- She adds something → the slot tracker is updated and she is not questioned further. The regather line is then offered once more.
- "Soch leti hoon" / "ruko zara" → the app waits silently. After 2 minutes: "Kuch aur yaad aaya?" If yes, it listens; if no, it moves on.
- "Bas" / "nahi" → move on.
- Offered at most twice.

**4.6 Term matching (silent).** Each everyday phrase is matched to a clinical term with High, Medium or Low confidence (section 2.3). She is never asked to explain a word.

**4.7 Red-flag check (silent).** If a red flag is found, the urgent line plays before the summary (scenario F).

**4.8 Summary and consent (one step).** The app reads the summary in her language and her own words, never clinical terms, then asks to send it in the same breath: "Doctor ko yeh batayenge: aapko teen hafte se neeche safed paani aa raha hai aur khujli hai, takleef beech wali hai. Yeh sirf Dr. Rao dekhenge, aapke appointment se thodi der pehle, aur baad mein yeh mita diya jayega. Kya bhej dein?"

- "Haan" → sent. "Haan, bhej diya." Transcript cleared. The screen returns to the waveform and button.
- "Nahi" → "Kya badalna hai?" She says what to change or remove. The summary, its English version and the term list are updated; the app reads the new summary and asks again. Nothing already answered is asked again.
- After three "nahi" rounds without a change she accepts: "Theek hai, abhi kuch nahi bheja. Jab chahein, phir se bataiye." Nothing is sent.

**4.9 After sending (voice only, until unlock).** She taps the mic on the appointment again:

- "Wapas lo" / "mat bhejo" → withdrawn and deleted. "Wapas le liya."
- "Kuch aur batana hai" → she speaks, the summary is updated, read back, and consent asked again (4.8).
- After unlock, either request gets: "Doctor ab ise dekh sakte hain, isliye ab badla nahi ja sakta. Aap milne par unhe bata dijiye."

**Voice commands, any time:**

- "Ruko" / "stop": pause (same as auto-pause, section 8).
- "Dobara" / "phir se boliye": repeat the last line.
- "Band karo": discard everything and exit.

**Silence timers (outside the regather wait):**

- 8 seconds after a question: "Koi jaldi nahi. Jab tayyar hon, boliye."
- 20 seconds: "Kya main sawaal phir se poochoon?"
- 45 seconds: auto-pause.
- After 6 minutes of conversation, the app offers a break. At 12 minutes, any remaining topics are left for the doctor, marked "Not asked", and the app goes to 4.8 (section 15.1).

## 5. Access window and deletion rules

**Unlock (doctor can read):**

- `unlock_at` = the earlier of (a) `slot_start − 10 min`, or (b) the moment the previous patient's consultation is marked complete.
- Never earlier than `slot_start − 30 min`.
- A brief sent after `unlock_at` (for example, from the waiting room) is unlocked on arrival.

**Stays open** from unlock until the doctor ends the consultation. The doctor can reopen it any number of times.

**Deleted immediately when:**

- the doctor taps "End consultation", or the appointment is marked `completed`;
- the doctor starts the next patient's consultation without ending this one;
- the appointment is cancelled by either side, or marked no-show;
- the doctor is reassigned (consent was for one doctor);
- she withdraws.

**Hard deadline:** `delete_by` = `slot_start + slot_minutes + 2 hours`, whatever happens.

**Patient can send** from booking until `slot_start`. One brief per appointment; additions before unlock update it.

## 6. What the doctor sees

- Top banner: "Patient-reported summary. Not a diagnosis."
- Urgent banner (red, only if flagged): "Patient described \[urgent\_reason\]. She was advised to seek same-day care."
- **Summary (English translation of what she approved).** Every everyday term is shown with its clinical meaning and confidence:
  - "itching down there → genital itching (High)"
  - "white water below → vaginal discharge (Medium)"
  - "heat in the body → possibly fever or a burning sensation (Low). Confirm with patient."

  Low-confidence terms always say "Confirm with patient".
- **History checklist**, in the order a doctor takes a history: complaint and duration; how it is changing and what helps or worsens it; associated symptoms; periods and pregnancy; medical background (illnesses, medicines, allergies, operations); treatment so far. Only items that apply to her complaint appear. Each line reads "Covered: \[her approved answer\]", "Patient did not share", or "Not asked" (section 15.1).
- **Still to ask** (box near the top): the "Not asked" items, plus every Low-confidence term written as a yes/no check, for example "You mentioned white discharge. Is that right?" Nothing else needs asking again.
- Language she spoke
- Legend: Covered · Patient did not share · Not asked · Confirm
- Footer: "Available until you end this consultation. Deleted afterwards."

Never shown: transcript, audio, anything she removed, or any sign that she removed something.

## 7. End-to-end scenarios

Demo data: Sunita (composite persona), Dr. Rao, appointment today 4:30 pm, 15 minutes, third in the queue. Her network location is in Uttar Pradesh.

**A. Happy path**

1. Monday 9 pm. Sunita taps the mic on her appointment. Location says Uttar Pradesh, so the greeting is in Hindi. She confirms she is alone.
2. "Bataiye, kya takleef hai?" She speaks in Hinglish, with long pauses: "teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai." The app waits through the pauses.
3. The slot tracker marks "what" (discharge, itching), "since when" (three weeks) and "how bad" (bahut) as covered. The app makes one invitation naming the three groups, leaving out what she already said.
4. She answers in her own order: it is getting worse, she tried a home remedy, and the discharge is yellowish. She says nothing about her general health, so the app does not ask again.
5. Regather: she asks for time. After 2 minutes, "Kuch aur yaad aaya?" She adds burning while passing urine. The app notes it and asks nothing further.
6. Term matching: "khujli" → itching (High, dictionary); "neeche safed paani" → vaginal discharge (Medium, dictionary, more than one meaning); "jalan" → burning while passing urine (High).
7. Summary and consent in her words. She says "pati wali baat mat bhejo." The app removes it, reads the new summary, asks again. "Haan." "Haan, bhej diya."
8. Thursday 4:17 pm: the previous consultation ends, so the brief unlocks. Dr. Rao reads the English summary with tagged terms in about 15 seconds. "Still to ask" lists periods, pregnancy, medicines and allergies, which she did not cover.
9. 4:30 pm: the doctor begins: "Aapne safed paani ke baare mein bataya tha…" Sunita only has to nod.
10. 4:45 pm: "End consultation". Brief deleted.

**B. Migrant worker: location and language differ** Her location is Maharashtra, so the greeting plays in Marathi. She answers in Odia. After that answer the reply language switches to Odia, and every later line, including the summary, is in Odia. The doctor reads the English translation.

**C. She speaks a language the prototype voice cannot speak** She answers in Maithili. Listening works (Maithili is detected), but the prototype voice cannot speak Maithili, so it replies in Hindi and she keeps answering in Maithili. Under plan B, the app would reply in Maithili.

**D. Someone comes into the room** Her husband walks in and starts talking near the phone. The speaker check finds a different voice, loud enough to be in the room, lasting over 1.5 seconds. The app stops speaking mid-sentence, stops listening and the screen goes still. His words are not added to the transcript. When she taps the button, the app says "Chaliye, wahin se" and repeats the last question.

**E. TV in the background, older phone** The TV was playing before she started, and her phone's browser has no built-in noise suppression. Her audio is cleaned on the server before recognition. The TV is treated as background; speech that doesn't match her voice is dropped. The intake continues normally.

**F. Urgent symptom** She mentions heavy bleeding and dizziness. Before the summary, the app says: "Aapne jo bataya, uske liye aaj hi doctor ko dikhana zaroori ho sakta hai. Kripya aaj hi aspatal jaiye ya \[helpline\] par call kariye." It does not name a condition. She can still send the summary. The brief carries the urgent flag, which the doctor sees on unlock. The lock is not broken early.

**G. She says no to the summary** "Nahi." "Kya badalna hai?" "Do mahine se hai, teen hafte nahi." The summary is updated and read again. "Haan." Sent.

**H. She withdraws or adds later** Tuesday she remembers something. She taps the mic and says "kuch aur batana hai". The app invites her to share only what is still missing (4.4); the updated summary is read and sent with her consent. Wednesday she changes her mind: "wapas lo". Withdrawn and deleted; the doctor's badge disappears.

**I. Doctor late, early, or never opens it**

- Previous patient overruns: unlocks at 4:20 anyway (slot minus 10).
- Previous patient finishes at 3:55: unlock waits until 4:00 (30-minute guard).
- Never opened: deleted unread when the consultation ends, when the next one starts, or at the 6:45 pm deadline.

**J. Cancellation, no-show, reschedule, doctor change**

- Cancelled or no-show: deleted immediately.
- Rescheduled with the same doctor: unlock and delete times move to the new slot.
- Doctor changed: deleted. Next time she opens the appointment, the app says: "Aapke doctor badal gaye hain, isliye aapki baat nahi bheji gayi. Kya aap Dr. Mehta ko batana chahengi?"

**K. Sent from the waiting room** At 4:25 pm she completes the intake in the waiting area. Unlock time has passed, so the doctor's badge turns to "Open intake" immediately.

## 8. Automatic pause (no "ruko" needed)

**Pause only when all three hold:**

1. **Not her voice.** Her voice profile is learned from her first answer. Each new speech segment is compared against it.
2. **In the room.** The other voice is at least 60% as loud as her average speaking level. A voice from the next room or the street is quieter and is ignored.
3. **Sustained.** It lasts more than 1.5 seconds. A single word or a child's shout does not pause the intake.

**Ignored:**

- Sound that was already continuous for more than 10 seconds before the intake started (TV, radio, music). It is treated as background, and non-matching speech from it is dropped.
- Faint or brief voices that fail any of the three tests. Their speech is dropped from the transcript, not paused for.

**When paused:** the app stops speaking mid-sentence, the mic stops listening, and the waveform freezes. No intake content is ever on screen, so there is nothing to hide.

**Resume:** she taps the button. "Chaliye, wahin se." The last question is repeated.

**Prototype note:** full speaker matching is heavy for a browser. The prototype uses loudness and voice-activity checks plus a demo button "Simulate second voice"; production uses a speaker-embedding model. The numbers (60%, 1.5 s, 10 s) are starting values to tune in testing.

## 9. Handling noise while she is speaking

1. **Clean on the phone if possible.** Built-in noise suppression and echo cancellation are switched on where the browser supports them.
2. **Clean on the server otherwise.** If the phone can't, the audio is denoised in the private cloud before recognition. Sarvam's recognition is also built to handle background noise, but the app does not rely on that alone.
3. **Send only speech.** Voice activity detection drops silence and steady background noise. The app's own voice is never transcribed: the mic is muted while it speaks, and she can interrupt by starting to talk.
4. **Keep only her voice.** Segments that fail the speaker check are dropped before recognition.
5. **Check confidence per segment.** If a segment is unclear, the app asks for just that part: "Maaf kijiye, aakhri baat theek se sunayi nahi di. Phir se bolengi?" Asked once per segment. If it is still unclear, that part is left out rather than guessed.
6. **Too noisy to start.** If background noise stays high for 5 seconds before she speaks: "Yahan thoda shor hai. Ho sake toh shant jagah chaliye, phir button dabaiye."
7. **Final safety net.** The summary read-back in 4.8 lets her catch anything misheard.

## 10. Other failure handling

- **She asks "what is it?" or "is it serious?":** "Main yeh nahi bata sakti. Dr. Rao aapko batayenge." For urgent symptoms, the scenario F line is used instead.
- **Microphone permission denied:** one spoken line explaining that the app needs the mic, then the host app's normal flow continues without the intake.
- **Location unavailable:** start in Hindi; the reply language corrects itself after her first answer.
- **Network drop while sending:** the summary is held in memory and retried for 2 minutes with a soft tone. If it still fails: "Abhi bhej nahi paye. Thodi der baad phir koshish karein?" Nothing is written to the phone.
- **Speech service down:** "Abhi yeh suvidha kaam nahi kar rahi. Aap doctor ko milne par bata dijiye." No silent failure.

## 11. Data privacy and deployment

**Principle:** health speech never goes to a shared public AI service in production. Every model runs in a closed cloud environment in India, reachable only by this app's backend, with no logging of audio, transcripts or summaries, and no use of data for training.

**Plan A: private Sarvam deployment (preferred).** A tie-up with Sarvam to run Saaras (listening), Bulbul (speaking), Sarvam Translate and a Sarvam language model inside the app's closed environment, or as a dedicated private instance under a no-retention agreement. Sarvam's speech models are offered as APIs, not open weights, so this depends on the partnership.

**Plan B: self-hosted open models (if no tie-up).**

- Listening: AI4Bharat IndicConformer (22 Indian languages, MIT licence).
- Speaking: AI4Bharat Indic Parler-TTS (20 Indian languages plus English officially; Apache 2.0; gated download that needs AI4Bharat's approval).
- Language model for term matching, red flags and summaries: an open-weight Sarvam model (Sarvam-M, or Sarvam 30B/105B once released).
- Translation: Sarvam Translate (open weights, 22 Indian languages).
- Denoiser: DeepFilterNet or RNNoise.
- Fine-tuning: the open models can be fine-tuned (supervised fine-tuning, SFT) on the colloquial dictionary so they understand everyday health phrases and say how sure they are (section 17). Training uses no patient data, so it does not weaken the privacy design.
- Trade-off: more languages spoken back, but noise handling and accuracy must be tested against Sarvam's.

**Prototype (hackathon demo):** Sarvam's hosted APIs for listening, speaking, translation and the language model, through a small server proxy that keeps keys off the phone. Only demo data (Sunita) is used. The pitch states that production runs on plan A or plan B.

## 12. Decisions taken in this version

- **Starting language:** approximate network location, state level; Hindi if unknown.
- **One summary:** in her language and words; the doctor reads its English translation with tagged terms.
- **Confidence:** High / Medium / Low. Every term is tagged; Low always says "Confirm with patient".
- **Urgent briefs:** no early badge for the doctor. Safety comes from telling the patient to seek same-day care.
- **Unlock guard:** 30 minutes before the slot at the earliest.
- **One invitation, not an interview:** the app does not ask questions one by one. After her open answer it names the missing topic groups once and lets her answer freely. Whatever is left, the doctor asks in person (section 4.4).
- **Question bank and pacing:** about 30 items in three tiers (core, complaint modules, background); a break is offered after 6 minutes of conversation and remaining items are marked "Not asked" at 12 minutes (section 15).
- **Product name:** none. It is a feature inside a generic hospital app, so a shared phone shows only an appointment app.
- **Fine-tuning:** the colloquial dictionary is used to fine-tune the open models in plan B, language model first. It is not part of the prototype, and the runtime rule stays dictionary first, model second (section 17).
- **Wispr Flow:** the team's build and dictation tool. Not part of the patient's speech stack.

## 13. Prototype scope

- One web app with a top switch: **Patient view | Doctor view | Demo panel**.
- **Demo panel:** a clock to jump time (4:19, 4:31, 6:46 pm), a location override (to show a Marathi start switching to Odia), a "Simulate second voice" button, and a typed-input box for a noisy hall.
- Mock data: Sunita, Dr. Rao, two earlier patients.
- Speech and language: Sarvam hosted APIs via a server proxy. Hindi and English scripts hand-written; others via Sarvam Translate.
- Colloquial dictionary: seed dictionary from a scraping script (about 50 to 100 entries, mainly Hindi and Hinglish), hand-checked.
- Question bank: a JSON file of about 25 items (all core items, the discharge, pain and periods modules, and the main background items) with the three statuses and the invitation wording. The doctor view shows the history checklist and the "Still to ask" box.
- Doctor first-use screen and legend (section 16).
- Database: the builder's built-in database. Lock state computed from the demo clock on every read; sweeper runs on each clock change.
- Out of scope: real booking, hospital integration, production encryption keys, the speaker-embedding model, plan A/B deployment, fine-tuning (section 17).

## 14. Changes from the Activity 1 text

Activity 1 describes a QR or PIN handoff, "zero integration" and selective disclosure by reading the summary aloud. This design keeps the read-aloud summary but replaces QR/PIN with an in-app handoff to the booked doctor. The privacy claim changes from "nothing stored" to "only an approved summary is stored, on private infrastructure, for one doctor, visible near the appointment, deleted after the visit". The pitch should explain this if judges compare the activities.

## 15. Question bank: what the doctor would otherwise ask

**Status of this list:** a draft built on the usual structure of a first outpatient history (complaint, how it has progressed, associated symptoms, periods and pregnancy, medical background, treatment so far). It is not clinically validated. A gynaecologist must review it before use. The prototype uses a trimmed version (section 13).

### 15.1 Rules

1. **One item per topic.** Each topic a doctor routinely wants has an ID. The app never asks them one by one. In a single invitation (4.4) it names only the topics that apply to what she described and are still missing.
2. **Already said means covered.** Anything she has said in any answer, including the open answer and the regather step, marks its items "Covered". They are never mentioned in the invitation.
3. **Every item ends in one of three statuses** (shown to the doctor, section 6):
   - **Covered:** she answered.
   - **Did not share:** she declined or said "pata nahi". Never asked again.
   - **Not asked:** she did not cover it in her own words, or she removed it at read-back (the doctor cannot tell which). The doctor asks in person.
4. **Private and intimate topics.** Items marked A (periods, discharge, pregnancy) are named plainly in the invitation, which tells her she may skip anything; there is no separate permission question. "Chhodiye" or "nahi bataungi" marks the topic "Did not share". Items marked B (sexual relations, contraception) are never named by the app. They are covered only if she raises them herself; otherwise the doctor asks in person.
5. **Order.** Red-flag check first. The invitation then names the groups with gaps in this order: about the problem, what goes with it, general health. These are the core items, the complaint modules and the background items below.
6. **Pacing.**
   - After 6 minutes of conversation, the app offers a break: "Thak gayi hon toh baaki sawaal baad mein bata sakti hain."
   - If she accepts, she approves and sends what she has so far. Later she can add the rest through "kuch aur batana hai" (4.9). The `coverage` field stored with the brief tells the app what is already answered, so nothing is asked twice, even across sittings.
   - At 12 minutes, or if she says "bas" or "itna hi", the remaining items are marked "Not asked" and the app goes to the summary (4.8).
   - Waiting time in the regather step does not count towards the 12 minutes.
7. **Wording.** Everyday words, her own terms mirrored, no clinical terms. The app never explains why it is asking and never comments on an answer.
8. **Age and records.** The host app supplies her age, so questions that clearly don't apply are skipped. Periods questions start with "Kya aapke mahine abhi aate hain?". If the host app already holds an item (for example, allergies in her record), the app does not ask it.

Lines below are shown in Hindi. They are not asked one by one. They give the meaning of each item and the wording the invitation (4.4) can use. They are spoken in her reply language (section 2.1).

### 15.2 Core items (every intake)

| ID | The doctor wants to know | Topic in everyday words |
| --- | --- | --- |
| C1 | What the problem is | "Bataiye, kya takleef hai?" (open question, 4.3) |
| C2 | Since when | "Yeh kab se ho raha hai?" |
| C3 | How bad | "Kitni takleef hai: thodi, beech mein, ya bahut zyada?" |
| C4 | Where (if it applies) | "Yeh kis jagah par hota hai?" |
| C5 | Getting better, worse or the same | "Pehle ke mukable ab yeh badh raha hai, kam ho raha hai, ya waisa hi hai?" |
| C6 | What helps or worsens it | "Kisi cheez se aapko aaram milta hai, ya takleef badhti hai?" |
| C7 | What she has tried | "Is ke liye aapne koi dawa ya ghar ka ilaaj liya hai?" |
| C8 | Whether a doctor has seen it | "Is ke liye pehle kisi doctor ko dikhaya hai?" |
| C9 | Other symptoms with it | "Iske saath koi aur takleef hai, jaise bukhar, kamzori ya chakkar?" |

### 15.3 Complaint modules

The LLM picks the modules from her open answer. More than one can apply. Items marked A are private topics, named in the invitation with permission to skip. Items marked B are never named by the app (15.1).

| Module | Chosen when she mentions | Items |
| --- | --- | --- |
| Discharge (A) | discharge, "safed paani", smell | D1 "Is paani ka rang kaisa hai?" · D2 "Kya isme badboo aati hai?" · D3 "Yeh bahut zyada aata hai ya thoda?" · D4 "Saath mein khujli ya jalan hai?" |
| Pain | pain anywhere | P1 "Dard kaisa hai: chubhne jaisa, marode jaisa, ya jalan jaisa?" · P2 "Dard lagataar rehta hai ya aata-jaata hai?" · P3 "Kya dard kahin aur tak jaata hai, jaise kamar ya taangon mein?" |
| Periods and bleeding (A) | periods, bleeding, spotting | M1 "Mahina kitne din chalta hai?" · M2 "Ek din mein kitne pad ya kapde bhigte hain?" · M3 "Kya mahine ke beech mein bhi khoon aata hai?" · M4 "Mahina time par aata hai, ya aage-peeche hota hai?" · M5 (B) "Kya sambandh ke baad khoon aata hai ya dard hota hai?" |
| Urinary | burning, passing urine often | U1 "Peshab mein jalan hoti hai?" · U2 "Peshab baar-baar aata hai?" · U3 "Kya peshab mein khoon dikha?" |
| Fever and weakness | fever, tiredness, dizziness | F1 "Bukhar kab se hai?" · F2 "Kya chakkar ya behoshi jaisa laga?" · F3 "Bhookh, wazan ya neend mein koi badlaav hua hai?" |
| Lump or swelling | a lump, swelling | L1 "Gaanth ya sujan kahan hai?" · L2 "Kya woh badh rahi hai?" · L3 "Kya usme dard hai?" |
| Pregnancy-linked | she is, or may be, pregnant | G1 "Kitne mahine ka garbh hai, ya aakhri mahina kab aaya tha?" · G2 "Kya aap garbh ke liye kisi doctor ya ASHA se dikhwa rahi hain?" |

If the answer to F2 or a similar item suggests a red flag, the urgent path (scenario F) runs before the summary. The app does not treat these items as a diagnosis.

### 15.4 Background items (asked once, if still empty)

| ID | The doctor wants to know | Topic in everyday words |
| --- | --- | --- |
| B1 (A) | Whether periods still happen | "Kya aapke mahine abhi aate hain?" |
| B2 (A) | Last period | "Aapka pichla mahina kab aaya tha?" |
| B3 (A) | Pregnant now | "Kya aap abhi garbh se hain, ya aisa ho sakta hai?" |
| B4 (A) | Children | "Aapke kitne bachche hain?" |
| B5 (A) | Pregnancy problems | "Kya kisi garbh mein koi pareshani hui, ya garbh gira?" |
| B6 (B) | Contraception | "Kya aap garbh rokne ka koi tareeka istemaal karti hain?" |
| B7 | Long-term illness | "Kya aapko sugar, BP, thyroid ya koi lambi bimari hai?" |
| B8 | Regular medicines | "Kya aap roz koi dawa leti hain?" |
| B9 | Allergies | "Kisi dawa ya cheez se aapko allergy hai?" |
| B10 | Past operations | "Kya kabhi aapka koi operation hua hai?" |
| B11 | Family history (only if a lump or bleeding was mentioned) | "Kya ghar mein kisi ko aisi hi ya koi badi bimari rahi hai?" |

A clinician can add or remove items, for example tobacco or alcohol, without changing the rules above.

### 15.5 Example

Sunita opens with "teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai". The tracker marks the problem, since when and how bad as covered. The app makes one invitation, leaving out what she already said. She replies that it is getting worse, that she tried a home remedy, and that the discharge is yellowish. She says nothing about her general health, and the app does not ask again. After the regather step she adds burning while passing urine. The doctor's brief shows the covered items, marks periods, pregnancy, medicines and allergies as "Not asked", and lists them under "Still to ask". Dr. Rao asks those in person and does not need to re-collect the rest.

## 16. Educating the doctor

The brief only saves the patient from repeating herself if the doctor uses it as the starting point. The module therefore teaches doctors the process in four ways.

1. **First-use walkthrough (about 30 seconds).** The first time a doctor sees an intake badge, a short screen explains: what the brief is; the four labels (Covered, Patient did not share, Not asked, Confirm); that the brief is visible until the consultation ends and is then deleted; and that nothing she removed is shown. It can be reopened from the brief's footer.
2. **A one-line tip on every brief.** At the top: "Start from this summary. Confirm what is marked Confirm. Ask only what is under Still to ask."
3. **A one-page guide for the hospital.** It is for the outpatient desk and each department, and covers:
   - what the patient is told and agrees to (4.2 and 4.8);
   - what the doctor sees (section 6);
   - what is expected of the doctor: read the brief before calling her in; confirm instead of re-asking; do not press on "Patient did not share"; remember that removed items are not visible, so ask for anything clinically necessary; end the consultation to delete the brief; recording notes remains the doctor's own duty.
4. **A short briefing at rollout.** About ten minutes per department, run by the hospital or the partner, using a real example brief. This is for the pitch and a pilot. It is not part of the prototype.

What this cannot do: it cannot stop a doctor asking something again. A clinically needed question is not a repeat. The design reduces unnecessary repeats, and the doctor remains free to ask what they need.

## 17. Fine-tuning the open models on the colloquial dictionary (SFT)

**Why.** Plan B (section 11) uses open models. Out of the box they won't reliably know that "neeche safed paani" means vaginal discharge, or say how sure they are. The colloquial dictionary (section 2.3) is already a labelled dataset: everyday phrase, clinical term, confidence grade. Supervised fine-tuning (SFT) teaches the models that mapping, so it also works for phrasings the dictionary doesn't list. At runtime the rule does not change: the dictionary is looked up first, and the model handles only phrases the dictionary lacks.

### 17.1 What gets fine-tuned

| Model | What it learns | Training data | Priority |
| --- | --- | --- | --- |
| Open-weight language model (for example Sarvam-M; check its licence for fine-tuning and commercial use) | Map everyday phrases to clinical terms with High, Medium or Low; choose complaint modules and fill question-bank slots from her words; write the patient summary and its English version; spot red flags in everyday phrasing | Text, built from the dictionary (17.2) | First: highest value, text only |
| Speech recognition (IndicConformer) | Recognise everyday health words and regional variants correctly | Needs audio (17.4) | Second, only if tests show errors |
| Translation (Sarvam Translate, open weights) | Turn a colloquial phrase into the right English clinical wording | Phrase pairs from the dictionary | Third, optional |
| Speech synthesis (Indic Parler-TTS) | Nothing | None | Not fine-tuned |

### 17.2 Training data for the language model (all text)

1. **Direct pairs.** Each dictionary entry becomes {language, everyday phrase, clinical term, confidence}. The dictionary's grade is the label.
2. **Phrases inside speech.** Each phrase is placed in realistic Hindi, Hinglish and regional-language sentences with fillers, code-mixing and native-script and romanised spellings. A larger model drafts these from the entry, and they are checked before use.
3. **Task examples.** Synthetic patient answers paired with the exact outputs the production helper must return: slots filled, modules chosen, terms with confidence, red-flag yes or no, and the summary in her language plus English. Clinicians label a sample; the rest are drafted by a larger model and spot-checked.
4. **Hard cases.** Phrases with several meanings (for example "garmi" or "kamzori") are labelled Medium or Low, so the model learns to be unsure, not to guess.
5. **No patient data, ever.** Real patient speech and summaries are never used for training (sections 2.2 and 11). Only the public-source dictionary, synthetic examples and consented volunteer recordings are used.

### 17.3 Making the confidence honest

- Split the data by phrase, so no phrase or spelling variant of it appears in both training and test sets.
- Keep a held-out test set of phrases and unseen phrasings, reviewed by a clinician.
- Measure two things: whether the mapping is right, and whether the confidence is honest (of the terms the model calls High, how many are right?).
- Do not ship a model whose High labels are wrong too often. The acceptable rate is set with a clinician.
- Keep the runtime cap from section 2.3 (model-only matches are at most Medium) until the tests show High is reliable. A clinician decides whether to lift it.

### 17.4 Speech recognition: the glossary is text, speech models need audio

- **First, vocabulary biasing at runtime.** Give the recogniser the dictionary phrases as a boost list. No training needed.
- **Only if errors remain, fine-tune on audio:**
  - Collect consented recordings of volunteer speakers across ages, regions and accents, reading dictionary phrases and sentences.
  - Add synthetic audio made with text-to-speech to increase volume. Synthetic voices are cleaner and less accented, so they supplement real recordings and do not replace them.
  - Start with the languages that have the most users.

### 17.5 Process

1. Freeze a dictionary version and build the phrase-level split.
2. Fine-tune with a parameter-efficient method (LoRA), so training fits modest GPUs and each language or version can be swapped without retraining everything.
3. Evaluate on the held-out set, then have a clinician review the errors.
4. Run the new model alongside the current one on test data before switching.
5. Tag each model with the dictionary version and its test results.
6. Each new reviewed dictionary release feeds the next training round (2.3, step 6).

### 17.6 Where it runs

Training uses only non-patient data, so it can run on any compute, including outside the closed cloud. Only the trained weights are deployed into the private environment. Fine-tuning therefore does not change the privacy design.

### 17.7 Plan A and the fallback

Under plan A (private Sarvam deployment), ask Sarvam to fine-tune on the dictionary, or to provide a fine-tuning route, as part of the tie-up. In either plan, a lighter alternative needs no training: look up the phrases in the dictionary first and give the matched entries to the model as context.

### 17.8 Honest limits

- **Too little data now.** The prototype's seed list of 50 to 100 entries is far too small to fine-tune on. As a rough planning figure to test, not a requirement, expect to need several thousand reviewed phrase examples across languages.
- **Errors get learned.** SFT will teach wrong mappings if the dictionary has them, so clinician and native-speaker review comes before training.
- **Thin languages.** Low-resource languages will have fewer entries and weaker results. Hindi and Hinglish come first.
- **It may not win.** A larger general model plus dictionary lookup (17.7) could match or beat a fine-tuned small model. Test both, keep the better one.
- **Not in the prototype.** The prototype uses the hosted model with the seed dictionary supplied in the prompt. SFT is shown in the pitch as the production path.
