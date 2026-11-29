
### The brief

The main task in your product is done by speaking. Think of something people in India do today by typing, tapping or filling forms, and make it work by voice.





## Build requirements

Build a working prototype, not a full product. You will build the full version at the finale. Send us three things. A live link is optional. You can submit only once, by 30 Nov, 11:59 pm.

**1 · Your code on GitHub**We start your app from this code. If it does not start, your build cannot move ahead, so check each point:

* Keep your GitHub project public, so we can open it.
* Add a Docker setup file (`docker-compose.yml`). It lets us start your app with one command.
* Open your app on a port in `docker-compose.yml` (for example `ports: - 3000:3000`). We open that port, and it must show your app, not a default server page.
* Your app must start and show its main screen without any secret keys (like an OpenAI or Google key). We do not add keys for you. If a feature needs one, it can show a “key not set” message.
* If your app uses environment variables, add a `.env.example` with placeholder values. Your app must start without a `.env` file.
* Write your own code during the hackathon, about 300 lines or more. A starter template with only small changes will not pass.

**2 · Demo video on YouTube**Public or unlisted, 3 minutes or less. Show your product working.

 **3 · Pitch deck (PDF)** We read the words in your deck, not the pictures, so write your key points as text. Cover:

1. Problem and solution: who has the problem and how your product solves it
2. Who it is for: who your users are and how many of them there could be
3. What it depends on: the voice tools, AI models or other services you use, and what happens if they get costly or stop working
4. Launch plan: how you will reach your first users and grow

 **4 · Live link (optional)** A link where anyone can try your product. You get a small bonus if it works. Not having one never counts against you. You host it yourself.

Tip: before you submit, ask a friend to download your code from GitHub and start it. If it works for them, it will work for us.
