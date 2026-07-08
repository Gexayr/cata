(() => {
  const { Engine, World, Bodies, Body, Composite, Events, Vector } = Matter;

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  const scoreEl = document.getElementById('scoreVal');
  const highscoreEl = document.getElementById('highscoreVal');
  const stackedEl = document.getElementById('stackedVal');
  const ammoIconsEl = document.getElementById('ammoIcons');
  const restartBtn = document.getElementById('restartBtn');
  const rotateBtn = document.getElementById('rotateBtn');
  const bannerEl = document.getElementById('banner');
  const hintEl = document.getElementById('hint');

  // ---------------------------------------------------------------------
  // Tunable configuration
  // ---------------------------------------------------------------------
  const GROUND_Y = H - 60;
  const ANCHOR = { x: 170, y: GROUND_Y - 190 };
  const MAX_PULL_RADIUS = 140;
  const LAUNCH_VELOCITY_MULT = 0.24;
  const REF_MASS = 2;
  const GRAB_RADIUS = 46;
  const TOUCH_GRAB_BONUS = 34;
  const REST_SPEED_EPS = 0.06;
  const REST_FRAMES_REQUIRED = 40;
  const SCREENSHAKE_DECAY = 0.9;
  const BLOCK_W = 46;
  const BLOCK_H = 30;
  const TOWER_X = 690;

  const PROJECTILE_TYPES = {
    TV: { label: 'Old TV', emoji: '📺', mass: 5, restitution: 0.06, friction: 0.7, shape: 'rect', w: 62, h: 50, points: 150 },
    SHOE: { label: 'Sneaker', emoji: '👟', mass: 2, restitution: 0.35, friction: 0.5, shape: 'rect', w: 46, h: 26, points: 90, tumble: true },
    TOILET: { label: 'Toilet', emoji: '🚽', mass: 4.5, restitution: 0.05, friction: 0.8, shape: 'rect', w: 42, h: 54, points: 140 },
    LAPTOP: { label: 'Laptop', emoji: '💻', mass: 1.6, restitution: 0.2, friction: 0.4, shape: 'rect', w: 52, h: 34, points: 110, tumble: true },
    PAPER: { label: 'Toilet Paper', emoji: '🧻', mass: 0.4, restitution: 0.5, friction: 0.3, shape: 'circle', r: 15, points: 60 },
    CUP: { label: 'Cup', emoji: '☕', mass: 0.6, restitution: 0.15, friction: 0.35, shape: 'circle', r: 12, points: 70 },
  };
  const ITEM_KEYS = Object.keys(PROJECTILE_TYPES);

  // ---------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------
  const engine = Engine.create();
  engine.gravity.y = 1;
  const world = engine.world;

  let score = 0;
  let highScore = Number(localStorage.getItem('towerSmashHighScore') || 0);
  let stackedCount = 0;
  let ammoQueue = [];
  let currentType = null;
  let currentBody = null;
  let isDragging = false;
  let restFrames = 0;
  let allItemBodies = [];
  let armSwing = null;
  let highScoreToastTimer = null;

  const particles = [];
  const floatingTexts = [];
  let screenshake = { time: 0, mag: 0 };

  const STATE = { PRE_LAUNCH: 'PRE_LAUNCH', FLIGHT: 'FLIGHT' };
  let gameState = STATE.PRE_LAUNCH;

  highscoreEl.textContent = highScore;

  // ---------------------------------------------------------------------
  // World boundaries + fixed tower pedestal (static, indestructible)
  // ---------------------------------------------------------------------
  const ground = Bodies.rectangle(W / 2, GROUND_Y + 30, W + 200, 60, { isStatic: true, friction: 0.9 });
  const leftWall = Bodies.rectangle(-20, H / 2, 40, H * 2, { isStatic: true });
  const rightWall = Bodies.rectangle(W + 20, H / 2, 40, H * 2, { isStatic: true });
  World.add(world, [ground, leftWall, rightWall]);

  function buildTowerBase() {
    const cols = 2;
    const rows = 4;
    let y = GROUND_Y - BLOCK_H / 2;
    for (let r = 0; r < rows; r++) {
      const totalW = cols * (BLOCK_W + 2) - 2;
      let x = TOWER_X - totalW / 2 + BLOCK_W / 2;
      for (let c = 0; c < cols; c++) {
        const block = Bodies.rectangle(x, y, BLOCK_W - 1, BLOCK_H - 1, {
          isStatic: true,
          friction: 0.9,
          restitution: 0,
        });
        block.isTowerBlock = true;
        World.add(world, block);
        x += BLOCK_W + 2;
      }
      y -= BLOCK_H;
    }
  }
  buildTowerBase();

  // ---------------------------------------------------------------------
  // Ammo / projectile handling
  // ---------------------------------------------------------------------
  function refillAmmoIfNeeded() {
    if (ammoQueue.length <= 3) {
      for (let i = 0; i < 6; i++) {
        ammoQueue.push(ITEM_KEYS[Math.floor(Math.random() * ITEM_KEYS.length)]);
      }
    }
  }

  function updateAmmoUI() {
    ammoIconsEl.innerHTML = '';
    ammoQueue.slice(0, 6).forEach((key, i) => {
      const span = document.createElement('span');
      span.className = 'ammo-icon' + (i === 0 ? ' active' : '');
      span.textContent = PROJECTILE_TYPES[key].emoji;
      ammoIconsEl.appendChild(span);
    });
  }

  function spawnNextProjectile() {
    refillAmmoIfNeeded();
    const typeKey = ammoQueue[0];
    const type = PROJECTILE_TYPES[typeKey];
    currentType = typeKey;

    const opts = {
      friction: type.friction,
      restitution: type.restitution,
      density: type.mass / 100,
      isStatic: true,
    };
    currentBody = type.shape === 'circle'
      ? Bodies.circle(ANCHOR.x, ANCHOR.y, type.r, opts)
      : Bodies.rectangle(ANCHOR.x, ANCHOR.y, type.w, type.h, opts);
    currentBody.isProjectile = true;
    currentBody.itemType = typeKey;
    World.add(world, currentBody);
    allItemBodies.push(currentBody);
    gameState = STATE.PRE_LAUNCH;
    updateAmmoUI();
  }

  function resetGame() {
    for (const b of allItemBodies) World.remove(world, b);
    allItemBodies = [];
    score = 0;
    stackedCount = 0;
    ammoQueue = [];
    currentBody = null;
    isDragging = false;
    gameState = STATE.PRE_LAUNCH;
    bannerEl.classList.add('hidden');
    hintEl.style.opacity = '1';
    spawnNextProjectile();
  }

  // ---------------------------------------------------------------------
  // Pointer input / catapult drag
  // ---------------------------------------------------------------------
  function getPointerPos(evt) {
    const rect = canvas.getBoundingClientRect();
    const cx = (evt.touches ? evt.touches[0].clientX : evt.clientX) - rect.left;
    const cy = (evt.touches ? evt.touches[0].clientY : evt.clientY) - rect.top;
    return { x: (cx / rect.width) * W, y: (cy / rect.height) * H };
  }

  function dist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  canvas.addEventListener('contextmenu', (evt) => evt.preventDefault());

  canvas.addEventListener('pointerdown', (evt) => {
    if (gameState !== STATE.PRE_LAUNCH || !currentBody) return;
    const p = getPointerPos(evt);
    const isCoarse = evt.pointerType === 'touch' || evt.pointerType === 'pen';
    const grab = GRAB_RADIUS + 20 + (isCoarse ? TOUCH_GRAB_BONUS : 0);
    if (dist(p, currentBody.position) <= grab) {
      isDragging = true;
      hintEl.style.opacity = '0';
      canvas.setPointerCapture(evt.pointerId);
    }
  });

  window.addEventListener('pointermove', (evt) => {
    if (!isDragging || !currentBody) return;
    const p = getPointerPos(evt);
    const d = Math.min(dist(p, ANCHOR), MAX_PULL_RADIUS);
    const angle = Math.atan2(p.y - ANCHOR.y, p.x - ANCHOR.x);
    const nx = ANCHOR.x + Math.cos(angle) * d;
    const ny = ANCHOR.y + Math.sin(angle) * d;
    Body.setPosition(currentBody, { x: nx, y: ny });
  });

  function endDrag() {
    if (!isDragging || !currentBody) return;
    isDragging = false;
    launchCurrentProjectile();
  }

  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  function launchCurrentProjectile() {
    const type = PROJECTILE_TYPES[currentType];
    const dx = ANCHOR.x - currentBody.position.x;
    const dy = ANCHOR.y - currentBody.position.y;
    const pullDist = Math.min(Math.hypot(dx, dy), MAX_PULL_RADIUS);
    if (pullDist < 6) return;

    const angle = Math.atan2(dy, dx);
    const massFactor = Math.min(1.3, Math.max(0.45, Math.sqrt(REF_MASS / type.mass)));
    const speed = pullDist * LAUNCH_VELOCITY_MULT * massFactor;

    const releaseAngle = Math.atan2(currentBody.position.y - ANCHOR.y, currentBody.position.x - ANCHOR.x);
    armSwing = { angle: releaseAngle, timer: 14 };

    Body.setStatic(currentBody, false);
    Body.setVelocity(currentBody, { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed });
    Body.setAngularVelocity(currentBody, type.tumble ? (Math.random() - 0.5) * 0.6 : 0);

    gameState = STATE.FLIGHT;
    restFrames = 0;
  }

  // ---------------------------------------------------------------------
  // Effects: particles, floating text, screenshake
  // ---------------------------------------------------------------------
  function spawnParticles(x, y, color, count = 10) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = 1 + Math.random() * 3;
      particles.push({
        x, y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - 1,
        size: 2 + Math.random() * 3,
        color,
        alpha: 1,
        life: 22 + Math.random() * 14,
      });
    }
  }

  function spawnFloatingText(x, y, text, color) {
    floatingTexts.push({ x, y, text, color, alpha: 1, vy: -0.8 });
  }

  function triggerShake(mag) {
    screenshake.mag = Math.max(screenshake.mag, mag);
    screenshake.time = 20;
  }

  Events.on(engine, 'collisionStart', (evt) => {
    for (const pair of evt.pairs) {
      const relSpeed = Vector.magnitude(Vector.sub(pair.bodyA.velocity, pair.bodyB.velocity));
      const impact = relSpeed * (pair.bodyA.mass + pair.bodyB.mass);
      if (impact > 60) triggerShake(Math.min(14, impact / 20));
    }
  });

  // ---------------------------------------------------------------------
  // Settling: award points only if the item comes to rest on the tower/stack
  // ---------------------------------------------------------------------
  function settleProjectile(body, typeKey) {
    const type = PROJECTILE_TYPES[typeKey];
    const landedOnTower = body.bounds.max.y < GROUND_Y - 6;
    Body.setStatic(body, true);

    if (landedOnTower) {
      score += type.points;
      stackedCount++;
      spawnFloatingText(body.position.x, body.position.y - 30, `+${type.points}`, '#4ade80');
      spawnParticles(body.position.x, body.bounds.max.y, 'rgba(255,255,255,0.5)', 8);
      if (score > highScore) {
        highScore = score;
        localStorage.setItem('towerSmashHighScore', String(highScore));
        bannerEl.textContent = 'New High Score!';
        bannerEl.className = 'banner-info';
        clearTimeout(highScoreToastTimer);
        highScoreToastTimer = setTimeout(() => bannerEl.classList.add('hidden'), 1500);
      }
    } else {
      spawnParticles(body.position.x, body.bounds.max.y, 'rgba(255,255,255,0.2)', 5);
    }
  }

  function resolveProjectile() {
    if (currentBody) settleProjectile(currentBody, currentType);
    currentBody = null;
    ammoQueue.shift();
    spawnNextProjectile();
  }

  // ---------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------
  let lastTime = performance.now();

  function step(now) {
    const delta = Math.min(33, now - lastTime);
    lastTime = now;

    Engine.update(engine, delta);

    if (gameState === STATE.FLIGHT) {
      if (!currentBody) {
        resolveProjectile();
      } else {
        const speed = Vector.magnitude(currentBody.velocity);
        const offscreen = currentBody.position.x > W + 100 || currentBody.position.x < -100 || currentBody.position.y > H + 200;
        if (speed < REST_SPEED_EPS || offscreen) {
          restFrames++;
        } else {
          restFrames = 0;
        }
        if (restFrames > REST_FRAMES_REQUIRED || offscreen) {
          resolveProjectile();
        }
      }
    }

    updateEffects(delta);
    render();

    scoreEl.textContent = score;
    highscoreEl.textContent = highScore;
    stackedEl.textContent = stackedCount;

    requestAnimationFrame(step);
  }

  function updateEffects(delta) {
    const dt = delta / 16.667;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 0.25 * dt;
      p.life -= dt;
      p.alpha = Math.max(0, p.life / 40);
      if (p.life <= 0) particles.splice(i, 1);
    }
    for (let i = floatingTexts.length - 1; i >= 0; i--) {
      const t = floatingTexts[i];
      t.y += t.vy * dt;
      t.alpha -= 0.012 * dt;
      if (t.alpha <= 0) floatingTexts.splice(i, 1);
    }
    if (screenshake.time > 0) {
      screenshake.time -= dt;
      screenshake.mag *= SCREENSHAKE_DECAY;
    } else {
      screenshake.mag = 0;
    }
    if (armSwing) {
      const restAngle = -1.15;
      armSwing.angle += (restAngle - armSwing.angle) * 0.3 * dt;
      armSwing.timer -= dt;
      if (armSwing.timer <= 0) armSwing = null;
    }
  }

  // ---------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------
  function drawBackground() {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#141a2b');
    g.addColorStop(1, '#0a0d16');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    for (let i = 0; i < 40; i++) {
      const x = (i * 97) % W;
      const y = (i * 53) % (GROUND_Y - 20);
      ctx.beginPath();
      ctx.arc(x, y, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#1c2436';
    ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
    ctx.fillStyle = 'rgba(108,139,255,0.15)';
    ctx.fillRect(0, GROUND_Y, W, 4);
  }

  function drawCatapult() {
    ctx.strokeStyle = '#6b4726';
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ANCHOR.x - 40, GROUND_Y);
    ctx.lineTo(ANCHOR.x, ANCHOR.y);
    ctx.lineTo(ANCHOR.x + 40, GROUND_Y);
    ctx.stroke();

    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(ANCHOR.x - 30, GROUND_Y - 10);
    ctx.lineTo(ANCHOR.x + 30, GROUND_Y - 10);
    ctx.stroke();

    let armAngle = null;
    let cupPos = null;
    if (currentBody && gameState === STATE.PRE_LAUNCH) {
      armAngle = Math.atan2(currentBody.position.y - ANCHOR.y, currentBody.position.x - ANCHOR.x);
      cupPos = currentBody.position;
    } else if (armSwing) {
      armAngle = armSwing.angle;
      const armLen = 70;
      cupPos = { x: ANCHOR.x + Math.cos(armAngle) * armLen, y: ANCHOR.y + Math.sin(armAngle) * armLen };
    }

    if (armAngle !== null) {
      ctx.strokeStyle = '#c98a4b';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(ANCHOR.x, ANCHOR.y);
      ctx.lineTo(cupPos.x, cupPos.y);
      ctx.stroke();

      ctx.fillStyle = '#5b3a1e';
      ctx.beginPath();
      ctx.arc(cupPos.x, cupPos.y, 14, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#4a3020';
    ctx.beginPath();
    ctx.arc(ANCHOR.x, ANCHOR.y, 8, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawGrabIndicator() {
    if (!currentBody || gameState !== STATE.PRE_LAUNCH || isDragging) return;
    const pulse = 3 * Math.sin(performance.now() / 220);
    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(currentBody.position.x, currentBody.position.y, GRAB_RADIUS + 4 + pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawTrajectory() {
    if (!isDragging || !currentBody) return;
    const type = PROJECTILE_TYPES[currentType];
    const dx = ANCHOR.x - currentBody.position.x;
    const dy = ANCHOR.y - currentBody.position.y;
    const pullDist = Math.min(Math.hypot(dx, dy), MAX_PULL_RADIUS);
    const angle = Math.atan2(dy, dx);
    const massFactor = Math.min(1.3, Math.max(0.45, Math.sqrt(REF_MASS / type.mass)));
    const speed = pullDist * LAUNCH_VELOCITY_MULT * massFactor;
    let vx = Math.cos(angle) * speed;
    let vy = Math.sin(angle) * speed;
    let x = currentBody.position.x;
    let y = currentBody.position.y;
    const g = engine.gravity.y * engine.gravity.scale * 1000;

    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    for (let i = 0; i < 16; i++) {
      x += vx * 2;
      y += vy * 2;
      vy += g * 2;
      if (y > GROUND_Y) break;
      ctx.beginPath();
      ctx.arc(x, y, 2.6 - i * 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawTowerBase() {
    for (const body of Composite.allBodies(world)) {
      if (!body.isTowerBlock) continue;
      const { x, y } = body.position;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(body.angle);
      ctx.fillStyle = '#8d8f96';
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.rect(-BLOCK_W / 2 + 0.5, -BLOCK_H / 2 + 0.5, BLOCK_W - 1, BLOCK_H - 1);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawItems() {
    for (const body of Composite.allBodies(world)) {
      const key = body.itemType;
      if (!key) continue;
      const type = PROJECTILE_TYPES[key];
      ctx.save();
      ctx.translate(body.position.x, body.position.y);
      ctx.rotate(body.angle);
      const size = type.shape === 'circle' ? type.r * 2.1 : Math.max(type.w, type.h) * 0.9;
      ctx.font = `${size}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(type.emoji, 0, 0);
      ctx.restore();
    }
  }

  function drawEffects() {
    for (const p of particles) {
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.textAlign = 'center';
    for (const t of floatingTexts) {
      ctx.globalAlpha = Math.max(0, t.alpha);
      ctx.fillStyle = t.color;
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;
  }

  function render() {
    ctx.save();
    if (screenshake.mag > 0.1) {
      ctx.translate((Math.random() - 0.5) * screenshake.mag, (Math.random() - 0.5) * screenshake.mag);
    }
    drawBackground();
    drawCatapult();
    drawGrabIndicator();
    drawTrajectory();
    drawTowerBase();
    drawItems();
    drawEffects();
    ctx.restore();
  }

  // ---------------------------------------------------------------------
  // Buttons
  // ---------------------------------------------------------------------
  restartBtn.addEventListener('click', resetGame);

  // Rotate-to-landscape: try the real Fullscreen + Orientation Lock APIs
  // (Android Chrome) and fall back to a CSS transform hack for browsers
  // that don't support them at all, e.g. iOS Safari.
  let landscapeForced = false;

  function syncRotateUI() {
    const isPortrait = window.innerWidth < window.innerHeight;
    const active = !!document.fullscreenElement || (landscapeForced && isPortrait);
    document.body.classList.toggle('force-landscape', landscapeForced && isPortrait && !document.fullscreenElement);
    rotateBtn.textContent = active ? '⟲ Undo Rotate' : '⟳ Rotate';
  }

  rotateBtn.addEventListener('click', async () => {
    if (document.fullscreenElement) {
      try { screen.orientation && screen.orientation.unlock && screen.orientation.unlock(); } catch (e) {}
      try { await document.exitFullscreen(); } catch (e) {}
      syncRotateUI();
      return;
    }
    if (landscapeForced) {
      landscapeForced = false;
      syncRotateUI();
      return;
    }
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
      if (!screen.orientation || !screen.orientation.lock) throw new Error('orientation lock unsupported');
      await screen.orientation.lock('landscape');
    } catch (e) {
      if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch (_) {} }
      landscapeForced = true;
    }
    syncRotateUI();
  });

  document.addEventListener('fullscreenchange', syncRotateUI);
  window.addEventListener('resize', syncRotateUI);
  window.addEventListener('orientationchange', syncRotateUI);
  syncRotateUI();

  resetGame();
  requestAnimationFrame(step);
})();
