import OpenAIApi from 'openai';
import { appendFileSync } from 'fs';
import { getKey, hasKey } from '../utils/keys.js';
import { strictFormat } from '../utils/text.js';

// Override do harness (ver infra/mindcraft/README.md).
// Diferença em relação ao upstream: registra tokens de cada chamada em
// process.env.USAGE_LOG (JSONL), para que o orquestrador calcule custo por run.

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

export class OpenRouter {
    static prefix = 'openrouter';
    constructor(model_name, url) {
        this.model_name = model_name;

        let config = {};
        config.baseURL = url || process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1';

        const apiKey = getKey('OPENROUTER_API_KEY') || (process.env.OPENROUTER_BASE_URL ? 'agy-local-bridge' : '');
        if (!apiKey) {
            console.error('Error: OPENROUTER_API_KEY not found. Make sure it is set properly.');
        }

        // Pass the API key to OpenAI compatible Api
        config.apiKey = apiKey;

        this.openai = new OpenAIApi(config);
    }

    async sendRequest(turns, systemMessage, stop_seq='*') {
        let messages = [{ role: 'system', content: systemMessage }, ...turns];
        messages = strictFormat(messages);

        // Sem `max_tokens`, o OpenRouter reserva toda a janela de saída do modelo
        // (até 131.072 tokens = US$ 0,03–0,06 por chamada) e recusa com HTTP 402
        // mesmo quando há saldo suficiente para uma resposta real (~140 tokens
        // na mediana; máx observado em 10.062 chamadas = 9.205).
        const maxTokens = Number(process.env.OPENROUTER_MAX_TOKENS || 16384);
        const pack = {
            model: this.model_name,
            messages,
            max_tokens: maxTokens,
            stop: stop_seq
        };

        let res = null;
        try {
            console.log('Awaiting openrouter api response...');
            const started = Date.now();
            let completion = await this.openai.chat.completions.create(pack);
            if (!completion?.choices?.[0]) {
                console.error('No completion or choices returned:', completion);
                logUsage({ ts: started, model: this.model_name, error: 'no_choices' });
                return 'No response received.';
            }
            if (completion.choices[0].finish_reason === 'length') {
                throw new Error('Context length exceeded');
            }
            const usage = completion.usage || {};
            logUsage({
                ts: started,
                elapsed_ms: Date.now() - started,
                model: this.model_name,
                prompt_tokens: usage.prompt_tokens ?? null,
                completion_tokens: usage.completion_tokens ?? null,
                total_tokens: usage.total_tokens ?? null,
                finish_reason: completion.choices[0].finish_reason ?? null
            });
            console.log('Received.');
            res = completion.choices[0].message.content;
        } catch (err) {
            console.error('Error while awaiting response:', err);
            logUsage({
                ts: Date.now(),
                model: this.model_name,
                status: err?.status ?? err?.code ?? null,
                error: String(err && err.message ? err.message : err).slice(0, 300)
            });
            // If the error indicates a context-length problem, we can slice the turns array, etc.
            res = 'My brain disconnected, try again.';
        }
        return res;
    }

    async sendVisionRequest(messages, systemMessage, imageBuffer) {
        const imageMessages = [...messages];
        imageMessages.push({
            role: "user",
            content: [
                { type: "text", text: systemMessage },
                {
                    type: "image_url",
                    image_url: {
                        url: `data:image/jpeg;base64,${imageBuffer.toString('base64')}`
                    }
                }
            ]
        });

        return this.sendRequest(imageMessages, systemMessage);
    }

    async embed(text) {
        throw new Error('Embeddings are not supported by Openrouter.');
    }
}
