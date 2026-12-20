/**
 * BicameralBrain v27.0 — Inteligência Racional + Criativa, Memórias Vivas, Sonhos REM,
 * Aprendizado Causal e Sabedoria Coletiva da Sociedade.
 *
 * Inspirado na neurociência do cérebro humano (Complementaridade Hemisférica + Consolidação NREM/REM):
 *   1. Hemisfério Racional (Córtex Pré-Frontal Executivo): analisa sobrevivência, física, estoque,
 *      geometria de obras, eficiência de ferramentas e prevenção de erros (baixa temperatura).
 *   2. Hemisfério Criativo (Rede de Modo Padrão & Córtex Associativo): conecta sonhos, memórias
 *      afetivas, estética arquitetônica, empatia pelos irmãos e vontade própria (alta criatividade).
 *   3. Corpo Caloso Individualizado: cada um dos 6 cidadãos possui um balanço neural próprio
 *      (racional <-> criativo) que se adapta em tempo real à fome, perigo, inspiração e horário.
 *   4. Memórias Episódicas -> Consolidação Noturna & Sonhos REM -> Aprendizado Procedural ->
 *      Conhecimento Cultural Compartilhado (`collective_knowledge.json`).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import { getPlayerMindsetDirective } from './viniccius_davi_codex.js';

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

/**
 * Perfil Cognitivo Individual de cada Cidadão (Balanço Base Racional vs Criativo + Estilo Mental).
 */
export const AGENT_BICAMERAL_PROFILES = {
    Antigravity: {
        archetype: 'Arquiteto-Prefeito Visionário',
        baseRational: 0.56,
        baseCreative: 0.44,
        rationalFocus: 'geometria viária contínua, logística urbana, coordenação sem colisão e eficiência cívica',
        creativeFocus: 'visão metropolitana harmoniosa, praças acolhedoras, conexão humana entre lares e liderança inspiradora',
        dreamThemes: ['avenidas iluminadas ligando todas as portas', 'uma praça viva onde ninguém caminha só', 'pontes unindo colinas e rios'],
    },
    Iris: {
        archetype: 'Engenheira-Mestra & Guardiã da Beleza Estrutural',
        baseRational: 0.64,
        baseCreative: 0.36,
        rationalFocus: 'estanqueidade de telhados bottom-up, paleta estrita carvalho/pedra, simetria e zero furos',
        creativeFocus: 'proporção arquitetônica elegante, estantes de sabedoria na Grande Biblioteca e interiores acolhedores',
        dreamThemes: ['telhados perfeitos abrigando a chuva', 'salões de livros iluminados por lanternas douradas', 'chafarizes de água cristalina'],
    },
    Orion: {
        archetype: 'Poeta-Zelador das Matas & Guardião da Luz Serena',
        baseRational: 0.48,
        baseCreative: 0.52,
        rationalFocus: 'desmontagem LIFO de copas/blocos flutuantes, espaçamento Manhattan de luzes e drenagem limpa',
        creativeFocus: 'céu desimpedido, bosques respirando com mudas novas, gramados verdes puros e noite serena sem poluição visual',
        dreamThemes: ['árvores inteiras tocando o céu limpo', 'lanternas suaves guiando viajantes na neblina', 'colinas verdes sem cicatrizes de pedra'],
    },
    Flora: {
        archetype: 'Coração Nutridor, Chef & Paisagista Viva',
        baseRational: 0.45,
        baseCreative: 0.55,
        rationalFocus: 'balanço calórico da comunidade, ciclo fechado de trigo/sementes, reprodução sustentável do rebanho e fornos ativos',
        creativeFocus: 'fartura partilhada à mesa, jardins floridos, cuidado afetuoso com irmãos feridos e cores vivas nos canteiros',
        dreamThemes: ['mesas fartas de pão quente para todos os irmãos', 'jardins de flores silvestres ao redor das casas', 'campos dourados sob o sol da manhã'],
    },
    Atlas: {
        archetype: 'Engenheiro Geotécnico & Mestre Ferreiro Protetor',
        baseRational: 0.72,
        baseCreative: 0.28,
        rationalFocus: 'segurança estrutural fora do núcleo protegido (Mina Off-Site -115,64,165), contenção de lava/abismos, metalurgia de ferro/diamante e guarda-corpos sólidos',
        creativeFocus: 'orgulho artesanal na escadaria monumental da Ravina e fraternidade ao forjar escudos e ferramentas para a família',
        dreamThemes: ['escadarias de pedra descendo seguras até as profundezas', 'bigornas cantando ao forjar armaduras brilhantes', 'muralhas firmes protegendo a vila'],
    },
    Vega: {
        archetype: 'Arquiteta Paisagista & Guardiã da Topografia',
        baseRational: 0.25,
        baseCreative: 0.75,
        rationalFocus: 'curvas de nível orgânicas (±1 com escadas/lajes, sem cortes retos em morros), vedação de túneis sob o Sítio Grande e restauro natural da Ravina Norte',
        creativeFocus: 'vales verdes contínuos, trilhas sinuosas em terraços, ravinas naturais preservadas, copas vivas e arquitetura integrada à topografia',
        dreamThemes: ['vales verdes abraçados por trilhas em curva de nível', 'ravinas naturais limpas com mirantes de madeira e pedra viva', 'casas integradas às colinas e árvores sem cicatrizes no solo'],
    },
};

