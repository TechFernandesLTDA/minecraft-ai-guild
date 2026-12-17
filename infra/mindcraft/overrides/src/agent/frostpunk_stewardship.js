/**
 * FrostpunkStewardshipEngine v32.0 — 10 Rodadas de Evolução Social e Cognitiva (Frostpunk 1 & 2)
 * Integradas 100% com a Voz de Deus (Fé & Livre-Arbítrio), os 10 Mandamentos, 30 Boas Práticas,
 * Hierarquia & Responsabilidades, Assembleias de Alvorada, Cérebro Bicameral e Sonhos REM.
 *
 * Princípio Inegociável: NADA do que a sociedade conquistou é substituído ou deixado de fora.
 * A resiliência de Frostpunk 1 (Gerador/Lareira Central, Esperança, Descontentamento, Clima, Livro das Leis,
 * Batedores e Promessas) e a profundidade política de Frostpunk 2 (Salão do Conselho com 5 Votos, Confiança,
 * Tensão, Zeitgeist Ético e 6 Distritos Operacionais) somam-se à Fé Viva, aos Sonhos e à Fraternidade.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';

const clampNum = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

export const VANILLA_MINECRAFT_ROUNDS_V46 = Object.freeze([
    { round: 1, code: 'VN-R01', title: 'Clima & Tempo 100% Nativos do Minecraft Vanilla (Zero Nevasca Falsa)' },
    { round: 2, code: 'VN-R02', title: 'Desbloqueio do Cérebro Bicameral Diurno (Saída Imediata para Obras)' },
    { round: 3, code: 'VN-R03', title: 'Fornalhas & Fogueira Comunitária Vanilla (Sem Paralisia Térmica)' },
    { round: 4, code: 'VN-R04', title: 'Prioridade de Trabalho Diurno Livre no Backlog do Prefeito' },
    { round: 5, code: 'VN-R05', title: 'Sonhos REM 100% Nativos do Mundo Minecraft (Sol, Chuva, Obras & Fé)' },
    { round: 6, code: 'VN-R06', title: 'Salão do Conselho 5/5 & 12 Leis Cívicas Adaptadas ao Survival Vanilla' },
    { round: 7, code: 'VN-R07', title: 'Remoção de Neve Artificial & Anéis Térmicos Falsos no Viewer 3D' },
    { round: 8, code: 'VN-R08', title: 'HUD & Topbar 100% Minecraft Vanilla no Mirantia 3D (Relógio Solar + Chuva Real)' },
    { round: 9, code: 'VN-R09', title: 'Liberação Imediata dos 5 Cidadãos no Servidor Live via Voz do Alto' },
    { round: 10, code: 'VN-R10', title: 'Validação Integral (Seção 18 + 45 Testes Python) & Deploy Zero-Downtime' },
]);

export const FROSTPUNK_10_EVOLUTION_ROUNDS = [
    { round: 1, code: 'FP-R01', title: 'Lareira Central da Alvorada (Gerador Térmico Nv.1-4 & Autonomia de Combustível)' },
    { round: 2, code: 'FP-R02', title: 'Termômetros Sociais Vivos (Esperança, Descontentamento, Confiança & Tensão)' },
    { round: 3, code: 'FP-R03', title: 'Livro das Leis Éticas (12 Leis sob os 10 Mandamentos e o Livre-Arbítrio)' },
    { round: 4, code: 'FP-R04', title: 'Salão do Conselho na Assembleia de Alvorada (5 Correntes & Votação Nominal)' },
    { round: 5, code: 'FP-R05', title: 'Promessas Solenes do Steward/Prefeito com Prestação de Contas Real' },
    { round: 6, code: 'FP-R06', title: 'Barômetro & Ciclos de Frente Fria / Tempestade da Alvorada (-30°C a +20°C)' },
    { round: 7, code: 'FP-R07', title: '6 Distritos Operacionais Especializados (Frostpunk 2 Districts & Eficiência)' },
    { round: 8, code: 'FP-R08', title: 'Protocolo de Expedições Seguras & Retorno à Lareira antes do Anoitecer' },
    { round: 9, code: 'FP-R09', title: 'Sinergia Fé + Sonhos REM + Resiliência Térmica no Cérebro Bicameral' },
    { round: 10, code: 'FP-R10', title: 'Telemetria Frostpunk + Cities: Skylines + The Sims ao Vivo no Mirantia 3D' },
];

/**
 * Rodada 4 (FP-R04): As 5 Correntes / Guildas do Salão do Conselho (Frostpunk 2 Zeitgeist Ético),
 * preservando a vocação, alma e responsabilidade de cada um dos 5 cidadãos.
 */
