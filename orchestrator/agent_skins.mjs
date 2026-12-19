/**
 * Gerador Autoral de Skins 64x64 Dual-Layer Minecraft + Avatares HD — Mirantia 3D · TECHFERNANDES.
 *
 * Gera texturas PNG 64x64 no formato oficial Mojang Dual-Layer (head + hat 3D, body + jacket 3D,
 * rightArm + rightSleeve 3D, leftArm + leftSleeve 3D, rightLeg + rightPants 3D, leftLeg + leftPants 3D)
 * e retratos 128x128 pixel-art nítidos para a interface web:
 *   1. Antigravity — Prefeito & Urbanista (Traje azul-imperial, faixa dourada, coroa cívica 3D, olhos ciano)
 *   2. Iris        — Engenheira-Chefe (Capacete de obra âmbar 3D, cabelo ruivo-cobre, jaqueta petróleo e esquadro)
 *   3. Orion       — Zelador & Guardião Ambiental (Capuz florestal 3D, túnica musgo, suspensórios e luvas de couro)
 *   4. Flora       — Chef & Agrônoma (Guirlanda floral de cerejeira 3D, cabelos loiros, avental terracota/trigo)
 *   5. Atlas       — Mestre Minerador & Ferreiro (Elmo de aço com lanterna de diamante 3D, barba, peitoral de forja)
 *   6. Vega        — Arquiteta Paisagista & Guardiã da Topografia (Túnica esmeralda/sálvia, lenço terracota, bússola/folha, cabelo castanho quente)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const MINDCRAFT_DIR = path.join(ROOT, 'mindcraft');
const require = createRequire(path.join(MINDCRAFT_DIR, 'package.json'));
const { createCanvas } = require('canvas');

export const AGENT_VISUAL_PROFILES = {
    Antigravity: {
        role: 'Prefeito',
        fullTitle: 'Prefeito & Urbanista',
        color: '#38bdf8',
        accent: '#fbbf24',
        skinTone: '#e8b48a',
        skinShadow: '#d1996e',
        hair: '#231815',
        eyes: '#22d3ee',
        shirt: '#0f2547',
        shirtLight: '#173668',
        pants: '#0b182e',
        boots: '#1c1917',
    },
    Iris: {
        role: 'Engenheira',
        fullTitle: 'Engenheira-Chefe & Arquiteta',
        color: '#f59e0b',
        accent: '#06b6d4',
        skinTone: '#f1c29b',
        skinShadow: '#daa57c',
        hair: '#9a3412',
        eyes: '#10b981',
        shirt: '#0e7490',
        shirtLight: '#155e75',
        pants: '#334155',
        boots: '#451a03',
    },
    Orion: {
        role: 'Zelador',
        fullTitle: 'Zelador & Guardião Ambiental',
        color: '#10b981',
        accent: '#a3e635',
        skinTone: '#dfb088',
        skinShadow: '#c4936a',
        hair: '#5c3a21',
        eyes: '#84cc16',
        shirt: '#166534',
        shirtLight: '#15803d',
        pants: '#57534e',
        boots: '#3f2718',
    },
    Flora: {
        role: 'Chef & Horta',
        fullTitle: 'Chef & Agrônoma',
        color: '#f472b6',
        accent: '#fbbf24',
        skinTone: '#f5cba7',
        skinShadow: '#dfb08b',
        hair: '#d99b26',
        eyes: '#3b82f6',
        shirt: '#fef3c7',
        shirtLight: '#fde68a',
        pants: '#3f6212',
        boots: '#5c3419',
    },
    Atlas: {
        role: 'Minerador',
        fullTitle: 'Mestre Minerador & Ferreiro',
        color: '#a78bfa',
        accent: '#38bdf8',
        skinTone: '#c9936b',
        skinShadow: '#ad7852',
        hair: '#1f242d',
        eyes: '#60a5fa',
        shirt: '#374151',
        shirtLight: '#4b5563',
        pants: '#1f2937',
        boots: '#111827',
    },
    Vega: {
        role: 'Paisagista',
        fullTitle: 'Arquiteta Paisagista & Guardiã da Topografia',
        color: '#34d399',
        accent: '#c26d4a',
        skinTone: '#ecbd99',
        skinShadow: '#d3a07b',
        hair: '#6b4226',
        eyes: '#059669',
        shirt: '#2f6f5e',
        shirtLight: '#3f8772',
        pants: '#444b43',
        boots: '#5a3822',
    },
};

function hexToRgb(hex) {
    const clean = hex.replace('#', '');
    const n = parseInt(clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shadeHex(hex, delta) {
    const [r, g, b] = hexToRgb(hex);
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    const rr = clamp(r + delta).toString(16).padStart(2, '0');
    const gg = clamp(g + delta).toString(16).padStart(2, '0');
    const bb = clamp(b + delta).toString(16).padStart(2, '0');
    return `#${rr}${gg}${bb}`;
}

function setPx(ctx, x, y, color) {
    if (x < 0 || x >= 64 || y < 0 || y >= 64 || !color) return;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, 1, 1);
}

function fillRectTextured(ctx, x, y, w, h, baseHex, variance = 8) {
    for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) {
            const hash = (((x + dx) * 37 + (y + dy) * 17) % 5) - 2;
            setPx(ctx, x + dx, y + dy, shadeHex(baseHex, hash * (variance / 2)));
        }
    }
}

/**
 * Pinta todas as 6 faces de uma caixa UV padrão Mojang 64x64:
 *   up:    (ux + d,         uy,     w, d)
 *   down:  (ux + d + w,     uy,     w, d)
 *   right: (ux,             uy + d, d, h)
 *   front: (ux + d,         uy + d, w, h)
 *   left:  (ux + d + w,     uy + d, d, h)
 *   back:  (ux + 2*d + w,   uy + d, w, h)
 */