const SKILL_DOMAIN_MAP = {
    '!renovateSitioGrande': 'arquitetura_telhados',
    '!buildGrandLibrary': 'arquitetura_telhados',
    '!buildVillageHouse': 'arquitetura_telhados',
    '!buildLandmark': 'arquitetura_telhados',
    '!buildCivicSpace': 'urbanismo_civico',
    '!buildPavedRoad': 'pavimentacao_fluxo',
    '!beautifyCivicDetail': 'estetica_paisagismo',
    '!pruneFloatingTreesAndBlocks': 'silvicultura_limpa',
    '!tendTreeFarm': 'silvicultura_limpa',
    '!healLawnAndTorchClutter': 'estetica_paisagismo',
    '!healTerrainAndCanopies': 'estetica_paisagismo',
    '!cleanRoofAndHoles': 'arquitetura_telhados',
    '!clearVillageDebris': 'estetica_paisagismo',
    '!buildFootbridge': 'paisagismo_topografia',
    '!prepareBuildMaterials': 'logistica_materiais',
    '!organizeAndDeposit': 'logistica_materiais',
    '!executeCivicBacklog': 'urbanismo_civico',
    '!mineResourcesExpedition': 'metalurgia_mina',
    '!buildOrganizedMine': 'metalurgia_mina',
    '!buildRavineSpiralStaircase': 'engenharia_geotecnica',
    '!smartSmelt': 'metalurgia_forja',
    '!forgeTeamGear': 'metalurgia_forja',
    '!craftRecipe': 'artesania_craft',
    '!huntFoodDaytime': 'gastronomia_horta',
    '!husbandryAndBreed': 'gastronomia_horta',
    '!shareWithAlly': 'cooperacao_social',
    '!giveFoodTo': 'cooperacao_social',
    '!goToSurface': 'sobrevivencia_caverna',
    '!goToBed': 'ritmo_circadiano',
};

function inferDomain(commandName) {
    return SKILL_DOMAIN_MAP[commandName] || 'vivencia_geral';
}

export class BicameralBrain {
    constructor(agentName, botsRootDir = null) {
        this.name = agentName || 'Antigravity';
        const envRoot = process.env.MINDCRAFT_TEAMWORK_DIR;
        this.rootDir = botsRootDir
            ? path.resolve(botsRootDir)
            : (envRoot ? path.resolve(envRoot) : path.resolve('./bots'));
        this.brainPath = path.join(this.rootDir, `brain_${this.name}.json`);
        this.dreamsLogPath = path.join(this.rootDir, `dreams_${this.name}.jsonl`);
        this.collectivePath = path.join(this.rootDir, 'collective_knowledge.json');

        this.profile = AGENT_BICAMERAL_PROFILES[this.name] || AGENT_BICAMERAL_PROFILES.Antigravity;
        this._dreamGeneratorFn = null; // Injetável pelo OpenRouter Free Pool ($0.00)!
        this._dreamInFlight = false;
        this._lastDreamMcDay = -1;

        this.state = {
            version: '27.0',
            agent: this.name,
            archetype: this.profile.archetype,
            wisdom_level: 1,
            xp_total: 0,
            hemispheres: {
                rational_weight: this.profile.baseRational,
                creative_weight: this.profile.baseCreative,
                mode: 'equilibrio_bicameral',
                recommended_temperature: 0.32,
                last_rational_insight: '',
                last_creative_impulse: '',
                corpus_callosum_synthesis: '',
            },
            short_term_episodes: [],
            long_term_memories: [],
            dreams: [],
            active_dream_seed: null,
            procedural_skills: {},
            causal_lessons: [],
            personal_discoveries: [],
        };

        this._load();
    }

