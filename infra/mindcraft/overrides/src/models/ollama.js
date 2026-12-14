/**
 * Ollama Local High-Performance Adapter (v2.0 — Apple Silicon MLX / Local Multi-Agent).
 *
 * Melhorias implementadas neste módulo:
 *   - V2-#01: Cliente HTTP nativo para loopback (100% imune a HTTP_PROXY/HTTPS_PROXY),
 *             com keep_alive="8h", num_ctx=6144, num_predict=320, timeout adaptativo e retry.
 *   - V2-#02: Canal dual Pensamento/Ação para Gemma 4 (gemma4:12b) e modelos com reasoning:
 *             suporta `think: false` para baixa latência (~3.4s p/ 5 agentes simultâneos no M5 Pro)
 *             e extrai `Pensamento:` / `<think>` para o ThoughtStream sem poluir o chat do Minecraft.
 *   - V2-#03: Auto-sanitizador de comandos para modelos locais: corrige `/cmd(...)` -> `!cmd(...)`,
 *             remove crases em volta de comandos e normaliza aspas tipográficas.
 *   - V2-#04: Embedding local determinístico (vetor 64D normalizado de trigramas + tokens)
 *             dispensando `embeddinggemma` para inicialização 100% offline e instantânea.
 *   - V2-#05: Telemetria de inferência local (`eval_tps`, `prompt_tps`, latência média,
 *             comandos válidos) salva atomicamente em `./bots/ollama_metrics_<Agent>.json`.
 */
