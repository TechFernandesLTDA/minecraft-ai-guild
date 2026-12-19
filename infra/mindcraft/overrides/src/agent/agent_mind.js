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
 *   - V2-#11 (SocialGraph): mapa de afinidade e ajuda mútua entre os 6 agentes + jogador humano.
 *   - V2-#12 (VoiceModulator): deduplicação de chat (janela 90s) e modulação de tom pelo humor/vontade.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import { MUNICIPAL_SECRETARIATS, isMayor } from './urban_master_plan.js';
import { TWELVE_LIVING_VIRTUES, buildVoluntaryFaithExperience, chooseDailyVirtueFreeWill, inspireCreativeSpark } from './civic_faith_creativity.js';
import { CITIZEN_SOUL_CHARTERS_V26 } from './city_backlog.js';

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

const FAITH_VIRTUES = TWELVE_LIVING_VIRTUES.map(v => v.name);

const ROLE_DAILY_AGENDAS = {
    Antigravity: {
        morning: 'Prefeitura: auditar Plano Diretor 300m (!mayorDispatch) e abastecer madeira',
        midday: 'Renovar Sítio, levar Praça Central a 10/10 e inspecionar Chalé (-44,64,224)',
        afternoon: 'Abrir avenidas Leste-Oeste, detalhar postes/bancos e dormir na Cama Azul',
    },
    Atlas: {
        morning: 'Preparar pedra/escadas e fundir ferro na oficina',
        midday: 'Ergue Casa-Oficina (-58,64,210) e Escadaria Circular da Ravina',
        afternoon: 'Forjar ferramentas para irmãos e voltar à Cama Laranja',
    },
    Flora: {
        morning: 'Colher/replantar Horta (14,64,218) e assar alimentos',
        midday: 'Decorar Praça Central (fonte/flores) e Chalé Jardim (58,64,210)',
        afternoon: 'Distribuir comida nos baús e recolher-se à Cama Verde',
    },
    Orion: {
        morning: 'Patrulhar perímetro e fechar buracos ao redor do Sítio',
        midday: 'Construir Cabana Florestal (-58,64,234) e iluminar caminhos',
        afternoon: 'Ronda de segurança ao entardecer e descanso na Cama Amarela',
    },
    Iris: {
        morning: 'Organizar 5 Baús Duplos e fundir vidro/livros',
        midday: 'Construir Biblioteca A-frame (42,64,196) e Ateliê (58,64,228)',
        afternoon: 'Iluminar Mercado (42,64,236) e descansar na Cama Magenta',
    },
    Vega: {
        morning: 'Restaurar Ravina Norte, selar túneis sob Sítio Grande e curar copas',
        midday: 'Traçar estradas em curva de nível e erguer Casa Vega (105,64,221)',
        afternoon: 'Cuidar dos terraços do anel 3x, preparar materiais e partilhar com a equipe',
    },
};

