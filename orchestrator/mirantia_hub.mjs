/**
 * Mirantia 3D — Observatório Multi-Câmeras da Sociedade Autônoma (`Observador_AGY` Live Server v28.1).
 * 100% Desenvolvido pela TECHFERNANDES (R L Fernandes LTDA) — https://techfernandes.com.br
 *
 * Conecta 1 único agente espectador invisível (`Observador_AGY` em `/gamemode spectator`)
 * no centro da cidade e serve:
 *   - `/`              -> Mirantia 3D · TECHFERNANDES (26 câmeras ao vivo, Mosaico 2x2,
 *                         Diretor Autônomo 24h, POV 1ª/3ª pessoa dos 6 cidadãos, Drones aéreos,
 *                         Câmeras Fixas da Cidade, Voo Livre 3D no browser e Raio-X de Cérebros/Sonhos);
 *   - `/viewer/`       -> Cliente WebGL Three.js (`prismarine-viewer`) controlado em tempo real por slot;
 *   - `/api/mirantia/*`-> Telemetria ao vivo dos 6 cérebros bicamerais, sonhos REM, sabedoria coletiva e câmeras.
 *
 * 100% Somente-Leitura para visitantes públicos: zero risco de griefing e zero necessidade de GPU na VM OCI.
 */
import { createViewerStateBridge } from './mirantia_state_bridge.mjs';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { AGENT_VISUAL_PROFILES, ensureAllAgentSkins } from './agent_skins.mjs';
import { COUNCIL_FACTIONS_BY_AGENT, getSharedFrostpunkStewardship, computeWeatherForecast, VANILLA_MINECRAFT_ROUNDS_V46 } from '../infra/mindcraft/overrides/src/agent/frostpunk_stewardship.js';
import { TEN_COMMANDMENTS, THIRTY_GOOD_PRACTICES, computeEntropyOriginState } from '../infra/mindcraft/overrides/src/agent/society_engine.js';
import { getSharedCityBacklog, TEN_EVALUATION_IMPROVEMENT_ROUNDS_V39 } from '../infra/mindcraft/overrides/src/agent/city_backlog.js';
import { ROOF_MASTERY_50_EVIDENCES_V47 } from '../infra/mindcraft/overrides/src/agent/roof_architecture_codex.js';
import {
    PIX_CPF_KEY,
    PIX_CPF_FORMATTED,
    MIN_PIX_AMOUNT_BRL,
    MAX_PATRON_MESSAGE_CHARS,
    buildPixBrCode,
    renderPixQrSvg,
    sanitizePatronSubmission,
} from './pix_brcode.mjs';

const VISUAL_MOTION_30_ROUNDS_V56 = [
    { id: 'VM-R01', pillar: 'Movimento', title: 'Caminhada senoidal de pernas e braços', focus: 'Sincronização de passo com velocidade horizontal real (walkPhase)' },
    { id: 'VM-R02', pillar: 'Movimento', title: 'Inclinação frontal de corrida (Sprint Lean)', focus: 'Tronco inclina para frente proporcionalmente ao deslocamento rápido' },
    { id: 'VM-R03', pillar: 'Movimento', title: 'Oscilação natural de quadris e passo', focus: 'Pequeno bob vertical e balanço orgânico durante caminhada' },
    { id: 'VM-R04', pillar: 'Movimento', title: 'Olhar vivo da cabeça (Idle Look-Around)', focus: 'Rotação sutil yaw/pitch da cabeça ao observar a cidade em repouso' },
    { id: 'VM-R05', pillar: 'Movimento', title: 'Suavização de transição de pose (Lerp)', focus: 'Interpolação contínua sem estalos entre repouso, passo e golpe' },
    { id: 'VM-R06', pillar: 'Movimento', title: 'Postura defensiva com escudo (Shield Guard)', focus: 'Braço esquerdo ergue e rotaciona o escudo em combate ou alerta' },
    { id: 'VM-R07', pillar: 'Movimento', title: 'Pose aérea de salto e escalada', focus: 'Pernas e braços abrem em arco quando o cidadão salta ou sobe blocos' },
    { id: 'VM-R08', pillar: 'Movimento', title: 'Respiração sutil em repouso (Idle Breathing)', focus: 'Expansão rítmica dos ombros e torso quando parado' },
    { id: 'VM-R09', pillar: 'Animação', title: 'Golpe vertical de picareta e machado', focus: 'Arco amplo acima da cabeça com impacto direcionado ao bloco' },
    { id: 'VM-R10', pillar: 'Animação', title: 'Faíscas voxel 3D de trabalho', focus: 'Partículas cúbicas coloridas ejetadas durante mineração e obra' },
    { id: 'VM-R11', pillar: 'Animação', title: 'Poeira 3D nos pés ao correr', focus: 'Nuvem leve de partículas terrosas sob os passos em sprint' },
    { id: 'VM-R12', pillar: 'Animação', title: 'Brilho especular em diamante e ouro', focus: 'Pulso luminoso sutil em ferramentas e armaduras nobres' },
    { id: 'VM-R13', pillar: 'Animação', title: 'Chama viva em tochas e lanternas', focus: 'Oscilação de escala e emissividade quente na mão do cidadão' },
    { id: 'VM-R14', pillar: 'Animação', title: 'Corte diagonal de espada e escavação de pá', focus: 'Trajetórias distintas para combate, terraplanagem e enxada' },
    { id: 'VM-R15', pillar: 'Animação', title: 'Mira de arco e gesto de alimentação', focus: 'Postura lateral de disparo com arco e elevação de comida à boca' },
    { id: 'VM-R16', pillar: 'Animação', title: 'Pulso de assentamento de blocos', focus: 'Movimento rápido de encaixe ao construir paredes e telhados' },
    { id: 'VM-R17', pillar: 'Ferramentas', title: 'Espada voxel 3D de 6 peças', focus: 'Pomo, empunhadura de couro, guarda, lâmina, canal brilhante e ponta' },
    { id: 'VM-R18', pillar: 'Ferramentas', title: 'Picareta voxel 3D de 5 peças', focus: 'Cabo, colar reforçado e pontas anguladas de mineração' },
    { id: 'VM-R19', pillar: 'Ferramentas', title: 'Machado chanfrado com contrapeso', focus: 'Lâmina dupla com chanfro frontal e batente traseiro' },
    { id: 'VM-R20', pillar: 'Ferramentas', title: 'Pá em T, enxada e arco curvo com corda', focus: 'Geometria dedicada para cada família de ferramenta do Minecraft' },
    { id: 'VM-R21', pillar: 'Armaduras', title: 'Elmo 3D com viseira e crista', focus: 'Encaixe exato no osso da cabeça preservando o rosto da skin' },
    { id: 'VM-R22', pillar: 'Armaduras', title: 'Peitoral 3D com ombreiras articuladas', focus: 'Placas torácicas e proteção de ombros seguindo o torso' },
    { id: 'VM-R23', pillar: 'Armaduras', title: 'Calças e botas 3D sincronizadas às pernas', focus: 'Grevas e solados acoplados diretamente às pernas esquerda/direita' },
    { id: 'VM-R24', pillar: 'Visualização', title: 'Sombra de contato 3D sob os pés', focus: 'Disco suave no chão que reduz escala e opacidade no salto' },
    { id: 'VM-R25', pillar: 'Visualização', title: 'Coroa Diamante Nv. 200+ flutuante', focus: 'Halo rotativo sobre cidadãos lendários da Nova Alvorada' },
    { id: 'VM-R26', pillar: 'Visualização', title: 'Renderização 3D Pixel-Art de 498 telhados', focus: 'BufferGeometry com textura 16x16 de tábuas nas escadas (*_stairs)' },
    { id: 'VM-R27', pillar: 'Visualização', title: 'Sincronização em tempo real dos 6 slots', focus: 'Mapeamento ao vivo de mão principal, offhand e 4 peças de armadura' },
    { id: 'VM-R28', pillar: 'UX & Controle', title: 'Seletor de Qualidade 3D (Ultra / Leve · Q)', focus: 'Alterna partículas e densidade visual em tempo real em todos os viewports' },
    { id: 'VM-R29', pillar: 'UX & Controle', title: 'Estado de movimento e item no Dossiê', focus: 'Exibe postura atual (Combate, Trabalho, Exploração, Repouso) e ferramenta' },
    { id: 'VM-R30', pillar: 'UX & Controle', title: 'Catálogo interativo das 30 rodadas no HUD', focus: 'Auditoria transparente de cada melhoria VM-R01..VM-R30 no painel da cidade' },
];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const MINDCRAFT_DIR = path.join(ROOT, 'mindcraft');
const BOTS_DIR = path.join(MINDCRAFT_DIR, 'bots');
const LIVE_DIR = path.join(ROOT, 'runs', 'v2_society_live');
const SKINS_DIR = path.join(LIVE_DIR, 'skins');
const TELEMETRY_HISTORY_FILE = path.join(LIVE_DIR, 'mirantia_telemetry_history.json');
const require = createRequire(path.join(MINDCRAFT_DIR, 'package.json'));

const express = require('express');
const compression = require('compression');
const socketio = require('socket.io');
const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');
const { WorldView } = require('prismarine-viewer/viewer');
const { getVersion: getViewerVersion } = require('prismarine-viewer/viewer/lib/version');
const resolveViewerVersion = (v) => getViewerVersion(v) || '1.21.4';

// v82.0 BlockState Bridge 26.x -> 1.21.4 (ver orchestrator/mirantia_state_bridge.mjs)
const { makeViewerEmitter } = createViewerStateBridge(require, getViewerVersion);

const PORT = Number(process.env.MIRANTIA_PORT || 8088);
const VIAPROXY_HOST = process.env.VIAPROXY_HOST || '127.0.0.1';
const VIAPROXY_PORT = Number(process.env.VIAPROXY_PORT || 25554);
const SPECTATOR_NAME = 'Observador_AGY';
const GUILD_NAMES = ['Antigravity', 'Iris', 'Orion', 'Flora', 'Atlas', 'Vega'];

export const MASTER_PLAN_ZONES = {
    operational_radius_3x: {
        center: [-5, 64, 218],
        core_radius: 90,
        radius: 270,
        minX: -275,
        maxX: 265,
        minZ: -52,
        maxZ: 488,
        minY: -60,
        maxY: 160,
    },
    sitio_underground_no_dig: {
        x1: -24,
        x2: 24,
        z1: 196,
        z2: 250,
        maxY: 63,
        label: 'Subsolo Protegido · Sítio Grande & Biblioteca',
    },
    core_underground_no_dig: {
        x1: -72,
        x2: 74,
        z1: 190,
        z2: 252,
        maxY: 63,
        label: 'Núcleo Urbano Protegido (No-Dig)',
    },
    north_ravine_reserve: {
        x1: -14,
        x2: 28,
        z1: 162,
        z2: 194,
        topY: 64,
        bottomY: 7,
        rimGuardZ: 192,
        label: 'Reserva Natural da Ravina Norte',
    },
    offsite_mining_district: {
        anchor: [-115, 64, 165],
        x1: -145,
        x2: -90,
        z1: 135,
        z2: 190,
        minY: -54,
        maxY: 85,
        steward: 'Atlas',
        retired_portal: [-32, 64, 206],
        label: 'Mina Externa (Oeste-Noroeste)',
    },
    casa_vega_lot: {
        anchor: [108, 64, 228],
        door: [108, 64, 220],
        x1: 100,
        x2: 116,
        z1: 220,
        z2: 236,
        owner: 'Vega',
        label: 'Casa Vega · Jardim Leste II',
    },
};

