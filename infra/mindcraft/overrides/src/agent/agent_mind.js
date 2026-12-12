/**
 * AgentMind — Mente Viva, Pensamentos Internos, Fisiologia, Vontades e Grafo Social (v2.0).
 *
 * Melhorias implementadas neste módulo:
 *   - V2-#07 (ThoughtStream): fluxo estruturado de pensamentos internos em `./bots/mind_thoughts_<Name>.jsonl`
 *             classificados por domínio sem poluir o chat público do Minecraft.
 *   - V2-#08 (LifeVitals): fisiologia circadiana (energia/fadiga, fome preditiva, estresse, humor/moral,
 *             dias vividos no Minecraft, contador de mortes reais e idade).
 *   - V2-#09 (DesireEngine): 6 vontades dinâmicas normalizadas [0..1] (`sobreviver`, `construir_sociedade`,
 *             `organizar_e_limpar`, `evoluir_craft`, `cooperar`, `estetica_e_conforto`).
 *   - V2-#10 (EpisodicMemory): biografia persistente (`./bots/mind_life_<Name>.json`) com conquistas
 *             reais e lições aprendidas.
 *   - V2-#11 (SocialGraph): mapa de afinidade e ajuda mútua entre os 5 agentes + jogador humano.
 *   - V2-#12 (VoiceModulator): deduplicação de chat (janela 90s) e modulação de tom pelo humor/vontade.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';

const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

const MOOD_TONES = {
    sobrevivencia_critica: 'urgente e focado em preservar a vida agora',
    cansado: 'calmo e determinado a descansar na própria cama ao anoitecer',
    alerta: 'vigilante e protetor com os colegas da sociedade',
    inspirado: 'entusiasmado, criativo e com visão de escala para a sociedade',
    focado: 'sereno, organizado e eficiente nas tarefas da vila',
};

const DESIRE_LABELS = {
    sobreviver: 'Sobreviver & Proteger a Vida',
    construir_sociedade: 'Construir & Expandir a Sociedade',
    organizar_e_limpar: 'Organizar Baús & Limpar o Sítio',
    evoluir_craft: 'Evoluir Craft Avançado & Equipamentos',
    cooperar: 'Cooperar com Aliados da Guilda',
    estetica_e_conforto: 'Beleza, Conforto & Urbanismo',
};

export function classifyThought(text) {
    const s = String(text || '').toLowerCase();
    if (/morr|fome|vida|hp|creeper|zumbi|esqueleto|phantom|noite|cama|dormir|perigo|lava|afog/.test(s)) return 'sobrevivencia';
    if (/limp|organ|ba[uú]|pilar|folha|entulho|lixo|depos/.test(s)) return 'organizacao';
    if (/craft|forj|ferro|picareta|espada|armadura|escudo|fornalha|alto-forno|encant|diamante|vidro|tijolo/.test(s)) return 'craft';
    if (/horta|trigo|p[aã]o|comida|plant|semente|jardim|flor|beleza|casa|est[eé]tica|caminho|tocha/.test(s)) return 'estetica';
    if (/aliado|atlas|flora|orion|iris|antigravity|renan|ajuda|compartilh|doar|equipe/.test(s)) return 'social';
    return 'sociedade';
}

export class AgentMind {
    constructor(agent, botsRootDir = null) {
        this.agent = agent;
        this.name = agent?.name || 'Unknown';
        this.botsRoot = botsRootDir ? path.resolve(botsRootDir) : path.resolve('./bots');
        this.thoughtsPath = path.join(this.botsRoot, `mind_thoughts_${this.name}.jsonl`);
        this.lifePath = path.join(this.botsRoot, `mind_life_${this.name}.json`);

        this._recentChatHashes = new Map();
        this._lastPersistMs = 0;

        this.state = {
            version: '2.0',
            name: this.name,
            born_at: Math.floor(Date.now() / 1000),
            days_lived: 0,
            last_mc_day: -1,
            real_deaths: 0,
            nights_slept: 0,
            mood: 'focado',
            vitals: {
                health: 20,
                food: 20,
                energy: 1.0,
                stress: 0.0,
                inventory_fill: 0.0,
            },
            desires: {
                sobreviver: 0.25,
                construir_sociedade: 0.72,
                organizar_e_limpar: 0.55,
                evoluir_craft: 0.65,
                cooperar: 0.60,
                estetica_e_conforto: 0.50,
            },
            dominant_desire: 'construir_sociedade',
            recent_thoughts: [],
            milestones: [],
            lessons: [],
            social_graph: {
                Antigravity: { affinity: 70, interactions: 0 },
                Atlas: { affinity: 70, interactions: 0 },
                Flora: { affinity: 70, interactions: 0 },
                Orion: { affinity: 70, interactions: 0 },
                Iris: { affinity: 70, interactions: 0 },
                Renan_kakinho: { affinity: 85, interactions: 0 },
            },
            updated_at: Math.floor(Date.now() / 1000),
        };

        this._load();
    }

    _load() {
        try {
            if (!existsSync(this.lifePath)) return;
            const loaded = JSON.parse(readFileSync(this.lifePath, 'utf-8'));
            if (loaded && typeof loaded === 'object') {
                this.state = {
                    ...this.state,
                    ...loaded,
                    vitals: { ...this.state.vitals, ...(loaded.vitals || {}) },
                    desires: { ...this.state.desires, ...(loaded.desires || {}) },
                    social_graph: { ...this.state.social_graph, ...(loaded.social_graph || {}) },
                };
            }
        } catch {}
    }

    persist(force = false) {
        const now = Date.now();
        if (!force && now - this._lastPersistMs < 6000) return;
        this._lastPersistMs = now;
        this.state.updated_at = Math.floor(now / 1000);
        try {
            mkdirSync(this.botsRoot, { recursive: true });
            const tmp = `${this.lifePath}.${process.pid}.tmp`;
            writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf-8');
            renameSync(tmp, this.lifePath);
        } catch {}
    }

    /**
     * V2-#08 & V2-#09: Atualiza fisiologia, humor e os 6 drives internos de vontade.
     */
    updateFromWorld(snapshot = {}) {
        const hp = Number(snapshot.health ?? this.state.vitals.health ?? 20);
        const food = Number(snapshot.food ?? this.state.vitals.food ?? 20);
        const timeOfDay = Number(snapshot.timeOfDay ?? 6000);
        const mcDay = Number(snapshot.day ?? this.state.last_mc_day);
        const hostilesNearby = Number(snapshot.hostilesNearby ?? 0);
        const clutterCount = Number(snapshot.clutterCount ?? 0);
        const inventoryFill = clamp01(Number(snapshot.inventoryFill ?? 0));
        const allyNeedsCount = Number(snapshot.allyNeedsCount ?? 0);
        const hasIronGear = Boolean(snapshot.hasIronGear);
        const societyEra = Number(snapshot.societyEra ?? 1);

        if (mcDay >= 0 && this.state.last_mc_day >= 0 && mcDay > this.state.last_mc_day) {
            this.state.days_lived += (mcDay - this.state.last_mc_day);
        }
        if (mcDay >= 0) this.state.last_mc_day = mcDay;

        const isNight = timeOfDay >= 12100 && timeOfDay <= 23500;
        const nightProgress = isNight ? clamp01((timeOfDay - 12100) / 6000) : 0;
        const energy = clamp01(1.0 - (nightProgress * 0.65) - (food < 10 ? 0.25 : 0) - (hp < 12 ? 0.2 : 0));
        const stress = clamp01((hostilesNearby * 0.28) + (hp < 14 ? (14 - hp) / 14 : 0) + (food < 8 ? 0.35 : 0));

        this.state.vitals = {
            health: Math.round(hp),
            food: Math.round(food),
            energy: Number(energy.toFixed(2)),
            stress: Number(stress.toFixed(2)),
            inventory_fill: Number(inventoryFill.toFixed(2)),
        };

        // 6 Vontades Dinâmicas (DesireEngine)
        const dSurvive = clamp01(
            (hp < 14 ? (14 - hp) / 14 : 0) * 0.85 +
            (food < 12 ? (12 - food) / 12 : 0) * 0.65 +
            (isNight ? 0.55 : 0) +
            (hostilesNearby > 0 ? 0.45 : 0)
        );
        const dOrganize = clamp01(
            0.25 +
            (inventoryFill > 0.65 ? (inventoryFill - 0.55) * 1.4 : 0) +
            Math.min(0.45, clutterCount * 0.12)
        );
        const dCraft = clamp01(
            (hasIronGear ? 0.42 : 0.78) +
            (societyEra >= 3 ? 0.15 : 0)
        );
        const dCooperate = clamp01(
            0.35 + Math.min(0.55, allyNeedsCount * 0.22)
        );
        const dSociety = clamp01(
            0.55 + (isNight ? -0.25 : 0.22) + (societyEra < 5 ? 0.12 : 0.05)
        );
        const dAesthetics = clamp01(
            0.38 + (clutterCount > 0 ? 0.28 : 0.12) + (societyEra >= 2 ? 0.18 : 0)
        );

        this.state.desires = {
            sobreviver: Number(dSurvive.toFixed(2)),
            construir_sociedade: Number(dSociety.toFixed(2)),
            organizar_e_limpar: Number(dOrganize.toFixed(2)),
            evoluir_craft: Number(dCraft.toFixed(2)),
            cooperar: Number(dCooperate.toFixed(2)),
            estetica_e_conforto: Number(dAesthetics.toFixed(2)),
        };

        // Vontade dominante
        let topKey = 'construir_sociedade';
        let topVal = -1;
        for (const [k, v] of Object.entries(this.state.desires)) {
            if (v > topVal) {
                topVal = v;
                topKey = k;
            }
        }
        this.state.dominant_desire = topKey;

        // Humor / Moral
        if (hp <= 8 || food <= 5) {
            this.state.mood = 'sobrevivencia_critica';
        } else if (stress >= 0.45) {
            this.state.mood = 'alerta';
        } else if (isNight || energy <= 0.42) {
            this.state.mood = 'cansado';
        } else if (this.state.milestones.length >= 3 && hp >= 18 && food >= 16) {
            this.state.mood = 'inspirado';
        } else {
            this.state.mood = 'focado';
        }

        this.persist(false);
        return this.state;
    }

    /**
     * V2-#07: Registra pensamento interno no ThoughtStream (JSONL) e memória curta.
     */
    recordThought(text, explicitCategory = null) {
        const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 260);
        if (!clean || clean.length < 4) return null;
        const entry = {
            ts: Math.floor(Date.now() / 1000),
            agent: this.name,
            category: explicitCategory || classifyThought(clean),
            mood: this.state.mood,
            dominant_desire: this.state.dominant_desire,
            text: clean,
        };
        this.state.recent_thoughts.push(entry);
        if (this.state.recent_thoughts.length > 8) {
            this.state.recent_thoughts = this.state.recent_thoughts.slice(-8);
        }
        try {
            mkdirSync(this.botsRoot, { recursive: true });
            appendFileSync(this.thoughtsPath, JSON.stringify(entry) + '\n', 'utf-8');
            // Compacta se ficar muito grande
            if (Math.random() < 0.05 && existsSync(this.thoughtsPath)) {
                const lines = readFileSync(this.thoughtsPath, 'utf-8').trim().split('\n');
                if (lines.length > 260) {
                    writeFileSync(this.thoughtsPath, lines.slice(-140).join('\n') + '\n', 'utf-8');
                }
            }
        } catch {}
        this.persist(false);
        return entry;
    }

    /**
     * V2-#10: Registra marcos reais da vida do agente (sem duplicar idêntico em curto prazo).
     */
    recordMilestone(description) {
        const clean = String(description || '').trim().slice(0, 140);
        if (!clean) return;
        const last = this.state.milestones[this.state.milestones.length - 1];
        if (last && last.text === clean) return;
        this.state.milestones.push({
            ts: Math.floor(Date.now() / 1000),
            text: clean,
        });
        if (this.state.milestones.length > 24) {
            this.state.milestones = this.state.milestones.slice(-24);
        }
        this.persist(true);
    }

    recordDeath(cause = 'desconhecida') {
        this.state.real_deaths += 1;
        this.state.lessons.push({
            ts: Math.floor(Date.now() / 1000),
            text: `Evitar risco (${cause}); priorizar comida, escudo e dormir ao anoitecer.`,
        });
        if (this.state.lessons.length > 10) this.state.lessons = this.state.lessons.slice(-10);
        this.recordThought(`Sofri uma queda (${cause}). Preciso reforçar minha sobrevivência e ajudar a sociedade a ficar mais segura.`, 'sobrevivencia');
        this.persist(true);
    }

    recordSleep() {
        this.state.nights_slept += 1;
        this.state.vitals.energy = 1.0;
        this.recordMilestone(`Dormiu seguro na cama individual (noite #${this.state.nights_slept})`);
    }

    /**
     * V2-#11: Atualiza afinidade no grafo social.
     */
    recordSocialInteraction(peerName, delta = 3) {
        if (!peerName || peerName === this.name) return;
        const cur = this.state.social_graph[peerName] || { affinity: 65, interactions: 0 };
        cur.affinity = Math.max(10, Math.min(100, cur.affinity + delta));
        cur.interactions += 1;
        this.state.social_graph[peerName] = cur;
        this.persist(false);
    }

    /**
     * V2-#12: Deduplicação anti-spam de falas repetidas em 90s.
     */
    shouldSuppressDuplicateChat(message, windowMs = 90000) {
        const norm = String(message || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 80);
        if (!norm) return false;
        const now = Date.now();
        const prev = this._recentChatHashes.get(norm);
        this._recentChatHashes.set(norm, now);
        if (this._recentChatHashes.size > 40) {
            for (const [k, ts] of this._recentChatHashes.entries()) {
                if (now - ts > windowMs) this._recentChatHashes.delete(k);
            }
        }
        return Boolean(prev && (now - prev) < windowMs);
    }

    /**
     * Formata bloco compacto para injetar no prompt do agente (Pensamentos, Vida e Vontades).
     */
    formatMindHUD() {
        const v = this.state.vitals;
        const d = this.state.desires;
        const domLabel = DESIRE_LABELS[this.state.dominant_desire] || this.state.dominant_desire;
        const tone = MOOD_TONES[this.state.mood] || MOOD_TONES.focado;
        const top3 = Object.entries(d)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([k, val]) => `${k}=${Math.round(val * 100)}%`)
            .join(', ');
        const thoughts = this.state.recent_thoughts
            .slice(-2)
            .map((t) => `"${t.text.slice(0, 110)}"`)
            .join(' | ');
        const lastMilestone = this.state.milestones.length > 0
            ? this.state.milestones[this.state.milestones.length - 1].text
            : 'Iniciando nova jornada na sociedade';

        const lines = [
            '\n[MENTE, VIDA & VONTADES — v2.0]',
            `• Vida: Humor=${this.state.mood} (${tone}) | Energia=${Math.round(v.energy * 100)}% | Estresse=${Math.round(v.stress * 100)}% | Inventário=${Math.round(v.inventory_fill * 100)}% | Dias=${this.state.days_lived} | NoitesDormidas=${this.state.nights_slept}`,
            `• Vontade Dominante: ${domLabel} (${top3})`,
            `• Última Conquista: ${lastMilestone}`,
        ];
        if (thoughts) {
            lines.push(`• Últimos Pensamentos Internos: ${thoughts}`);
        }
        lines.push('• Formato ideal de resposta: comece opcionalmente com "Pensamento: <1 frase interna>" e depois sua fala curta + 1 comando real `!comando(...)`.');
        return lines.join('\n') + '\n';
    }
}