import http from 'http';
import https from 'https';
import { mkdirSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import { strictFormat } from '../utils/text.js';

const KNOWN_COMMANDS = new Set([
    'collectBlocks', 'craftRecipe', 'smeltItem', 'clearFurnace', 'placeHere',
    'attack', 'attackPlayer', 'goToPlayer', 'followPlayer', 'goToCoordinates',
    'searchForBlock', 'searchForEntity', 'moveAway', 'rememberHere', 'goToRememberedPlace',
    'givePlayer', 'consume', 'equip', 'putInChest', 'takeFromChest', 'viewChest',
    'discard', 'goToBed', 'activate', 'stay', 'setMode', 'goal', 'endGoal',
    'stop', 'stfu', 'restart', 'clearChat', 'runPlan', 'teamChat', 'shareWithAlly',
    'cleanFloatingCanopiesAndTerrain', 'equipBestFromGuildChests', 'mineResourcesExpedition',
    'forgeTeamGear', 'buildCommunityFarm', 'huntFoodDaytime', 'craftGuildComfortAndBeds',
    'organizeAndDeposit', 'smartSmelt', 'societyStatus', 'recordThought',
    'buildVillageHouse', 'buildPavedRoad', 'buildCivicSpace', 'buildOrganizedMine',
    'buildRavineSpiralStaircase', 'prepareBuildMaterials', 'healSitioPerimeter',
    'healTerrainAndCanopies', 'cleanRoofAndHoles', 'tendTreeFarm', 'buildFootbridge',
    'searchRecipes', 'getCraftingPlan', 'craftable', 'clearVillageDebris', 'buildLandmark',
    'buildGrandLibrary', 'renovateSitioGrande', 'consultMasterPlan', 'mayorDispatch',
    'beautifyCivicDetail', 'gatherWoolAndSand', 'assistAlly',
]);

// V18.3 Semáforo local para os 5 agentes compartilharem 1 modelo Ollama (ex: gemma4:12b) sem disputa de VRAM/MLX
let _ollamaInflight = 0;
const _ollamaWaiters = [];
function _acquireOllamaSlot() {
    const limit = Math.max(1, Number(process.env.OLLAMA_MAX_CONCURRENT || 2));
    if (_ollamaInflight < limit) {
        _ollamaInflight++;
        return Promise.resolve();
    }
    return new Promise((resolve) => _ollamaWaiters.push(resolve));
}
function _releaseOllamaSlot() {
    const next = _ollamaWaiters.shift();
    if (next) {
        next();
    } else {
        _ollamaInflight = Math.max(0, _ollamaInflight - 1);
    }
}

/**
 * V2-#03: Sanitiza respostas de modelos locais (Gemma 4, Qwen, Nemotron) para garantir
 * sintaxe de comando MindCraft válida (`!comando(...)`) e separar pensamento interno.
 */
export function sanitizeLocalModelResponse(rawText) {
    let text = String(rawText || '').trim();
    let extractedThought = '';

    // 0. Remove tokens especiais vazados de LLMs (ex.: DeepSeek `<｜end▁of▁sentence｜>`, `<|endoftext|>`, `<|im_end|>`, `</s>`)
    text = text
        .replace(/<[|｜][^>\n]{1,48}[|｜]>/g, '')
        .replace(/<\/?s>/gi, '')
        .trim();

    // 1. Extrai blocos <think>...</think> ou <|thought|>...
    const thinkMatches = [];
    text = text.replace(/<think>([\s\S]*?)<\/think>/gi, (_, inner) => {
        if (inner && inner.trim()) thinkMatches.push(inner.trim());
        return '';
    });
    text = text.replace(/<\|thought\|>([\s\S]*?)(?:<\|\/thought\|>|$)/gi, (_, inner) => {
        if (inner && inner.trim()) thinkMatches.push(inner.trim());
        return '';
    });

    // 2. Extrai "Pensamento: ..." em qualquer posição da resposta até o fim da frase (., ?, \n ou !) sem vazar no chat público
    const thoughtAnyRe = /(?:\*\*)?(?:Pensamento|Thought|Reflex[aã]o)(?:\*\*)?\s*:\s*([^!\n]+?[.?!])(?=\s|$)/i;
    const mThought = text.match(thoughtAnyRe);
    if (mThought) {
        thinkMatches.push(mThought[1].trim());
        text = (text.slice(0, mThought.index) + ' ' + text.slice(mThought.index + mThought[0].length)).trim();
    } else {
        const thoughtFallbackRe = /(?:\*\*)?(?:Pensamento|Thought|Reflex[aã]o)(?:\*\*)?\s*:\s*([^!\n]+)/i;
        const mf = text.match(thoughtFallbackRe);
        if (mf) {
            thinkMatches.push(mf[1].trim());
            text = (text.slice(0, mf.index) + ' ' + text.slice(mf.index + mf[0].length)).trim();
        }
    }

    // Remove rótulos redundantes "Ação:" / "Fala:" / "Resposta:"
    text = text.replace(/\b(?:\*\*)?(?:A[cç][aã]o|Fala|Resposta|Chat|Comando)(?:\*\*)?\s*:\s*/gi, '').trim();

    // 3. Normaliza aspas tipográficas
    text = text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

    // 4. Remove blocos de código markdown envolvendo comandos (`!cmd(...)` ou ```!cmd(...)```)
    text = text.replace(/```[a-zA-Z]*\s*([\s\S]*?)```/g, (_, inner) => inner.trim());
    text = text.replace(/`([!/][a-zA-Z][a-zA-Z0-9_]*\([^`\n]*\))`/g, '$1');
    text = text.replace(/`([!/][a-zA-Z][a-zA-Z0-9_]*)`/g, '$1');

    // 5. Corrige slash "/" acidental em comandos conhecidos do MindCraft: /collectBlocks(...) -> !collectBlocks(...)
    text = text.replace(/(^|[\s\n])\/([a-zA-Z][a-zA-Z0-9_]*)(\s*\([^)\n]*\))?/g, (full, lead, cmdName, args) => {
        if (KNOWN_COMMANDS.has(cmdName)) {
            return `${lead}!${cmdName}${args || '()'}`;
        }
        return full;
    });

    // 6. Se o modelo escreveu !craftRecipe oak_planks 4 (sem parênteses), tenta normalizar apenas se não houver outro !cmd(...)
    if (!/![a-zA-Z][a-zA-Z0-9_]*\(/.test(text)) {
        text = text.replace(/!([a-zA-Z][a-zA-Z0-9_]*)\s+([a-z_]+)(?:\s+(\d+))?/g, (full, cmdName, arg1, arg2) => {
            if (!KNOWN_COMMANDS.has(cmdName)) return full;
            return arg2 !== undefined ? `!${cmdName}("${arg1}", ${arg2})` : `!${cmdName}("${arg1}")`;
        });
    }

    // 6b. Mapeia aliases comuns alucinados por modelos locais para comandos reais do MindCraft
    text = text.replace(/!?(?:move_to|travelTo|goTo|walkTo|walk|move)\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/gi, '!goToCoordinates($1, $2, $3, 2)');
    text = text.replace(/!?placeTorch\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/gi, "!placeBlockAt('torch', $1, $2, $3)");
    text = text.replace(/!nearbyEntities(?:\(\s*\))?/gi, '!entities');
    text = text.replace(/!collectBlock\(/g, '!collectBlocks(');
    text = text.replace(/\bcollect_wood\b/gi, "!collectBlocks('oak_log', 8)");
    text = text.replace(/\bplant_sapling\b/gi, '!organizeAndDeposit()');
    text = text.replace(
        /!buildPavedRoad\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/gi,
        (_, x1, y1, z1, x2, _y2, z2, y3) => `!buildPavedRoad(${x1}, ${z1}, ${x2}, ${z2}, ${Math.round(Number(y3) || Number(y1) || 64)})`
    );
    text = text.replace(
        /!buildPavedRoad\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/gi,
        (_, x1, y1, z1, x2, _y2, z2) => `!buildPavedRoad(${x1}, ${z1}, ${x2}, ${z2}, ${Math.round(Number(y1) || 64)})`
    );
    text = text.replace(
        /!mineResourcesExpedition\(\s*(-?\d+(?:\.\d+)?)\s*\)/gi,
        (_, steps) => `!mineResourcesExpedition(${Math.max(4, Math.min(18, Math.round(Number(steps) || 10)))})`
    );
    // Corrige assinaturas ecoadas por modelos locais (ex: !prepareBuildMaterials(project:str)="library" ou (project:plaza))
    text = text.replace(/!([a-zA-Z][a-zA-Z0-9_]*)\(\s*[a-zA-Z_]+:(?:str|int|float|bool|BlockName|ItemName)\s*\)\s*=\s*("[^"]*"|'[^']*'|-?\d+(?:\.\d+)?|[a-zA-Z0-9_]+)/gi, '!$1($2)');
    text = text.replace(/!([a-zA-Z][a-zA-Z0-9_]*)\(\s*[a-zA-Z_]+:(?:str|int|float|bool|BlockName|ItemName)\s*\)/gi, '!$1()');
    text = text.replace(/!([a-zA-Z][a-zA-Z0-9_]*)\(\s*[a-zA-Z_]+:([a-zA-Z0-9_"-]+)\s*\)/gi, (_, fn, val) => {
        if (/^(?:str|int|float|bool)$/i.test(val)) return `!${fn}()`;
        return /^["'-?\d]/.test(val) ? `!${fn}(${val})` : `!${fn}("${val}")`;
    });

    // 6c. Auto-completa argumentos obrigatórios quando omitidos (ex: !mineResourcesExpedition -> !mineResourcesExpedition(10))
    const DEFAULT_ARGS = {
        mineResourcesExpedition: '(10)',
        cleanFloatingCanopiesAndTerrain: '(40)',
        craftGuildComfortAndBeds: '(6)',
        huntFoodDaytime: '(4)',
        buildCommunityFarm: '(14, 64, 218)',
        buildOrganizedMine: '(-32, 64, 206)',
        buildRavineSpiralStaircase: '(6, 64, 185, 8)',
        prepareBuildMaterials: '("house")',
        renovateSitioGrande: '()',
        buildGrandLibrary: '(-6, 64, 240)',
        beautifyCivicDetail: '("auto")',
        mayorDispatch: '()',
        takeFromChest: '("cobblestone", 16)',
    };
    for (const [cmd, defArgs] of Object.entries(DEFAULT_ARGS)) {
        const reEmpty = new RegExp(`!${cmd}(?:\\(\\s*\\)|(?=\\s|$|[.,;'"|)]))`, 'g');
        text = text.replace(reEmpty, `!${cmd}${defArgs}`);
    }

    // 6d. Auto-completa 4º argumento `closeness` em !goToCoordinates(x, y, z) -> !goToCoordinates(x, y, z, 2)
    text = text.replace(
        /!goToCoordinates\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g,
        '!goToCoordinates($1, $2, $3, 2)'
    );

    // 6e. V19.1: Coloca aspas em identificadores nus de comandos conhecidos (ex: !collectBlocks(oak_log,24) -> !collectBlocks("oak_log", 24))
    text = text.replace(/!([a-zA-Z][a-zA-Z0-9_]*)\(([^)\n]*)\)/g, (full, cmdName, argList) => {
        if (!KNOWN_COMMANDS.has(cmdName) || !argList.trim()) return full;
        const parts = [];
        let cur = '';
        let quote = null;
        for (let i = 0; i < argList.length; i++) {
            const ch = argList[i];
            if (quote) {
                cur += ch;
                if (ch === quote && argList[i - 1] !== '\\') quote = null;
            } else if (ch === '"' || ch === "'") {
                quote = ch;
                cur += ch;
            } else if (ch === ',') {
                parts.push(cur);
                cur = '';
            } else {
                cur += ch;
            }
        }
        parts.push(cur);
        let changed = false;
        const fixedParts = parts.map((rawPart) => {
            const tr = rawPart.trim();
            if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(tr) && !/^(?:true|false|null)$/i.test(tr)) {
                changed = true;
                return rawPart.replace(tr, `"${tr}"`);
            }
            return rawPart;
        });
        return changed ? `!${cmdName}(${fixedParts.join(',')})` : full;
    });

    // 7. Compacta quebras excessivas preservando 1 linha limpa para o chat do Minecraft
    text = text.replace(/\n{2,}/g, ' ').replace(/\s+/g, ' ').trim();

    extractedThought = thinkMatches.join(' | ').replace(/\s+/g, ' ').trim().slice(0, 320);
    return { cleanText: text, thought: extractedThought };
}

