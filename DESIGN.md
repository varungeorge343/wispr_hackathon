---
name: Voice Intake (hospital app feature)
description: A brief drawn for one visit and swept away after it; status is a dot on a kolam pulli grid.
colors:
  kaavi: "#7e2f22"
  kaavi-deep: "#5e2219"
  kaavi-ink: "#f6ede6"
  kaavi-muted-ink: "#e6cfc4"
  lime: "#f2f4f1"
  lime-2: "#e7ebe5"
  paper: "#fbfcfa"
  soot: "#24201f"
  soot-2: "#4f4946"
  pulli: "#c3c9c0"
  pulli-bare: "#8d948a"
  rule: "#d6dbd2"
  control-border: "#b9bfb5"
  turmeric: "#e3a21a"
  turmeric-ink: "#7a5200"
  turmeric-bg: "#fbefd2"
  indigo: "#2b3a67"
  urgent: "#a3161e"
  urgent-bg: "#fbe6e4"
typography:
  display:
    fontFamily: "Mukta, Noto Sans Devanagari, Segoe UI, system-ui, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 600
    lineHeight: 1.12
    letterSpacing: "-0.02em"
  numeral:
    fontFamily: "Mukta, Noto Sans Devanagari, Segoe UI, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: 1
    fontFeature: "tnum"
  headline:
    fontFamily: "Mukta, Noto Sans Devanagari, Segoe UI, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Mukta, Noto Sans Devanagari, Segoe UI, system-ui, sans-serif"
    fontSize: "1.35rem"
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: "-0.005em"
  body:
    fontFamily: "Mukta, Noto Sans Devanagari, Segoe UI, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  body-secondary:
    fontFamily: "Mukta, Noto Sans Devanagari, Segoe UI, system-ui, sans-serif"
    fontSize: "0.9rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Mukta, Noto Sans Devanagari, Segoe UI, system-ui, sans-serif"
    fontSize: "0.8rem"
    fontWeight: 700
    lineHeight: 1.5
    letterSpacing: "0.08em"
rounded:
  xs: "4px"
  md: "6px"
  lg: "8px"
  device: "46px"
  full: "50%"
spacing:
  grid: "24px"
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "18px"
  xl: "22px"
  gutter: "48px"
components:
  button-end:
    backgroundColor: "{colors.kaavi}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "12px 22px"
    typography: "{typography.body}"
  button-end-hover:
    backgroundColor: "{colors.kaavi-deep}"
  button-tool:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.soot}"
    rounded: "{rounded.md}"
    padding: "6px 14px"
  button-tool-primary:
    backgroundColor: "{colors.kaavi}"
    textColor: "{colors.kaavi-ink}"
    rounded: "{rounded.md}"
    padding: "6px 14px"
  button-rail:
    backgroundColor: "transparent"
    textColor: "{colors.kaavi-ink}"
    rounded: "{rounded.md}"
    padding: "4px 12px"
  button-rail-solid:
    backgroundColor: "{colors.kaavi-ink}"
    textColor: "{colors.kaavi}"
    rounded: "{rounded.md}"
    padding: "4px 12px"
  input-text:
    backgroundColor: "#ffffff"
    textColor: "{colors.soot}"
    rounded: "{rounded.md}"
    padding: "9px 12px"
  panel:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.soot}"
    rounded: "{rounded.md}"
    padding: "18px 20px"
  card-tool:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.soot}"
    rounded: "{rounded.lg}"
    padding: "18px 20px"
  rail:
    backgroundColor: "{colors.kaavi}"
    textColor: "{colors.kaavi-ink}"
    padding: "28px 22px 22px"
    width: "300px"
  nav-switch-active:
    backgroundColor: "{colors.kaavi}"
    textColor: "{colors.kaavi-ink}"
    rounded: "{rounded.md}"
    padding: "6px 16px"
  mic-button:
    backgroundColor: "{colors.kaavi}"
    textColor: "{colors.kaavi-ink}"
    rounded: "{rounded.full}"
    size: "128px"
  mic-button-listening:
    backgroundColor: "{colors.indigo}"
---

# Design System: Voice Intake

## Overview

**Creative North Star: "Kolam at the Threshold"**

A kolam is drawn on the doorstep in the morning and swept away by evening. This system treats the doctor's brief the same way: drawn for one visit, on a lime-washed ground marked with a faint pulli dot grid, and gone after the consultation. Every status the doctor reads is a dot on that grid, and the patient's only screen is one unbroken kolam line that the app's voice draws and her voice makes ripple.

The material is domestic and Indian, not clinical: a red-oxide kaavi rail (the colour of a painted threshold), cool lime-wash for the work ground, soot ink for text, turmeric reserved for the one thing the doctor must confirm, indigo for links, focus and her voice. Surfaces are flat paper on the wash, separated by hairline rules; depth is one soft lift. Density is set for an OPD monitor read at arm's length in one scan: a 40px chief complaint, 16px body, generous line height.

