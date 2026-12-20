import OpenAIApi from 'openai';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { getKey } from '../utils/keys.js';
import { strictFormat } from '../utils/text.js';
import { sanitizeLocalModelResponse } from './ollama.js';

// ============================================================================
// V79.0 Anthropic Direct Router — Claude Opus 5.5 (Prefeito/Engenheira) &
// Claude Sonnet 5.5 (Zelador/Chef/Minerador/Paisagista) com Prompt Caching + Teto $96/mês
// ============================================================================
const ANTHROPIC_OPUS_MODEL = process.env.ANTHROPIC_OPUS_MODEL || 'claude-opus-5-5';
const ANTHROPIC_SONNET_MODEL = process.env.ANTHROPIC_SONNET_MODEL || 'claude-sonnet-5-5';
const ANTHROPIC_OPUS_AGENTS = new Set(['Antigravity', 'Iris']);
const ANTHROPIC_SONNET_AGENTS = new Set(['Orion', 'Flora', 'Atlas', 'Vega']);
const ANTHROPIC_DAILY_BUDGET_USD = Number(process.env.ANTHROPIC_DAILY_BUDGET_USD || 3.20);
const ANTHROPIC_MONTHLY_BUDGET_USD = Number(process.env.ANTHROPIC_MONTHLY_BUDGET_USD || 96.0);
const ANTHROPIC_PRICING = {
    opus:   { in: 15.0 / 1e6, out: 75.0 / 1e6, cache_read: 1.50 / 1e6, cache_write: 18.75 / 1e6 },
    sonnet: { in: 3.0  / 1e6, out: 15.0 / 1e6, cache_read: 0.30 / 1e6, cache_write: 3.75  / 1e6 },
};

let _cachedAnthropicKey = null;
function _resolveAnthropicApiKey() {
    if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY.trim();
    if (_cachedAnthropicKey !== null) return _cachedAnthropicKey;
    const candidates = [
        path.join(process.env.HOME || '', '.config/minecraft-ai-guild/openrouter.env'),
        '/home/ubuntu/.config/minecraft-ai-guild/openrouter.env',
    ];
    for (const p of candidates) {
        try {
            if (p && existsSync(p)) {
                const line = readFileSync(p, 'utf8').split('\n').find((l) => l.startsWith('ANTHROPIC_API_KEY='));
                if (line) {
                    _cachedAnthropicKey = line.slice('ANTHROPIC_API_KEY='.length).trim().replace(/^["']|["']$/g, '');
                    return _cachedAnthropicKey;
                }
            }
        } catch {}
    }
    _cachedAnthropicKey = '';
    return '';
}

function _getAnthropicSpendPath() {
    const usageLog = process.env.USAGE_LOG;
    if (usageLog) return path.join(path.dirname(usageLog), 'anthropic_spend.json');
    return path.resolve('./bots/anthropic_spend.json');
}

function _readAnthropicSpend() {
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    const fallback = { day: today, day_usd: 0, month, month_usd: 0, calls: 0, last_call_by_agent: {} };
    try {
        const p = _getAnthropicSpendPath();
        if (!existsSync(p)) return fallback;
        const d = JSON.parse(readFileSync(p, 'utf8'));
        return {
            day: today,
            day_usd: d.day === today ? Number(d.day_usd || 0) : 0,
            month,
            month_usd: d.month === month ? Number(d.month_usd || 0) : 0,
            calls: d.day === today ? Number(d.calls || 0) : 0,
            last_call_by_agent: (d.last_call_by_agent && typeof d.last_call_by_agent === 'object') ? d.last_call_by_agent : {},
        };
    } catch {
        return fallback;
    }
}

function _recordAnthropicSpend(costUsd, agentName = null, callTs = null) {
    try {
        const cur = _readAnthropicSpend();
        cur.day_usd = Number((cur.day_usd + costUsd).toFixed(6));
        cur.month_usd = Number((cur.month_usd + costUsd).toFixed(6));
        cur.calls += 1;
        if (agentName) {
            cur.last_call_by_agent = cur.last_call_by_agent || {};
            cur.last_call_by_agent[agentName] = Number(callTs || Date.now());
        }
        writeFileSync(_getAnthropicSpendPath(), JSON.stringify(cur, null, 2));
        return cur;
    } catch {
        return null;
    }
}

function _selectAnthropicModel(agentName) {
    // v96.0: Pacing 24h recalibrado p/ 6 cidadãos (2 Opus + 4 Sonnet, incluindo Vega):
    // - Opus (Antigravity, Iris): 60 min (3600000ms) -> 24 calls/dia cada = 48 calls/dia (~$1.44 typical, ~$1.87 worst-case zero-cache)
    // - Sonnet (Orion, Flora, Atlas, Vega): 40 min (2400000ms) -> 36 calls/dia cada = 144 calls/dia (~$0.89 typical, ~$1.12 worst-case zero-cache)
    // Total projetado: ~$2.33/dia típico, ~$2.995/dia pior caso ($89.86/mês) — seguramente abaixo de $3.20/dia ($96/mês)!
    if (ANTHROPIC_OPUS_AGENTS.has(agentName)) {
        return { model: ANTHROPIC_OPUS_MODEL, tier: 'opus', minIntervalMs: 3600000 };
    }
    if (ANTHROPIC_SONNET_AGENTS.has(agentName)) {
        return { model: ANTHROPIC_SONNET_MODEL, tier: 'sonnet', minIntervalMs: 2400000 };
    }
    return { model: ANTHROPIC_SONNET_MODEL, tier: 'sonnet', minIntervalMs: 2400000 };
}

function _computeAnthropicCost(tier, usage) {
    const rates = ANTHROPIC_PRICING[tier] || ANTHROPIC_PRICING.sonnet;
    const inTok = Number(usage?.input_tokens || 0);
    const outTok = Number(usage?.output_tokens || 0);
    const cacheRead = Number(usage?.cache_read_input_tokens || 0);
    const cacheWrite = Number(usage?.cache_creation_input_tokens || 0);
    return (inTok * rates.in) + (outTok * rates.out) + (cacheRead * rates.cache_read) + (cacheWrite * rates.cache_write);
}

async function callAnthropicDirect(apiKey, agentName, messages, stopSeq) {
    const { model, tier } = _selectAnthropicModel(agentName);
    const sysText = String(messages?.[0]?.role === 'system' ? messages[0].content : '').slice(0, 4200);
    // v84.0: Histórico ultra-enxuto (3 turnos × 420 chars + 140 max_tokens) reduzindo ~55% do custo por chamada!
    const rawTurns = (Array.isArray(messages) ? messages.slice(messages[0]?.role === 'system' ? 1 : 0) : []).slice(-3);
    const anthMessages = [];
    for (const m of rawTurns) {
        const role = m?.role === 'assistant' ? 'assistant' : 'user';
        const txt = String(m?.content || '').slice(0, 420).trim();
        if (!txt) continue;
        if (anthMessages.length > 0 && anthMessages[anthMessages.length - 1].role === role) {
            anthMessages[anthMessages.length - 1].content += '\n' + txt;
        } else {
            anthMessages.push({ role, content: txt });
        }
    }
    if (anthMessages.length === 0 || anthMessages[0].role !== 'user') {
        anthMessages.unshift({ role: 'user', content: 'Analise sua posição, o Decreto P0 do Prefeito e execute a próxima ação concreta com 1 frase curta e 1 comando !acao(...).' });
    }
    const payload = {
        model,
        max_tokens: 140,
        system: [
            {
                type: 'text',
                text: sysText || 'Você é um cidadão autônomo do Minecraft 26.4.1 em Nova Alvorada. Responda com 1 frase curta em pt-BR e 1 comando válido !acao(...).',
                cache_control: { type: 'ephemeral' },
            },
        ],
        messages: anthMessages,
    };
    if (Array.isArray(stopSeq) && stopSeq.length > 0) {
        payload.stop_sequences = stopSeq.filter((s) => typeof s === 'string' && s.trim().length > 0).slice(0, 4);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 35000);
    try {
        const resp = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01',
                'content-type': 'application/json',
            },
            body: JSON.stringify(payload),
            signal: ctrl.signal,
        });
        if (!resp.ok) {
            const errTxt = await resp.text().catch(() => '');
            const e = new Error(`Anthropic HTTP ${resp.status}: ${errTxt.slice(0, 240)}`);
            e.status = resp.status;
            throw e;
        }
        const data = await resp.json();
        const text = (data?.content || [])
            .filter((b) => b?.type === 'text' && typeof b.text === 'string')
            .map((b) => b.text)
            .join('\n')
            .trim();
        const costUsd = _computeAnthropicCost(tier, data?.usage || {});
        return { text, model, tier, usage: data?.usage || {}, costUsd };
    } finally {
        clearTimeout(timer);
    }
}

// Override do harness & Portal Multiplataforma (OpenRouter, Gemini, NVIDIA NIM,
// DeepSeek, OpenAI e endpoints locais compatíveis como Ollama/LM Studio).
// Registra tokens em process.env.USAGE_LOG (JSONL), aplica backoff exponencial
// com jitter em HTTP 429/502/503 (essencial para 1–5 agentes compartilhando
// modelos `:free` como NVIDIA Nemotron), suporta modelo de fallback opcional e
// limpa blocos `<think>...</think>` de modelos de raciocínio.

function logUsage(entry) {
    const target = process.env.USAGE_LOG;
    if (!target) return;
    try {
        appendFileSync(target, JSON.stringify(entry) + '\n');
    } catch (err) {
        // telemetria nunca deve derrubar a run
        console.error('usage log failed:', err.message);
    }
}

function stripReasoningBlocks(text) {
    if (typeof text !== 'string') return '';
    let cleaned = text
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/<[|｜][^>\n]{1,48}[|｜]>/g, '')
        .replace(/<\/?s>/gi, '')
        .trim();
    // Caso o modelo tenha cortado antes de fechar </think>, preserva apenas o trecho após </think> se existir
    if (cleaned.startsWith('<think>')) {
        cleaned = cleaned.replace(/^<think>/i, '').trim();
    }
    return cleaned || text.trim();
}

function isRetryableStatus(err) {
    const status = Number(err?.status ?? err?.statusCode ?? 0);
    if ([408, 409, 425, 429, 500, 502, 503, 504, 520, 522, 524, 529].includes(status)) {
        return true;
    }
    const msg = String(err?.message || err || '').toLowerCase();
    return (
        msg.includes('429') ||
        msg.includes('rate limit') ||
        msg.includes('too many requests') ||
        msg.includes('econnreset') ||
        msg.includes('etimedout') ||
        msg.includes('socket hang up') ||
        msg.includes('overloaded') ||
        msg.includes('temporarily unavailable')
    );
}