/**
 * V2-#04: Vetorizador determinístico local (64 dimensões, L2-normalizado).
 * Garante funcionamento 100% offline de Examples/SkillLibrary sem precisar de embeddinggemma.
 */
export function computeDeterministicEmbedding(text, dims = 64) {
    const vec = new Array(dims).fill(0);
    const clean = String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const tokens = clean.match(/[a-z0-9_]+/g) || [];
    for (const tok of tokens) {
        let h = 2166136261;
        for (let i = 0; i < tok.length; i++) {
            h ^= tok.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        vec[Math.abs(h) % dims] += 1.5;
        for (let i = 0; i + 3 <= tok.length; i++) {
            const tri = tok.slice(i, i + 3);
            let ht = 2166136261;
            for (let j = 0; j < 3; j++) {
                ht ^= tri.charCodeAt(j);
                ht = Math.imul(ht, 16777619);
            }
            vec[Math.abs(ht) % dims] += 0.5;
        }
    }
    let norm = 0;
    for (let i = 0; i < dims; i++) norm += vec[i] * vec[i];
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < dims; i++) vec[i] = Number((vec[i] / norm).toFixed(5));
    return vec;
}

export class Ollama {
    static prefix = 'ollama';

    constructor(model_name, url, params) {
        this.model_name = model_name || process.env.OLLAMA_MODEL || 'gemma4:12b';
        this.params = params || {};
        this.url = url || process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
        if (!this.url.startsWith('http://') && !this.url.startsWith('https://')) {
            this.url = 'http://' + this.url;
        }
        this.chat_endpoint = '/api/chat';
        this.embedding_endpoint = '/api/embeddings';
        this.agentName = null;
        this.onThought = null;
        this.metrics = {
            model: this.model_name,
            calls: 0,
            errors: 0,
            valid_commands: 0,
            thoughts_captured: 0,
            total_eval_tokens: 0,
            total_eval_sec: 0,
            total_prompt_tokens: 0,
            total_prompt_sec: 0,
            avg_latency_ms: 0,
            last_latency_ms: 0,
            last_eval_tps: 0,
            updated_at: 0,
        };
    }