export const CAMERA_CATALOG = [
    { id: 'auto_director', group: 'tv', badge: 'DIRETOR IA', label: 'Diretor Autônomo 24h (Corte Inteligente)', desc: 'Alterna automaticamente entre obras ativas, alertas de sobrevivência, drones e sonhos REM noturnos' },
    { id: 'agent_3p_Antigravity', group: 'agents_3p', agent: 'Antigravity', badge: 'AGENTE 01', label: 'Antigravity · 3ª Pessoa (Prefeito)', desc: 'Acompanha o Prefeito pelas avenidas, praça e obras urbanas' },
    { id: 'agent_3p_Iris', group: 'agents_3p', agent: 'Iris', badge: 'AGENTE 02', label: 'Iris · 3ª Pessoa (Engenheira)', desc: 'Acompanha a Engenheira-Chefe nos telhados, Biblioteca e Mercado' },
    { id: 'agent_3p_Orion', group: 'agents_3p', agent: 'Orion', badge: 'AGENTE 03', label: 'Orion · 3ª Pessoa (Zelador)', desc: 'Acompanha o Zelador limpando copas flutuantes, gramados e luzes' },
    { id: 'agent_3p_Flora', group: 'agents_3p', agent: 'Flora', badge: 'AGENTE 04', label: 'Flora · 3ª Pessoa (Chef & Horta)', desc: 'Acompanha a Agrônoma na horta, fornos, rebanho e jardins' },
    { id: 'agent_3p_Atlas', group: 'agents_3p', agent: 'Atlas', badge: 'AGENTE 05', label: 'Atlas · 3ª Pessoa (Minerador)', desc: 'Acompanha o Mestre Minerador na Mina Externa (-115, 165) e forja' },
    { id: 'agent_3p_Vega', group: 'agents_3p', agent: 'Vega', badge: 'AGENTE 06', label: 'Vega · 3ª Pessoa (Paisagista)', desc: 'Acompanha a Arquiteta Paisagista nas trilhas orgânicas, Ravina Norte e Casa Vega' },
    { id: 'agent_1p_Antigravity', group: 'agents_1p', agent: 'Antigravity', badge: 'POV 01', label: 'Visão de Antigravity (1ª Pessoa)', desc: 'Perspectiva exata em 1ª pessoa do Prefeito' },
    { id: 'agent_1p_Iris', group: 'agents_1p', agent: 'Iris', badge: 'POV 02', label: 'Visão de Iris (1ª Pessoa)', desc: 'Perspectiva exata em 1ª pessoa da Engenheira-Chefe' },
    { id: 'agent_1p_Orion', group: 'agents_1p', agent: 'Orion', badge: 'POV 03', label: 'Visão de Orion (1ª Pessoa)', desc: 'Perspectiva exata em 1ª pessoa do Zelador' },
    { id: 'agent_1p_Flora', group: 'agents_1p', agent: 'Flora', badge: 'POV 04', label: 'Visão de Flora (1ª Pessoa)', desc: 'Perspectiva exata em 1ª pessoa da Agrônoma' },
    { id: 'agent_1p_Atlas', group: 'agents_1p', agent: 'Atlas', badge: 'POV 05', label: 'Visão de Atlas (1ª Pessoa)', desc: 'Perspectiva exata em 1ª pessoa do Minerador' },
    { id: 'agent_1p_Vega', group: 'agents_1p', agent: 'Vega', badge: 'POV 06', label: 'Visão de Vega (1ª Pessoa)', desc: 'Perspectiva exata em 1ª pessoa da Arquiteta Paisagista' },
    { id: 'drone_orbit_center', group: 'moving', badge: 'DRONE 01', label: 'Drone Orbital 360° (Centro Cívico)', desc: 'Voo circular contínuo sobre o Sítio Grande, Biblioteca e Praça' },
    { id: 'drone_avenue_sweep', group: 'moving', badge: 'DRONE 02', label: 'Drone Travessia Leste-Oeste', desc: 'Voo panorâmico contínuo pelos bairros Oeste, Centro e Leste' },
    { id: 'static_sitio_patio', group: 'static', badge: 'MIRANTE 01', label: 'Casa Grande & Pátio de Fornalhas', cam: [-4, 71, 201], target: [-5, 65, 219] },
    { id: 'static_dormitorio_sonhos', group: 'static', badge: 'MIRANTE 02', label: 'Dormitório das 6 Camas (Sonhos REM)', cam: [-1, 66.2, 219.5], target: [-8, 64.2, 225.5] },
    { id: 'static_biblioteca', group: 'static', badge: 'MIRANTE 03', label: 'Grande Biblioteca Traseira', cam: [-16, 72, 249], target: [-6, 66, 240] },
    { id: 'static_praca_mercado', group: 'static', badge: 'MIRANTE 04', label: 'Praça Cívica & Mercado Leste', cam: [30, 76, 206], target: [43, 65, 225] },
    { id: 'static_casas_leste', group: 'static', badge: 'MIRANTE 05', label: 'Bairro Leste (Casas Flora & Iris)', cam: [48, 74, 220], target: [61, 66, 220] },
    { id: 'static_casas_oeste', group: 'static', badge: 'MIRANTE 06', label: 'Bairro Oeste (Portal Antigo Selado)', cam: [-30, 76, 214], target: [-52, 65, 222] },
    { id: 'static_ravina_espiral', group: 'static', badge: 'MIRANTE 07', label: 'Reserva Natural da Ravina Norte', cam: [1, 72, 193], target: [6, 48, 184] },
    { id: 'static_portinho_sul', group: 'static', badge: 'MIRANTE 08', label: 'Portinho Rio Sul & Panorâmica', cam: [10, 72, 262], target: [2, 65, 238] },
    { id: 'static_casa_vega', group: 'static', badge: 'MIRANTE 09', label: 'Casa Vega · Jardim Leste II', cam: [94, 76, 212], target: [108, 66, 228] },
    { id: 'static_mina_externa', group: 'static', badge: 'MIRANTE 10', label: 'Mina Externa (Oeste-Noroeste)', cam: [-94, 78, 182], target: [-115, 64, 165] },
    { id: 'freecam', group: 'interactive', badge: 'VOO CRIATIVO', label: 'Voo Livre Criativo (WASD / Setas / Mouse)', desc: 'Voe como no modo criativo: WASD ou setas movem, Espaço/E sobe, Shift/Q desce, Ctrl acelera, arrastar olha em volta e o mapa carrega conforme você voa' },
];

function lookAtToYawPitch(camPos, targetPos) {
    const dx = targetPos.x - camPos.x;
    const dy = targetPos.y - (camPos.y + 1.6);
    const dz = targetPos.z - camPos.z;
    const horiz = Math.max(0.001, Math.hypot(dx, dz));
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(dy, horiz);
    return { yaw, pitch };
}

function readJsonSafe(filePath, fallback = {}) {
    try {
        if (fs.existsSync(filePath)) {
            return JSON.parse(fs.readFileSync(filePath, 'utf8'));
        }
    } catch {}
    return fallback;
}

function readTailJsonl(filePath, limit = 2) {
    try {
        if (!fs.existsSync(filePath)) return [];
        const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n').filter(Boolean);
        return lines.slice(-limit).map((l) => {
            try { return JSON.parse(l); } catch { return null; }
        }).filter(Boolean);
    } catch {
        return [];
    }
}

async function runRconCommand(cmd) {
    const { execFile } = await import('node:child_process');
    const pyBin = path.join(ROOT, '.venv', 'bin', 'python');
    return new Promise((resolve) => {
        execFile(pyBin, ['-c', `
from rcon.source import Client as RconClient
from orchestrator.run_v2_society_local import COOP_DIR, RCON_PORT, _read_rcon_password
pw = _read_rcon_password(COOP_DIR)
with RconClient('127.0.0.1', RCON_PORT, passwd=pw, timeout=4) as c:
    print(c.run(${JSON.stringify(cmd)}))
`], { cwd: ROOT, timeout: 6000 }, (_err, stdout) => {
            resolve(String(stdout || '').trim());
        });
    });
}

// Estado global do Diretor Autônomo 24h do Mirantia
const directorState = {
    currentCamId: 'drone_orbit_center',
    headline: 'Mirantia 3D · TECHFERNANDES — Sobrevoando a República Cooperativa da Nova Alvorada',
    lastSwitchMs: 0,
    cycleIdx: 0,
};

let cachedStatePayload = null;
let cachedStateTs = 0;
const liveChatFeed = [];
const latestChatByAgent = new Map();

function cleanDialogueText(rawMsg) {
    return String(rawMsg || '')
        .replace(/![a-zA-Z0-9_]+(\([^)]*\))?/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function formatMinecraftClock(tod = 6000) {
    const norm = (((Number(tod) || 0) % 24000) + 24000) % 24000;
    const totalMinutes = Math.floor(((norm + 6000) % 24000) / 24000 * 1440);
    const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
    const mm = String(totalMinutes % 60).padStart(2, '0');
    return `${hh}:${mm}`;
}

function sanitizeClaimedTask(rawTask) {
    const s = String(rawTask || '').trim();
    if (!s || s.length < 3) return '';
    if (/^(MB-\d+|CID-\d+)/i.test(s)) return s;
    const lower = s.toLowerCase();
    if (lower.includes('venham aqui') || lower.includes('pessoal') || lower.includes('olá')) return '';
    return s.length <= 64 ? s : s.slice(0, 64);
}

let auditRunning = false;
async function triggerArchitectAuditAsync() {
    if (auditRunning) return;
    auditRunning = true;
    try {
        const { execFile } = await import('node:child_process');
        const pyBin = path.join(ROOT, '.venv', 'bin', 'python');
        execFile(pyBin, ['-m', 'orchestrator.city_architect_audit'], { cwd: ROOT, timeout: 25000 }, () => {
            auditRunning = false;
        });
    } catch {
        auditRunning = false;
    }
}

function resolveBuildingCamera(name = '') {
    const n = String(name || '').toLowerCase();
    if (n.includes('vega') || n.includes('jardim leste')) return 'static_casa_vega';
    if (n.includes('mina externa') || n.includes('offsite') || n.includes('off-site')) return 'static_mina_externa';
    if (n.includes('biblioteca')) return 'static_biblioteca';
    if (n.includes('praça') || n.includes('mercado') || n.includes('moinho')) return 'static_praca_mercado';
    if (n.includes('ravina')) return 'static_ravina_espiral';
    if (n.includes('portinho')) return 'static_portinho_sul';
    if (n.includes('flora') || n.includes('iris')) return 'static_casas_leste';
    if (n.includes('antigravity') || n.includes('atlas') || n.includes('orion') || n.includes('mina') || n.includes('torre')) return 'static_casas_oeste';
    return 'static_sitio_patio';
}

const CANONICAL_CHEST_PAIRS = {
    '-3,64,207': { key: 'dbl:PLAZA_NORTH_ORES', label: 'Baú Duplo Norte (Minérios & Pedras)', coords: '-3, 64, 207', cam_id: 'static_sitio_patio' },
    '-2,64,207': { key: 'dbl:PLAZA_NORTH_ORES', label: 'Baú Duplo Norte (Minérios & Pedras)', coords: '-3, 64, 207', cam_id: 'static_sitio_patio' },
    '-2,64,209': { key: 'dbl:PLAZA_EAST_GEAR', label: 'Baú Duplo Leste (Arsenal & Ferramentas)', coords: '-2, 64, 209', cam_id: 'static_sitio_patio' },
    '-2,64,210': { key: 'dbl:PLAZA_EAST_GEAR', label: 'Baú Duplo Leste (Arsenal & Ferramentas)', coords: '-2, 64, 209', cam_id: 'static_sitio_patio' },
    '-6,64,209': { key: 'dbl:PLAZA_WEST_FOOD', label: 'Baú Duplo Oeste (Despensa & Sementes)', coords: '-6, 64, 209', cam_id: 'static_sitio_patio' },
    '-6,64,210': { key: 'dbl:PLAZA_WEST_FOOD', label: 'Baú Duplo Oeste (Despensa & Sementes)', coords: '-6, 64, 209', cam_id: 'static_sitio_patio' },
    '-9,64,218': { key: 'dbl:HOUSE_WEST_WOOD', label: 'Baú da Casa Grande Oeste (Madeiras)', coords: '-9, 64, 218', cam_id: 'static_sitio_patio' },
    '-8,64,218': { key: 'dbl:HOUSE_WEST_WOOD', label: 'Baú da Casa Grande Oeste (Madeiras)', coords: '-9, 64, 218', cam_id: 'static_sitio_patio' },
    '0,64,218':  { key: 'dbl:HOUSE_EAST_RESERVE', label: 'Baú da Casa Grande Leste (Reserva)', coords: '0, 64, 218', cam_id: 'static_sitio_patio' },
    '1,64,218':  { key: 'dbl:HOUSE_EAST_RESERVE', label: 'Baú da Casa Grande Leste (Reserva)', coords: '0, 64, 218', cam_id: 'static_sitio_patio' },
};

function computeCommunityWarehouse(memberSnapshots) {
    const merged = new Map();
    for (const m of memberSnapshots) {
        const byPos = m?.chests_by_pos || {};
        for (const [posKey, entry] of Object.entries(byPos)) {
            if (!entry || typeof entry.items !== 'object') continue;
            const pair = CANONICAL_CHEST_PAIRS[posKey];
            const k = pair ? pair.key : posKey;
            const ts = Number(entry.ts || 0);
            const prev = merged.get(k);
            if (!prev || ts >= prev.ts) {
                const parts = posKey.split(',').map(Number);
                const x = parts[0] || 0;
                const camId = pair
                    ? pair.cam_id
                    : (x >= 30 ? 'static_praca_mercado' : (x <= -28 ? 'static_casas_oeste' : 'static_sitio_patio'));
                const label = pair
                    ? pair.label
                    : (x >= 30 && x <= 50 ? `Banca do Mercado Leste (${posKey})` : `Baú Residencial/Cívico (${posKey})`);
                merged.set(k, {
                    key: k,
                    label,
                    coords: pair ? pair.coords : posKey,
                    cam_id: camId,
                    ts,
                    items: entry.items,
                });
            }
        }
    }

    const totalsByItem = {};
    const chestsList = [];
    let grandTotal = 0;

    for (const ch of merged.values()) {
        let chestTotal = 0;
        const topInChest = [];
        for (const [item, cntRaw] of Object.entries(ch.items || {})) {
            const cnt = Number(cntRaw || 0);
            if (cnt <= 0) continue;
            const cleanItem = String(item).replace('minecraft:', '');
            totalsByItem[cleanItem] = (totalsByItem[cleanItem] || 0) + cnt;
            chestTotal += cnt;
            grandTotal += cnt;
            topInChest.push([cleanItem, cnt]);
        }
        topInChest.sort((a, b) => b[1] - a[1]);
        if (chestTotal > 0) {
            chestsList.push({
                label: ch.label,
                coords: ch.coords,
                cam_id: ch.cam_id,
                total_items: chestTotal,
                preview: topInChest.slice(0, 4).map(([k, v]) => `${k}:${v}`).join(', '),
            });
        }
    }

    chestsList.sort((a, b) => b.total_items - a.total_items);
    const topItems = Object.entries(totalsByItem)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 18)
        .map(([item, count]) => ({ item, count }));

    return {
        total_items_stored: grandTotal,
        chests_count: chestsList.length,
        top_items: topItems,
        chests_list: chestsList.slice(0, 10),
    };
}