function paintCubeFaces(ctx, ux, uy, w, h, d, baseHex, variance = 8) {
    fillRectTextured(ctx, ux + d, uy, w, d, shadeHex(baseHex, 10), variance);          // up
    fillRectTextured(ctx, ux + d + w, uy, w, d, shadeHex(baseHex, -18), variance);     // down
    fillRectTextured(ctx, ux, uy + d, d, h, shadeHex(baseHex, -8), variance);          // right
    fillRectTextured(ctx, ux + d, uy + d, w, h, baseHex, variance);                    // front
    fillRectTextured(ctx, ux + d + w, uy + d, d, h, shadeHex(baseHex, -6), variance);  // left
    fillRectTextured(ctx, ux + 2 * d + w, uy + d, w, h, shadeHex(baseHex, -12), variance); // back
}

function paintBaseHumanoid(ctx, p) {
    // 1. Cabeça (uv 0,0 | 8x8x8)
    paintCubeFaces(ctx, 0, 0, 8, 8, 8, p.skinTone, 6);
    // Topo da cabeça = cabelo
    fillRectTextured(ctx, 8, 0, 8, 8, p.hair, 10);
    // Trás da cabeça = cabelo (x=24..31, y=8..14)
    fillRectTextured(ctx, 24, 8, 8, 6, p.hair, 10);
    // Laterais do cabelo (x=0..7 e x=16..23, topo y=8..11 + costeletas)
    fillRectTextured(ctx, 0, 8, 8, 3, p.hair, 10);
    fillRectTextured(ctx, 16, 8, 8, 3, p.hair, 10);
    fillRectTextured(ctx, 0, 11, 3, 3, p.hair, 10);
    fillRectTextured(ctx, 21, 11, 3, 3, p.hair, 10);
    // Franja frontal (x=8..15, y=8..9)
    fillRectTextured(ctx, 8, 8, 8, 2, p.hair, 10);

    // Olhos expressivos na face frontal (x=8..15, y=8..15)
    // Olho direito (9,12 branco, 10,12 íris) e olho esquerdo (14,12 branco, 13,12 íris)
    setPx(ctx, 9, 12, '#ffffff');
    setPx(ctx, 10, 12, p.eyes);
    setPx(ctx, 13, 12, p.eyes);
    setPx(ctx, 14, 12, '#ffffff');
    // Sobrancelhas
    setPx(ctx, 9, 11, shadeHex(p.hair, -10));
    setPx(ctx, 10, 11, shadeHex(p.hair, -10));
    setPx(ctx, 13, 11, shadeHex(p.hair, -10));
    setPx(ctx, 14, 11, shadeHex(p.hair, -10));
    // Nariz / boca sutil
    setPx(ctx, 11, 13, p.skinShadow);
    setPx(ctx, 12, 13, p.skinShadow);
    setPx(ctx, 11, 14, shadeHex(p.skinShadow, -18));
    setPx(ctx, 12, 14, shadeHex(p.skinShadow, -18));

    // 2. Tronco base (uv 16,16 | 8x12x4) -> front=(20..27, 20..31), back=(32..39, 20..31)
    paintCubeFaces(ctx, 16, 16, 8, 12, 4, p.shirt, 8);
    // Gola de pele no topo do peito
    setPx(ctx, 23, 20, p.skinTone);
    setPx(ctx, 24, 20, p.skinTone);

    // 3. Braço Direito (uv 40,16 | 4x12x4) & Braço Esquerdo (uv 32,48 | 4x12x4)
    paintCubeFaces(ctx, 40, 16, 4, 12, 4, p.shirtLight, 8);
    paintCubeFaces(ctx, 32, 48, 4, 12, 4, p.shirtLight, 8);
    // Mãos (últimos 3 pixels de altura y+d+9..11) em tom de pele
    fillRectTextured(ctx, 40, 29, 16, 3, p.skinTone, 5);
    fillRectTextured(ctx, 48, 16, 4, 4, p.skinShadow, 5); // bottom mão dir
    fillRectTextured(ctx, 32, 61, 16, 3, p.skinTone, 5);
    fillRectTextured(ctx, 40, 48, 4, 4, p.skinShadow, 5); // bottom mão esq

    // 4. Perna Direita (uv 0,16 | 4x12x4) & Perna Esquerda (uv 16,48 | 4x12x4)
    paintCubeFaces(ctx, 0, 16, 4, 12, 4, p.pants, 8);
    paintCubeFaces(ctx, 16, 48, 4, 12, 4, p.pants, 8);
    // Botas (últimos 3 pixels das pernas)
    fillRectTextured(ctx, 0, 29, 16, 3, p.boots, 6);
    fillRectTextured(ctx, 8, 16, 4, 4, shadeHex(p.boots, -15), 4);
    fillRectTextured(ctx, 16, 61, 16, 3, p.boots, 6);
    fillRectTextured(ctx, 24, 48, 4, 4, shadeHex(p.boots, -15), 4);
}

