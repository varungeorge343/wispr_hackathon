# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- **Patient (primary):** an Indian woman, often low-literacy and on a shared family phone, describing a private or embarrassing (often gynaecological) symptom before a booked hospital appointment. She speaks Hindi, Hinglish or a regional language, with pauses and everyday words ("neeche safed paani"), not clinical terms. She never reads or types.
- **Pharmacist:** dispenses at the counter, often a few strips at a time. Needs timing, food and counts, not why.
- **Doctor:** an OB-GYN or general OPD doctor with 3 to 5 minutes per patient and 50 to 100 patients a day, who reads the brief just before calling her in.
- **Hackathon judges:** see the product mainly in a demo video of 3 minutes or less, and may run it from GitHub.

## Product Purpose
A voice-only pre-consultation intake inside a hospital app. She speaks, is asked one short follow-up about what is still missing, hears a summary in her language, and consents. Her doctor gets a 15-second English brief near the appointment, deleted after the consultation. It never diagnoses. Success: she says what she came to say, and the doctor starts from it instead of re-asking.

After the visit: the doctor dictates the prescription, she sees and hears each medicine in her language on a Care screen, and the pharmacist records part sales.

## Positioning
One short follow-up instead of an interview (never asks what she has said), everyday phrases mapped to clinical terms with uncertainty marked, a privacy pause she can request, and a brief that exists only for one doctor, only near the visit.

## Operating Context
Patient: a phone in her home, ideally alone, possibly with family nearby. Doctor: a desktop or tablet in a busy OPD, the schedule open all day. Demo: a laptop with the Patient, Doctor and Demo panel views side by side, recorded on video.

## Capabilities and Constraints
- Care screen (after booking): words with pictures and audio, language picker, voice or typed additions until the brief unlocks, medicine cards.
- Prescription and sales outlive the brief; they carry no symptoms or diagnosis. The pharmacy is never sent the reason.
- Intake phone: a waveform and one button, no words. A demo helper with the example flow sits beside it, outside the phone. No typed input.
- Conversation: waits through pauses; one follow-up on the two most useful gaps, then "anything more?" once; she can interrupt, except during the greeting, urgent line, consent question and closing lines; automatic pausing on a different voice is temporarily disabled.
- Doctor brief in three zones: headline with since when, how bad and course; her words mapped to clinical terms beside what to confirm and ask; history table. Then copy note, helpful yes/no, End consultation. English only. Never shows that something was removed.
- Optional model (Sarvam) when a key is set: reads the whole conversation, including mixed English, into one record that quotes her; the app assembles the summaries from it, using the model's short complaint names and one sentence per answer in her language. New findings are marked for confirmation. Production would host it privately.
- React + Vite + plain CSS, one CSS file per view folder, no new packages. `web/index.html` and `App.tsx` are frozen.
- Prototype only: browser speech (with a key, Sarvam listens and speaks, falling back to the browser), rule engine with optional model, in-memory store, demo clock.

## Brand Commitments
No product name (it is a feature inside a generic hospital app). Doctor: Dr. Rao. Demo patient: Sunita (composite persona).

## Evidence on Hand
Mock brief `shared/mockBrief.json`; figures in `context/Idea_1_Activity3.md` (PLFS 2023-24 female literacy 74.6%; Motherhood Hospitals 2022 survey, indicative). No real patients, testimonials or pilots exist; do not invent any.

## Product Principles
1. The intake is voice only, with nothing to read. Afterwards, every word she is shown has a picture and can be heard.
2. Spare her embarrassment: no clinical words to her, no explaining words.
3. Never ask twice.
4. The doctor's brief reads in one scan, with uncertainty shown honestly.
5. Keep as little as possible, for as short as possible.

## Accessibility & Inclusion
Patient side must work without literacy (state shown by sound, colour and motion, with accessible labels). Doctor side: WCAG AA contrast, readable at arm's length on an OPD monitor. Respect reduced motion.