let telemetryHistoryCache = null;
let lastHistorySampleTs = 0;
let lastHistoryDay = -1;

function updateTelemetryHistory({ now, mcDay, tempC, hopePct, trustPct, cityScore, warehouseTotal, avgWisdom }) {
    if (!telemetryHistoryCache) {
        const loaded = readJsonSafe(TELEMETRY_HISTORY_FILE, { points: [] });
        telemetryHistoryCache = Array.isArray(loaded.points) ? loaded.points : [];
        if (telemetryHistoryCache.length < 4) {
            const auditsTail = readTailJsonl(path.join(LIVE_DIR, 'architect_audits.jsonl'), 10);
            const baseDay = Math.max(1, mcDay - Math.max(4, auditsTail.length));
            if (auditsTail.length >= 2) {
                auditsTail.forEach((a, idx) => {
                    telemetryHistoryCache.push({
                        ts: now - (auditsTail.length - idx) * 240000,
                        day: baseDay + idx,
                        temp_c: [20, 12, 0, -12, -28][(baseDay + idx) % 5],
                        hope_pct: Math.min(100, 82 + idx * 2),
                        trust_pct: Math.min(100, 76 + idx * 2),
                        city_score: Number(a.avg_city_score ?? cityScore),
                        warehouse_items: warehouseTotal,
                        avg_wisdom: Math.max(25, Math.round(avgWisdom - (auditsTail.length - idx) * 3)),
                    });
                });
            } else {
                for (let k = 5; k >= 1; k--) {
                    const d = Math.max(0, mcDay - k);
                    telemetryHistoryCache.push({
                        ts: now - k * 900000,
                        day: d,
                        temp_c: [20, 12, 0, -12, -28][d % 5],
                        hope_pct: Math.max(76, hopePct - k * 2),
                        trust_pct: Math.max(72, trustPct - k * 2),
                        city_score: Number(Math.max(8.1, cityScore - k * 0.06).toFixed(2)),
                        warehouse_items: Math.max(1200, warehouseTotal - k * 280),
                        avg_wisdom: Math.max(20, Math.round(avgWisdom - k * 5)),
                    });
                }
            }
        }
    }

    if (now - lastHistorySampleTs >= 75000 || (mcDay > 0 && mcDay !== lastHistoryDay)) {
        lastHistorySampleTs = now;
        lastHistoryDay = mcDay;
        telemetryHistoryCache.push({
            ts: now,
            day: mcDay,
            temp_c: tempC,
            hope_pct: hopePct,
            trust_pct: trustPct,
            city_score: Number(cityScore.toFixed(2)),
            warehouse_items: warehouseTotal,
            avg_wisdom: Math.round(avgWisdom),
        });
        if (telemetryHistoryCache.length > 48) {
            telemetryHistoryCache = telemetryHistoryCache.slice(-48);
        }
        try {
            fs.mkdirSync(LIVE_DIR, { recursive: true });
            fs.writeFileSync(TELEMETRY_HISTORY_FILE, JSON.stringify({ points: telemetryHistoryCache }, null, 2), 'utf8');
        } catch {}
    }

    return telemetryHistoryCache;
}

const HUMAN_ACTION_LABELS = {
    tendTreeFarm: 'Cultivando & replantando Bosque Sustentável',
    mineResourcesExpedition: 'Em expedição mineral na Mina 3x3',
    buildVillageHouse: 'Construindo & vedando chalé residencial',
    buildGrandLibrary: 'Erguendo a Grande Biblioteca Traseira',
    buildCivicSpace: 'Construindo espaço cívico comunitário',
    buildPavedRoad: 'Traçando via orgânica em curvas de nível',
    buildRavineSpiralStaircase: 'Esculpindo Escadaria Espiral da Ravina',
    renovateSitioGrande: 'Restaurando a Casa Grande & Lareira',
    clearVillageDebris: 'Restaurando Ravina & selando túneis de rato',
    pruneFloatingTreesAndBlocks: 'Podando copas & blocos flutuantes',
    huntFoodDaytime: 'Coletando provisões alimentares no campo',
    smartSmelt: 'Operando fornalhas & Lareira Central',
    forgeTeamGear: 'Forjando ferramentas & escudos para os 6',
    equipBestFromGuildChests: 'Conferindo arsenal nos Baús Comunitários',
    organizeAndDeposit: 'Organizando suprimentos nos Baús',
    prepareBuildMaterials: 'Separando materiais de obra no armazém',
    shareWithAlly: 'Entregando socorro solidário a irmão',
    goToSurface: 'Subindo em segurança para a superfície',
    goToBed: 'Recolhendo-se ao dormitório para Sonho REM',
    goToCoordinates: 'Deslocando-se pela vila',
    consume: 'Alimentando-se para recuperar vigor',
};

function formatHumanAction(rawAction, isNight, pos, claimedTask) {
    const raw = String(rawAction || '').trim();
    if (raw.includes('night_sleep')) {
        if (isNight) return 'Dormindo na cama (Consolidando Sonho REM)';
        return claimedTask ? `Em obra: ${claimedTask}` : `Ativo na vila (${Math.round(pos.x)}, ${Math.round(pos.z)})`;
    }
    if (!raw || raw === 'Idle') {
        if (claimedTask) return `Planejando obra: ${claimedTask}`;
        return Number(pos.y) < 58
            ? `Explorando galerias subterrâneas (Y=${Math.round(pos.y)})`
            : `Deliberando próximo passo (${Math.round(pos.x)}, ${Math.round(pos.z)})`;
    }
    const cleanKey = raw.replace(/^(action:|mode:)/, '').split('(')[0].trim();
    if (HUMAN_ACTION_LABELS[cleanKey]) {
        return HUMAN_ACTION_LABELS[cleanKey];
    }
    return raw.replace(/^action:/, 'Executando ').replace(/^mode:/, 'Modo ');
}

function recordChatMessage(username, message) {
    if (!username || username === SPECTATOR_NAME || username === 'Server') return;
    const clean = cleanDialogueText(message);
    if (!clean || clean.length < 2) return;
    const vis = AGENT_VISUAL_PROFILES[username] || {};
    const entry = {
        ts: Date.now(),
        speaker: username,
        role: vis.role || 'Visitante',
        color: vis.color || '#38bdf8',
        text: clean.slice(0, 180),
    };
    if (liveChatFeed.length && liveChatFeed[0].speaker === entry.speaker && liveChatFeed[0].text === entry.text) {
        return;
    }
    liveChatFeed.unshift(entry);
    if (liveChatFeed.length > 25) liveChatFeed.length = 25;
    latestChatByAgent.set(username, entry);
}

function getLiveAgentPositionAndLook(bot, agentName) {
    if (bot?.entities) {
        for (const e of Object.values(bot.entities)) {
            if (e && e.type === 'player' && e.username === agentName && e.position) {
                const held = e.heldItem?.name || e.equipment?.[0]?.name || '';
                const offhand = e.equipment?.[1]?.name || '';
                const armor = {
                    boots: e.equipment?.[2]?.name || '',
                    leggings: e.equipment?.[3]?.name || '',
                    chestplate: e.equipment?.[4]?.name || '',
                    helmet: e.equipment?.[5]?.name || '',
                };
                return {
                    pos: e.position,
                    yaw: typeof e.yaw === 'number' ? e.yaw : 0,
                    pitch: typeof e.pitch === 'number' ? e.pitch : -0.1,
                    heldItem: held,
                    offhandItem: offhand,
                    armor,
                    liveEntity: true,
                };
            }
        }
    }
    const mem = readJsonSafe(path.join(BOTS_DIR, `guild_member_${agentName}.json`), {});
    if (mem?.pos && typeof mem.pos.x === 'number') {
        return {
            pos: new Vec3(mem.pos.x, mem.pos.y, mem.pos.z),
            yaw: 0,
            pitch: -0.12,
            heldItem: mem.held_item || '',
            offhandItem: '',
            armor: { helmet: '', chestplate: '', leggings: '', boots: '' },
            liveEntity: false,
        };
    }
    return {
        pos: new Vec3(-4, 64, 215),
        yaw: 0,
        pitch: -0.12,
        heldItem: '',
        offhandItem: '',
        armor: { helmet: '', chestplate: '', leggings: '', boots: '' },
        liveEntity: false,
    };
}