export const COUNCIL_FACTIONS_BY_AGENT = {
    Antigravity: {
        faction: 'Ordem Cívica & Harmonia Metropolitana',
        seatTitle: 'Steward & Prefeito (N1)',
        ethos: 'União entre infraestrutura contínua, respeito aos 10 Mandamentos e cumprimento de promessas públicas.',
        preferredPillar: 'ordem_fraterna',
    },
    Iris: {
        faction: 'Guilda dos Maquinistas & Arquitetos',
        seatTitle: 'Chanceler de Engenharia (N2)',
        ethos: 'Progresso técnico, telhados selados contra tempestades, Grande Biblioteca e logística precisa.',
        preferredPillar: 'progresso_tecnico',
    },
    Orion: {
        faction: 'Guardiões da Floresta & da Luz Serena',
        seatTitle: 'Tribuno de Adaptação & Zeladoria (N3)',
        ethos: 'Adaptação sustentável, bosques renováveis, lanternas acesas na neblina e solo sem cicatrizes.',
        preferredPillar: 'adaptacao_sustentavel',
    },
    Flora: {
        faction: 'Irmandade da Lareira & da Vida',
        seatTitle: 'Guardiã da Fé, Nutrição & Cuidado (N3)',
        ethos: 'Ninguém passa fome nem frio: fornos quentes, pão partilhado, oração de gratidão e socorro aos feridos.',
        preferredPillar: 'fe_e_cuidado',
    },
    Atlas: {
        faction: 'Forjadores das Profundezas',
        seatTitle: 'Mestre da Forja & Escudo Civil (N3)',
        ethos: 'Carvão na Lareira Central, ferro e diamante nas mãos da equipe e escadarias seguras nas minas.',
        preferredPillar: 'progresso_tecnico',
    },
};

/**
 * Rodada 3 (FP-R03): O Livro das 12 Leis da Nova Alvorada.
 * Todas as leis respeitam os 10 Mandamentos e a cláusula de consciência (zero leis tirânicas).
 */
