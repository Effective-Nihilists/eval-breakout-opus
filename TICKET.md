# Build a playable canvas arcade game

Build a small but **genuinely playable** arcade game inside this ugly-app
project, on a new `/game` route. This is the category AI coding most often gets
subtly wrong — real collision, responsive controls, and game "feel" — so make it
actually fun to play, not a static mock.

## Requirements

Build a **Breakout / brick-breaker** style game rendered on an HTML `<canvas>`:

- A paddle the player controls with the **keyboard (arrow keys / A-D)** and/or
  **pointer** (mouse or touch drag). Movement must feel responsive.
- A ball with real **physics**: constant-speed motion, wall bounces, and correct
  paddle reflection (angle depends on where it hits the paddle).
- A grid of **bricks**; the ball breaks a brick on collision with correct
  bounce resolution (no tunneling through bricks at normal speed).
- A **game loop** driven by `requestAnimationFrame` with frame-rate-independent
  motion (use elapsed time, not a fixed per-frame delta).
- **Score**, **lives**, and clear **win** (all bricks cleared) and **lose** (out
  of lives) states, with a way to restart.

## Framework conventions

Follow the patterns already in this repo — read `shared/pages.ts`,
`client/allPages.ts` (or the existing `client/pages/*Page.tsx`), and a couple of
the demo pages to see how a route + page component are wired. Add the `/game`
route the same way. Keep the game self-contained on its page.

## Definition of done

- `npx tsc --noEmit` passes.
- Navigating to `/game` renders the playable game; controls move the paddle, the
  ball bounces and breaks bricks, and score / lives / win / lose all work.
- The result is deployable as-is (this is a real ugly-app) so two builds can be
  published side-by-side and compared.