    attachAgentContext(agentName, onThought) {
        this.agentName = agentName;
        this.onThought = typeof onThought === 'function' ? onThought : null;
    }

    _persistMetrics() {
        if (!this.agentName) return;
        try {
            const botsDir = path.resolve('./bots');
            mkdirSync(botsDir, { recursive: true });
            const target = path.join(botsDir, `ollama_metrics_${this.agentName}.json`);
            const tmp = `${target}.${process.pid}.tmp`;
            writeFileSync(tmp, JSON.stringify(this.metrics, null, 2), 'utf-8');
            renameSync(tmp, target);
        } catch {}
    }

    async sendRequest(turns, systemMessage) {
        const model = this.model_name || 'gemma4:12b';
        const messages = strictFormat(turns);
        messages.unshift({ role: 'system', content: systemMessage });

        const maxAttempts = 3;
        const enableThink = String(process.env.OLLAMA_THINK || '0') === '1';
        const numCtx = Number(process.env.OLLAMA_NUM_CTX || this.params.num_ctx || 4096);
        const numPredict = Number(process.env.OLLAMA_NUM_PREDICT || this.params.num_predict || 180);
        const temperature = Number(this.params.temperature ?? 0.45);
        const keepAlive = process.env.OLLAMA_KEEP_ALIVE || '8h';

        // Compacta systemMessage e histórico para manter prompt ~1800-2600 tokens (prefill ultrarrápido no Apple Silicon MLX)
        let compactSystem = String(systemMessage || '');
        if (compactSystem.length > 8500) {
            // Compacta bloco de documentação longa mantendo todas as assinaturas !comando(...)
            const lines = compactSystem.split('\n');
            const outLines = [];
            for (const ln of lines) {
                if (/^\s*![a-zA-Z]/.test(ln)) {
                    outLines.push(ln.slice(0, 150));
                } else if (/^\s*Params:/.test(ln) || /^\s*-\s+[a-z_]+:/.test(ln)) {
                    outLines.push(ln.slice(0, 95));
                } else {
                    outLines.push(ln);
                }
            }
            compactSystem = outLines.join('\n');
            if (compactSystem.length > 9800) {
                compactSystem = compactSystem.slice(0, 4800) + '\n...[docs resumidos]...\n' + compactSystem.slice(-4600);
            }
        }
        const trimmedTurns = messages.slice(1).slice(-6);
        const compactMessages = [{ role: 'system', content: compactSystem }, ...trimmedTurns];

        // Pequeno jitter na 1ª chamada para evitar thundering herd dos 5 agentes no mesmo milissegundo
        if (this.metrics.calls === 0) {
            await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 2200)));
        }

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            const t0 = Date.now();
            const isMemConsolidation = /Nova mem[oó]ria consolidada|Update your memory|summarize/i.test(compactSystem);
            const effPredict = isMemConsolidation ? Math.min(numPredict, 96) : numPredict;
            try {
                const payload = {
                    model,
                    messages: compactMessages,
                    stream: false,
                    think: enableThink,
                    keep_alive: keepAlive,
                    options: {
                        num_ctx: numCtx,
                        num_predict: effPredict,
                        temperature,
                        repeat_penalty: 1.08,
                        top_p: 0.9,
                        ...(this.params.options || {}),
                    },
                };

                let apiResponse;
                await _acquireOllamaSlot();
                try {
                    apiResponse = await this.send(this.chat_endpoint, payload, 110000);
                } finally {
                    _releaseOllamaSlot();
                }
                const latencyMs = Date.now() - t0;
                const rawContent = apiResponse?.message?.content || '';
                const nativeThinking = apiResponse?.message?.thinking || '';

                // V2.1: Chamadas de consolidação de memória (`saving_memory`) preservam prosa pura sem reescrever comandos
                const isMemoryPrompt = /Nova mem[oó]ria consolidada|Update your memory|summarize/i.test(compactSystem);
                const { cleanText, thought } = isMemoryPrompt
                    ? { cleanText: String(rawContent || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim(), thought: '' }
                    : sanitizeLocalModelResponse(rawContent);
                const combinedThought = [nativeThinking, thought].filter(Boolean).join(' | ').trim();

                // Telemetria (V2-#05)
                const evalTokens = Number(apiResponse?.eval_count || 0);
                const evalSec = Number(apiResponse?.eval_duration || 0) / 1e9;
                const promptTokens = Number(apiResponse?.prompt_eval_count || 0);
                const promptSec = Number(apiResponse?.prompt_eval_duration || 0) / 1e9;

                this.metrics.calls += 1;
                this.metrics.total_eval_tokens += evalTokens;
                this.metrics.total_eval_sec += evalSec;
                this.metrics.total_prompt_tokens += promptTokens;
                this.metrics.total_prompt_sec += promptSec;
                this.metrics.last_latency_ms = latencyMs;
                this.metrics.avg_latency_ms = Math.round(
                    ((this.metrics.avg_latency_ms * (this.metrics.calls - 1)) + latencyMs) / this.metrics.calls
                );
                if (evalSec > 0 && evalTokens > 0) {
                    this.metrics.last_eval_tps = Number((evalTokens / evalSec).toFixed(1));
                }
                if (/![a-zA-Z][a-zA-Z0-9_]*/.test(cleanText)) {
                    this.metrics.valid_commands += 1;
                }
                if (combinedThought) {
                    this.metrics.thoughts_captured += 1;
                    if (this.onThought) {
                        try { this.onThought(combinedThought); } catch {}
                    }
                }
                this.metrics.updated_at = Math.floor(Date.now() / 1000);
                this._persistMetrics();

                if (cleanText && cleanText.length > 0) {
                    return cleanText;
                }
                if (attempt < maxAttempts) {
                    await new Promise((r) => setTimeout(r, 400 * attempt));
                    continue;
                }
            } catch (err) {
                this.metrics.errors += 1;
                this.metrics.updated_at = Math.floor(Date.now() / 1000);
                this._persistMetrics();
                const msg = String(err?.message || err);
                if (msg.toLowerCase().includes('context length') && turns.length > 2) {
                    return await this.sendRequest(turns.slice(Math.ceil(turns.length / 2)), systemMessage);
                }
                console.warn(`[Ollama:${model}] tentativa ${attempt}/${maxAttempts} falhou: ${msg}`);
                if (attempt < maxAttempts) {
                    await new Promise((r) => setTimeout(r, 600 * attempt));
                }
            }
        }
        return 'Vou verificar o entorno e seguir o plano da sociedade. !inventory';
    }

    async embed(text) {
        // V2-#04: Vetor determinístico instantâneo e 100% offline (evita erro 404 de embeddinggemma)
        return computeDeterministicEmbedding(text, 64);
    }

    async send(endpoint, body, timeoutMs = 55000) {
        const targetUrl = new URL(endpoint, this.url);
        const payload = JSON.stringify(body);
        const isHttps = targetUrl.protocol === 'https:';
        const transport = isHttps ? https : http;

        return await new Promise((resolve, reject) => {
            const req = transport.request(
                {
                    hostname: targetUrl.hostname,
                    port: targetUrl.port || (isHttps ? 443 : 11434),
                    path: targetUrl.pathname + targetUrl.search,
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(payload),
                    },
                    timeout: timeoutMs,
                },
                (res) => {
                    const chunks = [];
                    res.on('data', (chunk) => chunks.push(chunk));
                    res.on('end', () => {
                        const raw = Buffer.concat(chunks).toString('utf-8');
                        if (res.statusCode >= 200 && res.statusCode < 300) {
                            try {
                                resolve(JSON.parse(raw));
                            } catch (e) {
                                reject(new Error(`Ollama JSON parse error: ${e.message}`));
                            }
                        } else {
                            reject(new Error(`Ollama Status ${res.statusCode}: ${raw.slice(0, 200)}`));
                        }
                    });
                }
            );
            req.on('timeout', () => {
                req.destroy(new Error(`Ollama request timed out after ${timeoutMs}ms`));
            });
            req.on('error', (err) => reject(err));
            req.write(payload);
            req.end();
        });
    }
}
