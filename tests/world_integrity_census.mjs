/**
 * TECHFERNANDES · Vistoria de integridade do mundo (somente leitura).
 * Conecta um bot temporário via ViaProxy (protocolo 26.1), conta os blocos de superfície
 * da vila e procura blocos "suspeitos" que só apareceriam se o mundo real tivesse sido corrompido.
 * Uso (na VM, a partir de /opt/minecraft-ai-guild): node tests/world_integrity_census.mjs
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'mindcraft', 'package.json'));
const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');

const HOST = process.env.VIAPROXY_HOST || '127.0.0.1';
const PORT = Number(process.env.VIAPROXY_PORT || 25554);
const X1 = -70, X2 = 72, Z1 = 176, Z2 = 256;
const SUSPICIOUS = new Set(['chiseled_bookshelf', 'jungle_door', 'redstone_wire', 'bookshelf']);

const bot = mineflayer.createBot({ host: HOST, port: PORT, username: 'Vistoria_AGY', version: '26.1', auth: 'offline', physicsEnabled: false });
bot.on('login', () => { bot.physicsEnabled = false; });
// A vistoria não precisa andar: descarta pacotes de movimento (o mineflayer 26.1 via ViaProxy
// pode enviar valores inválidos e o servidor 26.4.1 expulsa com invalid_player_movement).
const _origWrite = bot._client.write.bind(bot._client);
bot._client.write = (name, data) => {
    if (name === 'position' || name === 'position_look' || name === 'look' || name === 'flying') return;
    return _origWrite(name, data);
};
const done = (code) => { try { bot.quit(); } catch {} setTimeout(() => process.exit(code), 400); };
setTimeout(() => { console.error('timeout'); done(2); }, 60000);

bot.once('spawn', async () => {
    await bot.waitForChunksToLoad().catch(() => {});
    await new Promise((r) => setTimeout(r, 4000));
    const surface = new Map();
    const suspicious = new Map();
    let columns = 0;
    let unloaded = 0;
    for (let x = X1; x <= X2; x++) {
        for (let z = Z1; z <= Z2; z++) {
            let top = null;
            for (let y = 90; y >= 55; y--) {
                const b = bot.blockAt(new Vec3(x, y, z));
                if (!b) { unloaded++; break; }
                if (SUSPICIOUS.has(b.name)) suspicious.set(`${b.name}@${x},${y},${z}`, b.name);
                if (!top && b.name !== 'air' && b.name !== 'cave_air') top = b.name;
            }
            if (top) { columns++; surface.set(top, (surface.get(top) || 0) + 1); }
        }
    }
    const ranked = [...surface.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
    console.log(`colunas lidas=${columns} (não carregadas=${unloaded})`);
    console.log('TOP 15 blocos de superfície:');
    for (const [n, c] of ranked) console.log(`  ${n.padEnd(22)} ${c}`);
    const susCount = {};
    for (const n of suspicious.values()) susCount[n] = (susCount[n] || 0) + 1;
    console.log('Blocos suspeitos (y=55..90):', JSON.stringify(susCount));
    console.log('Amostras:', [...suspicious.keys()].slice(0, 8).join(' | ') || '(nenhuma)');
    done(0);
});
bot.on('kicked', (r) => { console.error('kicked', r); done(3); });
bot.on('error', (e) => { console.error('error', e?.message || e); done(4); });
