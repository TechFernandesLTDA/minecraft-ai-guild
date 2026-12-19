/**
 * Mirantia 3D WebGL Enhancer v38.0 — TECHFERNANDES.
 *
 * Executa dentro de cada viewport `/viewer/` antes do bundle `index.js` do prismarine-viewer:
 *   1. Aplica a skin 3D 64x64 exclusiva (`/skins/<Agente>.png`, NearestFilter, dual-layer 3D)
 *      individualmente em Antigravity, Iris, Orion, Flora, Atlas e Vega;
 *   2. Renderiza Nuvens 3D de Pensamento Interno no cidadão em foco e Balões 3D de Fala ao conversar;
 *   3. Renderiza Brasões 3D de Propriedade acima das 6 Casas Individuais com a nota arquitetônica real;
 *   4. Renderiza Sol/Lua/Estrelas 3D, Coroa Orbital Nv.100+, Equipamentos 3D nas mãos, Raycaster The Sims e Foto HD.
 */
(() => {
  const AGENT_META = {
    Antigravity: { role: 'PREFEITO', color: '#38bdf8', accent: '#fbbf24' },
    Iris:        { role: 'ENGENHEIRA', color: '#f59e0b', accent: '#06b6d4' },
    Orion:       { role: 'ZELADOR', color: '#10b981', accent: '#a3e635' },
    Flora:       { role: 'CHEF & HORTA', color: '#f472b6', accent: '#fbbf24' },
    Atlas:       { role: 'MINERADOR', color: '#a78bfa', accent: '#38bdf8' },
    Vega:        { role: 'PAISAGISTA', color: '#2dd4bf', accent: '#ea580c' },
  };

  const urlParams = new URLSearchParams(window.location.search);
  let activeCamId = urlParams.get('cam') || 'auto_director';
  let currentTod = 6000;
  let nightVisionBoost = false;
  let thermalOverlay = true;
  let weatherTempC = 16;
  let weatherSeverity = 0;
  let generatorLevel = 2;
  let districtsData = [];
  let personalHousesData = [];
  let sprintBeaconsData = [];
  let socialLinksData = [];
  let stairsOverlayData = [];
  let stairsOverlaySig = '';
  // Bootstrap imediato dos telhados *_stairs direto da API (sem aguardar postMessage inicial)
  try {
    fetch('/api/mirantia/state', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.stairs_overlay) && d.stairs_overlay.length > 0) {
          stairsOverlayData = d.stairs_overlay;
        }
      })
      .catch(() => {});
  } catch {}
  let layerPrefs = { beacons: true, coop: true, houses: true };
  let qualityMode = 'ultra'; // VM-R28: 'ultra' | 'balanced'
  let pendingPhotoCapture = false;
  let agentVitals = {}; // name -> { hp, food, wisdomLevel, heldItem, action, thought, speech }

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'mirantia_capture_photo') {
      pendingPhotoCapture = true;
      return;
    }
    if (d.type === 'mirantia_sync') {
      if (typeof d.camId === 'string') activeCamId = d.camId;
      if (typeof d.timeOfDay === 'number') currentTod = d.timeOfDay;
      if (typeof d.nightVisionBoost === 'boolean') nightVisionBoost = d.nightVisionBoost;
      if (typeof d.thermalOverlay === 'boolean') thermalOverlay = d.thermalOverlay;
      if (typeof d.weatherTempC === 'number') weatherTempC = d.weatherTempC;
      if (typeof d.weatherSeverity === 'number') weatherSeverity = d.weatherSeverity;
      if (typeof d.generatorLevel === 'number') generatorLevel = d.generatorLevel;
      if (Array.isArray(d.districts)) districtsData = d.districts;
      if (Array.isArray(d.personalHouses)) personalHousesData = d.personalHouses;
      if (Array.isArray(d.sprintBeacons)) sprintBeaconsData = d.sprintBeacons;
      if (Array.isArray(d.socialLinks)) socialLinksData = d.socialLinks;
      if (Array.isArray(d.stairsOverlay)) stairsOverlayData = d.stairsOverlay;
      if (typeof d.qualityMode === 'string') qualityMode = d.qualityMode;
      if (d.layerPrefs && typeof d.layerPrefs === 'object') {
        layerPrefs = {
          beacons: d.layerPrefs.beacons !== false,
          coop: d.layerPrefs.coop !== false,
          houses: d.layerPrefs.houses !== false,
        };
      }
      if (d.vitals && typeof d.vitals === 'object') {
        agentVitals = d.vitals;
      }
    }
  });

  let pendingUsername = null;
  const origFillText = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
    if (x === 100 && y === 0 && typeof text === 'string' && text.trim()) {
      pendingUsername = text.trim();
    }
    return origFillText.apply(this, arguments);
  };

  function drawRoundedRect(ctx, rx, ry, rw, rh, rad) {
    ctx.beginPath();
    ctx.moveTo(rx + rad, ry);
    ctx.lineTo(rx + rw - rad, ry);
    ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + rad);
    ctx.lineTo(rx + rw, ry + rh - rad);
    ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - rad, ry + rh);
    ctx.lineTo(rx + rad, ry + rh);
    ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - rad);
    ctx.lineTo(rx, ry + rad);
    ctx.quadraticCurveTo(rx, ry, rx + rad, ry);
    ctx.closePath();
  }

  function wrapTwoLines(text, maxChars = 34) {
    const clean = String(text || '').trim();
    if (!clean) return [];
    if (clean.length <= maxChars) return [clean];
    const words = clean.split(' ');
    let l1 = '';
    let l2 = '';
    for (const w of words) {
      if ((l1 + ' ' + w).trim().length <= maxChars) {
        l1 = (l1 + ' ' + w).trim();
      } else {
        l2 = (l2 + ' ' + w).trim();
      }
    }
    if (l2.length > maxChars) l2 = l2.slice(0, maxChars - 1) + '…';
    return l1 ? [l1, l2].filter(Boolean) : [clean.slice(0, maxChars)];
  }

  function computePlumbobHex(info = {}, tod = 6000) {
    const hp = Number(info.hp ?? 20);
    const food = Number(info.food ?? 20);
    const isNight = tod >= 12542 && tod <= 23458;
    if (hp <= 8) return 0xef4444;             // Vermelho Alerta Crítico
    if (isNight && hp >= 12) return 0xc084fc; // Violeta Sonho REM Noturno
    if (hp <= 13 || food <= 8) return 0xf59e0b; // Âmbar Atenção / Fome
    return 0x10b981;                          // Verde Esmeralda Pleno (The Sims)
  }

  function drawHdNameplateAndBubbleCanvas(username, info = {}) {
    const meta = AGENT_META[username] || { role: 'VISITANTE', color: '#e2e8f0', accent: '#38bdf8' };
    const hp = Number(info.hp ?? 20);
    const food = Number(info.food ?? 20);
    const wisdomLv = Number(info.wisdomLevel || 0);
    const held = String(info.heldItem || '').replace('minecraft:', '');
    const actionLine = String(info.action || '').trim();
    const speechLines = wrapTwoLines(info.speech || '', 36);
    const thoughtLines = (!speechLines.length && info.isFocused && info.thought)
      ? wrapTwoLines(String(info.thought).replace(/^\[[^\]]+\]\s*/, ''), 38)
      : [];
    const hasSpeech = speechLines.length > 0;
    const hasThought = thoughtLines.length > 0;
    const hasBubble = hasSpeech || hasThought;

    const canvas = document.createElement('canvas');
    canvas.width = 580;
    canvas.height = hasBubble ? 298 : 186;
    const ctx = canvas.getContext('2d');

    const plateY = hasBubble ? 126 : 14;

    if (hasSpeech) {
      drawRoundedRect(ctx, 24, 10, 532, 96, 20);
      ctx.fillStyle = 'rgba(248, 250, 252, 0.96)';
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = meta.color;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(276, 106);
      ctx.lineTo(290, 122);
      ctx.lineTo(304, 106);
      ctx.closePath();
      ctx.fillStyle = 'rgba(248, 250, 252, 0.96)';
      ctx.fill();

      ctx.font = '700 22px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (speechLines.length === 1) {
        ctx.fillText(`"${speechLines[0]}"`, 290, 58);
      } else {
        ctx.fillText(`"${speechLines[0]}`, 290, 43);
        ctx.fillText(`${speechLines[1]}"`, 290, 74);
      }
    } else if (hasThought) {
      drawRoundedRect(ctx, 28, 10, 524, 92, 26);
      ctx.fillStyle = 'rgba(24, 16, 46, 0.92)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#c084fc';
      ctx.stroke();

      // Bolinhas de nuvem de pensamento estilo The Sims / Quadrinhos
      ctx.fillStyle = 'rgba(192, 132, 252, 0.92)';
      ctx.beginPath(); ctx.arc(286, 111, 5.5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(294, 121, 3.5, 0, Math.PI * 2); ctx.fill();

      ctx.font = '600 19px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#f3e8ff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (thoughtLines.length === 1) {
        ctx.fillText(`Pensando: ${thoughtLines[0]}`, 290, 56);
      } else {
        ctx.fillText(thoughtLines[0], 290, 42);
        ctx.fillText(thoughtLines[1], 290, 72);
      }
    }

    drawRoundedRect(ctx, 42, plateY, 496, 154, 24);
    ctx.fillStyle = hp <= 8 ? 'rgba(42, 10, 18, 0.90)' : 'rgba(9, 13, 24, 0.88)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = hp <= 8 ? '#ef4444' : meta.color;
    ctx.stroke();

    const isGrandmaster = wisdomLv >= 100;
    const lvTag = wisdomLv > 0 ? (isGrandmaster ? ` · ★ Nv.${wisdomLv}` : ` · Nv.${wisdomLv}`) : '';
    const heldTag = held ? ` · [${held}]` : '';
    const roleLine = `${meta.role}${lvTag}${heldTag}`;
    ctx.font = '800 19px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = isGrandmaster ? '#fbbf24' : meta.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(roleLine.slice(0, 38), 290, plateY + 11);

    ctx.font = '800 36px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(username, 290, plateY + 35);

    // Barras Duplas: HP (esquerda) e Nutrição (direita)
    const hpPct = Math.max(0, Math.min(1, hp / 20));
    const foodPct = Math.max(0, Math.min(1, food / 20));
    const barY = plateY + 86;

    ctx.fillStyle = 'rgba(148, 163, 184, 0.26)';
    ctx.fillRect(88, barY, 192, 9);
    ctx.fillStyle = hpPct > 0.45 ? '#10b981' : (hpPct > 0.25 ? '#f59e0b' : '#ef4444');
    ctx.fillRect(88, barY, Math.round(192 * hpPct), 9);

    ctx.fillStyle = 'rgba(148, 163, 184, 0.26)';
    ctx.fillRect(300, barY, 192, 9);
    ctx.fillStyle = foodPct > 0.4 ? '#38bdf8' : '#f59e0b';
    ctx.fillRect(300, barY, Math.round(192 * foodPct), 9);

    if (actionLine) {
      const shortAct = actionLine.length > 42 ? actionLine.slice(0, 41) + '…' : actionLine;
      ctx.font = '600 17px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(shortAct, 290, plateY + 114);
    }

    return { canvas, hasBubble };
  }

  function drawDistrictPinCanvas(d) {
    const canvas = document.createElement('canvas');
    canvas.width = 460;
    canvas.height = 118;
    const ctx = canvas.getContext('2d');
    const col = d.color || '#38bdf8';
    const eff = Math.max(0, Math.min(100, Number(d.efficiency_pct ?? 70)));

    drawRoundedRect(ctx, 12, 10, 436, 96, 18);
    ctx.fillStyle = 'rgba(8, 13, 24, 0.84)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = col;
    ctx.stroke();

    const shortName = String(d.name || 'Distrito').replace('Distrito ', '').toUpperCase();
    ctx.font = '800 18px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = col;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(shortName.slice(0, 28), 28, 22);

    ctx.font = '800 24px ui-monospace, Menlo, monospace';
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'right';
    ctx.fillText(`${eff}%`, 430, 20);

    ctx.fillStyle = 'rgba(148, 163, 184, 0.24)';
    ctx.fillRect(28, 56, 402, 8);
    ctx.fillStyle = eff >= 75 ? '#10b981' : (eff >= 48 ? col : '#f59e0b');
    ctx.fillRect(28, 56, Math.round(402 * (eff / 100)), 8);

    ctx.font = '600 16px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    ctx.fillText(`${d.steward || 'Guilda'} · ${d.heat_status || 'Ativo'}`, 28, 74);

    return canvas;
  }

  function installThreeHooks(THREE) {
    if (!THREE || THREE.__mirantiaHooked) return;
    THREE.__mirantiaHooked = true;

    const skinTextureCache = new Map();
    const trackedCitizens = new Set();

    function getAgentSkinTexture(username) {
      if (skinTextureCache.has(username)) return skinTextureCache.get(username);
      const loader = new THREE.TextureLoader();
      const tex = loader.load(`/skins/${encodeURIComponent(username)}.png?v=38`);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.flipY = false;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      skinTextureCache.set(username, tex);
      return tex;
    }

    function updateEntitySprite(entityRoot, sprite, username, info) {
      const { canvas, hasBubble } = drawHdNameplateAndBubbleCanvas(username, info);
      const plateTex = new THREE.Texture(canvas);
      plateTex.needsUpdate = true;
      const oldMap = sprite.material?.map;
      if (!sprite.userData.mirantiaCustomMat) {
        sprite.material = new THREE.SpriteMaterial({
          map: plateTex,
          transparent: true,
          depthTest: false,
        });
        sprite.userData.mirantiaCustomMat = true;
      } else {
        sprite.material.map = plateTex;
        sprite.material.needsUpdate = true;
        if (oldMap && oldMap.dispose) oldMap.dispose();
      }
      if (hasBubble) {
        sprite.scale.set(2.65, 1.36, 1);
        sprite.position.y = 3.18;
      } else {
        sprite.scale.set(2.32, 0.74, 1);
        sprite.position.y = 2.80;
      }
      sprite.renderOrder = 999;
      entityRoot.userData.lastPlateSig = [
        Math.round(info.hp ?? 20),
        Math.round(info.food ?? 20),
        info.wisdomLevel || 0,
        info.heldItem || '',
        String(info.action || '').slice(0, 36),
        info.speech || '',
      ].join('|');
    }

    function attachSimsPlumbobAndSelectionRing(entityRoot, username) {
      if (!AGENT_META[username] || entityRoot.userData.plumbobMesh) return;
      const meta = AGENT_META[username];

      // 1. Cristal 3D Plumbob (Octaedro alongado estilo The Sims)
      const plumbobGeo = new THREE.OctahedronGeometry(0.16, 0);
      const plumbobMat = new THREE.MeshLambertMaterial({
        color: 0x10b981,
        emissive: 0x064e3b,
        transparent: true,
        opacity: 0.92,
      });
      const plumbob = new THREE.Mesh(plumbobGeo, plumbobMat);
      plumbob.scale.set(0.85, 1.48, 0.85);
      plumbob.position.set(0, 2.24, 0);
      plumbob.userData.isMirantiaAux = true;
      origAdd.call(entityRoot, plumbob);
      entityRoot.userData.plumbobMesh = plumbob;

      // 2. Anel Luminoso de Seleção no Chão + Seta Direcional Frontal (-Z) (estilo Cities: Skylines / SimCity)
      const ringGroup = new THREE.Group();
      ringGroup.userData.isMirantiaAux = true;
      ringGroup.visible = false;
      const ringGeo = new THREE.RingGeometry(0.42, 0.58, 28);
      const ringMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(meta.color),
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.78,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(0, 0.06, 0);
      origAdd.call(ringGroup, ring);

      // v62.0: Seta direcional frontal (-Z) indicando para onde o cidadão está olhando/andando
      const arrowGeo = new THREE.ConeGeometry(0.14, 0.26, 3);
      const arrowMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(meta.color),
        transparent: true,
        opacity: 0.9,
      });
      const arrowMesh = new THREE.Mesh(arrowGeo, arrowMat);
      arrowMesh.rotation.x = -Math.PI / 2;
      arrowMesh.position.set(0, 0.07, -0.74);
      origAdd.call(ringGroup, arrowMesh);

      origAdd.call(entityRoot, ringGroup);
      entityRoot.userData.selectionRing = ringGroup;
      entityRoot.userData.selectionArrow = arrowMesh;

      // 3. Halo Pulsante de Socorro Crítico (HP <= 8)
      const emergGeo = new THREE.RingGeometry(0.62, 0.84, 32);
      const emergMat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.82,
      });
      const emergRing = new THREE.Mesh(emergGeo, emergMat);
      emergRing.rotation.x = -Math.PI / 2;
      emergRing.position.set(0, 0.08, 0);
      emergRing.visible = false;
      emergRing.userData.isMirantiaAux = true;
      origAdd.call(entityRoot, emergRing);
      entityRoot.userData.emergencyRing = emergRing;

      // 4. Aura Orbital Violeta de Sonhos REM Noturnos
      const remGeo = new THREE.RingGeometry(0.24, 0.30, 20);
      const remMat = new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.72,
      });
      const remHalo = new THREE.Mesh(remGeo, remMat);
      remHalo.rotation.x = Math.PI * 0.35;
      remHalo.position.set(0, 2.24, 0);
      remHalo.visible = false;
      remHalo.userData.isMirantiaAux = true;
      origAdd.call(entityRoot, remHalo);
      entityRoot.userData.remDreamHalo = remHalo;

      // 5. Coroa Orbital Dourada 3D de Grão-Mestre Bicameral (Sabedoria Nv. >= 100)
      const crownGeo = new THREE.RingGeometry(0.28, 0.36, 6);
      const crownMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.88,
      });
      const crownHalo = new THREE.Mesh(crownGeo, crownMat);
      crownHalo.rotation.x = -Math.PI / 2;
      crownHalo.position.set(0, 1.98, 0);
      crownHalo.visible = false;
      crownHalo.userData.isMirantiaAux = true;
      origAdd.call(entityRoot, crownHalo);

      // v64.0: Segundo anel interno contrarrotativo para cidadãos Lenda Nv. 200+
      const innerCrownGeo = new THREE.RingGeometry(0.18, 0.23, 6);
      const innerCrownMat = new THREE.MeshBasicMaterial({
        color: 0x7dd3fc,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
      });
      const innerCrownHalo = new THREE.Mesh(innerCrownGeo, innerCrownMat);
      innerCrownHalo.rotation.x = -Math.PI / 2;
      innerCrownHalo.position.set(0, 2.04, 0);
      innerCrownHalo.visible = false;
      innerCrownHalo.userData.isMirantiaAux = true;
      origAdd.call(entityRoot, innerCrownHalo);
      entityRoot.userData.legendInnerCrownHalo = innerCrownHalo;
      // 6. VM-R24: Sombra de Contato 3D sob os Pés (ancoragem visual realista no chão)
      const shadowGeo = new THREE.CircleGeometry(0.46, 20);
      const shadowMat = new THREE.MeshBasicMaterial({
        color: 0x050811,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
      contactShadow.rotation.x = -Math.PI / 2;
      contactShadow.position.set(0, 0.03, 0);
      contactShadow.userData.isMirantiaAux = true;
      origAdd.call(entityRoot, contactShadow);
      entityRoot.userData.contactShadow = contactShadow;

      // 7. VM-R10 / VM-R11: Emissor de Partículas Voxel 3D (faíscas de obra & poeira de passos)
      const SPARK_N = 10;
      const sparkPos = new Float32Array(SPARK_N * 3);
      const sparkGeo = new THREE.BufferGeometry();
      sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
      const sparkMat = new THREE.PointsMaterial({
        color: 0xfbbf24,
        size: 0.14,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
      sparkPoints.userData.isMirantiaAux = true;
      sparkPoints.frustumCulled = false;
      sparkPoints.visible = false;
      origAdd.call(entityRoot, sparkPoints);
      entityRoot.userData.workSparks = sparkPoints;
      entityRoot.userData.sparkSeeds = Array.from({ length: SPARK_N }, (_, i) => i * 0.63);

      entityRoot.userData.masterCrownHalo = crownHalo;
    }

    // =========================================================================
    // v57.0: RIG 3D NATIVO MINECRAFT (ESCALA 1:1 EM METROS, PIVÔS EXATOS, DUAL-LAYER 64x64)
    // Substitui o SkinnedMesh bugado do prismarine-viewer (cujos pivôs de ossos eram
    // somados sem subtrair o pai, descolando braços e cabeça ao animar!).
    // =========================================================================
    const MC_ELEM_FACES = [
      { dir: [0, 1, 0], u0: [0, 0, 1], v0: [0, 0, 0], u1: [1, 0, 1], v1: [0, 0, 1], corners: [[0,1,1,0,0],[1,1,1,1,0],[0,1,0,0,1],[1,1,0,1,1]] },
      { dir: [0,-1, 0], u0: [1, 0, 1], v0: [0, 0, 0], u1: [2, 0, 1], v1: [0, 0, 1], corners: [[1,0,1,0,0],[0,0,1,1,0],[1,0,0,0,1],[0,0,0,1,1]] },
      { dir: [1, 0, 0], u0: [0, 0, 0], v0: [0, 0, 1], u1: [0, 0, 1], v1: [0, 1, 1], corners: [[1,1,1,0,0],[1,0,1,0,1],[1,1,0,1,0],[1,0,0,1,1]] },
      { dir: [-1,0, 0], u0: [1, 0, 1], v0: [0, 0, 1], u1: [1, 0, 2], v1: [0, 1, 1], corners: [[0,1,0,0,0],[0,0,0,0,1],[0,1,1,1,0],[0,0,1,1,1]] },
      { dir: [0, 0,-1], u0: [0, 0, 1], v0: [0, 0, 1], u1: [1, 0, 1], v1: [0, 1, 1], corners: [[1,0,0,0,1],[0,0,0,1,1],[1,1,0,0,0],[0,1,0,1,0]] },
      { dir: [0, 0, 1], u0: [1, 0, 2], v0: [0, 0, 1], u1: [2, 0, 2], v1: [0, 1, 1], corners: [[0,0,1,0,1],[1,0,1,1,1],[0,1,1,0,0],[1,1,1,1,0]] },
    ];

    function buildMcPartMesh(cubes, pivotPx, mat) {
      const positions = [];
      const normals = [];
      const uvs = [];
      const indices = [];
      const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const [px, py, pz] = pivotPx;

      for (const c of cubes) {
        const inf = c.inflate || 0;
        const [ox, oy, oz] = c.origin;
        const [sx, sy, sz] = c.size;
        const [uvx, uvy] = c.uv;
        for (const f of MC_ELEM_FACES) {
          const ndx = positions.length / 3;
          for (const pt of f.corners) {
            const vx = (ox + pt[0] * sx + (pt[0] ? inf : -inf) - px) / 16;
            const vy = (oy + pt[1] * sy + (pt[1] ? inf : -inf) - py) / 16;
            const vz = (oz + pt[2] * sz + (pt[2] ? inf : -inf) - pz) / 16;
            const u = (uvx + dot3(pt[3] ? f.u1 : f.u0, c.size)) / 64;
            const v = (uvy + dot3(pt[4] ? f.v1 : f.v0, c.size)) / 64;
            positions.push(vx, vy, vz);
            normals.push(f.dir[0], f.dir[1], f.dir[2]);
            uvs.push(u, v);
          }
          indices.push(ndx, ndx + 1, ndx + 2, ndx + 2, ndx + 1, ndx + 3);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.isMirantiaAux = true;
      mesh.frustumCulled = false;
      return mesh;
    }

    function ensureNativeMinecraftRig3D(entityRoot, username) {
      if (entityRoot.userData.nativeRig) return entityRoot.userData.nativeRig;
      const tex = getAgentSkinTexture(username);
      const skinMat = new THREE.MeshLambertMaterial({
        map: tex,
        transparent: true,
        alphaTest: 0.1,
        side: THREE.FrontSide,
      });

      const rigRoot = new THREE.Group();
      rigRoot.userData.isMirantiaAux = true;

      // Cintura em (0, 12px, 0) = (0, 0.75m, 0)
      const waistPivot = new THREE.Group();
      waistPivot.position.set(0, 12 / 16, 0);
      const torsoMesh = buildMcPartMesh([
        { origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16] },
        { origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 32], inflate: 0.28 },
      ], [0, 12, 0], skinMat);
      origAdd.call(waistPivot, torsoMesh);

      // Cabeça em (0, +12px, 0) relativo à cintura (= 24px / 1.50m no mundo)
      const headPivot = new THREE.Group();
      headPivot.position.set(0, 12 / 16, 0);
      const headMesh = buildMcPartMesh([
        { origin: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] },
        { origin: [-4, 24, -4], size: [8, 8, 8], uv: [32, 0], inflate: 0.5 },
      ], [0, 24, 0], skinMat);
      origAdd.call(headPivot, headMesh);
      origAdd.call(waistPivot, headPivot);

      // Braço Esquerdo (+X) no ombro (+5px, +10px, 0) relativo à cintura (= 22px no mundo)
      const leftArmPivot = new THREE.Group();
      leftArmPivot.position.set(5 / 16, 10 / 16, 0);
      const leftArmMesh = buildMcPartMesh([
        { origin: [4, 12, -2], size: [4, 12, 4], uv: [32, 48] },
        { origin: [4, 12, -2], size: [4, 12, 4], uv: [48, 48], inflate: 0.25 },
      ], [5, 22, 0], skinMat);
      const leftHandMount = new THREE.Group();
      leftHandMount.position.set(1 / 16, -9 / 16, -1.5 / 16);
      origAdd.call(leftArmPivot, leftArmMesh, leftHandMount);
      origAdd.call(waistPivot, leftArmPivot);

      // Braço Direito (-X) no ombro (-5px, +10px, 0) relativo à cintura (= 22px no mundo)
      const rightArmPivot = new THREE.Group();
      rightArmPivot.position.set(-5 / 16, 10 / 16, 0);
      const rightArmMesh = buildMcPartMesh([
        { origin: [-8, 12, -2], size: [4, 12, 4], uv: [40, 16] },
        { origin: [-8, 12, -2], size: [4, 12, 4], uv: [40, 32], inflate: 0.25 },
      ], [-5, 22, 0], skinMat);
      const rightHandMount = new THREE.Group();
      rightHandMount.position.set(-1 / 16, -9 / 16, -1.5 / 16);
      origAdd.call(rightArmPivot, rightArmMesh, rightHandMount);
      origAdd.call(waistPivot, rightArmPivot);

      // Perna Esquerda (+X) no quadril (+1.9px, 12px, 0)
      const leftLegPivot = new THREE.Group();
      leftLegPivot.position.set(1.9 / 16, 12 / 16, 0);
      const leftLegMesh = buildMcPartMesh([
        { origin: [-0.1, 0, -2], size: [4, 12, 4], uv: [16, 48] },
        { origin: [-0.1, 0, -2], size: [4, 12, 4], uv: [0, 48], inflate: 0.25 },
      ], [1.9, 12, 0], skinMat);
      origAdd.call(leftLegPivot, leftLegMesh);

      // Perna Direita (-X) no quadril (-1.9px, 12px, 0)
      const rightLegPivot = new THREE.Group();
      rightLegPivot.position.set(-1.9 / 16, 12 / 16, 0);
      const rightLegMesh = buildMcPartMesh([
        { origin: [-3.9, 0, -2], size: [4, 12, 4], uv: [0, 16] },
        { origin: [-3.9, 0, -2], size: [4, 12, 4], uv: [0, 32], inflate: 0.25 },
      ], [-1.9, 12, 0], skinMat);
      origAdd.call(rightLegPivot, rightLegMesh);

      origAdd.call(rigRoot, waistPivot, leftLegPivot, rightLegPivot);

      // v58.0: Arco Luminoso 3D de Golpe/Ação (visível em modo Ultra durante combate ou obra ativa!)
      const arcGeo = new THREE.RingGeometry(0.46, 0.58, 16, 1, -Math.PI * 0.35, Math.PI * 0.7);
      const arcMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
      });
      const swingArcMesh = new THREE.Mesh(arcGeo, arcMat);
      swingArcMesh.userData.isMirantiaAux = true;
      swingArcMesh.position.set(-0.22, 1.18, -0.58);
      swingArcMesh.rotation.y = Math.PI * 0.5;
      swingArcMesh.visible = false;
      origAdd.call(rigRoot, swingArcMesh);

      // v59.0: Halo Quente de Tocha/Lanterna 3D sob o cidadão durante exploração noturna ou subterrânea
      const torchGlowGeo = new THREE.CircleGeometry(1.55, 24);
      const torchGlowMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const torchGlowMesh = new THREE.Mesh(torchGlowGeo, torchGlowMat);
      torchGlowMesh.userData.isMirantiaAux = true;
      torchGlowMesh.rotation.x = -Math.PI / 2;
      torchGlowMesh.position.set(0, 0.04, 0);
      torchGlowMesh.visible = false;
      origAdd.call(rigRoot, torchGlowMesh);

      // v60.0: Anel Orbital 3D de Obra Ativa no chão (identifica quem está construindo/minerando na visão aérea!)
      const workRingGeo = new THREE.RingGeometry(0.54, 0.64, 24);
      const workRingMat = new THREE.MeshBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const workRingMesh = new THREE.Mesh(workRingGeo, workRingMat);
      workRingMesh.userData.isMirantiaAux = true;
      workRingMesh.rotation.x = -Math.PI / 2;
      workRingMesh.position.set(0, 0.05, 0);
      workRingMesh.visible = false;
      origAdd.call(rigRoot, workRingMesh);

      origAdd.call(entityRoot, rigRoot);

      const rig = {
        rigRoot,
        skinMat,
        waistPivot,
        headPivot,
        leftArmPivot,
        rightArmPivot,
        leftLegPivot,
        rightLegPivot,
        leftHandMount,
        rightHandMount,
        swingArcMesh,
        torchGlowMesh,
        workRingMesh,
      };
      entityRoot.userData.nativeRig = rig;
      return rig;
    }

    function applyCustomSkinToEntityRoot(entityRoot, username) {
      entityRoot.userData.mirantiaUsername = username;
      entityRoot.userData.walkPhase = Math.random() * Math.PI * 2;
      entityRoot.userData.lastX = entityRoot.position.x;
      entityRoot.userData.lastZ = entityRoot.position.z;

      if (AGENT_META[username]) {
        ensureNativeMinecraftRig3D(entityRoot, username);
        const hideLegacySkinned = () => {
          entityRoot.traverse((child) => {
            if (child && child.isSkinnedMesh) {
              child.visible = false;
              entityRoot.userData.skinnedMesh = child;
            }
          });
        };
        hideLegacySkinned();
        setTimeout(hideLegacySkinned, 150);
        setTimeout(hideLegacySkinned, 650);
        setTimeout(hideLegacySkinned, 1800);
        attachSimsPlumbobAndSelectionRing(entityRoot, username);
      }

      trackedCitizens.add(entityRoot);
    }

    let capturedScene = null;
    let capturedCamera = null;
    const origAdd = THREE.Object3D.prototype.add;
    THREE.Object3D.prototype.add = function (...objs) {
      if (this && this.isScene && !capturedScene) {
        capturedScene = this;
      }
      const res = origAdd.apply(this, objs);
      for (const obj of objs) {
        if (obj && obj.isCamera && !capturedCamera) {
          capturedCamera = obj;
        }
        if (obj && obj.isSprite && pendingUsername && !obj.userData?.isMirantiaAux) {
          const uname = pendingUsername;
          pendingUsername = null;
          this.userData.nameplateSprite = obj;
          updateEntitySprite(this, obj, uname, agentVitals[uname] || { hp: 20, food: 20 });
          applyCustomSkinToEntityRoot(this, uname);
        }
      }
      return res;
    };

    // =========================================================================
    // OVERLAY 3D FROSTPUNK + CITIES: SKYLINES II (Lareira, Neve & 6 Distritos)
    // =========================================================================
    let worldFxState = null;

    function ensureWorldFx(scene) {
      if (worldFxState && worldFxState.scene === scene) return worldFxState;
      const group = new THREE.Group();
      group.userData.isMirantiaAux = true;

      // 1. Lareira Central do Sítio Grande (-4, 64.14, 211): Anéis Térmicos + Fagulhas
      const hearthGroup = new THREE.Group();
      hearthGroup.position.set(-4, 64.14, 211);

      const coreGeo = new THREE.RingGeometry(1.4, 2.2, 40);
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xf97316,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
      });
      const coreRing = new THREE.Mesh(coreGeo, coreMat);
      coreRing.rotation.x = -Math.PI / 2;
      origAdd.call(hearthGroup, coreRing);

      const zoneGeo = new THREE.RingGeometry(0.95, 1.0, 64);
      const zoneMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
      });
      const zoneRing = new THREE.Mesh(zoneGeo, zoneMat);
      zoneRing.rotation.x = -Math.PI / 2;
      zoneRing.scale.set(14, 14, 1);
      origAdd.call(hearthGroup, zoneRing);

      const EMBER_COUNT = 38;
      const emberPositions = new Float32Array(EMBER_COUNT * 3);
      const emberSeeds = new Float32Array(EMBER_COUNT);
      for (let i = 0; i < EMBER_COUNT; i++) {
        emberSeeds[i] = Math.random() * Math.PI * 2;
        emberPositions[i * 3] = (Math.random() - 0.5) * 3.2;
        emberPositions[i * 3 + 1] = Math.random() * 9.0;
        emberPositions[i * 3 + 2] = (Math.random() - 0.5) * 3.2;
      }
      const emberGeo = new THREE.BufferGeometry();
      emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
      const emberMat = new THREE.PointsMaterial({
        color: 0xfbbf24,
        size: 0.24,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      const emberPoints = new THREE.Points(emberGeo, emberMat);
      origAdd.call(hearthGroup, emberPoints);
      origAdd.call(group, hearthGroup);

      // 2. Neve / Geada Atmosférica 3D (Frostpunk Cold Front / Whiteout)
      const SNOW_COUNT = 220;
      const snowPositions = new Float32Array(SNOW_COUNT * 3);
      for (let i = 0; i < SNOW_COUNT; i++) {
        snowPositions[i * 3] = (Math.random() - 0.5) * 52;
        snowPositions[i * 3 + 1] = (Math.random() - 0.5) * 28;
        snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 52;
      }
      const snowGeo = new THREE.BufferGeometry();
      snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
      const snowMat = new THREE.PointsMaterial({
        color: 0xe0f2fe,
        size: 0.22,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      });
      const snowPoints = new THREE.Points(snowGeo, snowMat);
      snowPoints.frustumCulled = false;
      snowPoints.visible = false;
      origAdd.call(group, snowPoints);

      // 3. Hologramas 3D dos Distritos Operacionais + Trilhas 3D dos 6 Cidadãos
      const districtsGroup = new THREE.Group();
      origAdd.call(group, districtsGroup);

      const trailsGroup = new THREE.Group();
      origAdd.call(group, trailsGroup);

      // 4. Domo Celeste 3D: Sol Voxel, Lua Voxel & 150 Estrelas Cintilantes
      const skyDomeGroup = new THREE.Group();
      skyDomeGroup.userData.isMirantiaAux = true;

      const sunMesh = new THREE.Mesh(
        new THREE.BoxGeometry(52, 52, 52),
        new THREE.MeshBasicMaterial({ color: 0xfde047, fog: false, depthWrite: false })
      );
      sunMesh.renderOrder = -10;
      sunMesh.frustumCulled = false;
      origAdd.call(skyDomeGroup, sunMesh);

      const moonMesh = new THREE.Mesh(
        new THREE.BoxGeometry(44, 44, 44),
        new THREE.MeshBasicMaterial({ color: 0xe2e8f0, fog: false, depthWrite: false })
      );
      moonMesh.renderOrder = -10;
      moonMesh.frustumCulled = false;
      origAdd.call(skyDomeGroup, moonMesh);

      const STAR_COUNT = 150;
      const starPos = new Float32Array(STAR_COUNT * 3);
      for (let i = 0; i < STAR_COUNT; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.random() * Math.PI * 0.46 + 0.06;
        const r = 185;
        starPos[i * 3] = r * Math.cos(phi) * Math.cos(theta);
        starPos[i * 3 + 1] = r * Math.sin(phi);
        starPos[i * 3 + 2] = r * Math.cos(phi) * Math.sin(theta);
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      const starMat = new THREE.PointsMaterial({
        color: 0xf8fafc,
        size: 1.45,
        transparent: true,
        opacity: 0.0,
        fog: false,
        depthWrite: false,
      });
      const starPoints = new THREE.Points(starGeo, starMat);
      starPoints.frustumCulled = false;
      origAdd.call(skyDomeGroup, starPoints);
      origAdd.call(group, skyDomeGroup);

      // 5. Halos de Iluminação Urbana Noturna Quente (Lanternas dos 6 Distritos)
      const nightLanternsGroup = new THREE.Group();
      nightLanternsGroup.userData.isMirantiaAux = true;
      const LANTERN_SPOTS = [
        [-4, 64.12, 211, 7.5],
        [-6, 64.12, 240, 6.0],
        [42, 64.12, 216, 8.0],
        [42, 64.12, 236, 6.5],
        [58, 64.12, 219, 6.5],
        [-54, 64.12, 222, 6.5],
        [108, 64.12, 228, 6.5],
        [-115, 64.12, 165, 7.0],
      ];
      for (const [lx, ly, lz, lrad] of LANTERN_SPOTS) {
        const disc = new THREE.Mesh(
          new THREE.CircleGeometry(lrad, 28),
          new THREE.MeshBasicMaterial({
            color: 0xf59e0b,
            transparent: true,
            opacity: 0.14,
            depthWrite: false,
            side: THREE.DoubleSide,
          })
        );
        disc.rotation.x = -Math.PI / 2;
        disc.position.set(lx, ly, lz);
        origAdd.call(nightLanternsGroup, disc);
      }
      nightLanternsGroup.visible = false;
      origAdd.call(group, nightLanternsGroup);

      origAdd.call(scene, group);
      worldFxState = {
        scene,
        group,
        hearthGroup,
        coreRing,
        zoneRing,
        emberPoints,
        emberSeeds,
        snowPoints,
        districtsGroup,
        districtPins: new Map(),
        trailsGroup,
        citizenTrails: new Map(),
        skyDomeGroup,
        sunMesh,
        moonMesh,
        starPoints,
        nightLanternsGroup,
      };
      return worldFxState;
    }

    function resolveTierColorHex(itemName) {
      const s = String(itemName || '').toLowerCase();
      if (s.includes('netherite')) return 0x475569;
      if (s.includes('diamond')) return 0x38bdf8;
      if (s.includes('iron') || s.includes('chainmail')) return 0xe2e8f0;
      if (s.includes('gold')) return 0xfbbf24;
      if (s.includes('copper')) return 0xd97706;
      if (s.includes('stone')) return 0x94a3b8;
      if (s.includes('leather')) return 0x92400e;
      return 0xb45309;
    }

    // v57.0: Ferramentas & Armas Voxel 3D em escala real 1:1 (apontadas para -Z, frente real do jogador!)
    function buildRightHandVoxelItem(itemName) {
      const clean = String(itemName || '').replace('minecraft:', '').toLowerCase();
      if (!clean || clean === 'air') return null;
      const grp = new THREE.Group();
      grp.userData.isMirantiaAux = true;
      const handleMat = new THREE.MeshLambertMaterial({ color: 0x6b3e1b });
      const leatherMat = new THREE.MeshLambertMaterial({ color: 0x451a03 });
      const headHex = resolveTierColorHex(clean);
      const isDiamond = clean.includes('diamond');
      const isGold = clean.includes('gold');
      const isShiny = isDiamond || isGold || clean.includes('iron');
      const headMat = new THREE.MeshLambertMaterial({
        color: headHex,
        emissive: isDiamond ? 0x0c4a6e : (isGold ? 0x713f12 : (isShiny ? 0x1e293b : 0x000000)),
      });
      grp.userData.shinyMat = isDiamond || isGold ? headMat : null;
      grp.userData.isDiamond = isDiamond;

      if (clean.includes('sword')) {
        const pommel = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.08), headMat);
        pommel.position.set(0, -0.05, 0);
        const hilt = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.16, 0.055), leatherMat);
        hilt.position.set(0, 0.05, 0);
        const guard = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.055, 0.26), headMat);
        guard.position.set(0, 0.14, 0);
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.52, 0.11), headMat);
        blade.position.set(0, 0.42, 0);
        const fuller = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.38, 0.036), new THREE.MeshBasicMaterial({ color: isDiamond ? 0x7dd3fc : 0xf8fafc }));
        fuller.position.set(0, 0.40, 0);
        const tip = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.10, 0.07), headMat);
        tip.position.set(0, 0.71, 0);
        origAdd.call(grp, pommel, hilt, guard, blade, fuller, tip);
        grp.rotation.x = -Math.PI * 0.42;
      } else if (clean.includes('pickaxe')) {
        const stick = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.50, 0.055), handleMat);
        stick.position.set(0, 0.16, 0);
        const collar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.07, 0.08), leatherMat);
        collar.position.set(0, 0.36, 0);
        const crown = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.085, 0.36), headMat);
        crown.position.set(0, 0.41, 0);
        const tipF = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.15, 0.085), headMat);
        tipF.position.set(0, 0.33, -0.20);
        tipF.rotation.x = -0.28;
        const tipB = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.15, 0.085), headMat);
        tipB.position.set(0, 0.33, 0.20);
        tipB.rotation.x = 0.28;
        origAdd.call(grp, stick, collar, crown, tipF, tipB);
        grp.rotation.x = -Math.PI * 0.42;
      } else if (clean.includes('axe')) {
        const stick = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.48, 0.055), handleMat);
        stick.position.set(0, 0.16, 0);
        const backPoll = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.13, 0.09), headMat);
        backPoll.position.set(0, 0.37, 0.05);
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.21, 0.20), headMat);
        head.position.set(0, 0.36, -0.09);
        const edge = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.26, 0.08), headMat);
        edge.position.set(0, 0.35, -0.20);
        origAdd.call(grp, stick, backPoll, head, edge);
        grp.rotation.x = -Math.PI * 0.42;
      } else if (clean.includes('shovel')) {
        const stick = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.46, 0.055), handleMat);
        stick.position.set(0, 0.15, 0);
        const gripT = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.15), leatherMat);
        gripT.position.set(0, -0.07, 0);
        const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.20, 0.18), headMat);
        scoop.position.set(0, 0.42, 0);
        origAdd.call(grp, stick, gripT, scoop);
        grp.rotation.x = -Math.PI * 0.42;
      } else if (clean.includes('hoe')) {
        const stick = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.46, 0.055), handleMat);
        stick.position.set(0, 0.15, 0);
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.08, 0.24), headMat);
        blade.position.set(0, 0.39, -0.10);
        const hook = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.11, 0.068), headMat);
        hook.position.set(0, 0.32, -0.20);
        origAdd.call(grp, stick, blade, hook);
        grp.rotation.x = -Math.PI * 0.42;
      } else if (clean.includes('bow') || clean.includes('crossbow')) {
        const bowTop = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.20, 0.065), handleMat);
        bowTop.position.set(0, 0.34, -0.05);
        bowTop.rotation.x = 0.35;
        const bowMid = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.065), leatherMat);
        bowMid.position.set(0, 0.19, -0.09);
        const bowBot = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.20, 0.065), handleMat);
        bowBot.position.set(0, 0.04, -0.05);
        bowBot.rotation.x = -0.35;
        const bowString = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.46, 0.018), new THREE.MeshBasicMaterial({ color: 0xe2e8f0 }));
        bowString.position.set(0, 0.19, 0.04);
        origAdd.call(grp, bowTop, bowMid, bowBot, bowString);
        grp.rotation.x = -Math.PI * 0.32;
      } else if (clean.includes('torch') || clean.includes('lantern')) {
        const stick = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.30, 0.07), handleMat);
        stick.position.set(0, 0.10, 0);
        const flame = new THREE.Mesh(
          new THREE.BoxGeometry(0.11, 0.12, 0.11),
          new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
        );
        flame.position.set(0, 0.29, 0);
        grp.userData.flameMesh = flame;
        origAdd.call(grp, stick, flame);
        grp.rotation.x = -Math.PI * 0.22;
      } else {
        const blkColor = clean.includes('spruce') || clean.includes('dark_oak')
          ? 0x5c3a21
          : (clean.includes('oak') || clean.includes('plank') || clean.includes('log') || clean.includes('slab') || clean.includes('stairs')
            ? 0xb8945f
            : (clean.includes('dirt') || clean.includes('grass') ? 0x7c5332
              : (clean.includes('bread') || clean.includes('beef') || clean.includes('pork') || clean.includes('carrot') || clean.includes('apple') ? 0xd97706 : 0x94a3b8)));
        const cube = new THREE.Mesh(
          new THREE.BoxGeometry(0.24, 0.24, 0.24),
          new THREE.MeshLambertMaterial({ color: blkColor })
        );
        cube.position.set(0, 0.04, -0.10);
        origAdd.call(grp, cube);
      }

      grp.position.set(0, 0, 0);
      return grp;
    }

    // v57.0: Armaduras 3D em escala real 1:1 acopladas aos pivôs exatos do Rig Nativo!
    function syncCitizenArmor3D(root, rig, info) {
      if (!rig) return;
      const armor = info.armor || {};
      const sig = `${armor.helmet || ''}|${armor.chestplate || ''}|${armor.leggings || ''}|${armor.boots || ''}`;
      if (root.userData.lastArmorSig === sig) return;
      root.userData.lastArmorSig = sig;

      if (Array.isArray(root.userData.armorMeshes3D)) {
        for (const m of root.userData.armorMeshes3D) {
          if (m && m.parent) m.parent.remove(m);
        }
      }
      const created = [];
      const mkArmorMat = (name) => {
        const hex = resolveTierColorHex(name);
        return new THREE.MeshLambertMaterial({
          color: hex,
          emissive: String(name).includes('diamond') ? 0x0c4a6e : (String(name).includes('gold') ? 0x713f12 : 0x111827),
        });
      };

      // Capacete 3D (cabeça vai de y=0..0.50m, largura 0.50m; viseira frontal -Z aberta!)
      if (armor.helmet && rig.headPivot) {
        const hGrp = new THREE.Group();
        hGrp.userData.isMirantiaAux = true;
        const mat = mkArmorMat(armor.helmet);
        const capTop = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.13, 0.58), mat);
        capTop.position.set(0, 0.49, 0);
        const capBack = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.36, 0.09), mat);
        capBack.position.set(0, 0.28, 0.25);
        const capL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.30, 0.52), mat);
        capL.position.set(0.26, 0.30, 0);
        const capR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.30, 0.52), mat);
        capR.position.set(-0.26, 0.30, 0);
        origAdd.call(hGrp, capTop, capBack, capL, capR);
        origAdd.call(rig.headPivot, hGrp);
        created.push(hGrp);
      }

      // Peitoral 3D (tronco vai de y=0..0.75m em waistPivot) + Ombreiras nos ombros
      if (armor.chestplate && rig.waistPivot) {
        const mat = mkArmorMat(armor.chestplate);
        const chest = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.68, 0.32), mat);
        chest.userData.isMirantiaAux = true;
        chest.position.set(0, 0.40, 0);
        origAdd.call(rig.waistPivot, chest);
        created.push(chest);

        const pR = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.24, 0.30), mat);
        pR.userData.isMirantiaAux = true;
        pR.position.set(-0.0625, 0.0, 0);
        origAdd.call(rig.rightArmPivot, pR);
        created.push(pR);

        const pL = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.24, 0.30), mat);
        pL.userData.isMirantiaAux = true;
        pL.position.set(0.0625, 0.0, 0);
        origAdd.call(rig.leftArmPivot, pL);
        created.push(pL);
      }

      // Calças 3D (perna vai de y=-0.75..0m em legPivot)
      if (armor.leggings) {
        const mat = mkArmorMat(armor.leggings);
        const gR = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.42, 0.29), mat);
        gR.userData.isMirantiaAux = true;
        gR.position.set(-0.006, -0.22, 0);
        origAdd.call(rig.rightLegPivot, gR);
        created.push(gR);

        const gL = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.42, 0.29), mat);
        gL.userData.isMirantiaAux = true;
        gL.position.set(0.006, -0.22, 0);
        origAdd.call(rig.leftLegPivot, gL);
        created.push(gL);
      }

      // Botas 3D (pé em y=-0.75..-0.54m em legPivot)
      if (armor.boots) {
        const mat = mkArmorMat(armor.boots);
        const bR = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.22, 0.32), mat);
        bR.userData.isMirantiaAux = true;
        bR.position.set(-0.006, -0.64, -0.01);
        origAdd.call(rig.rightLegPivot, bR);
        created.push(bR);

        const bL = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.22, 0.32), mat);
        bL.userData.isMirantiaAux = true;
        bL.position.set(0.006, -0.64, -0.01);
        origAdd.call(rig.leftLegPivot, bL);
        created.push(bL);
      }

      root.userData.armorMeshes3D = created;
    }

    // v57.0: Animação Cinemática Limpa & Realista no Rig 3D Nativo (Frente = -Z, +rotX = para frente!)
    function animateCitizenMotion3D(root, rig, info, now, dt) {
      if (!rig) return;
      const lerp = (a, b, t) => a + (b - a) * Math.min(1, t);
      const blend = Math.min(1, dt * 12);

      const px = root.position.x;
      const py = root.position.y;
      const pz = root.position.z;
      const prev = root.userData.prevMotionPos;
      let instSpeed = 0;
      let instVy = 0;
      if (prev && dt > 0.001) {
        const dist = Math.hypot(px - prev.x, pz - prev.z);
        if (dist < 6.0) instSpeed = dist / dt;
        const dy = py - prev.y;
        if (Math.abs(dy) < 4.0) instVy = dy / dt;
      }
      root.userData.prevMotionPos = { x: px, y: py, z: pz };
      const smoothSpeed = (root.userData.smoothSpeed || 0) * 0.78 + Math.min(6.0, instSpeed) * 0.22;
      root.userData.smoothSpeed = smoothSpeed;
      const smoothVy = (root.userData.smoothVy || 0) * 0.72 + instVy * 0.28;
      root.userData.smoothVy = smoothVy;

      const isMoving = smoothSpeed > 0.16;
      const isSprinting = smoothSpeed > 3.0;
      const isAirborne = Math.abs(smoothVy) > 1.3;

      if (isMoving) {
        root.userData.walkPhase = (root.userData.walkPhase || 0) + dt * (3.2 + smoothSpeed * 2.1);
      }
      const phase = root.userData.walkPhase || 0;
      const walkAmp = isMoving ? Math.min(0.78, smoothSpeed * 0.24) : 0;

      // Bob vertical suave do corpo ao caminhar
      const targetBob = isMoving && !isAirborne ? Math.abs(Math.sin(phase)) * 0.045 : 0;
      rig.rigRoot.position.y = lerp(rig.rigRoot.position.y, targetBob, blend);

      // Tronco: leve inclinação frontal (-rotX inclina topo +Y para -Z!) em corrida, respiração sutil parado
      const breathe = Math.sin(now * 0.0022 + (root.id || 0)) * 0.015;
      const targetWaistX = isSprinting ? -0.12 : (isMoving ? -0.04 : breathe);
      rig.waistPivot.rotation.x = lerp(rig.waistPivot.rotation.x, targetWaistX, blend);

      // Cabeça: olhar natural em repouso, centrada ao caminhar
      const targetHeadY = isMoving ? 0 : Math.sin(now * 0.0011 + (root.id || 0) * 1.9) * 0.26;
      const targetHeadX = isMoving ? 0.02 : Math.sin(now * 0.0007 + (root.id || 0)) * 0.07;
      rig.headPivot.rotation.y = lerp(rig.headPivot.rotation.y, targetHeadY, dt * 5);
      rig.headPivot.rotation.x = lerp(rig.headPivot.rotation.x, targetHeadX, dt * 5);

      // Pernas: caminhada natural (+rotX = perna para frente -Z), pulo aéreo ou firme no chão
      let tRLegX = 0;
      let tLLegX = 0;
      if (isAirborne) {
        tRLegX = 0.30;
        tLLegX = -0.24;
      } else if (isMoving) {
        tRLegX = Math.sin(phase) * walkAmp;
        tLLegX = -Math.sin(phase) * walkAmp;
      }
      rig.rightLegPivot.rotation.x = lerp(rig.rightLegPivot.rotation.x, tRLegX, blend);
      rig.leftLegPivot.rotation.x = lerp(rig.leftLegPivot.rotation.x, tLLegX, blend);

      // Estado de ação/ferramenta
      const held = String(info.heldItem || '').toLowerCase();
      const actStr = String(info.action || '').toLowerCase();
      const mState = String(info.motionState || '').toLowerCase();
      const hpVal = Number(info.hp ?? 20);
      const isResting = mState === 'repouso';
      const isFood = /(bread|beef|pork|mutton|chicken|carrot|apple|potato|salmon|cod)/.test(held);
      const isBow = /(bow|crossbow)/.test(held);
      const isSword = held.includes('sword');
      const isPickOrAxe = /(pickaxe|axe)/.test(held);
      const isDigTool = /(shovel|hoe)/.test(held);
      const isCombatAlert = mState === 'em combate' || hpVal <= 10 || (isSword && /(combate|hostil|defend|luta)/.test(actStr));
      const isActivelyWorking = !isResting && (
        mState === 'trabalhando'
        || /(constru|miner|repar|telhad|colh|plant|podand|limp|forj|renov|paviment)/.test(actStr)
      );

      // Braço Esquerdo (Escudo, Arco ou contrafase de caminhada)
      const hasSh = Boolean(info.hasShield) || String(info.offhandItem || '').includes('shield');
      let tLArmX = isMoving ? Math.sin(phase) * (walkAmp * 0.72) : Math.sin(now * 0.002 + 1) * 0.03;
      let tLArmZ = 0.05 + Math.sin(now * 0.0022) * 0.02;
      if (isBow) {
        tLArmX = 1.38;
        tLArmZ = 0.08;
      } else if (hasSh) {
        tLArmX = isCombatAlert ? 0.85 : (0.38 + (isMoving ? Math.sin(phase) * 0.16 : 0));
        tLArmZ = isCombatAlert ? -0.18 : 0.06;
      } else if (isAirborne) {
        tLArmZ = 0.22;
      }
      rig.leftArmPivot.rotation.x = lerp(rig.leftArmPivot.rotation.x, tLArmX, blend);
      rig.leftArmPivot.rotation.z = lerp(rig.leftArmPivot.rotation.z, tLArmZ, blend);

      // Braço Direito (+rotX = levanta para frente -Z!)
      let tRArmX = isMoving ? -Math.sin(phase) * (walkAmp * 0.72) : -Math.sin(now * 0.002) * 0.03;
      let tRArmY = 0;
      let tRArmZ = -0.05 - Math.sin(now * 0.0022) * 0.02;

      if (isBow) {
        tRArmX = 1.44;
        tRArmY = -0.14;
      } else if (isFood) {
        tRArmX = 1.05 + Math.sin(now * 0.010) * 0.14;
        tRArmY = -0.32;
      } else if (isCombatAlert && isSword) {
        const slash = Math.sin(now * 0.0085 + (root.id || 0));
        tRArmX = 0.92 + slash * 0.45;
        tRArmY = -0.15 + slash * 0.24;
      } else if (isActivelyWorking && isPickOrAxe) {
        const chop = Math.sin(now * 0.0075 + (root.id || 0));
        tRArmX = 1.02 + chop * 0.56;
      } else if (isActivelyWorking && isDigTool) {
        const dig = Math.sin(now * 0.0068 + (root.id || 0));
        tRArmX = 0.70 + dig * 0.36;
      } else if (isActivelyWorking) {
        const placePulse = Math.sin(now * 0.0072 + (root.id || 0)) * 0.36;
        tRArmX = 0.78 + placePulse;
      } else if (held) {
        // Segurando ferramenta/espada em repouso ou caminhada calma (postura natural de Minecraft!)
        tRArmX = 0.32 + (isMoving ? -Math.sin(phase) * (walkAmp * 0.45) : Math.sin(now * 0.002) * 0.03);
      } else if (isAirborne) {
        tRArmZ = -0.22;
      }

      rig.rightArmPivot.rotation.x = lerp(rig.rightArmPivot.rotation.x, tRArmX, blend);
      rig.rightArmPivot.rotation.y = lerp(rig.rightArmPivot.rotation.y, tRArmY, blend);
      rig.rightArmPivot.rotation.z = lerp(rig.rightArmPivot.rotation.z, tRArmZ, blend);

      // Brilho em Diamante/Ouro e chama viva em Tocha/Lanterna
      const rhMesh = root.userData.rightHandMesh3D;
      if (rhMesh) {
        if (rhMesh.userData.shinyMat) {
          rhMesh.userData.shinyMat.emissiveIntensity = 0.55 + Math.sin(now * 0.0045) * 0.35;
        }
        if (rhMesh.userData.flameMesh) {
          const fs = 0.88 + Math.sin(now * 0.018) * 0.18;
          rhMesh.userData.flameMesh.scale.set(fs, fs * 1.15, fs);
          rhMesh.userData.flameMesh.material.color.setHex(Math.sin(now * 0.014) > 0 ? 0xfbbf24 : 0xf97316);
        }
      }

      // Partículas 3D: trabalho (faíscas), corrida (poeira) ou Sonhos REM noturnos (espiral violeta suave!)
      const sparks = root.userData.workSparks;
      if (sparks) {
        const isNightRem = (currentTod >= 12542 && currentTod <= 23458) && isResting && !isMoving;
        const showParticles = qualityMode !== 'balanced' && (isActivelyWorking || isSprinting || isNightRem);
        sparks.visible = showParticles;
        if (showParticles) {
          sparks.material.color.setHex(
            isNightRem ? 0xc084fc : (isSprinting && !isActivelyWorking ? 0xa8a29e : (isPickOrAxe ? 0x38bdf8 : 0xfbbf24))
          );
          const arr = sparks.geometry.getAttribute('position').array;
          const seeds = root.userData.sparkSeeds || [];
          for (let i = 0; i < seeds.length; i++) {
            const t = ((now * (isNightRem ? 0.0011 : 0.0022) + seeds[i]) % 1.0);
            const ang = seeds[i] * 6.28 + (isNightRem ? t * 2.8 : 0);
            if (isNightRem) {
              arr[i * 3] = Math.cos(ang) * (0.28 + t * 0.22);
              arr[i * 3 + 1] = 1.65 + t * 0.95;
              arr[i * 3 + 2] = Math.sin(ang) * (0.28 + t * 0.22);
            } else if (isSprinting && !isActivelyWorking) {
              arr[i * 3] = Math.cos(ang) * (0.18 + t * 0.30);
              arr[i * 3 + 1] = 0.06 + t * 0.35;
              arr[i * 3 + 2] = Math.sin(ang) * (0.18 + t * 0.30);
            } else {
              arr[i * 3] = -0.25 + Math.cos(ang) * (0.12 + t * 0.38);
              arr[i * 3 + 1] = 0.95 + (t - t * t) * 0.82;
              arr[i * 3 + 2] = -0.42 + Math.sin(ang) * (0.12 + t * 0.38);
            }
          }
          sparks.geometry.getAttribute('position').needsUpdate = true;
        }
      }

      // v58.0: Arco Luminoso 3D de Golpe/Ação sincronizado com a batida do braço direito
      if (rig.swingArcMesh) {
        const showArc = qualityMode !== 'balanced' && ((isCombatAlert && isSword) || (isActivelyWorking && isPickOrAxe));
        rig.swingArcMesh.visible = showArc;
        if (showArc) {
          const pulse = Math.max(0, Math.sin(now * (isCombatAlert ? 0.0085 : 0.0075) + (root.id || 0)));
          rig.swingArcMesh.material.color.setHex(isCombatAlert ? 0xf87171 : 0x38bdf8);
          rig.swingArcMesh.material.opacity = pulse * 0.55;
          rig.swingArcMesh.rotation.x = -0.5 + pulse * 0.9;
        }
      }

      // v59.0: Halo Quente de Tocha/Lanterna 3D em cavernas (Y < 58) ou à noite
      if (rig.torchGlowMesh) {
        const isDarkOrCave = (currentTod >= 12542 && currentTod <= 23458) || py < 58;
        const holdingLight = /(torch|lantern)/.test(held);
        const showGlow = qualityMode !== 'balanced' && isDarkOrCave && holdingLight;
        rig.torchGlowMesh.visible = showGlow;
        if (showGlow) {
          const flick = 0.94 + Math.sin(now * 0.015 + (root.id || 0)) * 0.08;
          rig.torchGlowMesh.scale.set(flick, flick, 1);
          rig.torchGlowMesh.material.opacity = 0.18 + Math.sin(now * 0.012) * 0.05;
        }
      }

      // v60.0: Anel Orbital 3D de Obra Ativa no chão (modo Ultra)
      if (rig.workRingMesh) {
        const showWorkRing = qualityMode !== 'balanced' && isActivelyWorking && !isCombatAlert;
        rig.workRingMesh.visible = showWorkRing;
        if (showWorkRing) {
          const wp = 0.96 + Math.sin(now * 0.005 + (root.id || 0)) * 0.08;
          rig.workRingMesh.scale.set(wp, wp, 1);
          rig.workRingMesh.rotation.z = now * 0.0014;
        }
      }

      // Sombra de contato escala levemente ao pular
      if (root.userData.contactShadow) {
        const shScale = isAirborne ? 0.72 : 1.0;
        root.userData.contactShadow.scale.set(shScale, shScale, 1);
      }
    }

    function syncCitizenHeldGear3D(root, rig, uname, info) {
      if (!rig) return;
      const meta = AGENT_META[uname] || { color: '#38bdf8' };

      // Escudo 3D no antebraço esquerdo (escala real 1:1)
      const wantsShield = Boolean(info.hasShield) || String(info.offhandItem || '').includes('shield');
      if (wantsShield && !root.userData.shieldMesh3D) {
        const shGrp = new THREE.Group();
        shGrp.userData.isMirantiaAux = true;
        const board = new THREE.Mesh(
          new THREE.BoxGeometry(0.065, 0.56, 0.36),
          new THREE.MeshLambertMaterial({ color: 0x78350f })
        );
        const rim = new THREE.Mesh(
          new THREE.BoxGeometry(0.072, 0.60, 0.40),
          new THREE.MeshLambertMaterial({ color: 0x94a3b8 })
        );
        rim.scale.set(0.92, 1.0, 1.0);
        const crest = new THREE.Mesh(
          new THREE.BoxGeometry(0.078, 0.24, 0.16),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(meta.color) })
        );
        origAdd.call(shGrp, rim, board, crest);
        shGrp.position.set(0.14, 0.10, -0.08);
        shGrp.rotation.y = -0.35;
        origAdd.call(rig.leftHandMount, shGrp);
        root.userData.shieldMesh3D = shGrp;
      } else if (root.userData.shieldMesh3D) {
        root.userData.shieldMesh3D.visible = wantsShield;
      }

      // Ferramenta / Espada / Bloco 3D na mão direita (escala real 1:1)
      const heldKey = String(info.heldItem || '').replace('minecraft:', '');
      if (root.userData.lastHeldMeshKey !== heldKey) {
        if (root.userData.rightHandMesh3D && root.userData.rightHandMesh3D.parent) {
          root.userData.rightHandMesh3D.parent.remove(root.userData.rightHandMesh3D);
        }
        root.userData.rightHandMesh3D = null;
        root.userData.lastHeldMeshKey = heldKey;
        const nextMesh = buildRightHandVoxelItem(heldKey);
        if (nextMesh) {
          origAdd.call(rig.rightHandMount, nextMesh);
          root.userData.rightHandMesh3D = nextMesh;
        }
      }
    }

    function updateCitizenTrail3D(fx, root, uname) {
      if (!fx || !AGENT_META[uname]) return;
      const meta = AGENT_META[uname];
      let tr = fx.citizenTrails.get(uname);
      if (!tr) {
        const lineMat = new THREE.LineBasicMaterial({
          color: new THREE.Color(meta.color),
          transparent: true,
          opacity: 0.55,
        });
        const lineGeo = new THREE.BufferGeometry();
        const line = new THREE.Line(lineGeo, lineMat);
        line.userData.isMirantiaAux = true;
        line.frustumCulled = false;
        origAdd.call(fx.trailsGroup, line);
        tr = { pts: [], line };
        fx.citizenTrails.set(uname, tr);
      }
      const px = root.position.x;
      const py = root.position.y + 0.12;
      const pz = root.position.z;
      const last = tr.pts[tr.pts.length - 1];
      const dist = last ? Math.hypot(px - last.x, pz - last.z) : 999;
      if (dist > 28) {
        tr.pts = [new THREE.Vector3(px, py, pz)];
      } else if (dist >= 1.1) {
        tr.pts.push(new THREE.Vector3(px, py, pz));
        if (tr.pts.length > 16) tr.pts.shift();
        if (tr.pts.length >= 2) {
          tr.line.geometry.setFromPoints(tr.pts);
        }
      }
    }

    function syncDistrictPins(fx) {
      if (!Array.isArray(districtsData) || !districtsData.length) return;
      for (const d of districtsData) {
        if (!d || !d.id || !Array.isArray(d.coords)) continue;
        const sig = `${d.efficiency_pct}|${d.heat_status}`;
        let entry = fx.districtPins.get(d.id);
        if (!entry) {
          const spriteMat = new THREE.SpriteMaterial({
            transparent: true,
            depthTest: false,
          });
          const sprite = new THREE.Sprite(spriteMat);
          sprite.userData.isMirantiaAux = true;
          sprite.scale.set(5.4, 1.38, 1);
          sprite.position.set(d.coords[0], d.coords[1], d.coords[2]);
          sprite.renderOrder = 950;

          const lineGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(d.coords[0], 65.0, d.coords[2]),
            new THREE.Vector3(d.coords[0], d.coords[1] - 0.8, d.coords[2]),
          ]);
          const lineMat = new THREE.LineBasicMaterial({
            color: new THREE.Color(d.color || '#38bdf8'),
            transparent: true,
            opacity: 0.35,
          });
          const line = new THREE.Line(lineGeo, lineMat);
          line.userData.isMirantiaAux = true;

          origAdd.call(fx.districtsGroup, line);
          origAdd.call(fx.districtsGroup, sprite);
          entry = { sprite, line, sig: '' };
          fx.districtPins.set(d.id, entry);
        }
        if (entry.sig !== sig) {
          const canvas = drawDistrictPinCanvas(d);
          const tex = new THREE.Texture(canvas);
          tex.needsUpdate = true;
          const oldMap = entry.sprite.material.map;
          entry.sprite.material.map = tex;
          entry.sprite.material.needsUpdate = true;
          if (oldMap && oldMap.dispose) oldMap.dispose();
          entry.sig = sig;
        }
      }

      // Brasões 3D de Propriedade das 6 Casas Individuais
      if (Array.isArray(personalHousesData)) {
        for (const h of personalHousesData) {
          if (!h || !h.owner || !Array.isArray(h.coords)) continue;
          const hKey = `house_${h.owner}`;
          const hSig = `${h.score}`;
          let hEntry = fx.districtPins.get(hKey);
          if (!hEntry) {
            const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
            sp.userData.isMirantiaAux = true;
            sp.scale.set(3.8, 0.92, 1);
            sp.position.set(h.coords[0], h.coords[1], h.coords[2]);
            sp.renderOrder = 945;
            origAdd.call(fx.districtsGroup, sp);
            hEntry = { sprite: sp, sig: '' };
            fx.districtPins.set(hKey, hEntry);
          }
          hEntry.sprite.visible = Boolean(layerPrefs.houses);
          if (hEntry.sig !== hSig) {
            const c = document.createElement('canvas');
            c.width = 360;
            c.height = 88;
            const cx = c.getContext('2d');
            drawRoundedRect(cx, 10, 10, 340, 68, 16);
            cx.fillStyle = 'rgba(9, 14, 26, 0.86)';
            cx.fill();
            cx.lineWidth = 3;
            cx.strokeStyle = h.color || '#38bdf8';
            cx.stroke();
            cx.font = '800 18px system-ui, sans-serif';
            cx.fillStyle = h.color || '#38bdf8';
            cx.textAlign = 'center';
            cx.textBaseline = 'middle';
            const scoreLabel = (h.score !== null && h.score !== undefined && Number.isFinite(Number(h.score)))
              ? (Number(h.score) <= 0.01 ? 'EM OBRA' : `${Number(h.score).toFixed(1)}/10`)
              : 'EM OBRA';
            cx.fillText(`LAR DE ${String(h.owner).toUpperCase()} · ${scoreLabel}`, 180, 44);
            const tex = new THREE.Texture(c);
            tex.needsUpdate = true;
            const oldMap = hEntry.sprite.material.map;
            hEntry.sprite.material.map = tex;
            hEntry.sprite.material.needsUpdate = true;
            if (oldMap && oldMap.dispose) oldMap.dispose();
            hEntry.sig = hSig;
          }
        }
      }

      // v40.0: Faróis Holográficos 3D das Obras do Sprint (Esmeralda = 100% Selada | Âmbar = Em Construção)
      if (Array.isArray(sprintBeaconsData)) {
        for (const sb of sprintBeaconsData) {
          if (!sb || !sb.id || !Array.isArray(sb.coords)) continue;
          const bKey = `sprint_${sb.id}`;
          const isSealed = sb.status === 'sealed';
          const bSig = `${sb.pct}|${sb.status}|${sb.holes}`;
          let bEntry = fx.districtPins.get(bKey);
          if (!bEntry) {
            const beamGeo = new THREE.CylinderGeometry(0.14, 0.28, 7.5, 10, 1, true);
            const beamMat = new THREE.MeshBasicMaterial({
              color: isSealed ? 0x10b981 : 0xf59e0b,
              transparent: true,
              opacity: isSealed ? 0.22 : 0.28,
              side: THREE.DoubleSide,
              depthWrite: false,
            });
            const beam = new THREE.Mesh(beamGeo, beamMat);
            beam.userData.isMirantiaAux = true;
            beam.position.set(sb.coords[0], sb.coords[1] - 1.5, sb.coords[2]);
            origAdd.call(fx.districtsGroup, beam);

            const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
            sp.userData.isMirantiaAux = true;
            sp.scale.set(4.1, 0.96, 1);
            sp.position.set(sb.coords[0], sb.coords[1] + 2.6, sb.coords[2]);
            sp.renderOrder = 955;
            origAdd.call(fx.districtsGroup, sp);
            bEntry = { sprite: sp, beam, sig: '' };
            fx.districtPins.set(bKey, bEntry);
          }
          bEntry.sprite.visible = Boolean(layerPrefs.beacons);
          bEntry.beam.visible = Boolean(layerPrefs.beacons);
          if (bEntry.sig !== bSig) {
            bEntry.beam.material.color.setHex(isSealed ? 0x10b981 : 0xf59e0b);
            bEntry.beam.material.opacity = isSealed ? 0.20 : 0.28;
            const c = document.createElement('canvas');
            c.width = 400;
            c.height = 92;
            const cx = c.getContext('2d');
            drawRoundedRect(cx, 8, 8, 384, 76, 18);
            cx.fillStyle = isSealed ? 'rgba(6, 36, 26, 0.90)' : 'rgba(28, 18, 6, 0.88)';
            cx.fill();
            cx.lineWidth = 3;
            cx.strokeStyle = isSealed ? '#10b981' : '#f59e0b';
            cx.stroke();
            cx.font = '800 17px system-ui, sans-serif';
            cx.fillStyle = isSealed ? '#34d399' : '#fbbf24';
            cx.textAlign = 'center';
            cx.textBaseline = 'middle';
            const statusTxt = isSealed
              ? `${String(sb.label).toUpperCase()} · 100% SELADO`
              : `${String(sb.label).toUpperCase()} · ${sb.pct}%${sb.holes != null ? ` (${sb.holes} vãos)` : ''}`;
            cx.fillText(statusTxt, 200, 46);
            const tex = new THREE.Texture(c);
            tex.needsUpdate = true;
            const oldMap = bEntry.sprite.material.map;
            bEntry.sprite.material.map = tex;
            bEntry.sprite.material.needsUpdate = true;
            if (oldMap && oldMap.dispose) oldMap.dispose();
            bEntry.sig = bSig;
          }
        }
      }

      // v41.0 / v42.0: Arcos Parabólicos 3D de Cooperação & Apoio Fraterno entre Cidadãos Próximos
      const activeArcKeys = new Set();
      if (layerPrefs.coop && Array.isArray(socialLinksData)) {
        for (const lnk of socialLinksData) {
          if (!lnk || !lnk.id || !Array.isArray(lnk.from_pos) || !Array.isArray(lnk.to_pos)) continue;
          const aKey = `coop_arc_${lnk.id}`;
          activeArcKeys.add(aKey);
          let aEntry = fx.districtPins.get(aKey);
          const p0 = new THREE.Vector3(lnk.from_pos[0], lnk.from_pos[1], lnk.from_pos[2]);
          const p2 = new THREE.Vector3(lnk.to_pos[0], lnk.to_pos[1], lnk.to_pos[2]);
          const mid = p0.clone().add(p2).multiplyScalar(0.5);
          mid.y += Math.min(4.2, 1.4 + (lnk.dist_blocks || 4) * 0.14);
          const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
          const pts = curve.getPoints(16);
          const colorHex = lnk.kind === 'rescue' ? 0xf87171 : 0x38bdf8;
          if (!aEntry) {
            const geo = new THREE.BufferGeometry().setFromPoints(pts);
            const mat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.68 });
            const line = new THREE.Line(geo, mat);
            line.userData.isMirantiaAux = true;
            origAdd.call(fx.districtsGroup, line);
            aEntry = { line };
            fx.districtPins.set(aKey, aEntry);
          } else if (aEntry.line) {
            aEntry.line.geometry.setFromPoints(pts);
            aEntry.line.material.color.setHex(colorHex);
            aEntry.line.visible = true;
          }
        }
      }
      for (const [k, val] of fx.districtPins.entries()) {
        if (k.startsWith('coop_arc_') && !activeArcKeys.has(k) && val.line) {
          val.line.visible = false;
        }
      }
    }

    function syncStairsOverlay(fx) {
      // v97.0: Desativado — a BlockState Bridge 26.1 -> 1.21.4 (v82.0) já renderiza TODAS as *_stairs reais nativamente!
      // Manter este overlay duplicava escadas marrons flutuando no ar acima do Sítio Grande.
      if (fx?.stairsGroup) {
        fx.stairsGroup.traverse((obj) => {
          if (obj.geometry && obj.geometry.dispose) obj.geometry.dispose();
          if (obj.material && obj.material.dispose) obj.material.dispose();
        });
        fx.group?.remove(fx.stairsGroup);
        fx.stairsGroup = null;
      }
      return;
    }

    function _legacySyncStairsOverlayDisabled(fx) {
      // v44.3: Renderização 3D Real dos Telhados Inclinados (*_stairs) em 1 única BufferGeometry voxel com vertexColors
      // (100% compatível com WebGL1/WebGL2 e Three.js 0.128, sem depender de InstancedMesh nem de thermalOverlay!)
      if (!Array.isArray(stairsOverlayData) || stairsOverlayData.length === 0) return;
      const first = stairsOverlayData[0];
      const last = stairsOverlayData[stairsOverlayData.length - 1];
      const nextSig = `${stairsOverlayData.length}|${first?.[0]},${first?.[1]},${first?.[2]}|${last?.[0]},${last?.[1]},${last?.[2]}`;
      if (nextSig === stairsOverlaySig) return;
      stairsOverlaySig = nextSig;

      if (fx.stairsGroup) {
        fx.stairsGroup.traverse((obj) => {
          if (obj.geometry && obj.geometry.dispose) obj.geometry.dispose();
          if (obj.material && obj.material.dispose) obj.material.dispose();
        });
        fx.group.remove(fx.stairsGroup);
      }

      const PALETTE_RGB = [
        [0.72, 0.58, 0.37], // 0: oak_stairs
        [0.45, 0.31, 0.17], // 1: spruce_stairs
        [0.84, 0.78, 0.61], // 2: birch_stairs
        [0.70, 0.37, 0.20], // 3: acacia_stairs
        [0.52, 0.54, 0.56], // 4: cobblestone_stairs / stone_brick
        [0.29, 0.19, 0.10], // 5: dark_oak_stairs
        [0.87, 0.62, 0.69], // 6: cherry_stairs
      ];

      const positions = [];
      const colors = [];
      const uvs = [];
      const pushBox = (x0, y0, z0, x1, y1, z1, rgb) => {
        const [r, g, b] = rgb;
        const faces = [
          // Top (+Y) - mais claro
          { shade: 1.08, v: [[x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z1],[x1,y1,z0],[x0,y1,z0]], uv: [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]] },
          // Bottom (-Y)
          { shade: 0.62, v: [[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z0],[x1,y0,z1],[x0,y0,z1]], uv: [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]] },
          // North (-Z)
          { shade: 0.84, v: [[x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y0,z0],[x0,y1,z0],[x1,y1,z0]], uv: [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]] },
          // South (+Z)
          { shade: 0.88, v: [[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y0,z1],[x1,y1,z1],[x0,y1,z1]], uv: [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]] },
          // East (+X)
          { shade: 0.76, v: [[x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y0,z1],[x1,y1,z0],[x1,y1,z1]], uv: [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]] },
          // West (-X)
          { shade: 0.78, v: [[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y0,z0],[x0,y1,z1],[x0,y1,z0]], uv: [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]] },
        ];
        for (const f of faces) {
          const cr = Math.min(1, r * f.shade);
          const cg = Math.min(1, g * f.shade);
          const cb = Math.min(1, b * f.shade);
          for (let i = 0; i < f.v.length; i++) {
            const pt = f.v[i];
            positions.push(pt[0], pt[1], pt[2]);
            colors.push(cr, cg, cb);
            uvs.push(f.uv[i][0], f.uv[i][1]);
          }
        }
      };

      for (const st of stairsOverlayData) {
        const sx = Number(st[0]);
        const sy = Number(st[1]);
        const sz = Number(st[2]);
        const mc = Math.max(0, Math.min(PALETTE_RGB.length - 1, Number(st[3] || 0)));
        const fc = Number(st[4] || 0);
        const rgb = PALETTE_RGB[mc];
        // Base inferior (0..0.5 em Y)
        pushBox(sx, sy, sz, sx + 1, sy + 0.5, sz + 1, rgb);
        // Degrau superior (0.5..1.0 em Y) orientado pelo facing (0=north, 1=south, 2=east, 3=west)
        if (fc === 0) pushBox(sx, sy + 0.5, sz, sx + 1, sy + 1, sz + 0.5, rgb);
        else if (fc === 1) pushBox(sx, sy + 0.5, sz + 0.5, sx + 1, sy + 1, sz + 1, rgb);
        else if (fc === 2) pushBox(sx + 0.5, sy + 0.5, sz, sx + 1, sy + 1, sz + 1, rgb);
        else pushBox(sx, sy + 0.5, sz, sx + 0.5, sy + 1, sz + 1, rgb);
      }

      // v45.0: Textura procedural pixel-art 16x16 de tábuas Minecraft (NearestFilter) para telhados *_stairs
      if (!fx.stairsPlankTex) {
        const tc = document.createElement('canvas');
        tc.width = 16;
        tc.height = 16;
        const tx = tc.getContext('2d');
        for (let py = 0; py < 16; py++) {
          const isSeam = (py % 4 === 0);
          for (let px = 0; px < 16; px++) {
            const isJoint = (py < 4 && px === 8) || (py >= 4 && py < 8 && px === 3) || (py >= 8 && py < 12 && px === 12) || (py >= 12 && px === 6);
            const grain = ((px * 17 + py * 31) % 7) - 3;
            const lum = isSeam ? 175 : (isJoint ? 190 : Math.min(255, Math.max(210, 236 + grain * 4)));
            tx.fillStyle = `rgb(${lum},${lum},${lum})`;
            tx.fillRect(px, py, 1, 1);
          }
        }
        const plankTex = new THREE.CanvasTexture(tc);
        plankTex.magFilter = THREE.NearestFilter;
        plankTex.minFilter = THREE.NearestFilter;
        plankTex.needsUpdate = true;
        fx.stairsPlankTex = plankTex;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      const mat = new THREE.MeshBasicMaterial({ map: fx.stairsPlankTex, vertexColors: true, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.isMirantiaAux = true;
      mesh.frustumCulled = false;

      const sGroup = new THREE.Group();
      sGroup.userData.isMirantiaAux = true;
      origAdd.call(sGroup, mesh);
      origAdd.call(fx.group, sGroup);
      fx.stairsGroup = sGroup;
    }

    let lastFrameMs = performance.now();
    let lastPlateSyncMs = 0;
    const skyDay = new THREE.Color(0x7cc4f8);
    const skyFrostDay = new THREE.Color(0x5c7f9e);
    const skySunset = new THREE.Color(0xd97757);
    const skyNight = new THREE.Color(0x13203b);
    const skyFrostNight = new THREE.Color(0x101e33);
    const skyNightBoost = new THREE.Color(0x2a4570);
    const tmpSky = new THREE.Color();

    function runMirantiaFrame(scene, camera) {
      if (!scene) return;
      if (camera && camera.far && camera.far < 1800) {
        camera.far = 1800;
        camera.updateProjectionMatrix();
      }
      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0.001, (now - lastFrameMs) / 1000));
      lastFrameMs = now;

      const isStormOrCold = false; // VN-R07 (v46.0): Clima 100% nativo do Minecraft Vanilla (zero nevasca falsa!)

      if (scene && scene.background && scene.background.isColor) {
        const tod = ((currentTod % 24000) + 24000) % 24000;
        let nightFactor = 0;
        const activeDaySky = skyDay;
        const baseNightSky = skyNight;
        const targetNightColor = nightVisionBoost ? skyNightBoost : baseNightSky;
        if (tod >= 13500 && tod <= 22500) {
          nightFactor = 1;
          tmpSky.copy(targetNightColor);
        } else if (tod > 11800 && tod < 13500) {
          nightFactor = (tod - 11800) / 1700;
          tmpSky.copy(activeDaySky).lerp(skySunset, Math.min(1, nightFactor * 1.4)).lerp(targetNightColor, Math.max(0, nightFactor - 0.35) / 0.65);
        } else if (tod > 22500 || tod < 500) {
          const t = tod > 22500 ? (tod - 22500) / 2000 : (tod + 1500) / 2000;
          nightFactor = 1 - t;
          tmpSky.copy(targetNightColor).lerp(skySunset, Math.min(1, t * 1.3)).lerp(activeDaySky, Math.max(0, t - 0.4) / 0.6);
        } else {
          tmpSky.copy(activeDaySky);
        }
        scene.background.lerp(tmpSky, 0.06);

        for (const ch of scene.children) {
          if (ch.isAmbientLight) {
            ch.intensity = nightVisionBoost ? 1.18 : (1.05 - nightFactor * 0.34);
          } else if (ch.isDirectionalLight) {
            ch.intensity = nightVisionBoost ? 0.85 : (0.75 - nightFactor * 0.38);
          }
        }
      }

      // Atualiza Overlay 3D + Telhados *_stairs + Domo Celeste (Sol/Lua/Estrelas) + Distritos
      // v97.0: Oculta caixas magenta 0xff00ff (fallback do prismarine-viewer p/ entidades 26.1 desconhecidas)
      if (scene) {
        const hideMagentaNow = !scene.userData.__lastMagentaSweep || (now - scene.userData.__lastMagentaSweep > 500);
        if (hideMagentaNow) {
          scene.userData.__lastMagentaSweep = now;
          scene.traverse((obj) => {
            if (obj && obj.isMesh && !obj.userData?.isMirantiaAux && obj.visible && obj.material && !Array.isArray(obj.material)) {
              const m = obj.material;
              if (m.isMeshBasicMaterial && m.color && m.color.getHex && m.color.getHex() === 0xff00ff) {
                obj.visible = false;
              }
            }
          });
        }
        const fx = ensureWorldFx(scene);
        const camPos = camera?.position || { x: -4, y: 74, z: 222 };
        const todNorm = ((currentTod % 24000) + 24000) % 24000;
        const sunAngle = (todNorm / 24000) * Math.PI * 2;
        // v97.0: orbitR=1150 mantém Sol e Lua muito além das montanhas (raio máx 560m) sem entrar no terreno!
        const orbitR = 1150;
        fx.skyDomeGroup.position.set(camPos.x, camPos.y, camPos.z);
        fx.sunMesh.position.set(Math.cos(sunAngle) * orbitR, Math.sin(sunAngle) * orbitR, -180);
        if (camera?.position) fx.sunMesh.lookAt(camera.position);
        fx.sunMesh.visible = Math.sin(sunAngle) > -0.14;

        const moonAngle = sunAngle + Math.PI;
        fx.moonMesh.position.set(Math.cos(moonAngle) * orbitR, Math.sin(moonAngle) * orbitR, -180);
        if (camera?.position) fx.moonMesh.lookAt(camera.position);
        fx.moonMesh.visible = Math.sin(moonAngle) > -0.14;

        const starAlpha = todNorm >= 12600 && todNorm <= 23200
          ? (0.62 + Math.sin(now * 0.0018) * 0.16)
          : 0.0;
        fx.starPoints.visible = starAlpha > 0.02;
        fx.starPoints.material.opacity = starAlpha;
        fx.nightLanternsGroup.visible = thermalOverlay && (todNorm >= 12100 || todNorm <= 400);

        // VN-R07 (v46.0): Desativa anel térmico falso e neve artificial em planície — mantém distritos, obras e trilhas 3D!
        fx.hearthGroup.visible = false;
        fx.districtsGroup.visible = thermalOverlay;
        fx.trailsGroup.visible = thermalOverlay;
        fx.snowPoints.visible = false;
        const showSnow = false;
        if (showSnow) {
          const sAttr = fx.snowPoints.geometry.getAttribute('position');
          const sArr = sAttr.array;
          const cx = camPos.x;
          const cy = camPos.y;
          const cz = camPos.z;
          const windX = 1.4 + weatherSeverity * 1.1;
          const fallY = 2.6 + weatherSeverity * 0.85;
          for (let i = 0; i < sArr.length; i += 3) {
            sArr[i] += windX * dt;
            sArr[i + 1] -= fallY * dt;
            sArr[i + 2] += Math.sin(now * 0.0015 + i) * 0.6 * dt;

            if (sArr[i] - cx > 26) sArr[i] -= 52;
            else if (sArr[i] - cx < -26) sArr[i] += 52;
            if (sArr[i + 1] - cy < -14) sArr[i + 1] += 28;
            else if (sArr[i + 1] - cy > 14) sArr[i + 1] -= 28;
            if (sArr[i + 2] - cz > 26) sArr[i + 2] -= 52;
            else if (sArr[i + 2] - cz < -26) sArr[i + 2] += 52;
          }
          sAttr.needsUpdate = true;
        }
      }

      const povOwner = activeCamId.startsWith('agent_1p_') ? activeCamId.slice('agent_1p_'.length) : null;
      const focusedOwner = activeCamId.startsWith('agent_3p_')
        ? activeCamId.slice('agent_3p_'.length)
        : povOwner;
      const shouldCheckPlates = now - lastPlateSyncMs > 1100;
      if (shouldCheckPlates) {
        lastPlateSyncMs = now;
        if (worldFxState) {
          syncStairsOverlay(worldFxState);
          if (thermalOverlay) {
            syncDistrictPins(worldFxState);
          }
        }
      }

      for (const root of trackedCitizens) {
        if (!root.parent) {
          trackedCitizens.delete(root);
          continue;
        }
        const uname = root.userData.mirantiaUsername;
        root.visible = povOwner !== uname;
        const info = agentVitals[uname] || {};

        const sm = root.userData.skinnedMesh;
        if (sm && AGENT_META[uname]) {
          sm.visible = false;
        }
        if (AGENT_META[uname]) {
          const rig = ensureNativeMinecraftRig3D(root, uname);
          const expectedTex = getAgentSkinTexture(uname);
          if (rig.skinMat && rig.skinMat.map !== expectedTex) {
            rig.skinMat.map = expectedTex;
            rig.skinMat.needsUpdate = true;
          }
          syncCitizenHeldGear3D(root, rig, uname, info);
          syncCitizenArmor3D(root, rig, info);
          animateCitizenMotion3D(root, rig, info, now, dt);
          if (worldFxState) updateCitizenTrail3D(worldFxState, root, uname);
        }

        // Anima Plumbob 3D (rotação + flutuação suave + cor vital estilo The Sims) + Aura REM Noturna
        const plumbob = root.userData.plumbobMesh;
        const pHex = computePlumbobHex(info, currentTod);
        if (plumbob) {
          plumbob.rotation.y = now * 0.0024;
          plumbob.position.y = 2.18 + Math.sin(now * 0.004 + (root.userData.walkPhase || 0)) * 0.06;
          if (plumbob.material.color.getHex() !== pHex) {
            plumbob.material.color.setHex(pHex);
            plumbob.material.emissive.setHex(pHex).multiplyScalar(0.35);
          }
        }
        const remHalo = root.userData.remDreamHalo;
        if (remHalo) {
          remHalo.visible = pHex === 0xc084fc && povOwner !== uname;
          if (remHalo.visible) {
            remHalo.position.y = plumbob ? plumbob.position.y : 2.22;
            remHalo.rotation.z = now * 0.003;
            remHalo.rotation.y = Math.sin(now * 0.002) * 0.5;
          }
        }

        // v54.0 / v63.0 / v65.0: Coroa Dourada (Nv. 100+), Diamante Dupla (Nv. 200+) e Celestial Dourado-Diamante (Nv. 300+)
        const crownHalo = root.userData.masterCrownHalo;
        if (crownHalo) {
          const wLv = Number(info.wisdomLevel || 0);
          const isMaster = wLv >= 100;
          const isLegend = wLv >= 200;
          const isMythic = wLv >= 300;
          crownHalo.visible = isMaster && povOwner !== uname;
          if (crownHalo.visible) {
            const rigBobY = root.userData.nativeRig?.rigRoot?.position?.y || 0;
            crownHalo.position.y = 1.98 + rigBobY + Math.sin(now * 0.0035 + (root.id || 0)) * 0.03;
            const mythicColor = Math.sin(now * 0.003) > 0 ? 0xfde047 : 0x38bdf8;
            crownHalo.material.color.setHex(isMythic ? mythicColor : (isLegend ? 0x38bdf8 : 0xfbbf24));
            const pulseS = isMythic ? (1.20 + Math.sin(now * 0.005) * 0.10) : (isLegend ? (1.14 + Math.sin(now * 0.0045) * 0.09) : 1.0);
            crownHalo.scale.set(pulseS, pulseS, 1);
            crownHalo.rotation.z = -now * (isMythic ? 0.0042 : (isLegend ? 0.0034 : 0.0018));
          }
          const innerCrown = root.userData.legendInnerCrownHalo;
          if (innerCrown) {
            innerCrown.visible = isLegend && povOwner !== uname;
            if (innerCrown.visible) {
              const rigBobY = root.userData.nativeRig?.rigRoot?.position?.y || 0;
              innerCrown.position.y = 2.05 + rigBobY - Math.sin(now * 0.0035 + (root.id || 0)) * 0.025;
              innerCrown.material.color.setHex(isMythic ? 0xfbbf24 : 0x7dd3fc);
              innerCrown.rotation.z = now * (isMythic ? 0.0056 : 0.0046);
            }
          }
        }

        // Anel de seleção no chão estilo Cities: Skylines quando focado em 3ª pessoa (v66.0: seta destaca em ouro durante obra/combate)
        const ring = root.userData.selectionRing;
        if (ring) {
          ring.visible = focusedOwner === uname && povOwner !== uname;
          if (ring.visible) {
            const pulse = 1 + Math.sin(now * 0.006) * 0.08;
            ring.scale.set(pulse, pulse, 1);
            const arr = root.userData.selectionArrow;
            if (arr && arr.material) {
              const ms = String(info.motionState || '').toLowerCase();
              const arrHex = ms === 'em combate' ? 0xf87171 : (ms === 'trabalhando' ? 0xfbbf24 : new THREE.Color(AGENT_META[uname]?.color || '#38bdf8').getHex());
              arr.material.color.setHex(arrHex);
            }
          }
        }

        // Halo vermelho de emergência quando HP <= 8 ou Fome crítica <= 6
        const emergRing = root.userData.emergencyRing;
        if (emergRing) {
          const isCritical = Number(info.hp ?? 20) <= 8 || Number(info.food ?? 20) <= 6;
          emergRing.visible = isCritical && povOwner !== uname;
          if (emergRing.visible) {
            const ep = 1 + Math.sin(now * 0.011) * 0.16;
            emergRing.scale.set(ep, ep, 1);
            emergRing.material.opacity = 0.45 + Math.abs(Math.sin(now * 0.009)) * 0.45;
          }
        }

        // Bloco legado duplicado removido na v57.0: toda cinemática roda exclusivamente no Rig 3D Nativo!

        if (shouldCheckPlates && root.userData.nameplateSprite && agentVitals[uname]) {
          const isFoc = focusedOwner === uname;
          const plateInfo = { ...info, isFocused: isFoc };
          const sig = [
            Math.round(info.hp ?? 20),
            Math.round(info.food ?? 20),
            info.wisdomLevel || 0,
            info.heldItem || '',
            String(info.action || '').slice(0, 36),
            info.speech || '',
            isFoc ? String(info.thought || '').slice(0, 42) : '',
          ].join('|');
          if (sig !== root.userData.lastPlateSig) {
            updateEntitySprite(root, root.userData.nameplateSprite, uname, plateInfo);
          }
        }
      }

      // Instala Raycaster 3D no canvas p/ clicar diretamente em qualquer cidadão (estilo The Sims)
      const canvasEl = document.querySelector('canvas');
      if (canvasEl && !canvasEl.__mirantiaRayHooked) {
        canvasEl.__mirantiaRayHooked = true;
        const raycaster = new THREE.Raycaster();
        const ndc = new THREE.Vector2();
        let downX = 0;
        let downY = 0;

        const pickCitizenAt = (clientX, clientY) => {
          const cam = canvasEl.__mirantiaLastCam;
          if (!cam || !trackedCitizens.size) return null;
          const rect = canvasEl.getBoundingClientRect();
          if (!rect.width || !rect.height) return null;
          ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
          ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(ndc, cam);
          const roots = Array.from(trackedCitizens).filter((r) => r.visible && AGENT_META[r.userData?.mirantiaUsername]);
          const hits = raycaster.intersectObjects(roots, true);
          for (const h of hits) {
            let cur = h.object;
            while (cur) {
              if (cur.userData?.mirantiaUsername && AGENT_META[cur.userData.mirantiaUsername]) {
                return cur.userData.mirantiaUsername;
              }
              cur = cur.parent;
            }
          }
          return null;
        };

        canvasEl.addEventListener('pointerdown', (ev) => {
          downX = ev.clientX;
          downY = ev.clientY;
        });

        canvasEl.addEventListener('pointerup', (ev) => {
          if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 7) return;
          const picked = pickCitizenAt(ev.clientX, ev.clientY);
          if (picked && window.parent && window.parent !== window) {
            window.parent.postMessage({
              type: 'mirantia_pick_citizen',
              agent: picked,
              openDossier: Boolean(ev.shiftKey || ev.button === 2),
            }, '*');
          }
        });

        let lastHoverMs = 0;
        canvasEl.addEventListener('pointermove', (ev) => {
          const t = performance.now();
          if (t - lastHoverMs < 90) return;
          lastHoverMs = t;
          const picked = pickCitizenAt(ev.clientX, ev.clientY);
          canvasEl.style.cursor = picked ? 'pointer' : '';
        });
      }
      if (canvasEl && camera) {
        canvasEl.__mirantiaLastCam = camera;
      }

      if (pendingPhotoCapture && canvasEl) {
        pendingPhotoCapture = false;
        try {
          const dataUrl = canvasEl.toDataURL('image/png');
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'mirantia_photo_result', dataUrl }, '*');
          }
        } catch {}
      }
    }

    // Loop próprio via requestAnimationFrame (100% compatível com Three.js 0.128 onde WebGLRenderer.render é own-property!)
    function tickMirantiaFxLoop() {
      try {
        if (capturedScene) {
          runMirantiaFrame(capturedScene, capturedCamera);
        }
      } catch {}
      window.requestAnimationFrame(tickMirantiaFxLoop);
    }
    window.requestAnimationFrame(tickMirantiaFxLoop);
  }

  let _threeRef = window.THREE;
  if (_threeRef) {
    installThreeHooks(_threeRef);
  } else {
    Object.defineProperty(window, 'THREE', {
      configurable: true,
      enumerable: true,
      get() {
        return _threeRef;
      },
      set(val) {
        _threeRef = val;
        installThreeHooks(val);
      },
    });
  }
})();
