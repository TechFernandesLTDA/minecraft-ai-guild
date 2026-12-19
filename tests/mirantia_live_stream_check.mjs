/**
 * TECHFERNANDES · Validação ao vivo do stream 3D do Mirantia (o que o navegador recebe).
 * Conecta como visitante no socket do viewer, decodifica os chunks com o leitor do 1.21.4
 * e conta os blocos — grama/flores/tochas devem aparecer com os nomes corretos.
 * Uso (na VM): node tests/mirantia_live_stream_check.mjs
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'mindcraft', 'package.json'));
const { io } = require('socket.io-client');
const { Vec3 } = require('vec3');

const URL = process.env.MIRANTIA_URL || 'http://127.0.0.1:8088';
const socket = io(URL, { path: '/viewer/socket.io', transports: ['websocket'], query: { slot: 'teste_validacao' } });
let version = null;
let Chunk = null;
let registry = null;
const counts = new Map();
let chunks = 0;
const SUSPICIOUS = new Set(['chiseled_bookshelf', 'jungle_door', 'redstone_wire']);
let suspicious = 0;

const finish = () => {
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
    console.log(`versão enviada ao navegador: ${version} | chunks recebidos: ${chunks}`);
    console.log('Top blocos (y=60..80) no stream:');
    for (const [n, c] of top) console.log(`  ${n.padEnd(22)} ${c}`);
    const pick = (n) => counts.get(n) || 0;
    console.log(`short_grass=${pick('short_grass')} torch=${pick('torch') + pick('wall_torch')} oak_leaves=${pick('oak_leaves')} | suspeitos(chiseled_bookshelf/jungle_door/redstone_wire)=${suspicious}`);
    socket.close();
    process.exit(chunks > 0 && suspicious < 40 && pick('short_grass') > 0 ? 0 : 1);
};
setTimeout(finish, 25000);

socket.on('version', (v) => {
    version = v;
    registry = require('prismarine-registry')(v);
    Chunk = require('prismarine-chunk')(registry);
});
socket.on('loadChunk', ({ x, z, chunk }) => {
    if (!Chunk) return;
    chunks++;
    const col = Chunk.fromJson(chunk);
    for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) for (let y = 60; y <= 80; y++) {
        const st = col.getBlockStateId(new Vec3(lx, y, lz));
        const b = registry.blocksByStateId[st];
        if (!b || b.name === 'air') continue;
        counts.set(b.name, (counts.get(b.name) || 0) + 1);
        if (SUSPICIOUS.has(b.name)) suspicious++;
    }
    if (chunks >= 60) finish();
});
socket.on('connect_error', (e) => { console.error('connect_error', e?.message || e); process.exit(2); });
