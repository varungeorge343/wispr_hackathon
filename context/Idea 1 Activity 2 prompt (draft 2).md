
Build a mobile-first web app: voice-only pre-visit intake for women with private health issues, plus a doctor view. Call Sarvam AI via server proxy: Saaras v3 streaming STT (language_code "unknown"), Bulbul v3 TTS (female, pace 0.85), and a Sarvam chat model returning JSON only.

Your users and their languages: Indian women, often low-literacy on shared family phones, describing embarrassing symptoms before a booked hospital appointment. They speak Hindi, Hinglish, Tamil, Bengali, and other Indian languages with regional accents, long pauses, and everyday words ("neeche safed paani"), not clinical terms.

The voice flow, step by step: Patient screen has only a waveform and one mic button, no text. Speak in her reply language (Hindi examples below). Hindi/English lines are hand-written; others use Sarvam Translate at load. Start via state-level IP (default Hindi); after each answer, switch to her most-spoken language. If Bulbul lacks it, use the nearest (Maithili→Hindi, Assamese→Bengali).

1. Mic tap: "Namaste. Aap apni pareshani yahan akele mein aaram se bata sakti hain. Kya aap abhi akeli hain?" If "nahi": "Jab akeli hon, button dabaiye," then wait.
2. "Bataiye, kya takleef hai? Jitna samay chahiye, lijiye." Wait through pauses; never interrupt.
3. Track what she covered in three groups: problem (duration, severity, location, better/worse, remedies tried); associated (other symptoms, discharge details, bleeding between periods); general health (last period, pregnancy, medicines, allergies). Never ask question-by-question or feel like a form. Once, name only groups with gaps, with 1–2 examples: "Agar aap chahein toh yeh bhi bata sakti hain: is takleef ke baare mein (badh raha hai ya kam); iske saath (paani ka rang, badboo); sehat ke baare mein (mahine, garbh, dawa). Jo theek lage bataiye." Never re-ask uncovered items; send them to the doctor's "Still to ask". Never name sexual topics.
4. Regather (offer once): "Agar aapko iske baare mein aur kuch batana hai, toh time lekar, soch kar bataiye. Main wait kar sakti hoon." If she wants time, wait 2 minutes, then check gently.
5. Red flag (heavy bleeding, fainting, pregnancy with pain, high fever): "Aaj hi aspatal jaiye ya helpline par call kariye." Never diagnose.
6. Summary and consent in one turn, in her words: "Doctor ko yeh batayenge: … Yeh sirf Dr. Rao dekhenge, appointment se thodi der pehle, aur baad mein mit jayega. Bhej dein?" "Haan"→"Haan, bhej diya." "Nahi"→"Kya badalna hai?", update, re-read. After 3 unchanged "nahi" rounds, send nothing.
   Anytime: "ruko" pauses, "dobara" repeats, "band karo" discards everything.

What the product says or shows back: Model JSON per turn: {slots:{id:{status:covered|did_not_share|not_asked, answer}}, terms:[{her_phrase, clinical_term, confidence:High|Medium|Low}], red_flag, garbled (true if transcript isn't a coherent sentence), summary_patient, summary_en}. Seed 30 Hindi/Hinglish glossary entries; match glossary first, cap model-only matches at Medium.
Doctor view (English): "Patient-reported. Not a diagnosis." banner; red banner if urgent; summary with confidence-tagged terms (Low adds "Confirm with patient"); history checklist (Covered / Patient did not share / Not asked); "Still to ask" box; End consultation button.
Schedule badge: "Intake ready, unlocks 4:20" (no content) until earlier of slot minus 10 min or previous patient finishing. Delete on consultation end, cancel, no-show, withdrawal, or 2 hours post-slot. Never store audio or transcripts.

Noise, accents, mixed languages and misheard input:
• Accents and code-mixing: Saaras handles Indian accents and mid-sentence switches, so use its transcript as-is with glossary words as vocabulary context (no custom code).
• Clean audio: enable browser noise suppression and echo cancellation; if getSupportedConstraints lacks them, denoise server-side via DeepFilterNet before Saaras. Send only voice-activity segments; mute mic while speaking.
• Auto-pause (no command) if another voice is ≥60% of her loudness for >1.5s; ignore sound continuous 10s pre-start (TV). Stop speaking/listening; resume on tap: "Chaliye, wahin se".
• Low-confidence segment (language_probability <0.6 if present, <2 words from ≥2s of voiced speech, or garbled true): ask "Aakhri baat theek se sunayi nahi di, phir se bolengi?" once, then drop; step 6 read-back catches misheard words.
• Unclear everyday term: never ask her; tag Low for doctor.
• Silence: 8s "Koi jaldi nahi"; 20s offer repeat; 45s pause.

Build details: Top switch: Patient | Doctor | Demo. Demo panel: clock jump (4:19, 4:31, 6:46 pm), location override, "Simulate second voice", "Force server-side denoising", and typed-input box replacing mic. Seed: Sunita, Dr. Rao, today 4:30 pm, two earlier patients. Test: typing "teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai" must not mention duration or severity in the invitation.