function decorateAntigravity(ctx) {
    // Camada 3D HAT (uv 32,0 | 8x8x8 -> front x=40..47, y=8..15): Coroa/Laurel Cívica Dourada com Gema Ciano
    // Aro dourado em toda a volta da cabeça (y=9..10 nas 4 faces: x=32..63)
    fillRectTextured(ctx, 32, 9, 32, 2, '#f59e0b', 10);
    // Pontas reais da coroa na frente (x=40..47, y=8)
    for (const px of [40, 42, 45, 47]) setPx(ctx, px, 8, '#fde047');
    // Gema Antigravity Ciano brilhante no centro da coroa (43..44, 9)
    setPx(ctx, 43, 8, '#67e8f9');
    setPx(ctx, 44, 8, '#67e8f9');
    setPx(ctx, 43, 9, '#06b6d4');
    setPx(ctx, 44, 9, '#22d3ee');

    // Camisa branca e gravata ciano no centro do terno (front body x=20..27, y=20..31)
    fillRectTextured(ctx, 23, 21, 2, 7, '#f8fafc', 4);
    fillRectTextured(ctx, 23, 22, 2, 5, '#0ea5e9', 6);

    // Camada 3D JACKET (uv 16,32 | 8x12x4 -> front x=20..27, y=36..47):
    // Lapelas imperiais + Faixa Prefeito Dourada diagonal + Cinto cerimonial
    fillRectTextured(ctx, 20, 36, 2, 11, '#1e3a8a', 6);
    fillRectTextured(ctx, 26, 36, 2, 11, '#1e3a8a', 6);
    // Faixa dourada diagonal (frente e costas)
    for (let i = 0; i < 8; i++) {
        setPx(ctx, 20 + i, 37 + i, '#fbbf24');
        setPx(ctx, 20 + i, 38 + i, '#d97706');
        setPx(ctx, 32 + (7 - i), 37 + i, '#fbbf24');
    }
    // Fivela dourada nas botas (pants layer uv 0,32 e 0,48)
    setPx(ctx, 5, 45, '#fbbf24');
    setPx(ctx, 6, 45, '#fbbf24');
    setPx(ctx, 5, 61, '#fbbf24');
    setPx(ctx, 6, 61, '#fbbf24');
    // Punhos dourados nas mangas 3D (rightSleeve uv 40,32; leftSleeve uv 48,48)
    fillRectTextured(ctx, 40, 44, 16, 1, '#fbbf24', 4);
    fillRectTextured(ctx, 48, 60, 16, 1, '#fbbf24', 4);
}

