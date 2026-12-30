/**
 * Layne Militaria — Higgins Boat 21+ Ramp-Drop Intro Animation
 *
 * Uses exact 4-corner CSS matrix3d() projective homography anchored to the
 * 1344x756 Higgins boat photographic plates so the weathered steel ramp door
 * never slips off its physical hinge pins while swinging down onto the beach.
 *
 * Sound-Effect Event Hooks (for phase 2):
 *   window.LayneIntro.on("gateEnter",    fn)  // User clicked Enter
 *   window.LayneIntro.on("latchRelease", fn)  // Heavy steel bow latches unclamp
 *   window.LayneIntro.on("rampDropStart",fn)  // Door breaks free & winch cables pay out
 *   window.LayneIntro.on("rampImpact",   fn)  // Steel ramp slams into wet sand + splash
 *   window.LayneIntro.on("troopReveal",  fn)  // Dolly push-in over charging soldiers
 *   window.LayneIntro.on("complete",     fn)  // Intro finished, website revealed
 *   window.LayneIntro.on("under21",      fn)  // User clicked "I am under 21"
 *   window.LayneIntro.replay()                // Reset & replay from closed 21+ gate
 */
(() => {
  "use strict";

  const STAGE_W = 1344;
  const STAGE_H = 756;

  // Source dimensions of the #ramp-door DOM element (matches CSS)
  const DOOR_SRC_W = 520;
  const DOOR_SRC_H = 280;

  // Exact bow ramp corners in higgins-closed-scene.jpg (1344 x 756 pixels)
  // Measured inside the outer gunwale rails & beneath the top rolled steel lip.
  const CLOSED_QUAD = {
    tl: { x: 342, y: 168 },
    tr: { x: 889, y: 160 },
    bl: { x: 375, y: 423 },
    br: { x: 863, y: 418 },
  };

  // Exact outer grate corners in higgins-open-scene.jpg (1344 x 756 pixels)
  // Used as the landing plane where the steel slab slams down onto the wet beach.
  const OPEN_QUAD = {
    tl: { x: 315, y: 668 },
    tr: { x: 1076, y: 654 },
    bl: { x: 375, y: 423 },
    br: { x: 863, y: 418 },
  };

  // Upper winch-cable sheaves on the Higgins boat bow walls
  const SHEAVE_L = { x: 334, y: 150 };
  const SHEAVE_R = { x: 897, y: 142 };

  // Shackle attachment offset matching the actual forged iron shackles on ramp-door-front.jpg
  const SHACKLE_L_U = 0.068;
  const SHACKLE_R_U = 0.932;
  const SHACKLE_V = 0.145; // down from top lip into the shackle eye

  // Animation timeline (milliseconds from clicking ENTER)
  const T_LATCH_END = 280;       // brief metallic rattle / latch release
  const T_DROP_START = 320;      // heavy door starts tipping past vertical
  const T_SLAM = 1320;           // ramp slams flat into wet sand + splash!
  const T_SETTLE_END = 1560;     // micro bounce settles
  const T_PUSH_START = 1480;     // subtle dolly push-in on charging troops
  const T_FADE_START = 3850;     // linger in roaring battle before fade to website
  const T_COMPLETE = 4650;       // fully handed off to website

  // DOM references
  const overlay = document.getElementById("layne-intro-overlay");
  const stage = document.getElementById("stage");
  const camera = document.getElementById("camera");
  const plateClosed = document.getElementById("plate-closed");
  const interiorShadow = document.getElementById("interior-shadow");
  const sandShadow = document.getElementById("sand-shadow");
  const rampDoor = document.getElementById("ramp-door");
  const rampDoorShade = document.getElementById("ramp-door-shade");
  const rampDoorGlint = document.getElementById("ramp-door-glint");
  const rampLip = document.getElementById("ramp-lip");
  const exitCurtain = document.getElementById("exit-curtain");
  const ageGate = document.getElementById("age-gate");
  const deniedPanel = document.getElementById("denied-panel");
  const btnEnter = document.getElementById("btn-enter");
  const btnExit = document.getElementById("btn-exit");
  const btnReturn = document.getElementById("btn-return");
  const btnReplay = document.getElementById("btn-replay");
  const canvas = document.getElementById("vfx-canvas");
  const ctx = canvas.getContext("2d");

  // Event emitter for sound-effect integration
  const listeners = Object.create(null);
  function emit(eventName, detail = {}) {
    const list = listeners[eventName];
    if (!list) return;
    for (const fn of list) {
      try {
        fn(detail);
      } catch (err) {
        console.error(`[LayneIntro] listener error on "${eventName}":`, err);
      }
    }
  }

  // Runtime state
  let mode = "closed"; // "closed" | "playing" | "complete" | "denied"
  let animStart = 0;
  let lastFrame = 0;
  let fired = Object.create(null);
  let particles = [];
  let mistPuffs = [];
  let shockwaves = [];
  let shimmerSeeds = [];
  let grainCanvas = null;
  let grainOffset = 0;
  let reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let currentDoor = {
    tl: { ...CLOSED_QUAD.tl },
    tr: { ...CLOSED_QUAD.tr },
    bl: { ...CLOSED_QUAD.bl },
    br: { ...CLOSED_QUAD.br },
    angle: 0,
    cableSlack: 0,
    shadowStrength: 0,
    visible: true,
  };

  /* ------------------------------------------------------------------------
     Responsive cover scaling keeping exact 1344x756 coordinate alignment
     ------------------------------------------------------------------------ */
  function layoutStage() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // Slight bleed (1.02) hides edge pixels during camera impact recoil
    const scale = Math.max(vw / STAGE_W, vh / STAGE_H) * 1.02;
    // On narrow portrait phones, bias slightly upward so both boat stencil & gate fit gracefully
    const isNarrow = vw / vh < 0.9;
    const yShift = isNarrow ? -vh * 0.04 : 0;
    stage.style.transform = `translate(-50%, calc(-50% + ${yShift}px)) scale(${scale})`;
  }

  /* ------------------------------------------------------------------------
     Projective 4-corner homography -> CSS matrix3d()
     Maps rectangle (0,0)-(w,0)-(w,h)-(0,h) exactly onto quad (tl, tr, br, bl)
     ------------------------------------------------------------------------ */
  function adj3(m) {
    return [
      m[4] * m[8] - m[5] * m[7],
      m[2] * m[7] - m[1] * m[8],
      m[1] * m[5] - m[2] * m[4],
      m[5] * m[6] - m[3] * m[8],
      m[0] * m[8] - m[2] * m[6],
      m[2] * m[3] - m[0] * m[5],
      m[3] * m[7] - m[4] * m[6],
      m[1] * m[6] - m[0] * m[7],
      m[0] * m[4] - m[1] * m[3],
    ];
  }

  function mul3(a, b) {
    const c = new Array(9);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        c[i * 3 + j] =
          a[i * 3 + 0] * b[0 * 3 + j] +
          a[i * 3 + 1] * b[1 * 3 + j] +
          a[i * 3 + 2] * b[2 * 3 + j];
      }
    }
    return c;
  }

  function mul3v(m, v) {
    return [
      m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
      m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
      m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
    ];
  }

  function basisToPoints(x1, y1, x2, y2, x3, y3, x4, y4) {
    const m = [x1, x2, x3, y1, y2, y3, 1, 1, 1];
    const v = mul3v(adj3(m), [x4, y4, 1]);
    return mul3(m, [v[0], 0, 0, 0, v[1], 0, 0, 0, v[2]]);
  }

  function quadToMatrix3d(w, h, tl, tr, br, bl) {
    const s = basisToPoints(0, 0, w, 0, w, h, 0, h);
    const d = basisToPoints(tl.x, tl.y, tr.x, tr.y, br.x, br.y, bl.x, bl.y);
    const t = mul3(d, adj3(s));
    const n = t[8] || 1;
    const m = t.map((x) => x / n);
    // Column-major 4x4 CSS matrix3d
    return `matrix3d(${m[0]},${m[3]},0,${m[6]},${m[1]},${m[4]},0,${m[7]},0,0,1,0,${m[2]},${m[5]},0,${m[8]})`;
  }

  /* ------------------------------------------------------------------------
     3D Hinge Physics: exact circular rotation of the top lip around bottom hinge
     ------------------------------------------------------------------------ */
  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  // Gravity-weighted hinge curve: heavy inertia tipping off vertical, accelerating slam
  function easeHeavyDrop(t) {
    // Smooth blend of slow start (tipping past dead center) into fast quadratic/cubic gravity fall
    return t < 0.25
      ? 0.96 * t * t * 1.4
      : Math.min(1, 0.084 + Math.pow((t - 0.25) / 0.75, 2.05) * 0.916);
  }

  /**
   * Computes projected top-left & top-right corners of the steel ramp door
   * as it rotates forward around its fixed bottom hinge line by theta (0 -> PI).
   *   theta = 0       -> upright CLOSED (matches CLOSED_QUAD exactly)
   *   theta = PI * 0.5 -> horizontal projecting directly toward camera
   *   theta = PI      -> lying flat on wet beach (matches OPEN_QUAD exactly)
   */
  function computeDoorQuad(thetaDeg) {
    const theta = (thetaDeg * Math.PI) / 180;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    // Subtle foreshortened bulge when slab points straight out toward viewer (~90 deg)
    const bulge = Math.pow(Math.max(0, sinT), 1.35);

    const bl = CLOSED_QUAD.bl;
    const br = CLOSED_QUAD.br;

    // Linear vertical projection from cosine + slight downward arc shift matching camera pitch
    const yL = lerp(CLOSED_QUAD.tl.y, OPEN_QUAD.tl.y, (1 - cosT) * 0.5);
    const yR = lerp(CLOSED_QUAD.tr.y, OPEN_QUAD.tr.y, (1 - cosT) * 0.5);

    // Perspective widening as the heavy top edge swings closer to the lens
    const baseXL = lerp(CLOSED_QUAD.tl.x, OPEN_QUAD.tl.x, (1 - cosT) * 0.5);
    const baseXR = lerp(CLOSED_QUAD.tr.x, OPEN_QUAD.tr.x, (1 - cosT) * 0.5);

    const flareX = 16 * bulge;
    const dropY = 12 * bulge;

    return {
      tl: { x: baseXL - flareX, y: yL + dropY },
      tr: { x: baseXR + flareX, y: yR + dropY },
      bl: { x: bl.x, y: bl.y },
      br: { x: br.x, y: br.y },
    };
  }

  function applyDoorPose(quad, opts = {}) {
    const {
      opacity = 1,
      shade = 0,
      glint = 0,
      lipOpacity = 0,
      lipThickness = 8,
      nudgeX = 0,
      nudgeY = 0,
    } = opts;

    const tl = { x: quad.tl.x + nudgeX, y: quad.tl.y + nudgeY };
    const tr = { x: quad.tr.x + nudgeX, y: quad.tr.y + nudgeY };
    const bl = { x: quad.bl.x + nudgeX, y: quad.bl.y + nudgeY };
    const br = { x: quad.br.x + nudgeX, y: quad.br.y + nudgeY };

    rampDoor.style.opacity = opacity.toFixed(3);
    rampDoor.style.transform = quadToMatrix3d(DOOR_SRC_W, DOOR_SRC_H, tl, tr, br, bl);
    rampDoorShade.style.opacity = clamp01(shade).toFixed(3);
    rampDoorGlint.style.opacity = clamp01(glint).toFixed(3);

    if (lipOpacity > 0.01) {
      // Subtle steel top edge bevel anchored cleanly along the top edge (tl -> tr)
      const ltl = { x: tl.x + 1.5, y: tl.y - lipThickness };
      const ltr = { x: tr.x - 1.5, y: tr.y - lipThickness };
      rampLip.style.opacity = lipOpacity.toFixed(3);
      rampLip.style.transform = quadToMatrix3d(DOOR_SRC_W, 12, ltl, ltr, tr, tl);
    } else {
      rampLip.style.opacity = "0";
    }
  }

  /* ------------------------------------------------------------------------
     Clip-path wipe (evenodd cutout!) on plate-closed so open soldiers & jeep
     emerge directly behind the falling steel ramp door!
     ------------------------------------------------------------------------ */
  function updateClosedPlateReveal(doorTopY, phase, slamFade) {
    const pct = (val, max) => `${((val / max) * 100).toFixed(2)}%`;

    if (phase === "closed") {
      plateClosed.style.opacity = "1";
      plateClosed.style.clipPath = "none";
      interiorShadow.style.opacity = "0";
      return;
    }

    if (phase === "dropping") {
      // Punch an exact evenodd window from top of boat opening down to the falling door's top lip!
      const topReveal = Math.max(150, Math.min(425, doorTopY));
      const leftPct = 24.4;
      const rightPct = doorTopY < 260 ? 67.2 : lerp(67.2, 76.5, clamp01((doorTopY - 260) / 140));

      if (doorTopY <= 425) {
        const yPct = pct(topReveal, STAGE_H);
        const topEdgePct = pct(146, STAGE_H);
        const rPct = rightPct.toFixed(2);
        plateClosed.style.opacity = "1";
        plateClosed.style.clipPath = `polygon(evenodd,
          0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%,
          ${leftPct}% ${topEdgePct}, ${rPct}% ${topEdgePct},
          ${rPct}% ${yPct}, ${leftPct}% ${yPct}, ${leftPct}% ${topEdgePct}
        )`;
      } else {
        // Past horizontal: widen the evenodd cutout smoothly across the wet beach to match open grate!
        const tBeach = clamp01((doorTopY - 425) / (668 - 425));
        const wipeY = lerp(425, 756, tBeach);
        const wipeLeft = lerp(24.0, 16.0, tBeach);
        const wipeRight = lerp(76.5, 86.0, tBeach);
        const topEdgePct = pct(146, STAGE_H);
        const yPct = pct(wipeY, STAGE_H);
        plateClosed.style.opacity = (1 - tBeach * 0.55).toFixed(3);
        plateClosed.style.clipPath = `polygon(evenodd,
          0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%,
          ${wipeLeft.toFixed(2)}% ${topEdgePct}, ${wipeRight.toFixed(2)}% ${topEdgePct},
          ${wipeRight.toFixed(2)}% ${yPct}, ${wipeLeft.toFixed(2)}% ${yPct}, ${wipeLeft.toFixed(2)}% ${topEdgePct}
        )`;
      }
      return;
    }

    // After slam: fade remaining outer sand/ocean edge seamlessly into open plate
    plateClosed.style.opacity = clamp01(1 - slamFade).toFixed(3);
    if (slamFade >= 0.99) {
      plateClosed.style.clipPath = "none";
    }
  }

  /* ------------------------------------------------------------------------
     Procedural VFX Assets (film grain tile, ocean shimmer seeds, coastal mist)
     ------------------------------------------------------------------------ */
  function initVFX() {
    // Reusable subtle monochrome film grain tile
    grainCanvas = document.createElement("canvas");
    grainCanvas.width = 256;
    grainCanvas.height = 256;
    const gctx = grainCanvas.getContext("2d");
    const img = gctx.createImageData(256, 256);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = 128 + (Math.random() - 0.5) * 90;
      d[i] = n;
      d[i + 1] = n - 4;
      d[i + 2] = n - 12;
      d[i + 3] = 24;
    }
    gctx.putImageData(img, 0, 0);

    // Subtle ocean wave glint positions (avoiding the center boat hull)
    shimmerSeeds = [];
    for (let i = 0; i < 42; i++) {
      const leftSide = Math.random() < 0.48;
      const x = leftSide ? Math.random() * 290 : 920 + Math.random() * 410;
      const y = 92 + Math.random() * 340;
      shimmerSeeds.push({
        x,
        y,
        w: 16 + Math.random() * 58,
        speed: 0.7 + Math.random() * 1.4,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.04 + Math.random() * 0.08,
      });
    }

    // Gentle low coastal mist drifting across the beach & lower surf
    mistPuffs = [];
    for (let i = 0; i < 9; i++) {
      mistPuffs.push({
        x: Math.random() * STAGE_W,
        y: 455 + Math.random() * 210,
        r: 130 + Math.random() * 190,
        vx: 10 + Math.random() * 18,
        alpha: 0.025 + Math.random() * 0.032,
      });
    }
  }

  /* ------------------------------------------------------------------------
     Splash / Wet Sand Impact Burst Generator (triggered at T_SLAM)
     ------------------------------------------------------------------------ */
  function spawnRampSplash() {
    const startX = OPEN_QUAD.tl.x - 10;
    const endX = OPEN_QUAD.tr.x + 10;

    // 1. High-energy water & foam spray shooting outward left, right, and upward
    for (let i = 0; i < 150; i++) {
      const u = Math.random();
      const x = lerp(startX, endX, u);
      const y = lerp(OPEN_QUAD.tl.y, OPEN_QUAD.tr.y, u) + (Math.random() - 0.5) * 14;

      // Stronger lateral spray wings near left & right corners
      const sideBias = u < 0.25 ? -1 : u > 0.75 ? 1 : (Math.random() - 0.5) * 0.9;
      const speed = 120 + Math.random() * 360;
      const isMist = i < 36;

      particles.push({
        type: isMist ? "mist" : Math.random() < 0.7 ? "water" : "sand",
        x,
        y,
        vx: sideBias * (70 + Math.random() * 210) + (Math.random() - 0.5) * 90,
        vy: isMist ? -(45 + Math.random() * 95) : -(120 + Math.random() * speed * 0.85),
        r: isMist ? 18 + Math.random() * 44 : 1.8 + Math.random() * 4.5,
        life: 0,
        maxLife: isMist ? 0.85 + Math.random() * 0.75 : 0.45 + Math.random() * 0.65,
        alpha: isMist ? 0.28 + Math.random() * 0.2 : 0.55 + Math.random() * 0.4,
      });
    }

    // 2. Low side plumes exploding sharply off both wet corners of the steel ramp
    for (const side of [-1, 1]) {
      const cx = side < 0 ? OPEN_QUAD.tl.x + 12 : OPEN_QUAD.tr.x - 12;
      const cy = side < 0 ? OPEN_QUAD.tl.y - 4 : OPEN_QUAD.tr.y - 4;
      for (let j = 0; j < 42; j++) {
        particles.push({
          type: j < 10 ? "mist" : "water",
          x: cx + (Math.random() - 0.5) * 30,
          y: cy + (Math.random() - 0.5) * 14,
          vx: side * (170 + Math.random() * 340),
          vy: -(95 + Math.random() * 270),
          r: j < 10 ? 22 + Math.random() * 38 : 2.2 + Math.random() * 5.8,
          life: 0,
          maxLife: j < 10 ? 0.9 + Math.random() * 0.5 : 0.55 + Math.random() * 0.58,
          alpha: j < 10 ? 0.34 : 0.7 + Math.random() * 0.28,
        });
      }
    }

    // 3. Expanding foam shockwave rings across wet beach
    shockwaves.push({
      x: (OPEN_QUAD.tl.x + OPEN_QUAD.tr.x) * 0.5,
      y: 662,
      rx: 340,
      ry: 24,
      life: 0,
      maxLife: 0.9,
    });
  }

  /* ------------------------------------------------------------------------
     Canvas Rendering: Winch Cables, Ocean Shimmer, Mist, Splash, Film Grain
     ------------------------------------------------------------------------ */
  function drawCables() {
    if (!currentDoor.visible) return;
    // Fade cables quickly once the ramp nears horizontal/flat so they drop naturally into hull shadows
    const cableAlpha = clamp01(1 - (currentDoor.angle - 55) / 68);
    if (cableAlpha <= 0.02) return;

    // Bilinear interpolation directly to the forged iron shackle rings on the steel door
    const topL = {
      x: lerp(currentDoor.tl.x, currentDoor.tr.x, SHACKLE_L_U),
      y: lerp(currentDoor.tl.y, currentDoor.tr.y, SHACKLE_L_U),
    };
    const botL = {
      x: lerp(currentDoor.bl.x, currentDoor.br.x, SHACKLE_L_U),
      y: lerp(currentDoor.bl.y, currentDoor.br.y, SHACKLE_L_U),
    };
    const lAttach = {
      x: lerp(topL.x, botL.x, SHACKLE_V),
      y: lerp(topL.y, botL.y, SHACKLE_V),
    };

    const topR = {
      x: lerp(currentDoor.tl.x, currentDoor.tr.x, SHACKLE_R_U),
      y: lerp(currentDoor.tl.y, currentDoor.tr.y, SHACKLE_R_U),
    };
    const botR = {
      x: lerp(currentDoor.bl.x, currentDoor.br.x, SHACKLE_R_U),
      y: lerp(currentDoor.bl.y, currentDoor.br.y, SHACKLE_R_U),
    };
    const rAttach = {
      x: lerp(topR.x, botR.x, SHACKLE_V),
      y: lerp(topR.y, botR.y, SHACKLE_V),
    };

    const slack = currentDoor.cableSlack;
    const drawWire = (a, b, side) => {
      const mx = (a.x + b.x) * 0.5 + side * slack * 9;
      const my = (a.y + b.y) * 0.5 + slack * 18;

      ctx.save();
      ctx.globalAlpha = cableAlpha;

      // Subtle dark shadow behind braided steel cable
      ctx.beginPath();
      ctx.moveTo(a.x + 1.5, a.y + 1.5);
      ctx.quadraticCurveTo(mx + 1.5, my + 1.5, b.x + 1.5, b.y + 1.5);
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = "rgba(12, 11, 8, 0.72)";
      ctx.stroke();

      // Main weathered steel winch cable
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(mx, my, b.x, b.y);
      ctx.lineWidth = 2.0;
      ctx.strokeStyle = "rgba(196, 187, 166, 0.72)";
      ctx.stroke();

      // Small iron shackle ring highlight
      ctx.beginPath();
      ctx.arc(b.x, b.y, 4.2, 0, Math.PI * 2);
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = "rgba(42, 39, 32, 0.9)";
      ctx.stroke();
      ctx.restore();
    };

    drawWire(SHEAVE_L, lAttach, -1);
    drawWire(SHEAVE_R, rAttach, 1);
  }

  function drawSoftSandShadow() {
    if (!currentDoor.visible || currentDoor.shadowStrength <= 0.01) return;
    const cx = (CLOSED_QUAD.bl.x + CLOSED_QUAD.br.x) * 0.5;
    const cy = 432 + currentDoor.shadowStrength * 95;
    const rx = 270 + currentDoor.shadowStrength * 145;
    const ry = 42 + currentDoor.shadowStrength * 140;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
    g.addColorStop(0, `rgba(14, 13, 10, ${(currentDoor.shadowStrength * 0.52).toFixed(3)})`);
    g.addColorStop(0.55, `rgba(14, 13, 10, ${(currentDoor.shadowStrength * 0.28).toFixed(3)})`);
    g.addColorStop(1, "rgba(14, 13, 10, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function renderVFX(nowSec, dt) {
    ctx.clearRect(0, 0, STAGE_W, STAGE_H);

    // 0. Feathered wet-sand shadow projected under the descending ramp slab
    drawSoftSandShadow();

    // 1. Subtle living ocean shimmer
    ctx.save();
    for (const s of shimmerSeeds) {
      const pulse = 0.5 + 0.5 * Math.sin(nowSec * s.speed + s.phase);
      const drift = Math.sin(nowSec * 0.35 + s.phase) * 8;
      ctx.fillStyle = `rgba(244, 236, 214, ${(s.alpha * pulse).toFixed(4)})`;
      ctx.fillRect(s.x + drift, s.y, s.w * (0.7 + pulse * 0.45), 1.6);
    }
    ctx.restore();

    // 2. Low drifting beach sea-mist
    ctx.save();
    for (const m of mistPuffs) {
      m.x += m.vx * dt;
      if (m.x - m.r > STAGE_W + 40) m.x = -m.r;
      const g = ctx.createRadialGradient(m.x, m.y, 10, m.x, m.y, m.r);
      g.addColorStop(0, `rgba(232, 224, 204, ${m.alpha})`);
      g.addColorStop(1, "rgba(232, 224, 204, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 3. Animated steel winch cables
    drawCables();

    // 4. Wet-sand foam shockwaves
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      const sw = shockwaves[i];
      sw.life += dt;
      const p = sw.life / sw.maxLife;
      if (p >= 1) {
        shockwaves.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - p, 2.2);
      ctx.save();
      ctx.strokeStyle = `rgba(238, 230, 210, ${((1 - p) * 0.38).toFixed(3)})`;
      ctx.lineWidth = lerp(7, 1.5, ease);
      ctx.beginPath();
      ctx.ellipse(sw.x, sw.y, sw.rx + ease * 195, sw.ry + ease * 52, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Splash water, mist plumes & wet sand particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.life += dt;
      const p = pt.life / pt.maxLife;
      if (p >= 1) {
        particles.splice(i, 1);
        continue;
      }
      if (pt.type === "mist") {
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vx *= 0.96;
        pt.vy *= 0.94;
        pt.r += dt * 48;
        const a = pt.alpha * (1 - p) * (p < 0.2 ? p / 0.2 : 1);
        const g = ctx.createRadialGradient(pt.x, pt.y, 2, pt.x, pt.y, pt.r);
        g.addColorStop(0, `rgba(234, 226, 206, ${a.toFixed(3)})`);
        g.addColorStop(1, "rgba(234, 226, 206, 0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        pt.vy += 680 * dt; // gravity
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        const a = pt.alpha * (1 - Math.pow(p, 1.4));
        ctx.fillStyle =
          pt.type === "water"
            ? `rgba(238, 231, 214, ${a.toFixed(3)})`
            : `rgba(82, 74, 58, ${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r * (1 - p * 0.25), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 6. Subtle 1944 film grain (shifted randomly every frame for authentic texture)
    if (grainCanvas) {
      grainOffset = (grainOffset + 73) % 256;
      const pattern = ctx.createPattern(grainCanvas, "repeat");
      if (pattern) {
        ctx.save();
        ctx.translate(-grainOffset, -(grainOffset * 0.5));
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, STAGE_W + 256, STAGE_H + 256);
        ctx.restore();
      }
    }
  }

  /* ------------------------------------------------------------------------
     Reset to closed 21+ gate state
     ------------------------------------------------------------------------ */
  function resetToClosed() {
    mode = "closed";
    fired = Object.create(null);
    particles = [];
    shockwaves = [];

    overlay.classList.remove("is-hidden");
    overlay.classList.add("state-closed");
    ageGate.classList.remove("is-leaving");
    deniedPanel.hidden = true;
    exitCurtain.style.opacity = "0";
    camera.style.transform = "";

    currentDoor = {
      tl: { ...CLOSED_QUAD.tl },
      tr: { ...CLOSED_QUAD.tr },
      bl: { ...CLOSED_QUAD.bl },
      br: { ...CLOSED_QUAD.br },
      angle: 0,
      cableSlack: 0,
      shadowStrength: 0,
      visible: true,
    };

    applyDoorPose(CLOSED_QUAD, { opacity: 1, shade: 0.04, glint: 0, lipOpacity: 0 });
    updateClosedPlateReveal(CLOSED_QUAD.tl.y, "closed", 0);
  }

  /* ------------------------------------------------------------------------
     Main Animation Tick
     ------------------------------------------------------------------------ */
  function tick(now) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000 || 0.016);
    lastFrame = now;
    const nowSec = now * 0.001;

    if (mode === "playing") {
      const elapsed = now - animStart;

      // Reduced-motion accessibility shortcut: graceful direct fade
      if (reducedMotion) {
        const p = clamp01(elapsed / 900);
        plateClosed.style.opacity = (1 - p).toFixed(3);
        rampDoor.style.opacity = (1 - p).toFixed(3);
        exitCurtain.style.opacity = (p > 0.6 ? (p - 0.6) / 0.4 : 0).toFixed(3);
        if (p >= 1) {
          finishIntro();
        }
        renderVFX(nowSec, dt);
        requestAnimationFrame(tick);
        return;
      }

      // 1. Latch release rattle (0 -> T_LATCH_END)
      if (elapsed < T_LATCH_END) {
        if (!fired.latch) {
          fired.latch = true;
          emit("latchRelease", { timeMs: elapsed });
        }
        const p = elapsed / T_LATCH_END;
        const shake = Math.sin(elapsed * 0.095) * (1 - p) * 2.8;
        const dropJolt = p > 0.55 ? (p - 0.55) * 4.5 : 0;

        applyDoorPose(CLOSED_QUAD, {
          opacity: 1,
          shade: 0.04 + p * 0.04,
          glint: 0,
          lipOpacity: clamp01(p * 0.8),
          lipThickness: 4 + p * 5,
          nudgeX: shake,
          nudgeY: dropJolt,
        });
        currentDoor.angle = 0;
        currentDoor.cableSlack = p * 0.4;
        currentDoor.visible = true;
        updateClosedPlateReveal(CLOSED_QUAD.tl.y + dropJolt, "closed", 0);
        camera.style.transform = `translate3d(0, ${(shake * 0.35).toFixed(2)}px, 0) scale(1.015)`;
      }

      // 2. Heavy 3D hinged drop (T_DROP_START -> T_SLAM)
      else if (elapsed < T_SLAM) {
        if (!fired.dropStart) {
          fired.dropStart = true;
          emit("rampDropStart", { timeMs: elapsed });
        }

        const tRaw = clamp01((elapsed - T_DROP_START) / (T_SLAM - T_DROP_START));
        const eased = easeHeavyDrop(tRaw);
        const thetaDeg = eased * 180;
        const quad = computeDoorQuad(thetaDeg);

        // Lighting response: darkens as outer face tilts toward shadow, glint near 35-70 deg
        const sinT = Math.sin((thetaDeg * Math.PI) / 180);
        const shade = 0.06 + (thetaDeg / 180) * 0.54;
        const glint = Math.max(0, 1 - Math.abs(thetaDeg - 48) / 38) * 0.55;
        const lipOpacity = clamp01(sinT * 1.25);
        const lipThickness = 4 + sinT * 6;

        // Backface realism: the outer stenciled face rotates out of sight edge-on past horizontal (~90 deg)
        // so "LAYNE MILITARIA" is never seen inverted/upside-down over the inner slatted deck.
        const doorOpacity = thetaDeg < 82 ? 1 : clamp01(1 - (thetaDeg - 82) / 16);

        applyDoorPose(quad, {
          opacity: doorOpacity,
          shade,
          glint,
          lipOpacity,
          lipThickness,
        });

        const shT = clamp01((thetaDeg - 15) / 115);
        currentDoor = {
          ...quad,
          angle: thetaDeg,
          cableSlack: clamp01(0.45 + Math.sin(tRaw * Math.PI * 3.5) * 0.35),
          shadowStrength: shT * (1 - clamp01((thetaDeg - 138) / 40)),
          visible: true,
        };

        // Top-down wipe revealing the real charging soldiers & Willys jeep behind the falling door
        const midTopY = (quad.tl.y + quad.tr.y) * 0.5;
        updateClosedPlateReveal(midTopY, "dropping", 0);

        // Dark interior mouth shadow fades quickly as bright open ocean air floods inside
        interiorShadow.style.opacity = (clamp01(thetaDeg / 38) * (1 - clamp01((thetaDeg - 52) / 62)) * 0.72).toFixed(3);

        // Subtle forward anticipation drift as door slams downward
        const camZoom = 1.015 + eased * 0.012;
        camera.style.transform = `translate3d(0, ${(eased * 2.5).toFixed(2)}px, 0) scale(${camZoom.toFixed(4)})`;
      }

      // 3. Impact slam, camera recoil, water/sand splash, then hero dolly push-in
      else {
        if (!fired.impact) {
          fired.impact = true;
          spawnRampSplash();
          emit("rampImpact", { timeMs: elapsed });
        }

        const postSlam = elapsed - T_SLAM;
        const slamFade = clamp01(postSlam / 280);
        currentDoor.visible = false;

        rampDoor.style.opacity = "0";
        rampLip.style.opacity = "0";
        interiorShadow.style.opacity = "0";
        sandShadow.style.opacity = "0";
        updateClosedPlateReveal(756, "open", slamFade);

        // Decaying heavy steel thud recoil shake
        let sx = 0;
        let sy = 0;
        if (postSlam < 440) {
          const decay = Math.pow(1 - postSlam / 440, 2);
          sy = Math.sin(postSlam * 0.068) * 10.5 * decay + 3.5 * decay;
          sx = Math.cos(postSlam * 0.052) * 3.8 * decay;
        }

        // Smooth cinematic push-in toward the charging soldiers & Willys jeep
        let pushScale = 1.027;
        let pushY = 0;
        if (elapsed >= T_PUSH_START) {
          if (!fired.troopReveal) {
            fired.troopReveal = true;
            emit("troopReveal", { timeMs: elapsed });
          }
          const tp = clamp01((elapsed - T_PUSH_START) / (T_COMPLETE - T_PUSH_START));
          const easePush = 1 - Math.pow(1 - tp, 1.85);
          pushScale = 1.027 + easePush * 0.145;
          pushY = -easePush * 16;
        }

        camera.style.transform = `translate3d(${sx.toFixed(2)}px, ${(sy + pushY).toFixed(2)}px, 0) scale(${pushScale.toFixed(4)})`;

        // Smooth final fade into the website
        if (elapsed >= T_FADE_START) {
          const fp = clamp01((elapsed - T_FADE_START) / (T_COMPLETE - T_FADE_START));
          exitCurtain.style.opacity = (fp * fp).toFixed(3);
        }

        if (elapsed >= T_COMPLETE) {
          finishIntro();
        }
      }
    }

    renderVFX(nowSec, dt);
    requestAnimationFrame(tick);
  }

  function startAnimation() {
    if (mode !== "closed") return;
    mode = "playing";
    animStart = performance.now();
    overlay.classList.remove("state-closed");
    ageGate.classList.add("is-leaving");
    emit("gateEnter", { timestamp: Date.now() });
  }

  function finishIntro() {
    if (mode === "complete") return;
    mode = "complete";
    overlay.classList.add("is-hidden");
    emit("complete", { timestamp: Date.now() });
  }

  function showDenied() {
    mode = "denied";
    ageGate.classList.add("is-leaving");
    deniedPanel.hidden = false;
    emit("under21", { timestamp: Date.now() });
  }

  function returnFromDenied() {
    mode = "closed";
    deniedPanel.hidden = true;
    ageGate.classList.remove("is-leaving");
  }

  /* ------------------------------------------------------------------------
     Wire controls & expose clean public API for website + sound effects
     ------------------------------------------------------------------------ */
  btnEnter.addEventListener("click", startAnimation);
  btnExit.addEventListener("click", showDenied);
  btnReturn.addEventListener("click", returnFromDenied);
  if (btnReplay) {
    btnReplay.addEventListener("click", resetToClosed);
  }

  // Allow Enter key to confirm when focused on the gate (and not inside denied screen)
  window.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && mode === "closed" && document.activeElement !== btnExit) {
      startAnimation();
    }
  });

  window.addEventListener("resize", layoutStage);

  window.LayneIntro = {
    on(eventName, handler) {
      if (typeof handler !== "function") return;
      (listeners[eventName] = listeners[eventName] || []).push(handler);
    },
    off(eventName, handler) {
      const list = listeners[eventName];
      if (!list) return;
      listeners[eventName] = list.filter((fn) => fn !== handler);
    },
    replay: resetToClosed,
    enter: startAnimation,
    getState: () => mode,
  };

  // Boot
  initVFX();
  layoutStage();
  resetToClosed();
  lastFrame = performance.now();
  requestAnimationFrame(tick);
})();
