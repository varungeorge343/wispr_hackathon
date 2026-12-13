# Build status

✅ covered by a test or a scripted browser run · 🟡 needs a human check · ⬜ still to do.
Scripted runs use a fake recogniser. None of them uses a real voice.

## What works

| Item | Status |
|---|---|
| Starts with no keys and no `.env`, one container, port 3000 | ✅ |
| Voice intake: alone check, pauses, one follow-up, read-back, consent, correction, removal, withdrawal | ✅ |
| Consent: only a plain yes sends ("ji nahi" and "haan, lekin …" do not) | ✅ |
| Booking by voice; a time she refuses is not booked | ✅ |
| Forgotten symptom added later, by voice or on the Care screen, marked New for the doctor | ✅ |
| Brief locked until unlock time, deleted after the visit; no route reads it back to the patient side | ✅ |
| Prescription by dictation; unclear values stay blank, unused words must be checked | ✅ |
| Her medicines with pictures and audio in five languages | ✅ |
| Pharmacy: part sales, balance, history, undo; no reason or diagnosis sent | ✅ |

## Needs a person

| Item | Status |
|---|---|
| Full spoken intake in Chrome on the final build, in each language to be shown | 🟡 |
| Dictation with Wispr Flow into the prescription box | 🟡 |
| Second-voice pause with two real people | 🟡 |
| Tamil, Bengali and Marathi wording checked by native speakers | ⬜ |
| Clinical review of the question bank, glossary and medicine wording | ⬜ |

## Submit

| Item | Status |
|---|---|
| Repository public | ⬜ |
| Video public or unlisted, 3 minutes at most (`video_script.md`, `recording_script.md`) | ⬜ |
| Deck PDF (`deck.pdf`, built from `deck.html`) | ✅ |
| Submit once | ⬜ |