function buildLiveMirantiaState(bot) {
    const now = Date.now();
    if (cachedStatePayload && now - cachedStateTs < 1200) {
        return cachedStatePayload;
    }
    const society = readJsonSafe(path.join(BOTS_DIR, 'society_state.json'), {});
    const backlog = readJsonSafe(path.join(BOTS_DIR, 'city_backlog.json'), { items: [] });
    const collective = readJsonSafe(path.join(BOTS_DIR, 'collective_knowledge.json'), { entries: [] });
    const usageTail = readTailJsonl(path.join(LIVE_DIR, 'openrouter_usage.jsonl'), 25);

    let freeCount = 0;
    let quotaErrCount = 0;
    let reflexCount = 0;
    let lastAiError = '';
    const totalCallsWindow = usageTail.length;
    for (const u of usageTail) {
        if (String(u?.model || '').includes(':free') || u?.model === 'openrouter/free' || Number(u?.cost_usd) === 0) {
            freeCount++;
        }
        if (u?.route === 'reflex_backlog_offline') {
            reflexCount++;
        }
        if (Number(u?.status) === 402 || Number(u?.status) === 429) {
            quotaErrCount++;
            lastAiError = String(u?.error || `HTTP ${u?.status}`).slice(0, 120);
        }
    }
    const aiHealthPayload = {
        mode: reflexCount > 0 ? 'reflex_autonomo' : (quotaErrCount >= 5 ? 'quota_exhausted' : 'openrouter_live'),
        needs_credit: quotaErrCount >= 3 || reflexCount > 0,
        quota_errors_recent: quotaErrCount,
        reflex_actions_recent: reflexCount,
        last_error: lastAiError || null,
    };

    const tod = bot?.time?.timeOfDay ?? 6000;
    const isNight = tod >= 12542 && tod <= 23458;
    const mcDay = Math.floor((bot?.time?.age ?? 0) / 24000);

    const rawMemberSnapshots = [];
    const agents = GUILD_NAMES.map((name) => {
        const member = readJsonSafe(path.join(BOTS_DIR, `guild_member_${name}.json`), {});
        rawMemberSnapshots.push(member);
        const life = readJsonSafe(path.join(BOTS_DIR, `mind_life_${name}.json`), {});
        const brain = readJsonSafe(path.join(BOTS_DIR, `brain_${name}.json`), {});
        const thoughts = readTailJsonl(path.join(BOTS_DIR, `mind_thoughts_${name}.jsonl`), 5);
        const livePose = getLiveAgentPositionAndLook(bot, name);
        const hemi = brain.hemispheres || {};
        const lastDream = brain.active_dream_seed || (brain.dreams || []).slice(-1)[0] || null;
        const lastMem = (brain.long_term_memories || []).slice(-1)[0]?.summary || '';
        const lastLesson = (brain.causal_lessons || []).slice(-1)[0]?.rule || '';
        const bag = member.gear_and_bag || member.inventory || {};

        const vis = AGENT_VISUAL_PROFILES[name] || {};
        const fac = COUNCIL_FACTIONS_BY_AGENT[name] || {};
        const lastChat = latestChatByAgent.get(name);
        const recentBubble = lastChat && (now - lastChat.ts <= 18000) ? lastChat.text : '';
        const cleanTask = sanitizeClaimedTask(member.claimed_task);
        const socialBonds = Object.entries(life.social_graph || {})
            .filter(([peer]) => peer !== name)
            .map(([peer, info]) => ({
                peer,
                affinity: Math.round(Number(info?.affinity ?? 75)),
                interactions: Number(info?.interactions ?? 0),
            }))
            .sort((a, b) => (b.interactions - a.interactions) || (b.affinity - a.affinity))
            .slice(0, 5);
        return {
            name,
            role: vis.role || (name === 'Vega' ? 'Paisagista' : 'Cidadão'),
            full_title: vis.fullTitle || (name === 'Vega' ? 'Arquiteta Paisagista & Guardiã da Topografia' : 'Cidadão da Nova Alvorada'),
            hierarchy_title: member.hierarchy_title || fac.seatTitle || vis.role || (name === 'Vega' ? 'Paisagista' : 'Cidadão'),
            color: vis.color || (name === 'Vega' ? '#2dd4bf' : '#38bdf8'),
            skin_url: `/skins/${name}.png?v=38`,
            avatar_url: `/skins/${name}_avatar.png?v=38`,
            archetype: brain.archetype || '',
            faith_virtue: life?.faith_state?.chosen_virtue || 'Fraternidade',
            faith_serenity_pct: Math.round(Number(life?.faith_state?.serenity ?? 0.78) * 100),
            council_faction: fac.faction || 'Conselho da Nova Alvorada',
            council_seat: fac.seatTitle || 'Assento Cívico',
            online: (Math.floor(now / 1000) - Number(member.updated_ts || member.ts || 0)) <= 180 || livePose.liveEntity,
            hp: member.hp ?? member.health ?? 20,
            food: member.food ?? 20,
            held_item: livePose.heldItem || member.held_item || (bag.pick && bag.pick !== 'none' ? bag.pick : (bag.sword && bag.sword !== 'none' ? bag.sword : '')),
            offhand_item: livePose.offhandItem || (bag.has_shield ? 'shield' : ''),
            motion_state: (() => {
                const rawAct = String(member.current_action || '').toLowerCase();
                const held = String(livePose.heldItem || member.held_item || '').toLowerCase();
                const hpNow = Number(member.hp ?? member.health ?? 20);
                if (rawAct.includes('attack') || rawAct.includes('defend') || rawAct.includes('combat') || rawAct.includes('fight') || (hpNow < 15 && held.includes('sword'))) {
                    return 'Em Combate';
                }
                if (rawAct.includes('sleep') || rawAct.includes('bed') || rawAct.includes('idle') || rawAct.includes('rest') || rawAct.includes('wait')) {
                    return 'Repouso';
                }
                if (rawAct.includes('build') || rawAct.includes('roof') || rawAct.includes('mine') || rawAct.includes('dig') || rawAct.includes('craft') || rawAct.includes('place') || rawAct.includes('farm') || rawAct.includes('repair') || rawAct.includes('seal') || cleanTask) {
                    return 'Trabalhando';
                }
                return 'Explorando';
            })(),
            armor: (() => {
                const a = { ...(livePose.armor || { helmet: '', chestplate: '', leggings: '', boots: '' }) };
                const cnt = Number(bag.armor_pieces || 0);
                if (!a.helmet && !a.chestplate && !a.leggings && !a.boots && cnt > 0) {
                    if (cnt >= 1) a.chestplate = 'iron_chestplate';
                    if (cnt >= 2) a.helmet = 'iron_helmet';
                    if (cnt >= 3) a.leggings = 'iron_leggings';
                    if (cnt >= 4) a.boots = 'iron_boots';
                }
                return a;
            })(),
            claimed_task: cleanTask,
            gear: {
                pick: bag.pick && bag.pick !== 'none' ? bag.pick : '',
                sword: bag.sword && bag.sword !== 'none' ? bag.sword : '',
                axe: bag.axe && bag.axe !== 'none' ? bag.axe : '',
                shovel: bag.shovel && bag.shovel !== 'none' ? bag.shovel : '',
                hoe: bag.hoe && bag.hoe !== 'none' ? bag.hoe : '',
                has_shield: Boolean(bag.has_shield),
                armor_pieces: Number(bag.armor_pieces || 0),
                cooked_food: Number(bag.cooked_food || 0),
                coal: Number(bag.coal || 0),
                cobblestone: Number(bag.cobblestone || 0),
            },
            action: formatHumanAction(member.current_action, isNight, livePose.pos, cleanTask),
            raw_action: member.current_action || '',
            social_bonds: socialBonds,
            pos: {
                x: Math.round(livePose.pos.x),
                y: Math.round(livePose.pos.y),
                z: Math.round(livePose.pos.z),
            },
            sector_label: (() => {
                const px = livePose.pos.x, py = livePose.pos.y, pz = livePose.pos.z;
                if (px >= -145 && px <= -90 && pz >= 135 && pz <= 190) return 'Mina Externa (Atlas)';
                if (px >= 100 && px <= 116 && pz >= 220 && pz <= 236) return 'Casa Vega (Jardim Leste II)';
                if (px >= -14 && px <= 28 && pz >= 162 && pz <= 194) return 'Reserva da Ravina Norte';
                if (py <= 63 && px >= -24 && px <= 24 && pz >= 196 && pz <= 250) return 'Subsolo Protegido (Sítio)';
                if (py <= 63 && px >= -72 && px <= 74 && pz >= 190 && pz <= 252) return 'Subsolo Protegido (Vila)';
                if (py < 56) return 'Subsolo / Mina';
                if (px >= -15 && px <= 5 && pz >= 214 && pz <= 231) return 'Sítio Grande';
                if (px >= -14 && px <= 2 && pz >= 234 && pz <= 246) return 'Grande Biblioteca';
                if (px >= 34 && px <= 50 && pz >= 208 && pz <= 225) return 'Praça Central';
                if (px >= 35 && px <= 49 && pz >= 231 && pz <= 241) return 'Mercado da Vila';
                if (px >= -38 && px <= -26 && pz >= 198 && pz <= 214) return 'Portal Antigo (Selado)';
                if (px >= 75) return 'Jardim Leste II (3×)';
                if (px <= -65) return 'Bosque Oeste';
                if (px >= 50) return 'Bairro Leste';
                if (px <= -35) return 'Bairro Oeste';
                return 'Vila Nova Alvorada';
            })(),
            mood: life.mood || 'focado',
            desire: life.dominant_desire || 'construir_sociedade',
            sleeps: life.nights_slept || 0,
            dreams_count: Array.isArray(brain.dreams) ? brain.dreams.length : 0,
            memories_count: Array.isArray(brain.long_term_memories) ? brain.long_term_memories.length : 0,
            lessons_count: Array.isArray(brain.causal_lessons) ? brain.causal_lessons.length : 0,
            wisdom_level: brain.wisdom_level || 1,
            xp: brain.xp_total || 0,
            rational_pct: Math.round(Number(hemi.rational_weight ?? 0.5) * 100),
            creative_pct: Math.round(Number(hemi.creative_weight ?? 0.5) * 100),
            brain_mode: hemi.mode || 'equilibrio_bicameral',
            thought: thoughts.slice(-1)[0]?.text || '',
            recent_thoughts: thoughts.slice().reverse().map((t) => ({
                category: t.category || 'mente',
                text: String(t.text || '').slice(0, 180),
            })).filter((t) => t.text),
            speech_bubble: recentBubble,
            dream: lastDream ? {
                narrative: lastDream.narrative || '',
                aspiration: lastDream.morning_aspiration || '',
            } : null,
            memory: lastMem,
            lesson: lastLesson,
            memories_list: (brain.long_term_memories || []).slice(-5).reverse().map((m) => m.summary || '').filter(Boolean),
            lessons_list: (brain.causal_lessons || []).slice(-6).reverse().map((l) => l.rule || '').filter(Boolean),
            dreams_list: (brain.dreams || []).slice(-4).reverse().map((d) => ({
                narrative: d.narrative || '',
                aspiration: d.morning_aspiration || '',
            })),
        };
    });

    // Corte automático do Diretor Autônomo 24h a cada 16s
    if (now - directorState.lastSwitchMs > 16000) {
        directorState.lastSwitchMs = now;
        directorState.cycleIdx = (directorState.cycleIdx + 1) % 11;
        if (isNight && directorState.cycleIdx % 2 === 0) {
            directorState.currentCamId = 'static_dormitorio_sonhos';
            directorState.headline = `Noite do Dia ${mcDay} · Cidadãos recolhidos nas camas individuais (Consolidação de Sonhos REM)`;
        } else {
            const injured = agents.find((a) => a.online && a.hp <= 8);
            if (injured && directorState.cycleIdx % 3 === 0) {
                directorState.currentCamId = `agent_3p_${injured.name}`;
                directorState.headline = `ALERTA DE SOBREVIVÊNCIA · ${injured.name} com HP ${injured.hp}/20 (${injured.brain_mode})`;
            } else {
                const sequence = [
                    ['agent_3p_Antigravity', 'Prefeito Antigravity coordenando o Plano Diretor 3× da Nova Alvorada'],
                    ['drone_orbit_center', 'Drone Orbital 360° sobre o Sítio Grande, Praça Cívica e Grande Biblioteca'],
                    ['agent_3p_Iris', 'Engenheira-Chefe Iris executando obras estruturais e telhados'],
                    ['static_praca_mercado', 'Movimento ao vivo na Praça Cívica e Mercado Leste'],
                    ['agent_3p_Orion', 'Zelador Orion cuidando da paisagem, gramados e iluminação pública'],
                    ['agent_3p_Vega', 'Paisagista Vega modelando trilhas orgânicas, Ravina Norte e Casa Vega'],
                    ['drone_avenue_sweep', 'Travessia Aérea pelo Eixo Leste-Oeste da cidade'],
                    ['agent_3p_Flora', 'Chef & Agrônoma Flora mantendo o suprimento alimentar da comunidade'],
                    ['static_casa_vega', 'Casa Vega · Jardim Leste II no Distrito Expandido 3×'],
                    ['agent_3p_Atlas', 'Mestre Minerador Atlas operando na Mina Externa (-115, 165)'],
                    ['static_mina_externa', 'Mina Externa Oeste-Noroeste protegendo o subsolo do Sítio Grande'],
                ];
                const pick = sequence[directorState.cycleIdx % sequence.length];
                directorState.currentCamId = pick[0];
                directorState.headline = pick[1];
            }
        }
    }

    const items = Array.isArray(backlog.items) ? backlog.items : [];
    const openItems = items.filter((i) => i.status !== 'done');
    const doneItems = items.filter((i) => i.status === 'done');
    const auditRaw = readJsonSafe(path.join(LIVE_DIR, 'latest_audit.json'), {});

    let frostpunkSnapshot = society.frostpunk || null;
    try {
        const fpEngine = getSharedFrostpunkStewardship(BOTS_DIR);
        const snap0 = fpEngine.getPublicSnapshot();
        if (!snap0?.last_council_session || !Array.isArray(snap0?.districts) || !snap0.districts.length || snap0.weather?.temp_c === undefined) {
            fpEngine.evaluateStewardship({
                mcDay,
                timeOfDay: tod,
                ledger: society.ledger || {},
                bottlenecks: society.bottlenecks || [],
                emergencies: society.emergencies || [],
                teamwork: society.teamwork || {},
                activeMembers: agents.filter((a) => a.online),
                backlogSummary: { open_count: openItems.length, done_count: doneItems.length },
                auditRaw,
            });
        }
        frostpunkSnapshot = fpEngine.getPublicSnapshot();
        // VN-R08 (v46.0): Injeta o clima 100% nativo do servidor Minecraft real (bot.isRaining / bot.thunderState + timeOfDay)
        const nativeWeatherLive = computeWeatherForecast(mcDay, tod, {
            isRaining: Boolean(bot?.isRaining),
            isThundering: Number(bot?.thunderState || 0) > 0,
        });
        if (frostpunkSnapshot) {
            frostpunkSnapshot.weather = nativeWeatherLive;
        }
        const DISTRICT_SPATIAL_MAP = {
            dist_hearth_housing:  { cam_id: 'static_sitio_patio', coords: [-4, 76, 214], color: '#fbbf24' },
            dist_food_horta:      { cam_id: 'static_casas_leste', coords: [56, 75, 214], color: '#f472b6' },
            dist_deep_extraction: { cam_id: 'static_mina_externa', coords: [-115, 76, 165], color: '#a78bfa' },
            dist_industrial_forge:{ cam_id: 'static_casas_oeste', coords: [-46, 75, 218], color: '#f97316' },
            dist_forestry:        { cam_id: 'static_casas_oeste', coords: [-58, 75, 234], color: '#10b981' },
            dist_civic_library:   { cam_id: 'static_biblioteca', coords: [-6, 77, 240], color: '#38bdf8' },
            dist_landscape_vega:  { cam_id: 'static_casa_vega', coords: [108, 75, 228], color: '#2dd4bf' },
            dist_ravine_reserve:  { cam_id: 'static_ravina_espiral', coords: [6, 76, 185], color: '#34d399' },
        };
        if (frostpunkSnapshot && Array.isArray(frostpunkSnapshot.districts)) {
            frostpunkSnapshot.districts = frostpunkSnapshot.districts.map((d) => ({
                ...d,
                ...(DISTRICT_SPATIAL_MAP[d.id] || { cam_id: 'drone_orbit_center', coords: [0, 76, 218], color: '#38bdf8' }),
            }));
        }
    } catch {}

    const architecturePayload = {
        avg_city_score: Number(auditRaw.avg_city_score ?? 8.88),
        gdmc_scores: auditRaw.gdmc_scores || { overall: 8.18, adaptability: 7.87, functionality: 7.43, aesthetics: 8.93, narrative: 8.48 },
        road_avg_pct: Number(auditRaw.master_plan?.road_avg_pct ?? 60.5),
        buildings: (auditRaw.buildings || []).map((b) => ({
            name: b.name,
            score: Number(b.score ?? 8.0),
            issues: Array.isArray(b.issues) ? b.issues.slice(0, 2) : [],
            cam_id: resolveBuildingCamera(b.name),
        })),
        roads: (auditRaw.roads || []).map((r) => ({
            name: r.name,
            paved_pct: Number(r.paved_pct ?? 0),
            lights: Number(r.lights ?? 0),
        })),
        landmarks: Object.values(auditRaw.landmarks || {}).map((lm) => ({
            name: lm.name,
            pct: Number(lm.pct ?? 0),
            blocks: Number(lm.blocks ?? 0),
            phase: lm.phase || '',
            cam_id: resolveBuildingCamera(lm.name),
        })),
    };

    const liveMasterPlanScore = Number(
        auditRaw.master_plan?.score ?? auditRaw.avg_city_score ?? society.mayor?.master_plan_score ?? 8.18
    );
    const warehousePayload = computeCommunityWarehouse(rawMemberSnapshots);
    const avgWisdomNow = agents.length
        ? agents.reduce((s, a) => s + Number(a.wisdom_level || 1), 0) / agents.length
        : 1;
    const avgSerenityNow = agents.length
        ? Math.round(agents.reduce((s, a) => s + Number(a.faith_serenity_pct ?? 78), 0) / agents.length)
        : 78;
    const dayIdx = Math.max(0, Number(mcDay || 0));
    const HOUSE_COORDS_BY_OWNER = {
        Antigravity: [-44, 70.6, 224],
        Iris:        [58, 70.6, 228],
        Orion:       [-58, 70.6, 234],
        Flora:       [58, 70.6, 210],
        Atlas:       [-58, 70.6, 210],
        Vega:        [108, 70.6, 228],
    };
    const personalHouses = GUILD_NAMES.map((owner) => {
        const bHit = (architecturePayload.buildings || []).find((b) =>
            String(b.name || '').toLowerCase().includes(owner.toLowerCase())
        );
        return {
            owner,
            color: AGENT_VISUAL_PROFILES[owner]?.color || (owner === 'Vega' ? '#2dd4bf' : '#38bdf8'),
            coords: HOUSE_COORDS_BY_OWNER[owner],
            score: (bHit && Number.isFinite(Number(bHit.score))) ? Number(bHit.score) : null,
            cam_id: owner === 'Vega'
                ? 'static_casa_vega'
                : (owner === 'Flora' || owner === 'Iris' ? 'static_casas_leste' : 'static_casas_oeste'),
        };
    });
    const sacredCharterPayload = {
        active_commandment: TEN_COMMANDMENTS[dayIdx % TEN_COMMANDMENTS.length],
        active_good_practice: THIRTY_GOOD_PRACTICES[dayIdx % THIRTY_GOOD_PRACTICES.length],
        avg_faith_serenity_pct: avgSerenityNow,
        commandments_10: TEN_COMMANDMENTS,
        good_practices_total: THIRTY_GOOD_PRACTICES.length,
        personal_houses: personalHouses,
    };
    const historyPoints = updateTelemetryHistory({
        now,
        mcDay,
        tempC: Number(frostpunkSnapshot?.weather?.temp_c ?? 12),
        hopePct: Number(frostpunkSnapshot?.metrics?.hope_pct ?? 90),
        trustPct: Number(frostpunkSnapshot?.metrics?.trust_pct ?? 85),
        cityScore: Number(architecturePayload.avg_city_score ?? 8.88),
        warehouseTotal: Number(warehousePayload.total_items_stored ?? 0),
        avgWisdom: avgWisdomNow,
    });

    let mayorBacklogPayload = null;
    try {
        const backlogEngine = getSharedCityBacklog(BOTS_DIR);
        const mgmt = backlogEngine.triageAndRebalanceByMayor({
            auditRaw,
            ledger: society.ledger || {},
            mcDay,
        });
        const freshBacklog = readJsonSafe(path.join(BOTS_DIR, 'city_backlog.json'), { items: [] });
        const freshItems = Array.isArray(freshBacklog.items) ? freshBacklog.items : items;
        const freshOpen = freshItems
            .filter((i) => i.status !== 'done')
            .sort((a, b) => (Number(a.priority ?? 2) - Number(b.priority ?? 2)) || ((a.created_at || 0) - (b.created_at || 0)));
        const freshInProgress = freshOpen.filter((i) => i.status === 'in_progress');
        const freshHumanReqs = freshOpen.filter((i) => String(i.id || '').startsWith('REQ-'));
        const freshDone = freshItems
            .filter((i) => i.status === 'done')
            .sort((a, b) => Number(b.completed_at || 0) - Number(a.completed_at || 0));

        const sitioHolesLive = mgmt?.roof_status?.sitio_roof_holes ?? auditRaw.landscape_defects?.sitio_roof_holes ?? auditRaw.defects?.sitio_roof_holes ?? null;
        const libHolesLive = mgmt?.roof_status?.library_roof_holes ?? auditRaw.landscape_defects?.library_roof_holes ?? auditRaw.defects?.library_roof_holes ?? null;
        const sitioPctLive = sitioHolesLive !== null ? Math.max(0, Math.min(100, Math.round(((64 - Number(sitioHolesLive)) / 64) * 100))) : 0;
        const libPctLive = libHolesLive !== null ? Math.max(0, Math.min(100, Math.round(((77 - Number(libHolesLive)) / 77) * 100))) : 0;
        const plazaScoreLive = Number((architecturePayload.buildings || []).find((b) => /pra[cç]a/i.test(b.name || ''))?.score ?? 7.1);
        const marketScoreLive = Number((architecturePayload.buildings || []).find((b) => /mercado/i.test(b.name || ''))?.score ?? 5.5);

        const sprintBeacons3d = [
            {
                id: 'beacon_sitio_roof',
                label: 'Telhado Sítio Grande',
                owner: mgmt?.sprint_by_citizen?.Iris?.id === 'MB-01' ? 'Iris' : 'Guilda',
                coords: [-5, 73.5, 222],
                pct: sitioPctLive,
                holes: sitioHolesLive,
                status: sitioHolesLive === 0 ? 'sealed' : 'building',
                cam_id: 'static_sitio_patio',
            },
            {
                id: 'beacon_library_roof',
                label: 'Telhado Biblioteca',
                owner: mgmt?.sprint_by_citizen?.Orion?.id === 'MB-03' ? 'Orion' : 'Iris',
                coords: [-6, 73.5, 240],
                pct: libPctLive,
                holes: libHolesLive,
                status: libHolesLive === 0 ? 'sealed' : 'building',
                cam_id: 'static_biblioteca',
            },
            {
                id: 'beacon_plaza',
                label: 'Praça Central',
                owner: 'Flora',
                coords: [42, 71.5, 216],
                pct: Math.round(plazaScoreLive * 10),
                holes: null,
                status: plazaScoreLive >= 9.0 ? 'sealed' : 'building',
                cam_id: 'static_praca',
            },
            {
                id: 'beacon_market',
                label: 'Mercado da Vila',
                owner: 'Orion',
                coords: [42, 71.5, 236],
                pct: Math.round(marketScoreLive * 10),
                holes: null,
                status: marketScoreLive >= 9.0 ? 'sealed' : 'building',
                cam_id: 'static_mercado',
            },
        ];

        const grandmastersCount = agents.filter((a) => Number(a.wisdom_level || 0) >= 100).length;
        const lowHpCitizens = agents
            .filter((a) => a.online && Number(a.hp ?? 20) <= 10)
            .map((a) => ({ name: a.name, hp: Math.round(Number(a.hp ?? 20)), color: a.color }));

        // v41.0: Arcos de Cooperação & Resgate Fraterno 3D entre cidadãos próximos (<= 22 blocos)
        const socialLinks3d = [];
        const onlineList = agents.filter((a) => a.online && a.pos && typeof a.pos.x === 'number');
        for (let i = 0; i < onlineList.length; i++) {
            for (let j = i + 1; j < onlineList.length; j++) {
                const a = onlineList[i];
                const b = onlineList[j];
                const dist = Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z);
                if (dist <= 22) {
                    const isRescue = Number(a.hp ?? 20) <= 10 || Number(b.hp ?? 20) <= 10;
                    socialLinks3d.push({
                        id: `${a.name}_${b.name}`,
                        from: a.name,
                        to: b.name,
                        from_pos: [a.pos.x, a.pos.y + 1.8, a.pos.z],
                        to_pos: [b.pos.x, b.pos.y + 1.8, b.pos.z],
                        dist_blocks: Number(dist.toFixed(1)),
                        kind: isRescue ? 'rescue' : 'coop',
                        label: isRescue ? 'Apoio Vital Fraterno' : 'Cooperação em Obra',
                        cam_id: `agent_3p_${isRescue && Number(a.hp ?? 20) <= 10 ? a.name : b.name}`,
                    });
                }
            }
        }
        socialLinks3d.sort((x, y) => x.dist_blocks - y.dist_blocks);

        const sleepsTotal = agents.reduce((s, a) => s + Number(a.sleeps || 0), 0);
        const dreamsTotal = agents.reduce((s, a) => s + Number(a.dreams_count || 0), 0);
        const memoriesTotal = agents.reduce((s, a) => s + Number(a.memories_count || 0), 0);
        const lessonsTotal = agents.reduce((s, a) => s + Number(a.lessons_count || 0), 0);

        mayorBacklogPayload = {
            mayor: 'Antigravity',
            version: '69.0',
            open_count: freshOpen.length,
            in_progress_count: freshInProgress.length,
            done_count: freshDone.length,
            human_requests_open: freshHumanReqs.length,
            rebalanced_total: Number(mgmt?.rebalanced_total || 0),
            workload_counts: mgmt?.workload_counts || {},
            p0_counts: mgmt?.p0_counts || {},
            sprint_by_citizen: mgmt?.sprint_by_citizen || {},
            roof_status: {
                sitio_roof_holes: sitioHolesLive,
                library_roof_holes: libHolesLive,
                sitio_total_slots: 64,
                library_total_slots: 77,
                sitio_pct: sitioPctLive,
                library_pct: libPctLive,
            },
            sprint_beacons_3d: sprintBeacons3d,
            social_links_3d: socialLinks3d.slice(0, 6),
            city_milestones: {
                library_sealed: libHolesLive === 0,
                sitio_sealed: sitioHolesLive === 0,
                all_grandmasters: grandmastersCount >= agents.length,
                weather_storm_alert: Boolean(bot?.thunderState > 0),
                weather_label: frostpunkSnapshot?.weather?.label || 'Dia Claro',
                weather_temp_c: Number(frostpunkSnapshot?.weather?.temp_c ?? 22),
                city_score: Number(architecturePayload.avg_city_score ?? 8.85),
                synergy_pct: Number(society.teamwork?.synergy_score ?? 75),
            },
            vanilla_rounds_v46: VANILLA_MINECRAFT_ROUNDS_V46,
            roof_codex_50: ROOF_MASTERY_50_EVIDENCES_V47,
            visual_motion_rounds_30: VISUAL_MOTION_30_ROUNDS_V56,
            civilization_records: {
                sleeps_total: sleepsTotal,
                dreams_total: dreamsTotal,
                memories_total: memoriesTotal,
                lessons_total: lessonsTotal,
                orders_done: Number(society.completed_orders_count || 0),
                pillar_saves: Number(society.teamwork?.pillar_saves || 0),
                avg_wisdom: Math.round(avgWisdomNow),
                city_score: Number(architecturePayload.avg_city_score ?? 8.85),
                server_uptime_hours: Number((os.uptime() / 3600).toFixed(1)),
                backlog_completion_pct: Math.round((freshDone.length / Math.max(1, freshDone.length + freshOpen.length)) * 100),
                wisdom_leaderboard: [...agents]
                    .sort((a, b) => Number(b.wisdom_level || 0) - Number(a.wisdom_level || 0))
                    .map((a, idx) => ({
                        rank: idx + 1,
                        name: a.name,
                        wisdom_level: Number(a.wisdom_level || 1),
                        sector: a.sector_label || 'Vila Nova Alvorada',
                        hp: Math.round(Number(a.hp ?? 20)),
                        color: a.color || '#38bdf8',
                    })),
            },
            grandmaster_guild_stats: {
                grandmasters_count: grandmastersCount,
                total_citizens: agents.length,
                avg_wisdom: Math.round(avgWisdomNow),
                low_hp_citizens: lowHpCitizens,
            },
            human_requests: freshHumanReqs.slice(0, 8).map((i) => ({
                id: i.id, title: i.title, owner: i.owner, priority: i.priority, status: i.status, created_by: i.created_by,
            })),
            in_progress: freshInProgress.slice(0, 8).map((i) => ({
                id: i.id, title: i.title, owner: i.owner, priority: i.priority, claimed_by: i.claimed_by, audit_metric: i.audit_metric || null,
            })),
            queued_priority: freshOpen.slice(0, 10).map((i) => ({
                id: i.id, title: i.title, owner: i.owner, priority: i.priority, status: i.status, reassigned_by: i.reassigned_by || null, audit_metric: i.audit_metric || null,
            })),
            done_recent: freshDone.slice(0, 8).map((i) => ({
                id: i.id, title: i.title, owner: i.owner, completed_by: i.completed_by || i.owner,
            })),
            rounds_v39: TEN_EVALUATION_IMPROVEMENT_ROUNDS_V39,
        };
    } catch {}

    // v44.0: Varredura leve de blocos *_stairs nos telhados da vila para renderização 3D real no Mirantia Web
    // (compensa a ausência de modelos *_stairs do protocolo 26.4 no prismarine-viewer)
    let stairsOverlay = buildLiveMirantiaState._cachedStairs || [];
    const lastStairsTs = buildLiveMirantiaState._cachedStairsTs || 0;
    if (bot && typeof bot.blockAt === 'function' && (now - lastStairsTs > 25000 || stairsOverlay.length === 0)) {
        const STAIR_MAT_CODE = {
            oak_stairs: 0,
            spruce_stairs: 1,
            birch_stairs: 2,
            acacia_stairs: 3,
            cobblestone_stairs: 4,
            dark_oak_stairs: 5,
            cherry_stairs: 6,
            stone_brick_stairs: 4,
        };
        const FACING_CODE = { north: 0, south: 1, east: 2, west: 3 };
        const ROOF_BOXES = [
            [-14, 3, 217, 230, 68, 74],   // Sítio Grande
            [-13, 1, 235, 245, 66, 72],   // Grande Biblioteca
            [-47, -35, 221, 233, 66, 72], // Casa Antigravity
            [-61, -49, 207, 219, 66, 72], // Casa Atlas
            [-61, -49, 231, 243, 66, 72], // Casa Orion
            [55, 67, 207, 219, 66, 72],   // Casa Flora
            [55, 67, 225, 237, 66, 72],   // Casa Iris
            [100, 116, 220, 236, 66, 72], // Casa Vega (Jardim Leste II)
        ];
        const foundStairs = [];
        try {
            for (const [x1, x2, z1, z2, y1, y2] of ROOF_BOXES) {
                for (let y = y1; y <= y2; y++) {
                    for (let z = z1; z <= z2; z++) {
                        for (let x = x1; x <= x2; x++) {
                            const blk = bot.blockAt(new Vec3(x, y, z));
                            if (!blk || !blk.name || !blk.name.endsWith('_stairs')) continue;
                            const mc = STAIR_MAT_CODE[blk.name] ?? 0;
                            let fc = 0;
                            try {
                                const props = typeof blk.getProperties === 'function' ? blk.getProperties() : null;
                                if (props && props.facing && FACING_CODE[props.facing] !== undefined) {
                                    fc = FACING_CODE[props.facing];
                                }
                            } catch {}
                            foundStairs.push([x, y, z, mc, fc]);
                        }
                    }
                }
            }
            if (foundStairs.length > 0) {
                stairsOverlay = foundStairs;
                buildLiveMirantiaState._cachedStairs = foundStairs;
                buildLiveMirantiaState._cachedStairsTs = now;
            }
        } catch {}
    }

    // v50.0: Pulso de Atividade & Distância ao Sítio Grande por Cidadão + Alinhamento real das escadas da Biblioteca
    const actionsByAgent = {};
    for (const u of usageTail) {
        if (u?.agent) actionsByAgent[u.agent] = (actionsByAgent[u.agent] || 0) + 1;
    }
    const activityPulse = agents.map((a) => {
        const px = Number(a.pos?.x ?? -5);
        const py = Number(a.pos?.y ?? 64);
        const pz = Number(a.pos?.z ?? 222);
        return {
            name: a.name,
            role: a.role,
            color: a.color,
            online: Boolean(a.online),
            hp: Math.round(Number(a.hp ?? 20)),
            wisdom_level: Number(a.wisdom_level || 1),
            pos: [px, py, pz],
            dist_to_sitio: Math.round(Math.hypot(px - (-5), pz - 222)),
            recent_actions: actionsByAgent[a.name] || 0,
            is_critical_hp: Number(a.hp ?? 20) <= 8,
            cam_id: `agent_3p_${a.name}`,
        };
    });

    if (mayorBacklogPayload?.roof_status && Array.isArray(stairsOverlay) && stairsOverlay.length > 0) {
        let libStairsTotal = 0;
        let libStairsAligned = 0;
        for (const st of stairsOverlay) {
            const [sx, , sz, , fc] = st;
            if (sx >= -12 && sx <= 0 && sz >= 236 && sz <= 244 && sz !== 240) {
                libStairsTotal++;
                const wantFc = sz < 240 ? 1 : 0; // 1=south, 0=north
                if (fc === wantFc) libStairsAligned++;
            }
        }
        mayorBacklogPayload.roof_status.library_stairs_alignment_pct = libStairsTotal > 0
            ? Math.round((libStairsAligned / libStairsTotal) * 100)
            : 100;
    }

    cachedStatePayload = {
        version: 'v69.0',
        brand: {
            product: 'Mirantia 3D',
            author: 'TECHFERNANDES',
            legal_entity: 'Tech Fernandes (R L Fernandes LTDA)',
            site: 'https://techfernandes.com.br',
            repo: 'https://github.com/TechFernandesLTDA/minecraft-ai-guild',
        },
        ts: now,
        mc_day: mcDay,
        mc_clock: formatMinecraftClock(tod),
        time_of_day: tod,
        is_night: isNight,
        spectator_connected: Boolean(bot?.entity),
        director: { ...directorState },
        society: {
            era_name: society.era_name || 'Sociedade Cooperativa Viva',
            era_pct: society.era_progress_pct ?? 0,
            orders_done: society.completed_orders_count ?? 0,
            master_plan_score: liveMasterPlanScore,
            synergy_pct: society.teamwork?.synergy_score ?? 75,
            bottlenecks: society.bottlenecks || [],
            emergencies: society.emergencies || [],
            designated_rescuers: society.designated_rescuers || {},
            ledger: society.ledger || {},
            entropy_origin: computeEntropyOriginState({
                ledger: society.ledger || {},
                bottlenecks: society.bottlenecks || [],
                emergencies: society.emergencies || [],
                roofStatus: mayorBacklogPayload?.roof_status || null,
                teamwork: society.teamwork || {},
                mcDay,
            }),
            persisted_chronicle: (society.chronicle || []).slice(-6).reverse().map((c) => ({
                day: c.day ?? mcDay,
                category: c.category || 'conselho',
                title: c.title || 'Registro da Sociedade',
                text: String(c.text || '').slice(0, 240),
            })),
            faith_pillars: {
                divine_voice: 'Voz do Alto (Livre-Arbítrio & Fé Voluntária)',
                commandments_count: 10,
                good_practices_count: 30,
                virtues_count: 12,
                assemblies: 'Assembleia da Alvorada + Salão do Conselho (6/6)',
            },
        },
        master_plan_zones: MASTER_PLAN_ZONES,
        pix_support: {
            cpf_formatted: PIX_CPF_FORMATTED,
            min_amount_brl: MIN_PIX_AMOUNT_BRL,
            max_message_chars: MAX_PATRON_MESSAGE_CHARS,
            merchant: 'TECHFERNANDES',
            missions: (Array.isArray(backlog.items) ? backlog.items : [])
                .filter((i) => i && i.is_pix_patron)
                .sort((a, b) => Number(b.created_at_real || b.completed_at || 0) - Number(a.created_at_real || a.completed_at || 0))
                .slice(0, 8)
                .map((i) => ({
                    id: i.id,
                    supporter: i.patron_supporter || 'Apoiador PIX',
                    amount_brl: Number(i.patron_amount_brl || MIN_PIX_AMOUNT_BRL),
                    message: i.patron_message || i.human_note || i.title,
                    owner: i.owner || 'Antigravity',
                    action_cmd: i.action_cmd || '!beautifyCivicDetail("auto")',
                    status: i.status || 'open',
                    completed_by: i.completed_by || null,
                    completion_summary: i.completion_summary || null,
                    created_at: Number(i.created_at_real || 0),
                })),
        },
        view_distance: {
            default: 14,
            min: 4,
            max: 35,
            server_loaded: Math.max(12, Math.min(32, Number(process.env.MIRANTIA_SERVER_VIEW_DISTANCE || 24))),
        },
        frostpunk: frostpunkSnapshot,
        sacred_charter: sacredCharterPayload,
        mayor_backlog: mayorBacklogPayload,
        activity_pulse: activityPulse,
        ai_health: aiHealthPayload,
        stairs_overlay: stairsOverlay,
        architecture: architecturePayload,
        warehouse: warehousePayload,
        telemetry_history: historyPoints,
        chat_feed: liveChatFeed.slice(0, 18),
        backlog: {
            open_count: openItems.length,
            done_count: doneItems.length,
            citizen_created: backlog.citizen_created_total || 0,
            top_open: openItems.slice(0, 8).map((i) => ({
                id: i.id,
                title: i.title,
                owner: i.owner,
                priority: i.priority,
                status: i.status,
            })),
            top_done: doneItems.slice(-6).reverse().map((i) => ({
                id: i.id,
                title: i.title,
                owner: i.owner,
            })),
        },
        collective_wisdom: (collective.entries || []).slice(-5).reverse(),
        router_economics: {
            recent_window_calls: totalCallsWindow,
            free_zero_cost_calls: freeCount,
        },
        cameras: CAMERA_CATALOG,
        agents,
    };
    cachedStateTs = now;
    return cachedStatePayload;
}

