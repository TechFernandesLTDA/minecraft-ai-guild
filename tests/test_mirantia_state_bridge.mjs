/**
 * TECHFERNANDES · Teste da BlockState Bridge 26.x -> 1.21.4 do Mirantia 3D.
 * Uso (precisa do node_modules do mindcraft): node tests/test_mirantia_state_bridge.mjs
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createViewerStateBridge } from '../orchestrator/mirantia_state_bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'mindcraft', 'package.json'));
const { getVersion } = require('prismarine-viewer/viewer/lib/version');
const { Vec3 } = require('vec3');

const SRC = process.env.BRIDGE_SRC_VERSION || '26.1';
const DST = '1.21.4';
const regS = require('prismarine-registry')(SRC);
const regD = require('prismarine-registry')(DST);
const ChunkS = require('prismarine-chunk')(regS);
const ChunkD = require('prismarine-chunk')(regD);
const BlockS = require('prismarine-block')(regS);
const BlockD = require('prismarine-block')(regD);

const { getStateBridge, remapChunkJsonForViewer, makeViewerEmitter } = createViewerStateBridge(require, getVersion);
let failures = 0;
const check = (cond, msg) => { if (!cond) { failures++; console.error('FAIL:', msg); } else { console.log('ok  :', msg); } };

const bridge = getStateBridge(SRC);
check(Boolean(bridge), `bridge criada para ${SRC}`);
check(getStateBridge(DST) === null, '1.21.4 não precisa de ponte');

const col = new ChunkS({ minY: -64, worldHeight: 384 });
const placements = [
    [new Vec3(1, 64, 1), 'short_grass', {}],
    [new Vec3(2, 64, 1), 'torch', {}],
    [new Vec3(3, 64, 1), 'poppy', {}],
    [new Vec3(4, 64, 1), 'tall_grass', { half: 'lower' }],
    [new Vec3(5, 64, 1), 'oak_stairs', { facing: 'east', half: 'top', shape: 'outer_left', waterlogged: false }],
    [new Vec3(6, 64, 1), 'oak_leaves', {}],
    [new Vec3(7, 64, 1), 'grass_block', {}],
    [new Vec3(8, 64, 1), 'bush', {}],
    [new Vec3(9, 64, 1), 'copper_torch', {}],
];
for (const [pos, name, props] of placements) {
    const st = Object.keys(props).length ? BlockS.fromProperties(name, props, 0).stateId : regS.blocksByName[name].defaultState;
    col.setBlockStateId(pos, st);
}
// Força uma seção "direct" (muitos estados distintos) em y=0..15
let k = 0;
const directNames = regS.blocksArray.filter((b) => regD.blocksByName[b.name]).slice(1, 400);
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    const b = directNames[k++ % directNames.length];
    col.setBlockStateId(new Vec3(x, 0, z), b.defaultState);
}

const remapped = remapChunkJsonForViewer(col.toJson(), bridge);
const out = ChunkD.fromJson(remapped);
const expectName = { bush: 'short_grass', copper_torch: 'torch' };
for (const [pos, name, props] of placements) {
    const got = BlockD.fromStateId(out.getBlockStateId(pos), 0);
    const want = expectName[name] || name;
    check(got.name === want, `${name} -> ${got.name} (esperado ${want})`);
    if (name === 'oak_stairs') {
        const gp = got.getProperties();
        check(gp.facing === 'east' && gp.half === 'top' && gp.shape === 'outer_left', `escada preserva rotação ${JSON.stringify(gp)}`);
    }
}
let directOk = 0;
k = 0;
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    const b = directNames[k++ % directNames.length];
    if (BlockD.fromStateId(out.getBlockStateId(new Vec3(x, 0, z)), 0).name === b.name) directOk++;
}
check(directOk === 256, `seção direct traduzida (${directOk}/256)`);

// Emissor: blockUpdate e loadChunk passam pela tradução
const sent = [];
const fakeSocket = { on() {}, emit: (evt, payload) => sent.push([evt, payload]) };
const em = makeViewerEmitter(fakeSocket, SRC);
em.emit('blockUpdate', { pos: { x: 0, y: 64, z: 0 }, stateId: regS.blocksByName.short_grass.defaultState });
check(sent[0][1].stateId === regD.blocksByName.short_grass.defaultState, `blockUpdate short_grass ${regS.blocksByName.short_grass.defaultState} -> ${sent[0][1].stateId}`);
em.emit('entity', { id: 7 });
check(sent[1][0] === 'entity' && sent[1][1].id === 7, 'outros eventos passam intactos');

if (failures) { console.error(`\n${failures} FALHA(S)`); process.exit(1); }
console.log('\nBLOCKSTATE BRIDGE OK');
