import OpenAIApi from 'openai';
import { appendFileSync } from 'fs';
import { getKey } from '../utils/keys.js';
import { strictFormat } from '../utils/text.js';
import { sanitizeLocalModelResponse } from './ollama.js';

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
    return !id.includes('solar-mini') && !id.includes('qwen3.7-flash') && !id.includes('nemotron-3.5-lightning');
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
        if (adaptiveMode && this.dualFlashModel && isOpenRouterHost) {
            if (isMemoryPrompt) {
                selectedModel = this.dualFlashModel;
                routeTag = 'dual_flash_memory';
            } else {
                this._turnCounter += 1;
                dualDecision = classifyDualFlashRoute(turns, dynamicTail, this._turnCounter, this.agentName || '');
                if (dualDecision.useFast) {
                    selectedModel = this.dualFlashModel;
                    routeTag = dualDecision.route;
                } else {
                    selectedModel = primaryModel;
                    routeTag = dualDecision.route;
                }
            }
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
                completion = await this._callModelWithRetry(pack, adaptiveMode ? 4 : 2);
            } catch (primaryErr) {
                // Se `max_price` não achar provedor momentaneamente, tenta sem teto antes do fallback de modelo
                if (pack.provider?.max_price && [400, 404, 429, 502, 503].includes(Number(primaryErr?.status || 0))) {
                    const relaxedPack = buildPack(selectedModel, true);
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
                // Fallback resiliente (V19.5: Qwen4-35B-A3B -> DeepSeek 1017 -> Meta Muse Ember 1.1 Free -> fallback env)
                const fallbackChain = [...new Set(['qwen/qwen4-35b-a3b', 'deepseek/deepseek-v4.1-flash-1017', 'meta/muse-ember-1.1:free', this.dualFlashModel, fallbackModel].filter((m) => m && m !== activeModel))];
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
            console.error('Error while awaiting response:', err?.status || '', err?.message || err);
            logUsage({
                ts: Date.now(),
                agent: this.agentName || null,
                route: routeTag,
                model: activeModel,
                status: err?.status ?? err?.code ?? null,
                error: String(err && err.message ? err.message : err).slice(0, 300),
            });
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

    attachAgentContext(agentName, onThought) {
        this.agentName = agentName;
        this.onThought = typeof onThought === 'function' ? onThought : null;
    }

    async embed(_text) {
        throw new Error('Embeddings are not supported by Openrouter.');
    }
}