function computeCameraPose(bot, camId, nowMs) {
    let resolvedId = camId || 'auto_director';
    if (resolvedId === 'auto_director') {
        buildLiveMirantiaState(bot);
        resolvedId = directorState.currentCamId || 'drone_orbit_center';
    }
    if (resolvedId === 'freecam') {
        return { freecam: true, pos: new Vec3(0, 66, 218) };
    }

    if (resolvedId.startsWith('agent_1p_')) {
        const name = resolvedId.replace('agent_1p_', '');
        const p = getLiveAgentPositionAndLook(bot, name);
        return {
            pos: new Vec3(p.pos.x, p.pos.y, p.pos.z),
            yaw: p.yaw,
            pitch: p.pitch,
        };
    }

    if (resolvedId.startsWith('agent_3p_')) {
        const name = resolvedId.replace('agent_3p_', '');
        const p = getLiveAgentPositionAndLook(bot, name);
        const t = nowMs / 1000;
        const angle = p.yaw + Math.sin(t * 0.22) * 0.28;
        const target = new Vec3(p.pos.x, p.pos.y + 1.25, p.pos.z);
        const idealDist = 4.4;
        const idealHeight = 2.25;
        let safeFrac = 1.0;
        if (bot && typeof bot.blockAt === 'function') {
            // v57.0: Spring-Arm anti-colisão para a câmera 3ª pessoa não ficar presa atrás de tetos/paredes
            const dx = Math.sin(angle) * idealDist;
            const dy = idealHeight - 1.25;
            const dz = Math.cos(angle) * idealDist;
            for (let step = 2; step <= 8; step++) {
                const frac = step / 8;
                const probe = new Vec3(
                    Math.floor(target.x + dx * frac),
                    Math.floor(target.y + dy * frac),
                    Math.floor(target.z + dz * frac)
                );
                const blk = bot.blockAt(probe);
                if (blk && blk.boundingBox === 'block' && !String(blk.name || '').includes('glass') && !String(blk.name || '').includes('leaves')) {
                    safeFrac = Math.max(0.42, (step - 1) / 8);
                    break;
                }
            }
        }
        const camPos = new Vec3(
            target.x + Math.sin(angle) * idealDist * safeFrac,
            target.y + (idealHeight - 1.25) * safeFrac,
            target.z + Math.cos(angle) * idealDist * safeFrac
        );
        const { yaw, pitch } = lookAtToYawPitch(camPos, target);
        return { pos: camPos, yaw, pitch };
    }

    if (resolvedId === 'drone_orbit_center') {
        const t = nowMs / 1000;
        const angle = t * 0.09;
        const rad = 52;
        const camPos = new Vec3(
            Math.cos(angle) * rad,
            84 + Math.sin(t * 0.18) * 4,
            218 + Math.sin(angle) * rad
        );
        const target = new Vec3(2, 65, 220);
        const { yaw, pitch } = lookAtToYawPitch(camPos, target);
        return { pos: camPos, yaw, pitch };
    }

    if (resolvedId === 'drone_avenue_sweep') {
        const t = nowMs / 1000;
        const sweepX = Math.sin(t * 0.08) * 66;
        const camPos = new Vec3(sweepX, 76, 202);
        const target = new Vec3(sweepX * 0.75, 65, 222);
        const { yaw, pitch } = lookAtToYawPitch(camPos, target);
        return { pos: camPos, yaw, pitch };
    }

    const staticSpec = CAMERA_CATALOG.find((c) => c.id === resolvedId && c.cam && c.target);
    if (staticSpec) {
        const camPos = new Vec3(staticSpec.cam[0], staticSpec.cam[1], staticSpec.cam[2]);
        const target = new Vec3(staticSpec.target[0], staticSpec.target[1], staticSpec.target[2]);
        const { yaw, pitch } = lookAtToYawPitch(camPos, target);
        return { pos: camPos, yaw, pitch };
    }

    const defCam = new Vec3(-4, 74, 200);
    const defTgt = new Vec3(-4, 66, 220);
    return { pos: defCam, ...lookAtToYawPitch(defCam, defTgt) };
}