The system refuses the white-card-plus-teal-pill EHR dashboard. Status is never a coloured pill or badge; it is a dot whose fill, ring and diameter carry the meaning.

**Key Characteristics:**
- Red-oxide shell, lime-wash ground with a 24px pulli dot grid, soot ink.
- A four-state dot vocabulary for all status; dot diameter encodes confidence.
- One family (Mukta, self-hosted, Latin and Devanagari) across every role.
- Square-ish 6px corners, 1px hairline rules, one soft lift.
- The patient surface has no words: a kolam line and one round button.

## Colors

An earthen threshold palette: one strong red-oxide, a cool lime-wash neutral family, soot ink, and two small, purposeful accents (turmeric, indigo).

### Primary
- **Red-Oxide Kaavi** (kaavi): the shell. The 300px doctor rail, the active nav tab, the demo clock card, the End consultation button, the patient mic at rest, the "Patient-reported summary" banner text and the chief-complaint facts line. Also the kolam line the app's voice draws.
- **Deep Kaavi** (kaavi-deep): hover and pressed state of every kaavi surface; the selected appointment on the rail; the mic while the app speaks.
- **Kaavi Ink** (kaavi-ink): text and solid buttons on kaavi. Secondary rail text uses **Muted Kaavi Ink** (kaavi-muted-ink, 6.1:1 on kaavi).

### Secondary
- **Turmeric** (turmeric): the Confirm mark, a 3px ring dot. Also the focus ring on dark grounds (kaavi rail, soot nav, demo clock card, the mic), where indigo would vanish. **Turmeric Ink** (turmeric-ink) is the text colour of the "Confirm" word; **Turmeric Wash** (turmeric-bg) is text selection and the demo caption note row.

### Tertiary
- **Indigo** (indigo): text links, focus ring on light grounds, and her voice: the mic while listening and the kolam line while it traces her speech; her caption speaker label.

### Neutral
- **Lime-Wash** (lime): the page and work ground, carrying the pulli grid. Text blocks sitting on the grid get a lime backing so dots never cross letters.
- **Lime-Wash Deep** (lime-2): row dividers inside the checklist, tables and captions; disabled-control fill.
- **Paper** (paper): panels, tool cards and the walkthrough dialog.
- **Soot** (soot): body text, the filled "covered" dot, the nav bar, the phone bezel.
- **Soft Soot** (soot-2): secondary text, panel labels, legends (8.0:1 on lime).
- **Pulli** (pulli): the background dot grid only. Decorative, never a status.
- **Bare Pulli** (pulli-bare): the "not asked" grid point and disabled text.
- **Hairline** (rule): panel and card borders. **Control Border** (control-border): button and input strokes in the tool surfaces.
- **Urgent** (urgent, on urgent-bg): the urgent banner and destructive demo buttons only.

### Named Rules
**The Turmeric Means Confirm Rule.** On a light ground, turmeric appears only on the Confirm mark and the word "Confirm". On dark grounds it is also the focus ring. It never decorates, never fills a button, never marks a heading.

**The Two Voices Rule.** Kaavi is the app's voice, indigo is hers. The mic and the kolam line switch between them; do not use either colour for the other speaker.

## Typography

**Display Font:** Mukta (with Noto Sans Devanagari, Segoe UI, system-ui)
**Body Font:** Mukta
**Label/Mono Font:** Mukta, with tabular numerals for times

**Character:** One humanist Indic-Latin family carries everything, so Hindi and English phrases in her words sit on one baseline. Weight, not a second face, makes the hierarchy.

### Hierarchy
- **Display** (600, 2.5rem, 1.12, -0.02em): the chief complaint line only, max 24ch, balanced wrap; 2rem below 860px. The demo clock reuses this voice at 3rem/700.
- **Numeral** (600, 1.75rem, 1, tabular): the rail clock; appointment times are 700 at 1.05rem, tabular.
- **Headline** (700, 1.5rem, -0.01em): the rail doctor name, the demo title (1.6rem), the quiet-state heading (600, 1.6rem), the walkthrough heading (1.4rem).
- **Title** (500, 1.35rem): the chief-complaint facts line in kaavi under the display line.
- **Body** (400, 1rem, 1.5): everything readable. The summary paragraph is 1.05rem/1.55, max 68ch.
- **Body secondary** (400, 0.9rem): patient line, language, footer meta, demo notes.
- **Label** (700, 0.8rem, 0.08em, uppercase): panel headings ("In her words", "Still to ask", "History"), table headers (0.78rem, 0.06em) and caption speaker labels (0.72rem). Each labels the content directly beneath it; none sits above a larger headline.

