---
version: 1
slug: "web-src-doctor-doctorview-tsx"
primary_target: "web/src/doctor/DoctorView.tsx"
related_targets: ["web/src/patient/PatientView.tsx","web/src/demo/DemoPanel.tsx"]
---

# Intake app surfaces: doctor brief (lead), patient phone, demo panel

Mode: operate. Audience: OPD doctor reading in one scan; patient who cannot read; judges on video.
Constraints: patient screen has no words; doctor-view content fixed by v4 section 6; no new packages; index.html/App.tsx frozen.

## Direction contract

THESIS: A brief drawn for one visit and swept away after it. Status is a dot on a kolam pulli grid, never a coloured pill; refuses the white-card-plus-teal-pill EHR dashboard.

OWN-WORLD: Red-oxide kaavi (#7e2f22) shell rail; lime-washed cool white work ground (#f2f4f1) carrying a faint pulli dot grid; dark soot ink (#24201f); turmeric (#e3a21a) only for Confirm; indigo (#2b3a67) for links and focus. Square-ish 6px radii, hairline rules, no shadows beyond one soft lift. Dots: filled = covered, ring = did not share, bare grid point = not asked, turmeric ring = confirm; dot diameter = term confidence.

STORY: The doctor sees the day on the rail, sees "unlocks 4:20" with no content, opens at unlock, reads the chief complaint line, confirms the turmeric items, asks only Still to ask, and ends the consultation, which sweeps the brief away. The patient sees only a drawn kolam line that loops while the app speaks and traces her voice while she speaks.

FIRST VIEWPORT: Doctor: 300px red-oxide rail (Dr. Rao, clock, appointments as timeline with dot states) | work area on the dot grid: banner line, patient line, chief complaint at 40px, tip, two panels (In her words with confidence dots; Still to ask), two-column dot checklist, End consultation fixed bottom right.

FORM: Kolam at the Threshold, candidate 3 of 7 grounded list, seed:c8603830dd016962. Signature move: the pulli dot-grid status system (and the patient waveform drawn as a kolam line around dots).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