export const BOOK_OF_LAWS = [
    {
        id: 'LAW-01',
        pillar: 'fe_e_cuidado',
        title: 'Mesa Quente da Fraternidade',
        summary: 'Prioriza fornos acesos e distribuição de carnes assadas e pães antes de obras monumentais quando o estoque cai.',
        mandateRef: 'Mandamentos 1 e 8 (Honra a vida e partilha a abundância)',
        hopeBonus: 6,
        tensionDrop: 5,
        triggerBottleneck: 'comida_assada_baixa',
        recommendedAction: '!huntFoodDaytime(4) -> !smartSmelt()',
    },
    {
        id: 'LAW-02',
        pillar: 'adaptacao_sustentavel',
        title: 'Autonomia de Carvão & Lareira Viva',
        summary: 'Converte toras excedentes dos Bosques Sustentáveis em carvão vegetal sempre que o carvão mineral baixar de 12.',
        mandateRef: 'Mandamento 6 (Colhe com gratidão e devolve à natureza)',
        hopeBonus: 5,
        tensionDrop: 6,
        triggerBottleneck: 'carvao_combustivel_baixo',
        recommendedAction: '!tendTreeFarm("west") -> !smartSmelt()',
    },
    {
        id: 'LAW-03',
        pillar: 'progresso_tecnico',
        title: 'Padronização Metalúrgica & Escudos 5/5',
        summary: 'Determina fundição em lote e forja solidária de ferramentas de ferro/diamante e escudos para todos os 5 irmãos.',
        mandateRef: 'Boa Prática 27 (Evolui o equipamento de todos os 5 irmãos em conjunto)',
        hopeBonus: 6,
        tensionDrop: 5,
        triggerBottleneck: 'ferro_insuficiente',
        recommendedAction: '!mineResourcesExpedition(10) -> !forgeTeamGear()',
    },
    {
        id: 'LAW-04',
        pillar: 'fe_e_cuidado',
        title: 'Vigília da Voz do Alto & Sonhos Consagrados',
        summary: 'Une a oração voluntária da alvorada e a inspiração dos sonhos REM noturnos como bússola moral contra o desânimo.',
        mandateRef: 'Mandamento 10 (Liberdade de consciência na ordem e beleza)',
        hopeBonus: 9,
        tensionDrop: 7,
        triggerBottleneck: null,
        recommendedAction: '!craftGuildComfortAndBeds(6)',
    },
    {
        id: 'LAW-05',
        pillar: 'progresso_tecnico',
        title: 'Abrigos Térmicos Estanques 10/10',
        summary: 'Veda furos em telhados e paredes da Casa Grande, Grande Biblioteca e 5 chalés antes das frentes frias noturnas.',
        mandateRef: 'Mandamentos 3 e 5 (Constrói com propósito o teu lar conectado à praça)',
        hopeBonus: 7,
        tensionDrop: 4,
        triggerBottleneck: null,
        recommendedAction: '!renovateSitioGrande()',
    },
    {
        id: 'LAW-06',
        pillar: 'ordem_fraterna',
        title: 'Socorro Único & Casa de Cura Solidária',
        summary: 'Designa imediatamente o irmão saudável mais próximo para levar alimento ao ferido sem paralisar os demais distritos.',
        mandateRef: 'Boa Prática 3 (Socorre primeiro quem está em perigo ou com fome crítica)',
        hopeBonus: 8,
        tensionDrop: 8,
        triggerBottleneck: 'emergencia_vital',
        recommendedAction: '!shareWithAlly',
    },
    {
        id: 'LAW-07',
        pillar: 'adaptacao_sustentavel',
        title: 'Silvicultura de Ciclo Fechado & Céu Limpo',
        summary: 'Proíbe copas de árvores flutuantes e garante replantio contínuo nos Bosques Leste e Oeste.',
        mandateRef: 'Mandamentos 2 e 6 (Deixa a terra mais bela e replanta mudas)',
        hopeBonus: 5,
        tensionDrop: 3,
        triggerBottleneck: 'madeira_baixa',
        recommendedAction: '!pruneFloatingTreesAndBlocks(-4, 218, 26)',
    },
    {
        id: 'LAW-08',
        pillar: 'ordem_fraterna',
        title: 'Avenidas Aquecidas por Postes de Lanterna',
        summary: 'Substitui tochas caóticas no gramado por rotas pavimentadas largas e postes espaçados guiando o retorno noturno.',
        mandateRef: 'Mandamento 9 (Identifica o trabalho com caminhos e luzes)',
        hopeBonus: 6,
        tensionDrop: 4,
        triggerBottleneck: null,
        recommendedAction: '!buildPavedRoad(5, 216, 62, 216, 64)',
    },
    {
        id: 'LAW-09',
        pillar: 'progresso_tecnico',
        title: 'Academia Viva da Grande Biblioteca',
        summary: 'Consolida lições causais, memórias e descobertas dos 5 cérebros bicamerais como patrimônio eterno da cidade.',
        mandateRef: 'Mandamento 7 (Aprende com cada erro com humildade)',
        hopeBonus: 7,
        tensionDrop: 3,
        triggerBottleneck: null,
        recommendedAction: '!buildGrandLibrary()',
    },
    {
        id: 'LAW-10',
        pillar: 'ordem_fraterna',
        title: 'Entreposto Franco do Mercado Leste',
        summary: 'Mantém reserva estratégica compartilhada nas bancas do Mercado Leste para abastecer obras distantes.',
        mandateRef: 'Mandamento 8 (Partilha a abundância antes que o outro precise pedir)',
        hopeBonus: 5,
        tensionDrop: 4,
        triggerBottleneck: 'mercado_leste_vazio',
        recommendedAction: '!buildCivicSpace("market", 42, 64, 236)',
    },
    {
        id: 'LAW-11',
        pillar: 'adaptacao_sustentavel',
        title: 'Expedições Seguras & Retorno ao Pôr do Sol',
        summary: 'Exige ferramenta, comida e retorno do subsolo antes do anoitecer para repouso sincronizado nas 6 camas.',
        mandateRef: 'Mandamento 1 (Honra a tua vida e o teu descanso ao anoitecer)',
        hopeBonus: 7,
        tensionDrop: 6,
        triggerBottleneck: null,
        recommendedAction: '!goToSurface()',
    },
    {
        id: 'LAW-12',
        pillar: 'fe_e_cuidado',
        title: 'Festival da Alvorada & Jardins de Esperança',
        summary: 'Em dias de superávit e céu claro, dedica tempo livre a flores, praças, bancos e celebração fraterna.',
        mandateRef: 'Mandamento 2 e 10 (Beleza escolhida em liberdade)',
        hopeBonus: 10,
        tensionDrop: 6,
        triggerBottleneck: null,
        recommendedAction: '!beautifyCivicDetail("pocket_garden")',
    },
];

/**
 * VN-R01 (v46.0): Clima & Tempo 100% Nativos do Minecraft Vanilla.
 * Usa exclusivamente o ciclo solar real (timeOfDay) e o clima real do servidor (chuva/trovoada nativa),
 * sem jamais simular nevascas artificiais nem temperaturas negativas falsas em planície!
 */
