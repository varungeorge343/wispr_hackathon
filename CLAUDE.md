# Rules for this repo

**Read `AGENTS.md` first.** It has how to run and test the app, the layout, the hard rules and the design system. This file adds only the ownership split.

## Who you are helping

The repo now has one owner, who works on both halves. Edit any file, but keep the ownership split below in commit messages (`A:` / `B:`), so the history stays readable if a second developer joins. If the user says they are Dev A or Dev B, edit only that developer's files, and describe changes needed in the other developer's files instead of making them.

## File ownership

```
package.json, package-lock.json, tsconfig.json, vite.config.ts   frozen after setup
shared/types.ts, seed.ts, mockBrief.json      CONTRACT (change deliberately, own commit)
Dockerfile, docker-compose.yml, .dockerignore, .env.example      A
.gitignore, .gitattributes, CLAUDE.md, AGENTS.md                 A
engine/**                                     A
web/src/patient/**                            A
web/index.html, web/src/main.tsx              frozen after setup
web/src/App.tsx                                only to add a view
web/src/care/**                                A
web/src/pharmacist/**                          B
web/src/doctor/**                             B
web/src/demo/**                               B
server/index.ts                               only to mount a router or the phone socket
server/routes/care.ts                         A
server/routes/pharmacy.ts                     B
server/phone/**                               A
server/store.ts                               B
server/routes/intake.ts, doctor.ts, demo.ts   B
README.md, docs/**, PRODUCT.md, DESIGN.md     B
```

Each view folder keeps its own CSS file. There is no shared stylesheet.

## Commands

- `npm run dev`: web on http://localhost:5173, API on port 3000
- `npm run check`: typecheck, tests, build. Must pass before every push.
- `docker compose up --build`: the app as judges run it, on http://localhost:3000

The app must start with no keys and no `.env` file. Never log request bodies.

## Commit and push

Push straight to `main`, only when the user asks.

```bash
git status                 # check what changed
git add <paths>            # group by owner: A paths in an A: commit, B paths in a B: commit
git commit -m "A: add invitation builder"
git pull                   # rebase onto anything new (pull.rebase is true)
npm run check
git push
```

| Problem | Do this |
|---|---|
| Push rejected | `git pull`, `npm run check`, `git push` |
| Check fails | Fix, commit, then push. Never push a failing check |
| Conflict you don't understand | `git rebase --abort` and ask the user |
| Need a new package | Ask first. Commit `package.json` + lock alone |
| Need a contract change | One commit with only `shared/` |

**Never:** `git push --force`, commit `.env` or `node_modules`, push code that fails `npm run check`.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
