# Demo video script (target 2:50, hard limit 3:00)

Order: problem, patient flow, doctor view, privacy and deletion. Must show: the app waiting through a pause, the one follow-up skipping what she already said, a privacy pause, a spoken correction, and End consultation deleting the brief.

**Setup before recording**
- Chrome, `docker compose up --build`, http://localhost:3000. Press Ctrl+Shift+R, then Demo panel → **Reset demo**.
- Two windows side by side: left `#patient`, right `#doctor`. Captions on (they show the English gloss for viewers).
- Speak the patient lines yourself, or type them in the typed-input box if the room is noisy. Record system audio so the app's voice is heard.
- Wear no headphones if you want to show that it works on speakers. If it cuts itself off, untick **Let her interrupt**.
- Rehearse once and time it. The app speaks slowly and reads the summary twice: say `bas` instead of waiting, and cut or speed up long read-backs in editing.
- The walkthrough pop-up appears on the doctor side the first time a badge shows. Click "Got it" on camera (it is part of the story).

| Time | Screen | Voiceover (English) | Action |
|---|---|---|---|
| 0:00–0:18 | Title card, then patient phone | "One in four Indian women can't read a form. Half would rather tell a relative than a doctor about a gynaecological symptom. In a 3-minute OPD, she stays silent and the doctor starts cold." | — |
| 0:18–0:28 | Patient phone | "So the intake is voice only: a waveform and one button. No words on screen. It sits inside the hospital app, on her booked appointment." | Tap the button. Greeting plays. |
| 0:28–0:50 | Patient | "It checks she's alone, then lets her talk at her own pace. A pause is fine; it waits." | Say `haan`. Then `teen hafte se neeche safed paani aa raha hai`, pause 3 seconds, `bahut khujli bhi hai`, then `bas`. |
| 0:50–1:10 | Patient, captions | "Then one short follow-up, not an interview. She already said how long and how bad, so it asks only about colour and smell, and she can skip it." | Let the question play; point at the caption. Say `paani peela sa hai, badboo nahi hai`, then `bas`. |
| 1:10–1:28 | Patient | "If someone walks in, a greeting or a different voice pauses it at once, and keeps none of their words." | At "Anything more?", have a second person say `namaste`. Show the pause. Tap to resume. |
| 1:28–1:38 | Patient | "She picks up where she left off." | Say `badh raha hai, ghar ka nuskha kiya`, then `bas`. |
| 1:38–2:02 | Patient | "It reads the summary back in her language and asks before sending. She corrects it by voice." | At the read-back say `nahi`, then `do mahine, teen hafte nahi`. Corrected summary plays. Say `haan` → "हाँ, भेज दिया।" |
| 2:02–2:10 | Doctor | "The doctor sees only that an intake exists. It stays locked until ten minutes before her slot." | Show the badge "Intake ready, unlocks 4:20". |
| 2:10–2:35 | Demo panel → Doctor | "It unlocks at 4:20; we jump to 4:21. The doctor reads one English history table: the problem in a sentence, since when, how bad, colour, smell. Anything not covered shows 'Not asked', so the doctor knows what to ask." | Demo panel: 4:21. Doctor: Open intake. Point at "What the problem is", then the Not asked rows. |
| 2:35–2:45 | Doctor | "When the consultation ends, the brief is deleted. Our app keeps no audio and no transcript." | Click End consultation → "The brief has been deleted." |
| 2:45–2:58 | Title card | "Today it runs on browser speech and a phrase list. In production: a private language model, with Sarvam or open AI4Bharat voice models, so her words never reach a public AI service." | — |

**Optional extras if time allows (cut first):** talk over the follow-up to show it stops and listens; `bahut zyada khoon aa raha hai aur chakkar aate hain` for the same-day-care line and the red banner; "Simulate second voice" in place of the second person.

**Do not claim:** that it detects any family member (it catches a greeting or a clearly different voice), that it understands any wording, or that audio never leaves the device (the demo's browser speech sends it to Google).