export function computeWeatherForecast(mcDay = 0, timeOfDay = 6000, nativeWeather = null) {
    const tod = ((Number(timeOfDay || 0) % 24000) + 24000) % 24000;
    const isNight = tod >= 12542 && tod <= 23458;
    const isDusk = tod >= 11200 && tod < 12542;
    const isDawn = tod < 1500 || tod > 23458;
    const isRaining = Boolean(nativeWeather?.isRaining);
    const isThundering = Boolean(nativeWeather?.isThundering);

    let stageId = 'vanilla_day';
    let label = 'Dia Claro';
    let severity = 0;
    let advice = 'Clima nativo do Minecraft: dia limpo para construir telhados, estradas, fazendas e explorar minas!';

    if (isThundering) {
        stageId = 'vanilla_thunder';
        label = 'Tempestade com Raios';
        severity = 2;
        advice = 'Trovoada nativa do Minecraft: redobre atenção com mobs e abrigue-se se o HP estiver baixo.';
    } else if (isRaining) {
        stageId = 'vanilla_rain';
        label = isNight ? 'Chuva Noturna' : 'Chuva Nativa';
        severity = 1;
        advice = 'Chuva nativa do Minecraft: obras seguem normalmente; ótimo momento para fechar telhados e cultivar.';
    } else if (isNight) {
        stageId = 'vanilla_night';
        label = 'Noite Estrelada';
        severity = 0;
        advice = 'Noite nativa do Minecraft: dormir nas camas pessoais para amanhecer seguro e consolidar sonhos REM.';
    } else if (isDawn) {
        stageId = 'vanilla_dawn';
        label = 'Amanhecer';
        severity = 0;
        advice = 'Nascer do sol no Sítio Grande: hora da Assembleia da Alvorada e de sair para as obras do Sprint!';
    } else if (isDusk) {
        stageId = 'vanilla_dusk';
        label = 'Entardecer';
        severity = 0;
        advice = 'Pôr do sol nativo: concluir o bloco atual e retornar à superfície antes do anoitecer.';
    }

    return {
        stage_id: stageId,
        label,
        temp_c: isNight ? 18 : 22,
        severity,
        is_storm: isThundering,
        is_raining: isRaining,
        is_cold: false,
        is_native_vanilla: true,
        next_day_label: 'Amanhecer Nativo',
        next_day_temp_c: 22,
        advice,
    };
}

/**
 * VN-R03: Fogueira & Fornalhas Comunitárias Vanilla do Sítio Grande (sem crise térmica artificial).
 */
export function computeCentralGeneratorState(ledger = {}, weather = {}) {
    const coal = Number(ledger.total_coal || 0);
    const logs = Number(ledger.total_logs || 0);
    const cooked = Number(ledger.total_cooked_food || 0);
    const fuelUnits = coal * 2 + Math.floor(logs * 0.75);
    const autonomyDays = Number((fuelUnits / 6).toFixed(1));

    let level = 1;
    let status = 'Fornalhas em Repouso';
    let heatZoneC = 20;
    if (fuelUnits >= 40 && cooked >= 12) {
        level = 4;
        status = 'Forja & Cozinha em Abundância';
        heatZoneC = 24;
    } else if (fuelUnits >= 20) {
        level = 3;
        status = 'Fornalhas & Tochas Abastecidas';
        heatZoneC = 22;
    } else if (fuelUnits >= 8) {
        level = 2;
        status = 'Chama Estável';
        heatZoneC = 18;
    } else if (fuelUnits <= 2) {
        level = 1;
        status = ' Combustível Crítico — Reabastecer Carvão/Toras!';
        heatZoneC = 8;
    }

    return {
        name: 'Lareira Central do Sítio Grande',
        coords: { x: -4, y: 64, z: 211 },
        level,
        status: status.trim(),
        fuel_units: fuelUnits,
        autonomy_mc_days: autonomyDays,
        core_temp_c: heatZoneC,
        needs_fuel: fuelUnits < 12,
    };
}

/**
 * Rodada 7 (FP-R07): Os 6 Distritos Operacionais de Frostpunk 2 mapeados sobre a cidade real.
 */
