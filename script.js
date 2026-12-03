(() => {
  const canvas = document.getElementById("sky");
  const ctx = canvas.getContext("2d", { alpha: true });
  const revealLayer = document.getElementById("reveal-layer");

  const prefersReducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
  ).matches;

  // Easily tunable parameters for the night-sky / visual-noise balance
  const CONFIG = {
    starAreaDivisor: 300, // Pixels² per star — scales star count proportionally to screen area
    minStars: 80,
    maxStars: 9000,
    noiseAreaDivisor: 2400, // Ephemeral visual-noise specks, proportional to screen area
    minNoise: 20,
    maxNoise: 1200,
    globalDriftSpeed: prefersReducedMotion ? 1.5 : 7.5, // Slow collective bottom-right -> top-left drift (px/sec)
    driftSpeed: prefersReducedMotion ? 0.6 : 2.6, // Subtle individual wander (px/sec)
    repelRadius: 135,
    repelStrength: prefersReducedMotion ? 18 : 200,
    maxPushSpeed: 420,
    vanishInner: 0,
    vanishOuter: 0,
    revealRadius: 185,
    bounceRestitution: 0.92,
    maxSparks: 260,
  };

  // Subtle nocturnal tints: mostly starlight white/silver with understated cool & warm hints
  const STAR_PALETTE = [
    [236, 239, 246], // starlight white
    [232, 236, 245], // moonlight silver
    [206, 218, 244], // soft cool blue
    [198, 210, 238], // muted nocturnal blue
    [216, 210, 238], // whisper violet
    [210, 228, 240], // pale ice
    [240, 232, 218], // faint warm cream
  ];

  let width = 0;
  let height = 0;
  let dpr = 1;
  let stars = [];
  let noiseMotes = [];
  let sparks = [];

  const textMask = {
    canvas: document.createElement("canvas"),
    alpha: null,
    boxX: 0,
    boxY: 0,
    boxW: 0,
    boxH: 0,
    ready: false,
  };

  const pointer = {
    active: false,
    initialized: false,
    targetX: -9999,
    targetY: -9999,
    x: -9999,
    y: -9999,
    strength: 0,
  };

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function fillTextTracked(mctx, text, centerX, centerY, tracking) {
    if (!tracking || Math.abs(tracking) < 0.05) {
      mctx.textAlign = "center";
      mctx.fillText(text, centerX, centerY);
      return;
    }
    const chars = Array.from(text);
    const widths = chars.map((ch) => mctx.measureText(ch).width);
    const totalWidth =
      widths.reduce((sum, w) => sum + w, 0) + tracking * (chars.length - 1);
    let x = centerX - totalWidth / 2;
    mctx.textAlign = "left";
    for (let i = 0; i < chars.length; i++) {
      mctx.fillText(chars[i], x, centerY);
      x += widths[i] + tracking;
    }
  }

  function buildTextMask() {
    const els = Array.from(revealLayer.querySelectorAll(".title, .subtitle"));
    if (els.length === 0 || width <= 0 || height <= 0) {
      textMask.ready = false;
      return;
    }

    const canvasRect = canvas.getBoundingClientRect();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    const entries = els.map((el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const padLeft = parseFloat(style.paddingLeft) || 0;
      const padRight = parseFloat(style.paddingRight) || 0;
      const left = rect.left - canvasRect.left;
      const top = rect.top - canvasRect.top;
      const right = left + rect.width;
      const bottom = top + rect.height;

      minX = Math.min(minX, left);
      minY = Math.min(minY, top);
      maxX = Math.max(maxX, right);
      maxY = Math.max(maxY, bottom);

      return {
        text: el.textContent || "",
        centerX: left + padLeft + (rect.width - padLeft - padRight) / 2,
        centerY: top + rect.height / 2,
        font: `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
        tracking: parseFloat(style.letterSpacing) || 0,
      };
    });

    const margin = 12;
    const boxX = Math.max(0, Math.floor(minX - margin));
    const boxY = Math.max(0, Math.floor(minY - margin));
    const boxW = Math.min(Math.ceil(width) - boxX, Math.ceil(maxX + margin) - boxX);
    const boxH = Math.min(Math.ceil(height) - boxY, Math.ceil(maxY + margin) - boxY);

    if (boxW <= 0 || boxH <= 0) {
      textMask.ready = false;
      return;
    }

    textMask.canvas.width = boxW;
    textMask.canvas.height = boxH;
    const mctx = textMask.canvas.getContext("2d", { willReadFrequently: true });
    mctx.clearRect(0, 0, boxW, boxH);
    mctx.fillStyle = "#ffffff";
    mctx.textBaseline = "middle";

    for (const entry of entries) {
      mctx.font = entry.font;
      fillTextTracked(
        mctx,
        entry.text,
        entry.centerX - boxX,
        entry.centerY - boxY,
        entry.tracking
      );
    }

    const data = mctx.getImageData(0, 0, boxW, boxH).data;
    const alpha = new Uint8Array(boxW * boxH);
    for (let i = 0, p = 3; i < alpha.length; i++, p += 4) {
      alpha[i] = data[p];
    }

    textMask.alpha = alpha;
    textMask.boxX = boxX;
    textMask.boxY = boxY;
    textMask.boxW = boxW;
    textMask.boxH = boxH;
    textMask.ready = true;
  }

  function isTextSolid(x, y) {
    if (!textMask.ready) return false;
    const lx = Math.floor(x) - textMask.boxX;
    const ly = Math.floor(y) - textMask.boxY;
    if (lx < 0 || lx >= textMask.boxW || ly < 0 || ly >= textMask.boxH) {
      return false;
    }
    return textMask.alpha[ly * textMask.boxW + lx] > 48;
  }

  function getTextNormal(x, y, fallbackVx, fallbackVy) {
    const cx = Math.floor(x) - textMask.boxX;
    const cy = Math.floor(y) - textMask.boxY;
    let nx = 0;
    let ny = 0;

    for (let dy = -2; dy <= 2; dy++) {
      const py = cy + dy;
      if (py < 0 || py >= textMask.boxH) continue;
      const rowOffset = py * textMask.boxW;
      for (let dx = -2; dx <= 2; dx++) {
        if (dx === 0 && dy === 0) continue;
        const px = cx + dx;
        if (px < 0 || px >= textMask.boxW) continue;
        const a = textMask.alpha[rowOffset + px];
        if (a > 0) {
          nx -= dx * a;
          ny -= dy * a;
        }
      }
    }

    const len = Math.hypot(nx, ny);
    if (len > 0.001) {
      return [nx / len, ny / len];
    }
    const vLen = Math.hypot(fallbackVx, fallbackVy) || 1;
    return [-fallbackVx / vLen, -fallbackVy / vLen];
  }

  function spawnSparks(x, y, nx, ny, impactSpeed, starColor) {
    if (prefersReducedMotion) return;
    const count = impactSpeed > 70 ? Math.floor(rand(4, 7)) : Math.floor(rand(2, 5));
    const baseAngle = Math.atan2(ny, nx);
    const speedBoost = clamp(impactSpeed * 0.45, 22, 95);

    // Blend the star's nocturnal tint toward crisp starlight white for hot sparks
    const sparkColor = [
      Math.round(starColor[0] * 0.55 + 255 * 0.45),
      Math.round(starColor[1] * 0.55 + 255 * 0.45),
      Math.round(starColor[2] * 0.55 + 255 * 0.45),
    ];

    for (let i = 0; i < count; i++) {
      if (sparks.length >= CONFIG.maxSparks) {
        sparks.shift();
      }
      const angle = baseAngle + rand(-1.05, 1.05);
      const speed = rand(0.55, 1.35) * speedBoost;
      sparks.push({
        x,
        y,
        prevX: x,
        prevY: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        age: 0,
        duration: rand(0.2, 0.52),
        size: rand(0.65, 1.25),
        color: sparkColor,
      });
    }
  }

  function getScaledRadii() {
    const minDim = Math.min(width, height);
    const scale = clamp(minDim / 700, 0.72, 1.08);
    return {
      repel: CONFIG.repelRadius * scale,
      vanishInner: CONFIG.vanishInner * scale,
      vanishOuter: CONFIG.vanishOuter * scale,
      reveal: CONFIG.revealRadius * scale,
    };
  }

  function respawnAtBottomOrRight(star, pad) {
    // Weight bottom vs right edge proportionally by viewport dimensions for uniform density
    if (Math.random() < width / (width + height)) {
      star.x = rand(0, width + pad);
      star.y = height + rand(2, pad);
    } else {
      star.x = width + rand(2, pad);
      star.y = rand(0, height + pad);
    }
    star.vx = star.baseVx;
    star.vy = star.baseVy;
    star.bounceCooldown = 0;
  }

  function createStar(randomPhase = true) {
    const angle = rand(0, Math.PI * 2);
    const localSpeed = rand(0.25, 1) * CONFIG.driftSpeed;
    const isSlightlyBrighter = Math.random() < 0.14;
    const color = STAR_PALETTE[Math.floor(Math.random() * STAR_PALETTE.length)];

    // Collective slow drift from bottom-right toward top-left with subtle depth parallax
    const depthFactor = isSlightlyBrighter ? rand(0.95, 1.35) : rand(0.65, 1.15);
    const skyVx = -Math.SQRT1_2 * CONFIG.globalDriftSpeed * depthFactor;
    const skyVy = -Math.SQRT1_2 * CONFIG.globalDriftSpeed * depthFactor;
    const baseVx = skyVx + Math.cos(angle) * localSpeed;
    const baseVy = skyVy + Math.sin(angle) * localSpeed;

    let x = rand(0, width);
    let y = rand(0, height);
    for (let tries = 0; tries < 4; tries++) {
      if (!isTextSolid(x, y)) break;
      x = rand(0, width);
      y = rand(0, height);
    }

    return {
      x,
      y,
      baseVx,
      baseVy,
      vx: baseVx,
      vy: baseVy,
      wanderPhase: rand(0, Math.PI * 2),
      wanderRate: rand(0.18, 0.55),
      radius: isSlightlyBrighter ? rand(1.05, 1.5) : rand(0.45, 1.05),
      hasHalo: isSlightlyBrighter,
      color,
      // Slow fade-in / fade-out lifecycle so points vanish and emerge organically
      lifePhase: randomPhase ? rand(0, Math.PI * 2) : -Math.PI / 2,
      lifeRate: rand(0.18, 0.62) * (prefersReducedMotion ? 0.45 : 1),
      // Higher-frequency subtle scintillation / visual-noise flicker
      twinklePhase: rand(0, Math.PI * 2),
      twinkleRate: rand(1.3, 4.6),
      twinkleDepth: rand(0.18, 0.48),
      microDropTimer: rand(0.8, 5.5),
      microDropDuration: 0,
      maxAlpha:
        (isSlightlyBrighter ? rand(0.68, 0.96) : 0.28 + Math.pow(Math.random(), 1.35) * 0.54),
      wasDark: false,
      bounceCooldown: 0,
    };
  }

  function createNoiseMote(randomAge = false) {
    const radii = getScaledRadii();
    let x = rand(0, width);
    let y = rand(0, height);

    // Avoid blinking new noise motes directly inside the cursor's dark pocket
    if (pointer.strength > 0.15) {
      for (let tries = 0; tries < 6; tries++) {
        const dx = x - pointer.x;
        const dy = y - pointer.y;
        if (dx * dx + dy * dy > radii.vanishOuter * radii.vanishOuter) break;
        x = rand(0, width);
        y = rand(0, height);
      }
    }

    const duration = rand(0.4, 1.9);
    const moteSkyDrift = -Math.SQRT1_2 * CONFIG.globalDriftSpeed * 0.85;
    return {
      x,
      y,
      vx: moteSkyDrift + rand(-3, 3),
      vy: moteSkyDrift + rand(-3, 3),
      size: rand(0.55, 1.0),
      age: randomAge ? rand(0, duration) : 0,
      duration,
      maxAlpha: rand(0.06, 0.22),
      jitterRate: rand(9, 24),
      jitterPhase: rand(0, Math.PI * 2),
    };
  }

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    buildTextMask();

    const area = width * height;
    const targetStars = clamp(
      Math.floor(area / CONFIG.starAreaDivisor),
      CONFIG.minStars,
      CONFIG.maxStars
    );
    const targetNoise = clamp(
      Math.floor(area / CONFIG.noiseAreaDivisor),
      CONFIG.minNoise,
      CONFIG.maxNoise
    );

    if (stars.length === 0) {
      stars = Array.from({ length: targetStars }, () => createStar(true));
    } else {
      // Keep existing stars within new bounds and adjust count softly
      for (const s of stars) {
        if (s.x > width) s.x = rand(0, width);
        if (s.y > height) s.y = rand(0, height);
      }
      while (stars.length < targetStars) stars.push(createStar(true));
      if (stars.length > targetStars) stars.length = targetStars;
    }

    if (noiseMotes.length === 0) {
      noiseMotes = Array.from({ length: targetNoise }, () => createNoiseMote(true));
    } else {
      while (noiseMotes.length < targetNoise) noiseMotes.push(createNoiseMote(true));
      if (noiseMotes.length > targetNoise) noiseMotes.length = targetNoise;
    }

    const radii = getScaledRadii();
    revealLayer.style.setProperty("--reveal-radius", `${radii.reveal.toFixed(1)}px`);
  }

  function setPointerPosition(x, y) {
    pointer.targetX = x;
    pointer.targetY = y;
    pointer.active = true;
    if (!pointer.initialized) {
      pointer.x = x;
      pointer.y = y;
      pointer.initialized = true;
    }
  }

  window.addEventListener(
    "pointermove",
    (e) => {
      setPointerPosition(e.clientX, e.clientY);
    },
    { passive: true }
  );

  window.addEventListener(
    "pointerdown",
    (e) => {
      setPointerPosition(e.clientX, e.clientY);
    },
    { passive: true }
  );

  window.addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerType === "touch") {
        pointer.active = false;
      }
    },
    { passive: true }
  );

  document.addEventListener("pointerleave", () => {
    pointer.active = false;
  });

  window.addEventListener("blur", () => {
    pointer.active = false;
  });

  window.addEventListener("resize", resize);

  let lastTime = performance.now();

  function frame(now) {
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    const radii = getScaledRadii();

    // Smooth cursor tracking and fade
    if (pointer.initialized) {
      const posBlend = 1 - Math.exp(-14 * dt);
      pointer.x += (pointer.targetX - pointer.x) * posBlend;
      pointer.y += (pointer.targetY - pointer.y) * posBlend;
    }

    const targetStrength = pointer.active ? 1 : 0;
    const strengthRate = pointer.active ? 6.5 : 2.6;
    pointer.strength +=
      (targetStrength - pointer.strength) * (1 - Math.exp(-strengthRate * dt));
    if (pointer.strength < 0.001) pointer.strength = 0;

    ctx.clearRect(0, 0, width, height);

    const relax = 1 - Math.exp(-2.2 * dt);
    const pad = 16;

    // 1. Update and draw sparse drifting stars
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];

      // Subtle meandering drift
      s.wanderPhase += s.wanderRate * dt;
      const desiredVx = s.baseVx + Math.cos(s.wanderPhase) * 2.1;
      const desiredVy = s.baseVy + Math.sin(s.wanderPhase * 0.85) * 2.1;

      s.vx += (desiredVx - s.vx) * relax;
      s.vy += (desiredVy - s.vy) * relax;

      let cursorVisibility = 1;

      if (pointer.strength > 0.002) {
        const dx = s.x - pointer.x;
        const dy = s.y - pointer.y;
        const distSq = dx * dx + dy * dy;

        if (distSq < radii.repel * radii.repel) {
          const dist = Math.sqrt(distSq) || 0.001;

          // Subtly push stars away from the cursor
          const pushFactor = 1 - dist / radii.repel;
          const accel =
            pushFactor * pushFactor * CONFIG.repelStrength * pointer.strength * dt;
          s.vx += (dx / dist) * accel;
          s.vy += (dy / dist) * accel;

          const speedSq = s.vx * s.vx + s.vy * s.vy;
          if (speedSq > CONFIG.maxPushSpeed * CONFIG.maxPushSpeed) {
            const scale = CONFIG.maxPushSpeed / Math.sqrt(speedSq);
            s.vx *= scale;
            s.vy *= scale;
          }

          // Smoothly vanish in the dark pocket around the cursor
          if (dist < radii.vanishOuter) {
            const edgeFade = smoothstep(radii.vanishInner, radii.vanishOuter, dist);
            cursorVisibility = 1 - pointer.strength * (1 - edgeFade);
          }
        }
      }

      if (s.bounceCooldown > 0) s.bounceCooldown -= dt;

      const prevX = s.x;
      const prevY = s.y;
      const nextX = prevX + s.vx * dt;
      const nextY = prevY + s.vy * dt;

      // Slow fade in/out of view (computed before bounce so only visible stars spark)
      s.lifePhase += s.lifeRate * dt;
      const rawCycle = Math.sin(s.lifePhase) * 0.62 + 0.38;
      const lifeAlpha = clamp(rawCycle, 0, 1);

      let bounced = false;
      if (textMask.ready && lifeAlpha > 0) {
        const minSegX = Math.min(prevX, nextX);
        const maxSegX = Math.max(prevX, nextX);
        const minSegY = Math.min(prevY, nextY);
        const maxSegY = Math.max(prevY, nextY);

        if (
          maxSegX >= textMask.boxX - 2 &&
          minSegX <= textMask.boxX + textMask.boxW + 2 &&
          maxSegY >= textMask.boxY - 2 &&
          minSegY <= textMask.boxY + textMask.boxH + 2
        ) {
          const stepDist = Math.hypot(nextX - prevX, nextY - prevY);
          const steps = Math.min(8, Math.max(1, Math.ceil(stepDist / 1.5)));
          let lastFreeX = prevX;
          let lastFreeY = prevY;

          for (let step = 1; step <= steps; step++) {
            const t = step / steps;
            const sampleX = prevX + (nextX - prevX) * t;
            const sampleY = prevY + (nextY - prevY) * t;

            if (isTextSolid(sampleX, sampleY)) {
              const [nx, ny] = getTextNormal(sampleX, sampleY, s.vx, s.vy);
              const impactSpeed = Math.hypot(s.vx, s.vy);
              const dot = s.vx * nx + s.vy * ny;

              if (dot < 0) {
                const rest = CONFIG.bounceRestitution;
                s.vx = (s.vx - 2 * dot * nx) * rest;
                s.vy = (s.vy - 2 * dot * ny) * rest;

                // Ensure even slow-drifting stars visibly ricochet off the letters
                const outNormalSpeed = s.vx * nx + s.vy * ny;
                if (outNormalSpeed < 20) {
                  s.vx += nx * (20 - outNormalSpeed);
                  s.vy += ny * (20 - outNormalSpeed);
                }
              }

              s.x = lastFreeX + nx * 1.25;
              s.y = lastFreeY + ny * 1.25;
              bounced = true;

              if (s.bounceCooldown <= 0 && lifeAlpha > 0.14 && cursorVisibility > 0.15) {
                spawnSparks(sampleX, sampleY, nx, ny, impactSpeed, s.color);
                s.bounceCooldown = 0.2;
              }
              break;
            }

            lastFreeX = sampleX;
            lastFreeY = sampleY;
          }
        }
      }

      if (!bounced) {
        s.x = nextX;
        s.y = nextY;
      }

      // Respawn stars that exit the left or upper boundaries along the bottom or right edges
      if (s.x < -pad || s.y < -pad) {
        respawnAtBottomOrRight(s, pad);
      } else if (s.x > width + pad * 3 || s.y > height + pad * 3) {
        respawnAtBottomOrRight(s, pad);
      }

      // Quietly relocate occasionally while invisible so the sky never feels static
      if (lifeAlpha === 0) {
        if (!s.wasDark) {
          s.wasDark = true;
          if (Math.random() < 0.45) {
            let rx = rand(0, width);
            let ry = rand(0, height);
            if (isTextSolid(rx, ry)) {
              rx = rand(0, width);
              ry = rand(0, height);
            }
            s.x = rx;
            s.y = ry;
          }
        }
        continue;
      }
      s.wasDark = false;

      // Subtle starlight scintillation + occasional visual-noise flicker dip
      s.twinklePhase += s.twinkleRate * dt;
      const twinkle =
        1 - s.twinkleDepth * (0.5 + 0.5 * Math.sin(s.twinklePhase));

      let microFlicker = 1;
      if (!prefersReducedMotion) {
        s.microDropTimer -= dt;
        if (s.microDropTimer <= 0) {
          s.microDropDuration = rand(0.03, 0.11);
          s.microDropTimer = rand(1.1, 6.2);
        }
        if (s.microDropDuration > 0) {
          s.microDropDuration -= dt;
          microFlicker = rand(0.18, 0.72);
        }
      }

      const alpha =
        s.maxAlpha *
        Math.pow(lifeAlpha, 1.35) *
        twinkle *
        microFlicker *
        cursorVisibility;

      if (alpha <= 0.008) continue;

      const [r, g, b] = s.color;

      if (s.hasHalo && alpha > 0.12) {
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(alpha * 0.22).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.radius * 2.6, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Update and draw sparse ephemeral visual-noise motes
    for (let i = 0; i < noiseMotes.length; i++) {
      const m = noiseMotes[i];
      m.age += dt;
      if (m.age >= m.duration) {
        noiseMotes[i] = createNoiseMote(false);
        continue;
      }

      let cursorVisibility = 1;

      if (pointer.strength > 0.002) {
        const dx = m.x - pointer.x;
        const dy = m.y - pointer.y;
        const distSq = dx * dx + dy * dy;

        if (distSq < radii.repel * radii.repel) {
          const dist = Math.sqrt(distSq) || 0.001;
          const pushFactor = 1 - dist / radii.repel;
          m.x += (dx / dist) * pushFactor * 22 * pointer.strength * dt;
          m.y += (dy / dist) * pushFactor * 22 * pointer.strength * dt;

          if (dist < radii.vanishOuter) {
            const edgeFade = smoothstep(radii.vanishInner, radii.vanishOuter, dist);
            cursorVisibility = 1 - pointer.strength * (1 - edgeFade);
          }
        }
      }

      m.x += m.vx * dt;
      m.y += m.vy * dt;

      const progress = m.age / m.duration;
      const envelope = Math.sin(progress * Math.PI);
      const jitter = prefersReducedMotion
        ? 1
        : 0.55 + 0.45 * Math.sin(m.age * m.jitterRate + m.jitterPhase);
      const alpha = m.maxAlpha * envelope * jitter * cursorVisibility;

      if (alpha <= 0.008) continue;

      ctx.fillStyle = `rgba(220, 226, 238, ${alpha.toFixed(3)})`;
      ctx.fillRect(m.x, m.y, m.size, m.size);
    }

    // 3. Update and draw letter-bounce sparks
    if (sparks.length > 0) {
      const sparkDrag = Math.exp(-5.0 * dt);
      ctx.lineCap = "round";
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        sp.age += dt;
        if (sp.age >= sp.duration) {
          sparks.splice(i, 1);
          continue;
        }

        sp.prevX = sp.x;
        sp.prevY = sp.y;
        sp.vx *= sparkDrag;
        sp.vy *= sparkDrag;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;

        const life = 1 - sp.age / sp.duration;
        const alpha = Math.pow(life, 1.45) * 0.92;
        if (alpha <= 0.01) continue;

        const [r, g, b] = sp.color;
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(alpha * 0.8).toFixed(3)})`;
        ctx.lineWidth = sp.size * (0.45 + 0.55 * life);
        ctx.beginPath();
        ctx.moveTo(sp.prevX, sp.prevY);
        ctx.lineTo(sp.x, sp.y);
        ctx.stroke();

        ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size * 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    requestAnimationFrame(frame);
  }

  resize();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(buildTextMask);
  }
  requestAnimationFrame(frame);
})();
