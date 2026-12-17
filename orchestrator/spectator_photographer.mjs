/**
 * Agente Fotógrafo Espectador Voador 3D — Antigravity Eye (`Observador_AGY`).
 *
 * Entra no servidor Minecraft 26.4 via ViaProxy (127.0.0.1:25554) em `/gamemode spectator`
 * (100% invisível, intangível, voando e sem qualquer interação com os 5 cidadãos),
 * sobrevoa 108 waypoints estratégicos da cidade/paisagem e renderiza 108 fotografias 3D WebGL
 * reais (`prismarine-viewer` + `node-canvas-webgl`) junto com telemetria voxel local de cada enquadramento.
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

global.THREE = require('three');
global.Worker = require('node:worker_threads').Worker;

const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');
const { createCanvas: createWebGLCanvas } = require('node-canvas-webgl/lib');
const { createCanvas: create2DCanvas, loadImage } = require('canvas');
const { WorldView, Viewer } = require('prismarine-viewer/viewer');

const SPECTATOR_NAME = 'Observador_AGY';

// 108 enquadramentos estruturados em 9 setores temáticos (12 fotos por setor = 108 fotos!)
export function build108ShotPlan() {
    const shots = [];
    const add = (sector, title, cam, target, focusBox = null) => {
        const id = shots.length + 1;
        shots.push({
            id,
            code: `photo_${String(id).padStart(3, '0')}`,
            sector,
            title,
            cam,
            target,
            focusBox: focusBox || {
                x1: Math.min(cam[0], target[0]) - 8,
                x2: Math.max(cam[0], target[0]) + 8,
                z1: Math.min(cam[2], target[2]) - 8,
                z2: Math.max(cam[2], target[2]) + 8,
                y1: 60,
                y2: 80,
            },
        });
    };

    // SETOR 1 (001-012): Sítio Grande / Casa Grande (fachadas, telhado, pátio, cercas, gramado)
    add('S1_Sitio_Grande', 'Casa Grande - Fachada Frontal Norte e Varanda', [-4, 71, 202], [-5, 67, 221], { x1: -21, x2: 22, z1: 192, z2: 236, y1: 62, y2: 80 });
    add('S1_Sitio_Grande', 'Casa Grande - Telhado Vista Aérea Noroeste', [-19, 80, 206], [-5, 70, 223]);
    add('S1_Sitio_Grande', 'Casa Grande - Telhado Vista Aérea Nordeste', [14, 80, 206], [-4, 70, 223]);
    add('S1_Sitio_Grande', 'Casa Grande - Topo do Telhado Vertical (Furos/Sobras)', [-5, 84, 222], [-5, 69, 223]);
    add('S1_Sitio_Grande', 'Casa Grande - Fachada Oeste e Cerca', [-24, 70, 223], [-10, 66, 223]);
    add('S1_Sitio_Grande', 'Casa Grande - Fachada Leste e Jardim Interno', [17, 70, 222], [-1, 66, 222]);
    add('S1_Sitio_Grande', 'Casa Grande - Fachada Traseira Sul', [-5, 72, 236], [-5, 67, 226]);
    add('S1_Sitio_Grande', 'Pátio de Baús e Fornalhas da Guilda', [-5, 68, 205], [-5, 64, 214]);
    add('S1_Sitio_Grande', 'Cercado Norte e Portão Principal do Sítio', [-4, 69, 191], [-4, 64, 204]);
    add('S1_Sitio_Grande', 'Gramado Leste do Sítio Grande (Pedras/Tochas Soltas)', [20, 71, 206], [10, 64, 216]);
    add('S1_Sitio_Grande', 'Gramado Oeste do Sítio Grande ( Transição p/ Mina )', [-25, 71, 212], [-15, 64, 216]);
    add('S1_Sitio_Grande', 'Interior Térreo e Camas Individuais Casa Grande', [-2, 66, 220], [-7, 64, 225]);

    // SETOR 2 (013-024): Grande Biblioteca Traseira e Entorno Sul (-13..1, z=235..245)
    add('S2_Grande_Biblioteca', 'Grande Biblioteca - Fachada Norte / Conexão Sítio', [-6, 71, 230], [-6, 66, 239], { x1: -15, x2: 3, z1: 233, z2: 247, y1: 63, y2: 75 });
    add('S2_Grande_Biblioteca', 'Grande Biblioteca - Fachada Sul Vista do Rio', [-6, 71, 253], [-6, 66, 241]);
    add('S2_Grande_Biblioteca', 'Grande Biblioteca - Parede Oeste e Telhado', [-20, 72, 240], [-9, 67, 240]);
    add('S2_Grande_Biblioteca', 'Grande Biblioteca - Parede Leste e Janelas', [9, 72, 240], [-2, 67, 240]);
    add('S2_Grande_Biblioteca', 'Grande Biblioteca - Telhado Aéreo Completo', [-6, 81, 241], [-6, 68, 240]);
    add('S2_Grande_Biblioteca', 'Grande Biblioteca - Quina Sudoeste e Calçada', [-18, 68, 248], [-10, 65, 242]);
    add('S2_Grande_Biblioteca', 'Grande Biblioteca - Quina Sudeste e Fluxo p/ Porto', [7, 68, 248], [-2, 65, 242]);
    add('S2_Grande_Biblioteca', 'Grande Biblioteca - Interior e Estantes de Livros', [-6, 66, 237], [-6, 65, 242]);
    add('S2_Grande_Biblioteca', 'Alameda da Biblioteca (-8..-4, z=231..245)', [-6, 70, 229], [-6, 64, 244]);
    add('S2_Grande_Biblioteca', 'Gramado Sul atrás da Biblioteca (z=246..258)', [-8, 72, 260], [-6, 64, 247]);
    add('S2_Grande_Biblioteca', 'Terreno Sudoeste entre Biblioteca e Casa Antigravity', [-24, 73, 238], [-14, 64, 236]);
    add('S2_Grande_Biblioteca', 'Terreno Sudeste entre Biblioteca e Mercado', [18, 73, 238], [6, 64, 238]);

    // SETOR 3 (025-036): Casas Individuais Oeste (Antigravity -44,64,224 | Atlas -58,64,210 | Orion -58,64,234)
    add('S3_Casas_Oeste', 'Casa Antigravity - Fachada Norte e Porta p/ Avenida', [-41, 69, 215], [-41, 66, 225], { x1: -48, x2: -34, z1: 220, z2: 234, y1: 63, y2: 74 });
    add('S3_Casas_Oeste', 'Casa Antigravity - Telhado Aéreo e Cumeeira', [-41, 79, 220], [-41, 68, 227]);
    add('S3_Casas_Oeste', 'Casa Antigravity - Paredes Leste/Sul e Quintal', [-31, 70, 234], [-41, 66, 227]);
    add('S3_Casas_Oeste', 'Casa Antigravity - Parede Oeste e Calçada Lateral', [-51, 69, 227], [-43, 66, 227]);
    add('S3_Casas_Oeste', 'Casa Atlas - Fachada Sul p/ Avenida Oeste', [-55, 69, 224], [-55, 66, 214], { x1: -62, x2: -48, z1: 206, z2: 220, y1: 63, y2: 74 });
    add('S3_Casas_Oeste', 'Casa Atlas - Telhado Aéreo (Verificação de Furos)', [-55, 79, 219], [-55, 68, 213]);
    add('S3_Casas_Oeste', 'Casa Atlas - Paredes Norte e Oeste', [-65, 70, 205], [-56, 66, 212]);
    add('S3_Casas_Oeste', 'Casa Atlas - Parede Leste e Pátio de Forja', [-45, 69, 212], [-53, 66, 213]);
    add('S3_Casas_Oeste', 'Casa Orion - Fachada Norte e Acesso à Alameda Oeste', [-55, 69, 225], [-55, 66, 235], { x1: -62, x2: -48, z1: 230, z2: 244, y1: 63, y2: 74 });
    add('S3_Casas_Oeste', 'Casa Orion - Telhado Aéreo Completo', [-55, 79, 230], [-55, 68, 237]);
    add('S3_Casas_Oeste', 'Casa Orion - Paredes Sul e Oeste', [-65, 70, 245], [-56, 66, 237]);
    add('S3_Casas_Oeste', 'Casa Orion - Parede Leste e Entorno entre Orion e Antigravity', [-46, 70, 238], [-53, 66, 237]);

    // SETOR 4 (037-048): Casas Individuais Leste (Flora 58,64,210 | Iris 58,64,228) e Bairro Leste
    add('S4_Casas_Leste', 'Casa Flora - Fachada Sul p/ Grande Estrada Leste', [61, 69, 223], [61, 66, 214], { x1: 54, x2: 68, z1: 206, z2: 220, y1: 63, y2: 74 });
    add('S4_Casas_Leste', 'Casa Flora - Telhado Aéreo (Verificação de Escadas/Buracos)', [61, 79, 219], [61, 68, 213]);
    add('S4_Casas_Leste', 'Casa Flora - Paredes Oeste e Norte', [51, 70, 205], [59, 66, 212]);
    add('S4_Casas_Leste', 'Casa Flora - Parede Leste rumo ao Bosque Leste', [71, 70, 213], [63, 66, 213]);
    add('S4_Casas_Leste', 'Casa Flora - Canteiros e Calçada Frontal', [58, 67, 220], [61, 64, 216]);
    add('S4_Casas_Leste', 'Casa Iris - Fachada Norte p/ Grande Estrada Leste', [61, 69, 220], [61, 66, 229], { x1: 54, x2: 68, z1: 224, z2: 238, y1: 63, y2: 74 });
    add('S4_Casas_Leste', 'Casa Iris - Telhado Aéreo Completo', [61, 79, 224], [61, 68, 231]);
    add('S4_Casas_Leste', 'Casa Iris - Parede Oeste voltada ao Mercado', [51, 70, 231], [59, 66, 231]);
    add('S4_Casas_Leste', 'Casa Iris - Paredes Sul e Leste', [71, 70, 239], [62, 66, 232]);
    add('S4_Casas_Leste', 'Corredor entre Casa Flora e Casa Iris (x=54..68, z=215..226)', [53, 71, 221], [63, 65, 221]);
    add('S4_Casas_Leste', 'Gramado Norte de Casa Flora (z=195..207)', [61, 72, 195], [61, 64, 207]);
    add('S4_Casas_Leste', 'Gramado Sul de Casa Iris (z=237..250)', [61, 72, 249], [61, 64, 236]);

    // SETOR 5 (049-060): Praça Cívica Central (36..48, z=210..222), Mercado Leste (37..47, z=233..239) e Ruína Norte
    add('S5_Praca_Mercado', 'Praça Cívica - Vista Aérea Geral e Chafariz Central', [33, 76, 216], [42, 65, 216], { x1: 34, x2: 50, z1: 208, z2: 224, y1: 63, y2: 73 });
    add('S5_Praca_Mercado', 'Praça Cívica - Bancos, Flores e Pavimentação Leste-Oeste', [42, 68, 207], [42, 64, 217]);
    add('S5_Praca_Mercado', 'Praça Cívica - Excesso/Espaçamento de Postes e Lanternas', [51, 70, 216], [41, 65, 216]);
    add('S5_Praca_Mercado', 'Praça Cívica - Conexão Sul com Alameda Cívica', [42, 69, 226], [42, 64, 216]);
    add('S5_Praca_Mercado', 'Mercado Leste - Vista Frontal das Barracas e Toldos', [42, 70, 227], [42, 66, 236], { x1: 35, x2: 49, z1: 231, z2: 242, y1: 63, y2: 73 });
    add('S5_Praca_Mercado', 'Mercado Leste - Telhado/Toldos Vista Aérea', [42, 78, 231], [42, 67, 236]);
    add('S5_Praca_Mercado', 'Mercado Leste - Baús Comunitários e Lateral Oeste', [33, 69, 236], [41, 65, 236]);
    add('S5_Praca_Mercado', 'Mercado Leste - Lateral Leste e Traseira Sul', [51, 69, 241], [42, 65, 236]);
    add('S5_Praca_Mercado', 'Antiga Ruína Norte da Praça (x=36..48, z=190..202) - Vista Sul', [42, 73, 207], [42, 65, 196], { x1: 34, x2: 50, z1: 188, z2: 205, y1: 63, y2: 75 });
    add('S5_Praca_Mercado', 'Antiga Ruína Norte da Praça - Vista Aérea de Blocos Soltos', [42, 81, 195], [42, 65, 196]);
    add('S5_Praca_Mercado', 'Gramado entre Sítio Grande e Praça (x=22..36, z=205..225)', [28, 72, 204], [29, 64, 216]);
    add('S5_Praca_Mercado', 'Moinho Agrícola (24,64,224) e Transição Cívica', [18, 72, 232], [25, 66, 224]);

    // SETOR 6 (061-072): Malha Viária, Calçadas, Fluxo Urbano e Excesso de Tochas/Postes
    add('S6_Ruas_Calcadas', 'Grande Estrada Leste - Trecho Inicial Sítio->Moinho (x=5..25)', [4, 70, 216], [22, 64, 216], { x1: 5, x2: 26, z1: 211, z2: 221, y1: 62, y2: 70 });
    add('S6_Ruas_Calcadas', 'Grande Estrada Leste - Trecho Médio Moinho->Praça (x=22..40)', [21, 70, 216], [38, 64, 216], { x1: 22, x2: 40, z1: 211, z2: 221, y1: 62, y2: 70 });
    add('S6_Ruas_Calcadas', 'Grande Estrada Leste - Trecho Praça->Casas Flora/Iris (x=45..64)', [45, 70, 216], [62, 64, 216], { x1: 45, x2: 65, z1: 211, z2: 221, y1: 62, y2: 70 });
    add('S6_Ruas_Calcadas', 'Grande Estrada Leste - Vista Reversa Leste->Oeste e Postes', [66, 71, 216], [42, 64, 216]);
    add('S6_Ruas_Calcadas', 'Grande Estrada Oeste - Saída Sítio->Mina (x=-15..-35)', [-14, 70, 216], [-33, 64, 216], { x1: -36, x2: -14, z1: 211, z2: 221, y1: 62, y2: 70 });
    add('S6_Ruas_Calcadas', 'Grande Estrada Oeste - Trecho Casa Antigravity->Alameda (x=-35..-58)', [-34, 70, 216], [-55, 64, 216], { x1: -60, x2: -35, z1: 211, z2: 221, y1: 62, y2: 70 });
    add('S6_Ruas_Calcadas', 'Grande Estrada Oeste - Vista Reversa Oeste->Leste e Calçadas', [-64, 71, 216], [-40, 64, 216]);
    add('S6_Ruas_Calcadas', 'Alameda Cívica Leste (x=40..44, z=210..238) - Fluxo Praça-Mercado', [42, 72, 208], [42, 64, 234], { x1: 37, x2: 47, z1: 210, z2: 239, y1: 62, y2: 70 });
    add('S6_Ruas_Calcadas', 'Alameda Oeste (x=-58..-54, z=206..240) - Fluxo Atlas-Orion', [-56, 72, 205], [-56, 64, 235], { x1: -61, x2: -51, z1: 206, z2: 241, y1: 62, y2: 70 });
    add('S6_Ruas_Calcadas', 'Cruzamento Oeste (-56, 64, 216) - Nivelamento e Meio-Fio', [-50, 71, 210], [-56, 64, 217]);
    add('S6_Ruas_Calcadas', 'Bordas de Gramado Norte da Estrada Oeste (Pedra fora do lugar)', [-38, 70, 205], [-38, 64, 214]);
    add('S6_Ruas_Calcadas', 'Bordas de Gramado Sul da Estrada Leste (Pedra/Tochas soltas)', [30, 70, 228], [30, 64, 218]);

    // SETOR 7 (073-084): Bosques Leste & Oeste, Árvores Cortadas com Copa Flutuando e Entulho Vegetal
    add('S7_Bosques_Arvores', 'Bosque Leste (x=72..88, z=204..224) - Entrada e Alinhamento', [67, 72, 214], [79, 66, 214], { x1: 70, x2: 90, z1: 202, z2: 226, y1: 63, y2: 82 });
    add('S7_Bosques_Arvores', 'Bosque Leste - Vista Aérea de Copas Flutuantes / Troncos Cortados', [80, 84, 200], [80, 70, 215]);
    add('S7_Bosques_Arvores', 'Bosque Leste - Setor Sul e Mudas Replantadas', [80, 72, 229], [80, 65, 216]);
    add('S7_Bosques_Arvores', 'Bosque Oeste (x=-88..-72, z=204..224) - Entrada Oeste', [-67, 72, 214], [-79, 66, 214], { x1: -90, x2: -70, z1: 202, z2: 226, y1: 63, y2: 82 });
    add('S7_Bosques_Arvores', 'Bosque Oeste - Vista Aérea de Copas Flutuantes / Galhos Soltos', [-80, 84, 200], [-80, 70, 215]);
    add('S7_Bosques_Arvores', 'Bosque Oeste - Setor Sul e Espaçamento de Mudas', [-80, 72, 229], [-80, 65, 216]);
    add('S7_Bosques_Arvores', 'Colina Noroeste (-45..-20, z=170..195) - Árvores Cortadas pela Metade', [-35, 80, 198], [-35, 69, 180], { x1: -50, x2: -20, z1: 170, z2: 196, y1: 63, y2: 85 });
    add('S7_Bosques_Arvores', 'Colina Nordeste (25..55, z=170..195) - Copas Flutuantes e Crateras', [38, 80, 198], [38, 68, 180], { x1: 25, x2: 55, z1: 170, z2: 196, y1: 63, y2: 85 });
    add('S7_Bosques_Arvores', 'Margem Sudoeste (-55..-25, z=242..262) - Vegetação e Blocos Soltos', [-40, 76, 240], [-40, 65, 254]);
    add('S7_Bosques_Arvores', 'Margem Sudeste (25..55, z=242..262) - Árvores e Limpeza', [40, 76, 240], [40, 65, 254]);
    add('S7_Bosques_Arvores', 'Cerejeiras e Árvores Ornamentais do Sítio Grande', [15, 75, 200], [8, 68, 210]);
    add('S7_Bosques_Arvores', 'Faixa Florestal Extremo Oeste (x=-95..-75, z=185..205)', [-72, 78, 195], [-85, 68, 195]);

    // SETOR 8 (085-096): Portal da Mina Oeste (-32,64,206), Torre de Vigia e Escadaria Espiral da Ravina Norte
    add('S8_Mina_Ravina', 'Portal da Mina Organizada Oeste (-32,64,206) - Fachada Sul', [-32, 70, 215], [-32, 64, 205], { x1: -38, x2: -26, z1: 196, z2: 212, y1: 58, y2: 72 });
    add('S8_Mina_Ravina', 'Portal da Mina Oeste - Vista Aérea do Teto e Entorno sem Buracos', [-32, 79, 211], [-32, 64, 204]);
    add('S8_Mina_Ravina', 'Descida 3x3 da Mina Oeste e Iluminação Interna', [-32, 66, 208], [-32, 60, 200]);
    add('S8_Mina_Ravina', 'Entorno Oeste da Mina (-45..-34, z=198..212) - Túneis de Rato/Pedras', [-44, 72, 204], [-35, 64, 204]);
    add('S8_Mina_Ravina', 'Torre de Vigia Noroeste (-26,67,195) - Estrutura e Base', [-26, 75, 205], [-26, 69, 195], { x1: -32, x2: -20, z1: 189, z2: 201, y1: 63, y2: 80 });
    add('S8_Mina_Ravina', 'Ravina Norte - Vista Panorâmica da Borda Sul olhando Norte', [6, 74, 194], [6, 52, 180], { x1: -8, x2: 22, z1: 168, z2: 192, y1: 20, y2: 68 });
    add('S8_Mina_Ravina', 'Escadaria Espiral da Ravina (6,64,185) - Topo e Guarda-Corpo', [1, 70, 190], [6, 62, 185]);
    add('S8_Mina_Ravina', 'Escadaria Espiral da Ravina - Nível Médio (Y=45..55)', [12, 56, 189], [6, 48, 185]);
    add('S8_Mina_Ravina', 'Escadaria Espiral da Ravina - Nível Profundo (Y=20..38)', [11, 38, 188], [6, 28, 185]);
    add('S8_Mina_Ravina', 'Ravina Norte - Borda Oeste (x=-8..2, z=175..190) e Segurança', [-10, 72, 184], [0, 58, 182]);
    add('S8_Mina_Ravina', 'Ravina Norte - Borda Leste (x=12..24, z=175..190) e Pontes/Crateras', [24, 72, 184], [12, 58, 182]);
    add('S8_Mina_Ravina', 'Transição Portão Norte do Sítio -> Borda da Ravina', [2, 71, 198], [4, 64, 187]);

    // SETOR 9 (097-108): Portinho Rio Sul, Hortas/Currais e 6 Grandes Panorâmicas Aéreas da Sociedade
    add('S9_Porto_Panoramas', 'Portinho Rio Sul (10,64,246) - Píer de Madeira e Lanternas', [10, 70, 238], [10, 63, 249], { x1: 4, x2: 16, z1: 242, z2: 256, y1: 60, y2: 70 });
    add('S9_Porto_Panoramas', 'Portinho Rio Sul - Vista a partir da Água olhando a Vila', [10, 68, 260], [6, 65, 244]);
    add('S9_Porto_Panoramas', 'Horta Irrigada e Plantações do Sítio Grande', [12, 70, 214], [6, 64, 206]);
    add('S9_Porto_Panoramas', 'Currais e Área de Criação Animal', [-16, 70, 202], [-10, 64, 208]);
    add('S9_Porto_Panoramas', ' Margem do Rio Sul Leste (x=18..48, z=244..260)', [32, 73, 258], [32, 63, 244]);
    add('S9_Porto_Panoramas', 'Margem do Rio Sul Oeste (x=-45..-15, z=244..260)', [-30, 73, 258], [-30, 63, 244]);
    add('S9_Porto_Panoramas', 'PANORÂMICA AÉREA 1 - Centro Cívico e Sítio Grande (Vista Sul->Norte)', [-2, 96, 262], [-2, 65, 216]);
    add('S9_Porto_Panoramas', 'PANORÂMICA AÉREA 2 - Centro Cívico e Biblioteca (Vista Norte->Sul)', [-2, 96, 172], [-2, 65, 222]);
    add('S9_Porto_Panoramas', 'PANORÂMICA AÉREA 3 - Ala Leste Completa (Praça, Mercado, Flora, Iris)', [28, 95, 256], [48, 65, 218]);
    add('S9_Porto_Panoramas', 'PANORÂMICA AÉREA 4 - Ala Oeste Completa (Mina, Antigravity, Atlas, Orion)', [-28, 95, 256], [-48, 65, 220]);
    add('S9_Porto_Panoramas', 'PANORÂMICA AÉREA 5 - Eixo Viário Leste-Oeste Inteiro (Vista Oeste->Leste)', [-74, 92, 216], [10, 64, 216]);
    add('S9_Porto_Panoramas', 'PANORÂMICA AÉREA 6 - Eixo Viário Leste-Oeste Inteiro (Vista Leste->Oeste)', [76, 92, 216], [-10, 64, 216]);

    return shots;
}

const AIR_SET = new Set(['air', 'cave_air', 'void_air']);
const STONE_ON_LAWN_SET = new Set([
    'cobblestone', 'cobbled_deepslate', 'deepslate', 'andesite', 'diorite', 'granite', 'tuff', 'stone', 'netherrack',
]);

function isRoadOrBuildingFootprint(x, z) {
    // Estradas oficiais, casas, praça, mercado, biblioteca, mina e sítio grande
    if (x >= -21 && x <= 22 && z >= 192 && z <= 236) return true; // Sítio Grande
    if (x >= -14 && x <= 2 && z >= 234 && z <= 246) return true; // Biblioteca
    if (x >= 35 && x <= 49 && z >= 209 && z <= 223) return true; // Praça
    if (x >= 36 && x <= 48 && z >= 232 && z <= 240) return true; // Mercado
    if (x >= -47 && x <= -35 && z >= 221 && z <= 233) return true; // Casa Antigravity
    if (x >= -61 && x <= -49 && z >= 207 && z <= 219) return true; // Casa Atlas
    if (x >= -61 && x <= -49 && z >= 231 && z <= 243) return true; // Casa Orion
    if (x >= 55 && x <= 67 && z >= 207 && z <= 219) return true; // Casa Flora
    if (x >= 55 && x <= 67 && z >= 225 && z <= 237) return true; // Casa Iris
    if (x >= -36 && x <= -28 && z >= 195 && z <= 211) return true; // Mina Oeste
    if (x >= -64 && x <= 64 && z >= 213 && z <= 219) return true; // Grande Estrada Leste-Oeste
    if (x >= 39 && x <= 45 && z >= 209 && z <= 239) return true; // Alameda Cívica Leste
    if (x >= -59 && x <= -53 && z >= 205 && z <= 241) return true; // Alameda Oeste
    if (x >= -9 && x <= -3 && z >= 230 && z <= 246) return true; // Alameda Biblioteca
    if (x >= 5 && x <= 15 && z >= 243 && z <= 255) return true; // Portinho
    if (x >= 19 && x <= 29 && z >= 219 && z <= 229) return true; // Moinho
    if (x >= -31 && x <= -21 && z >= 190 && z <= 200) return true; // Torre Vigia
    if (x >= -8 && x <= 24 && z >= 168 && z <= 190) return true; // Ravina Norte
    return false;
}

function scanShotVoxels(bot, box) {
    const stats = {
        misplaced_stone_on_lawn: 0,
        misplaced_stone_samples: [],
        excess_torches: 0,
        excess_torch_samples: [],
        floating_leaves_or_logs: 0,
        floating_tree_samples: [],
        floating_solid_blocks: 0,
        floating_block_samples: [],
        surface_holes: 0,
        hole_samples: [],
        total_lights: 0,
    };
    const lightPositions = [];
    const x1 = Math.max(-105, box.x1);
    const x2 = Math.min(105, box.x2);
    const z1 = Math.max(165, box.z1);
    const z2 = Math.min(268, box.z2);

    for (let x = x1; x <= x2; x++) {
        for (let z = z1; z <= z2; z++) {
            // Top surface block
            let topY = null;
            let topName = 'air';
            for (let y = 78; y >= 58; y--) {
                const b = bot.blockAt(new Vec3(x, y, z));
                if (!b || AIR_SET.has(b.name)) continue;
                const nm = b.name;
                if (nm.includes('torch') || nm.includes('lantern')) {
                    stats.total_lights++;
                    lightPositions.push([x, y, z, nm]);
                    continue;
                }
                if (nm === 'short_grass' || nm === 'tall_grass' || nm === 'fern' || nm.includes('flower') || nm === 'dandelion' || nm === 'poppy') {
                    continue;
                }
                if (nm.endsWith('_leaves') || nm.endsWith('_log')) {
                    // Check if tree trunk connects down to ground within radius 2!
                    if (y >= 67) {
                        let hasTrunk = false;
                        for (let tx = -2; tx <= 2 && !hasTrunk; tx++) {
                            for (let tz = -2; tz <= 2 && !hasTrunk; tz++) {
                                const b64 = bot.blockAt(new Vec3(x + tx, 64, z + tz));
                                const b65 = bot.blockAt(new Vec3(x + tx, 65, z + tz));
                                if ((b64 && b64.name.endsWith('_log')) || (b65 && b65.name.endsWith('_log'))) {
                                    hasTrunk = true;
                                }
                            }
                        }
                        if (!hasTrunk) {
                            stats.floating_leaves_or_logs++;
                            if (stats.floating_tree_samples.length < 5) stats.floating_tree_samples.push([x, y, z, nm]);
                        }
                    }
                    continue;
                }
                topY = y;
                topName = nm;
                break;
            }

            if (topY !== null && !isRoadOrBuildingFootprint(x, z)) {
                // Check misplaced stone where grass/dirt lawn should be
                if (topY >= 62 && topY <= 66 && STONE_ON_LAWN_SET.has(topName)) {
                    stats.misplaced_stone_on_lawn++;
                    if (stats.misplaced_stone_samples.length < 5) stats.misplaced_stone_samples.push([x, topY, z, topName]);
                }
                // Check 1-3 block hole relative to 4 neighbors
                if (topY <= 62 && topName !== 'water') {
                    let higherNeighbors = 0;
                    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
                        const nb = bot.blockAt(new Vec3(x + dx, topY + 1, z + dz));
                        if (nb && !AIR_SET.has(nb.name) && nb.name !== 'water') higherNeighbors++;
                    }
                    if (higherNeighbors >= 3) {
                        stats.surface_holes++;
                        if (stats.hole_samples.length < 5) stats.hole_samples.push([x, topY + 1, z]);
                    }
                }
                // Check isolated floating solid block (air at topY-1 and topY-2)
                const below1 = bot.blockAt(new Vec3(x, topY - 1, z));
                const below2 = bot.blockAt(new Vec3(x, topY - 2, z));
                if (topY >= 66 && below1 && AIR_SET.has(below1.name) && below2 && AIR_SET.has(below2.name)) {
                    stats.floating_solid_blocks++;
                    if (stats.floating_block_samples.length < 5) stats.floating_block_samples.push([x, topY, z, topName]);
                }
            }
        }
    }

    // Check excess torches/lanterns clustered < 4.5m apart
    for (let i = 0; i < lightPositions.length; i++) {
        const [lx, ly, lz, lnm] = lightPositions[i];
        for (let j = 0; j < i; j++) {
            const [ox, oy, oz] = lightPositions[j];
            if (Math.abs(lx - ox) + Math.abs(ly - oy) + Math.abs(lz - oz) <= 4) {
                stats.excess_torches++;
                if (stats.excess_torch_samples.length < 5) stats.excess_torch_samples.push([lx, ly, lz, lnm]);
                break;
            }
        }
    }
    return stats;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const args = process.argv.slice(2);
    const limitIdx = args.indexOf('--limit');
    const limit = limitIdx >= 0 ? Number(args[limitIdx + 1]) : 108;
    const outIdx = args.indexOf('--out');
    const outDir = outIdx >= 0
        ? path.resolve(args[outIdx + 1])
        : path.join(ROOT, 'runs', 'v2_society_live', 'spectator_photos');
    fs.mkdirSync(outDir, { recursive: true });

    const rconBridgePath = path.join(outDir, '_rcon_cmd.py');
    const runRcon = async (cmd) => {
        const { execFileSync } = await import('node:child_process');
        const pyBin = path.join(ROOT, '.venv', 'bin', 'python');
        try {
            return execFileSync(pyBin, ['-c', `
from rcon.source import Client as RconClient
from orchestrator.run_v2_society_local import COOP_DIR, RCON_PORT, _read_rcon_password
pw = _read_rcon_password(COOP_DIR)
with RconClient('127.0.0.1', RCON_PORT, passwd=pw, timeout=5) as c:
    print(c.run(${JSON.stringify(cmd)}))
`], { cwd: ROOT, encoding: 'utf8' }).trim();
        } catch (err) {
            return String(err.message || err);
        }
    };

    console.log(`[SpectatorEye] Conectando ${SPECTATOR_NAME} via ViaProxy (127.0.0.1:25554)...`);
    const bot = mineflayer.createBot({
        host: '127.0.0.1',
        port: 25554,
        username: SPECTATOR_NAME,
        version: '1.21.4',
        auth: 'offline',
        checkTimeoutInterval: 60000,
    });

    await new Promise((resolve, reject) => {
        const to = setTimeout(() => reject(new Error('SpawnTimeout')), 30000);
        bot.once('spawn', () => {
            clearTimeout(to);
            resolve();
        });
        bot.once('error', (e) => {
            clearTimeout(to);
            reject(e);
        });
    });

    // Ativa modo espectador 100% invisível e intangível apenas para a câmera Observador_AGY!
    const gmOut = await runRcon(`gamemode spectator ${SPECTATOR_NAME}`);
    console.log(`[SpectatorEye] Modo espectador ativado: ${gmOut}`);
    await sleep(600);

    const origConsoleError = console.error;
    console.error = (...cArgs) => {
        const s = String(cArgs[0] || '');
        if (s.includes('computeBoundingSphere') || s.includes('Texture is not power of two')) return;
        origConsoleError(...cArgs);
    };

    const width = 960;
    const height = 540;
    const glCanvas = createWebGLCanvas(width, height);
    const renderer = new global.THREE.WebGLRenderer({ canvas: glCanvas, antialias: false, preserveDrawingBuffer: true });
    renderer.setSize(width, height, false);
    const viewer = new Viewer(renderer);
    const verOk = viewer.setVersion(bot.version) || viewer.setVersion('1.21.4') || viewer.setVersion('1.21.1');
    console.log(`[SpectatorEye] WebGL Viewer pronto (bot.version=${bot.version}, textures=${verOk}, ${width}x${height})`);

    // Iluminação diurna clara na câmera do inspetor (sem alterar o ciclo dia/noite Survival dos agentes!)
    viewer.scene.background = new global.THREE.Color(0x87ceeb);
    viewer.ambientLight.color.setHex(0xffffff);
    viewer.ambientLight.intensity = 1.05;
    viewer.directionalLight.color.setHex(0xfff8e7);
    viewer.directionalLight.intensity = 0.85;
    viewer.directionalLight.position.set(0.55, 1.15, 0.45).normalize();
    viewer.camera.fov = 72;
    viewer.camera.aspect = width / height;
    viewer.camera.updateProjectionMatrix();

    const viewDistance = 6;
    const worldView = new WorldView(bot.world, viewDistance, bot.entity.position);
    viewer.listen(worldView);
    worldView.listenToBot(bot);
    await worldView.init(bot.entity.position);
    await viewer.waitForChunksToRender();

    const hudCanvas = create2DCanvas(width, height);
    const ctx = hudCanvas.getContext('2d');

    const shots = build108ShotPlan().slice(0, limit);
    const manifest = [];

    for (const shot of shots) {
        const [cx, cy, cz] = shot.cam;
        const [tx, ty, tz] = shot.target;
        // Move apenas a câmera espectadora intangível voando para o waypoint exato
        await runRcon(`tp ${SPECTATOR_NAME} ${cx} ${cy} ${cz}`);
        await sleep(320);
        try {
            await bot.lookAt(new Vec3(tx, ty, tz), true);
        } catch {}

        const camPos = new Vec3(cx, cy, cz);
        await worldView.updatePosition(camPos, true);
        await viewer.waitForChunksToRender();
        await sleep(160);

        viewer.camera.up.set(0, 1, 0);
        viewer.camera.position.set(cx, cy + 1.6, cz);
        viewer.camera.lookAt(tx, ty, tz);
        viewer.camera.updateMatrixWorld(true);
        viewer.update();
        renderer.render(viewer.scene, viewer.camera);

        const rawPngBuf = glCanvas.toBuffer('image/png');
        const img = await loadImage(rawPngBuf);
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const voxelScan = scanShotVoxels(bot, shot.focusBox);

        // Barra HUD discreta no topo para rastreabilidade exata na auditoria Neon/Carbon/Hidrogênio
        ctx.fillStyle = 'rgba(12, 18, 28, 0.80)';
        ctx.fillRect(0, 0, width, 36);
        ctx.fillStyle = '#7dd3fc';
        ctx.font = 'bold 13px Sans';
        const leftText = `#${String(shot.id).padStart(3, '0')}/108 [${shot.sector}] ${shot.title}`.slice(0, 56);
        ctx.fillText(leftText, 10, 22);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '11.5px Sans';
        const metaRight = `Cam(${cx},${cy},${cz})->(${tx},${ty},${tz}) | Pedra:${voxelScan.misplaced_stone_on_lawn} Tochas:${voxelScan.excess_torches} CopaFlut:${voxelScan.floating_leaves_or_logs} Furos:${voxelScan.surface_holes}`;
        const tw = ctx.measureText(metaRight).width;
        ctx.fillText(metaRight, Math.max(470, width - tw - 10), 22);

        const filePath = path.join(outDir, `${shot.code}.png`);
        fs.writeFileSync(filePath, hudCanvas.toBuffer('image/png'));

        const entry = {
            ...shot,
            file: filePath,
            voxelScan,
            capturedAt: new Date().toISOString(),
        };
        manifest.push(entry);
        console.log(`[SpectatorEye] ${shot.code} OK -> ${shot.title} | stoneLawn=${voxelScan.misplaced_stone_on_lawn} torchExc=${voxelScan.excess_torches} floatTree=${voxelScan.floating_leaves_or_logs} holes=${voxelScan.surface_holes}`);
    }

    const manifestPath = path.join(outDir, 'manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify({
        total_photos: manifest.length,
        spectator_agent: SPECTATOR_NAME,
        generated_at: new Date().toISOString(),
        shots: manifest,
    }, null, 2));
    console.log(`[SpectatorEye] Concluído! ${manifest.length} fotos salvas em ${outDir}`);

    try { worldView.removeListenersFromBot(bot); } catch {}
    try { bot.quit(); } catch {}
    if (fs.existsSync(rconBridgePath)) fs.unlinkSync(rconBridgePath);
    setTimeout(() => process.exit(0), 300);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    main().catch((err) => {
        console.error('[SpectatorEye] ERRO:', err);
        process.exit(1);
    });
}
