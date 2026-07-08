import React, { useCallback, useEffect, useRef, useState } from 'react';

// ─── Types ──────────────────────────────────────────────────────────────────

type GameState = 'ready' | 'playing' | 'paused' | 'clear' | 'over';

interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  stuck: boolean; // riding the paddle before launch
  trail: { x: number; y: number; a: number }[];
}

interface Brick {
  col: number;
  row: number;
  x: number;
  y: number;
  w: number;
  h: number;
  hp: number;
  maxHp: number;
  hue: number; // 0..360
  alive: boolean;
  hit: number; // flash timer 0..1
  drop?: PowerType | null;
}

type PowerType = 'wide' | 'multi' | 'slow' | 'life';

interface PowerUp {
  x: number;
  y: number;
  vy: number;
  type: PowerType;
  alive: boolean;
  spin: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  hue: number;
  kind: 'shard' | 'spark';
}

// ─── Config ────────────────────────────────────────────────────────────────

const LOGICAL_W = 800;
const LOGICAL_H = 1000;

const PADDLE_W_BASE = 130;
const PADDLE_W_WIDE = 220;
const PADDLE_H = 16;
const PADDLE_Y = LOGICAL_H - 90;

const BALL_R = 8;
const BALL_SPEED_BASE = 8.0;

const BRICK_COLS = 11;
const BRICK_ROWS_BASE = 6;
const BRICK_TOP = 140;
const BRICK_H = 30;
const BRICK_GAP_X = 6;
const BRICK_GAP_Y = 8;
const BRICK_SIDE_PAD = 40;

const POWER_DROP_CHANCE = 0.18;
const POWER_FALL_SPEED = 3.2;

const HUES = [318, 190, 46, 108, 268, 12];

// ─── Component ─────────────────────────────────────────────────────────────

