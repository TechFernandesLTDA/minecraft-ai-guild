/**
 * Mirantia 3D WebGL Enhancer — TECHFERNANDES.
 *
 * Executa dentro de cada viewport `/viewer/` antes do bundle `index.js` do prismarine-viewer:
 *   1. Aplica a skin 3D 64x64 exclusiva (`/skins/<Agente>.png`, NearestFilter, dual-layer 3D)
 *      individualmente em Antigravity, Iris, Orion, Flora e Atlas;
 *   2. Substitui o texto preto padrão por Crachás Flutuantes 3D HD com cargo, cor oficial e barra de HP;
 *   3. Anima braços e pernas (`THREE.Skeleton` bones) suavemente conforme cada agente caminha ou trabalha;
 *   4. Oculta a malha interna do próprio agente apenas quando a câmera está em POV 1ª pessoa dele;
 *   5. Sincroniza iluminação atmosférica 3D (amanhecer, sol pleno, pôr do sol e luar visível) com o relógio do servidor.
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
  let agentVitals = {}; // name -> { hp, action }

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'mirantia_sync') {
      if (typeof d.camId === 'string') activeCamId = d.camId;
      if (typeof d.timeOfDay === 'number') currentTod = d.timeOfDay;
      if (d.vitals && typeof d.vitals === 'object') {
        agentVitals = d.vitals;
      }
    }
  });

  // 1. Captura determinística do username no exato instante em que entities.js desenha o sprite
  let pendingUsername = null;
  const origFillText = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
    if (x === 100 && y === 0 && typeof text === 'string' && text.trim()) {
      pendingUsername = text.trim();
    }
    return origFillText.apply(this, arguments);
  };

  function drawHdNameplateCanvas(username, hp = 20) {
    const meta = AGENT_META[username] || { role: 'VISITANTE', color: '#e2e8f0', accent: '#38bdf8' };
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 148;
    const ctx = canvas.getContext('2d');

    // Fundo pílula translúcida escura com borda luminosa na cor do agente
    const rx = 24, ry = 14, rw = 464, rh = 118, rad = 24;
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

    ctx.fillStyle = 'rgba(9, 13, 24, 0.84)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = meta.color;
    ctx.stroke();

    // Tag superior do papel social
    ctx.font = '800 22px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = meta.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(meta.role, 256, 26);

    // Nome principal do agente
    ctx.font = '800 40px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(username, 256, 54);

    // Barra de vida (HP / 20)
    const pct = Math.max(0, Math.min(1, Number(hp ?? 20) / 20));
    const bx = 116, by = 108, bw = 280, bh = 10;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = pct > 0.45 ? '#10b981' : (pct > 0.2 ? '#f59e0b' : '#ef4444');
    ctx.fillRect(bx, by, Math.round(bw * pct), bh);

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
      const tex = loader.load(`/skins/${encodeURIComponent(username)}.png?v=29`);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.flipY = false;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      skinTextureCache.set(username, tex);
      return tex;
    }

    function applyCustomSkinToEntityRoot(entityRoot, username) {
      entityRoot.userData.mirantiaUsername = username;
      entityRoot.userData.walkPhase = Math.random() * Math.PI * 2;
      entityRoot.userData.lastX = entityRoot.position.x;
      entityRoot.userData.lastZ = entityRoot.position.z;
      entityRoot.userData.lastHpRendered = 20;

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
        // Re-garante após o callback assíncrono original do steve.png terminar
        setTimeout(applyTex, 150);
        setTimeout(applyTex, 650);
        setTimeout(applyTex, 1800);
      }

      trackedCitizens.add(entityRoot);
    }

    const origAdd = THREE.Object3D.prototype.add;
    THREE.Object3D.prototype.add = function (...objs) {
      const res = origAdd.apply(this, objs);
      for (const obj of objs) {
        if (obj && obj.isSprite && pendingUsername) {
          const uname = pendingUsername;
          pendingUsername = null;

          // Substitui sprite preto padrão por Crachá 3D HD da TECHFERNANDES
          const hp = agentVitals[uname]?.hp ?? 20;
          const plateCanvas = drawHdNameplateCanvas(uname, hp);
          const plateTex = new THREE.Texture(plateCanvas);
          plateTex.needsUpdate = true;
          obj.material = new THREE.SpriteMaterial({
            map: plateTex,
            transparent: true,
            depthTest: false,
          });
          obj.scale.set(2.1, 0.61, 1);
          obj.position.y = 2.38;
          obj.renderOrder = 999;
          this.userData.nameplateSprite = obj;

          applyCustomSkinToEntityRoot(this, uname);
        }
      }
      return res;
    };

    // 2. Loop 60 FPS no WebGLRenderer: animação de passos, atualização de HP no crachá, POV mask e ciclo solar
    let lastFrameMs = performance.now();
    let lastHpSyncMs = 0;
    const skyDay = new THREE.Color(0x7cc4f8);
    const skySunset = new THREE.Color(0xd97757);
    const skyNight = new THREE.Color(0x13203b);
    const tmpSky = new THREE.Color();

    const origRender = THREE.WebGLRenderer.prototype.render;
    THREE.WebGLRenderer.prototype.render = function (scene, camera) {
      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0.001, (now - lastFrameMs) / 1000));
      lastFrameMs = now;

      // Atmosfera solar/noturna suave sem escurecer demais a visão noturna
      if (scene && scene.background && scene.background.isColor) {
        const tod = ((currentTod % 24000) + 24000) % 24000;
        let nightFactor = 0;
        if (tod >= 13500 && tod <= 22500) {
          nightFactor = 1;
          tmpSky.copy(skyNight);
        } else if (tod > 11800 && tod < 13500) {
          nightFactor = (tod - 11800) / 1700;
          tmpSky.copy(skyDay).lerp(skySunset, Math.min(1, nightFactor * 1.4)).lerp(skyNight, Math.max(0, nightFactor - 0.35) / 0.65);
        } else if (tod > 22500 || tod < 500) {
          const t = tod > 22500 ? (tod - 22500) / 2000 : (tod + 1500) / 2000;
          nightFactor = 1 - t;
          tmpSky.copy(skyNight).lerp(skySunset, Math.min(1, t * 1.3)).lerp(skyDay, Math.max(0, t - 0.4) / 0.6);
        } else {
          tmpSky.copy(skyDay);
        }
        scene.background.lerp(tmpSky, 0.05);

        for (const ch of scene.children) {
          if (ch.isAmbientLight) {
            ch.intensity = 1.05 - nightFactor * 0.35; // mantém 0.70 à noite para nitidez total
          } else if (ch.isDirectionalLight) {
            ch.intensity = 0.75 - nightFactor * 0.4;
          }
        }
      }

      const povOwner = activeCamId.startsWith('agent_1p_') ? activeCamId.slice('agent_1p_'.length) : null;
      const shouldRefreshPlates = now - lastHpSyncMs > 2500;
      if (shouldRefreshPlates) lastHpSyncMs = now;

      for (const root of trackedCitizens) {
        if (!root.parent) {
          trackedCitizens.delete(root);
          continue;
        }
        const uname = root.userData.mirantiaUsername;
        // Em 1ª pessoa (POV), oculta a malha interna do próprio agente observado para não obstruir a câmera
        root.visible = povOwner !== uname;

        // Re-garante a skin personalizada se o loader padrão do steve.png tiver sobrescrito
        const sm = root.userData.skinnedMesh;
        if (sm && AGENT_META[uname]) {
          const expectedTex = getAgentSkinTexture(uname);
          if (sm.material && sm.material.map !== expectedTex) {
            sm.material.map = expectedTex;
            sm.material.needsUpdate = true;
          }
        }

        // Animação natural de braços e pernas ao caminhar
        const dx = root.position.x - (root.userData.lastX ?? root.position.x);
        const dz = root.position.z - (root.userData.lastZ ?? root.position.z);
        root.userData.lastX = root.position.x;
        root.userData.lastZ = root.position.z;
        const speed = Math.hypot(dx, dz) / dt;

        if (sm && sm.skeleton && sm.skeleton.bones && sm.skeleton.bones.length >= 15) {
          const bones = sm.skeleton.bones;
          // Índices do player geometry em prismarine-viewer: 6=leftArm, 9=rightArm, 12=leftLeg, 14=rightLeg
          if (speed > 0.18) {
            root.userData.walkPhase = (root.userData.walkPhase || 0) + dt * Math.min(13, 4.5 + speed * 1.4);
            const swing = Math.sin(root.userData.walkPhase) * 0.58;
            bones[6].rotation.x = swing;
            bones[9].rotation.x = -swing;
            bones[12].rotation.x = -swing;
            bones[14].rotation.x = swing;
          } else {
            // Respiração sutil em repouso
            const idle = Math.sin(now * 0.0022 + (root.userData.walkPhase || 0)) * 0.045;
            bones[6].rotation.x = bones[6].rotation.x * 0.85 + idle * 0.15;
            bones[9].rotation.x = bones[9].rotation.x * 0.85 - idle * 0.15;
            bones[12].rotation.x *= 0.82;
            bones[14].rotation.x *= 0.82;
          }
        }

        // Atualiza barra de HP do crachá 3D quando o HP do agente mudar
        if (shouldRefreshPlates && root.userData.nameplateSprite && agentVitals[uname]) {
          const newHp = Math.round(Number(agentVitals[uname].hp ?? 20));
          if (newHp !== root.userData.lastHpRendered) {
            root.userData.lastHpRendered = newHp;
            const newCanvas = drawHdNameplateCanvas(uname, newHp);
            const tex = new THREE.Texture(newCanvas);
            tex.needsUpdate = true;
            const oldMap = root.userData.nameplateSprite.material.map;
            root.userData.nameplateSprite.material.map = tex;
            root.userData.nameplateSprite.material.needsUpdate = true;
            if (oldMap && oldMap.dispose) oldMap.dispose();
          }
        }
      }

      return origRender.call(this, scene, camera);
    };
  }

  // Intercepta window.THREE no exato momento em que o bundle index.js define global.THREE = require('three')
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
