/**
 * Mirantia 3D WebGL Enhancer v31.0 — TECHFERNANDES.
 *
 * Executa dentro de cada viewport `/viewer/` antes do bundle `index.js` do prismarine-viewer:
 *   1. Aplica a skin 3D 64x64 exclusiva (`/skins/<Agente>.png`, NearestFilter, dual-layer 3D)
 *      individualmente em Antigravity, Iris, Orion, Flora e Atlas;
 *   2. Adiciona o Cristal 3D Giratório ("Plumbob" estilo The Sims) acima de cada agente, mudando de cor
 *      em tempo real conforme saúde/humor/sonho REM (Verde Esmeralda, Âmbar, Vermelho Alerta, Violeta Sonho),
 *      além do Anel Luminoso de Seleção no chão estilo Cities: Skylines quando o agente está em foco;
 *   3. Renderiza Crachás Flutuantes 3D HD com cargo, item na mão, barra de HP e Balões de Fala 3D;
 *   4. Anima braços e pernas (`THREE.Skeleton` bones) conforme cada agente caminha ou trabalha;
 *   5. Sincroniza iluminação atmosférica 3D com o relógio do servidor + Modo Luz Noturna Clara.
 */
(() => {
  const AGENT_META = {
    Antigravity: { role: 'PREFEITO', color: '#38bdf8', accent: '#fbbf24' },
    Iris:        { role: 'ENGENHEIRA', color: '#f59e0b', accent: '#06b6d4' },
    Orion:       { role: 'ZELADOR', color: '#10b981', accent: '#a3e635' },
    Flora:       { role: 'CHEF & HORTA', color: '#f472b6', accent: '#fbbf24' },
    Atlas:       { role: 'MINERADOR', color: '#a78bfa', accent: '#38bdf8' },
  };

  const urlParams = new URLSearchParams(window.location.search);
  let activeCamId = urlParams.get('cam') || 'auto_director';
  let currentTod = 6000;
  let nightVisionBoost = false;
  let agentVitals = {}; // name -> { hp, food, heldItem, speech, isNight }

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'mirantia_sync') {
      if (typeof d.camId === 'string') activeCamId = d.camId;
      if (typeof d.timeOfDay === 'number') currentTod = d.timeOfDay;
      if (typeof d.nightVisionBoost === 'boolean') nightVisionBoost = d.nightVisionBoost;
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
    if (hp <= 7) return 0xef4444;        // Vermelho Alerta Crítico
    if (isNight && hp >= 12) return 0xc084fc; // Violeta Sonho REM Noturno
    if (hp <= 13 || food <= 8) return 0xf59e0b; // Âmbar Atenção / Fome
    return 0x10b981;                     // Verde Esmeralda Pleno (The Sims)
  }

  function drawHdNameplateAndBubbleCanvas(username, info = {}) {
    const meta = AGENT_META[username] || { role: 'VISITANTE', color: '#e2e8f0', accent: '#38bdf8' };
    const hp = Number(info.hp ?? 20);
    const held = String(info.heldItem || '').replace('minecraft:', '');
    const speechLines = wrapTwoLines(info.speech || '', 36);
    const hasBubble = speechLines.length > 0;

    const canvas = document.createElement('canvas');
    canvas.width = 560;
    canvas.height = hasBubble ? 268 : 156;
    const ctx = canvas.getContext('2d');

    const plateY = hasBubble ? 126 : 16;

    if (hasBubble) {
      drawRoundedRect(ctx, 20, 10, 520, 96, 20);
      ctx.fillStyle = 'rgba(248, 250, 252, 0.95)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = meta.color;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(266, 106);
      ctx.lineTo(280, 122);
      ctx.lineTo(294, 106);
      ctx.closePath();
      ctx.fillStyle = 'rgba(248, 250, 252, 0.95)';
      ctx.fill();

      ctx.font = '700 22px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (speechLines.length === 1) {
        ctx.fillText(`"${speechLines[0]}"`, 280, 58);
      } else {
        ctx.fillText(`"${speechLines[0]}`, 280, 43);
        ctx.fillText(`${speechLines[1]}"`, 280, 74);
      }
    }

    drawRoundedRect(ctx, 48, plateY, 464, 124, 24);
    ctx.fillStyle = 'rgba(9, 13, 24, 0.86)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = meta.color;
    ctx.stroke();

    const roleLine = held ? `${meta.role} · [${held}]` : meta.role;
    ctx.font = '800 20px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = meta.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(roleLine.slice(0, 34), 280, plateY + 12);

    ctx.font = '800 38px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(username, 280, plateY + 38);

    const pct = Math.max(0, Math.min(1, hp / 20));
    const bx = 140, by = plateY + 95, bw = 280, bh = 10;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = pct > 0.45 ? '#10b981' : (pct > 0.2 ? '#f59e0b' : '#ef4444');
    ctx.fillRect(bx, by, Math.round(bw * pct), bh);

    return { canvas, hasBubble };
  }

  function installThreeHooks(THREE) {
    if (!THREE || THREE.__mirantiaHooked) return;
    THREE.__mirantiaHooked = true;

    const skinTextureCache = new Map();
    const trackedCitizens = new Set();

    function getAgentSkinTexture(username) {
      if (skinTextureCache.has(username)) return skinTextureCache.get(username);
      const loader = new THREE.TextureLoader();
      const tex = loader.load(`/skins/${encodeURIComponent(username)}.png?v=31`);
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
        sprite.scale.set(2.55, 1.22, 1);
        sprite.position.y = 3.12;
      } else {
        sprite.scale.set(2.2, 0.62, 1);
        sprite.position.y = 2.74;
      }
      sprite.renderOrder = 999;
      entityRoot.userData.lastPlateSig = `${Math.round(info.hp ?? 20)}|${info.heldItem || ''}|${info.speech || ''}`;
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

      // 2. Anel Luminoso de Seleção no Chão (estilo Cities: Skylines / SimCity)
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
      ring.visible = false;
      ring.userData.isMirantiaAux = true;
      origAdd.call(entityRoot, ring);
      entityRoot.userData.selectionRing = ring;
    }

    function applyCustomSkinToEntityRoot(entityRoot, username) {
      entityRoot.userData.mirantiaUsername = username;
      entityRoot.userData.walkPhase = Math.random() * Math.PI * 2;
      entityRoot.userData.lastX = entityRoot.position.x;
      entityRoot.userData.lastZ = entityRoot.position.z;

      if (AGENT_META[username]) {
        const customTex = getAgentSkinTexture(username);
        const applyTex = () => {
          entityRoot.traverse((child) => {
            if (child && child.isSkinnedMesh && child.material) {
              child.material.map = customTex;
              child.material.transparent = true;
              child.material.alphaTest = 0.1;
              child.material.needsUpdate = true;
              entityRoot.userData.skinnedMesh = child;
            }
          });
        };
        applyTex();
        setTimeout(applyTex, 150);
        setTimeout(applyTex, 650);
        setTimeout(applyTex, 1800);
        attachSimsPlumbobAndSelectionRing(entityRoot, username);
      }

      trackedCitizens.add(entityRoot);
    }

    const origAdd = THREE.Object3D.prototype.add;
    THREE.Object3D.prototype.add = function (...objs) {
      const res = origAdd.apply(this, objs);
      for (const obj of objs) {
        if (obj && obj.isSprite && pendingUsername && !obj.userData?.isMirantiaAux) {
          const uname = pendingUsername;
          pendingUsername = null;
          this.userData.nameplateSprite = obj;
          updateEntitySprite(this, obj, uname, agentVitals[uname] || { hp: 20 });
          applyCustomSkinToEntityRoot(this, uname);
        }
      }
      return res;
    };

    let lastFrameMs = performance.now();
    let lastPlateSyncMs = 0;
    const skyDay = new THREE.Color(0x7cc4f8);
    const skySunset = new THREE.Color(0xd97757);
    const skyNight = new THREE.Color(0x13203b);
    const skyNightBoost = new THREE.Color(0x2a4570);
    const tmpSky = new THREE.Color();

    const origRender = THREE.WebGLRenderer.prototype.render;
    THREE.WebGLRenderer.prototype.render = function (scene, camera) {
      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0.001, (now - lastFrameMs) / 1000));
      lastFrameMs = now;

      if (scene && scene.background && scene.background.isColor) {
        const tod = ((currentTod % 24000) + 24000) % 24000;
        let nightFactor = 0;
        const targetNightColor = nightVisionBoost ? skyNightBoost : skyNight;
        if (tod >= 13500 && tod <= 22500) {
          nightFactor = 1;
          tmpSky.copy(targetNightColor);
        } else if (tod > 11800 && tod < 13500) {
          nightFactor = (tod - 11800) / 1700;
          tmpSky.copy(skyDay).lerp(skySunset, Math.min(1, nightFactor * 1.4)).lerp(targetNightColor, Math.max(0, nightFactor - 0.35) / 0.65);
        } else if (tod > 22500 || tod < 500) {
          const t = tod > 22500 ? (tod - 22500) / 2000 : (tod + 1500) / 2000;
          nightFactor = 1 - t;
          tmpSky.copy(targetNightColor).lerp(skySunset, Math.min(1, t * 1.3)).lerp(skyDay, Math.max(0, t - 0.4) / 0.6);
        } else {
          tmpSky.copy(skyDay);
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

      const povOwner = activeCamId.startsWith('agent_1p_') ? activeCamId.slice('agent_1p_'.length) : null;
      const focusedOwner = activeCamId.startsWith('agent_3p_')
        ? activeCamId.slice('agent_3p_'.length)
        : povOwner;
      const shouldCheckPlates = now - lastPlateSyncMs > 1200;
      if (shouldCheckPlates) lastPlateSyncMs = now;

      for (const root of trackedCitizens) {
        if (!root.parent) {
          trackedCitizens.delete(root);
          continue;
        }
        const uname = root.userData.mirantiaUsername;
        root.visible = povOwner !== uname;

        const sm = root.userData.skinnedMesh;
        if (sm && AGENT_META[uname]) {
          const expectedTex = getAgentSkinTexture(uname);
          if (sm.material && sm.material.map !== expectedTex) {
            sm.material.map = expectedTex;
            sm.material.needsUpdate = true;
          }
        }

        // Anima Plumbob 3D (rotação + flutuação suave + cor vital estilo The Sims)
        const plumbob = root.userData.plumbobMesh;
        if (plumbob) {
          plumbob.rotation.y = now * 0.0024;
          plumbob.position.y = 2.18 + Math.sin(now * 0.004 + (root.userData.walkPhase || 0)) * 0.06;
          const pHex = computePlumbobHex(agentVitals[uname], currentTod);
          if (plumbob.material.color.getHex() !== pHex) {
            plumbob.material.color.setHex(pHex);
            plumbob.material.emissive.setHex(pHex).multiplyScalar(0.35);
          }
        }

        // Anel de seleção no chão estilo Cities: Skylines quando focado em 3ª pessoa
        const ring = root.userData.selectionRing;
        if (ring) {
          ring.visible = focusedOwner === uname && povOwner !== uname;
          if (ring.visible) {
            const pulse = 1 + Math.sin(now * 0.006) * 0.08;
            ring.scale.set(pulse, pulse, 1);
          }
        }

        const dx = root.position.x - (root.userData.lastX ?? root.position.x);
        const dz = root.position.z - (root.userData.lastZ ?? root.position.z);
        root.userData.lastX = root.position.x;
        root.userData.lastZ = root.position.z;
        const speed = Math.hypot(dx, dz) / dt;

        if (sm && sm.skeleton && sm.skeleton.bones && sm.skeleton.bones.length >= 15) {
          const bones = sm.skeleton.bones;
          if (speed > 0.18) {
            root.userData.walkPhase = (root.userData.walkPhase || 0) + dt * Math.min(13, 4.5 + speed * 1.4);
            const swing = Math.sin(root.userData.walkPhase) * 0.58;
            bones[6].rotation.x = swing;
            bones[9].rotation.x = -swing;
            bones[12].rotation.x = -swing;
            bones[14].rotation.x = swing;
          } else {
            const idle = Math.sin(now * 0.0022 + (root.userData.walkPhase || 0)) * 0.045;
            bones[6].rotation.x = bones[6].rotation.x * 0.85 + idle * 0.15;
            bones[9].rotation.x = bones[9].rotation.x * 0.85 - idle * 0.15;
            bones[12].rotation.x *= 0.82;
            bones[14].rotation.x *= 0.82;
          }
        }

        if (shouldCheckPlates && root.userData.nameplateSprite && agentVitals[uname]) {
          const info = agentVitals[uname];
          const sig = `${Math.round(info.hp ?? 20)}|${info.heldItem || ''}|${info.speech || ''}`;
          if (sig !== root.userData.lastPlateSig) {
            updateEntitySprite(root, root.userData.nameplateSprite, uname, info);
          }
        }
      }

      return origRender.call(this, scene, camera);
    };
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
