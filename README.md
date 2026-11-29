# Private-Health Voice Intake

A voice-first pre-consultation intake prototype. Work in progress.

## Run it

```bash
docker compose up --build
```

Open http://localhost:3000. No keys and no `.env` file are needed.

## Develop

```bash
npm install
npm run dev      # web on http://localhost:5173, API on port 3000
npm run check    # typecheck, tests, build
```

The build plan is in [context/build_plan.md](context/build_plan.md).