function decorateIris(ctx) {
    // Cabelo ruivo comprido descendo pelas costas e ombros
    fillRectTextured(ctx, 20, 20, 2, 5, '#9a3412', 8);
    fillRectTextured(ctx, 26, 20, 2, 5, '#9a3412', 8);
    fillRectTextured(ctx, 33, 20, 6, 6, '#9a3412', 10);

    // Camada 3D HAT (uv 32,0): Capacete de Engenheira Civil Âmbar/Dourado + Óculos Técnicos
    fillRectTextured(ctx, 40, 0, 8, 8, '#f59e0b', 8); // topo capacete
    fillRectTextured(ctx, 32, 8, 32, 3, '#f59e0b', 8); // casco completo
    fillRectTextured(ctx, 39, 10, 10, 1, '#d97706', 4); // aba frontal
    // Lanterna/emblema técnico branco e ciano no capacete
    setPx(ctx, 43, 9, '#ecfeff');
    setPx(ctx, 44, 9, '#22d3ee');

    // Camada 3D JACKET (uv 16,32): Colete Técnico de Arquitetura + Esquadro Dourado + Cinto de Obras
    fillRectTextured(ctx, 20, 36, 3, 10, '#164e63', 6);
    fillRectTextured(ctx, 25, 36, 3, 10, '#164e63', 6);
    fillRectTextured(ctx, 32, 36, 8, 10, '#164e63', 6);
    // Faixas refletivas de engenharia
    fillRectTextured(ctx, 20, 42, 3, 1, '#fbbf24', 2);
    fillRectTextured(ctx, 25, 42, 3, 1, '#fbbf24', 2);
    fillRectTextured(ctx, 32, 42, 8, 1, '#fbbf24', 2);
    // Cinto de ferramentas
    fillRectTextured(ctx, 16, 46, 24, 2, '#78350f', 6);
    setPx(ctx, 23, 46, '#e2e8f0');
    setPx(ctx, 24, 46, '#fbbf24');
}

function decorateOrion(ctx) {
    // Camada 3D HAT (uv 32,0): Capuz/Boina Verde-Floresta de Guardião Ambiental
    fillRectTextured(ctx, 40, 0, 8, 8, '#14532d', 8);
    fillRectTextured(ctx, 32, 8, 8, 7, '#14532d', 8);
    fillRectTextured(ctx, 48, 8, 16, 7, '#14532d', 8);
    fillRectTextured(ctx, 40, 8, 8, 2, '#166534', 8);
    // Broche de folha verde-limão na boina
    setPx(ctx, 41, 9, '#a3e635');
    setPx(ctx, 42, 8, '#84cc16');

    // Camada 3D JACKET (uv 16,32): Suspensórios de couro e bolsa de sementes/poda
    for (let y = 36; y < 46; y++) {
        setPx(ctx, 21, y, '#78350f');
        setPx(ctx, 26, y, '#78350f');
    }
    fillRectTextured(ctx, 16, 45, 24, 2, '#5c3419', 6);
    setPx(ctx, 23, 45, '#a3e635');
    setPx(ctx, 24, 45, '#a3e635');
    // Luvas de couro de jardinagem nas mangas 3D
    fillRectTextured(ctx, 40, 43, 16, 3, '#78350f', 6);
    fillRectTextured(ctx, 48, 59, 16, 3, '#78350f', 6);
}

function decorateFlora(ctx) {
    // Cabelos loiros longos + bochechas coradas
    setPx(ctx, 9, 13, '#f9a8d4');
    setPx(ctx, 14, 13, '#f9a8d4');
    fillRectTextured(ctx, 20, 20, 2, 6, '#d99b26', 8);
    fillRectTextured(ctx, 26, 20, 2, 6, '#d99b26', 8);
    fillRectTextured(ctx, 33, 20, 6, 7, '#d99b26', 8);

    // Camada 3D HAT (uv 32,0): Guirlanda/Coroa de Flores de Cerejeira e Folhas Verdes!
    const wreathColors = ['#22c55e', '#f472b6', '#fbcfe8', '#16a34a', '#fbbf24', '#f472b6', '#22c55e', '#f9a8d4'];
    for (let x = 0; x < 32; x++) {
        setPx(ctx, 32 + x, 9, wreathColors[x % wreathColors.length]);
        if (x % 2 === 0) setPx(ctx, 32 + x, 8, wreathColors[(x + 2) % wreathColors.length]);
    }

    // Camada 3D JACKET (uv 16,32): Avental de Chef & Agrônoma Terracota com Trigo Dourado
    fillRectTextured(ctx, 21, 38, 6, 9, '#be185d', 8);
    fillRectTextured(ctx, 16, 42, 24, 1, '#9d174d', 4); // tira do avental
    // Espiga de trigo dourada bordada no centro do avental
    setPx(ctx, 23, 40, '#fde047');
    setPx(ctx, 24, 41, '#facc15');
    setPx(ctx, 23, 42, '#fde047');
    setPx(ctx, 24, 43, '#ca8a04');
}