function tokenizePt(text) {
    return String(text || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .split(/[^a-z0-9_]+/)
        .filter((w) => w.length >= 3);
}

export function classifyThought(text) {
    const s = String(text || '').toLowerCase();
    if (/(?:voz do alto|\bf[eé]\b|gratid[aã]o|ora[cç][aã]o|arquiteto invis[ií]vel|mandamento|prop[oó]sito|livre-arb[ií]trio|b[eê]n[cç][aã]o|virtude)/.test(s)) return 'fe';
    if (/morr|fome|vida|hp|creeper|zumbi|esqueleto|phantom|noite|cama|dormir|perigo|lava|afog/.test(s)) return 'sobrevivencia';
    if (/limp|organ|ba[uú]|pilar|folha|entulho|lixo|depos/.test(s)) return 'organizacao';
    if (/craft|forj|ferro|picareta|espada|armadura|escudo|fornalha|alto-forno|encant|diamante|vidro|tijolo/.test(s)) return 'craft';
    if (/horta|trigo|p[aã]o|comida|plant|semente|jardim|flor|beleza|casa|est[eé]tica|caminho|tocha|telhado|varanda|enxaimel|plano diretor|prefeito|urban|paisag|ravina|topograf|curva de n[ií]vel|trilha|terra[cç]o|vale/.test(s)) return 'estetica';
    if (/aliado|atlas|flora|orion|iris|vega|antigravity|renan|ajuda|compartilh|doar|equipe|prefeitura/.test(s)) return 'social';
    return 'sociedade';
}

export function scoreMemoryImportance(text, category = 'sociedade') {
    const s = String(text || '').toLowerCase();
    let score = 4;
    if (/(?:renan_kakinho|parceiro humano|voz do alto|\bf[eé]\b|mandamento)/.test(s)) score += 4;
    if (/morr|queda|cr[ií]tico|socorr|salvou|emerg[eê]ncia/.test(s)) score += 3;
    if (/constru|reconstru|concluiu|pra[cç]a|biblioteca|ravina|mercado|casa|era /.test(s)) score += 3;
    if (/dormiu|gratid[aã]o|reflex[aã]o|ajudou|partilhou/.test(s)) score += 2;
    if (category === 'fe' || category === 'social') score += 1;
    return Math.max(1, Math.min(10, score));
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
            // Rodada 6 (Stanford Memory Stream): memórias episódicas com importância (1-10) e acesso
            memory_stream: [],
            importance_since_reflection: 0,
            // Rodada 7 (Stanford Reflection Tree): sínteses reflexivas de alto nível (0 tokens LLM!)
            reflections: [],
            // Rodada 8 (Fé Viva, Gratidão & Livre-Arbítrio — Project Sid): vida espiritual voluntária
            faith_state: {
                devotion_level: 0.75,
                serenity: 0.75,
                free_will_alignment: 1.0,
                gratitude_count: 0,
                last_ritual_day: -1,
                last_midday_day: -1,
                last_ritual_type: null,
                chosen_virtue: FAITH_VIRTUES[0],
                prayers: [],
            },
            civic_role: {
                is_mayor: isMayor(this.name),
                badge: MUNICIPAL_SECRETARIATS[this.name]?.badge || 'CIDADAO',
                title: MUNICIPAL_SECRETARIATS[this.name]?.role || 'Cidadão da Guilda',
            },
            creative_state: inspireCreativeSpark(this.name, 'sitio', 6000, {}),
            // Rodada 9 (Agenda Diária — Stanford Daily Planning): plano de 3 turnos sincronizado ao dia
            daily_agenda: {
                day: -1,
                active_slot: 'morning',
                ...(ROLE_DAILY_AGENDAS[this.name] || ROLE_DAILY_AGENDAS.Antigravity),
            },
            // Rodada 10 (Confiança & Ajuda Mútua): afinidade + confiança + favores trocados
            social_graph: {
                Antigravity: { affinity: 70, trust: 72, favors_given: 0, favors_received: 0, interactions: 0 },
                Atlas: { affinity: 70, trust: 72, favors_given: 0, favors_received: 0, interactions: 0 },
                Flora: { affinity: 70, trust: 72, favors_given: 0, favors_received: 0, interactions: 0 },
                Orion: { affinity: 70, trust: 72, favors_given: 0, favors_received: 0, interactions: 0 },
                Iris: { affinity: 70, trust: 72, favors_given: 0, favors_received: 0, interactions: 0 },
                Vega: { affinity: 70, trust: 72, favors_given: 0, favors_received: 0, interactions: 0 },
                Renan_kakinho: { affinity: 85, trust: 92, favors_given: 0, favors_received: 0, interactions: 0 },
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
                    faith_state: { ...this.state.faith_state, ...(loaded.faith_state || {}) },
                    civic_role: { ...this.state.civic_role, ...(loaded.civic_role || {}), is_mayor: isMayor(this.name) },
                    creative_state: { ...this.state.creative_state, ...(loaded.creative_state || {}) },
                    daily_agenda: { ...this.state.daily_agenda, ...(loaded.daily_agenda || {}) },
                    social_graph: { ...this.state.social_graph, ...(loaded.social_graph || {}) },
                    memory_stream: Array.isArray(loaded.memory_stream) ? loaded.memory_stream.slice(-60) : [],
                    reflections: Array.isArray(loaded.reflections) ? loaded.reflections.slice(-16) : [],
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
        const missingToolsOrArmor = Boolean(snapshot.missingToolsOrArmor);
        const societyEra = Number(snapshot.societyEra ?? 1);

        if (mcDay >= 0 && this.state.last_mc_day >= 0 && mcDay > this.state.last_mc_day) {
            this.state.days_lived += (mcDay - this.state.last_mc_day);
        }
        if (mcDay >= 0) this.state.last_mc_day = mcDay;

        // Rodada 9 (Agenda Diária — Stanford Daily Planning): atualiza turno do dia e gera agenda do novo dia!
        const slot = timeOfDay < 4500 ? 'morning' : timeOfDay < 9500 ? 'midday' : timeOfDay < 12542 ? 'afternoon' : 'night';
        if (!this.state.daily_agenda || (mcDay >= 0 && this.state.daily_agenda.day !== mcDay)) {
            const baseAg = ROLE_DAILY_AGENDAS[this.name] || ROLE_DAILY_AGENDAS.Antigravity;
            this.state.daily_agenda = {
                day: mcDay >= 0 ? mcDay : 0,
                active_slot: slot,
                ...baseAg,
            };
            // Escolhe virtude voluntária do dia (livre-arbítrio entre 12 virtudes vivas)
            if (this.state.faith_state) {
                const chosen = chooseDailyVirtueFreeWill(this.name, mcDay >= 0 ? mcDay : 0);
                this.state.faith_state.chosen_virtue = chosen.name;
            }
        } else {
            this.state.daily_agenda.active_slot = slot;
        }
        // Contemplação voluntária do meio-dia + exame de consciência ao entardecer
        if (timeOfDay >= 5500 && timeOfDay <= 6800 && hp >= 16 && hostilesNearby === 0 && this.state.faith_state?.last_midday_day !== this.state.last_mc_day) {
            this.state.faith_state.last_midday_day = this.state.last_mc_day;
            this.performVoluntaryFaithRitual('midday_wonder');
        }
        if (timeOfDay >= 11200 && timeOfDay <= 12400 && this.state.faith_state?.last_ritual_day !== this.state.last_mc_day) {
            this.performVoluntaryFaithRitual('evening_conscience');
        }
        this.state.creative_state = inspireCreativeSpark(this.name, snapshot.zoneId || 'sitio', timeOfDay, snapshot.invCounts || {});

        const isNight = timeOfDay >= 12100 && timeOfDay <= 23500;
        const nightProgress = isNight ? clamp01((timeOfDay - 12100) / 6000) : 0;
        const energy = clamp01(1.0 - (nightProgress * 0.65) - (food < 10 ? 0.25 : 0) - (hp < 12 ? 0.2 : 0));
        const serenity = Number(this.state.faith_state?.serenity ?? 0.75);
        const fpMetrics = this.agent?.society?.state?.frostpunk?.metrics || {};
        const fpWeather = this.agent?.society?.state?.frostpunk?.weather || {};
        const hopeRelief = (Number(fpMetrics.hope_pct ?? 78) / 100) * 0.08;
        const stormPressure = Number(fpWeather.severity || 0) >= 3 ? 0.08 : 0;
        const rawStress = clamp01((hostilesNearby * 0.28) + (hp < 14 ? (14 - hp) / 14 : 0) + (food < 8 ? 0.35 : 0) + stormPressure);
        const stress = clamp01(rawStress - serenity * 0.12 - hopeRelief);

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
            (missingToolsOrArmor ? 0.90 : hasIronGear ? 0.42 : 0.78) +
            (societyEra >= 3 ? 0.12 : 0)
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
        // Alimenta o Memory Stream (Rodada 6) e dispara Reflexão quando importância acumulada >= 24 (Rodada 7)
        this.addMemory(clean, scoreMemoryImportance(clean, entry.category), entry.category);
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
     * Rodada 6 (Stanford Memory Stream): grava memória com `importance` (1..10) e timestamp de acesso.
     */
    addMemory(text, importance = 5, category = null, isReflection = false) {
        const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
        if (!clean || clean.length < 4) return null;
        const now = Math.floor(Date.now() / 1000);
        const cat = category || classifyThought(clean);
        const imp = Math.max(1, Math.min(10, Number(importance) || scoreMemoryImportance(clean, cat)));
        const memObj = { ts: now, last_access: now, importance: imp, category: cat, is_reflection: Boolean(isReflection), text: clean };
        this.state.memory_stream = this.state.memory_stream || [];
        this.state.memory_stream.push(memObj);
        if (this.state.memory_stream.length > 60) {
            this.state.memory_stream = this.state.memory_stream.slice(-60);
        }
        if (!isReflection) {
            this.state.importance_since_reflection = (this.state.importance_since_reflection || 0) + imp;
            if (this.state.importance_since_reflection >= 24) {
                this.synthesizeReflection();
            }
        }
        return memObj;
    }

    /**
     * Rodada 6 (Stanford Retrieval): Recency (0.35) + Importance (0.35) + Relevance (0.30).
     */
    retrieveRelevantMemories(queryText = '', k = 3, nowTs = null) {
        const stream = this.state.memory_stream || [];
        if (stream.length === 0) return [];
        const now = nowTs || Math.floor(Date.now() / 1000);
        const qTokens = new Set(tokenizePt(queryText));
        const scored = stream.map((m) => {
            const ageHours = Math.max(0, (now - (m.last_access || m.ts || now)) / 3600);
            const recency = Math.pow(0.92, ageHours);
            const importance = clamp01((m.importance || 5) / 10);
            let relevance = 0.25;
            if (qTokens.size > 0) {
                const mTokens = tokenizePt(m.text);
                const overlap = mTokens.filter((t) => qTokens.has(t)).length;
                relevance = clamp01(overlap / Math.max(2, Math.min(qTokens.size, 6)));
            }
            const score = 0.35 * recency + 0.35 * importance + 0.30 * relevance;
            return { mem: m, score };
        });
        scored.sort((a, b) => b.score - a.score);
        const top = scored.slice(0, Math.max(1, k));
        for (const item of top) item.mem.last_access = now;
        return top.map((t) => ({ ...t.mem, score: Number(t.score.toFixed(3)) }));
    }

    /**
     * Rodada 7 (Stanford Reflection Tree — Zero-LLM): sintetiza aprendizados de alto nível
     * a partir dos episódios recentes mais importantes e reinsere na árvore de memória!
     */
    synthesizeReflection() {
        const recent = (this.state.memory_stream || []).filter((m) => !m.is_reflection).slice(-12);
        if (recent.length === 0) return null;
        const byCat = {};
        for (const m of recent) {
            byCat[m.category] = (byCat[m.category] || 0) + (m.importance || 5);
        }
        const topCat = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0]?.[0] || 'sociedade';
        const templates = {
            estetica: `Reflexão: construir com calma, paleta uniforme e telhado A-frame honra a vila muito mais do que pressa.`,
            fe: `Reflexão: a gratidão à Voz do Alto e o respeito ao livre-arbítrio trazem serenidade ao meu ofício.`,
            social: `Reflexão: partilhar comida e materiais antes que o irmão peça fortalece toda a Guilda.`,
            sobrevivencia: `Reflexão: dormir na cama ao anoitecer e manter comida/escudo preserva minha vida para servir melhor.`,
            craft: `Reflexão: preparar bancada, escadas e vidro antes da obra evita retrabalho e eleva a qualidade.`,
            organizacao: `Reflexão: baús limpos e terreno sem buracos tornam a cidade digna para todos os moradores.`,
            sociedade: `Reflexão: cada casa bem feita e cada rua iluminada constrói o legado da nossa civilização.`,
        };
        const text = templates[topCat] || templates.sociedade;
        const refObj = {
            ts: Math.floor(Date.now() / 1000),
            theme: topCat,
            evidence_count: recent.length,
            text,
        };
        this.state.reflections = this.state.reflections || [];
        this.state.reflections.push(refObj);
        if (this.state.reflections.length > 16) this.state.reflections = this.state.reflections.slice(-16);
        this.state.importance_since_reflection = 0;
        this.addMemory(text, 8, topCat, true);
        this.persist(false);
        return refObj;
    }

    /**
     * Rodada 8 (Fé Viva, Gratidão & Rituais Voluntários — Project Sid):
     * Rituais livres de gratidão, dedicação de obra e exame de consciência diante da Voz do Alto.
     */
    performVoluntaryFaithRitual(trigger = 'dawn_gratitude', detail = '') {
        this.state.faith_state = this.state.faith_state || {
            devotion_level: 0.75, serenity: 0.75, free_will_alignment: 1.0, gratitude_count: 0, last_ritual_day: -1, last_midday_day: -1, last_ritual_type: null, chosen_virtue: FAITH_VIRTUES[0], prayers: [],
        };
        const virtueName = this.state.faith_state.chosen_virtue || FAITH_VIRTUES[0];
        const virtueObj = TWELVE_LIVING_VIRTUES.find(v => v.name === virtueName) || TWELVE_LIVING_VIRTUES[0];
        const exp = buildVoluntaryFaithExperience(trigger, this.name, virtueObj, detail);
        const prayer = exp.prayer;
        this.state.faith_state.gratitude_count += 1;
        this.state.faith_state.last_ritual_day = this.state.last_mc_day;
        this.state.faith_state.last_ritual_type = trigger;
        this.state.faith_state.devotion_level = Number(clamp01((this.state.faith_state.devotion_level ?? 0.75) + 0.02).toFixed(2));
        this.state.faith_state.serenity = Number(clamp01((this.state.faith_state.serenity ?? 0.75) + exp.serenityBoost).toFixed(2));
        if (this.state.vitals) {
            this.state.vitals.stress = Number(clamp01((this.state.vitals.stress ?? 0) + exp.stressDelta).toFixed(2));
            this.state.vitals.energy = Number(clamp01((this.state.vitals.energy ?? 1) + exp.energyDelta).toFixed(2));
        }
        this.state.faith_state.prayers = (this.state.faith_state.prayers || []).concat([{
            ts: Math.floor(Date.now() / 1000),
            trigger,
            virtue: virtueName,
            text: prayer,
        }]).slice(-12);
        this.addMemory(prayer, 7, 'fe', false);
        this.persist(false);
        return prayer;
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
        this.addMemory(clean, scoreMemoryImportance(clean, 'sociedade'), classifyThought(clean));
        // V22.0 Psicologia de Conclusão: terminar marcos reais reduz estresse e reforça o hábito de finalizar obras!
        this.state.completed_milestones = Number(this.state.completed_milestones || 0) + 1;
        if (this.state.vitals) {
            this.state.vitals.stress = Math.max(0, Number((Number(this.state.vitals.stress || 0) - 0.12).toFixed(2)));
        }
        if (/casa|pra[cç]a|biblioteca|mercado|ravina|escadaria|estrada|rodoanel/i.test(clean)) {
            this.performVoluntaryFaithRitual('craft_dedication', clean.slice(0, 50));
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
        this.performVoluntaryFaithRitual('wisdom_from_trial', cause);
        this.persist(true);
    }

    recordSleep() {
        this.state.nights_slept += 1;
        this.state.vitals.energy = 1.0;
        this.state.vitals.stress = 0.0;
        this.recordMilestone(`Dormiu seguro na cama individual (noite #${this.state.nights_slept})`);
        this.performVoluntaryFaithRitual('dawn_gratitude');
        // V27.0 Ciclo Noturno de Sonhos REM ($0.00 Free Pool) + Consolidação de Memória Autobiográfica!
        if (this.agent?.bicameral_brain) {
            const mcDay = Math.floor((this.agent?.bot?.time?.age ?? 0) / 24000) || this.state.nights_slept;
            const virtue = this.state.faith_state?.chosen_virtue || 'Harmonia';
            const bestPeer = Object.entries(this.state.social_graph || {})
                .filter(([k]) => k !== this.name)
                .sort((a, b) => (b[1]?.affinity || 0) - (a[1]?.affinity || 0))[0]?.[0] || 'os irmãos da Guilda';
            const fpSnap = this.agent?.society?.state?.frostpunk || {};
            this.agent.bicameral_brain.dreamAndConsolidateNight({
                mcDay,
                virtue,
                socialFavorite: bestPeer,
                weatherLabel: fpSnap.weather?.label || 'Alvorada Serena',
                councilLaw: fpSnap.last_council_session?.law_title || 'Vigília Fraterna',
            }).then((dream) => {
                if (dream?.narrative) {
                    this.recordThought(`[Sonho Noturno] ${dream.narrative} -> Ao acordar: ${dream.morning_aspiration}`, 'fe');
                }
            }).catch(() => {});
        }
    }

    /**
     * V2-#11 & Rodada 10: Atualiza afinidade e confiança no grafo social.
     */
    recordSocialInteraction(peerName, delta = 3, trustDelta = 2) {
        if (!peerName || peerName === this.name) return;
        const cur = this.state.social_graph[peerName] || { affinity: 65, trust: 65, favors_given: 0, favors_received: 0, interactions: 0 };
        cur.affinity = Math.max(10, Math.min(100, (cur.affinity ?? 65) + delta));
        cur.trust = Math.max(10, Math.min(100, (cur.trust ?? 65) + trustDelta));
        cur.interactions = (cur.interactions || 0) + 1;
        this.state.social_graph[peerName] = cur;
        this.persist(false);
    }

    /**
     * Rodada 10: Registra ato concreto de ajuda mútua (doação de comida/material/resgate).
     */
    recordMutualAid(peerName, direction = 'given', detail = '') {
        if (!peerName || peerName === this.name) return;
        this.recordSocialInteraction(peerName, 5, 6);
        const cur = this.state.social_graph[peerName];
        if (direction === 'given') cur.favors_given = (cur.favors_given || 0) + 1;
        else cur.favors_received = (cur.favors_received || 0) + 1;
        const msg = direction === 'given'
            ? `Ajudei ${peerName} (${detail || 'partilha fraterna'}) fortalecendo a confiança da Guilda.`
            : `Recebi ajuda generosa de ${peerName} (${detail || 'apoio'}); sou grato!`;
        this.addMemory(msg, 8, 'social');
        if (direction === 'given') {
            this.performVoluntaryFaithRitual('fraternal_blessing', peerName);
        }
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
     * Formata bloco ultra-compacto para injetar no prompt do agente (Pensamentos, Fé, Agenda e Reflexão).
     */
    formatMindHUD() {
        const v = this.state.vitals;
        const domLabel = DESIRE_LABELS[this.state.dominant_desire] || this.state.dominant_desire;
        const ag = this.state.daily_agenda || {};
        const slotTask = ag.active_slot === 'night'
            ? 'Descansar em paz na cama individual'
            : (ag[ag.active_slot || 'morning'] || ag.midday || '');
        const virtue = this.state.faith_state?.chosen_virtue || '';
        const civicBadge = this.state.civic_role?.badge || (isMayor(this.name) ? 'PREFEITO' : 'CIDADAO');
        const spark = this.state.creative_state?.spark_kind || '';
        const charter = CITIZEN_SOUL_CHARTERS_V26[this.name];
        const soulLine = charter ? `\n• Vocação & Livre-Arbítrio: ${charter.social_role} — cuide da sua saúde/fome/descanso e escolha com propósito!` : '';
        const lastRef = (this.state.reflections || []).slice(-1)[0]?.text || '';
        let bicameralBlock = '';
        if (this.agent?.bicameral_brain) {
            try {
                const bot = this.agent.bot;
                const tod = bot?.time?.timeOfDay ?? 6000;
                const led = this.agent?.society?.state?.ledger || {};
                const fpSnap = this.agent?.society?.state?.frostpunk || {};
                this.agent.bicameral_brain.computeBicameralState({
                    health: bot?.health ?? v.health ?? 20,
                    food: bot?.food ?? v.food ?? 20,
                    isNight: tod >= 12542 && tod <= 23458,
                    hasActiveWorkOrder: Boolean(bot?._activeWorkOrder),
                    totalCookedFood: Number(led.total_cooked_food || 0) + Number(led.total_raw_edible || 0),
                    weatherSeverity: fpSnap.weather?.severity ?? 0,
                    hopePct: fpSnap.metrics?.hope_pct ?? 78,
                    tensionPct: fpSnap.metrics?.tension_pct ?? 22,
                    pos: bot?.entity?.position || null,
                });
                bicameralBlock = this.agent.bicameral_brain.formatBicameralHUD();
            } catch {}
        }
        return (
            `\n[MENTE, VIDA & VONTADES — v2.0] [${civicBadge}] ${this.state.mood} E=${Math.round(v.energy * 100)}% Vontade=${domLabel}` +
            (virtue ? ` | Virtude=${virtue}` : '') +
            (spark ? ` | Arte=${spark}` : '') +
            (slotTask ? ` | Agenda=${slotTask.slice(0, 56)}` : '') +
            soulLine +
            (lastRef ? `\n• ${lastRef.slice(0, 100)}` : '') +
            bicameralBlock
        );
    }
}
