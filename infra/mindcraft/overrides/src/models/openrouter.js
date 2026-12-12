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
    let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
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

export class OpenRouter {
    static prefix = 'openrouter';
    constructor(model_name, url) {
        this.model_name = model_name;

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

        // V4.1 Economia extrema: limita `max_tokens` ao necessário (~320 turnos normais / ~260 memória)
        // evitando reserva excessiva de crédito no OpenRouter e respostas prolixas.
        const defaultMax = adaptiveMode ? (isMemoryPrompt ? 260 : 320) : 16384;
        const maxTokens = Number(process.env.OPENROUTER_MAX_TOKENS || defaultMax);
        const primaryModel = this.model_name || process.env.OPENROUTER_DEFAULT_MODEL || 'nvidia/nemotron-3.5-lightning:free';
        const fallbackModel = (process.env.OPENROUTER_FALLBACK_MODEL || '').trim();

        const pack = {
            model: primaryModel,
            messages,
            max_tokens: maxTokens,
        };
        if (String(this.baseURL || '').includes('openrouter.ai')) {
            pack.usage = { include: true };
        }
        if (adaptiveMode && primaryModel.toLowerCase().includes('deepseek-v4.1-flash')) {
            pack.reasoning = { enabled: false };
        }
        if (stop_seq) {
            pack.stop = stop_seq;
        }

        let res = null;
        const started = Date.now();
        let activeModel = primaryModel;
        try {
            console.log(`Awaiting openrouter api response (${activeModel})...`);
            let completion;
            try {
                completion = await this._callModelWithRetry(pack, adaptiveMode ? 4 : 2);
            } catch (primaryErr) {
                if (
                    adaptiveMode &&
                    fallbackModel &&
                    fallbackModel !== primaryModel &&
                    (isRetryableStatus(primaryErr) || [400, 404].includes(Number(primaryErr?.status || 0)))
                ) {
                    console.warn(`[OpenRouter/API] Primary model ${primaryModel} unavailable (${primaryErr?.status || primaryErr?.message}); trying fallback ${fallbackModel}...`);
                    activeModel = fallbackModel;
                    completion = await this._callModelWithRetry({ ...pack, model: fallbackModel }, 2);
                } else {
                    throw primaryErr;
                }
            }

            if (!completion?.choices?.[0]) {
                console.error('No completion or choices returned:', completion);
                logUsage({ ts: started, agent: this.agentName || null, model: activeModel, error: 'no_choices' });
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
                elapsed_ms: Date.now() - started,
                model: activeModel,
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
                model: activeModel,
                status: err?.status ?? err?.code ?? null,
                error: String(err && err.message ? err.message : err).slice(0, 300),
            });
            res = 'My brain disconnected, try again.';
        }
        return res;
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