export function computeOperationalDistricts(ledger = {}, auditRaw = {}, generator = {}, activeMembers = []) {
    const buildings = auditRaw.buildings || [];
    const findScore = (prefix, fallback = 8.2) => {
        const hit = buildings.find((b) => String(b.name || '').toLowerCase().includes(prefix));
        return hit ? Number(hit.score || fallback) : fallback;
    };

    const cooked = Number(ledger.total_cooked_food || 0) + Number(ledger.total_raw_edible || 0);
    const ores = Number(ledger.total_iron_ingot || 0) + Number(ledger.total_raw_iron || 0) + Number(ledger.total_coal || 0);
    const logs = Number(ledger.total_logs || 0);
    const shields = Number(ledger.shield_equipped_agents || 0);

    const districts = [
        {
            id: 'dist_hearth_housing',
            name: 'Distrito Habitacional & Lareira',
            steward: 'Iris & Orion',
            heat_status: generator.level >= 2 ? 'Aquecido' : 'Frio',
            efficiency_pct: Math.round(clampNum(findScore('casa', 8.5) * 10, 35, 100)),
        },
        {
            id: 'dist_food_horta',
            name: 'Distrito Alimentar & Estufas',
            steward: 'Flora',
            heat_status: cooked >= 8 ? 'Produtivo' : 'Escassez',
            efficiency_pct: Math.round(clampNum(40 + cooked * 3.5, 25, 100)),
        },
        {
            id: 'dist_deep_extraction',
            name: 'Distrito de Extração & Ravina',
            steward: 'Atlas',
            heat_status: generator.level >= 2 ? 'Operacional' : 'Alerta',
            efficiency_pct: Math.round(clampNum(35 + ores * 3, 30, 100)),
        },
        {
            id: 'dist_industrial_forge',
            name: 'Distrito Metalúrgico & Arsenal',
            steward: 'Atlas & Iris',
            heat_status: generator.needs_fuel ? 'Baixo Carvão' : 'Fornos Quentes',
            efficiency_pct: Math.round(clampNum(30 + shields * 12 + Number(ledger.iron_equipped_agents || 0) * 6, 30, 100)),
        },
        {
            id: 'dist_forestry',
            name: 'Distrito Florestal Sustentável',
            steward: 'Orion',
            heat_status: 'Renovável',
            efficiency_pct: Math.round(clampNum(45 + logs * 2.5, 35, 100)),
        },
        {
            id: 'dist_civic_library',
            name: 'Distrito Cívico, Praça & Biblioteca',
            steward: 'Antigravity & Iris',
            heat_status: activeMembers.length >= 4 ? 'Vibrante' : 'Ativo',
            efficiency_pct: Math.round(clampNum(((findScore('biblioteca', 8.4) + findScore('praça', 8.6)) / 2) * 10, 40, 100)),
        },
    ];

    return districts;
}

export class FrostpunkStewardshipEngine {
    constructor(botsRootDir = null) {
        this.botsRoot = botsRootDir ? path.resolve(botsRootDir) : path.resolve('./bots');
        this.statePath = path.join(this.botsRoot, 'frostpunk_state.json');
        this.state = {
            version: '32.0',
            rounds_active: 10,
            enacted_laws: ['LAW-04', 'LAW-06', 'LAW-11'], // Base ética inicial: Fé/Sonhos, Socorro Único e Retorno Noturno
            last_council_day: -1,
            last_council_session: null,
            active_promise: null,
            promises_fulfilled: 0,
            metrics: {
                hope_pct: 78,
                discontent_pct: 14,
                trust_pct: 84,
                tension_pct: 22,
            },
            weather: computeWeatherForecast(0, 6000),
            generator: computeCentralGeneratorState({}, {}),
            districts: [],
            updated_at: 0,
        };
        this._load();
    }

    _load() {
        try {
            if (existsSync(this.statePath)) {
                const raw = JSON.parse(readFileSync(this.statePath, 'utf8'));
                if (raw && typeof raw === 'object') {
                    this.state = {
                        ...this.state,
                        ...raw,
                        metrics: { ...this.state.metrics, ...(raw.metrics || {}) },
                        enacted_laws: Array.isArray(raw.enacted_laws) && raw.enacted_laws.length
                            ? raw.enacted_laws
                            : this.state.enacted_laws,
                    };
                }
            }
        } catch {}
    }

    save() {
        try {
            mkdirSync(this.botsRoot, { recursive: true });
            this.state.updated_at = Math.floor(Date.now() / 1000);
            const tmp = `${this.statePath}.${process.pid}.tmp`;
            writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
            renameSync(tmp, this.statePath);
        } catch {}
    }

