# Demo video script (target 2:50, hard limit 3:00)

Order: problem, patient flow, doctor view, privacy and deletion. Must show: the app waiting through a pause, the one follow-up skipping what she already said, a privacy pause, a spoken correction, and End consultation deleting the brief.

**Setup before recording**
- Put your key in `.env` for AI mode, then Chrome, `docker compose up --build`, http://localhost:3000. Press Ctrl+Shift+R, then Demo panel → **Reset demo**. The demo aids must say "AI: On", with **Sarvam voice** ticked.
- Two windows side by side: left `#patient`, right `#doctor`. Captions on (they show the English gloss for viewers).
- Speak the patient lines yourself, or type them in the typed-input box if the room is noisy. Record system audio so the app's voice is heard.
- Wear no headphones if you want to show that it works on speakers. If it cuts itself off, untick **Let her interrupt**.
- Rehearse once and time it. The app reads the summary twice: say `bas` instead of waiting, and cut or speed up long read-backs in editing.
- The walkthrough pop-up appears on the doctor side the first time a badge shows. Click "Got it" on camera (it is part of the story).

| Time | Screen | Voiceover (English) | Action |
|---|---|---|---|
| 0:00–0:18 | Title card, then patient phone | "One in four Indian women can't read a form. Half would rather tell a relative than a doctor about a gynaecological symptom. In a 3-minute OPD, she stays silent and the doctor starts cold." | — |
| 0:18–0:28 | Patient phone | "So the intake is voice only: a waveform and one button. No words on screen. It sits inside the hospital app, on her booked appointment." | Tap the button. Greeting plays. |
| 0:28–0:50 | Patient | "It checks she's alone, then lets her talk at her own pace. A pause is fine; it waits." | Say `haan`. Then `teen hafte se neeche safed paani aa raha hai`, pause 3 seconds, `bahut khujli bhi hai, aur raat ko neend nahi aati`, then `bas`. (The last part means "and I can't sleep at night"; the app calls it **insomnia**.) |
| 0:50–1:10 | Patient, captions | "Then one short follow-up, not an interview. She already said how long and how bad, so it asks only about colour and smell." | Let the question play; point at the caption. Say `ab paani peela sa ho gaya hai, badboo nahi hai`, then `bas`. |
| 1:10–1:28 | Patient | "If a clearly different voice is heard in the room, it pauses, with a soft sound." | At "Anything more?", stay silent while a second person with a clearly different voice talks close to the laptop for a few seconds. Show the pause. Tap to resume. |
| 1:28–1:38 | Patient | "She picks up where she left off." | Say `badh raha hai, ghar ka nuskha kiya`, then `bas`. |
| 1:38–2:00 | Patient, captions | "A model reads the whole conversation into one record: every complaint once, including the sleep trouble no phrase list had. It reads the summary back and asks before sending, and she corrects it by voice." | Point at the **AI record** caption and check it lists **insomnia** (retake if it does not). At the read-back say `nahi`, then `do mahine, teen hafte nahi`. Say `haan` → "हाँ, भेज दिया।" |
| 2:00–2:08 | Doctor | "The doctor sees only that an intake exists, locked until ten minutes before her slot." | Show the badge "Intake ready, unlocks 4:20". |
| 2:08–2:30 | Demo panel → Doctor | "At 4:20 it unlocks. A fifteen-second read: the problem, how long, how bad. Her words mapped to clinical terms, beside what to confirm and ask." | Demo panel: 4:21. Doctor: Open intake. Point at the headline, the two panels, then **Copy note for record**. |
| 2:30–2:45 | Doctor → Demo panel | "She answers one tap and ends the consultation. The brief is deleted, and the audit shows events only, never what she said." | Tap **Yes**, then **End consultation**. Demo panel: show the Privacy audit. |
| 2:45–2:58 | Title card | "This video uses an optional API key. Without it, Docker still runs, on rules that understand less. In production the model is hosted privately." | — |

**Optional extras if time allows (cut first):** in a separate take, answer the open question in Tamil, Bengali or Marathi to show the app switching language; talk over the follow-up to show it stops and listens; `bahut zyada khoon aa raha hai aur chakkar aate hain` for the same-day-care line and the red banner; "Simulate second voice" if the second person is not picked up (say on camera that it is simulated).

**Do not claim:** that it detects any family member (it catches only a clearly different voice), that it understands any wording, that the model writes the summaries, or that her words never leave the device (browser speech sends audio to Google, and AI mode sends audio and text to Sarvam).