function isStopUnsupportedError(err) {
    const status = Number(err?.status ?? err?.statusCode ?? 0);
    const msg = String(err?.message || err || '').toLowerCase();
    return status === 400 && (msg.includes('stop') || msg.includes('stop_sequences'));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ============================================================================
// V27.0 SmartFreeAndDeepSeekRouter — Pool Dinâmico `:free` + DeepSeek V4.1 Flash
// ============================================================================
// Pool verificado ao vivo (<1.7s, $0.00/M) + autodescoberta automática a cada 30 min
// (se o OpenRouter liberar qualquer SKU `deepseek/*:free`, ele sobe automaticamente p/ Slot #0!).
const BASE_VERIFIED_FREE_MODELS = [
    'nvidia/nemotron-3.5-lightning:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'openrouter/free',
];

const _freeRouterState = {
    discoveredDeepSeekFree: [],
    discoveredExtraFree: [],
    lastCatalogFetchMs: 0,
    catalogInFlight: false,
    freeReqTimestamps: [],
    quarantineUntilByModel: new Map(),
    roundRobinIdx: 0,
    stats: { free_calls: 0, free_ok: 0, deepseek_calls: 0 },
};

export function getFreeRouterStats() {
    return {
        ..._freeRouterState.stats,
        active_free_pool: getOrderedFreeModelPool(),
    };
}

export function getOrderedFreeModelPool() {
    return [
        ...new Set([
            ..._freeRouterState.discoveredDeepSeekFree,
            ...BASE_VERIFIED_FREE_MODELS,
            ..._freeRouterState.discoveredExtraFree,
        ]),
    ];
}

function markFreeModelFailure(modelId, cooldownMs = 90000) {
    if (!modelId) return;
    _freeRouterState.quarantineUntilByModel.set(modelId, Date.now() + cooldownMs);
}

export function selectHealthyFreeModel({ preferUltraCreative = false, maxRpm = 9 } = {}) {
    const now = Date.now();
    _freeRouterState.freeReqTimestamps = _freeRouterState.freeReqTimestamps.filter((ts) => now - ts < 60000);
    if (_freeRouterState.freeReqTimestamps.length >= maxRpm) {
        return null; // Protege os 6 agentes contra rate-limit 429 global da camada :free
    }
    let pool = getOrderedFreeModelPool().filter((m) => (_freeRouterState.quarantineUntilByModel.get(m) || 0) <= now);
    if (pool.length === 0) return null;

    // Se houver um DeepSeek :free ativo no catálogo, ele tem prioridade máxima sempre!
    const dsFree = pool.find((m) => m.toLowerCase().includes('deepseek'));
    if (dsFree) return dsFree;

    if (preferUltraCreative) {
        const ultra = pool.find((m) => m.includes('ultra-550b'));
        if (ultra) return ultra;
    }
    const chosen = pool[_freeRouterState.roundRobinIdx % pool.length];
    _freeRouterState.roundRobinIdx += 1;
    return chosen;
}

function registerFreeCallStarted() {
    _freeRouterState.freeReqTimestamps.push(Date.now());
    _freeRouterState.stats.free_calls += 1;
}

async function refreshOpenRouterFreeCatalogIfNeeded(baseURL) {
    if (!String(baseURL || '').includes('openrouter.ai')) return;
    const now = Date.now();
    if (_freeRouterState.catalogInFlight || now - _freeRouterState.lastCatalogFetchMs < 30 * 60 * 1000) return;
    _freeRouterState.catalogInFlight = true;
    _freeRouterState.lastCatalogFetchMs = now;
    try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 4500);
        const res = await fetch('https://openrouter.ai/api/v1/models', {
            signal: ctrl.signal,
            headers: { 'User-Agent': 'minecraft-ai-guild/27.0' },
        });
        clearTimeout(timer);
        if (!res.ok) return;
        const payload = await res.json();
        const list = Array.isArray(payload?.data) ? payload.data : [];
        const dsFree = [];
        for (const m of list) {
            const id = String(m?.id || '');
            const pr = m?.pricing || {};
            const isZero = Number(pr.prompt ?? 1) === 0 && Number(pr.completion ?? 1) === 0;
            if ((id.endsWith(':free') || isZero) && id.toLowerCase().includes('deepseek')) {
                dsFree.push(id);
            }
        }
        _freeRouterState.discoveredDeepSeekFree = dsFree;
        if (dsFree.length > 0) {
            console.log(`[OpenRouter/FreeDiscovery] Modelo(s) DeepSeek FREE detectado(s) e promovido(s) ao topo: ${dsFree.join(', ')}`);
        }
    } catch {} finally {
        _freeRouterState.catalogInFlight = false;
    }
}

export function classifyDualFlashRoute(turns, dynamicTail = '', turnCounter = 0, agentName = '') {
    // V10.0 (Ultra-Inteligência Híbrida): decide em 0ms entre Fast-Flash (Qwen4-35B-A3B, US$0,024/1M, cache US$0,0012)
    // e o Cérebro Ultra do agente (Gemini 4 Neon no Antigravity; MiniMax M4 2,74T nos outros 4).
    const recentText = (Array.isArray(turns) ? turns.slice(-2) : [])
        .map((t) => String(t?.content || ''))
        .join('\n');
    const tail = String(dynamicTail || '');

    // 1) Conversa direta com o parceiro humano -> Cérebro Ultra (máxima fluência e contexto social)
    if (/Renan_kakinho/i.test(recentText)) {
        return { useFast: false, reason: 'human_chat', route: 'ultra_complex' };
    }
    // 2) Recuperação de falha/timeout/bloqueio/sem alcance -> Cérebro Ultra (diagnóstico e desvio tático)
    if (/(Action interrupted\/failed|WatchdogTimeout|Could not|BLOQUEADO|No path|Erro ao|falhou|stuck|Unable to reach)/i.test(recentText)) {
        return { useFast: false, reason: 'error_recovery', route: 'ultra_complex' };
    }
    // 3) Combate local ou emergência PESSOAL (hostis próximos, HP próprio <= 10 ou emergência citando o agente) -> Cérebro Ultra
    const ownHpMatch = tail.match(/\bHP=(\d+)\/20/);
    const ownLowHp = ownHpMatch ? Number(ownHpMatch[1]) <= 10 : false;
    const ownEmerg = agentName
        ? new RegExp(`EMERGÊNCIA:[^\\n]*${agentName}`, 'i').test(tail)
        : /EMERGÊNCIA:/i.test(tail);
    if (/Hostiles=(?!none\b)/i.test(tail) || ownLowHp || ownEmerg) {
        return { useFast: false, reason: 'emergency', route: 'ultra_complex' };
    }
    // 4) Replanejamento arquitetônico real (conclusão de obra, plano de craft ou falta de material; evita loop Ultra em demolidos=0 repetido!) -> Cérebro Ultra
    if (/(Falta realmente na casa|PLANO COMPLETO DE CRAFTING|sem materiais na mochila|CASA 100% CONCLUÍDA)/i.test(recentText)) {
        return { useFast: false, reason: 'architectural_planning', route: 'ultra_complex' };
    }
    // 5) Checkpoint estratégico periódico (a cada 5 turnos -> equilíbrio ideal ~30-35% Ultra / ~65-70% Qwen4-35B-A3B!)
    if (turnCounter > 0 && turnCounter % 5 === 0) {
        return { useFast: false, reason: 'periodic_checkpoint', route: 'ultra_complex' };
    }
    // 6) Turno rotineiro (execução incremental de obra, coleta, deslocamento, cultivo, dormir) -> Fast-Flash (Qwen4-35B-A3B)
    return { useFast: true, reason: 'routine_fast', route: 'dual_flash_fast' };
}

function buildProviderRouting(modelId, relaxed = false) {
    const id = String(modelId || '').toLowerCase();
    if (id.includes('deepseek-v4.1-flash-1214') || id.includes('deepseek-flash-latest')) {
        if (relaxed) {
            return { sort: 'price', allow_fallbacks: true };
        }
        // V19.5 Otimização DeepSeek V4.1 Flash 1214:
        // Fixa DeepInfra primeiro (out=$0.294/M + cache_r=$0.0029/M -> 97% off e KV-cache compartilhado entre os 5 agentes!),
        // com failover imediato para Inferact vLLM (in=$0.018/M), Relace (cache=$0.002/M), Morph e Cohere; bloqueia endpoints >$0.50/M.
        return {
            order: ['DeepInfra', 'Inferact vLLM', 'Relace', 'Morph', 'Cohere'],
            allow_fallbacks: true,
            max_price: { prompt: 0.12, completion: 0.50 },
        };
    }
    if (id.includes('deepseek-v4.1-flash')) {
        if (relaxed) {
            return { sort: 'price', allow_fallbacks: true };
        }
        return {
            order: ['DeepInfra', 'Inferact vLLM', 'Relace', 'Cohere'],
            allow_fallbacks: true,
            max_price: { prompt: 0.12, completion: 0.50 },
        };
    }
    // Fixa o provedor principal no Gemini 4 para maximizar KV-cache hit (65%+ com cache_control ephemeral!)
    if (id.includes('gemini-4-')) {
        return {
            order: ['Google AI Studio', 'Google'],
            allow_fallbacks: true,
        };
    }
    return {
        sort: 'price',
        allow_fallbacks: true,
    };
}

function buildReasoningConfig(modelId) {
    const id = String(modelId || '').toLowerCase();
    // Modelos de raciocínio obrigatório (calibrados via smoke test ao vivo em 13/12/2026):
    // `effort: 'minimal'` garante raciocínio cirúrgico de fronteira em 2-4s sem estourar latência nem tokens!
    if (id.includes('gemini-4-') || id.includes('minimax-m4')) {
        return { effort: 'minimal' };
    }
    if (
        id.includes('deepseek-v4.1-flash') ||
        id.includes('nemotron-3.5-lightning') ||
        id.includes('nemotron-3-ultra') ||
        id === 'openrouter/free' ||
        id.includes('solar-mini') ||
        id.includes('qwen3.7-flash') ||
        id.includes('qwen3.6-flash') ||
        id.includes('qwen4')
    ) {
        return { enabled: false };
    }
    return null;
}