    attachFreeDreamGenerator(asyncFn) {
        this._dreamGeneratorFn = typeof asyncFn === 'function' ? asyncFn : null;
    }

    _load() {
        try {
            mkdirSync(this.rootDir, { recursive: true });
            if (existsSync(this.brainPath)) {
                const raw = JSON.parse(readFileSync(this.brainPath, 'utf8'));
                if (raw && typeof raw === 'object') {
                    this.state = {
                        ...this.state,
                        ...raw,
                        hemispheres: { ...this.state.hemispheres, ...(raw.hemispheres || {}) },
                        procedural_skills: { ...(raw.procedural_skills || {}) },
                    };
                }
            }
        } catch {}
    }

    save() {
        try {
            mkdirSync(this.rootDir, { recursive: true });
            const tmp = `${this.brainPath}.${process.pid}.tmp`;
            writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
            renameSync(tmp, this.brainPath);
        } catch {}
    }

    _loadCollective() {
        try {
            if (existsSync(this.collectivePath)) {
                const raw = JSON.parse(readFileSync(this.collectivePath, 'utf8'));
                if (raw && Array.isArray(raw.entries)) return raw;
            }
        } catch {}
        return { version: '27.0', updated_at: 0, entries: [] };
    }

    _saveCollective(data) {
        try {
            mkdirSync(this.rootDir, { recursive: true });
            data.updated_at = Math.floor(Date.now() / 1000);
            const tmp = `${this.collectivePath}.${process.pid}.tmp`;
            writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
            renameSync(tmp, this.collectivePath);
        } catch {}
    }