async function startHub() {
    const generatedSkins = ensureAllAgentSkins(SKINS_DIR);
    console.log(`[MirantiaHub · TECHFERNANDES] ${Object.keys(generatedSkins).length} skins 64x64 dual-layer exclusivas geradas:`, Object.keys(generatedSkins).join(', '));

    const app = express();
    app.use(compression());
    app.use(express.json());

    const server = http.createServer(app);
    const io = socketio(server, { path: '/viewer/socket.io' });

    app.use('/skins', express.static(SKINS_DIR, { maxAge: '10m' }));

    const viewerSkinScriptPath = path.join(__dirname, 'mirantia_viewer_skin.js');
    app.get('/mirantia-viewer-skin.js', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.sendFile(viewerSkinScriptPath);
    });

    // v83.0: Voo Livre Criativo (WASD/setas, subir/descer, turbo, roda) — só ativa quando cam=freecam
    const creativeFlightScriptPath = path.join(__dirname, 'mirantia_creative_flight.js');
    app.get('/mirantia-creative-flight.js', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.sendFile(creativeFlightScriptPath);
    });

    const customViewerHtml = `<!DOCTYPE html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <title>Mirantia 3D Viewport · TECHFERNANDES</title>
    <style>
      html, body { height: 100%; margin: 0; padding: 0; overflow: hidden; background: #070b14; }
      canvas { display: block; width: 100%; height: 100%; margin: 0; padding: 0; }
    </style>
  </head>
  <body>
    <script src="/mirantia-viewer-skin.js?v=62"></script>
    <script src="/mirantia-creative-flight.js?v=83"></script>
    <script src="index.js"></script>
  </body>
</html>`;

    app.get(['/viewer', '/viewer/', '/viewer/index.html'], (req, res) => {
        if (!req.path.endsWith('/') && !req.path.endsWith('.html')) {
            const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
            res.redirect(302, `/viewer/${qs}`);
            return;
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(customViewerHtml);
    });

    const viewerPublicDir = path.join(MINDCRAFT_DIR, 'node_modules', 'prismarine-viewer', 'public');
    app.use('/viewer', express.static(viewerPublicDir, { maxAge: '1h', index: false }));

    const uiHtmlPath = path.join(__dirname, 'mirantia_ui.html');
    app.get('/', (_req, res) => {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.sendFile(uiHtmlPath);
    });

    let activeBot = null;
    const slotCameraMap = new Map();
    const slotViewDistanceMap = new Map();
    const activeSockets = new Set();
    const DEFAULT_VIEW_DISTANCE = 14;
    const MIN_VIEW_DISTANCE = 4;
    const MAX_VIEW_DISTANCE = 35; // 5x do antigo raio de 7 chunks (= 560m raio / 1120x1120 blocos)
    const MAX_FREECAM_RADIUS = 950; // 5x do antigo limite de 190 blocos
    const SERVER_VIEW_DISTANCE = Math.max(12, Math.min(32, Number(process.env.MIRANTIA_SERVER_VIEW_DISTANCE || 24)));
    const clampViewDistance = (v) => {
        const n = Math.round(Number(v));
        if (!Number.isFinite(n)) return DEFAULT_VIEW_DISTANCE;
        return Math.max(MIN_VIEW_DISTANCE, Math.min(MAX_VIEW_DISTANCE, n));
    };
    const getSlotViewDistance = (slotKey) => slotViewDistanceMap.get(slotKey) ?? DEFAULT_VIEW_DISTANCE;

    app.get('/api/mirantia/state', (_req, res) => {
        res.json(buildLiveMirantiaState(activeBot));
    });

    app.get('/api/mirantia/tls-allow', (req, res) => {
        const domain = String(req.query?.domain || '').toLowerCase();
        if (domain === 'mirantia.techfernandes.com.br') {
            res.status(200).send('OK');
            return;
        }
        res.status(403).send('Forbidden');
    });

    app.post('/api/mirantia/camera', (req, res) => {
        const slotKey = String(req.body?.slotKey || 'default:0');
        const camId = String(req.body?.camId || 'auto_director');
        slotCameraMap.set(slotKey, camId);
        res.json({ ok: true, slotKey, camId });
    });

    // v100.0: PIX QR Code fixo (CPF 06875277913, mín. R$ 3,00) + Missão de apoiador até 300 chars
    const pixRateLimitByIp = new Map();
    app.get('/api/mirantia/pix_qr', (req, res) => {
        try {
            const rawAmount = req.query?.amount !== undefined ? req.query.amount : MIN_PIX_AMOUNT_BRL;
            const amount = Number(String(rawAmount).replace(',', '.'));
            if (!Number.isFinite(amount) || amount < MIN_PIX_AMOUNT_BRL) {
                res.status(400).json({
                    ok: false,
                    error: `Valor mínimo do PIX é R$ ${MIN_PIX_AMOUNT_BRL.toFixed(2).replace('.', ',')}.`,
                    min_amount_brl: MIN_PIX_AMOUNT_BRL,
                });
                return;
            }
            const amountRounded = Math.round(amount * 100) / 100;
            const brcode = buildPixBrCode({ amountBrl: amountRounded });
            const qrSvg = renderPixQrSvg(brcode, { sizePx: 168, margin: 4 });
            res.setHeader('Cache-Control', 'no-store');
            res.json({
                ok: true,
                cpf_key: PIX_CPF_KEY,
                cpf_formatted: PIX_CPF_FORMATTED,
                amount_brl: amountRounded,
                min_amount_brl: MIN_PIX_AMOUNT_BRL,
                max_message_chars: MAX_PATRON_MESSAGE_CHARS,
                merchant: 'TECHFERNANDES',
                brcode,
                qr_svg: qrSvg,
            });
        } catch (err) {
            res.status(400).json({
                ok: false,
                error: err?.message || 'Erro ao gerar QR Code PIX.',
                min_amount_brl: MIN_PIX_AMOUNT_BRL,
            });
        }
    });

    app.post('/api/mirantia/pix_support', (req, res) => {
        const clientIp = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
        const nowMs = Date.now();
        const lastMs = Number(pixRateLimitByIp.get(clientIp) || 0);
        if (lastMs && nowMs - lastMs < 10000) {
            const waitSec = Math.ceil((10000 - (nowMs - lastMs)) / 1000);
            res.status(429).json({
                ok: false,
                error: `Aguarde ${waitSec}s antes de enviar outra missão PIX.`,
            });
            return;
        }
        try {
            const clean = sanitizePatronSubmission({
                supporter: req.body?.supporter,
                amountBrl: req.body?.amount,
                message: req.body?.message,
            });
            const backlogEngine = getSharedCityBacklog(BOTS_DIR);
            const queued = backlogEngine.queuePatronPixRequest(clean);
            const amtFmt = clean.amountBrl.toFixed(2).replace('.', ',');

            const portalDir = path.join(LIVE_DIR, 'portal');
            fs.mkdirSync(portalDir, { recursive: true });
            const inboxPath = path.join(portalDir, `inbox_${queued.owner}.jsonl`);
            fs.appendFileSync(inboxPath, JSON.stringify({
                ts: nowMs,
                kind: 'pix_patron',
                mission_id: queued.id,
                supporter: clean.supporter,
                amount_brl: clean.amountBrl,
                message: clean.message,
                assigned_agent: queued.owner,
                action_cmd: queued.action_cmd,
                title: queued.title,
            }) + '\n', 'utf8');

            const auditLogPath = path.join(LIVE_DIR, 'pix_contributions.jsonl');
            fs.appendFileSync(auditLogPath, JSON.stringify({
                ts: nowMs,
                iso: new Date(nowMs).toISOString(),
                mission_id: queued.id,
                supporter: clean.supporter,
                amount_brl: clean.amountBrl,
                message: clean.message,
                assigned_agent: queued.owner,
                action_cmd: queued.action_cmd,
                ip_tag: clientIp.slice(0, 45),
            }) + '\n', 'utf8');

            liveChatFeed.unshift({
                ts: nowMs,
                speaker: clean.supporter,
                role: `Apoiador PIX R$ ${amtFmt}`,
                color: '#facc15',
                text: `[${queued.id} -> ${queued.owner}] ${clean.message.slice(0, 180)}`,
            });
            if (liveChatFeed.length > 25) liveChatFeed.length = 25;
            cachedStateTs = 0;
            pixRateLimitByIp.set(clientIp, nowMs);

            res.json({
                ok: true,
                mission: {
                    id: queued.id,
                    supporter: clean.supporter,
                    amount_brl: clean.amountBrl,
                    message: clean.message,
                    assigned_agent: queued.owner,
                    action_cmd: queued.action_cmd,
                    status: 'open',
                },
            });
        } catch (err) {
            res.status(400).json({
                ok: false,
                error: err?.message || 'Não foi possível registrar sua missão PIX.',
                min_amount_brl: MIN_PIX_AMOUNT_BRL,
            });
        }
    });

    // Raio de visão ajustável POR USUÁRIO (4..35 chunks = até 5× o antigo raio de 7 chunks!)
    app.post('/api/mirantia/view_distance', (req, res) => {
        const clientId = String(req.body?.clientId || '');
        const slotKey = String(req.body?.slotKey || '');
        const vd = clampViewDistance(req.body?.viewDistance);
        let updated = 0;
        const targetKeys = new Set();
        if (slotKey) targetKeys.add(slotKey);
        if (clientId) {
            for (const s of activeSockets) {
                if (s._mirantiaSlotKey && s._mirantiaSlotKey.startsWith(`${clientId}:`)) {
                    targetKeys.add(s._mirantiaSlotKey);
                }
            }
            for (const k of slotViewDistanceMap.keys()) {
                if (k.startsWith(`${clientId}:`)) targetKeys.add(k);
            }
        }
        if (targetKeys.size === 0 && !slotKey && !clientId) {
            res.status(400).json({ ok: false });
            return;
        }
        for (const k of targetKeys) {
            slotViewDistanceMap.set(k, vd);
        }
        for (const s of activeSockets) {
            if (!targetKeys.has(s._mirantiaSlotKey) || !s._mirantiaWorldView) continue;
            const wv = s._mirantiaWorldView;
            wv.viewDistance = vd;
            wv.updatePosition(wv.lastPos, true).catch(() => {});
            updated++;
        }
        res.json({ ok: true, viewDistance: vd, updated, slots: targetKeys.size });
    });

    // v83.0 / v96.1: Voo Livre Criativo — recarrega os chunks ao redor da câmera livre do visitante (raio 5× = 950m).
    // Somente leitura (move apenas a "janela" de chunks enviada ao navegador; nada muda no mundo).
    app.post('/api/mirantia/freecam_pos', (req, res) => {
        const slotKey = String(req.body?.slotKey || '');
        const x = Number(req.body?.x);
        const y = Number(req.body?.y);
        const z = Number(req.body?.z);
        if (!slotKey || ![x, y, z].every(Number.isFinite) || slotCameraMap.get(slotKey) !== 'freecam') {
            res.status(400).json({ ok: false });
            return;
        }
        const cx = 0;
        const cz = 218;
        const dist = Math.hypot(x - cx, z - cz);
        const k = dist > MAX_FREECAM_RADIUS ? MAX_FREECAM_RADIUS / dist : 1;
        const pos = new Vec3(cx + (x - cx) * k, Math.min(170, Math.max(40, y)), cz + (z - cz) * k);
        const nowMs = Date.now();
        let updated = 0;
        for (const s of activeSockets) {
            if (s._mirantiaSlotKey !== slotKey || !s._mirantiaWorldView) continue;
            if (s._mirantiaLastFreecamUpdate && nowMs - s._mirantiaLastFreecamUpdate < 400) continue;
            s._mirantiaLastFreecamUpdate = nowMs;
            s._mirantiaWorldView.updatePosition(pos).catch(() => {});
            updated++;
        }
        res.json({ ok: true, updated });
    });

    io.on('connection', (socket) => {
        const referer = String(socket.handshake?.headers?.referer || '');
        let slotKey = 'default:0';
        let initialCam = 'auto_director';
        try {
            const u = new URL(referer, 'http://localhost');
            slotKey = u.searchParams.get('slotKey') || 'default:0';
            initialCam = u.searchParams.get('cam') || slotCameraMap.get(slotKey) || 'auto_director';
            slotCameraMap.set(slotKey, initialCam);
            const vdParam = u.searchParams.get('vd');
            if (vdParam !== null && vdParam !== '') {
                slotViewDistanceMap.set(slotKey, clampViewDistance(vdParam));
            }
        } catch {}

        socket._mirantiaSlotKey = slotKey;
        socket._mirantiaFreecamSent = false;
        activeSockets.add(socket);

        const attachWorldToSocket = (bot) => {
            if (!bot?.entity || socket._mirantiaWorldAttached) return;
            socket._mirantiaWorldAttached = true;
            socket.emit('version', resolveViewerVersion(bot.version));
            const anchorPos = new Vec3(0, 74, 218);
            const worldView = new WorldView(bot.world, getSlotViewDistance(socket._mirantiaSlotKey), anchorPos, makeViewerEmitter(socket, bot.version));
            socket._mirantiaWorldView = worldView;
            worldView.init(anchorPos).catch(() => {});
            worldView.listenToBot(bot);
        };

        if (activeBot?.entity) {
            attachWorldToSocket(activeBot);
        }

        socket.on('disconnect', () => {
            activeSockets.delete(socket);
            if (socket._mirantiaWorldView && activeBot) {
                try { socket._mirantiaWorldView.removeListenersFromBot(activeBot); } catch {}
            }
        });
    });

    // Loop de transmissão de câmeras 3D a ~14 FPS para os visitantes conectados
    setInterval(() => {
        if (!activeBot?.entity || activeSockets.size === 0) return;
        const nowMs = Date.now();
        for (const socket of activeSockets) {
            if (!socket._mirantiaWorldAttached) {
                socket._mirantiaWorldAttached = true;
                socket.emit('version', resolveViewerVersion(activeBot.version));
                const anchorPos = new Vec3(0, 74, 218);
                const worldView = new WorldView(activeBot.world, getSlotViewDistance(socket._mirantiaSlotKey), anchorPos, makeViewerEmitter(socket, activeBot.version));
                socket._mirantiaWorldView = worldView;
                worldView.init(anchorPos).catch(() => {});
                worldView.listenToBot(activeBot);
            }
            const camId = slotCameraMap.get(socket._mirantiaSlotKey) || 'auto_director';
            const pose = computeCameraPose(activeBot, camId, nowMs);
            if (pose.freecam) {
                if (!socket._mirantiaFreecamSent) {
                    socket._mirantiaFreecamSent = true;
                    socket.emit('position', { pos: pose.pos, addMesh: false });
                }
            } else {
                socket._mirantiaFreecamSent = false;
                socket.emit('position', {
                    pos: pose.pos,
                    yaw: pose.yaw,
                    pitch: pose.pitch,
                    addMesh: false,
                });
            }
        }
    }, 75);

    const connectSpectatorBot = () => {
        console.log(`[MirantiaHub · TECHFERNANDES] Conectando observador ${SPECTATOR_NAME} em ${VIAPROXY_HOST}:${VIAPROXY_PORT}...`);
        const bot = mineflayer.createBot({
            host: VIAPROXY_HOST,
            port: VIAPROXY_PORT,
            username: SPECTATOR_NAME,
            version: '26.1',
            auth: 'offline',
            physicsEnabled: false,
            checkTimeoutInterval: 60000,
        });

        // Protocolo 1.21.4+ / 26.4: envia tick_end após pacotes de movimento e limpa fila em teleport_confirm
        let lastPositionUpdate = 0;
        let pendingPositionPacket = null;
        const POSITION_THROTTLE_MS = 55;
        const originalWrite = bot._client.write.bind(bot._client);
        const writeWithTick = (packetName, packetData) => {
            const res = originalWrite(packetName, packetData);
            if (packetName === 'position' || packetName === 'position_look' || packetName === 'look' || packetName === 'flying') {
                try { originalWrite('tick_end', {}); } catch {}
            }
            return res;
        };
        bot._client.write = function (name, data) {
            if (name === 'teleport_confirm') {
                if (pendingPositionPacket) {
                    clearTimeout(pendingPositionPacket);
                    pendingPositionPacket = null;
                }
                lastPositionUpdate = 0;
                return originalWrite(name, data);
            }
            if (name === 'position' || name === 'position_look' || name === 'look') {
                const snapshot = data && typeof data === 'object' ? { ...data } : data;
                if (!Number.isFinite(snapshot?.x ?? 0) || !Number.isFinite(snapshot?.y ?? 0) || !Number.isFinite(snapshot?.z ?? 0)) {
                    return;
                }
                const now = Date.now();
                if (now - lastPositionUpdate < POSITION_THROTTLE_MS) {
                    if (pendingPositionPacket) clearTimeout(pendingPositionPacket);
                    pendingPositionPacket = setTimeout(() => {
                        pendingPositionPacket = null;
                        lastPositionUpdate = Date.now();
                        writeWithTick(name, snapshot);
                    }, POSITION_THROTTLE_MS - (now - lastPositionUpdate));
                    return;
                }
                lastPositionUpdate = now;
                if (pendingPositionPacket) {
                    clearTimeout(pendingPositionPacket);
                    pendingPositionPacket = null;
                }
                return writeWithTick(name, snapshot);
            }
            return writeWithTick(name, data);
        };

        bot.on('login', () => {
            bot.physicsEnabled = false;
        });

        bot.on('chat', (username, message) => {
            recordChatMessage(username, message);
        });

        bot.once('spawn', async () => {
            bot.physicsEnabled = false;
            activeBot = bot;
            await runRconCommand(`gamemode spectator ${SPECTATOR_NAME}`);
            await runRconCommand(`tp ${SPECTATOR_NAME} 0 76 218`);
            console.log(`[MirantiaHub · TECHFERNANDES] ${SPECTATOR_NAME} estável em /gamemode spectator em (0, 76, 218) (view-distance=${SERVER_VIEW_DISTANCE} chunks = ${SERVER_VIEW_DISTANCE * 32}x${SERVER_VIEW_DISTANCE * 32} blocos; por visitante: ${MIN_VIEW_DISTANCE}..${MAX_VIEW_DISTANCE} chunks)!`);
        });

        const onEnd = (reason) => {
            console.warn(`[MirantiaHub] ${SPECTATOR_NAME} desconectou (${reason || 'end'}) — reconectando em 5s...`);
            if (activeBot === bot) activeBot = null;
            for (const s of activeSockets) {
                s._mirantiaWorldAttached = false;
            }
            setTimeout(connectSpectatorBot, 5000);
        };
        bot.once('end', onEnd);
        bot.once('error', (err) => {
            console.warn('[MirantiaHub] Aviso conexão bot:', err?.message || err);
        });
    };

    const BIND_HOST = process.env.MIRANTIA_BIND_HOST || (process.env.MINECRAFT_LOCAL_ONLY === '1' ? '127.0.0.1' : '0.0.0.0');
    server.listen(PORT, BIND_HOST, () => {
        console.log(`[MirantiaHub · TECHFERNANDES] Mirantia 3D ativo em http://${BIND_HOST}:${PORT}`);
        connectSpectatorBot();
        triggerArchitectAuditAsync();
        setInterval(triggerArchitectAuditAsync, 240_000);
    });
}

startHub().catch((err) => {
    console.error('[MirantiaHub] Erro fatal:', err);
    process.exit(1);
});
