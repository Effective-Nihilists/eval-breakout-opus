# l5-build-canvas-game

A Level 5 (real-world agentic) eval task from
[ugly-code](https://github.com/Effective-Nihilists/ugly-code). The `main` branch
is a standard [ugly-app](https://github.com/Effective-Nihilists/ugly-app)
scaffold — the starting state the agent sees on turn 0. The task is to build a
**genuinely playable canvas arcade game** (Breakout-style) on a new `/game`
route. See [TICKET.md](./TICKET.md).

**Kind:** `feature` · **Level:** 5 · **Tags:** `ugly-app`, `full-stack`, `game`, `canvas`, `taste`, `boss`

This is the ladder's flagship **publish-and-compare** task: the output is a real,
deployable ugly-app, so two models' builds can be deployed side-by-side and a
human can immediately tell which game is better. Grading is by an LLM judge on
completeness, correctness of the hard parts (collision / physics / controls),
and polish / "feel"; the app must also `tsc --noEmit` cleanly.
