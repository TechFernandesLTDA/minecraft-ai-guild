/**
 * TECHFERNANDES · Mirantia 3D — Voo Livre Criativo (estilo modo criativo do Minecraft).
 *
 * Carregado no iframe do visualizador (/viewer/) ANTES do index.js do prismarine-viewer.
 * Só ativa quando a câmera do slot é `freecam`.
 *
 *   W / ↑  avança        S / ↓  recua        A / ←  esquerda      D / →  direita
 *   Espaço / E  sobe     Shift / Q  desce    Ctrl (segurar)  turbo
 *   Arrastar com o mouse  olhar em volta     Roda do mouse   avançar/recuar
 *   Botão direito + arrastar  deslizar lateralmente
 *
 * Conforme a câmera se move, a posição é enviada ao hub (/api/mirantia/freecam_pos) para
 * que os chunks ao redor sejam carregados — o mapa "carrega" enquanto você voa.
 */
(function () {
  'use strict';
  const params = new URLSearchParams(window.location.search);
  if ((params.get('cam') || '') !== 'freecam') return;
  const slotKey = params.get('slotKey') || 'default:0';

  const WORLD_CENTER = { x: 0, z: 218 };
  const MAX_RADIUS = 950;        // 5× o antigo limite (190m -> 950m)
  const MIN_Y = 40;
  const MAX_Y = 200;
  const BASE_SPEED = 14;         // blocos/s (voo criativo do Minecraft)
  const TURBO_SPEED = 36;        // segurando Ctrl
  const WHEEL_STEP = 3.2;        // blocos por "clique" da roda
  const LOOK_AHEAD = 1.0;        // alvo da órbita colado à câmera = olhar em primeira pessoa

  let orbit = null;
  const keys = new Set();

  // ---------------------------------------------------------------------------
  // 1. Captura a instância do OrbitControls criada pelo index.js
  // ---------------------------------------------------------------------------
  function hookThree(THREE) {
    if (!THREE || THREE.__mirantiaFlightHooked) return;
    THREE.__mirantiaFlightHooked = true;
    let ctorRef = THREE.OrbitControls || null;
    const wrap = (ctor) => (ctor ? new Proxy(ctor, {
      construct(target, args, newTarget) {
        const inst = Reflect.construct(target, args, newTarget);
        orbit = inst;
        return inst;
      },
    }) : ctor);
    let wrapped = wrap(ctorRef);
    try {
      Object.defineProperty(THREE, 'OrbitControls', {
        configurable: true,
        enumerable: true,
        get() { return wrapped; },
        set(v) { ctorRef = v; wrapped = wrap(v); },
      });
    } catch (err) {
      console.warn('[Mirantia Voo Criativo] não foi possível observar OrbitControls:', err);
    }
  }

  const prevDesc = Object.getOwnPropertyDescriptor(window, 'THREE');
  if (window.THREE) {
    hookThree(window.THREE);
  } else {
    let threeRef;
    Object.defineProperty(window, 'THREE', {
      configurable: true,
      enumerable: true,
      get() { return prevDesc && prevDesc.get ? prevDesc.get() : threeRef; },
      set(v) {
        if (prevDesc && prevDesc.set) prevDesc.set(v);
        threeRef = v;
        hookThree(v);
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 2. Teclado (direto no iframe ou repassado pela página principal)
  // ---------------------------------------------------------------------------
  const FLY_CODES = new Set([
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space',
    'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  ]);
  function setKey(code, down) {
    if (!FLY_CODES.has(code)) return false;
    if (down) keys.add(code); else keys.delete(code);
    if (down) hideHelpSoon();
    return true;
  }
  window.addEventListener('keydown', (ev) => {
    if (setKey(ev.code, true)) ev.preventDefault();
  });
  window.addEventListener('keyup', (ev) => { setKey(ev.code, false); });
  window.addEventListener('blur', () => keys.clear());
  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'mirantia_fly_key' && typeof d.code === 'string') setKey(d.code, Boolean(d.down));
    if (d.type === 'mirantia_fly_reset') keys.clear();
  });

  // ---------------------------------------------------------------------------
  // 3. Ajuda na tela
  // ---------------------------------------------------------------------------
  let helpEl = null;
  let helpTimer = null;
  function showHelp() {
    if (helpEl || !document.body) return;
    helpEl = document.createElement('div');
    helpEl.setAttribute('role', 'note');
    helpEl.style.cssText = [
      'position:fixed', 'left:12px', 'bottom:12px', 'z-index:20', 'pointer-events:none',
      'font:600 12px/1.45 system-ui,-apple-system,Segoe UI,sans-serif', 'color:#f3f6fb',
      'background:rgba(10,16,28,.78)', 'border:1px solid rgba(255,255,255,.16)', 'border-radius:10px',
      'padding:9px 12px', 'max-width:min(92vw,420px)', 'transition:opacity .6s ease',
      'box-shadow:0 6px 22px rgba(0,0,0,.35)',
    ].join(';');
    helpEl.innerHTML = '<div style="font-weight:800;letter-spacing:.04em;margin-bottom:3px">VOO LIVRE CRIATIVO</div>'
      + 'WASD ou setas: mover · Espaço/E: subir · Shift/Q: descer<br>'
      + 'Ctrl: turbo · arrastar: olhar · roda: avançar · botão direito: deslizar';
    document.body.appendChild(helpEl);
    helpTimer = setTimeout(hideHelp, 12000);
  }
  function hideHelp() {
    if (!helpEl) return;
    helpEl.style.opacity = '0';
    const el = helpEl;
    setTimeout(() => el.remove(), 700);
  }
  function hideHelpSoon() {
    if (helpTimer) { clearTimeout(helpTimer); helpTimer = setTimeout(hideHelp, 4000); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showHelp);
  else showHelp();

  // ---------------------------------------------------------------------------
  // 4. Movimento por quadro
  // ---------------------------------------------------------------------------
  let lookAheadApplied = false;
  let lastTs = performance.now();
  let pendingWheel = 0;

  function clampPos(p) {
    const dx = p.x - WORLD_CENTER.x;
    const dz = p.z - WORLD_CENTER.z;
    const dist = Math.hypot(dx, dz);
    if (dist > MAX_RADIUS) {
      const k = MAX_RADIUS / dist;
      p.x = WORLD_CENTER.x + dx * k;
      p.z = WORLD_CENTER.z + dz * k;
    }
    p.y = Math.min(MAX_Y, Math.max(MIN_Y, p.y));
  }

  function applyLookAhead(cam, THREE) {
    // Converte a órbita distante inicial (câmera 28 blocos atrás do alvo) em visão de primeira pessoa
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    orbit.target.copy(cam.position).addScaledVector(dir, LOOK_AHEAD);
    orbit.enableZoom = false;          // a roda passa a voar para frente/trás
    orbit.minDistance = 0.01;
    orbit.maxDistance = LOOK_AHEAD * 4;
    orbit.screenSpacePanning = true;
    orbit.rotateSpeed = 0.45;
    orbit.update();
    lookAheadApplied = true;
  }

  function frame(ts) {
    window.requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    const THREE = window.THREE;
    if (!orbit || !orbit.object || !THREE) return;
    const cam = orbit.object;
    if (cam.far && cam.far < 1800) {
      cam.far = 1800;
      cam.updateProjectionMatrix();
    }
    const moving = keys.size > 0 || pendingWheel !== 0;
    if (!moving) { maybeSendPosition(cam.position); return; }
    if (!lookAheadApplied) applyLookAhead(cam, THREE);

    const fwd = new THREE.Vector3();
    cam.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();

    const has = (...codes) => codes.some((c) => keys.has(c));
    const speed = has('ControlLeft', 'ControlRight') ? TURBO_SPEED : BASE_SPEED;
    const move = new THREE.Vector3();
    if (has('KeyW', 'ArrowUp')) move.add(fwd);
    if (has('KeyS', 'ArrowDown')) move.sub(fwd);
    if (has('KeyD', 'ArrowRight')) move.add(right);
    if (has('KeyA', 'ArrowLeft')) move.sub(right);
    if (move.lengthSq() > 0) move.normalize().multiplyScalar(speed * dt);
    if (has('Space', 'KeyE')) move.y += speed * dt;
    if (has('ShiftLeft', 'ShiftRight', 'KeyQ')) move.y -= speed * dt;
    if (pendingWheel !== 0) {
      const look = new THREE.Vector3();
      cam.getWorldDirection(look);
      move.addScaledVector(look, pendingWheel);
      pendingWheel = 0;
    }

    const next = cam.position.clone().add(move);
    clampPos(next);
    const applied = next.sub(cam.position);
    cam.position.add(applied);
    orbit.target.add(applied);
    orbit.update();
    maybeSendPosition(cam.position);
  }
  window.requestAnimationFrame(frame);

  window.addEventListener('wheel', (ev) => {
    if (!orbit) return;
    ev.preventDefault();
    pendingWheel += (ev.deltaY < 0 ? 1 : -1) * WHEEL_STEP;
    hideHelpSoon();
  }, { passive: false });

  // ---------------------------------------------------------------------------
  // 5. Carregamento de chunks conforme o voo
  // ---------------------------------------------------------------------------
  let lastSent = null;
  let lastSentAt = 0;
  let inFlight = false;
  function maybeSendPosition(p) {
    const now = performance.now();
    if (inFlight || now - lastSentAt < 600) return;
    if (lastSent && Math.hypot(p.x - lastSent.x, p.z - lastSent.z) < 8 && Math.abs(p.y - lastSent.y) < 12) return;
    lastSentAt = now;
    lastSent = { x: p.x, y: p.y, z: p.z };
    inFlight = true;
    fetch('/api/mirantia/freecam_pos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slotKey, x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) }),
      keepalive: true,
    }).catch(() => {}).finally(() => { inFlight = false; });
  }
})();
