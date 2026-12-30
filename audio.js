/**
 * Layne Militaria — Real-Audio Battle Sound Engine
 *
 * Plays genuine archival & studio recordings (zero synthesized gunshots/voices):
 *   - surf.mp3              Ocean beach surf ambience
 *   - mg-latch-bolt.mp3     Real .30 cal metallic bolt/latch clank
 *   - battle-mix.mp3        Real combat mix: men yelling/screaming + explosions + MG fire
 *   - mg-battle-bg.mp3      Heavy multi-gun automatic machine gun battle roar
 *   - mg-30cal.mp3          Water-cooled .30 cal Browning machine gun bursts
 *   - mg-50cal-ricochet.mp3 Sharp .50 cal bursts with steel bullet ricochets
 *   - medium-war.mp3        Heavy shell impacts & distant automatic fire
 *   - men-screaming.mp3     Raw male battle shriek accent
 *   - men-fight-yells.mp3   Layered panicked male voices yelling in combat chaos
 *
 * Hooked directly into window.LayneIntro lifecycle events.
 * Uses Web Audio API strictly for sample decoding, exact slice offsets,
 * stereo panning, and a dynamic low-pass filter sweep that "un-muffles"
 * the roaring beach battle as the heavy steel bow ramp drops open.
 */
(() => {
  "use strict";

  const AUDIO_FILES = {
    surf: "assets/audio/surf.mp3",
    latch: "assets/audio/mg-latch-bolt.mp3",
    battleMix: "assets/audio/battle-mix.mp3",
    mgBattle: "assets/audio/mg-battle-bg.mp3",
    mg30: "assets/audio/mg-30cal.mp3",
    mg50: "assets/audio/mg-50cal-ricochet.mp3",
    mediumWar: "assets/audio/medium-war.mp3",
    menScream: "assets/audio/men-screaming.mp3",
    menYells: "assets/audio/men-fight-yells.mp3",
  };

  let audioCtx = null;
  let masterGain = null;
  let battleBus = null;
  let doorFilter = null;
  let compressor = null;
  const buffers = Object.create(null);
  let activeSources = [];
  let surfSource = null;
  let surfGain = null;
  let preloadPromise = null;
  let muted = false;
  let stopTimer = null;

  const btnAudioToggle = document.getElementById("btn-audio-toggle");

  function ensureContext() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();

      // Master dynamics compressor so layered machine guns + screaming voices hit HARD without clipping
      compressor = audioCtx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 12;
      compressor.ratio.value = 4.5;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.14;

      masterGain = audioCtx.createGain();
      masterGain.gain.value = muted ? 0 : 0.92;

      // Dynamic door filter: battle starts muffled behind closed steel ramp (~380Hz)
      // and explodes wide open to 22kHz as the ramp swings down!
      doorFilter = audioCtx.createBiquadFilter();
      doorFilter.type = "lowpass";
      doorFilter.frequency.value = 22000;
      doorFilter.Q.value = 0.8;

      battleBus = audioCtx.createGain();
      battleBus.gain.value = 1.0;

      battleBus.connect(doorFilter);
      doorFilter.connect(compressor);
      compressor.connect(masterGain);
      masterGain.connect(audioCtx.destination);
    }

    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  async function fetchAndDecode(key, url) {
    if (buffers[key]) return buffers[key];
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const arr = await res.arrayBuffer();
      const ctx = ensureContext();
      if (!ctx) return null;
      buffers[key] = await ctx.decodeAudioData(arr);
      return buffers[key];
    } catch (err) {
      console.warn(`[LayneAudio] Could not load ${key} (${url}):`, err);
      return null;
    }
  }

  function preloadAll() {
    if (preloadPromise) return preloadPromise;
    preloadPromise = Promise.all(
      Object.entries(AUDIO_FILES).map(([key, url]) => fetchAndDecode(key, url))
    );
    return preloadPromise;
  }

  // Raw ArrayBuffer pre-cache so we don't even have to wait for AudioContext unlock to download
  const rawCache = Object.create(null);
  function prefetchRaw() {
    for (const [key, url] of Object.entries(AUDIO_FILES)) {
      if (rawCache[key]) continue;
      rawCache[key] = fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .catch(() => null);
    }
  }

  async function decodeFromPrefetch(key, url) {
    if (buffers[key]) return buffers[key];
    const ctx = ensureContext();
    if (!ctx) return null;
    let arr = rawCache[key] ? await rawCache[key] : null;
    if (!arr) {
      const res = await fetch(url);
      if (!res.ok) return null;
      arr = await res.arrayBuffer();
    } else {
      // Clone since decodeAudioData detaches the buffer
      arr = arr.slice(0);
    }
    try {
      buffers[key] = await ctx.decodeAudioData(arr);
      return buffers[key];
    } catch (err) {
      console.warn(`[LayneAudio] Decode failed for ${key}:`, err);
      return null;
    }
  }

  async function ensureDecodedAll() {
    await Promise.all(
      Object.entries(AUDIO_FILES).map(([key, url]) => decodeFromPrefetch(key, url))
    );
  }

  function trackSource(src, gainNode) {
    activeSources.push({ src, gainNode });
    src.onended = () => {
      activeSources = activeSources.filter((item) => item.src !== src);
    };
  }

  /**
   * Plays a slice of a real decoded audio buffer routed through the battleBus or direct compressor.
   */
  function playClip(key, opts = {}) {
    const ctx = audioCtx;
    const buf = buffers[key];
    if (!ctx || !buf) return null;

    const {
      offset = 0,
      duration = undefined,
      delay = 0,
      gain = 0.8,
      rate = 1.0,
      pan = 0,
      fadeIn = 0.04,
      fadeOut = 0.6,
      bypassDoorFilter = false,
      highpassHz = 0,
      bandpassHz = 0,
      bandpassQ = 1.0,
      loop = false,
    } = opts;

    const now = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    src.loop = loop;

    let node = src;

    if (highpassHz > 0) {
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = highpassHz;
      node.connect(hp);
      node = hp;
    }

    if (bandpassHz > 0) {
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = bandpassHz;
      bp.Q.value = bandpassQ;
      node.connect(bp);
      node = bp;
    }

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gain, now + Math.max(0.005, fadeIn));

    if (duration && !loop) {
      const endAt = now + duration;
      const foStart = Math.max(now + fadeIn + 0.02, endAt - fadeOut);
      g.gain.setValueAtTime(gain, foStart);
      g.gain.exponentialRampToValueAtTime(0.0001, endAt);
    }

    node.connect(g);

    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p);
      p.connect(bypassDoorFilter ? compressor : battleBus);
    } else {
      g.connect(bypassDoorFilter ? compressor : battleBus);
    }

    const safeOffset = Math.min(offset, Math.max(0, buf.duration - 0.1));
    if (duration && !loop) {
      src.start(now, safeOffset, duration);
    } else {
      src.start(now, safeOffset);
    }

    trackSource(src, g);
    return { src, gainNode: g };
  }

  function startSurfBed() {
    const ctx = audioCtx;
    const buf = buffers.surf;
    if (!ctx || !buf || surfSource) return;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.linearRampToValueAtTime(0.16, ctx.currentTime + 0.8);

    src.connect(g);
    g.connect(masterGain);
    src.start(ctx.currentTime, 2.0);
    surfSource = src;
    surfGain = g;
  }

  function stopAll(fadeSec = 0.08) {
    if (stopTimer) {
      clearTimeout(stopTimer);
      stopTimer = null;
    }
    const ctx = audioCtx;
    if (!ctx) return;
    const now = ctx.currentTime;

    for (const item of activeSources) {
      try {
        item.gainNode.gain.cancelScheduledValues(now);
        item.gainNode.gain.setValueAtTime(Math.max(0.0001, item.gainNode.gain.value), now);
        item.gainNode.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
        item.src.stop(now + fadeSec + 0.03);
      } catch (_) {}
    }
    activeSources = [];

    if (surfSource && surfGain) {
      try {
        surfGain.gain.cancelScheduledValues(now);
        surfGain.gain.setValueAtTime(Math.max(0.0001, surfGain.gain.value), now);
        surfGain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
        surfSource.stop(now + fadeSec + 0.03);
      } catch (_) {}
      surfSource = null;
      surfGain = null;
    }
  }

  function fadeOutBattle(fadeSec = 1.45) {
    const ctx = audioCtx;
    if (!ctx) return;
    const now = ctx.currentTime;

    for (const item of activeSources) {
      try {
        item.gainNode.gain.cancelScheduledValues(now);
        item.gainNode.gain.setValueAtTime(Math.max(0.0001, item.gainNode.gain.value), now);
        item.gainNode.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
        item.src.stop(now + fadeSec + 0.05);
      } catch (_) {}
    }
    if (surfGain && surfSource) {
      try {
        surfGain.gain.cancelScheduledValues(now);
        surfGain.gain.setValueAtTime(Math.max(0.0001, surfGain.gain.value), now);
        surfGain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
        surfSource.stop(now + fadeSec + 0.05);
      } catch (_) {}
      surfSource = null;
      surfGain = null;
    }
  }

  /* ------------------------------------------------------------------------
     Event Handlers Wired to window.LayneIntro
     ------------------------------------------------------------------------ */
  function wireIntroHooks() {
    if (!window.LayneIntro) return;

    // 1. User clicks ENTER -> unlock AudioContext & fire immediately
    window.LayneIntro.on("gateEnter", async () => {
      stopAll(0.04);
      const ctx = ensureContext();
      if (!ctx) return;

      // Start muffled steel door state immediately
      doorFilter.frequency.setValueAtTime(360, ctx.currentTime);
      battleBus.gain.setValueAtTime(0.55, ctx.currentTime);

      await ensureDecodedAll();
      startSurfBed();

      // Only play if still inside the animation sequence
      if (window.LayneIntro.getState() !== "playing") return;

      // Crisp real metallic bolt/latch release sound pitched down like heavy Higgins steel dogs
      playClip("latch", {
        offset: 9.0,
        duration: 1.05,
        gain: 0.95,
        rate: 0.72,
        pan: -0.1,
        fadeIn: 0.01,
        fadeOut: 0.25,
        bypassDoorFilter: true,
      });
      playClip("latch", {
        offset: 10.7,
        duration: 0.85,
        delay: 0.08,
        gain: 0.78,
        rate: 0.65,
        pan: 0.14,
        fadeIn: 0.01,
        fadeOut: 0.25,
        bypassDoorFilter: true,
      });

      // Muffled roaring beach battle heard INSIDE the closed steel boat right before drop
      playClip("mgBattle", {
        offset: 0.4,
        duration: 5.5,
        gain: 0.75,
        pan: 0,
        fadeIn: 0.18,
        fadeOut: 1.2,
      });
      playClip("battleMix", {
        offset: 4.3,
        duration: 5.4,
        gain: 0.92,
        pan: -0.12,
        fadeIn: 0.15,
        fadeOut: 1.2,
      });
    });

    // 2. Heavy steel door breaks free -> un-muffle battle smoothly like opening a vault onto Omaha Beach!
    window.LayneIntro.on("rampDropStart", () => {
      const ctx = audioCtx;
      if (!ctx || !doorFilter || !battleBus) return;
      const now = ctx.currentTime;
      doorFilter.frequency.cancelScheduledValues(now);
      doorFilter.frequency.setValueAtTime(Math.max(360, doorFilter.frequency.value), now);
      doorFilter.frequency.exponentialRampToValueAtTime(19500, now + 0.92);

      battleBus.gain.cancelScheduledValues(now);
      battleBus.gain.setValueAtTime(battleBus.gain.value, now);
      battleBus.gain.linearRampToValueAtTime(1.15, now + 0.88);

      // Subtle rising male battle yell surging out as the ramp drops halfway open
      playClip("menScream", {
        offset: 0.0,
        duration: 2.3,
        delay: 0.35,
        gain: 0.52,
        rate: 0.94,
        pan: 0.36,
        fadeIn: 0.1,
        fadeOut: 0.45,
        highpassHz: 320,
      });
    });

    // 3. SLAM IMPACT! Full-fury layered real machine guns + screaming/yelling men!
    window.LayneIntro.on("rampImpact", () => {
      const ctx = audioCtx;
      if (!ctx) return;

      // Ensure door filter is completely wide open at impact
      doorFilter.frequency.setValueAtTime(22000, ctx.currentTime);
      battleBus.gain.setValueAtTime(1.15, ctx.currentTime);

      // Heavy shell/explosion boom matching the steel ramp slamming into the wet sand
      playClip("mediumWar", {
        offset: 2.0,
        duration: 4.5,
        gain: 0.92,
        pan: 0,
        fadeIn: 0.01,
        fadeOut: 1.35,
        bypassDoorFilter: true,
      });

      // Punchy water-cooled .30 cal Browning machine gun bursts (left flank)
      playClip("mg30", {
        offset: 3.1,
        duration: 3.8,
        gain: 0.86,
        pan: -0.58,
        fadeIn: 0.02,
        fadeOut: 0.85,
        bypassDoorFilter: true,
      });

      // Razor-sharp .50 cal automatic bursts with steel bullet ricochets (right flank)
      playClip("mg50", {
        offset: 0.25,
        duration: 3.6,
        delay: 0.22,
        gain: 0.88,
        pan: 0.6,
        fadeIn: 0.02,
        fadeOut: 0.9,
        bypassDoorFilter: true,
      });

      // Extra frantic screaming/yelling men charging ashore in the heat of battle
      // High-pass / bandpass filtered slightly so human voices slice cleanly through the gunfire!
      playClip("battleMix", {
        offset: 13.8,
        duration: 3.8,
        delay: 0.1,
        gain: 0.95,
        pan: 0.18,
        fadeIn: 0.05,
        fadeOut: 1.1,
        highpassHz: 260,
        bypassDoorFilter: true,
      });

      playClip("menYells", {
        offset: 8.6,
        duration: 3.6,
        delay: 0.05,
        gain: 0.68,
        rate: 0.97,
        pan: -0.32,
        fadeIn: 0.08,
        fadeOut: 1.15,
        bandpassHz: 1150,
        bandpassQ: 0.65,
        bypassDoorFilter: true,
      });

      // Second blistering male combat scream cutting across the right side during troop surge
      playClip("menScream", {
        offset: 0.0,
        duration: 2.0,
        delay: 0.72,
        gain: 0.56,
        rate: 0.88,
        pan: -0.46,
        fadeIn: 0.04,
        fadeOut: 0.55,
        highpassHz: 340,
        bypassDoorFilter: true,
      });
    });

    // 4. Smooth cinematic fade-out tail as the intro hands off to your website
    window.LayneIntro.on("complete", () => {
      fadeOutBattle(1.45);
    });
  }

  /* ------------------------------------------------------------------------
     Mute / Unmute UI Toggle
     ------------------------------------------------------------------------ */
  function updateToggleUI() {
    if (!btnAudioToggle) return;
    btnAudioToggle.classList.toggle("is-muted", muted);
    btnAudioToggle.setAttribute("aria-pressed", String(muted));
    btnAudioToggle.setAttribute("aria-label", muted ? "Unmute sound effects" : "Mute sound effects");
    const label = btnAudioToggle.querySelector(".audio-label");
    if (label) label.textContent = muted ? "Sound Off" : "Sound On";
  }

  if (btnAudioToggle) {
    btnAudioToggle.addEventListener("click", () => {
      muted = !muted;
      if (masterGain && audioCtx) {
        masterGain.gain.setTargetAtTime(muted ? 0 : 0.92, audioCtx.currentTime, 0.03);
      }
      updateToggleUI();
    });
    updateToggleUI();
  }

  // Expose tiny public helper
  window.LayneAudio = {
    setMuted(flag) {
      muted = !!flag;
      if (masterGain && audioCtx) {
        masterGain.gain.setTargetAtTime(muted ? 0 : 0.92, audioCtx.currentTime, 0.03);
      }
      updateToggleUI();
    },
    isMuted: () => muted,
    stop: () => stopAll(0.08),
    preload: preloadAll,
  };

  // Start downloading raw MP3 buffers immediately so Enter plays with zero delay
  prefetchRaw();
  wireIntroHooks();
})();