export default function HomePage(): React.ReactElement {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const stateRef = useRef<RefState>({
    gameState: 'ready',
    score: 0,
    hiScore: loadHi(),
    lives: 3,
    level: 1,
    combo: 0,
    balls: [] as Ball[],
    paddle: {
      x: LOGICAL_W / 2,
      w: PADDLE_W_BASE,
      targetW: PADDLE_W_BASE,
      wideUntil: 0,
      hitPulse: 0,
    },
    bricks: [] as Brick[],
    powerups: [] as PowerUp[],
    particles: [] as Particle[],
    slowUntil: 0,
    shake: 0,
    t: 0,
    lastTime: 0,
    pointerX: LOGICAL_W / 2,
    canvasRect: { left: 0, top: 0, width: LOGICAL_W, height: LOGICAL_H },
    flash: 0,
    starfield: makeStarfield(120),
    grid: makeGridLines(),
    audio: null as AudioContext | null,
  });

  // React state mirrors just what the HUD needs
  const [uiScore, setUiScore] = useState(0);
  const [uiHi, setUiHi] = useState(stateRef.current.hiScore);
  const [uiLives, setUiLives] = useState(3);
  const [uiLevel, setUiLevel] = useState(1);
  const [uiState, setUiState] = useState<GameState>('ready');
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  useEffect(() => { mutedRef.current = muted; }, [muted]);

  // ─── Audio ───────────────────────────────────────────────────────────────
  const beep = useCallback((freq: number, dur: number, type: OscillatorType = 'square', gain = 0.06) => {
    if (mutedRef.current) return;
    const s = stateRef.current;
    if (!s.audio) {
      try {
        s.audio = new AudioContext();
      } catch { return; }
    }
    const ctx = s.audio;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, ctx.currentTime);
    g.gain.setValueAtTime(0, ctx.currentTime);
    g.gain.linearRampToValueAtTime(gain, ctx.currentTime + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + dur + 0.02);
  }, []);

  const chord = useCallback((freqs: number[], dur = 0.4) => {
    freqs.forEach((f, i) => setTimeout(() => { beep(f, dur, 'triangle', 0.05); }, i * 60));
  }, [beep]);

  // ─── Game logic ─────────────────────────────────────────────────────────
  const buildLevel = useCallback((level: number) => {
    const s = stateRef.current;
    s.bricks = [];
    const rows = Math.min(BRICK_ROWS_BASE + Math.floor((level - 1) / 2), 10);
    const brickW = (LOGICAL_W - BRICK_SIDE_PAD * 2 - BRICK_GAP_X * (BRICK_COLS - 1)) / BRICK_COLS;

    // Pattern: full for early levels, then pyramid / diamond / castle
    const pattern = (level - 1) % 4;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < BRICK_COLS; c++) {
        let alive = true;
        if (pattern === 1) {
          // Pyramid — narrower on top
          const margin = Math.max(0, Math.floor((rows - r - 1) / 2));
          if (c < margin || c >= BRICK_COLS - margin) alive = false;
        } else if (pattern === 2) {
          // Diamond
          const mid = (BRICK_COLS - 1) / 2;
          const cd = Math.abs(c - mid);
          const rd = Math.abs(r - (rows - 1) / 2);
          if (cd + rd > Math.max(mid, (rows - 1) / 2)) alive = false;
        } else if (pattern === 3) {
          // Checker + arch top
          if ((r + c) % 3 === 0) alive = false;
        }
        if (!alive) continue;
        const hue = HUES[r % HUES.length] ?? 200;
        // hp: top rows tougher on higher levels
        const hp = level >= 3 && r < 2 ? 2 : 1;
        const dropTypes: PowerType[] = ['wide', 'multi', 'slow', 'life'];
        const drop: PowerType | null =
          Math.random() < POWER_DROP_CHANCE
            ? dropTypes[Math.floor(Math.random() * dropTypes.length)] ?? null
            : null;
        s.bricks.push({
          col: c,
          row: r,
          x: BRICK_SIDE_PAD + c * (brickW + BRICK_GAP_X),
          y: BRICK_TOP + r * (BRICK_H + BRICK_GAP_Y),
          w: brickW,
          h: BRICK_H,
          hp,
          maxHp: hp,
          hue,
          alive: true,
          hit: 0,
          drop,
        });
      }
    }
  }, []);

  const resetBall = useCallback(() => {
    const s = stateRef.current;
    s.balls = [{
      x: s.paddle.x,
      y: PADDLE_Y - PADDLE_H / 2 - BALL_R - 2,
      vx: 0,
      vy: 0,
      r: BALL_R,
      stuck: true,
      trail: [],
    }];
    s.powerups = [];
  }, []);

  const startLevel = useCallback((level: number) => {
    const s = stateRef.current;
    s.level = level;
    s.paddle.w = PADDLE_W_BASE;
    s.paddle.wideUntil = 0;
    s.slowUntil = 0;
    buildLevel(level);
    resetBall();
    s.gameState = 'ready';
    setUiLevel(level);
    setUiState('ready');
  }, [buildLevel, resetBall]);

  const resetAll = useCallback(() => {
    const s = stateRef.current;
    s.score = 0;
    s.lives = 3;
    s.combo = 0;
    s.particles = [];
    s.powerups = [];
    setUiScore(0);
    setUiLives(3);
    startLevel(1);
  }, [startLevel]);

  const launchBall = useCallback(() => {
    const s = stateRef.current;
    const b = s.balls[0];
    if (!b?.stuck) return;
    b.stuck = false;
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 0.6;
    b.vx = Math.cos(angle) * BALL_SPEED_BASE;
    b.vy = Math.sin(angle) * BALL_SPEED_BASE;
    beep(660, 0.08, 'square', 0.05);
  }, [beep]);

  const togglePause = useCallback(() => {
    const s = stateRef.current;
    if (s.gameState === 'playing') { s.gameState = 'paused'; setUiState('paused'); }
    else if (s.gameState === 'paused') { s.gameState = 'playing'; setUiState('playing'); }
  }, []);

  const handlePrimary = useCallback(() => {
    const s = stateRef.current;
    if (s.gameState === 'ready') {
      // Waking the audio ctx by user gesture
      if (!s.audio) {
        try {
          s.audio = new AudioContext();
        } catch { /* no audio */ }
      }
      s.gameState = 'playing';
      setUiState('playing');
      launchBall();
    } else if (s.gameState === 'playing') {
      launchBall();
    } else if (s.gameState === 'clear') {
      startLevel(s.level + 1);
    } else if (s.gameState === 'over') {
      resetAll();
    }
  }, [launchBall, resetAll, startLevel]);

  // ─── Input ──────────────────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rectRef = () => stateRef.current.canvasRect;

    const onMove = (clientX: number) => {
      const r = rectRef();
      const x = ((clientX - r.left) / r.width) * LOGICAL_W;
      stateRef.current.pointerX = clamp(x, 0, LOGICAL_W);
    };
    const onMouseMove = (e: MouseEvent) => { onMove(e.clientX); };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches[0]) onMove(e.touches[0].clientX);
      e.preventDefault();
    };
    const onClick = () => { handlePrimary(); };
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        handlePrimary();
      } else if (e.code === 'KeyP' || e.code === 'Escape') {
        togglePause();
      } else if (e.code === 'KeyM') {
        setMuted((v) => !v);
      } else if (e.code === 'ArrowLeft') {
        stateRef.current.pointerX = clamp(stateRef.current.pointerX - 40, 0, LOGICAL_W);
      } else if (e.code === 'ArrowRight') {
        stateRef.current.pointerX = clamp(stateRef.current.pointerX + 40, 0, LOGICAL_W);
      }
    };

    canvas.addEventListener('mousemove', onMouseMove);
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchstart', onTouchMove, { passive: false });
    canvas.addEventListener('click', onClick);
    window.addEventListener('keydown', onKey);
    return () => {
      canvas.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchstart', onTouchMove);
      canvas.removeEventListener('click', onClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [handlePrimary, togglePause]);

  // ─── Resize handling: canvas fills wrapper, but game is drawn in logical
  //     coords, letterboxed to preserve aspect ratio. ────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = wrap.getBoundingClientRect();
      canvas.width = Math.floor(rect.width * dpr);
      canvas.height = Math.floor(rect.height * dpr);
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      stateRef.current.canvasRect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    window.addEventListener('resize', resize);
    return () => { ro.disconnect(); window.removeEventListener('resize', resize); };
  }, []);

  // ─── Boot game data once ────────────────────────────────────────────────
  useEffect(() => {
    startLevel(1);
  }, [startLevel]);

  // ─── Main loop ──────────────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const tick = (time: number) => {
      const s = stateRef.current;
      const dt = Math.min((time - (s.lastTime || time)) / 16.6667, 2.5);
      s.lastTime = time;
      s.t += dt;

      if (s.gameState === 'playing') {
        stepPhysics(s, dt, {
          beep,
          chord,
          onGameOver: () => {
            s.gameState = 'over';
            setUiState('over');
            if (s.score > s.hiScore) {
              s.hiScore = s.score;
              saveHi(s.hiScore);
              setUiHi(s.hiScore);
            }
          },
          onLevelClear: () => {
            s.gameState = 'clear';
            setUiState('clear');
          },
          onScoreChange: (v) => { setUiScore(v); },
          onLivesChange: (v) => { setUiLives(v); },
        });
      } else {
        // Keep paddle following pointer even when not playing (so the intro is alive)
        s.paddle.x = lerp(s.paddle.x, s.pointerX, 0.2);
        const b = s.balls[0];
        if (b?.stuck) {
          b.x = s.paddle.x;
          b.y = PADDLE_Y - PADDLE_H / 2 - b.r - 2;
        }
        // Fade decorative timers
        s.paddle.hitPulse = Math.max(0, s.paddle.hitPulse - 0.05 * dt);
        s.shake *= Math.pow(0.85, dt);
        s.flash = Math.max(0, s.flash - 0.05 * dt);
        // Let particles keep drifting for beauty
        stepParticles(s, dt);
      }

      draw(ctx, canvas, s);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [beep, chord]);

  // ─── Render ─────────────────────────────────────────────────────────────
  return (
    <div
      ref={wrapRef}
      className="brk-root safe-area"
      style={{
        position: 'fixed',
        inset: 0,
        overflow: 'hidden',
        background: 'radial-gradient(120% 80% at 50% 0%, #2a0a4a 0%, #12042a 40%, #05010f 100%)',
      }}
    >
      <style>{CSS_STYLES}</style>

      <canvas
        ref={canvasRef}
        className="brk-canvas"
        style={{ position: 'absolute', inset: 0, display: 'block', touchAction: 'none', cursor: 'none' }}
      />

      {/* HUD */}
      <div className="brk-hud brk-hud-top">
        <div className="brk-hud-cell">
          <div className="brk-hud-label">SCORE</div>
          <div className="brk-hud-value">{uiScore.toString().padStart(6, '0')}</div>
        </div>
        <div className="brk-hud-cell brk-hud-center">
          <div className="brk-title">BREAKOUT</div>
          <div className="brk-subtitle">SECTOR {String(uiLevel).padStart(2, '0')}</div>
        </div>
        <div className="brk-hud-cell brk-hud-right">
          <div className="brk-hud-label">HI-SCORE</div>
          <div className="brk-hud-value brk-hud-hi">{uiHi.toString().padStart(6, '0')}</div>
        </div>
      </div>

      <div className="brk-hud-bottom">
        <div className="brk-lives">
          {Array.from({ length: Math.max(0, uiLives) }).map((_, i) => (
            <span key={i} className="brk-life" />
          ))}
        </div>
        <div className="brk-controls">
          <button
            data-id="mute-toggle"
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="brk-btn brk-btn-icon"
            onClick={(e) => { e.stopPropagation(); setMuted((v) => !v); }}
          >
            {muted ? '♪̸' : '♪'}
          </button>
          <button
            data-id="pause-toggle"
            aria-label="Pause"
            className="brk-btn brk-btn-icon"
            onClick={(e) => { e.stopPropagation(); togglePause(); }}
          >
            {uiState === 'paused' ? '▶' : '❚❚'}
          </button>
        </div>
      </div>

      {/* Overlays */}
      {uiState === 'ready' && (
        <Overlay onClick={handlePrimary} dataId="ready-overlay">
          <div className="brk-overlay-title">READY</div>
          <div className="brk-overlay-sub">Move to aim · <b>Space</b> or <b>Click</b> to launch</div>
          <div className="brk-hint">
            <span className="brk-key">SPACE</span>
            <span className="brk-key">←</span><span className="brk-key">→</span>
            <span className="brk-key">P</span>
            <span className="brk-key">M</span>
          </div>
        </Overlay>
      )}
      {uiState === 'paused' && (
        <Overlay onClick={togglePause} dataId="paused-overlay">
          <div className="brk-overlay-title">PAUSED</div>
          <div className="brk-overlay-sub">Press <b>P</b> or click to resume</div>
        </Overlay>
      )}
      {uiState === 'clear' && (
        <Overlay>
          <div className="brk-overlay-title brk-overlay-clear">SECTOR CLEAR</div>
          <div className="brk-overlay-sub">Bonus +{1000 * uiLevel}</div>
          <button data-id="next-level" className="brk-btn brk-btn-primary" onClick={handlePrimary}>NEXT SECTOR →</button>
        </Overlay>
      )}
      {uiState === 'over' && (
        <Overlay>
          <div className="brk-overlay-title brk-overlay-over">GAME OVER</div>
          <div className="brk-overlay-sub">Final Score {uiScore.toString().padStart(6, '0')}</div>
          <button data-id="restart" className="brk-btn brk-btn-primary" onClick={handlePrimary}>INSERT COIN</button>
        </Overlay>
      )}
    </div>
  );
}