function decorateAtlas(ctx) {
    // Barba robusta de ferreiro no queixo (front head x=9..14, y=13..15)
    fillRectTextured(ctx, 9, 14, 6, 2, '#1f242d', 6);
    setPx(ctx, 9, 13, '#1f242d');
    setPx(ctx, 14, 13, '#1f242d');
    setPx(ctx, 11, 14, '#9a6b4c');
    setPx(ctx, 12, 14, '#9a6b4c');

    // Camada 3D HAT (uv 32,0): Elmo de Aço Escuro com Lanterna Frontal de Diamante Ciano
    fillRectTextured(ctx, 40, 0, 8, 8, '#334155', 8);
    fillRectTextured(ctx, 32, 8, 32, 3, '#1e293b', 8);
    // Protetores laterais do elmo
    fillRectTextured(ctx, 38, 11, 2, 3, '#334155', 6);
    fillRectTextured(ctx, 48, 11, 2, 3, '#334155', 6);
    // Lanterna de Diamante Ciano acesa na testa (x=42..45, y=8..10)
    fillRectTextured(ctx, 42, 8, 4, 3, '#0284c7', 4);
    setPx(ctx, 43, 9, '#e0f2fe');
    setPx(ctx, 44, 9, '#67e8f9');

    // Camada 3D JACKET (uv 16,32): Peitoral/Ombreiras de Ferro + Avental de Forja e Núcleo Diamante
    fillRectTextured(ctx, 20, 36, 8, 5, '#64748b', 10);
    fillRectTextured(ctx, 32, 36, 8, 5, '#475569', 10);
    setPx(ctx, 23, 38, '#38bdf8');
    setPx(ctx, 24, 38, '#7dd3fc');
    fillRectTextured(ctx, 21, 41, 6, 6, '#451a03', 8); // avental de couro de forja
    // Braceletes de ferro nas mangas 3D
    fillRectTextured(ctx, 40, 42, 16, 3, '#64748b', 8);
    fillRectTextured(ctx, 48, 58, 16, 3, '#64748b', 8);
}

function decorateVega(ctx) {
    // Cabelo castanho quente nos ombros e costas
    fillRectTextured(ctx, 20, 20, 2, 5, '#6b4226', 8);
    fillRectTextured(ctx, 26, 20, 2, 5, '#6b4226', 8);
    fillRectTextured(ctx, 33, 20, 6, 7, '#6b4226', 10);
    // Bochechas sutis
    setPx(ctx, 9, 13, '#e8a590');
    setPx(ctx, 14, 13, '#e8a590');

    // Camada 3D HAT (uv 32,0): Faixa de arquiteta paisagista sálvia/esmeralda com detalhe terracota + broche de folha/bússola
    fillRectTextured(ctx, 32, 9, 32, 2, '#2f6f5e', 8);
    fillRectTextured(ctx, 32, 10, 32, 1, '#c26d4a', 6);
    // Aba leve lateral + broche folha/bússola dourada na testa
    setPx(ctx, 40, 8, '#6ee7b7');
    setPx(ctx, 41, 8, '#34d399');
    setPx(ctx, 41, 9, '#10b981');
    setPx(ctx, 43, 9, '#fbbf24');
    setPx(ctx, 44, 9, '#fde68a');

    // Camada 3D JACKET (uv 16,32): Lenço terracota no pescoço + cinto de campo + emblema bússola/folha na túnica
    fillRectTextured(ctx, 16, 36, 24, 2, '#c26d4a', 8); // gola do lenço terracota
    fillRectTextured(ctx, 20, 38, 2, 5, '#b45a3a', 6);  // ponta frontal do lenço caindo à esquerda
    setPx(ctx, 20, 43, '#d97757');
    // Túnica sálvia-esmeralda em camadas + alça transversal de bolsa topográfica
    fillRectTextured(ctx, 22, 38, 6, 6, '#347a66', 8);
    fillRectTextured(ctx, 32, 38, 8, 6, '#286051', 8);
    for (let i = 0; i < 6; i++) {
        setPx(ctx, 27 - i, 38 + i, '#784421');
        setPx(ctx, 32 + i, 38 + i, '#784421');
    }
    // Motivo bússola/folha dourada + esmeralda no peito
    setPx(ctx, 24, 40, '#fde047');
    setPx(ctx, 23, 41, '#6ee7b7');
    setPx(ctx, 24, 41, '#f59e0b');
    setPx(ctx, 25, 41, '#6ee7b7');
    setPx(ctx, 24, 42, '#fde047');
    // Cinto de couro com fivela de latão
    fillRectTextured(ctx, 16, 44, 24, 1, '#5a3822', 6);
    setPx(ctx, 23, 44, '#fbbf24');
    setPx(ctx, 24, 44, '#fbbf24');
    // Barra esmeralda clara na túnica
    fillRectTextured(ctx, 16, 45, 24, 2, '#2f6f5e', 6);
    // Punhos terracota nas mangas 3D
    fillRectTextured(ctx, 40, 44, 16, 1, '#c26d4a', 4);
    fillRectTextured(ctx, 48, 60, 16, 1, '#c26d4a', 4);
    // Detalhe sálvia nas botas (pants layer)
    fillRectTextured(ctx, 0, 44, 16, 1, '#6ee7b7', 4);
    fillRectTextured(ctx, 16, 60, 16, 1, '#6ee7b7', 4);
}