### Named Rules
**The One Family Rule.** Mukta in every role, self-hosted at 400/500/600/700 Latin and 400/600 Devanagari. No display face, no mono face.

**The Tabular Time Rule.** Every clock, slot time and table of times uses tabular numerals.

## Layout

The doctor view is a two-column grid: a fixed 300px kaavi rail and a fluid work area (32px 48px 40px padding) whose brief caps at 1120px. The work area carries the pulli grid: 1.1px dots on a 24px lattice, offset 12px. The brief is a vertical stack at an 18px gap: banner and language line, optional urgent banner, patient line, chief complaint, tip, two panels (1.35fr : 1fr, 20px gap), then the history checklist set in CSS columns (2 x min 380px, 36px gap). The footer with End consultation is sticky at the bottom, fading from transparent into lime over 18px.

The patient view centres a 320 x 640 phone beside a 300 to 520px demo-aids column (40px gap). The demo panel is a 1080px page with a 1.5fr : 1fr card grid at an 18px gap.

Spacing is a loose 4px-based rhythm: 4, 6, 8, 10, 12, 14, 18, 20, 22 for internal gaps and padding, with 24px as the background lattice and 48px as the desktop work gutter.

Below 860px (doctor) and 820px (patient, demo) every grid collapses to one column. The rail becomes a horizontal band of appointment tiles (auto-fit, min 96px), the rail thread and nodes disappear, the work gutter drops to 16px, and the footer stops being sticky.

## Elevation & Depth

Flat by default: depth comes from paper on lime-wash and 1px hairlines, not shadows. The shipped build uses four shadow roles, each tied to one object; the direction asked for "one soft lift" and the build kept that as the surface default, adding a press cue on End, a modal shadow, and the physical phone mock.

### Shadow Vocabulary
- **Soft lift** (`box-shadow: 0 1px 2px rgb(36 32 31 / 0.05)`): every panel and tool card. The only shadow a new surface gets by default.
- **Action lift** (`box-shadow: 0 2px 6px rgb(94 34 25 / 0.25)`): End consultation only.
- **Dialog** (`box-shadow: 0 18px 40px rgb(36 32 31 / 0.3)`, over a `rgb(36 32 31 / 0.5)` scrim): the first-use walkthrough.
- **Device** (`box-shadow: 0 24px 48px rgb(36 32 31 / 0.22), 0 2px 6px rgb(36 32 31 / 0.18)`; mic `0 10px 22px rgb(94 34 25 / 0.32)`): the patient phone mock and its button, which are drawn as a physical object.

### Named Rules
**The Paper On Wash Rule.** A new container is paper on lime with a hairline and the soft lift. Anything heavier must be a dialog or a physical device.

## Shapes

Square-ish and quiet. Controls, panels, banners and rail picks use a 6px radius; standalone tool cards and the walkthrough dialog use 8px; inline code chips 4px. The only round forms are meaningful: status dots, rail nodes, the mic button, and the kolam itself. Borders are 1px hairlines (1.5px for the urgent banner). The phone mock is the single exception at a 46px radius with an 11px soot bezel.

### The Pulli Dot Status System (signature)
Every status is a dot, sized and filled by meaning:
- **Covered**: filled soot dot.
- **Did not share**: 2px soot ring.
- **Not asked**: a bare 5px grid point in bare pulli, the same size as the background lattice reads.
- **Confirm**: a 3px turmeric ring, always paired with the word "Confirm" in turmeric ink.
- **Confidence is diameter**: High-confidence terms 13px, Medium 9px; Low becomes the 13px Confirm ring. Checklist and legend dots are 11px.

On the rail, the day is one 2px thread of nodes (14px): open intake is filled kaavi ink, locked is a kaavi-ink ring, done is a pale disc, none is a shrunken pale point.

### Named Rules
**The Dot Not Pill Rule.** Status is a dot plus a word, never a coloured pill, badge or tinted row. Every dot that carries meaning has an accessible label or visible text beside it.

## Components

### Buttons
Plain and tactile, with fills reserved for the one action that matters on each surface.
- **Shape:** 6px corners.
- **End consultation (primary):** kaavi fill, white 700 text, 12px 22px, action lift; hover to deep kaavi (0.15s ease-out). Sticky at the bottom right of the brief on desktop, in a paper footer band with a top hairline and soft lift; static on narrow screens.
- **Tool button:** paper fill, soot text, 1px control border, 6px 14px at 0.92rem; hover shifts the border to kaavi. The submit variant is a kaavi fill with kaavi-ink text. Disabled is bare-pulli text on a hairline. Warn variant is urgent text and border, urgent-bg on hover.
- **Rail button:** transparent with a 50% kaavi-ink border, 4px 12px; the solid variant is a kaavi-ink fill with kaavi text ("Open brief").
- **Link:** unstyled button in indigo, underlined with a 3px offset.
- **Focus:** 2px indigo outline, 2px offset on light grounds; 2px turmeric on dark grounds; 4px turmeric at 5px offset on the mic.