// ─── Overlay ────────────────────────────────────────────────────────────────

function Overlay(props: { children: React.ReactNode; onClick?: () => void; dataId?: string }): React.ReactElement {
  const { children, onClick, dataId } = props;
  const clickable = Boolean(onClick);
  return (
    <div
      className={`brk-overlay${clickable ? ' brk-overlay-clickable' : ''}`}
      data-id={dataId}
      onClick={onClick}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
    >
      <div className="brk-overlay-inner">{children}</div>
    </div>
  );
}

// ─── Physics ────────────────────────────────────────────────────────────────

interface StepCallbacks {
  beep: (f: number, d: number, t?: OscillatorType, g?: number) => void;
  chord: (fs: number[], d?: number) => void;
  onGameOver: () => void;
  onLevelClear: () => void;
  onScoreChange: (score: number) => void;
  onLivesChange: (lives: number) => void;
}

function stepPhysics(s: RefState, dt: number, cb: StepCallbacks): void {
  // Paddle follows pointer (smoothed)
  s.paddle.x = lerp(s.paddle.x, s.pointerX, 0.35);
  s.paddle.x = clamp(s.paddle.x, s.paddle.w / 2, LOGICAL_W - s.paddle.w / 2);

  // Wide power-up expiry
  if (s.paddle.wideUntil > 0 && s.t > s.paddle.wideUntil) {
    s.paddle.wideUntil = 0;
    s.paddle.targetW = PADDLE_W_BASE;
  }
  s.paddle.w = lerp(s.paddle.w, s.paddle.targetW, 0.15);
  s.paddle.hitPulse = Math.max(0, s.paddle.hitPulse - 0.05 * dt);

  const speedMul = s.slowUntil > 0 && s.t < s.slowUntil ? 0.65 : 1;

  // Balls
  for (const ball of s.balls) {
    if (ball.stuck) {
      ball.x = s.paddle.x;
      ball.y = PADDLE_Y - PADDLE_H / 2 - ball.r - 2;
      continue;
    }
    ball.x += ball.vx * dt * speedMul;
    ball.y += ball.vy * dt * speedMul;

    // Trail
    ball.trail.push({ x: ball.x, y: ball.y, a: 1 });
    if (ball.trail.length > 14) ball.trail.shift();
    for (const p of ball.trail) p.a *= 0.9;

    // Walls
    if (ball.x - ball.r < 0) { ball.x = ball.r; ball.vx = Math.abs(ball.vx); cb.beep(420, 0.04, 'square', 0.03); spawnWallSparks(s, ball.x, ball.y); }
    if (ball.x + ball.r > LOGICAL_W) { ball.x = LOGICAL_W - ball.r; ball.vx = -Math.abs(ball.vx); cb.beep(420, 0.04, 'square', 0.03); spawnWallSparks(s, ball.x, ball.y); }
    if (ball.y - ball.r < 0) { ball.y = ball.r; ball.vy = Math.abs(ball.vy); cb.beep(500, 0.04, 'square', 0.03); spawnWallSparks(s, ball.x, ball.y); }

    // Paddle
    const pxLeft = s.paddle.x - s.paddle.w / 2;
    const pxRight = s.paddle.x + s.paddle.w / 2;
    const pyTop = PADDLE_Y - PADDLE_H / 2;
    const pyBot = PADDLE_Y + PADDLE_H / 2;
    if (
      ball.vy > 0 &&
      ball.x + ball.r >= pxLeft &&
      ball.x - ball.r <= pxRight &&
      ball.y + ball.r >= pyTop &&
      ball.y - ball.r <= pyBot
    ) {
      ball.y = pyTop - ball.r;
      // Deflect based on impact position
      const rel = (ball.x - s.paddle.x) / (s.paddle.w / 2); // -1..1
      const angle = rel * (Math.PI / 3); // max 60°
      const speed = Math.hypot(ball.vx, ball.vy);
      const newSpeed = Math.min(speed * 1.02, BALL_SPEED_BASE * 1.6);
      ball.vx = Math.sin(angle) * newSpeed;
      ball.vy = -Math.abs(Math.cos(angle) * newSpeed);
      s.paddle.hitPulse = 1;
      s.combo = 0;
      cb.beep(220 + Math.abs(rel) * 220, 0.07, 'triangle', 0.05);
    }

    // Bricks (swept AABB-ish: check current position)
    for (const br of s.bricks) {
      if (!br.alive) continue;
      if (
        ball.x + ball.r > br.x &&
        ball.x - ball.r < br.x + br.w &&
        ball.y + ball.r > br.y &&
        ball.y - ball.r < br.y + br.h
      ) {
        // Resolve axis with smaller overlap
        const overlapX = Math.min(ball.x + ball.r - br.x, br.x + br.w - (ball.x - ball.r));
        const overlapY = Math.min(ball.y + ball.r - br.y, br.y + br.h - (ball.y - ball.r));
        if (overlapX < overlapY) {
          ball.vx *= -1;
          ball.x += ball.vx > 0 ? overlapX : -overlapX;
        } else {
          ball.vy *= -1;
          ball.y += ball.vy > 0 ? overlapY : -overlapY;
        }
        br.hp -= 1;
        br.hit = 1;
        if (br.hp <= 0) {
          br.alive = false;
          s.combo += 1;
          const pts = 100 * s.combo;
          s.score += pts;
          cb.onScoreChange(s.score);
          s.shake = Math.min(12, s.shake + 5);
          s.flash = 0.35;
          spawnBrickShards(s, br);
          if (br.drop) spawnPowerUp(s, br.x + br.w / 2, br.y + br.h / 2, br.drop);
          cb.beep(660 + Math.min(s.combo, 12) * 40, 0.09, 'square', 0.06);
        } else {
          cb.beep(360, 0.05, 'square', 0.04);
          s.shake = Math.min(6, s.shake + 2);
        }
        break; // one brick per frame per ball is fine
      }
    }
  }

  // Remove balls that fell off, or lose life
  s.balls = s.balls.filter((b) => b.y - b.r < LOGICAL_H + 30);
  if (s.balls.length === 0) {
    s.lives -= 1;
    cb.onLivesChange(s.lives);
    s.combo = 0;
    cb.chord([180, 140, 100], 0.25);
    if (s.lives <= 0) { cb.onGameOver(); return; }
    // fresh ball
    s.balls = [{
      x: s.paddle.x,
      y: PADDLE_Y - PADDLE_H / 2 - BALL_R - 2,
      vx: 0, vy: 0,
      r: BALL_R,
      stuck: true,
      trail: [],
    }];
    s.gameState = 'ready';
    // A brief pause is handled via 'ready' state; UI shows overlay.
  }

  // Power-ups fall
  for (const pu of s.powerups) {
    if (!pu.alive) continue;
    pu.y += POWER_FALL_SPEED * dt;
    pu.spin += 0.08 * dt;
    const pxLeft = s.paddle.x - s.paddle.w / 2;
    const pxRight = s.paddle.x + s.paddle.w / 2;
    if (pu.y > PADDLE_Y - 20 && pu.y < PADDLE_Y + 20 && pu.x > pxLeft && pu.x < pxRight) {
      pu.alive = false;
      applyPowerUp(s, pu.type, cb);
    } else if (pu.y > LOGICAL_H + 20) {
      pu.alive = false;
    }
  }
  s.powerups = s.powerups.filter((p) => p.alive);

  stepParticles(s, dt);

  // Shake decay
  s.shake *= Math.pow(0.85, dt);
  s.flash = Math.max(0, s.flash - 0.05 * dt);

  // Win?
  if (s.bricks.every((b) => !b.alive)) {
    const bonus = 1000 * s.level;
    s.score += bonus;
    cb.onScoreChange(s.score);
    cb.chord([523, 659, 784, 1046], 0.35);
    cb.onLevelClear();
  }
}