    /**
     * Rodadas 1 a 8: Avalia Lareira Central, Clima, Termômetros Sociais (Esperança, Descontentamento,
     * Confiança, Tensão), Distritos, Promessas do Steward e Votação no Salão do Conselho.
     */
    evaluateStewardship({
        mcDay = 0,
        timeOfDay = 6000,
        ledger = {},
        bottlenecks = [],
        emergencies = [],
        teamwork = {},
        activeMembers = [],
        backlogSummary = {},
        auditRaw = {},
    } = {}) {
        this._load();

        const weather = computeWeatherForecast(mcDay, timeOfDay);
        const generator = computeCentralGeneratorState(ledger, weather);
        const districts = computeOperationalDistricts(ledger, auditRaw, generator, activeMembers);

        // Leitura da fé e sonhos reais dos 5 cidadãos para alimentar a Esperança!
        let faithSerenityAvg = 0.78;
        let totalDreamsCount = 0;
        let avgWisdomLevel = 1;
        const citizenNames = ['Antigravity', 'Iris', 'Orion', 'Flora', 'Atlas'];
        let counted = 0;
        for (const cName of citizenNames) {
            try {
                const lifeFile = path.join(this.botsRoot, `mind_life_${cName}.json`);
                if (existsSync(lifeFile)) {
                    const lf = JSON.parse(readFileSync(lifeFile, 'utf8'));
                    faithSerenityAvg += Number(lf?.faith_state?.serenity ?? 0.78);
                    counted++;
                }
                const brainFile = path.join(this.botsRoot, `brain_${cName}.json`);
                if (existsSync(brainFile)) {
                    const br = JSON.parse(readFileSync(brainFile, 'utf8'));
                    totalDreamsCount += Array.isArray(br?.dreams) ? br.dreams.length : 0;
                    avgWisdomLevel += Number(br?.wisdom_level || 1);
                }
            } catch {}
        }
        if (counted > 0) faithSerenityAvg = faithSerenityAvg / (counted + 1);
        avgWisdomLevel = Math.round(avgWisdomLevel / citizenNames.length);

        // Rodada 5 (FP-R05): Verifica cumprimento ou criação de Promessa Solene do Steward/Prefeito
        let promiseJustFulfilled = null;
        const curPromise = this.state.active_promise;
        const cookedNow = Number(ledger.total_cooked_food || 0) + Number(ledger.total_raw_edible || 0);
        const fuelNow = generator.fuel_units;
        const shieldsNow = Number(ledger.shield_equipped_agents || 0);
        const doneTasksNow = Number(backlogSummary.done_count || 0);

        if (curPromise && !curPromise.fulfilled) {
            const ok =
                (curPromise.kind === 'food' && cookedNow >= curPromise.target) ||
                (curPromise.kind === 'fuel' && fuelNow >= curPromise.target) ||
                (curPromise.kind === 'shields' && shieldsNow >= curPromise.target) ||
                (curPromise.kind === 'civic_work' && doneTasksNow >= curPromise.target);
            if (ok) {
                curPromise.fulfilled = true;
                curPromise.fulfilled_day = mcDay;
                this.state.promises_fulfilled = (this.state.promises_fulfilled || 0) + 1;
                promiseJustFulfilled = curPromise;
            }
        }

        if (!this.state.active_promise || this.state.active_promise.fulfilled) {
            if (cookedNow < 10) {
                this.state.active_promise = {
                    id: `PRM-${mcDay}-FOOD`,
                    kind: 'food',
                    title: 'Promessa da Mesa Aquecida: elevar provisões alimentares para >= 12 unidades',
                    steward: 'Flora & Antigravity',
                    target: 12,
                    current: cookedNow,
                    fulfilled: false,
                };
            } else if (fuelNow < 16) {
                this.state.active_promise = {
                    id: `PRM-${mcDay}-FUEL`,
                    kind: 'fuel',
                    title: 'Promessa da Lareira Viva: acumular >= 20 unidades térmicas de carvão/toras',
                    steward: 'Atlas & Orion',
                    target: 20,
                    current: fuelNow,
                    fulfilled: false,
                };
            } else if (shieldsNow < 5) {
                this.state.active_promise = {
                    id: `PRM-${mcDay}-SHIELD`,
                    kind: 'shields',
                    title: 'Promessa da Guarda Fraterna: equipar 5/5 cidadãos com escudos',
                    steward: 'Atlas & Iris',
                    target: 5,
                    current: shieldsNow,
                    fulfilled: false,
                };
            } else {
                this.state.active_promise = {
                    id: `PRM-${mcDay}-CIVIC`,
                    kind: 'civic_work',
                    title: `Promessa do Plano Diretor: concluir a obra municipal #${doneTasksNow + 1} do quadro cívico`,
                    steward: 'Antigravity & Iris',
                    target: doneTasksNow + 1,
                    current: doneTasksNow,
                    fulfilled: false,
                };
            }
        } else {
            // Atualiza progresso atual da promessa ativa
            if (curPromise.kind === 'food') curPromise.current = cookedNow;
            else if (curPromise.kind === 'fuel') curPromise.current = fuelNow;
            else if (curPromise.kind === 'shields') curPromise.current = shieldsNow;
            else if (curPromise.kind === 'civic_work') curPromise.current = doneTasksNow;
        }

        // Rodada 4 (FP-R04): Salão do Conselho (5 Votos) — delibera nova Lei quando muda o dia ou ainda não houve sessão!
        let newCouncilSession = null;
        if (mcDay > this.state.last_council_day || !this.state.last_council_session) {
            const enactedSet = new Set(this.state.enacted_laws || []);
            const hasEmergency = emergencies.length > 0;
            const candidateLaws = BOOK_OF_LAWS.filter((l) => !enactedSet.has(l.id));
            let proposedLaw = null;
            if (candidateLaws.length > 0) {
                proposedLaw =
                    candidateLaws.find((l) => hasEmergency && l.triggerBottleneck === 'emergencia_vital') ||
                    candidateLaws.find((l) => l.triggerBottleneck && bottlenecks.includes(l.triggerBottleneck)) ||
                    candidateLaws[0];
            } else {
                // Todas as 12 leis já promulgadas: Conselho reafirma a Lei mais relevante para o gargalo/clima do dia
                proposedLaw =
                    BOOK_OF_LAWS.find((l) => l.triggerBottleneck && bottlenecks.includes(l.triggerBottleneck)) ||
                    (weather.is_cold ? BOOK_OF_LAWS[4] : BOOK_OF_LAWS[11]);
            }

            const votes = citizenNames.map((cName) => {
                const fac = COUNCIL_FACTIONS_BY_AGENT[cName];
                const alignsPillar = fac.preferredPillar === proposedLaw.pillar;
                const emergencySupport = hasEmergency || bottlenecks.includes(proposedLaw.triggerBottleneck);
                const vote = (alignsPillar || emergencySupport || cName === 'Antigravity' || cName === 'Flora')
                    ? 'A FAVOR'
                    : 'A FAVOR COM ZELO ÉTICO';
                return {
                    citizen: cName,
                    faction: fac.faction,
                    vote,
                    rationale: alignsPillar
                        ? `Alinhado à ${fac.faction} e aos 10 Mandamentos.`
                        : `Apoia pelo bem comum, preservando o descanso noturno e a liberdade.`,
                };
            });

            if (!enactedSet.has(proposedLaw.id)) {
                this.state.enacted_laws.push(proposedLaw.id);
            }
            this.state.last_council_day = mcDay;
            newCouncilSession = {
                day: mcDay,
                law_id: proposedLaw.id,
                law_title: proposedLaw.title,
                law_summary: proposedLaw.summary,
                mandate_ref: proposedLaw.mandateRef,
                recommended_cmd: proposedLaw.recommendedAction,
                approvals: 5,
                total_seats: 5,
                result: 'APROVADA POR CONSENSO FRATERNO (5/5)',
                votes,
            };
            this.state.last_council_session = newCouncilSession;
        }

        // Rodada 2 (FP-R02): Cálculo real de Esperança, Descontentamento, Confiança e Tensão (0..100%)
        const lawBonuses = (this.state.enacted_laws || []).reduce(
            (acc, lid) => {
                const l = BOOK_OF_LAWS.find((x) => x.id === lid);
                if (l) {
                    acc.hope += l.hopeBonus * 0.4;
                    acc.tensionDrop += l.tensionDrop * 0.35;
                }
                return acc;
            },
            { hope: 0, tensionDrop: 0 }
        );

        const hopeRaw =
            48 +
            faithSerenityAvg * 18 +
            Math.min(14, totalDreamsCount * 0.6) +
            Math.min(10, avgWisdomLevel * 0.4) +
            Math.min(12, this.state.promises_fulfilled * 3) +
            Math.min(12, lawBonuses.hope) +
            (generator.level >= 3 ? 6 : 0) -
            emergencies.length * 6 -
            (weather.is_storm ? 5 : 0);

        const discontentRaw =
            8 +
            emergencies.length * 12 +
            bottlenecks.length * 3.5 +
            (generator.needs_fuel ? 8 : 0) +
            (weather.is_cold && generator.level < 2 ? 10 : 0) -
            Math.min(12, cookedNow * 0.6) -
            Math.min(8, Number(teamwork.synergy_score || 70) * 0.08);

        const trustRaw =
            64 +
            Math.min(18, Number(teamwork.synergy_score || 75) * 0.2) +
            Math.min(14, this.state.promises_fulfilled * 4) +
            (activeMembers.length >= 5 ? 6 : 0) -
            emergencies.length * 4;

        const tensionRaw =
            14 +
            emergencies.length * 11 +
            bottlenecks.length * 4 +
            weather.severity * 4.5 -
            Math.min(14, lawBonuses.tensionDrop) -
            (generator.level >= 3 ? 6 : 0);

        this.state.metrics = {
            hope_pct: Math.round(clampNum(hopeRaw, 18, 100)),
            discontent_pct: Math.round(clampNum(discontentRaw, 0, 88)),
            trust_pct: Math.round(clampNum(trustRaw, 25, 100)),
            tension_pct: Math.round(clampNum(tensionRaw, 4, 92)),
        };
        this.state.weather = weather;
        this.state.generator = generator;
        this.state.districts = districts;
        this.save();

        return {
            state: this.state,
            newCouncilSession,
            promiseJustFulfilled,
        };
    }

