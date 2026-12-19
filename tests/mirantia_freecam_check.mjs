/**
 * TECHFERNANDES · Teste ao vivo do Voo Livre Criativo do Mirantia 3D.
 * Simula um visitante em `freecam`, "voa" para longe do centro e confere que chegam
 * chunks novos da região de destino (o mapa carrega conforme a câmera se move).
 * Uso (na VM): node tests/mirantia_freecam_check.mjs
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'mindcraft', 'package.json'));
const { io } = require('socket.io-client');

const BASE = process.env.MIRANTIA_URL || 'http://127.0.0.1:8088';
const slotKey = `teste_voo_${Date.now()}`;
const TARGET = { x: 150, y: 80, z: 150 };
const fail = (msg) => { console.error('FAIL:', msg); process.exit(1); };

const post = async (p, body) => {
    const r = await fetch(`${BASE}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => ({})) };
};

const script = await fetch(`${BASE}/mirantia-creative-flight.js`);
if (script.status !== 200) fail(`script do voo criativo não servido (HTTP ${script.status})`);
console.log('ok  : /mirantia-creative-flight.js servido');
const page = await (await fetch(`${BASE}/viewer/?slotKey=${slotKey}&cam=freecam`)).text();
if (!page.includes('mirantia-creative-flight.js')) fail('viewer não inclui o script do voo criativo');
console.log('ok  : viewer inclui o voo criativo');

const rejected = await post('/api/mirantia/freecam_pos', { slotKey: 'nao_existe', ...TARGET });
if (rejected.status !== 400) fail(`slot que não está em freecam deveria ser recusado (HTTP ${rejected.status})`);
console.log('ok  : posição de slot fora do freecam é recusada');

await post('/api/mirantia/camera', { slotKey, camId: 'freecam' });
const socket = io(BASE, {
    path: '/viewer/socket.io',
    transports: ['websocket'],
    extraHeaders: { referer: `${BASE}/viewer/?slotKey=${slotKey}&cam=freecam` },
    query: { slotKey, cam: 'freecam' },
});
let initialChunks = 0;
let farChunks = 0;
let phase = 'initial';
socket.on('loadChunk', ({ x, z }) => {
    if (phase === 'initial') initialChunks++;
    else if (Math.abs(x - TARGET.x) <= 112 && Math.abs(z - TARGET.z) <= 112 && x >= 120) farChunks++;
});
socket.on('connect_error', (e) => fail(`socket: ${e?.message || e}`));

setTimeout(async () => {
    phase = 'flying';
    const r = await post('/api/mirantia/freecam_pos', { slotKey, ...TARGET });
    console.log(`info: chunks iniciais=${initialChunks} | voo -> ${JSON.stringify(r.json)}`);
    if (!r.json.ok || !r.json.updated) {
        socket.close();
        fail('o hub não associou o voo a nenhuma conexão deste slot');
    }
}, 6000);

setTimeout(() => {
    socket.close();
    console.log(`info: chunks novos perto de (${TARGET.x}, ${TARGET.z}) = ${farChunks}`);
    if (farChunks < 10) fail('o mapa não carregou a nova região durante o voo');
    console.log('\nVOO LIVRE CRIATIVO OK');
    process.exit(0);
}, 16000);
