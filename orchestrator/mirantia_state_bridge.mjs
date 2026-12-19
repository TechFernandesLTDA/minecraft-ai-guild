/**
 * TECHFERNANDES · Mirantia 3D — BlockState Bridge 26.x -> 1.21.4 (prismarine-viewer).
 * Recebe a função `require` do hub (createRequire apontando para mindcraft/) para resolver
 * prismarine-registry/prismarine-block/prismarine-chunk a partir do mesmo node_modules.
 */
export function createViewerStateBridge(require, getViewerVersion) {
    // ============================================================================
    // v82.0 BlockState Bridge 26.x -> 1.21.4 (prismarine-viewer)
    // ----------------------------------------------------------------------------
    // O observador entra no servidor 26.4.1 com protocolo 26.1 (o 1.21.4 quebra no
    // ViaProxy 3.5.1), mas o visualizador WebGL só tem texturas/IDs do 1.21.4.
    // Os IDs de estado de bloco mudaram entre as versões (ex.: short_grass 2248 era
    // lido como chiseled_bookshelf; torch 3370 como redstone_wire). Esta ponte
    // traduz cada ID por nome + propriedades antes de enviar ao navegador.
    // ============================================================================
    const VIEWER_ASSET_VERSION = '1.21.4';
    const BitArrayNoSpan = require('prismarine-chunk/src/pc/common/BitArrayNoSpan');
    const _stateBridgeCache = new Map();

    function _aliasMissingBlock(name) {
        if (name === 'bush' || name === 'short_dry_grass') return 'short_grass';
        if (name === 'tall_dry_grass') return 'tall_grass';
        if (name === 'golden_dandelion') return 'dandelion';
        if (name === 'cactus_flower') return 'poppy';
        if (name.endsWith('_shelf')) return name.replace(/_shelf$/, '_planks');
        if (name === 'copper_torch') return 'torch';
        if (name === 'copper_wall_torch') return 'wall_torch';
        if (name.includes('copper_lantern')) return 'lantern';
        if (name.endsWith('copper_bars')) return 'iron_bars';
        if (name.endsWith('_chain')) return 'chain';
        return null;
    }

    function getStateBridge(botVersion) {
        const v = String(botVersion || '');
        if (_stateBridgeCache.has(v)) return _stateBridgeCache.get(v);
        let bridge = null;
        try {
            if (v && getViewerVersion(v) !== v) {
                const t0 = Date.now();
                const regSrc = require('prismarine-registry')(v);
                const regDst = require('prismarine-registry')(VIEWER_ASSET_VERSION);
                const BlockSrc = require('prismarine-block')(regSrc);
                const BlockDst = require('prismarine-block')(regDst);
                const stoneState = regDst.blocksByName.stone.defaultState;
                const stateMap = new Map();
                let exact = 0;
                let aliased = 0;
                let fallback = 0;
                for (const b of regSrc.blocksArray) {
                    const dstName = regDst.blocksByName[b.name] ? b.name : _aliasMissingBlock(b.name);
                    const dstBlock = dstName ? regDst.blocksByName[dstName] : null;
                    for (let s = b.minStateId; s <= b.maxStateId; s++) {
                        let out = null;
                        if (dstBlock) {
                            if (dstBlock.minStateId === dstBlock.maxStateId) {
                                out = dstBlock.defaultState;
                            } else {
                                try {
                                    const props = BlockSrc.fromStateId(s, 0).getProperties();
                                    out = BlockDst.fromProperties(dstName, props, 0).stateId;
                                } catch { out = null; }
                                if (!Number.isFinite(out) || out < dstBlock.minStateId || out > dstBlock.maxStateId) {
                                    out = dstBlock.defaultState;
                                }
                            }
                            if (dstName === b.name) exact++; else aliased++;
                        } else {
                            out = b.boundingBox === 'empty' ? 0 : stoneState;
                            fallback++;
                        }
                        stateMap.set(s, out);
                    }
                }
                const plainsDst = regDst.biomesByName.plains?.id ?? 0;
                const biomeMap = new Map();
                for (const bio of regSrc.biomesArray || []) {
                    biomeMap.set(bio.id, regDst.biomesByName[bio.name]?.id ?? plainsDst);
                }
                bridge = {
                    src: v,
                    mapState: (id) => (stateMap.has(id) ? stateMap.get(id) : id),
                    mapBiome: (id) => (biomeMap.has(id) ? biomeMap.get(id) : plainsDst),
                };
                console.log(`[MirantiaHub · TECHFERNANDES] BlockState Bridge ${v} -> ${VIEWER_ASSET_VERSION} pronta em ${Date.now() - t0}ms (exatos=${exact}, equivalentes=${aliased}, fallback=${fallback}).`);
            }
        } catch (err) {
            console.error(`[MirantiaHub] Falha ao montar BlockState Bridge (${v}): ${err?.message || err}`);
            bridge = null;
        }
        _stateBridgeCache.set(v, bridge);
        return bridge;
    }

    function _remapPaletteContainer(containerJson, mapFn, minBits = 4) {
        const isStr = typeof containerJson === 'string';
        let c = isStr ? JSON.parse(containerJson) : containerJson;
        if (!c || typeof c !== 'object') return containerJson;
        if (c.type === 'single') {
            c.value = mapFn(c.value);
        } else if (c.type === 'indirect') {
            c.palette = (c.palette || []).map(mapFn);
        } else if (c.type === 'direct' && c.data) {
            // O DirectPaletteContainer.fromJson do prismarine-chunk descarta os dados (bug upstream:
            // o construtor ignora options.data) e a seção chegaria vazia no navegador. Convertemos
            // para "indirect", cujo fromJson preserva paleta + índices corretamente.
            const ba = BitArrayNoSpan.fromJson(c.data);
            const palette = [];
            const paletteIndex = new Map();
            const indices = new Array(ba.capacity);
            for (let i = 0; i < ba.capacity; i++) {
                const v = mapFn(ba.get(i));
                let p = paletteIndex.get(v);
                if (p === undefined) {
                    p = palette.length;
                    palette.push(v);
                    paletteIndex.set(v, p);
                }
                indices[i] = p;
            }
            const bits = Math.max(minBits, Math.ceil(Math.log2(Math.max(2, palette.length))));
            c = {
                type: 'indirect',
                palette,
                maxBits: Math.max(8, bits),
                maxBitsPerBlock: 15,
                data: BitArrayNoSpan.fromArray(indices, bits).toJson(),
            };
        }
        return isStr ? JSON.stringify(c) : c;
    }

    function remapChunkJsonForViewer(chunkJson, bridge) {
        const isStr = typeof chunkJson === 'string';
        const o = isStr ? JSON.parse(chunkJson) : chunkJson;
        o.sections = (o.sections || []).map((secJson) => {
            if (!secJson) return secJson;
            const secIsStr = typeof secJson === 'string';
            const sec = secIsStr ? JSON.parse(secJson) : secJson;
            if (sec && sec.data) sec.data = _remapPaletteContainer(sec.data, bridge.mapState, 4);
            return secIsStr ? JSON.stringify(sec) : sec;
        });
        o.biomes = (o.biomes || []).map((bio) => (bio ? _remapPaletteContainer(bio, bridge.mapBiome, 1) : bio));
        return isStr ? JSON.stringify(o) : o;
    }

    function makeViewerEmitter(socket, botVersion) {
        const bridge = getStateBridge(botVersion);
        if (!bridge) return socket;
        return {
            on: (...args) => socket.on(...args),
            once: (...args) => socket.once(...args),
            off: (...args) => socket.off?.(...args),
            removeListener: (...args) => socket.removeListener?.(...args),
            emit: (evt, payload) => {
                try {
                    if (evt === 'loadChunk' && payload?.chunk) {
                        payload = { ...payload, chunk: remapChunkJsonForViewer(payload.chunk, bridge) };
                    } else if (evt === 'blockUpdate' && payload && Number.isFinite(payload.stateId)) {
                        payload = { ...payload, stateId: bridge.mapState(payload.stateId) };
                    }
                } catch (err) {
                    console.error(`[MirantiaHub] Falha ao traduzir ${evt}: ${err?.message || err}`);
                }
                return socket.emit(evt, payload);
            },
        };
    }

    return { getStateBridge, remapChunkJsonForViewer, makeViewerEmitter };
}
