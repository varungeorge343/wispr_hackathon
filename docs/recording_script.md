# Screen recording script

Record the screen and the sound only. Add the voiceover, subtitles and title cards while editing ([video_script.md](video_script.md) has the voiceover lines). Final video: **3 minutes at most**.

## 1. Set up (5 minutes)

1. In the project folder run `docker compose up -d --force-recreate` (this starts it **with** your key).
2. Open **two Chrome windows side by side**:
   - Left: http://localhost:3000/#patient
   - Right: http://localhost:3000/#doctor
3. Press **Ctrl+Shift+R** in both.
4. In the right window open **Demo panel**. The privacy audit must say **AI mode**. Click **Reset demo**, then go back to **Doctor**.
5. Wear **earphones** for the app's voice, but keep the **laptop microphone** as the input. This stops the app hearing itself.
6. Close other apps and silence notifications.

**Recorder (Windows):** press **Win + Shift + R**, drag over both windows, and turn on **microphone** and **system audio** before pressing Start. Cut the **Demo helper** out of the frame (its lines differ from yours). If you see no audio buttons, use OBS Studio.

**Test first:** record 10 seconds, tap the mic, answer once, stop. Check you can hear **both** your voice and the app's. Then **Reset demo** again.

## 2. How to speak

- Wait until the app **finishes speaking**, a soft sound plays and the button turns **blue**. Then talk.
- Speak clearly at normal speed. A short wait before the app replies is normal; cut it later.
- If a take goes wrong: **Reset demo**, reload the left window, start again.

## 3. Clip A: the conversation (left window)

| # | App asks | You say or do |
|---|---|---|
| 0 | *(start recording)* | Tap the mic button |
| 1 | Are you alone? | **हाँ** |
| 2 | What is troubling you? | **मुझे तीन दिन से पेट में बहुत दर्द हो रहा है, और नीचे सफ़ेद पानी भी आ रहा है** — wait 3 seconds — **and I am having some headache. I cannot sleep for the last three days.** |
| 3 | *(you have finished)* | **बस** |
| 4 | Colour and smell of the discharge? | **पानी पीला सा है, and there is no bad smell** |
| 5 | *(you have finished)* | **बस** |
| 6 | Anything more? | **बढ़ रहा है, I took a paracetamol tablet** |
| 7 | *(you have finished)* | **बस** |
| 8 | Reads the summary. Shall I send it? | **नहीं** |
| 9 | What should I change? | **अब कम हो रहा है** |
| 10 | Reads the new summary. Shall I send it? | **हाँ, भेज दो** |
| 11 | Sent | Wait 2 seconds. Keep recording |

If the app asks **"और कुछ?"** at any point where you meant to say बस, just say **बस**.

**Check the first summary (step 8).** It should mention पेट में दर्द, पानी, सिर दर्द, नींद, "बढ़ रहा है", the paracetamol tablet, पीला, and "बदबू नहीं है". **Retake** if something is missing or something you did not say appears.

**The corrected summary (step 10)** should now say **कम हो रहा है**.

## 4. Clip B: what the doctor sees (right window, same recording)

| # | Do this | Pause on |
|---|---|---|
| 1 | **Doctor** tab. If a pop-up appears, click **Got it** | The badge **"Intake ready, unlocks 4:20"** (2 s) |
| 2 | **Demo panel** → clock **4:21** | — |
| 3 | **Doctor** tab → **Open intake** | The headline and **3 days · Severe · Getting better** (4 s) |
| 4 | Move the mouse slowly over **Her words → clinical meaning** and **Confirm and ask** | Each panel (3 s) |
| 5 | Scroll down to **History** | The table (3 s) |
| 6 | Click **Copy note for record** | The "Copied" message |
| 7 | Click **Yes** beside Helpful? | — |
| 8 | Click **End consultation** | The brief disappearing |
| 9 | **Demo panel** → scroll to **Privacy audit** | The events, ending in **hard deleted** (3 s) |
| 10 | Stop recording | |

**Doctor should read:** For 3 days: abdominal pain (severe), vaginal discharge, headache and insomnia (AI). Getting better. Treatment tried: Took a paracetamol tablet (AI). Discharge is yellowish. No foul smell.

## 5. Clip C: privacy pause (record separately)

Recording it apart protects Clip A: if the second person is not detected, their words enter the intake.

1. **Reset demo**, reload the left window, start recording.
2. Tap the mic and say **हाँ**.
3. Speak for at least 5 seconds so it learns your voice: **मुझे तीन दिन से पेट में बहुत दर्द हो रहा है और नीचे सफ़ेद पानी भी आ रहा है**.
4. Stay silent. A second person with a clearly different voice talks near the laptop for 3 to 4 seconds.
5. The app should pause. Wait 2 seconds, tap the button, and let it resume. Stop recording.

Try it at most three times. If it never pauses, **leave this clip out** and do not mention voice detection in the voiceover.

## 6. Clip D: another language (only if time is left)

**Reset demo**, then at "What is troubling you?" say **எனக்கு மூன்று நாட்களாக வயிற்று வலி இருக்கிறது, and I cannot sleep** (or a Bengali or Marathi sentence). Stop after the app replies in that language.

## 7. Edit to fit 3 minutes

Times are estimates.

| Part | Length |
|---|---|
| Title card and problem (voiceover) | 15 s |
| Clip A, steps 0 to 7 | 65 s |
| Clip C, privacy pause | 12 s |
| Clip A, steps 8 to 11 | 38 s |
| Clip B, doctor and deletion | 32 s |
| Closing card | 8 s |
| **Total** | **2 min 50 s** |

- Cut the silent gaps first.
- The summary is long and read twice: play the **second** one at 1.5x, or cut to "कम हो रहा है" and the consent question.
- Add **English subtitles**, since the patient screen shows no text.
- The closing card must say the video uses an **optional API key**, and that `docker compose up` without it runs on browser speech and rules.
- Upload to YouTube as **Public** or **Unlisted**, and open the link in a private window.