    /**
     * Rodada 8 & 9: Diretriz compacta para o HUD cognitivo de cada agente,
     * unindo Lareira Central, Clima, Lei Vigente do Conselho, Promessa Ativa, Fé e Sonhos.
     */
    formatAgentStewardshipHUD(agentName, pos = null, vitals = {}) {
        const s = this.state;
        const m = s.metrics || {};
        const w = s.weather || {};
        const g = s.generator || {};
        const fac = COUNCIL_FACTIONS_BY_AGENT[agentName] || COUNCIL_FACTIONS_BY_AGENT.Antigravity;
        const session = s.last_council_session;
        const prm = s.active_promise;

        // Rodada 8 (FP-R08): Segurança de Expedição de Batedor (subsolo / frio / entardecer)
        let scoutAlert = '';
        const y = Number(pos?.y ?? 64);
        const hp = Number(vitals.health ?? 20);
        const food = Number(vitals.food ?? 20);
        if (y < 56 && (hp <= 10 || food <= 8)) {
            scoutAlert = ` | ALERTA BATEDOR SUBSOLO (Y=${Math.round(y)}): suba à superfície (!goToSurface) para aquecer e alimentar-se!`;
        } else if (g.needs_fuel && (agentName === 'Atlas' || agentName === 'Orion')) {
            scoutAlert = ` | LAREIRA PEDE COMBUSTÍVEL: reforce carvão/toras para manter fornos e aquecimento!`;
        }

        const lawText = session ? `${session.law_id} ${session.law_title}` : 'Vigília Fraterna';
        const prmText = prm ? `${prm.title} (${prm.current}/${prm.target})` : 'Prosperidade comum';

        return (
            `\n[STEWARDSHIP & CONSELHO · FROSTPUNK+FÉ v32.0] Clima=${w.label}(${w.temp_c}°C) | Lareira=Nv.${g.level}(${g.status}, ${g.autonomy_mc_days}d) | Esperança=${m.hope_pct}% Confiança=${m.trust_pct}% Tensão=${m.tension_pct}%` +
            `\n• Assento no Conselho (${fac.faction}): Lei Ativa="${lawText}" | ${prmText}${scoutAlert}`
        );
    }