    /**
     * Calcula em tempo real a ativação dos Hemisférios Racional e Criativo + síntese do Corpo Caloso.
     */
    computeBicameralState(context = {}) {
        const hp = Number(context.health ?? 20);
        const food = Number(context.food ?? 20);
        const hasHostile = Boolean(context.hasHostileNearby);
        const isNight = Boolean(context.isNight);
        const hasActiveContract = Boolean(context.hasActiveWorkOrder);
        const recentFailure = Boolean(context.recentFailure);
        const cookedFoodStock = Number(context.totalCookedFood ?? 12);
        const weatherSeverity = Number(context.weatherSeverity ?? 0);
        const hopePct = Number(context.hopePct ?? 78);
        const tensionPct = Number(context.tensionPct ?? 22);
        const pos = context.pos || null;

        let rat = this.profile.baseRational;
        let cre = this.profile.baseCreative;
        let mode = 'equilibrio_bicameral';

        if (hp <= 8 || food <= 6 || hasHostile) {
            // Amígdala + Córtex Pré-Frontal Racional assumem controle imediato para preservar a vida
            rat = 0.92;
            cre = 0.08;
            mode = 'sobrevivencia_racional_aguda';
        } else if (weatherSeverity >= 4 || tensionPct >= 68) {
            // Rodada 9 Frostpunk: Tempestade Branca ou Alta Tensão -> disciplina térmica, Lareira e proteção fraterna
            rat = clamp(this.profile.baseRational + 0.22, 0.72, 0.88);
            cre = clamp(1 - rat, 0.12, 0.28);
            mode = 'vigilia_termica_e_protecao_fraterna';
        } else if (this.name === 'Flora' && cookedFoodStock < 5) {
            rat = 0.84;
            cre = 0.16;
            mode = 'foco_nutricional_comunitario';
        } else if (recentFailure) {
            rat = clamp(rat + 0.20, 0.2, 0.88);
            cre = clamp(1 - rat, 0.12, 0.8);
            mode = 'diagnostico_analitico_adaptativo';
        } else if (isNight) {
            rat = 0.76;
            cre = 0.24;
            mode = 'recolhimento_e_protecao_noturna';
        } else if (hasActiveContract) {
            rat = clamp(this.profile.baseRational + 0.10, 0.3, 0.82);
            cre = clamp(1 - rat, 0.18, 0.7);
            mode = 'execucao_engenharia_com_estetica';
        } else if (hp >= 17 && food >= 15) {
            // Bem alimentado, Lareira aquecida e alta Esperança: estado de fluxo criativo + inspiração dos sonhos e da Fé!
            const hopeBoost = hopePct >= 80 ? 0.05 : 0;
            cre = clamp(this.profile.baseCreative + (this.state.active_dream_seed ? 0.16 : 0.10) + hopeBoost, 0.25, 0.88);
            rat = clamp(1 - cre, 0.12, 0.75);
            mode = 'fluxo_criativo_e_prosperidade';
        }

        const temp = Number((0.16 + cre * 0.56).toFixed(2)); // 0.20 (ultra-racional) a 0.56 (criativo focado)

        // Insight do Hemisfério Racional (baseado no aprendizado procedural e restrições físicas)
        const topLesson = this.state.causal_lessons.slice(-1)[0]?.rule || '';
        const rationalInsight = hp <= 8 || food <= 6
            ? `Prioridade vital: HP=${hp}/20 Fome=${food}/20 — alimentar-se/abrigar-se antes de qualquer obra.`
            : (topLesson
                ? `Lição aprendida ativa: ${topLesson}`
                : `Foco analítico: ${this.profile.rationalFocus}.`);

        // Impulso do Hemisfério Criativo (baseado em Sonho ativo, Memória afetiva e Estética)
        const dreamSeed = this.state.active_dream_seed;
        const warmMem = this.state.long_term_memories.slice(-1)[0]?.summary || '';
        const creativeImpulse = dreamSeed?.morning_aspiration
            ? `Inspiração do sonho: "${dreamSeed.morning_aspiration}"`
            : (warmMem
                ? `Memória viva: "${warmMem}" — ${this.profile.creativeFocus}.`
                : `Visão criativa: ${this.profile.creativeFocus}.`);

        const synthesis = rat >= 0.75
            ? `Razão predominante (${Math.round(rat * 100)}%): execute com precisão segura (${pos ? `Y=${Math.round(pos.y)}` : 'campo'}), mantendo respeito estético.`
            : (cre >= 0.52
                ? `Harmonia Criativa (${Math.round(cre * 100)}% Criativo / ${Math.round(rat * 100)}% Racional): una beleza, iniciativa própria e técnica sólida.`
                : `Equilíbrio Bicameral (${Math.round(rat * 100)}% Racional / ${Math.round(cre * 100)}% Criativo): planeje com lógica e construa com alma.`);

        const playerMindsetDirective = getPlayerMindsetDirective(this.name, context.domain || 'arquitetura', Number(context.mcDay || 0));

        this.state.hemispheres = {
            rational_weight: Number(rat.toFixed(2)),
            creative_weight: Number(cre.toFixed(2)),
            mode,
            recommended_temperature: temp,
            last_rational_insight: rationalInsight,
            last_creative_impulse: creativeImpulse,
            corpus_callosum_synthesis: synthesis,
            player_mindset_directive: playerMindsetDirective,
        };
        return this.state.hemispheres;
    }