function renderAvatarPortrait(skinCanvas, profile) {
    // Cria um retrato 128x128 nítido (cabeça + camada 3D hat + ombros/peito + moldura sutil)
    const out = createCanvas(128, 128);
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    // Fundo gradiente escuro com halo na cor do papel do agente
    ctx.fillStyle = '#0b1120';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = profile.color + '28';
    ctx.fillRect(6, 6, 116, 116);

    // Torso frontal (x=20..27, y=20..26 -> 8x6) + Jacket frontal (x=20..27, y=36..42) na base do retrato
    ctx.drawImage(skinCanvas, 20, 20, 8, 6, 28, 86, 72, 42);
    ctx.drawImage(skinCanvas, 20, 36, 8, 6, 28, 86, 72, 42);
    // Ombros (braço dir x=44..47, y=20..25 e braço esq x=36..39, y=52..57)
    ctx.drawImage(skinCanvas, 44, 20, 4, 6, 4, 88, 24, 40);
    ctx.drawImage(skinCanvas, 36, 52, 4, 6, 100, 88, 24, 40);

    // Cabeça frontal (x=8..15, y=8..15 -> 8x8) ampliada em pixel-art cristalina
    ctx.drawImage(skinCanvas, 8, 8, 8, 8, 28, 16, 72, 72);
    // Camada 3D HAT frontal (x=40..47, y=8..15 -> 8x8) ligeiramente expandida (efeito 3D inflate)
    ctx.drawImage(skinCanvas, 40, 8, 8, 8, 24, 12, 80, 76);

    return out.toBuffer('image/png');
}

export function ensureAllAgentSkins(outputDir) {
    fs.mkdirSync(outputDir, { recursive: true });
    const decorators = {
        Antigravity: decorateAntigravity,
        Iris: decorateIris,
        Orion: decorateOrion,
        Flora: decorateFlora,
        Atlas: decorateAtlas,
        Vega: decorateVega,
    };

    const generated = {};
    for (const [name, profile] of Object.entries(AGENT_VISUAL_PROFILES)) {
        const skinCanvas = createCanvas(64, 64);
        const ctx = skinCanvas.getContext('2d');
        ctx.clearRect(0, 0, 64, 64);

        paintBaseHumanoid(ctx, profile);
        if (decorators[name]) {
            decorators[name](ctx);
        }

        const skinPath = path.join(outputDir, `${name}.png`);
        const avatarPath = path.join(outputDir, `${name}_avatar.png`);
        fs.writeFileSync(skinPath, skinCanvas.toBuffer('image/png'));
        fs.writeFileSync(avatarPath, renderAvatarPortrait(skinCanvas, profile));
        generated[name] = {
            skinUrl: `/skins/${name}.png`,
            avatarUrl: `/skins/${name}_avatar.png`,
            role: profile.role,
            fullTitle: profile.fullTitle,
            color: profile.color,
            accent: profile.accent,
        };
    }
    return generated;
}