    getPublicSnapshot() {
        this._load();
        const enactedDetails = (this.state.enacted_laws || [])
            .map((id) => BOOK_OF_LAWS.find((l) => l.id === id))
            .filter(Boolean)
            .map((l) => ({
                id: l.id,
                pillar: l.pillar,
                title: l.title,
                summary: l.summary,
                mandate_ref: l.mandateRef,
            }));

        return {
            version: this.state.version,
            rounds: FROSTPUNK_10_EVOLUTION_ROUNDS,
            metrics: this.state.metrics,
            weather: this.state.weather,
            generator: this.state.generator,
            districts: this.state.districts,
            last_council_session: this.state.last_council_session,
            active_promise: this.state.active_promise,
            promises_fulfilled: this.state.promises_fulfilled || 0,
            enacted_laws: enactedDetails,
            total_laws_catalog: BOOK_OF_LAWS.length,
            factions: COUNCIL_FACTIONS_BY_AGENT,
        };
    }
}

const _sharedStewardshipByRoot = new Map();

export function getSharedFrostpunkStewardship(botsRootDir = null) {
    const key = botsRootDir ? path.resolve(botsRootDir) : path.resolve('./bots');
    if (!_sharedStewardshipByRoot.has(key)) {
        _sharedStewardshipByRoot.set(key, new FrostpunkStewardshipEngine(key));
    }
    return _sharedStewardshipByRoot.get(key);
}