function stepParticles(s: RefState, dt: number): void {
  for (const p of s.particles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 0.28 * dt;
    p.vx *= Math.pow(0.985, dt);
    p.life -= dt;
  }
  s.particles = s.particles.filter((p) => p.life > 0);
}

function spawnBrickShards(s: RefState, br: Brick): void {
  const n = 14;
  for (let i = 0; i < n; i++) {
    const angle = Math.random() * Math.PI * 2;
    const sp = 1 + Math.random() * 4;
    s.particles.push({
      x: br.x + br.w / 2 + (Math.random() - 0.5) * br.w * 0.6,
      y: br.y + br.h / 2 + (Math.random() - 0.5) * br.h * 0.6,
      vx: Math.cos(angle) * sp,
      vy: Math.sin(angle) * sp - 1,
      life: 30 + Math.random() * 25,
      maxLife: 55,
      size: 2 + Math.random() * 4,
      hue: br.hue + (Math.random() - 0.5) * 20,
      kind: 'shard',
    });
  }
  // A few bright sparks
  for (let i = 0; i < 8; i++) {
    const angle = Math.random() * Math.PI * 2;
    const sp = 2 + Math.random() * 5;
    s.particles.push({
      x: br.x + br.w / 2,
      y: br.y + br.h / 2,
      vx: Math.cos(angle) * sp,
      vy: Math.sin(angle) * sp,
      life: 15 + Math.random() * 15,
      maxLife: 30,
      size: 1.4 + Math.random() * 1.6,
      hue: br.hue,
      kind: 'spark',
    });
  }
}