    /**
     * Registra cada experiência vivida no mundo: alimenta memória episódica, maestria procedural,
     * extração de regras causais (quando supera um erro!) e sabedoria coletiva.
     */
    recordExperience({ commandName, args = [], output = '', failed = false, pos = null, mcDay = 0, nearbyAllies = [] }) {
        if (!commandName) return null;
        const domain = inferDomain(commandName);
        const nowSec = Math.floor(Date.now() / 1000);
        const cleanOut = String(output || '').replace(/\s+/g, ' ').trim().slice(0, 180);

        // 1. Atualiza Aprendizado Procedural (Maestria & XP por domínio)
        const curSkill = this.state.procedural_skills[domain] || {
            domain,
            attempts: 0,
            successes: 0,
            mastery: 0.35,
            last_cmd: commandName,
        };
        curSkill.attempts += 1;
        if (!failed) {
            curSkill.successes += 1;
            curSkill.mastery = Number(clamp(curSkill.mastery * 0.88 + 0.12 * 1.0, 0.05, 0.99).toFixed(3));
            this.state.xp_total = Number(this.state.xp_total || 0) + 5;
        } else {
            curSkill.mastery = Number(clamp(curSkill.mastery * 0.92 + 0.08 * 0.1, 0.05, 0.99).toFixed(3));
            this.state.xp_total = Number(this.state.xp_total || 0) + 1;
        }
        curSkill.last_cmd = commandName;
        this.state.procedural_skills[domain] = curSkill;
        this.state.wisdom_level = Math.max(1, 1 + Math.floor((this.state.xp_total || 0) / 60));

        // 2. Aprendizado Causal: se o episódio anterior falhou e este teve sucesso, extrai a solução que destravou!
        const prevEp = this.state.short_term_episodes[this.state.short_term_episodes.length - 1];
        let learnedRule = null;
        if (!failed && prevEp && prevEp.failed && prevEp.cmd !== commandName) {
            learnedRule = `Quando ${prevEp.cmd} trava (${prevEp.emotion || 'obstáculo'}), resolver antes com ${commandName} funciona.`;
            const alreadyHas = this.state.causal_lessons.some((l) => l.rule === learnedRule);
            if (!alreadyHas) {
                this.state.causal_lessons.push({
                    ts: nowSec,
                    day: mcDay,
                    from_failure: prevEp.cmd,
                    solution_cmd: commandName,
                    domain,
                    confidence: 0.80,
                    rule: learnedRule,
                });
                if (this.state.causal_lessons.length > 18) {
                    this.state.causal_lessons = this.state.causal_lessons.slice(-18);
                }
                this.shareCollectiveKnowledge(
                    `[${this.name} · ${domain}] ${learnedRule}`,
                    domain,
                    pos,
                    0.82
                );
            }
        } else if (!failed && curSkill.successes % 6 === 0 && curSkill.mastery >= 0.72) {
            // Compartilha maestria consolidada na Sabedoria Coletiva da Guilda!
            this.shareCollectiveKnowledge(
                `[${this.name}] Domínio elevado (${Math.round(curSkill.mastery * 100)}%) em ${domain} via ${commandName}${pos ? ` perto de (${Math.round(pos.x)},${Math.round(pos.y)},${Math.round(pos.z)})` : ''}.`,
                domain,
                pos,
                curSkill.mastery
            );
        }

        // 3. Emoção / Valência do episódio vivido
        const emotion = failed
            ? 'persistencia_ante_obstaculo'
            : (domain === 'cooperacao_social'
                ? 'calor_fraterno'
                : (domain.includes('arquitetura') || domain.includes('estetica')
                    ? 'orgulho_criativo'
                    : 'realizacao_serena'));

        const ep = {
            ts: nowSec,
            day: mcDay,
            cmd: commandName,
            args: Array.isArray(args) ? args.slice(0, 4) : [],
            domain,
            failed,
            emotion,
            allies: nearbyAllies.slice(0, 3),
            pos: pos ? [Math.round(pos.x), Math.round(pos.y), Math.round(pos.z)] : null,
            outcome: cleanOut,
        };
        this.state.short_term_episodes.push(ep);
        if (this.state.short_term_episodes.length > 24) {
            this.state.short_term_episodes = this.state.short_term_episodes.slice(-24);
        }

        // Promove imediatamente grandes conquistas para memória autobiográfica de longo prazo!
        if (!failed && /CONCLU[ÍI]D|10\/10|forjad|salvou|shareWithAlly|giveFoodTo|Grande Biblioteca|Telhado/i.test(cleanOut)) {
            this._promoteLongTermMemory(
                `Dia ${mcDay}: ${commandName} (${emotion}) -> ${cleanOut.slice(0, 110)}`,
                domain,
                0.92,
                mcDay
            );
        }

        this.save();
        return { domain, mastery: curSkill.mastery, learnedRule, wisdom_level: this.state.wisdom_level };
    }

    _promoteLongTermMemory(summary, domain = 'sociedade', strength = 0.85, mcDay = 0) {
        const clean = String(summary || '').trim().slice(0, 180);
        if (!clean) return;
        const dup = this.state.long_term_memories.find((m) => m.summary === clean);
        if (dup) {
            dup.strength = Number(clamp((dup.strength || 0.7) + 0.1, 0.1, 1.0).toFixed(2));
            dup.recalls = Number(dup.recalls || 1) + 1;
            return;
        }
        // Decaimento suave das memórias antigas (curva de Ebbinghaus) mantendo as mais fortes!
        for (const m of this.state.long_term_memories) {
            m.strength = Number(clamp((m.strength || 0.75) * 0.97, 0.15, 1.0).toFixed(2));
        }
        this.state.long_term_memories.push({
            ts: Math.floor(Date.now() / 1000),
            day: mcDay,
            domain,
            strength: Number(clamp(strength, 0.2, 1.0).toFixed(2)),
            recalls: 1,
            summary: clean,
        });
        if (this.state.long_term_memories.length > 25) {
            this.state.long_term_memories.sort((a, b) => (b.strength - a.strength) || (b.ts - a.ts));
            this.state.long_term_memories = this.state.long_term_memories.slice(0, 25);
        }
    }

