/**
 * jev_client.js — Cliente HTTP resiliente para TypeSafe Jev 1.14.0 (System One).
 *
 * Lê credenciais de variáveis de ambiente ou automaticamente de `.secrets/jev.env`
 * na raiz do projeto (fora do git, `chmod 600`), suportando:
 *   - TypeSafe API oficial (`https://api.typesafe.ai/v1/systemone`, ~250 ms)
 *   - Defapi (`https://api.defapi.org/api/v1/decisions`, modelo `typesafe/jev-1.14.0`)
 * com failover automático transparente entre os dois provedores, timeout curto para
 * jogo em tempo real e registro de telemetria (chamadas, latência EMA, tokens e custo).
 *
 * Seguindo a regra da skill `typesafe-ai`: falhas de rede/API lançam ou retornam `null`
 * explicitamente (nunca são tratadas como resposta `"no"` / `0.0`).
 */
import { existsSync, readFileSync } from 'fs';
import path from 'path';

let cachedEnvFile = null;

function loadSecretsFileOnce() {
    if (cachedEnvFile !== null) return cachedEnvFile;
    cachedEnvFile = {};
    const candidates = [
        path.resolve(process.cwd(), '.secrets/jev.env'),
        path.resolve(process.cwd(), '../.secrets/jev.env'),
    ];
    for (const p of candidates) {
        try {
            if (existsSync(p)) {
                const lines = readFileSync(p, 'utf-8').split(/\r?\n/);
                for (const raw of lines) {
                    const line = raw.trim();
                    if (!line || line.startsWith('#') || !line.includes('=')) continue;
                    const idx = line.indexOf('=');
                    const k = line.slice(0, idx).trim();
                    const v = line.slice(idx + 1).trim();
                    if (k && v) cachedEnvFile[k] = v;
                }
                break;
            }
        } catch {}
    }
    return cachedEnvFile;
}

function getSecret(key, fallback = '') {
    return process.env[key] || loadSecretsFileOnce()[key] || fallback;
}

export class JevClient {
    constructor(options = {}) {
        this.timeoutMs = options.timeoutMs ?? 2800;
        // `JEV_PROVIDER`: 'auto' (tenta TypeSafe 250ms -> fallback Defapi, ou Defapi se só houver dk-*)
        this.preferredProvider = options.provider || getSecret('JEV_PROVIDER', 'auto');
        this.metrics = {
            calls: 0,
            ok: 0,
            errors: 0,
            fallbacks: 0,
            ema_ms: 0,
            input_tokens: 0,
            output_tokens: 0,
            total_cost_usd: 0,
            last_provider: null,
            last_model: null,
        };
    }

    _providers() {
        const typesafeKey = getSecret('TYPESAFE_API_KEY');
        const defapiKey = getSecret('DEFAPI_API_KEY');
        const typesafeEntry = typesafeKey ? {
            name: 'typesafe',
            url: `${getSecret('TYPESAFE_BASE_URL', 'https://api.typesafe.ai').replace(/\/$/, '')}/v1/systemone`,
            key: typesafeKey,
            model: getSecret('TYPESAFE_JEV_MODEL', 'jev-1.14.0'),
        } : null;
        const defapiEntry = defapiKey ? {
            name: 'defapi',
            url: `${getSecret('DEFAPI_BASE_URL', 'https://api.defapi.org').replace(/\/$/, '')}/api/v1/decisions`,
            key: defapiKey,
            model: getSecret('DEFAPI_JEV_MODEL', 'typesafe/jev-1.14.0'),
        } : null;

        if (this.preferredProvider === 'defapi') {
            return [defapiEntry, typesafeEntry].filter(Boolean);
        }
        if (this.preferredProvider === 'typesafe') {
            return [typesafeEntry, defapiEntry].filter(Boolean);
        }
        // Default `auto`: TypeSafe nativo (~250ms) primeiro para latência mínima em jogo ao vivo,
        // com failover imediato para Defapi (`dk-...`, $0.084/1M tokens)!
        return [typesafeEntry, defapiEntry].filter(Boolean);
    }

    isConfigured() {
        return this._providers().length > 0;
    }

    async ask(state, questions) {
        const providers = this._providers();
        if (providers.length === 0) {
            return null;
        }

        this.metrics.calls += 1;
        let lastErr = null;

        for (let idx = 0; idx < providers.length; idx++) {
            const prov = providers[idx];
            const t0 = performance.now();
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), this.timeoutMs);

            try {
                const res = await fetch(prov.url, {
                    method: 'POST',
                    headers: {
                        'Accept': 'application/json',
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${prov.key}`,
                        'User-Agent': 'tcc2-minecraft-jev/1.0',
                    },
                    body: JSON.stringify({
                        model: prov.model,
                        state,
                        questions,
                    }),
                    signal: controller.signal,
                });
                clearTimeout(timer);

                if (!res.ok) {
                    const errTxt = (await res.text().catch(() => '')).slice(0, 200);
                    throw new Error(`${prov.name} HTTP ${res.status}: ${errTxt}`);
                }

                const data = await res.json();
                const dtMs = Math.round(performance.now() - t0);
                if (idx > 0) this.metrics.fallbacks += 1;
                this.metrics.ok += 1;
                this.metrics.ema_ms = this.metrics.ema_ms > 0
                    ? Math.round(0.8 * this.metrics.ema_ms + 0.2 * dtMs)
                    : dtMs;
                this.metrics.last_provider = prov.name;
                this.metrics.last_model = data.model || prov.model;

                const inTok = data.usage?.input_tokens || 0;
                const outTok = data.usage?.output_tokens || 0;
                this.metrics.input_tokens += inTok;
                this.metrics.output_tokens += outTok;
                const callCost = typeof data.usage?.cost === 'number'
                    ? data.usage.cost
                    : ((inTok + outTok) / 1_000_000) * 0.084;
                this.metrics.total_cost_usd = Number((this.metrics.total_cost_usd + callCost).toFixed(7));

                return {
                    provider: prov.name,
                    model: data.model || prov.model,
                    latency_ms: dtMs,
                    answers: data.answers || {},
                    usage: data.usage || {},
                };
            } catch (err) {
                clearTimeout(timer);
                lastErr = err;
            }
        }

        this.metrics.errors += 1;
        console.warn('[JevClient] Todas as rotas Jev falharam (seguindo sem bloquear turno):', lastErr?.message || lastErr);
        return null;
    }
}
