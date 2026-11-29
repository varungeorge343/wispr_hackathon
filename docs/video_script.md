# Demo video script (target 2:50, hard limit 3:00)

Order required by the build plan: problem, patient flow, doctor view, privacy and deletion. Must show: the invitation skipping what she already said, a spoken edit, and End consultation deleting the brief.

**Setup before recording**
- Chrome, `docker compose up --build`, http://localhost:3000. Demo panel → **Reset demo**.
- Two windows side by side: left `#patient`, right `#doctor`. Captions on (they show the English gloss for viewers).
- Speak the patient lines yourself, or type them in the typed-input box if the room is noisy. Record system audio so the app's voice is heard.
- Rehearse once; the walkthrough pop-up appears on the doctor side the first time a badge shows. Click "Got it" on camera (it is part of the story).

| Time | Screen | Voiceover (English) | Action |
|---|---|---|---|
| 0:00–0:20 | Title card, then patient phone | "One in four Indian women can't read a form. Half would rather tell a relative than a doctor about a gynaecological symptom. In a 3-minute OPD, she stays silent and the doctor starts cold." | — |
| 0:20–0:30 | Patient phone | "So the intake is voice only: a waveform and one button. No words on screen. It sits inside the hospital app, on her booked appointment." | Tap the button. Greeting plays. |
| 0:30–0:50 | Patient | "It asks if she's alone, then lets her talk at her own pace." | Say `haan`. Then `teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai`. |
| 0:50–1:10 | Patient, captions | "Now the key part: one invitation, naming only what's missing. She already said three weeks and 'bahut', so it never asks when or how bad. It asks about change, colour, periods — once — and she can skip anything." | Let the invitation play; point at the caption. Say `badh raha hai, ghar ka nuskha kiya tha, aur paani peela sa hai`. |
| 1:10–1:25 | Patient | "She can ask for time. The app waits silently, and two minutes later asks gently if she remembered anything." | Say `soch leti hoon`, cut the wait, then `peshab mein jalan bhi hoti hai, body mein garmi lagti hai` and `bas`. |
| 1:25–1:50 | Patient | "It reads the summary back in her words and asks before sending. She corrects it by voice." | At read-back say `nahi`, then `do mahine, teen hafte nahi`. Corrected summary plays. Say `haan` → "Haan, bhej diya." |
| 1:50–2:00 | Doctor | "The doctor sees only that an intake exists, locked until ten minutes before her slot." | Show badge "Intake ready, unlocks 4:20". |
| 2:00–2:30 | Demo panel → Doctor | "At 4:21 it unlocks. A 15-second read: her phrases mapped to clinical terms with confidence. 'Garmi' is Low, so it says Confirm with patient. Still to ask lists what she didn't cover, so nothing is asked twice." | Demo panel: 4:21. Doctor: Open intake. Hover the Low term, Still to ask, checklist. |
| 2:30–2:45 | Doctor | "When the consultation ends, the brief is deleted. No audio, no transcript, ever stored." | Click End consultation → "The brief has been deleted." |
| 2:45–2:58 | Title card | "Today it runs on browser speech. In production: a private Sarvam deployment or self-hosted AI4Bharat models, so her words never reach a public AI service." | — |

**Optional extras if time allows (cut first):** `bahut zyada khoon aa raha hai aur chakkar aate hain` showing the same-day-care line and the red banner; "Simulate second voice" pausing mid-sentence.