function spawnWallSparks(s: RefState, x: number, y: number): void {
  for (let i = 0; i < 5; i++) {
    const angle = Math.random() * Math.PI * 2;
    const sp = 1 + Math.random() * 2.5;
    s.particles.push({
      x, y,
      vx: Math.cos(angle) * sp,
      vy: Math.sin(angle) * sp,
      life: 10 + Math.random() * 10,
      maxLife: 20,
      size: 1 + Math.random() * 1.5,
      hue: 190,
      kind: 'spark',
    });
  }
}

function spawnPowerUp(s: RefState, x: number, y: number, type: PowerType): void {
  s.powerups.push({ x, y, vy: POWER_FALL_SPEED, type, alive: true, spin: 0 });
}

function applyPowerUp(s: RefState, type: PowerType, cb: StepCallbacks): void {
  if (type === 'wide') {
    s.paddle.targetW = PADDLE_W_WIDE;
    s.paddle.wideUntil = s.t + 60 * 10;
    cb.chord([440, 660], 0.15);
  } else if (type === 'multi') {
    const originals = [...s.balls];
    for (const b of originals) {
      if (b.stuck) continue;
      for (let i = 0; i < 2; i++) {
        const ang = Math.atan2(b.vy, b.vx) + (i === 0 ? 0.5 : -0.5);
        const sp = Math.hypot(b.vx, b.vy);
        s.balls.push({
          x: b.x, y: b.y,
          vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
          r: b.r, stuck: false, trail: [],
        });
      }
    }
    cb.chord([523, 784, 1046], 0.2);
  } else if (type === 'slow') {
    s.slowUntil = s.t + 60 * 8;
    cb.chord([300, 220, 160], 0.25);
  } else {
    s.lives += 1;
    cb.onLivesChange(s.lives);
    cb.chord([523, 659, 784, 1046, 1318], 0.15);
  }
  s.score += 250;
  cb.onScoreChange(s.score);
}

// ─── Rendering ─────────────────────────────────────────────────────────────

function draw(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, s: RefState): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = canvas.width / dpr;
  const cssH = canvas.height / dpr;

  // Compute logical → screen transform (letterbox to preserve aspect)
  const scale = Math.min(cssW / LOGICAL_W, cssH / LOGICAL_H);
  const offX = (cssW - LOGICAL_W * scale) / 2;
  const offY = (cssH - LOGICAL_H * scale) / 2;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  // Full background (extends beyond letterbox)
  drawBackground(ctx, cssW, cssH, s);

  // Playfield transform
  const shakeX = s.shake > 0.1 ? (Math.random() - 0.5) * s.shake : 0;
  const shakeY = s.shake > 0.1 ? (Math.random() - 0.5) * s.shake : 0;
  ctx.save();
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, offX * dpr + shakeX * dpr, offY * dpr + shakeY * dpr);

  drawPlayfieldFrame(ctx, s);

  // Soft global glow behind the whole brick zone (one radial gradient fill —
  // cheaper than per-brick shadowBlur, gives the ambient neon vibe)
  drawBrickAmbientGlow(ctx, s);

  // Bricks
  for (const br of s.bricks) {
    if (!br.alive) continue;
    drawBrick(ctx, br, s.t);
    br.hit = Math.max(0, br.hit - 0.06);
  }

  // Particles (behind ball for shards, sparks on top)
  for (const p of s.particles) {
    if (p.kind === 'shard') drawShard(ctx, p);
  }

  // Power-ups
  for (const pu of s.powerups) {
    if (pu.alive) drawPowerUp(ctx, pu, s.t);
  }

  // Paddle
  drawPaddle(ctx, s);

  // Balls
  for (const b of s.balls) drawBall(ctx, b, s.t);

  // Sparks over everything
  for (const p of s.particles) {
    if (p.kind === 'spark') drawSpark(ctx, p);
  }

  // Flash
  if (s.flash > 0.01) {
    ctx.fillStyle = `rgba(255,255,255,${s.flash * 0.15})`;
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
  }

  ctx.restore();

  // Scanlines / vignette on entire canvas
  drawScanlines(ctx, cssW, cssH);
}

