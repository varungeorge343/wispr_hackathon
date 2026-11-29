# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- **Patient (primary):** an Indian woman, often low-literacy and on a shared family phone, describing a private or embarrassing (often gynaecological) symptom before a booked hospital appointment. She speaks Hindi, Hinglish or a regional language, with pauses and everyday words ("neeche safed paani"), not clinical terms. She never reads or types.
- **Doctor:** an OB-GYN or general OPD doctor with 3 to 5 minutes per patient and 50 to 100 patients a day, who reads the brief just before calling her in.
- **Hackathon judges:** see the product mainly in a demo video of 3 minutes or less, and may run it from GitHub.

## Product Purpose
A voice-only pre-consultation intake inside a hospital app. She speaks, is invited once to share what is still missing, hears a summary in her words, and consents. Her doctor gets a 15-second English brief near the appointment, deleted after the consultation. It never diagnoses. Success: she says what she came to say, and the doctor starts from it instead of re-asking.

## Positioning
One invitation instead of an interview (never asks twice), everyday phrases mapped to clinical terms with honest confidence, and a brief that exists only for one doctor, only near the visit.

## Operating Context
Patient: a phone in her home, ideally alone, possibly with family nearby. Doctor: a desktop or tablet in a busy OPD, the schedule open all day. Demo: a laptop with the Patient, Doctor and Demo panel views side by side, recorded on video.

## Capabilities and Constraints
- Patient screen: a waveform and one button, no words. Demo aids (typed input, simulate second voice, captions) sit beside it, outside the phone.
- Doctor brief content is fixed by v4 section 6: "Patient-reported summary. Not a diagnosis." banner, urgent banner, one-line tip, summary with tagged terms (Low = "Confirm with patient"), Still to ask, history checklist (Covered / Patient did not share / Not asked), language spoken, legend, footer, End consultation. Never shows that something was removed.
- React + Vite + plain CSS, one CSS file per view folder, no new packages. `web/index.html` and `App.tsx` are frozen.
- Prototype only: browser speech, deterministic engine, in-memory store, demo clock.

## Brand Commitments
No product name (it is a feature inside a generic hospital app). Doctor: Dr. Rao. Demo patient: Sunita (composite persona).

## Evidence on Hand
Mock brief `shared/mockBrief.json`; figures in `context/Idea_1_Activity3.md` (PLFS 2023-24 female literacy 74.6%; Motherhood Hospitals 2022 survey, indicative). No real patients, testimonials or pilots exist; do not invent any.

## Product Principles
1. Voice only for her; nothing on her screen to read.
2. Spare her embarrassment: no clinical words to her, no explaining words.
3. Never ask twice.
4. The doctor's brief reads in one scan, with uncertainty shown honestly.
5. Keep as little as possible, for as short as possible.

## Accessibility & Inclusion
Patient side must work without literacy (state shown by sound, colour and motion, with accessible labels). Doctor side: WCAG AA contrast, readable at arm's length on an OPD monitor. Respect reduced motion.
