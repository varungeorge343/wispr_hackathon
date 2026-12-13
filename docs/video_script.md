# Demo video script (target 2:50, hard limit 3:00)

**The current video is made automatically** (`../shanthamai-demo-investor.mp4`, about 3:25, a six-step cut for showing the workflow) by a local-only recorder (`testing/video/record.mjs`, gitignored, so it is not in the repo): it drives the patient, doctor and pharmacist screens, voices the narrator, patient and app with ElevenLabs (`ELEVENLABS_API_KEY` in `.env`), and cuts the dead waiting. To redo it: `npm run build`, `PORT=3111 npm start`, then `node record.mjs` in that folder. The hand-recorded script below is kept for reference; it still shows the old tabs and Demo panel (now `/demo`).


Order: problem, patient flow, doctor view, privacy and deletion. Must show: **Hindi mixed with English, read back entirely in Hindi**, the app waiting through a pause, the one follow-up skipping what she already said, a privacy pause, a spoken correction, and End consultation deleting the brief.

**Setup before recording**
- Put your key in `.env`, then `docker compose up --build`, and open http://localhost:3000 in Chrome. Press Ctrl+Shift+R, then Demo panel → **Reset demo**. The privacy audit on the Demo panel must say **AI mode**.
- Two windows side by side: left `#patient`, right `#doctor`. The patient side shows no text, so add English subtitles while editing.
- Speak the patient lines yourself, in a quiet room (there is no typed input). Record system audio so the app's voice is heard.
- Follow this script, not the on-screen demo helper, which has the simpler lines for running without a key.
- There is a short gap before each spoken line, and the summary is read twice. Rehearse once, then cut or speed up the gaps and long read-backs in editing.
- If the app cuts itself off, wear headphones.
- The walkthrough pop-up appears on the doctor side the first time a badge shows. Click "Got it" on camera (it is part of the story).

| Time | Screen | Voiceover (English) | Action |
|---|---|---|---|
| 0:00–0:18 | Title card, then patient phone | "One in four Indian women can't read a form. Half would rather tell a relative than a doctor about a gynaecological symptom. In a 3-minute OPD, she stays silent and the doctor starts cold." | — |
| 0:18–0:28 | Patient phone | "So the intake is voice only: a waveform and one button. No words on screen. It sits inside the hospital app, on her booked appointment." | Tap the button. Greeting plays. |
| 0:28–0:52 | Patient | "It checks she's alone, then lets her talk the way people really talk, Hindi and English together. A pause is fine; it waits." | Say **हाँ**. Then **मुझे तीन दिन से पेट में बहुत दर्द हो रहा है, और नीचे सफ़ेद पानी भी आ रहा है** — pause 3 seconds — **and I am having some headache. I cannot sleep for the last three days.** Then **बस**. |
| 0:52–1:10 | Patient | "Then one short follow-up, not an interview. She already said how long and how bad, so it asks only about colour and smell." | Let the question play (subtitle it). Say **पानी पीला सा है, and there is no bad smell**, then **बस**. |
| 1:10–1:28 | Patient | "If a clearly different voice is heard in the room, it pauses, with a soft sound." | At "Anything more?", stay silent while a second person with a clearly different voice talks close to the laptop for a few seconds. Show the pause. Tap to resume. |
| 1:28–1:38 | Patient | "She picks up where she left off." | Say **बढ़ रहा है, I took a paracetamol tablet**, then **बस**. |
| 1:38–2:02 | Patient | "A model reads the whole conversation into one record, both languages together, and she hears it back entirely in Hindi. Nothing is sent until she agrees, and she corrects it by voice." | Listen to the read-back: it must mention **सिर दर्द** and **नींद** (retake if not). At the read-back say **नहीं**. At "What should I change?" say **अब कम हो रहा है**. After the corrected read-back say **हाँ, भेज दो**. |
| 2:02–2:10 | Doctor | "The doctor sees only that an intake exists, locked until ten minutes before her slot." | Show the badge "Intake ready, unlocks 4:20". |
| 2:10–2:32 | Demo panel → Doctor | "At 4:20 it unlocks. A fifteen-second read, in English: the problems, how long, how bad. Her words mapped to clinical terms, beside what to confirm and ask." | Demo panel: 4:21. Doctor: **Open intake**. Point at the headline and "3 days · Severe · Getting better", the two panels, then **Copy note for record**. |
| 2:32–2:46 | Doctor → Demo panel | "She answers one tap and ends the consultation. The brief is deleted, and the audit shows events only, never what she said." | Tap **Yes**, then **End consultation**. Demo panel: show the Privacy audit. |
| 2:46–2:59 | Title card | "This video uses an optional Sarvam key. Without it, Docker still runs, on browser speech and rules that understand less. In production the models are hosted privately." | — |

## What you should see

These come from rehearsals with typed lines and the real model; wording can vary slightly.

- **Read-back after the correction:** आपको तीन दिन से पेट में दर्द, नीचे से पानी आने, सिर दर्द और नींद न आने की तकलीफ़ है। पेट में दर्द बहुत ज़्यादा है। यह कम हो रहा है। आपने बताया कि आपने पैरासिटामोल टैबलेट ली है। पानी पीला-सा है। बदबू नहीं है।
- **Doctor:** For 3 days: abdominal pain (severe), vaginal discharge, headache and insomnia (AI). Getting better. Treatment tried: Took a paracetamol tablet (AI). Discharge is yellowish. No foul smell.

**Retake** if a complaint is missing, anything is stated that you did not say, or "no bad smell" comes out as a smell.

**Optional extras if time allows (cut first):** in a separate take, after a reset, answer the open question with **எனக்கு மூன்று நாட்களாக வயிற்று வலி இருக்கிறது, and I cannot sleep** (or Bengali or Marathi) to show the app switching language; talk over the follow-up to show it stops and listens; **बहुत ज़्यादा खून आ रहा है और चक्कर आते हैं** for the same-day-care line and the red banner; if the second person is not picked up, cut that segment.

**Do not claim:** that it detects any family member (it catches only a clearly different voice), that it understands any wording or any language (four, with English mixed in), that the model writes the summaries (it supplies short phrases; the app assembles them), that it is clinically validated, or that her words never leave the device (browser speech sends audio to Google, and with a key audio and text go to Sarvam).