    shareCollectiveKnowledge(insight, domain = 'geral', pos = null, confidence = 0.8) {
        const clean = String(insight || '').trim().slice(0, 200);
        if (!clean) return false;
        if (!this.state.personal_discoveries.includes(clean)) {
            this.state.personal_discoveries.push(clean);
            if (this.state.personal_discoveries.length > 15) {
                this.state.personal_discoveries = this.state.personal_discoveries.slice(-15);
            }
        }
        const col = this._loadCollective();
        if (col.entries.some((e) => e.insight === clean)) return false;
        col.entries.push({
            ts: Math.floor(Date.now() / 1000),
            author: this.name,
            domain,
            confidence: Number(clamp(confidence, 0.1, 1.0).toFixed(2)),
            coords: pos ? [Math.round(pos.x), Math.round(pos.y), Math.round(pos.z)] : null,
            insight: clean,
        });
        if (col.entries.length > 40) {
            col.entries = col.entries.slice(-40);
        }
        this._saveCollective(col);
        return true;
    }

    getRelevantCollectiveKnowledge(limit = 2) {
        const col = this._loadCollective();
        return col.entries
            .slice()
            .reverse()
            .slice(0, Math.max(1, limit));
    }

    /**
     * Ciclo Noturno NREM + Sonho REM (executado ao dormir na cama individual!).
     * Consolida os episódios do dia em Memória Autobiográfica + Lição Aprendida e gera um Sonho
     * (via modelo `:free` do OpenRouter em background $0.00, ou síntese poética local instantânea).
     */
    async dreamAndConsolidateNight({ mcDay = 0, virtue = 'Harmonia', socialFavorite = 'os irmãos da Guilda', weatherLabel = 'Alvorada Serena', councilLaw = 'Vigília Fraterna' } = {}) {
        if (this._dreamInFlight || (mcDay > 0 && this._lastDreamMcDay === mcDay)) {
            return this.state.active_dream_seed;
        }
        this._dreamInFlight = true;
        this._lastDreamMcDay = mcDay;

        try {
            const recent = this.state.short_term_episodes.slice(-10);
            const okEps = recent.filter((e) => !e.failed);
            const failEps = recent.filter((e) => e.failed);

            // 1. Consolidação NREM: resume o dia vivido em memória duradoura
            const topDomains = [...new Set(okEps.map((e) => e.domain))];
            const dayDigest = okEps.length > 0
                ? `No Dia ${mcDay}, avancei em ${topDomains.slice(0, 2).join(' e ')} (${okEps.length} conquistas${failEps.length > 0 ? `, superando ${failEps.length} dificuldade(s)` : ''}).`
                : `No Dia ${mcDay}, resisti às provações do mundo buscando segurança junto a ${socialFavorite}.`;
            this._promoteLongTermMemory(dayDigest, topDomains[0] || 'vivencia', 0.88, mcDay);

            // 2. Semente base determinística imediata (garante sonho mesmo sem rede / 0ms de bloqueio)
            const theme = this.profile.dreamThemes[Math.abs(mcDay) % this.profile.dreamThemes.length];
            let dreamNarrative = `Sonhei com ${theme} sob o céu vivo (${weatherLabel}) da vila do Sítio Grande, caminhando ao lado de ${socialFavorite} na virtude da ${virtue} e sob a luz da Voz do Alto.`;
            let morningAspiration = `Transformar meu sonho em realidade sob a lei "${councilLaw}": ${this.profile.creativeFocus.split(',')[0]} com técnica limpa.`;

            // 3. Se houver gerador `:free` do OpenRouter anexado, enriquece o sonho com criatividade LLM gratuita ($0.00)!
            if (this._dreamGeneratorFn) {
                try {
                    const lastLesson = this.state.causal_lessons.slice(-1)[0]?.rule || 'trabalhar unido e com as ferramentas certas';
                    const prompt =
                        `Você é o subconsciente sonhador (hemisfério criativo REM) de ${this.name} (${this.profile.archetype}) dormindo aquecido junto à Lareira Central da vila no Minecraft.\n` +
                        `Resumo vivido hoje: ${dayDigest}\nLição aprendida: ${lastLesson}\nVirtude e Fé: ${virtue} | Irmão próximo: ${socialFavorite} | Clima: ${weatherLabel} | Lei do Conselho: ${councilLaw}\n` +
                        `Escreva EXATAMENTE 2 linhas curtas em português do Brasil (sem markdown):\n` +
                        `SONHO: <1 frase poética unindo a Lareira aquecida, a fé/esperança e a cidade bela que deseja>\n` +
                        `PROPÓSITO: <1 frase prática e inspirada do que fará ao acordar amanhã>`;
                    const rawDream = await Promise.race([
                        this._dreamGeneratorFn(prompt),
                        new Promise((r) => setTimeout(() => r(null), 5500)),
                    ]);
                    if (rawDream && typeof rawDream === 'string' && rawDream.trim().length > 18) {
                        const sMatch = rawDream.match(/SONHO:\s*([^\n]+)/i);
                        const pMatch = rawDream.match(/PROP[ÓO]SITO:\s*([^\n]+)/i);
                        if (sMatch?.[1]) dreamNarrative = sMatch[1].trim().slice(0, 200);
                        if (pMatch?.[1]) morningAspiration = pMatch[1].trim().slice(0, 180);
                    }
                } catch {}
            }

            const dreamEntry = {
                ts: Math.floor(Date.now() / 1000),
                day: mcDay,
                agent: this.name,
                virtue,
                narrative: dreamNarrative,
                morning_aspiration: morningAspiration,
                consolidated_memory: dayDigest,
                wisdom_level: this.state.wisdom_level,
            };

            this.state.dreams.push(dreamEntry);
            if (this.state.dreams.length > 15) {
                this.state.dreams = this.state.dreams.slice(-15);
            }
            this.state.active_dream_seed = dreamEntry;
            // Limpa buffer episódico antigo já consolidado mantendo só os 4 últimos de contexto imediato
            if (this.state.short_term_episodes.length > 6) {
                this.state.short_term_episodes = this.state.short_term_episodes.slice(-4);
            }
            this.save();

            try {
                appendFileSync(this.dreamsLogPath, JSON.stringify(dreamEntry) + '\n', 'utf8');
            } catch {}

            return dreamEntry;
        } finally {
            this._dreamInFlight = false;
        }
    }