function resolveModelMaxTokens(modelId, baseMaxTokens, adaptiveMode) {
    if (!adaptiveMode) return baseMaxTokens;
    const id = String(modelId || '').toLowerCase();
    if (id.includes('gemini-4-')) return Math.max(baseMaxTokens, 520);
    if (id.includes('minimax-m4')) return Math.max(baseMaxTokens, 480);
    return baseMaxTokens;
}

function supportsStopSequence(modelId) {
    const id = String(modelId || '').toLowerCase();
    return !id.includes('solar-mini') && !id.includes('qwen3.7-flash') && !id.includes('nemotron') && !id.endsWith(':free') && id !== 'openrouter/free';
}

export class OpenRouter {
    static prefix = 'openrouter';
    constructor(model_name, url) {
        this.model_name = model_name;
        this.dualFlashModel = null;
        this._turnCounter = 0;

        const baseURL = url || process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1';
        const config = { baseURL };

        let apiKey = '';
        try {
            apiKey = getKey('OPENROUTER_API_KEY') || '';
        } catch {
            apiKey = process.env.OPENROUTER_API_KEY || '';
        }
        if (!apiKey && (process.env.OPENROUTER_BASE_URL || url)) {
            apiKey = 'local-or-custom-endpoint';
        }
        if (!apiKey) {
            console.error('Error: OPENROUTER_API_KEY not found. Make sure it is set properly.');
        }

        config.apiKey = apiKey;
        if (String(baseURL).includes('openrouter.ai')) {
            config.defaultHeaders = {
                'HTTP-Referer': 'https://github.com/TechFernandesLTDA',
                'X-Title': 'TechFernandes Minecraft AI Guild Portal',
            };
        }

        this.baseURL = baseURL;
        this.openai = new OpenAIApi(config);
    }

