# Rules for this repo

Two developers build in this repo at the same time. The full plan is in `context/build_plan.md`.

**Before editing anything, ask which developer you are helping (Dev A or Dev B) if you have not been told. Edit only that developer's files.** If a change is needed in the other developer's file, describe it so the user can ask them.

## File ownership

```
package.json, package-lock.json, tsconfig.json, vite.config.ts   frozen after setup
shared/types.ts, seed.ts, mockBrief.json      CONTRACT (change only after both agree)
Dockerfile, docker-compose.yml, .dockerignore, .env.example      A
.gitignore, .gitattributes, CLAUDE.md         A
engine/**                                     A
web/src/patient/**                            A
web/index.html, web/src/main.tsx, App.tsx     frozen after setup
web/src/doctor/**                             B
web/src/demo/**                               B
server/index.ts                               frozen after setup
server/store.ts                               B
server/routes/intake.ts, doctor.ts, demo.ts   B
README.md, docs/**                            B
```

Each view folder keeps its own CSS file. There is no shared stylesheet.

## Commands

- `npm run dev`: web on http://localhost:5173, API on port 3000
- `npm run check`: typecheck, tests, build. Must pass before every push.
- `docker compose up --build`: the app as judges run it, on http://localhost:3000

The app must start with no keys and no `.env` file. Never log request bodies.

## Commit and push

Both push straight to `main`.

Once per machine:

```bash
git config pull.rebase true
git config rebase.autoStash true
npm install
```

Each time a small piece works:

```bash
git status                 # check only your files changed
git add engine web/src/patient                                  # Dev A
git add server web/src/doctor web/src/demo README.md docs       # Dev B
git commit -m "A: add invitation builder"                       # prefix A: or B:
git pull                   # brings in the other person's work
npm run check              # test the combined code
git push
```

| Problem | Do this |
|---|---|
| Push rejected | `git pull`, `npm run check`, `git push` |
| Check fails in your files | Fix, commit, then push |
| Check fails in their files | Do not push. Message them |
| Conflict in your file | Fix it, `git add <file>`, `git rebase --continue` |
| Conflict you don't understand | `git rebase --abort`, fix it together |
| Need a new package | Tell the other person. `npm install <name>`, commit `package.json` + lock alone, push at once |
| Lockfile conflict | Fix `package.json`, `npm install`, `git add package.json package-lock.json`, `git rebase --continue` |
| Need a contract change | Agree first. One commit with only `shared/`, push at once, other pulls |

**Never:** `git push --force`, commit `.env` or `node_modules`, edit the other person's files, push code that fails `npm run check`.