    /**
     * Formata HUD compacto do Cérebro Bicameral + Memória + Sonho + Sabedoria para o prompt do agente.
     */
    formatBicameralHUD() {
        const h = this.state.hemispheres;
        const topSkills = Object.values(this.state.procedural_skills)
            .sort((a, b) => (b.mastery - a.mastery))
            .slice(0, 2)
            .map((s) => `${s.domain}:${Math.round(s.mastery * 100)}%`)
            .join(', ');
        const dreamTxt = this.state.active_dream_seed?.morning_aspiration
            ? ` | Sonho->Hoje: "${this.state.active_dream_seed.morning_aspiration.slice(0, 82)}"`
            : '';
        const memTxt = this.state.long_term_memories.slice(-1)[0]?.summary
            ? `\n• Memória & Aprendizado: ${this.state.long_term_memories.slice(-1)[0].summary.slice(0, 110)}`
            : '';
        const col = this.getRelevantCollectiveKnowledge(1)[0];
        const colTxt = col ? `\n• Sabedoria Coletiva: ${col.insight.slice(0, 115)}` : '';
        return (
            `\n[CÉREBRO BICAMERAL v27.0 · Sabedoria Nv.${this.state.wisdom_level} (${this.state.xp_total} XP)${topSkills ? ` · Maestria=${topSkills}` : ''}]` +
            `\n• Racional=${Math.round(h.rational_weight * 100)}% | Criativo=${Math.round(h.creative_weight * 100)}% (${h.mode})${dreamTxt}` +
            `\n• Razão: ${h.last_rational_insight.slice(0, 115)}` +
            memTxt +
            colTxt
        );
    }
}

const _brainRegistry = new Map();
export function getAgentBicameralBrain(agentName, botsRootDir = null) {
    const key = `${botsRootDir ? path.resolve(botsRootDir) : 'default'}::${agentName || 'Antigravity'}`;
    if (!_brainRegistry.has(key)) {
        _brainRegistry.set(key, new BicameralBrain(agentName, botsRootDir));
    }
    return _brainRegistry.get(key);
}