### Cards / Containers
- **Corner Style:** 6px for brief panels, 8px for demo and aids cards.
- **Background:** paper, on lime.
- **Shadow Strategy:** soft lift only (see Elevation).
- **Border:** 1px hairline.
- **Internal Padding:** 18px 20px; 12px internal gap.
- **Clock card variant:** kaavi fill and border, kaavi-ink text, 3rem tabular clock, jump buttons as kaavi-ink outlines that invert when selected.

### Inputs / Fields
- **Style:** white field, 1px control border, 6px corners, 9px 12px, soot text, soft-soot placeholder.
- **Focus:** 2px indigo outline.
- **Disabled:** lime fill. Checkboxes and radios take kaavi as accent colour. On kaavi, a date-time field uses deep kaavi fill with a dark colour scheme.

### Navigation
The view switch is a soot bar (8px padding, 4px gaps). Tabs are 500-weight muted light text (#d9d3cf), 6px 16px, 6px corners; hover goes white; the current tab is a kaavi fill with kaavi-ink text; focus is a turmeric ring.

### Urgent Banner
Urgent-bg fill, urgent text and 1.5px border, 6px corners, 10px 14px, 600 weight, with an inline 20px outlined warning triangle in currentColor.

### Appointment Rail
The day as a timeline: a 2px translucent kaavi-ink thread with a 14px node per slot, then a pick row (48px time column, name in 600, status and intake state below). Hover darkens with a 10% black overlay; the current slot is deep kaavi. An open intake is underlined white 700 text.

### Kolam Voice Line (patient, signature)
A closed sikku kolam drawn on a canvas: a pulli grid of 3px dots (idle grey #a9b0a5, soot when active) with one unbroken line weaving diagonally between them, never touching a dot. Idle: the whole line faint (kaavi at 16%, 2px). App speaking: the faint line plus a 3.5px kaavi stroke drawing itself on once over 4s from the moment the app starts speaking, then held complete (while thinking: a muted kaavi #8b6b62 stroke redraws on a 14s loop). Listening: the whole line in indigo at 3px, rippling perpendicular to itself with an amplitude that follows her smoothed loudness. Reduced motion shows the completed line without drawing or ripple.

### Mic Button (patient)
A 128px kaavi disc with a 52px inline SVG mic (48px pause bars while active). States: speaking, deep kaavi with a 1.8s breathe (scale 1.035); listening, indigo with a 1.8s expanding indigo ring; thinking, muted indigo #59658a; paused, warm grey #6e6763 with no shadow. Press scales to 0.96. Reduced motion stops breathe and ring.

### Care, prescription and pharmacy
- **Care screen:** one column, 1.1rem type, paper cards. Each medicine: the reason first and largest, `1-0-1` in tabular figures, three slot tiles (sunrise, sun, moon; solid border when taken, dashed when not), a plate-and-pill picture for food (kaavi when before food), a full-width Listen button. Never rely on colour alone.
- **Added later:** an indigo dot with the word "New" (her voice is indigo), and an indigo-bordered block above the brief.
- **Unread prescription field:** the turmeric "Confirm" word.
- **Pharmacy counter:** large prescribed / sold / left numerals, kaavi for Record sale only.

## Do's and Don'ts

### Do:
- **Do** show every status as a dot from the four-state vocabulary, with its word or accessible label beside it.
- **Do** encode term confidence as dot diameter (13px high, 9px medium; low becomes the Confirm ring).
- **Do** back any text sitting on the pulli grid with lime so dots never cross letters.
- **Do** keep turmeric to the Confirm mark and word on light grounds, and use it as the focus ring on kaavi and soot.
- **Do** use kaavi for the app's voice and indigo for hers, on the mic and the kolam line alike.
- **Do** repeat the root tokens in each view's own CSS file: the repo allows one stylesheet per view folder and no shared stylesheet, and `web/index.html` is frozen, so the page frame (body, view switch, `:root` custom properties) is restyled from `doctor.css` and the patient and demo files carry the same hex values literally.
- **Do** use tabular numerals for every time.
- **Do** honour reduced motion: no transitions in the doctor view, no breathe or ring on the mic, a static kolam on the phone.

### Don't:
- **Don't** use coloured pills, badges or tinted status rows; that is the EHR dashboard this world refuses.
- **Don't** use turmeric as a fill, highlight or decoration.
- **Don't** add text, labels or captions to the patient phone screen (the Care screen is separate and does carry words).
- **Don't** introduce a second typeface or system display font.
- **Don't** give a container more than the soft lift unless it is a dialog or the phone mock.
- **Don't** show that anything was removed from the brief.
