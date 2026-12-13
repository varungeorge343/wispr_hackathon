# Phone line setup, step by step

This connects a real phone call (button phone or any phone) to the app running on your laptop.

```
your phone → ExoPhone → Exotel flow (Voicebot applet) → tunnel → your laptop, port 3000 → Sarvam
```

Allow about 30 minutes. Do the parts in order; each one ends with a check.

---

## What you have to fill in

| What | Where it goes | Where you get it |
|---|---|---|
| `SARVAM_API_KEY` | `.env` | [dashboard.sarvam.ai](https://dashboard.sarvam.ai) → API keys. **Already filled.** |
| `PHONE_STREAM_SECRET` | `.env`, and the Exotel applet URL | You make it up (Part 1). Exotel does not give it to you. |
| `PHONE_PATIENT_NUMBER` | `.env` | The number of the phone you will call **from**. |
| Tunnel address | the Exotel applet URL | Printed by `cloudflared` (Part 3). |
| ExoPhone | you dial it | [my.exotel.com](https://my.exotel.com) → **ExoPhones** in the left menu. |

You do **not** need the Exotel API key, API token or Account SID. The app never calls Exotel; Exotel calls the app.

---

## Part 1: Fill in `.env`

The file is `.env` in the project folder. It is not committed to git.

**1.1** Make the secret and add it (run this once, from the project folder):

```bash
printf '\nPHONE_STREAM_SECRET=%s\n' "$(openssl rand -hex 16)" >> .env
```

**1.2** Open `.env` in your editor and add your phone number on its own line:

```
PHONE_PATIENT_NUMBER=9876543210
```

- Use the number of the phone you will call from, **not** the ExoPhone.
- Ten digits is enough. `+91` or a leading `0` is fine too: only the last ten digits are compared.

**1.3** The file should now have these three names, each with a value:

```bash
grep -oE '^(SARVAM_API_KEY|PHONE_STREAM_SECRET|PHONE_PATIENT_NUMBER)=.' .env | cut -d= -f1
```

**Check:** all three names are printed, once each. If one is printed twice, delete the older line.

---

## Part 2: Practise on the laptop, without a phone

**2.1** Terminal 1, start the app:

```bash
npm run dev
```

**Check:** it prints `Intake app running on http://localhost:3000` and `AI mode: on`.

**2.2** Terminal 2, start the pretend phone:

```bash
node --import tsx server/phone/simulate.ts
```

**Check:** it prints `Connected.` and you hear the menu, in Hindi.

**2.3** Type each of these, pressing Enter. The call opens on the Hindi menu:

| You type | What happens |
|---|---|
| `बताना` | It asks if you are alone |
| `हाँ` | It asks what is troubling you |
| `तीन हफ़्ते से नीचे सफ़ेद पानी आ रहा है, बहुत खुजली भी है` | It asks a follow-up |
| `नहीं` (repeat for each further question) | It reads your summary and asks whether to send |
| `हाँ` | "Sent", then the menu |
| `समय` | Appointment time |
| `दवाई` | Medicines (none yet) |
| `बस` | Goodbye, the line closes |

If typing Hindi is awkward, keys do the same: `1` (tell), `1` (yes), then type the problem, `#`, and `1` to send.

---

## Part 3: Make your laptop reachable (tunnel)

Exotel cannot reach `localhost`, so a tunnel gives your laptop a public address.

**3.1** Install it once:

```bash
sudo pacman -S cloudflared
```

**3.2** Keep the app running in terminal 1. In terminal 2:

```bash
cloudflared tunnel --url http://localhost:3000
```

**3.3** It prints a line like `https://some-random-words.trycloudflare.com`. The part **after** `https://` is your **tunnel address**. Copy it.

> The address changes every time you restart `cloudflared`. When it changes, update the Exotel applet (Part 4).

**3.4** Check the password works through the tunnel. In terminal 3, from the project folder, replace `TUNNEL_ADDRESS`:

```bash
curl -i --http1.1 --max-time 5 \
  -u "phone:$(grep '^PHONE_STREAM_SECRET=' .env | cut -d= -f2)" \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
  https://TUNNEL_ADDRESS/api/phone/stream
```

**Check:** the first line says `101 Switching Protocols`. It then waits 5 seconds and reports a timeout, which is expected.

---

## Part 4: Set up Exotel

Log in at [my.exotel.com](https://my.exotel.com). Exotel moves menu items now and then, so names may differ slightly.

### 4.1 Check your account

- **Trial account:** it lasts 7 days from activation, and calls stop when it expires. Whitelist your phone under **Settings → Whitelist Numbers** (enter it with `+91`, then the OTP).
- **Voicebot applet:** you should see it among the applets when editing a flow (4.2). If it is missing, email `hello@exotel.com` and ask them to enable **AgentStream / Voicebot** for your account.

### 4.2 Make the flow

1. Open **App Bazaar → Installed Apps**.
2. Click **Create App** and name it `ShanthamAI phone`.
3. Drag the **Voicebot** applet into the flow. Use **Voicebot**, not **Stream**: Stream cannot speak back.
4. In its **URL** field, paste this, with your two values filled in:

   ```
   wss://phone:YOUR_SECRET@TUNNEL_ADDRESS/api/phone/stream
   ```

   | Part | Fill with |
   |---|---|
   | `wss://` | keep as it is (not `https://`) |
   | `phone` | keep as it is |
   | `YOUR_SECRET` | the value after `PHONE_STREAM_SECRET=` in `.env` |
   | `TUNNEL_ADDRESS` | from step 3.3, without `https://` |
   | `/api/phone/stream` | keep as it is |

   Example: `wss://phone:3f9a…c21@calm-river-sunset.trycloudflare.com/api/phone/stream`

5. Leave **Record** switched **off**. Recording would keep her health details at Exotel.
6. Drag a **Hangup** applet as the next step after Voicebot.
7. **Save**.

### 4.3 Connect your number to the flow

1. Open **ExoPhones** in the left menu.
2. Click your ExoPhone.
3. Under **Incoming Call Flow**, choose `ShanthamAI phone`.
4. **Save**.

---

## Part 5: Make the call

Keep both terminals open (app and tunnel). Watch terminal 1 and call the ExoPhone from your number.

**Check:** terminal 1 shows

```
Phone call connected
Phone audio: ..., 8000 Hz
```

and you hear: "अपनी तकलीफ़ बताने के लिए, बताना बोलिए…"

Then speak what you typed in Part 2. You may answer over the menu or a question, and it stops. The greeting, privacy and consent lines play in full: answer after them. Use the handset, not the speakerphone, or the app may hear its own voice and cut itself off.

### See it on the doctor's side

While `PHONE_STREAM_SECRET` is set, every browser shares one demo, so that what she says on a call reaches the doctor screen. Without it, each browser has its own demo.


On the laptop, open these (password `demo`):

1. `http://localhost:5173/doctor`: Sunita shows "Intake ready, unlocks 4:20".
2. `http://localhost:5173/demo`: set the clock to 4:21.
3. Doctor page: open Sunita's brief. Write a prescription and save it.
4. Call again and say `दवाई`: you hear the medicines.

The app uses demo dates, so the call says 30 November. Restarting the app clears everything.

---

## If something goes wrong

| What you see | Cause | Fix |
|---|---|---|
| Call does not connect to anything | ExoPhone not linked to the flow, or trial expired | Part 4.3; check the trial under Billing |
| Silence, and terminal 1 shows nothing | Exotel did not get in | Old tunnel address, wrong secret, or `https://` instead of `wss://`. Run step 3.4 |
| "This number is not registered" | Caller number does not match | Fix `PHONE_PATIENT_NUMBER`, restart the app |
| `Phone call closed: ... 8000 Hz` | Applet sends another audio rate | Add `?sample-rate=8000` to the end of the applet URL |
| Call connects, then ends at once | Sarvam refused | Check the key and the credits on the Sarvam dashboard |
| "Sorry, I am having trouble hearing" | Sarvam down, or the 600-listen daily limit | Restart the app to reset the limit |
| It went quiet and waits | Long silence, "ruko" or "not alone" | Press any key |
| It does not understand a word | Short words can be misheard | Say it again, or press the key |

Keys, if speech fails: menu `1` tell, `2` time, `3` medicines, `9` again. In the intake `1` yes, `2` no, `#` finished, `*` repeat.

**Not yet tried on a real Exotel call:** that Exotel accepts the password inside the URL, that the call hangs up when the app closes it, and the audio rate. If Exotel refuses the URL, that is the first thing to report.

---

## When you finish testing

Stop `cloudflared` (Ctrl+C). While it runs, anyone with the address can open the whole app, which has no real login.

When asking for help, send what terminal 1 shows. Never send your secret, your keys or your phone number.