    async _callModelWithRetry(pack, maxAttempts = 4) {
        let currentPack = { ...pack };
        let lastErr = null;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                return await this.openai.chat.completions.create(currentPack);
            } catch (err) {
                lastErr = err;
                if (currentPack.stop && isStopUnsupportedError(err)) {
                    const { stop: _unused, ...withoutStop } = currentPack;
                    currentPack = withoutStop;
                    continue;
                }
                if (attempt < maxAttempts && isRetryableStatus(err)) {
                    const baseDelay = 1600 * Math.pow(2, attempt - 1);
                    const jitter = Math.floor(Math.random() * 750);
                    const waitMs = Math.min(12000, baseDelay + jitter);
                    console.warn(
                        `[OpenRouter/API] Retry ${attempt}/${maxAttempts - 1} for ${currentPack.model} after ${err?.status || err?.code || 'transient error'} (waiting ${waitMs}ms)...`
                    );
                    await sleep(waitMs);
                    continue;
                }
                throw err;
            }
        }
        throw lastErr;
    }

    async sendRequest(turns, systemMessage, stop_seq = '*') {
        const adaptiveMode = process.env.MINDCRAFT_ADAPTIVE_MOVE === '1';
        const isMemoryPrompt = /Nova mem[oó]ria consolidada|Update your memory|summarize/i.test(String(systemMessage || ''));

        // V4.1 Prefix-Cache Split: separa 100% do prefixo ESTÁTICO (role=system, idêntico em todos os turnos -> KV-cache ~90% OFF!)
        // do estado DINÂMICO ($MEMORY/$STATS/$INVENTORY), injetado no último turno do usuário!
        let staticSystem = String(systemMessage || '');
        let dynamicTail = '';
        if (adaptiveMode && !isMemoryPrompt && staticSystem.includes('\n<<<DYNAMIC_CONTEXT>>>\n')) {
            const parts = staticSystem.split('\n<<<DYNAMIC_CONTEXT>>>\n');
            staticSystem = parts[0].trim();
            dynamicTail = parts.slice(1).join('\n').trim();
        }

        const clonedTurns = Array.isArray(turns) ? turns.map((t) => ({ ...t })) : [];
        if (dynamicTail) {
            dynamicTail = dynamicTail.replace(/\n{2,}/g, '\n').trim();
            if (clonedTurns.length > 0 && clonedTurns[clonedTurns.length - 1].role === 'user') {
                clonedTurns[clonedTurns.length - 1].content = `${dynamicTail}\n\n${clonedTurns[clonedTurns.length - 1].content}`;
            } else {
                clonedTurns.push({ role: 'user', content: dynamicTail });
            }
        }

        const formattedTurns = strictFormat(clonedTurns);
        const messages = adaptiveMode && !isMemoryPrompt
            ? [{ role: 'system', content: staticSystem }, ...formattedTurns]
            : strictFormat([{ role: 'system', content: staticSystem }, ...clonedTurns]);

        // Rodada 2 Economia extrema: média real de saída é ~38 tokens -> `max_tokens = 160` dá 4x de folga
        // sem verbosidade e reduz reserva de crédito no OpenRouter.
        const defaultMax = adaptiveMode ? (isMemoryPrompt ? 180 : 160) : 16384;
        const maxTokens = Number(process.env.OPENROUTER_MAX_TOKENS || defaultMax);
        const primaryModel = this.model_name || process.env.OPENROUTER_DEFAULT_MODEL || 'nvidia/nemotron-3.5-lightning:free';
        const fallbackModel = (process.env.OPENROUTER_FALLBACK_MODEL || '').trim();
        const isOpenRouterHost = String(this.baseURL || '').includes('openrouter.ai');

        // V10.0 (Ultra-Inteligência Híbrida em todos os agentes):
        // - Memória (`isMemoryPrompt`) sempre usa o Fast-Flash (Qwen4-35B-A3B), nunca gastando Ultra para resumir memória;
        // - Turnos rotineiros usam Fast-Flash (Qwen4-35B-A3B);
        // - Arquitetura, erro, combate, humano e checkpoints estratégicos acionam o Cérebro Ultra (Gemini 4 Neon / MiniMax M4)!
        let selectedModel = primaryModel;
        let routeTag = primaryModel.toLowerCase().includes('deepseek') ? 'deepseek_shared' : 'ultra_primary';
        let dualDecision = null;
        let usedOpportunisticFree = false;

        if (adaptiveMode && isOpenRouterHost) {
            // Dispara autodescoberta em background (não bloqueia o turno!)
            refreshOpenRouterFreeCatalogIfNeeded(this.baseURL).catch(() => {});
        }

        // V27.0 Roteamento Bicameral Inteligente (Free-First em Memória/Fluxo Criativo + DeepSeek V4.1 Flash Racional):
        const brainHemi = adaptiveMode ? this.bicameralBrain?.state?.hemispheres : null;
        const dynamicTemp = brainHemi?.recommended_temperature ?? null;

        if (adaptiveMode && isOpenRouterHost && isMemoryPrompt) {
            const freeMemModel = selectHealthyFreeModel({ preferUltraCreative: false, maxRpm: 9 });
            if (freeMemModel) {
                selectedModel = freeMemModel;
                routeTag = 'bicameral_free_memory';
                usedOpportunisticFree = true;
                registerFreeCallStarted();
            } else {
                selectedModel = 'deepseek/deepseek-v4.1-flash-1017';
                routeTag = 'deepseek_1017_memory';
            }
        } else if (adaptiveMode && this.dualFlashModel && isOpenRouterHost) {
            this._turnCounter += 1;
            dualDecision = classifyDualFlashRoute(turns, dynamicTail, this._turnCounter, this.agentName || '');
            if (dualDecision.useFast) {
                selectedModel = this.dualFlashModel;
                routeTag = dualDecision.route;
            } else {
                selectedModel = primaryModel;
                routeTag = dualDecision.route;
            }
        } else if (adaptiveMode && isOpenRouterHost && !isMemoryPrompt) {
            this._turnCounter += 1;
            const checkSafety = classifyDualFlashRoute(turns, dynamicTail, this._turnCounter, this.agentName || '');
            const inCreativeFlow = !brainHemi || brainHemi.mode === 'fluxo_criativo_e_prosperidade' || brainHemi.creative_weight >= 0.48;
            // Colheita inteligente de slots :free ($0.00) em turnos criativos/rotineiros seguros sem sacrificar 100% de validade!
            if (checkSafety.useFast && inCreativeFlow && this._turnCounter % 3 === 0) {
                const freeTurnModel = selectHealthyFreeModel({ preferUltraCreative: false, maxRpm: 8 });
                if (freeTurnModel) {
                    selectedModel = freeTurnModel;
                    routeTag = 'bicameral_free_creative';
                    usedOpportunisticFree = true;
                    registerFreeCallStarted();
                }
            }
            if (!usedOpportunisticFree) {
                _freeRouterState.stats.deepseek_calls += 1;
                routeTag = brainHemi && brainHemi.rational_weight >= 0.72 ? 'bicameral_rational_deepseek' : 'deepseek_shared';
            }
        }

        const buildReflexResponse = async () => {
            if (!this.agentName) return null;
            try {
                const { getSharedCityBacklog } = await import('../agent/city_backlog.js');
                const backlog = getSharedCityBacklog();
                const summary = backlog.getSummary(this.agentName);
                const sprintTask = summary?.mayor_management?.sprint_by_citizen?.[this.agentName];
                let picked = sprintTask?.action_cmd
                    ? { cmd: sprintTask.action_cmd, title: sprintTask.title }
                    : backlog.selectNextActionForCitizen(this.agentName, {}, {});

                // v58.1: Sanitiza assinaturas legadas gravadas no city_backlog.json
                const sanitizeReflexCmd = (raw) => {
                    let c = String(raw || '').trim();
                    if (c === '!buildGrandLibrary()') c = '!buildGrandLibrary(-6, 64, 240)';
                    // v96.0: Redireciona portal legado da mina no núcleo (-32,64,206) p/ Distrito Minerador Off-Site (-115,64,165)
                    if (/^!buildOrganizedMine\s*\(\s*-32\s*,\s*64\s*,\s*206(?:\s*,\s*\d+)?\s*\)$/i.test(c)) {
                        c = '!buildOrganizedMine(-115, 64, 165)';
                    }
                    // v96.0: Corrige centro -> canto NW da Casa Vega (105,64,221 em HOUSES_V81 105..111, z=221..227)
                    if (/^!buildVillageHouse\s*\(\s*108\s*,\s*64\s*,\s*228\s*,\s*["']?Vega["']?\s*\)$/i.test(c)) {
                        c = '!buildVillageHouse(105, 64, 221, "Vega")';
                    }
                    if (c === '!inspectAndRepairHouses()') c = '!cleanRoofAndHoles()';
                    if (/^!beautifyHouse\s*\(\s*\)$/i.test(c)) return '!beautifyHouse("oak_planks", -48, 64, 220, 8, 8)';
                    // v83.0 (Rodada 4): !buildLandmark exige 4 argumentos (tipo, x, y, z)
                    const lmMatch = c.match(/^!buildLandmark\s*\(\s*["']?(windmill|watchtower|port)["']?\s*\)$/i);
                    if (lmMatch) {
                        const lmCoords = { windmill: '24, 64, 224', watchtower: '-26, 67, 195', port: '10, 64, 246' };
                        const lmKind = lmMatch[1].toLowerCase();
                        return `!buildLandmark("${lmKind}", ${lmCoords[lmKind]})`;
                    }
                    if (/^!executeCivicBacklog\s*\(\s*\)$/i.test(c)) return '!executeCivicBacklog("auto")';
                    if (/^!huntFoodDaytime\s*\(\s*\)$/i.test(c)) return '!huntFoodDaytime(6)';
                    if (/^!pruneFloatingTreesAndBlocks\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(\d+)\s*\)$/i.test(c)) {
                        const pfMatch = c.match(/^!pruneFloatingTreesAndBlocks\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(\d+)\s*\)$/i);
                        if (pfMatch && Number(pfMatch[3]) >= 36) return `!pruneFloatingTreesAndBlocks(${pfMatch[1]}, ${pfMatch[2]}, 32)`;
                    }
                    // v87.0: Corrige coordenadas legadas erradas da Praça Central (ex.: 21,64,217 -> 42,64,216)
                    if (/^!buildCivicSpace\s*\(\s*["']plaza["']/i.test(c) && !/42\s*,\s*64\s*,\s*216/.test(c)) {
                        return '!buildCivicSpace("plaza", 42, 64, 216)';
                    }
                    return c;
                };

                const ROLE_ROTATION = {
                    Antigravity: [
                        { title: '[P0] Fechar buracos nas paredes e pilares das 5 casas', cmd: '!cleanRoofAndHoles()' },
                        { title: '[P0] Tapar crateras e buracos ao redor do Sítio Grande', cmd: '!clearVillageDebris("craters")' },
                        { title: '[P0] Executar próxima pendência do Decreto Municipal', cmd: '!executeCivicBacklog("auto")' },
                        { title: '[P0] Limpar terra sobre Estrada Oeste e nivelar passagem', cmd: '!buildPavedRoad(-15, 216, -62, 216, 64)' },
                        { title: 'Fundir ferro e gerar carvão vegetal nas fornalhas', cmd: '!smartSmelt()' },
                        { title: 'Organizar depósitos da guilda', cmd: '!organizeAndDeposit()' },
                    ],
                    Iris: [
                        { title: '[P0] Fechar buracos nas paredes e portas das casas', cmd: '!cleanRoofAndHoles()' },
                        { title: '[P0] Limpar terra sobre Estrada Leste e nivelar passagem', cmd: '!buildPavedRoad(12, 216, 56, 216, 64)' },
                        { title: 'Preparar materiais e água da fonte da Praça', cmd: '!prepareBuildMaterials("plaza")' },
                        { title: 'Fundir ferro e gerar carvão vegetal nas fornalhas', cmd: '!smartSmelt()' },
                        { title: '[P0] Executar próxima pendência do Decreto Municipal', cmd: '!executeCivicBacklog("auto")' },
                        { title: 'Consolidar Mercado Leste', cmd: '!buildCivicSpace("market", 42, 64, 236)' },
                    ],
                    Orion: [
                        { title: '[P0] Tapar todos os buracos no chão da vila (inclui arredores do Sítio)', cmd: '!clearVillageDebris("craters")' },
                        { title: '[P0] Tapar buracos perto da Torre de Vigia, Ravina e Escadaria', cmd: '!clearVillageDebris("watchtower_ravine")' },
                        { title: '[P0] Purgar excesso de tochas, crafting tables e blocos flutuantes', cmd: '!clearVillageDebris("clutter_purge")' },
                        { title: 'Curar terreno e copas flutuantes', cmd: '!healTerrainAndCanopies()' },
                        { title: '[P0] Remover folhas órfãs de árvores sem tronco', cmd: '!pruneFloatingTreesAndBlocks(-5, 220, 32)' },
                    ],
                    Flora: [
                        { title: 'Colher, plantar e fazer pão na horta comunitária', cmd: '!buildCommunityFarm()' },
                        { title: 'Caçar e assar alimentos durante o dia', cmd: '!huntFoodDaytime(6)' },
                        { title: 'Assar alimentos e minérios nas fornalhas', cmd: '!smartSmelt()' },
                        { title: 'Cuidar do rebanho da vila', cmd: '!husbandryAndBreed()' },
                        { title: 'Organizar mantimentos nos baús', cmd: '!organizeAndDeposit()' },
                    ],
                    Atlas: [
                        { title: 'Ir ao Distrito Minerador Off-Site (-115, 64, 165) fora do núcleo protegido', cmd: '!goToCoordinates(-115, 64, 165, 4)' },
                        { title: 'Consolidar Portal da Mina Off-Site (-115, 64, 165)', cmd: '!buildOrganizedMine(-115, 64, 165)' },
                        { title: 'Expedição de mineração de ferro e carvão (Mina Off-Site)', cmd: '!mineResourcesExpedition(12)' },
                        { title: 'Assar minérios nas fornalhas', cmd: '!smartSmelt()' },
                        { title: 'Forjar ferramentas e armaduras da equipe', cmd: '!forgeTeamGear()' },
                        { title: 'Organizar minérios nos baús', cmd: '!organizeAndDeposit()' },
                    ],
                    Vega: [
                        { title: '[P0] Restaurar Reserva Natural da Ravina Norte (blocos feios e flutuantes)', cmd: '!clearVillageDebris("ravine_restore")' },
                        { title: '[P0] Selar túneis de rato e cavidades sob o Sítio Grande', cmd: '!clearVillageDebris("rat_tunnels")' },
                        { title: '[P0] Curar terreno, copas flutuantes e cicatrizes de encostas', cmd: '!healTerrainAndCanopies()' },
                        { title: '[P0] Tapar buracos e crateras no perímetro do Sítio Grande', cmd: '!clearVillageDebris("craters")' },
                        { title: 'Construir Casa Vega no terraço cênico Leste II (anel 3x)', cmd: '!buildVillageHouse(105, 64, 221, "Vega")' },
                        { title: 'Traçar trilha em curva de nível até o Bairro Jardim Leste II', cmd: '!buildPavedRoad(62, 216, 108, 224, 64)' },
                        { title: 'Preparar materiais e compartilhar excedentes com a equipe', cmd: '!prepareBuildMaterials("house")' },
                        { title: 'Organizar depósitos e ferramentas nos baús da guilda', cmd: '!organizeAndDeposit()' },
                    ],
                };

                const lastTurnText = Array.isArray(turns) && turns.length > 0
                    ? String(turns[turns.length - 1]?.content || '')
                    : '';
                const isZeroOp = /deposited 0 items|0 blocos|0 operaç(?:ões|oes)|0 elementos decorativos instalados|0 copas\/blocos flutuantes removidos|colhidas=0 toras,\s*plantadas=0 mudas|sheared=0 sheep[^!]*bred=0|ZERO_WORK_DONE|NO_OP_SECTOR_CLEAN/i.test(lastTurnText);
                const hadConcreteWork = !isZeroOp && /Placed |COMPLETE|Crafted |Successfully crafted|smelted|deposited [1-9]|Collected [1-9]|Pillared/i.test(lastTurnText);
                const sysPromptText = `${String(messages?.[0]?.content || '')}\n${dynamicTail || ''}`;
                const recentTurnsText = Array.isArray(turns) ? turns.slice(-2).map((t) => String(t?.content || '')).join('\n') : '';
                const vitalScanText = `${sysPromptText}\n${recentTurnsText}`;
                const posXYZMatch = sysPromptText.match(/\b(?:POS|Position|Pos|Coords?)\s*[=:]?\s*\(?\s*(?:x\s*[=:]\s*)?(-?\d+)\s*,\s*(?:y\s*[=:]\s*)?(-?\d+)\s*,\s*(?:z\s*[=:]\s*)?(-?\d+)/i);
                const fallbackYMatch = `${sysPromptText}\n${lastTurnText}`.match(/(?:at y=|subsolo \(Y=|pit at y=)\s*(-?\d+)/i);
                const currentX = posXYZMatch ? Number(posXYZMatch[1]) : null;
                const currentY = posXYZMatch ? Number(posXYZMatch[2]) : (fallbackYMatch ? Number(fallbackYMatch[1]) : null);
                const currentZ = posXYZMatch ? Number(posXYZMatch[3]) : null;
                const isSurfaceCitizen = ['Antigravity', 'Iris', 'Orion', 'Flora', 'Vega'].includes(this.agentName);
                // v96.2 / v100.7: Só força subida imediata em Y<=57 (evita 540 loops em Y=60 a céu aberto em -30,60,205!)
                const inProtectedCorePit = Number.isFinite(currentX) && Number.isFinite(currentY) && Number.isFinite(currentZ)
                    && currentY <= 57 && currentX >= -72 && currentX <= 74 && currentZ >= 190 && currentZ <= 252;
                const hpMatchQuick = vitalScanText.match(/\b(?:HP|Health)\s*[=:]\s*(\d+)\s*\/\s*20/i);
                const ownHpEarly = hpMatchQuick ? Number(hpMatchQuick[1]) : null;
                const trappedDeepInDanger = Number.isFinite(currentY) && (
                    inProtectedCorePit
                    || (isSurfaceCitizen && currentY <= 55)
                    || (currentY <= 52 && Number.isFinite(ownHpEarly) && ownHpEarly <= 8)
                );
                const trappedUnderground = (isSurfaceCitizen && Number.isFinite(currentY) && currentY <= 61 && /Unable to reach/i.test(lastTurnText)) || trappedDeepInDanger;
                const needsSurface = /Execute !goToSurface|está no subsolo/i.test(lastTurnText) || trappedUnderground;
                // v91.0: Detecta falta de water_bucket da Praça também nos 2 últimos turnos (evita loop cego após compactação de memória)!
                const needsPlazaWater = /water_bucket\s*\(fonte d'água/i.test(recentTurnsText);
                const bedBlockedAsDay = /NÃO use !goToBed agora/i.test(lastTurnText);
                // v70.0: Quando o DecisionGuard sugere comandos alternativos explícitos (ex: "Execute !buildCivicSpace(...), ...!"), extrai o 1º comando sugerido!
                const dgSuggestMatch = /DecisionGuard/i.test(lastTurnText)
                    ? lastTurnText.match(/Execute\s+(![A-Za-z0-9_]+\([^)]*\))/i)
                    : null;
                // v68.0: Quando uma obra pede explicitamente aproximação (!goToCoordinates), aproxima e guarda a obra para executar logo ao chegar!
                const approachMatch = lastTurnText.match(/(?:aproxime-se|Off-Site|Redirecione)[^!]*(!goToCoordinates\([^)]+\))/i);
                // v66.1: Só aciona escape de rota se NÃO houve progresso concreto E teve 4+ falhas reais de alcance (elimina spam de !moveAway!)
                const isStuckPath = !hadConcreteWork && ((lastTurnText.match(/Unable to reach/gi) || []).length >= 4 || /Chest busy or unreachable/i.test(lastTurnText));
                // v97.1: Detecta cidadão preso na MESMA coordenada (ex.: Vega em 39,64,178) por >=3 turnos seguidos — mesmo sob DG ou HP crítico!
                const posKeyNow = (Number.isFinite(currentX) && Number.isFinite(currentZ)) ? `${Math.round(currentX / 2)},${Math.round(currentZ / 2)}` : '';
                if (posKeyNow && posKeyNow === this._lastPosBucket) {
                    this._samePosTurns = Number(this._samePosTurns || 0) + 1;
                } else {
                    this._lastPosBucket = posKeyNow;
                    this._samePosTurns = 0;
                }
                const stuckSameSpot = this._samePosTurns >= 3 && !hadConcreteWork;
                const isInventoryFull = /Inventory full,\s*no place to deposit|mochila está CHEIA/i.test(lastTurnText);
                const needsPickOrWood = !isInventoryFull && /sem picareta nem madeira|equipBestFromGuildChests/i.test(lastTurnText) && !/already carrying best available gear tier/i.test(lastTurnText);
                // v95.0 / v96.2: Não confunde sonhos antigos nem crepúsculo (t=12000..12541) com noite real (>=12550)!
                const bedBlockedAsDayEarly = /NÃO use !goToBed agora/i.test(lastTurnText);
                const isNightBlocked = !bedBlockedAsDayEarly && /Time:\s*Night|currently nighttime|staying safely indoors|t=(?:125[5-9]\d|12[6-9]\d{2}|1[3-9]\d{3}|2[0-3]\d{3})/i.test(`${sysPromptText}\n${lastTurnText}`);
                const huntCameUpEmpty = /hunted 0 animal\(s\)/i.test(recentTurnsText);
                const hpMatch = vitalScanText.match(/\b(?:HP|Health)\s*[=:]\s*(\d+)\s*\/\s*20/i);
                const ownHp = hpMatch ? Number(hpMatch[1]) : null;
                const criticalHp = Number.isFinite(ownHp) && ownHp <= 8;
                const foodMatch = vitalScanText.match(/\b(?:Food|Hunger|Fome)\s*[=:]\s*(\d+)\s*\/\s*20/i);
                const ownFood = foodMatch ? Number(foodMatch[1]) : null;
                const criticalFood = Number.isFinite(ownFood) && ownFood <= 8;
                const wasBlockedOrFailed = /DecisionGuard blocked|ZERO_WORK_DONE|NO_OP_SECTOR_CLEAN|0 copas\/blocos flutuantes removidos|0 elementos decorativos instalados|0 blocos\/elementos construídos|colhidas=0 toras,\s*plantadas=0 mudas|You do not have any|failed|requires \d+ args|hallucinated command|got:\s*undefined|tempo limite/i.test(lastTurnText);
                const coalCrisisActive = /carvao_combustivel_baixo|carvão=0|coal=0/i.test(sysPromptText) && this.agentName === 'Atlas';

                let cmd = sanitizeReflexCmd(picked?.cmd || '');
                let title = String(picked?.title || 'obra prioritária').slice(0, 80);

                this._reflexIdx = Number(this._reflexIdx || 0);
                this._lastReflexCmd = String(this._lastReflexCmd || '');
                this._recentReflexCmds = Array.isArray(this._recentReflexCmds) ? this._recentReflexCmds : [];
                this._sameReflexCount = Number(this._sameReflexCount || 0);
                this._pendingBuildAfterApproach = this._pendingBuildAfterApproach || null;
                // v69.0 (EO-02 — Adaptação Dirigida pela Dissipação de Jeremy England):
                // Pontua o rendimento negentrópico real de cada comando para favorecer ações que realmente criam ordem!
                this._cmdYield = this._cmdYield || {};
                if (this._lastReflexCmd) {
                    const prevScore = Number(this._cmdYield[this._lastReflexCmd] || 0);
                    if (hadConcreteWork) {
                        this._cmdYield[this._lastReflexCmd] = Math.min(10, prevScore + 2);
                    } else if (wasBlockedOrFailed || isStuckPath) {
                        this._cmdYield[this._lastReflexCmd] = Math.max(-6, prevScore - 2);
                    }
                }

                // v74.0 / v96.5: Captura TANTO bloqueios oscilatórios quanto bloqueios por repetição exata (ex.: Vega em !equipBestFromGuildChests)!
                const dgBlockedBaseCmds = new Set(
                    [...vitalScanText.matchAll(/DecisionGuard blocked (?:oscillatory loop on )?(![A-Za-z0-9_]+)/gi)].map((m) => m[1])
                );
                const dgCandidate = dgSuggestMatch && dgSuggestMatch[1] ? sanitizeReflexCmd(dgSuggestMatch[1]) : '';
                const dgAllowed = Boolean(
                    dgCandidate
                    && dgCandidate !== this._lastReflexCmd
                    && !this._recentReflexCmds.slice(-2).includes(dgCandidate)
                    && !dgBlockedBaseCmds.has(dgCandidate.split('(')[0])
                    && Number(this._cmdYield[dgCandidate] || 0) > -2
                );

                // v100.0: Prioridade máxima para Missão PIX de Apoiador (após segurança vital)!
                const pixDirectiveMatch = lastTurnText.match(/\[MISSÃO PIX APOIADOR\s+(PIX-\d+)[^\]]*\][^!]*?(![A-Za-z0-9_]+\([^)]*\))/i);
                const pixDirectiveCmd = pixDirectiveMatch && pixDirectiveMatch[2] ? sanitizeReflexCmd(pixDirectiveMatch[2]) : '';

                if (needsSurface) {
                    const repeatedSurface = Array.isArray(this._recentReflexCmds)
                        && this._recentReflexCmds.slice(-2).length === 2
                        && this._recentReflexCmds.slice(-2).every((c) => c === '!goToSurface()');
                    if (repeatedSurface) {
                        cmd = '!goToCoordinates(-5, 64, 215, 4)';
                        title = 'Evitando loop de !goToSurface — retornando pela porta segura do Sítio Grande';
                    } else {
                        cmd = '!goToSurface()';
                        title = 'Subindo do subsolo para a superfície para retomar obras da vila';
                    }
                } else if (criticalHp || criticalFood) {
                    // v87.0 (EO-04 Protocolo Ético): Preservação da vida em HP/Fome críticos (<=8/20) sem deadlock no crepúsculo (t=11500..12542)!
                    // v89.0: Só tenta !consume se o item REALMENTE constar com quantidade >= 1 na linha de inventário (elimina 213 loops de "You do not have any bread"!).
                    const invLineMatch = sysPromptText.match(/(?:INV|Inventory|Inventário)[^\n]*/i);
                    const invText = invLineMatch ? invLineMatch[0] : '';
                    const consumeBlocked = /You do not have any|DecisionGuard blocked[^!]*!consume/i.test(lastTurnText);
                    const foodNames = 'cooked_beef|cooked_porkchop|cooked_mutton|cooked_chicken|baked_potato|bread|cooked_salmon|cooked_cod|apple|carrot';
                    const edibleQtyAfter = invText.match(new RegExp(`\\b(${foodNames})\\s*[:=x(]\\s*([1-9]\\d*)`, 'i'));
                    const edibleQtyBefore = !edibleQtyAfter ? invText.match(new RegExp(`([1-9]\\d*)\\s*x?\\s+(${foodNames})\\b`, 'i')) : null;
                    const edibleItem = edibleQtyAfter ? edibleQtyAfter[1] : (edibleQtyBefore ? edibleQtyBefore[2] : '');
                    const vitalTag = criticalHp ? `HP crítico (${ownHp}/20)` : `Fome crítica (${ownFood}/20)`;
                    const chestEmptyOrTimeout = /already carrying best available gear tier|ActionWatchdogTimeout/i.test(lastTurnText);
                    if (edibleItem && !consumeBlocked && this._lastReflexCmd !== `!consume("${edibleItem}")`) {
                        cmd = `!consume("${edibleItem}")`;
                        title = `${vitalTag}: consumindo ${edibleItem} do inventário para regenerar imediatamente`;
                    } else if (Number.isFinite(currentY) && currentY <= 52) {
                        // v100.4: Em Y<=52 (ex.: Iris em 4,1,196 dentro d'água!), subir à superfície SEMPRE vem antes de baú/cama/fornalha!
                        cmd = '!goToSurface()';
                        title = `${vitalTag}: preso em profundidade Y=${currentY} — subindo à superfície para comer/dormir com segurança`;
                    } else if ((isStuckPath || stuckSameSpot) && !this._recentReflexCmds.slice(-1).includes('!moveAway(10)')) {
                        // v96.4 / v97.2: Escapa em 4 direções (Oeste, Norte, Leste, moveAway) quando preso em bolsão — nunca insiste só para o Sul bloqueado!
                        this._escapeDirIdx = Number(this._escapeDirIdx || 0) + 1;
                        const escSeq = [
                            '!moveAway(10)',
                            '!goToSurface()',
                            '!goToCoordinates(20, 64, 178, 4)',
                            '!goToCoordinates(39, 64, 160, 4)',
                            '!goToCoordinates(60, 64, 180, 4)',
                            '!clearVillageDebris("craters")',
                        ];
                        cmd = escSeq[(this._escapeDirIdx - 1) % escSeq.length];
                        this._samePosTurns = Math.min(this._samePosTurns, 1);
                        title = `${vitalTag}: parado/preso no mesmo ponto — testando rota lateral alternativa para alcançar comida/vila`;
                    } else if (criticalHp && isNightBlocked && !bedBlockedAsDay && this._lastReflexCmd !== '!goToBed()') {
                        cmd = '!goToBed()';
                        title = `${vitalTag} à noite: recolher-se na cama para sobreviver e recuperar vida`;
                    } else if (!chestEmptyOrTimeout && !this._recentReflexCmds.slice(-2).includes('!equipBestFromGuildChests()') && !dgBlockedBaseCmds.has('!equipBestFromGuildChests')) {
                        cmd = '!equipBestFromGuildChests()';
                        title = `${vitalTag}: reabastecer comida, escudo e armadura nos baús do Sítio Grande`;
                    } else {
                        // Rotação produtiva segura para gerar pão/comida assada mesmo durante o crepúsculo!
                        this._vitalAltIdx = Number(this._vitalAltIdx || 0) + 1;
                        const vitalPool = isNightBlocked
                            ? [
                                { cmd: '!goToBed()', title: `${vitalTag}: recolher-se na cama para descanso seguro` },
                                { cmd: '!smartSmelt()', title: `${vitalTag}: assar alimentos disponíveis nas fornalhas internas` },
                                { cmd: '!buildCommunityFarm()', title: `${vitalTag}: colher trigo e fazer pão na horta próxima` },
                                { cmd: '!organizeAndDeposit()', title: `${vitalTag}: esvaziar mochila e reorganizar suprimentos em segurança` },
                            ]
                            : [
                                { cmd: '!buildCommunityFarm()', title: `${vitalTag}: colher trigo e fazer pão imediatamente` },
                                { cmd: '!huntFoodDaytime(6)', title: `${vitalTag}: buscar comida fresca e assar pão/carne` },
                                { cmd: '!smartSmelt()', title: `${vitalTag}: assar alimentos disponíveis nas fornalhas` },
                                { cmd: '!husbandryAndBreed()', title: `${vitalTag}: cuidar do rebanho próximo para gerar alimento sustentável` },
                            ];
                        const vitalFiltered = vitalPool.filter((v) => !dgBlockedBaseCmds.has(v.cmd.split('(')[0]) && !(huntCameUpEmpty && v.cmd.startsWith('!huntFoodDaytime')));
                        if (vitalFiltered.length > 0) {
                            const vPick = vitalFiltered[(this._vitalAltIdx - 1) % vitalFiltered.length];
                            cmd = vPick.cmd;
                            title = vPick.title;
                        } else {
                            // v96.4: Quando toda a lista vital está bloqueada pelo DG, recua fisicamente em vez de repetir bloqueios!
                            cmd = '!moveAway(8)';
                            title = `${vitalTag}: todas as rotas vitais bloqueadas — deslocando-se para destravar caminho`;
                        }
                    }
                } else if (pixDirectiveCmd && !dgBlockedBaseCmds.has(pixDirectiveCmd.split('(')[0])) {
                    cmd = pixDirectiveCmd;
                    title = `Executando missão PIX prioritária ${pixDirectiveMatch[1]} do apoiador`;
                } else if (isInventoryFull) {
                    // v92.0 / v94.0: Se !organizeAndDeposit já tentou e depositou 0 itens, GASTA blocos tapando buracos/pavimentando em vez de loopar com mineração!
                    const depositJustFailed = /deposited 0 items|ZERO_WORK_DONE/i.test(recentTurnsText);
                    if (depositJustFailed || this._lastReflexCmd === '!organizeAndDeposit()') {
                        cmd = (this._reflexIdx % 2 === 0) ? '!clearVillageDebris("craters")' : '!buildPavedRoad(12, 216, 56, 216, 64)';
                        this._reflexIdx += 1;
                        title = 'Baús sem espaço livre: usando blocos da mochila para tapar crateras/pavimentar estradas e abrir espaço';
                    } else {
                        cmd = '!organizeAndDeposit()';
                        title = 'Mochila cheia: esvaziando excedentes nos baús da guilda antes de coletar madeira/picareta';
                    }
                } else if (needsPickOrWood) {
                    // v73.0: Prioridade sobre dgSuggestMatch para alternar baú -> viveiro -> oak_log sem ficar preso no baú!
                    this._equipRetryCount = Number(this._equipRetryCount || 0) + 1;
                    const pickSeqAll = ['!equipBestFromGuildChests()', '!tendTreeFarm("auto")', '!collectBlocks("oak_log", 6)'];
                    const pickSeq = pickSeqAll.filter((c) => !dgBlockedBaseCmds.has(c.split('(')[0]));
                    const pickPool = pickSeq.length > 0 ? pickSeq : pickSeqAll;
                    cmd = pickPool[(this._equipRetryCount - 1) % pickPool.length];
                    title = 'Reabastecendo madeira e picareta nos baús/viveiro antes de minerar';
                } else if (coalCrisisActive && wasBlockedOrFailed && !this._recentReflexCmds.slice(-2).includes('!smartSmelt()') && Number(this._cmdYield['!smartSmelt()'] || 0) > -2) {
                    // v74.0: Autocatalisador de carvão vegetal — converte toras excedentes em charcoal na fornalha de superfície quando falta carvão!
                    cmd = '!smartSmelt()';
                    title = 'Produzindo carvão vegetal (charcoal) a partir de toras na fornalha da superfície';
                } else if (bedBlockedAsDay) {
                    // v91.0: Quando o DecisionGuard informa que ainda é dia (< 12542), pivota imediatamente para tarefa útil sem repetir !goToBed!
                    this._dayBedPivotIdx = Number(this._dayBedPivotIdx || 0) + 1;
                    const pivotSeq = [
                        { cmd: '!smartSmelt()', title: 'Ainda é dia: fundindo minérios/alimentos e gerando carvão vegetal até o anoitecer' },
                        { cmd: '!buildCommunityFarm()', title: 'Ainda é dia: colhendo trigo e produzindo pão na horta comunitária' },
                        { cmd: '!organizeAndDeposit()', title: 'Ainda é dia: organizando depósitos da guilda antes da noite' },
                    ];
                    const pPick = pivotSeq[(this._dayBedPivotIdx - 1) % pivotSeq.length];
                    cmd = pPick.cmd;
                    title = pPick.title;
                } else if (needsPlazaWater && !this._recentReflexCmds.slice(-4).includes('!prepareBuildMaterials("plaza")')) {
                    // v88.0 / v91.0: A Praça Central está quase 10/10 — busca water_bucket/ferro antes de insistir em !buildCivicSpace!
                    const noIronForBucket = /\biron_ingot\s*[:=]\s*0\b|ferro_insuficiente/i.test(sysPromptText);
                    if (noIronForBucket && this.agentName !== 'Flora') {
                        cmd = '!smartSmelt()';
                        title = 'Fundindo ferro/carvão para forjar balde e concluir a Fonte da Praça Central';
                    } else {
                        cmd = '!prepareBuildMaterials("plaza")';
                        title = 'Buscando/enchendo balde de água no Rio Sul para concluir a Fonte da Praça Central';
                    }
                } else if (
                    /\[AntiDestructionGuard\] BLOQUEADO !mineResourcesExpedition/i.test(lastTurnText)
                    || (cmd.startsWith('!mineResourcesExpedition') && Number.isFinite(currentX) && Number.isFinite(currentZ) && currentX >= -75 && currentX <= 75 && currentZ >= 188 && currentZ <= 255)
                ) {
                    // v100.6: Quebra ping-pong (-115,64,165 <-> !mineResourcesExpedition)!
                    // Só envia para a Mina Externa se não estiver já em loop oscilatório nem recém-vindo de lá.
                    const recentlyAtMine = this._recentReflexCmds.slice(-2).some((c) => c.includes('-115, 64, 165'));
                    const mineOscillating = /DecisionGuard blocked oscillatory loop on !mineResourcesExpedition/i.test(lastTurnText);
                    if (!recentlyAtMine && !mineOscillating) {
                        cmd = '!goToCoordinates(-115, 64, 165, 4)';
                        title = 'Redirecionando mineração para a Mina Externa Off-Site (-115, 64, 165)';
                    } else {
                        cmd = !dgBlockedBaseCmds.has('!smartSmelt') ? '!smartSmelt()' : '!buildCommunityFarm()';
                        title = 'Mina sem alcance agora — fundindo batatas/minérios ou colhendo na horta';
                    }
                } else if (dgAllowed) {
                    cmd = dgCandidate;
                    title = 'Seguindo alternativa concreta recomendada pelo DecisionGuard';
                } else if (approachMatch && approachMatch[1] && this._lastReflexCmd !== approachMatch[1]) {
                    this._pendingBuildAfterApproach = { cmd: this._lastReflexCmd || cmd, title };
                    // v93.0: Usa raio 4 ao se aproximar de obras distantes (evita 21x Unable to reach 42,64,212!)
                    cmd = approachMatch[1].replace(/,\s*2\s*\)$/, ', 4)');
                    title = 'Aproximando-se do canteiro de obra para concluir construção';
                } else if (this._pendingBuildAfterApproach && this._lastReflexCmd.startsWith('!goToCoordinates') && !isStuckPath) {
                    cmd = this._pendingBuildAfterApproach.cmd;
                    title = `Chegou ao canteiro — retomando: ${this._pendingBuildAfterApproach.title}`;
                    this._pendingBuildAfterApproach = null;
                } else if (isStuckPath) {
                    this._pendingBuildAfterApproach = null;
                    cmd = '!goToCoordinates(-4, 64, 212, 3)';
                    title = 'Retornando ao pátio central do Sítio Grande para retomar obras';
                } else if (isNightBlocked && /(huntFoodDaytime|healTerrainAndCanopies|pruneFloatingTreesAndBlocks|buildCivicSpace|buildGrandLibrary|buildVillageHouse|clearVillageDebris|mineResourcesExpedition)/i.test(cmd)) {
                    // v76.0: Proteção noturna universal — todos os 6 cidadãos priorizam cama (Sonho REM e pular a noite) e tarefas internas seguras!
                    this._nightAltIdx = Number(this._nightAltIdx || 0) + 1;
                    const nightSeq = this.agentName === 'Flora'
                        ? [
                            { cmd: '!goToBed()', title: 'Noite ativa: recolher-se na cama para descanso e Sonho REM' },
                            { cmd: '!buildCommunityFarm()', title: 'Noite ativa: cuidar da horta e fazer pão comunitário' },
                            { cmd: '!organizeAndDeposit()', title: 'Noite ativa: organizar mantimentos nos baús comunitários' },
                        ]
                        : [
                            { cmd: '!goToBed()', title: 'Noite ativa: recolher-se na cama para descanso e Sonho REM' },
                            { cmd: '!organizeAndDeposit()', title: 'Noite ativa: organizar estoque nos baús comunitários em segurança' },
                            { cmd: '!smartSmelt()', title: 'Noite ativa: fundir minérios e produzir carvão vegetal nas fornalhas internas' },
                        ];
                    const nPick = nightSeq[(this._nightAltIdx - 1) % nightSeq.length];
                    cmd = nPick.cmd;
                    title = nPick.title;
                } else if (huntCameUpEmpty && cmd.startsWith('!huntFoodDaytime') && !dgBlockedBaseCmds.has('!buildCommunityFarm')) {
                    // v96.3: Após caça voltar com 0 animais, pivota imediatamente para horta/rebanho em vez de queimar turnos!
                    cmd = '!buildCommunityFarm()';
                    title = 'Sem animais próximos na caça: produzindo trigo e pão na horta comunitária';
                } else if (!cmd || wasBlockedOrFailed || (cmd === this._lastReflexCmd && this._sameReflexCount >= 1)) {
                    const rot = ROLE_ROTATION[this.agentName] || ROLE_ROTATION.Antigravity;
                    // v69.0 / v96.3: Ordena candidatos pela eficiência negentrópica observada (sem repetir último comando nem comandos bloqueados pelo DG!)
                    const candidates = rot.filter((r) => r.cmd !== this._lastReflexCmd && !dgBlockedBaseCmds.has(r.cmd.split('(')[0]));
                    const pool = candidates.length ? candidates : rot;
                    const ranked = [...pool].sort((a, b) => Number(this._cmdYield[b.cmd] || 0) - Number(this._cmdYield[a.cmd] || 0));
                    // 70% escolhe a ação de maior rendimento negentrópico, 30% explora a próxima da rotação para manter variedade
                    const useBest = (this._reflexIdx % 3) !== 2;
                    const chosen = useBest ? ranked[0] : pool[this._reflexIdx % pool.length];
                    this._reflexIdx += 1;
                    cmd = chosen.cmd;
                    title = chosen.title;
                }

                if (cmd === this._lastReflexCmd) {
                    this._sameReflexCount += 1;
                } else {
                    this._lastReflexCmd = cmd;
                    this._sameReflexCount = 1;
                }
                this._recentReflexCmds = [...this._recentReflexCmds.slice(-3), cmd];

                await new Promise((r) => setTimeout(r, 2200));
                logUsage({
                    ts: Date.now(),
                    agent: this.agentName,
                    route: 'reflex_backlog_offline',
                    model: 'local/mayor-backlog-reflex',
                    status: 200,
                    cost_usd: 0,
                });
                return `Seguindo o Sprint do Prefeito em modo autônomo: ${title}. ${cmd}`;
            } catch {
                return null;
            }
        };

        // v79.0 / v96.0: Rota prioritária Anthropic Direta (Opus 5.5 p/ Antigravity & Iris; Sonnet 5.5 p/ Orion, Flora, Atlas & Vega)
        // com Prompt Caching nativo, pacing recalibrado p/ 6 agentes e teto rígido de $3.20/dia ($96/mês <= $100/mês)!
        // v80.0: Guarda Vital Instantânea ($0.00) — em HP crítico (<=8/20), age imediatamente via Reflex (comer/cama/baú) sem gastar LLM!
        const anthropicKey = _resolveAnthropicApiKey();
        if (anthropicKey && this.agentName && !isMemoryPrompt) {
            const sysTxtCheck = `${String(messages?.[0]?.content || '')}\n${dynamicTail || ''}`;
            const lastTxtCheck = Array.isArray(turns) && turns.length > 0 ? String(turns[turns.length - 1]?.content || '') : '';
            const hpQuick = `${sysTxtCheck}\n${lastTxtCheck}`.match(/\b(?:HP|Health)\s*[=:]\s*(\d+)\s*\/\s*20/i);
            const hpValQuick = hpQuick ? Number(hpQuick[1]) : null;
            const foodQuick = `${sysTxtCheck}\n${lastTxtCheck}`.match(/\b(?:Food|Hunger|Fome)\s*[=:]\s*(\d+)\s*\/\s*20/i);
            const foodValQuick = foodQuick ? Number(foodQuick[1]) : null;
            if ((Number.isFinite(hpValQuick) && hpValQuick <= 8) || (Number.isFinite(foodValQuick) && foodValQuick <= 8)) {
                const rescueReflex = await buildReflexResponse();
                if (rescueReflex) return rescueReflex;
            }
            const spend = _readAnthropicSpend();
            const { model: anthModel, tier: anthTier, minIntervalMs } = _selectAnthropicModel(this.agentName);
            const nowMs = Date.now();
            const isPatronOrHuman = /MISSÃO PIX APOIADOR|ORDEM DIRETA DO HUMANO/i.test(lastTxtCheck);
            const withinBudget = spend.day_usd < ANTHROPIC_DAILY_BUDGET_USD && spend.month_usd < ANTHROPIC_MONTHLY_BUDGET_USD;
            const cooldownOk = !this._anthropicCooldownUntil || nowMs >= this._anthropicCooldownUntil;
            const persistedLastMs = Number(spend.last_call_by_agent?.[this.agentName] || 0);
            const effectiveLastMs = Math.max(Number(this._lastAnthropicCallMs || 0), persistedLastMs);
            const pacingOk = !effectiveLastMs || (nowMs - effectiveLastMs) >= minIntervalMs;

            if (withinBudget && cooldownOk && (pacingOk || isPatronOrHuman)) {
                try {
                    const t0Anth = Date.now();
                    console.log(`Awaiting anthropic api response (${anthModel} [${anthTier}] · day=$${spend.day_usd.toFixed(3)}/$${ANTHROPIC_DAILY_BUDGET_USD.toFixed(2)})...`);
                    const anthRes = await callAnthropicDirect(anthropicKey, this.agentName, messages, stop_seq);
                    this._lastAnthropicCallMs = Date.now();
                    const updatedSpend = _recordAnthropicSpend(anthRes.costUsd, this.agentName, this._lastAnthropicCallMs);
                    logUsage({
                        ts: Date.now(),
                        agent: this.agentName,
                        route: `anthropic_${anthTier}_cached`,
                        model: `anthropic/${anthRes.model}`,
                        status: 200,
                        latency_ms: Date.now() - t0Anth,
                        input_tokens: anthRes.usage?.input_tokens || 0,
                        cache_read_tokens: anthRes.usage?.cache_read_input_tokens || 0,
                        cache_write_tokens: anthRes.usage?.cache_creation_input_tokens || 0,
                        output_tokens: anthRes.usage?.output_tokens || 0,
                        cost_usd: Number(anthRes.costUsd.toFixed(6)),
                        day_usd: updatedSpend?.day_usd ?? spend.day_usd,
                    });
                    if (anthRes.text) {
                        const cleanAnth = sanitizeLocalModelResponse(stripReasoningBlocks(anthRes.text), stop_seq);
                        if (cleanAnth) return cleanAnth;
                    }
                } catch (anthErr) {
                    const st = Number(anthErr?.status || 0);
                    console.error(`[Anthropic ${anthModel}] error (${st}): ${String(anthErr?.message || anthErr).slice(0, 180)}`);
                    if (st === 429 || st === 529 || st === 402 || st === 401) {
                        this._anthropicCooldownUntil = Date.now() + (st === 401 || st === 402 ? 300000 : 60000);
                    }
                }
            } else if (!withinBudget) {
                if (!this._lastBudgetLogMs || (nowMs - this._lastBudgetLogMs) > 300000) {
                    this._lastBudgetLogMs = nowMs;
                    console.log(`[Anthropic BudgetGuard] Teto diário ($${spend.day_usd.toFixed(2)}/$${ANTHROPIC_DAILY_BUDGET_USD.toFixed(2)}) ou mensal atingido — usando Reflex $0.00 até 00:00 UTC!`);
                }
            }
            // Entre chamadas (pacing) ou fora do teto, mantém o agente trabalhando sem pausa via Reflex $0.00!
            const fastReflexAnth = await buildReflexResponse();
            if (fastReflexAnth) return fastReflexAnth;
        }

        // v58.1: Circuit-breaker de cota — evita 8s de retries 402/429 em cada turno enquanto OpenRouter está sem saldo/limite diário
        if (this._quotaCooldownUntil && Date.now() < this._quotaCooldownUntil && this.agentName && !isMemoryPrompt) {
            const fastReflex = await buildReflexResponse();
            if (fastReflex) return fastReflex;
        }

        const buildPack = (modelId, relaxed = false) => {
            const idLower = String(modelId || '').toLowerCase();
            // V10.1 Explicit Prompt Caching: Gemini 4 e Claude no OpenRouter atingem 65-95% off com cache_control ephemeral!
            const useExplicitCache = adaptiveMode && !isMemoryPrompt && isOpenRouterHost
                && (idLower.includes('gemini-4-') || idLower.includes('claude-'))
                && Array.isArray(messages) && messages.length > 0 && messages[0].role === 'system'
                && typeof messages[0].content === 'string';
            const packMessages = useExplicitCache
                ? [
                    { role: 'system', content: [{ type: 'text', text: messages[0].content, cache_control: { type: 'ephemeral' } }] },
                    ...messages.slice(1),
                ]
                : messages;
            const p = {
                model: modelId,
                messages: packMessages,
                max_tokens: resolveModelMaxTokens(modelId, maxTokens, adaptiveMode),
            };
            if (adaptiveMode && !isMemoryPrompt && typeof dynamicTemp === 'number') {
                p.temperature = dynamicTemp;
            }
            if (isOpenRouterHost) {
                p.usage = { include: true };
                if (adaptiveMode) {
                    p.provider = buildProviderRouting(modelId, relaxed);
                }
            }
            if (adaptiveMode) {
                const reasCfg = buildReasoningConfig(modelId);
                if (reasCfg) p.reasoning = reasCfg;
            }
            if (stop_seq && supportsStopSequence(modelId)) {
                p.stop = stop_seq;
            }
            return p;
        };

        const pack = buildPack(selectedModel, false);

        let res = null;
        const started = Date.now();
        let activeModel = selectedModel;
        try {
            console.log(`Awaiting openrouter api response (${activeModel} [${routeTag}])...`);
            let completion;
            try {
                completion = await this._callModelWithRetry(pack, usedOpportunisticFree ? 1 : (adaptiveMode ? 4 : 2));
                if (usedOpportunisticFree) _freeRouterState.stats.free_ok += 1;
            } catch (primaryErr) {
                if (usedOpportunisticFree) {
                    markFreeModelFailure(selectedModel, 90000);
                    console.warn(`[OpenRouter/FreePool] ${selectedModel} indisponível (${primaryErr?.status || primaryErr?.message}); failover imediato p/ ${primaryModel}...`);
                    activeModel = primaryModel;
                    routeTag = 'free_to_deepseek_rescue';
                    try {
                        completion = await this._callModelWithRetry(buildPack(primaryModel, false), 2);
                    } catch (dsErr) {
                        primaryErr = dsErr;
                    }
                }
                // Se `max_price` não achar provedor momentaneamente, tenta sem teto antes do fallback de modelo
                if (!completion && pack.provider?.max_price && [400, 404, 429, 502, 503].includes(Number(primaryErr?.status || 0))) {
                    const relaxedPack = buildPack(activeModel, true);
                    try {
                        completion = await this._callModelWithRetry(relaxedPack, 2);
                    } catch (relaxedErr) {
                        primaryErr = relaxedErr;
                    }
                }
                // Se fast-flash (Qwen4-35B-A3B) falhar, escala imediatamente para o primaryModel (Ultra)
                if (!completion && dualDecision?.useFast && selectedModel !== primaryModel) {
                    console.warn(`[OpenRouter/DualFlash] Fast model ${selectedModel} failed (${primaryErr?.status || primaryErr?.message}); escalating to ${primaryModel}...`);
                    activeModel = primaryModel;
                    routeTag = 'ultra_recovery';
                    try {
                        completion = await this._callModelWithRetry(buildPack(primaryModel, false), 2);
                    } catch (escErr) {
                        primaryErr = escErr;
                    }
                }
                // V27.0 Fallback resiliente verificado ao vivo: DeepSeek 1017 ($0.25/M out) -> Qwen4-35B ($0.14/M out) -> Nemotron 3.5 Free -> OpenRouter Free
                const fallbackChain = [...new Set([
                    primaryModel,
                    'deepseek/deepseek-v4.1-flash-1017',
                    'qwen/qwen4-35b-a3b',
                    'nvidia/nemotron-3.5-lightning:free',
                    'openrouter/free',
                    this.dualFlashModel,
                    fallbackModel,
                ].filter((m) => m && m !== activeModel))];
                for (const fb of fallbackChain) {
                    if (completion) break;
                    if (adaptiveMode && (isRetryableStatus(primaryErr) || [400, 402, 404].includes(Number(primaryErr?.status || 0)))) {
                        console.warn(`[OpenRouter/API] Model ${activeModel} unavailable (${primaryErr?.status || primaryErr?.message}); trying fallback ${fb}...`);
                        activeModel = fb;
                        routeTag = 'fallback';
                        try {
                            completion = await this._callModelWithRetry(buildPack(fb, true), 2);
                        } catch (fbErr) {
                            primaryErr = fbErr;
                        }
                    }
                }
                if (!completion) {
                    throw primaryErr;
                }
            }

            // Guarda anti-truncamento de reasoning: se o modelo Ultra consumiu todo o max_tokens pensando e devolveu content vazio,
            // aciona o Fast-Flash (Qwen4-35B-A3B) ou fallback imediatamente em vez de abortar o turno!
            if (adaptiveMode && completion?.choices?.[0]) {
                const c0 = completion.choices[0];
                if (c0.finish_reason === 'length' && !String(c0.message?.content ?? '').trim()) {
                    const rescueModel = (this.dualFlashModel && this.dualFlashModel !== activeModel)
                        ? this.dualFlashModel
                        : (fallbackModel && fallbackModel !== activeModel ? fallbackModel : null);
                    if (rescueModel) {
                        console.warn(`[OpenRouter/Hybrid] ${activeModel} returned empty content (reasoning length limit); rescuing turn with ${rescueModel}...`);
                        activeModel = rescueModel;
                        routeTag = 'length_rescue';
                        completion = await this._callModelWithRetry(buildPack(rescueModel, true), 2);
                    }
                }
            }

            // V27.0 Garantia 100% de Comando em Turnos :free: se o modelo :free respondeu prosa pura sem `!comando`,
            // resgata na hora com o Hemisfério Racional DeepSeek Flash para nunca desperdiçar turno!
            if (adaptiveMode && !isMemoryPrompt && usedOpportunisticFree && activeModel === selectedModel && completion?.choices?.[0]) {
                const txtCheck = String(completion.choices[0]?.message?.content ?? '');
                if (!/![a-zA-Z]{3,}/.test(txtCheck)) {
                    activeModel = primaryModel;
                    routeTag = 'free_no_cmd_rational_rescue';
                    completion = await this._callModelWithRetry(buildPack(primaryModel, false), 2);
                }
            }

            if (!completion?.choices?.[0]) {
                console.error('No completion or choices returned:', completion);
                logUsage({ ts: started, agent: this.agentName || null, model: activeModel, route: routeTag, error: 'no_choices' });
                return 'No response received.';
            }
            const choice = completion.choices[0];
            const rawContent = choice.message?.content ?? '';
            if (choice.finish_reason === 'length' && (!adaptiveMode || !String(rawContent).trim())) {
                throw new Error('Context length exceeded');
            }
            const usage = completion.usage || {};
            const cachedTokens = usage.prompt_tokens_details?.cached_tokens ?? usage.cached_tokens ?? 0;
            const costUsd = usage.cost ?? usage.total_cost ?? null;
            logUsage({
                ts: started,
                agent: this.agentName || null,
                kind: isMemoryPrompt ? 'memory' : 'turn',
                route: routeTag,
                elapsed_ms: Date.now() - started,
                model: activeModel,
                provider: completion.provider ?? null,
                prompt_tokens: usage.prompt_tokens ?? null,
                cached_tokens: cachedTokens,
                completion_tokens: usage.completion_tokens ?? null,
                total_tokens: usage.total_tokens ?? null,
                cost_usd: costUsd,
                finish_reason: choice.finish_reason ?? null,
            });
            console.log('Received.');
            if (adaptiveMode) {
                if (isMemoryPrompt) {
                    res = stripReasoningBlocks(rawContent);
                } else {
                    const { cleanText, thought } = sanitizeLocalModelResponse(rawContent);
                    if (thought && typeof this.onThought === 'function') {
                        try { this.onThought(thought); } catch {}
                    }
                    res = cleanText || stripReasoningBlocks(rawContent);
                }
            } else {
                res = rawContent;
            }
        } catch (err) {
            const errStatus = Number(err?.status ?? err?.code ?? 0);
            const errMsg = String(err && err.message ? err.message : err);
            console.error('Error while awaiting response:', errStatus || '', errMsg);
            logUsage({
                ts: Date.now(),
                agent: this.agentName || null,
                route: routeTag,
                model: activeModel,
                status: errStatus || null,
                error: errMsg.slice(0, 300),
            });

            // v48.0 / v58.1: Reflexo Autônomo do Backlog quando OpenRouter esgota crédito (402) ou limite diário free (429)!
            const isQuotaOrCredit = errStatus === 402 || errStatus === 429 || /\b(402|429|rate limit|credits|insufficient)\b/i.test(errMsg);
            if (isQuotaOrCredit && this.agentName) {
                this._quotaCooldownUntil = Date.now() + 180_000;
                const reflexRes = await buildReflexResponse();
                if (reflexRes) return reflexRes;
            }
            res = 'My brain disconnected, try again.';
        }
        return res;
    }

    setDualFlashModel(modelName) {
        const clean = String(modelName || '').replace(/^openrouter\//i, '').trim();
        this.dualFlashModel = clean || null;
    }

    async sendVisionRequest(messages, systemMessage, imageBuffer) {
        const imageMessages = [...messages];
        imageMessages.push({
            role: 'user',
            content: [
                { type: 'text', text: systemMessage },
                {
                    type: 'image_url',
                    image_url: {
                        url: `data:image/jpeg;base64,${imageBuffer.toString('base64')}`,
                    },
                },
            ],
        });

        return this.sendRequest(imageMessages, systemMessage);
    }

    attachAgentContext(agentName, onThought, bicameralBrain = null) {
        this.agentName = agentName;
        this.onThought = typeof onThought === 'function' ? onThought : null;
        this.bicameralBrain = bicameralBrain || null;
    }

    /**
     * V27.0 Hemisfério Criativo & Gerador de Sonhos REM 100% Free-First ($0.00/M):
     * Usa prioritariamente os modelos `:free` verificados (incluindo DeepSeek `:free` se ativo,
     * Nemotron 3 Ultra 550B `:free` e Nemotron 3.5 Lightning `:free`), com failover limpo para DeepSeek 1017.
     */
    async generateFreeCreativeText(prompt) {
        const isOpenRouterHost = String(this.baseURL || '').includes('openrouter.ai');
        if (!isOpenRouterHost) return null;
        await refreshOpenRouterFreeCatalogIfNeeded(this.baseURL).catch(() => {});

        const freeCandidates = [
            selectHealthyFreeModel({ preferUltraCreative: true, maxRpm: 10 }),
            'nvidia/nemotron-3.5-lightning:free',
            'openrouter/free',
            'deepseek/deepseek-v4.1-flash-1017',
        ].filter(Boolean);

        const tried = new Set();
        for (const mid of freeCandidates) {
            if (tried.has(mid)) continue;
            tried.add(mid);
            const isFree = mid.endsWith(':free') || mid === 'openrouter/free';
            if (isFree && (_freeRouterState.quarantineUntilByModel.get(mid) || 0) > Date.now()) continue;
            const t0 = Date.now();
            try {
                if (isFree) registerFreeCallStarted();
                const pack = {
                    model: mid,
                    messages: [{ role: 'user', content: String(prompt || '') }],
                    max_tokens: 200,
                    temperature: 0.78,
                    usage: { include: true },
                };
                const reas = buildReasoningConfig(mid);
                if (reas) pack.reasoning = reas;
                const comp = await this._callModelWithRetry(pack, 1);
                const txt = stripReasoningBlocks(comp?.choices?.[0]?.message?.content || '');
                if (txt && txt.length >= 16) {
                    if (isFree) _freeRouterState.stats.free_ok += 1;
                    logUsage({
                        ts: t0,
                        agent: this.agentName || null,
                        kind: 'dream_creative_free',
                        route: isFree ? 'free_rem_dream' : 'flash_rem_dream',
                        elapsed_ms: Date.now() - t0,
                        model: mid,
                        provider: comp?.provider ?? null,
                        total_tokens: comp?.usage?.total_tokens ?? null,
                        cost_usd: comp?.usage?.cost ?? 0,
                    });
                    return txt;
                }
            } catch {
                if (isFree) markFreeModelFailure(mid, 90000);
            }
        }
        return null;
    }

    async embed(_text) {
        throw new Error('Embeddings are not supported by Openrouter.');
    }
}