function drawBackground(ctx: CanvasRenderingContext2D, w: number, h: number, s: RefState): void {
  // Deep gradient
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#2a0745');
  g.addColorStop(0.35, '#12042a');
  g.addColorStop(1, '#04010c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Sun / horizon glow
  const sunY = h * 0.42;
  const sunR = Math.min(w, h) * 0.28;
  const rg = ctx.createRadialGradient(w / 2, sunY, sunR * 0.1, w / 2, sunY, sunR);
  rg.addColorStop(0, 'rgba(255,120,200,0.55)');
  rg.addColorStop(0.5, 'rgba(200,60,180,0.18)');
  rg.addColorStop(1, 'rgba(120,20,140,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, w, h);

  // Stars
  ctx.save();
  for (const st of s.starfield) {
    const twinkle = 0.5 + 0.5 * Math.sin(s.t * 0.03 + st.p);
    ctx.fillStyle = `rgba(255,${220 + Math.floor(twinkle * 30)},255,${st.a * (0.5 + twinkle * 0.5)})`;
    ctx.fillRect(st.x * w, st.y * (h * 0.55), 1.4, 1.4);
  }
  ctx.restore();

  // Perspective grid bottom — batched into a single path so blur applies once
  const gridTop = h * 0.55;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,60,200,0.55)';
  ctx.lineWidth = 1;

  // Vertical lines converging at vanishing point (draw first, no shadow)
  const vpX = w / 2;
  const vpY = gridTop;
  const vertN = 22;
  ctx.globalAlpha = 0.25;
  ctx.beginPath();
  for (let i = -vertN; i <= vertN; i++) {
    const xBottom = w / 2 + i * (w / vertN) * 0.85;
    ctx.moveTo(vpX, vpY);
    ctx.lineTo(xBottom, h);
  }
  ctx.stroke();

  // Horizontal lines with animated eased offset — one path per alpha band
  ctx.shadowColor = 'rgba(255,60,200,0.8)';
  ctx.shadowBlur = 6;
  const rows = 12;
  const offset = (s.t * 0.6) % 1;
  for (let i = 0; i < rows; i++) {
    const t = (i + offset) / rows;
    const eased = t * t;
    const y = gridTop + eased * (h - gridTop);
    ctx.globalAlpha = 0.15 + eased * 0.65;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

function drawPlayfieldFrame(ctx: CanvasRenderingContext2D, s: RefState): void {
  // Very subtle frame around playfield
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, LOGICAL_W - 1, LOGICAL_H - 1);
  // Danger line near paddle
  ctx.strokeStyle = 'rgba(255,80,140,0.15)';
  ctx.setLineDash([6, 8]);
  ctx.beginPath();
  ctx.moveTo(0, LOGICAL_H - 40);
  ctx.lineTo(LOGICAL_W, LOGICAL_H - 40);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
  void s;
}

function drawBrickAmbientGlow(ctx: CanvasRenderingContext2D, s: RefState): void {
  if (s.bricks.every((b) => !b.alive)) return;
  ctx.save();
  const cy = BRICK_TOP + 90;
  const g = ctx.createRadialGradient(LOGICAL_W / 2, cy, 20, LOGICAL_W / 2, cy, LOGICAL_W * 0.65);
  g.addColorStop(0, 'rgba(255,120,220,0.14)');
  g.addColorStop(0.5, 'rgba(120,60,220,0.09)');
  g.addColorStop(1, 'rgba(60,20,120,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, BRICK_TOP - 60, LOGICAL_W, 320);
  ctx.restore();
}

function drawBrick(ctx: CanvasRenderingContext2D, br: Brick, t: number): void {
  const hpFrac = br.hp / br.maxHp;
  const hue = br.hue;
  const l1 = 55 + br.hit * 20;
  const l2 = 30;

  ctx.save();
  const g = ctx.createLinearGradient(br.x, br.y, br.x, br.y + br.h);
  g.addColorStop(0, `hsla(${hue}, 100%, ${l1}%, 0.95)`);
  g.addColorStop(1, `hsla(${hue}, 90%, ${l2}%, 0.85)`);
  ctx.fillStyle = g;
  // Shadow only for recently-hit bricks — huge perf save vs blurring all 66
  if (br.hit > 0.05) {
    ctx.shadowColor = `hsla(${hue}, 100%, 65%, ${0.6 + br.hit * 0.4})`;
    ctx.shadowBlur = 10 + br.hit * 18;
  }
  roundRect(ctx, br.x + 1, br.y + 1, br.w - 2, br.h - 2, 4);
  ctx.fill();
  ctx.shadowBlur = 0;

  // Inner highlight bar
  ctx.fillStyle = `hsla(${hue}, 100%, 85%, ${0.35 * hpFrac})`;
  ctx.fillRect(br.x + 3, br.y + 3, br.w - 6, 3);

  // Outline
  ctx.strokeStyle = `hsla(${hue}, 100%, 75%, 0.9)`;
  ctx.lineWidth = 1;
  roundRect(ctx, br.x + 1, br.y + 1, br.w - 2, br.h - 2, 4);
  ctx.stroke();

  // hp>1 marker
  if (br.hp > 1) {
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.arc(br.x + br.w - 8, br.y + 8, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  void t;
}

function drawPaddle(ctx: CanvasRenderingContext2D, s: RefState): void {
  const p = s.paddle;
  const x = p.x - p.w / 2;
  const y = PADDLE_Y - PADDLE_H / 2;
  const glow = 20 + p.hitPulse * 30;
  ctx.save();
  ctx.shadowColor = 'rgba(90,255,240,0.9)';
  ctx.shadowBlur = glow;
  const g = ctx.createLinearGradient(0, y, 0, y + PADDLE_H);
  g.addColorStop(0, '#c9fff5');
  g.addColorStop(0.5, '#5af0dd');
  g.addColorStop(1, '#0a97a0');
  ctx.fillStyle = g;
  roundRect(ctx, x, y, p.w, PADDLE_H, 8);
  ctx.fill();
  // Inner shine
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fillRect(x + 6, y + 2, p.w - 12, 2);
  // Under-glow ground reflection
  const rg = ctx.createRadialGradient(p.x, y + PADDLE_H + 12, 0, p.x, y + PADDLE_H + 12, p.w * 0.7);
  rg.addColorStop(0, 'rgba(90,255,240,0.4)');
  rg.addColorStop(1, 'rgba(90,255,240,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(p.x - p.w, y + PADDLE_H, p.w * 2, 40);
  ctx.restore();
}

function drawBall(ctx: CanvasRenderingContext2D, b: Ball, t: number): void {
  // Trail
  for (let i = 0; i < b.trail.length; i++) {
    const p = b.trail[i];
    if (!p) continue;
    const f = (i + 1) / b.trail.length;
    ctx.save();
    ctx.globalAlpha = f * 0.5;
    ctx.fillStyle = `hsl(${(200 + t * 2) % 360}, 100%, 70%)`;
    ctx.shadowColor = '#8ff';
    ctx.shadowBlur = 12 * f;
    ctx.beginPath();
    ctx.arc(p.x, p.y, b.r * f * 0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  ctx.shadowColor = '#c8faff';
  ctx.shadowBlur = 22;
  const g = ctx.createRadialGradient(b.x - 2, b.y - 2, 0, b.x, b.y, b.r * 1.6);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.4, '#a6f2ff');
  g.addColorStop(1, 'rgba(150,220,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(b.x, b.y, b.r * 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(b.x, b.y, b.r * 0.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawShard(ctx: CanvasRenderingContext2D, p: Particle): void {
  const a = Math.min(1, p.life / p.maxLife);
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = `hsl(${p.hue}, 100%, 65%)`;
  ctx.shadowColor = `hsl(${p.hue}, 100%, 70%)`;
  ctx.shadowBlur = 10;
  ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  ctx.restore();
}

function drawSpark(ctx: CanvasRenderingContext2D, p: Particle): void {
  const a = Math.min(1, p.life / p.maxLife);
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = `hsl(${p.hue}, 100%, 85%)`;
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPowerUp(ctx: CanvasRenderingContext2D, pu: PowerUp, t: number): void {
  const size = 22;
  const colors: Record<PowerType, string> = {
    wide: '#5af0dd',
    multi: '#ff5aa8',
    slow: '#ffd85a',
    life: '#a6ff5a',
  };
  const labels: Record<PowerType, string> = {
    wide: 'W',
    multi: 'M',
    slow: 'S',
    life: '+',
  };
  ctx.save();
  ctx.translate(pu.x, pu.y);
  ctx.rotate(Math.sin(pu.spin + t * 0.05) * 0.15);
  ctx.shadowColor = colors[pu.type];
  ctx.shadowBlur = 18;
  ctx.fillStyle = colors[pu.type];
  roundRect(ctx, -size / 2, -size / 2, size, size, 6);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#0a0a1a';
  ctx.font = 'bold 15px "VT323", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(labels[pu.type], 0, 1);
  ctx.restore();
}

function drawScanlines(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(0,0,0,0.09)';
  for (let y = 0; y < h; y += 3) {
    ctx.fillRect(0, y, w, 1);
  }
  // Vignette
  const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.4, w / 2, h / 2, Math.max(w, h) * 0.75);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

// ─── Utils ─────────────────────────────────────────────────────────────────

function clamp(v: number, min: number, max: number): number { return v < min ? min : v > max ? max : v; }
function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function makeStarfield(n: number): { x: number; y: number; a: number; p: number }[] {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      x: Math.random(),
      y: Math.random(),
      a: 0.3 + Math.random() * 0.7,
      p: Math.random() * Math.PI * 2,
    });
  }
  return out;
}

function makeGridLines(): number[] { return []; }

function loadHi(): number {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem('brk_hi') : null;
    return v ? parseInt(v, 10) || 0 : 0;
  } catch { return 0; }
}

function saveHi(v: number): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem('brk_hi', String(v)); } catch { /* ignore */ }
}

// ─── Ref state type (matches stateRef.current above) ──────────────────────

interface RefState {
  gameState: GameState;
  score: number;
  hiScore: number;
  lives: number;
  level: number;
  combo: number;
  balls: Ball[];
  paddle: { x: number; w: number; targetW: number; wideUntil: number; hitPulse: number };
  bricks: Brick[];
  powerups: PowerUp[];
  particles: Particle[];
  slowUntil: number;
  shake: number;
  t: number;
  lastTime: number;
  pointerX: number;
  canvasRect: { left: number; top: number; width: number; height: number };
  flash: number;
  starfield: { x: number; y: number; a: number; p: number }[];
  grid: number[];
  audio: AudioContext | null;
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const CSS_STYLES = `
@import url('https://fonts.googleapis.com/css2?family=Monoton&family=VT323&family=Chakra+Petch:wght@500;700&display=swap');

.brk-root, .brk-root * { box-sizing: border-box; }
.brk-root {
  color: #f5f0ff;
  font-family: 'Chakra Petch', 'VT323', ui-monospace, monospace;
  user-select: none;
  -webkit-user-select: none;
}

.brk-hud {
  position: absolute;
  left: 0; right: 0; top: 0;
  padding:
    calc(14px + var(--safe-area-inset-top))
    calc(20px + var(--safe-area-inset-right))
    10px
    calc(20px + var(--safe-area-inset-left));
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: start;
  pointer-events: none;
  z-index: 3;
}
.brk-hud-cell { display: flex; flex-direction: column; gap: 2px; }
.brk-hud-center { align-items: center; }
.brk-hud-right { align-items: flex-end; }
.brk-hud-label {
  font-family: 'VT323', monospace;
  font-size: 15px;
  letter-spacing: 3px;
  color: rgba(180,220,255,0.7);
}
.brk-hud-value {
  font-family: 'VT323', monospace;
  font-size: 34px;
  line-height: 1;
  color: #b6f5ff;
  text-shadow: 0 0 10px rgba(140,230,255,0.8), 0 0 22px rgba(90,180,255,0.55);
  letter-spacing: 2px;
}
.brk-hud-hi { color: #ffd6f4; text-shadow: 0 0 10px rgba(255,120,220,0.8), 0 0 22px rgba(255,80,200,0.55); }
.brk-title {
  font-family: 'Monoton', 'Chakra Petch', sans-serif;
  font-size: 42px;
  line-height: 1;
  color: #ffe7ff;
  text-shadow:
    0 0 4px #fff,
    0 0 12px #ff5ab8,
    0 0 28px #ff2ea8,
    0 0 60px rgba(255,60,180,0.6);
  letter-spacing: 4px;
}
.brk-subtitle {
  margin-top: 4px;
  font-family: 'VT323', monospace;
  font-size: 16px;
  letter-spacing: 6px;
  color: rgba(180,220,255,0.75);
}

.brk-hud-bottom {
  position: absolute;
  left: 0; right: 0; bottom: 0;
  padding:
    10px
    calc(20px + var(--safe-area-inset-right))
    calc(14px + var(--safe-area-inset-bottom))
    calc(20px + var(--safe-area-inset-left));
  display: flex;
  justify-content: space-between;
  align-items: center;
  pointer-events: none;
  z-index: 3;
}
.brk-lives { display: flex; gap: 8px; }
.brk-life {
  width: 14px; height: 14px; border-radius: 50%;
  background: radial-gradient(circle at 30% 30%, #fff, #5af0dd 55%, #0a97a0);
  box-shadow: 0 0 10px rgba(90,255,240,0.9), 0 0 24px rgba(90,255,240,0.45);
}

.brk-controls { display: flex; gap: 10px; pointer-events: auto; }
.brk-btn {
  font-family: 'Chakra Petch', sans-serif;
  font-weight: 700;
  letter-spacing: 2px;
  background: linear-gradient(180deg, rgba(255,255,255,0.08), rgba(255,255,255,0.02));
  color: #d9f6ff;
  border: 1px solid rgba(140,220,255,0.35);
  border-radius: 10px;
  padding: 8px 14px;
  cursor: pointer;
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  transition: transform 0.15s ease, box-shadow 0.2s ease, border-color 0.2s ease;
}
.brk-btn:hover {
  transform: translateY(-1px);
  border-color: rgba(255,120,220,0.7);
  box-shadow: 0 0 18px rgba(255,120,220,0.4);
}
.brk-btn-icon { width: 40px; height: 40px; padding: 0; display: flex; align-items: center; justify-content: center; font-size: 16px; }
.brk-btn-primary {
  padding: 12px 22px;
  font-size: 15px;
  border-color: rgba(255,120,220,0.6);
  color: #ffeaf6;
  background: linear-gradient(180deg, rgba(255,80,180,0.35), rgba(200,40,180,0.15));
  box-shadow: 0 0 24px rgba(255,80,180,0.35), inset 0 0 12px rgba(255,180,220,0.15);
}

.brk-overlay {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  pointer-events: none;
  z-index: 5;
}
.brk-overlay-clickable {
  pointer-events: auto;
  cursor: pointer;
}
.brk-overlay-inner {
  pointer-events: auto;
  padding: 34px 44px;
  background: linear-gradient(180deg, rgba(20,10,40,0.75), rgba(10,4,26,0.75));
  border: 1px solid rgba(255,140,220,0.35);
  border-radius: 18px;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow: 0 0 60px rgba(255,60,180,0.35), inset 0 0 24px rgba(120,60,200,0.25);
  text-align: center;
  display: flex; flex-direction: column; align-items: center; gap: 14px;
  max-width: min(90vw, 520px);
}
.brk-overlay-title {
  font-family: 'Monoton', sans-serif;
  font-size: 56px;
  color: #fff5ff;
  letter-spacing: 6px;
  text-shadow:
    0 0 6px #fff,
    0 0 18px #ff5ab8,
    0 0 36px #ff2ea8,
    0 0 80px rgba(255,60,180,0.8);
}
.brk-overlay-clear {
  text-shadow:
    0 0 6px #fff,
    0 0 18px #5aff9e,
    0 0 36px #22ffa0,
    0 0 80px rgba(60,255,140,0.8);
}
.brk-overlay-over {
  text-shadow:
    0 0 6px #fff,
    0 0 18px #ff5a4c,
    0 0 36px #ff2020,
    0 0 80px rgba(255,60,60,0.8);
}
.brk-overlay-sub {
  font-family: 'VT323', monospace;
  font-size: 20px;
  color: rgba(220,235,255,0.85);
  letter-spacing: 2px;
}
.brk-overlay-sub b { color: #ffd6f4; font-weight: 400; }

.brk-hint {
  display: flex; gap: 8px; margin-top: 4px; flex-wrap: wrap; justify-content: center;
}
.brk-key {
  font-family: 'VT323', monospace;
  font-size: 15px;
  padding: 4px 10px;
  border: 1px solid rgba(200,220,255,0.35);
  border-radius: 6px;
  background: rgba(255,255,255,0.05);
  color: rgba(220,235,255,0.9);
  letter-spacing: 1px;
  min-width: 32px;
  text-align: center;
}


@media (max-width: 600px) {
  .brk-title { font-size: 30px; letter-spacing: 3px; }
  .brk-subtitle { font-size: 13px; letter-spacing: 4px; }
  .brk-hud-value { font-size: 26px; }
  .brk-overlay-title { font-size: 40px; letter-spacing: 4px; }
}
`;
