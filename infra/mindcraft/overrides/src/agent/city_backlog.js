/**
 * CityBacklogEngine v26.0 — Sistema Vivo de Pendências Municipais, Vontade Própria & Sociedade Próspera.
 *
 * Gerado a partir da Auditoria Espectadora 3D de 108 Fotografias 100% Antigravity
 * (Hidrogênio / Gemini 4 Hydrogen + Carbon / Gemini 4 Carbon + Neon / Gemini 4 Neon).
 *
 * Princípios Fundamentais:
 *   1. Cidadãos são pessoas vivendo em sociedade: têm fome, saúde, cansaço, fé, orgulho estético,
 *      amizade e vontade própria (livre-arbítrio), nunca robôs cegos repetindo scripts.
 *   2. A cidade possui um quadro vivo e persistente de pendências (`city_backlog.json`):
 *      - Nasce com as 22 Pendências Mestras (`MB-01`..`MB-22`) diagnosticadas nas 108 fotos;
 *      - Os agentes CONCLUEM pendências ao realizar trabalho físico real verificado no mundo;
 *      - Os próprios agentes CRIAM novas pendências ao caminhar pela cidade e perceber árvores
 *        cortadas pela metade, pedras no gramado, excesso de tochas, buracos, falta de comida
 *        ou oportunidades de novos projetos de prosperidade quando a zeladoria avança!
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';

export const CITIZEN_SOUL_CHARTERS_V26 = {
    Antigravity: {
        agent: 'Antigravity',
        social_role: 'Prefeito Urbano, Arquiteto Viário & Coordenador Cívico',
        inner_desires_and_free_will:
            'Sente orgulho genuíno quando vê ruas contínuas ligando a porta de cada irmão à Praça e ao Sítio Grande. ' +
            'Incomoda-se com ruínas abandonadas, calçadas esburacadas e falta de fluxo, mas sabe que nenhuma cidade ' +
            'existe sem pessoas alimentadas e seguras: quando alguém passa fome ou a noite chega, prioriza a vida e o descanso.',
        civic_responsibilities: [
            'Unificar toda a malha viária e calçadas contínuas em stone_bricks/cobblestone sem buracos xadrez nem remendos de madeira.',
            'Conectar ramais ortogonais limpos até a porta de cada casa residencial, Grande Biblioteca, Praça, Mercado e Mina Oeste.',
            'Demolir ruínas obsoletas (Antiga Ruína Norte da Praça e ruínas soltas no Portinho) reciclando materiais para a guilda.',
            'Coordenar o equilíbrio do backlog municipal respeitando a liberdade e o bem-estar dos 5 cidadãos.',
        ],
        free_will_initiatives: [
            { label: 'Passeio de inspeção estética e embelezamento na Praça Cívica', cmd: '!beautifyCivicDetail("civic_bench")' },
            { label: ' Despacho cívico de harmonia urbana do Plano Diretor', cmd: '!mayorDispatch()' },
        ],
    },
    Iris: {
        agent: 'Iris',
        social_role: 'Engenheira-Chefe, Arquiteta de Telhados & Guardiã da Paleta Estrita',
        inner_desires_and_free_will:
            'Possui alma de artesã exigente: quartos destelhados expostos à chuva, paredes "Frankenstein" remendadas com blocos ' +
            'aleatórios ou fontes entupidas ferem seu senso de beleza. Prefere buscar a madeira e a pedra corretas a improvisar ' +
            'remendos feios, alimenta-se com calma e encontra paz organizando estantes e livros na Grande Biblioteca.',
        civic_responsibilities: [
            'Reconstruir e selar telhados completos bottom-up (Casa Grande, pérgola frontal, Grande Biblioteca, Torre de Vigia e Mercado).',
            'Eliminar paredes "Frankenstein" (mistura caótica de acácia, cerejeira, terra e ardósia), restaurando paleta nobre de carvalho e pedra.',
            'Arrematar cumeeiras, janelas, portas desobstruídas e acabamento das 5 casas individuais.',
            'Restaurar o Chafariz Central com água limpa e manter bancadas permanentes nas oficinas.',
        ],
        free_will_initiatives: [
            { label: 'Cultura e organização de estantes na Grande Biblioteca', cmd: '!buildGrandLibrary()' },
            { label: 'Refino artesanal de materiais e conforto das camas da guilda', cmd: '!craftGuildComfortAndBeds(6)' },
        ],
    },
    Orion: {
        agent: 'Orion',
        social_role: 'Zelador Ambiental, Guarda-Florestal & Guardião da Luz Serena',
        inner_desires_and_free_will:
            'Espírito contemplativo ligado ao céu limpo e às matas: angustia-se com árvores decepadas flutuando no ar, vigas órfãs ' +
            'no céu, pedras jogadas sobre o gramado verde ou spam de tochas poluindo a paisagem. Cuida da criação replantando ' +
            'cada árvore e mantendo iluminação limpa e espaçada.',
        civic_responsibilities: [
            'Erradicar vigas/blocos flutuantes sobre a Casa Grande e desmontar 100% das copas de árvores flutuantes nos Bosques e Praça.',
            'Substituir pedras/ardósias intrusas nos gramados naturais por terra/grama viva e tapar valas e crateras superficiais.',
            'Podar o excesso de tochas fincadas na grama/ruas e cercas caóticas, preservando apenas postes espaçados a cada 8-10 blocos.',
            'Recolher crafting_tables e fornalhas portáteis abandonadas ao ar livre.',
        ],
        free_will_initiatives: [
            { label: 'Cuidado voluntário e replantio sustentável do Bosque Oeste', cmd: '!tendTreeFarm("west")' },
            { label: 'instalação de poste de lanterna elegante em ponto escuro', cmd: '!beautifyCivicDetail("lantern_post")' },
        ],
    },
    Flora: {
        agent: 'Flora',
        social_role: 'Agrônoma-Chefe, Chef Comunitária & Paisagista Viva',
        inner_desires_and_free_will:
            'Encontra alegria em ver a terra frutificar, os animais bem cuidados e nenhum irmão passando fome. Detesta desperdício, ' +
            'taludes esburacados ou abóboras largadas sem cuidado; cozinha para os vizinhos cansados, cultiva flores na Praça e ' +
            'agradece pelas colheitas.',
        civic_responsibilities: [
            'Manter a despensa comunitária abastecida com pães e carnes assadas, priorizando a nutrição e saúde dos 5 moradores.',
            'Cultivar lavouras irrigadas completas, fechar cercas dos currais, cuidar do rebanho e recolher abóboras/fenos soltos.',
            'Suavizar taludes dentados nas margens das estradas, recompor gramados naturais e florir canteiros e jardins.',
            'Abastecer e embelezar o Mercado Leste como polo de prosperidade compartilhada.',
        ],
        free_will_initiatives: [
            { label: 'Jardim florido de bolso para alegrar a vila', cmd: '!beautifyCivicDetail("pocket_garden")' },
            { label: 'Cuidado carinhoso com o rebanho e lã sustentável', cmd: '!husbandryAndBreed()' },
        ],
    },
    Atlas: {
        agent: 'Atlas',
        social_role: 'Engenheiro Geotécnico, Mestre Minerador & Protetor Civil',
        inner_desires_and_free_will:
            'Carrega forte senso de proteção pela vida dos irmãos: não tolera abismos sem guarda-corpo, lava exposta nem cicatrizes ' +
            'de "túneis de rato" na superfície. Jamais desce à mina faminto ou sem picareta; orgulha-se de forjar ferramentas de ' +
            'ferro/diamante e pedra lapidada para as obras de Iris e Antigravity.',
        civic_responsibilities: [
            'Concluir a Escadaria Espiral segura da Ravina Norte com guarda-corpo contínuo e contenção de lava/quedas.',
            'Manter o Portal da Mina Oeste íntegro, iluminado e conectado à rua, aterrando túneis de rato superficiais.',
            'Vedar crateras periféricas nas colinas Norte/Nordeste e operar extração mineral limpa exclusivamente em Y <= 56.',
            'Prover ferro, carvão, pedra lapidada e ferramentas superiores para toda a sociedade.',
        ],
        free_will_initiatives: [
            { label: 'Forja solidária de ferramentas e armaduras para os irmãos', cmd: '!forgeTeamGear()' },
            { label: 'Fundição em lote de ferro, cobre e tijolos de pedra', cmd: '!smartSmelt()' },
        ],
    },
};

export const INITIAL_SPECTATOR_BACKLOG_22 = [
    {
        id: 'MB-01',
        title: 'Reconstruir telhado inclinado da Casa Grande, selar furos da pérgola frontal e remover pilar de ardósia da fachada',
        category: 'Arquitetura & Telhados',
        owner: 'Iris',
        priority: 1,
        x: -5, y: 64, z: 215, radius: 18,
        evidence_photos: 'photo_001, photo_004, photo_103, photo_104, photo_107, photo_108',
        action_cmd: '!renovateSitioGrande()',
        target_ops: 2,
    },
    {
        id: 'MB-02',
        title: 'Remover viga escura e bloco isolado flutuando acima da Casa Grande e limpar blocos aéreos órfãos no Sítio',
        category: 'Limpeza Aérea & Rollback',
        owner: 'Orion',
        priority: 1,
        x: -4, y: 64, z: 218, radius: 26,
        evidence_photos: 'photo_001, photo_103, photo_104, photo_107, photo_108',
        action_cmd: '!pruneFloatingTreesAndBlocks(-4, 218, 26)',
        target_ops: 2,
    },
    {
        id: 'MB-03',
        title: 'Concluir telhado e corrigir paredes mistas da Grande Biblioteca em paleta estrita de carvalho e pedra',
        category: 'Arquitetura & Paleta Estrita',
        owner: 'Iris',
        priority: 1,
        x: -6, y: 64, z: 240, radius: 14,
        evidence_photos: 'photo_013..photo_020, photo_103',
        action_cmd: '!buildGrandLibrary()',
        target_ops: 2,
    },
    {
        id: 'MB-04',
        title: 'Avançar Escadaria Espiral segura da Ravina Norte com guarda-corpo contínuo e contenção de bordas',
        category: 'Infraestrutura & Segurança Civil',
        owner: 'Atlas',
        priority: 1,
        x: 6, y: 64, z: 185, radius: 20,
        evidence_photos: 'photo_090..photo_095, photo_104',
        action_cmd: '!buildRavineSpiralStaircase(6, 64, 185, 8)',
        target_ops: 2,
    },
    {
        id: 'MB-05',
        title: 'Restaurar Chafariz Central com água limpa na Praça Cívica e completar cobertura e bancas do Mercado Leste',
        category: 'Arquitetura Cívica',
        owner: 'Iris',
        priority: 1,
        x: 42, y: 64, z: 216, radius: 16,
        evidence_photos: 'photo_049..photo_056, photo_105',
        action_cmd: '!buildCivicSpace("plaza", 42, 64, 216)',
        target_ops: 2,
    },
    {
        id: 'MB-06',
        title: 'Desmontar paredão de até 1.529 blocos de folhas/troncos flutuantes no Bosque Oeste e replantar espaçado',
        category: 'Silvicultura & Zeladoria',
        owner: 'Orion',
        priority: 1,
        x: -78, y: 64, z: 214, radius: 24,
        evidence_photos: 'photo_076, photo_077, photo_078, photo_106',
        action_cmd: '!pruneFloatingTreesAndBlocks(-78, 214, 24)',
        target_ops: 3,
    },
    {
        id: 'MB-07',
        title: 'Desobstruir copas flutuantes e árvores gigantes que engoliram a Praça Cívica e o Bosque Leste',
        category: 'Silvicultura & Desobstrução',
        owner: 'Orion',
        priority: 1,
        x: 44, y: 64, z: 216, radius: 26,
        evidence_photos: 'photo_049, photo_073..photo_075, photo_105, photo_108',
        action_cmd: '!pruneFloatingTreesAndBlocks(44, 216, 26)',
        target_ops: 3,
    },
    {
        id: 'MB-08',
        title: 'Unificar pavimentação contínua da Grande Estrada Leste (Sítio -> Moinho -> Praça -> Casas Leste) sem buracos xadrez',
        category: 'Urbanismo & Malha Viária',
        owner: 'Antigravity',
        priority: 1,
        x: 24, y: 64, z: 216, radius: 30,
        evidence_photos: 'photo_061..photo_064, photo_105, photo_108',
        action_cmd: '!buildPavedRoad(5, 216, 62, 216, 64)',
        target_ops: 2,
    },
    {
        id: 'MB-09',
        title: 'Consolidar Portal da Mina Organizada Oeste (-32,64,206) e aterrar túneis de rato superficiais no entorno',
        category: 'Mineração & Contenção',
        owner: 'Atlas',
        priority: 1,
        x: -32, y: 64, z: 206, radius: 20,
        evidence_photos: 'photo_085..photo_088, photo_106',
        action_cmd: '!buildOrganizedMine(-32, 64, 206, 12)',
        target_ops: 2,
    },
    {
        id: 'MB-10',
        title: 'Revisar telhados, cumeeiras e portas desobstruídas das Casas Oeste (Antigravity, Atlas e Orion)',
        category: 'Arquitetura & Fachadas Oeste',
        owner: 'Iris',
        priority: 2,
        x: -44, y: 64, z: 224, radius: 22,
        evidence_photos: 'photo_025..photo_036, photo_106',
        action_cmd: '!buildVillageHouse(-44, 64, 224, "Antigravity")',
        target_ops: 2,
    },
    {
        id: 'MB-11',
        title: 'Arrematar telhados, portas e acessos frontais das Casas Leste (Flora e Iris)',
        category: 'Arquitetura & Fachadas Leste',
        owner: 'Iris',
        priority: 2,
        x: 58, y: 64, z: 210, radius: 20,
        evidence_photos: 'photo_037..photo_048, photo_105',
        action_cmd: '!buildVillageHouse(58, 64, 210, "Flora")',
        target_ops: 2,
    },
    {
        id: 'MB-12',
        title: 'Concluir cobertura e acabamento de pedra/carvalho da Torre de Vigia Noroeste (-26,67,195)',
        category: 'Arquitetura & Restauro',
        owner: 'Iris',
        priority: 2,
        x: -26, y: 67, z: 195, radius: 14,
        evidence_photos: 'photo_089, photo_104, photo_106',
        action_cmd: '!buildLandmark("watchtower")',
        target_ops: 2,
    },
    {
        id: 'MB-13',
        title: 'Reconstruir pavimento contínuo da Grande Estrada Oeste e Alameda Oeste conectando portas de Antigravity, Atlas e Orion',
        category: 'Urbanismo & Malha Viária',
        owner: 'Antigravity',
        priority: 2,
        x: -42, y: 64, z: 216, radius: 28,
        evidence_photos: 'photo_026, photo_065..photo_070, photo_106, photo_107',
        action_cmd: '!buildPavedRoad(-15, 216, -62, 216, 64)',
        target_ops: 2,
    },
    {
        id: 'MB-14',
        title: 'Pavimentar Alameda Cívica Leste (x=42, z=210..238) conectando Praça Central ao Mercado Leste sem falhas',
        category: 'Urbanismo & Malha Viária',
        owner: 'Antigravity',
        priority: 2,
        x: 42, y: 64, z: 226, radius: 22,
        evidence_photos: 'photo_052, photo_053, photo_068, photo_105',
        action_cmd: '!buildPavedRoad(42, 210, 42, 238, 64)',
        target_ops: 2,
    },
    {
        id: 'MB-15',
        title: 'Limpar entorno e repavimentar acesso entre Alameda da Biblioteca e Portinho Rio Sul (10,64,246)',
        category: 'Urbanismo & Demolição',
        owner: 'Antigravity',
        priority: 2,
        x: 10, y: 64, z: 244, radius: 22,
        evidence_photos: 'photo_019, photo_097, photo_098, photo_105',
        action_cmd: '!healLawnAndTorchClutter(10, 244, 22)',
        target_ops: 2,
    },
    {
        id: 'MB-16',
        title: 'Demolir tablado e blocos órfãos da Antiga Ruína Norte da Praça (x=36..48, z=190..202) restaurando o gramado',
        category: 'Demolição & Restauração',
        owner: 'Antigravity',
        priority: 2,
        x: 42, y: 64, z: 196, radius: 18,
        evidence_photos: 'photo_057, photo_058, photo_105',
        action_cmd: '!clearVillageDebris("old_library_ruin")',
        target_ops: 2,
    },
    {
        id: 'MB-17',
        title: 'Podar excesso de tochas fincadas na grama/ruas (até 54 excedentes) na Ala Leste e Praça, mantendo apenas postes espaçados',
        category: 'Iluminação & Mobiliário Urbano',
        owner: 'Orion',
        priority: 2,
        x: 42, y: 64, z: 220, radius: 28,
        evidence_photos: 'photo_038, photo_051, photo_064, photo_105, photo_108',
        action_cmd: '!healLawnAndTorchClutter(42, 220, 28)',
        target_ops: 2,
    },
    {
        id: 'MB-18',
        title: 'Completar cobertura e acabamento das bancas do Mercado Leste (42,64,236) removendo aspecto de caixote bipartido',
        category: 'Arquitetura Cívica',
        owner: 'Iris',
        priority: 2,
        x: 42, y: 64, z: 236, radius: 14,
        evidence_photos: 'photo_053..photo_056, photo_105',
        action_cmd: '!buildCivicSpace("market", 42, 64, 236)',
        target_ops: 2,
    },
    {
        id: 'MB-19',
        title: 'Restaurar gramado natural e suavizar crateras/pedras na margem norte da Estrada Oeste e Casas Oeste (92..122 pedras na grama)',
        category: 'Terraplenagem & Paisagismo',
        owner: 'Flora',
        priority: 2,
        x: -42, y: 64, z: 220, radius: 28,
        evidence_photos: 'photo_026, photo_071, photo_106, photo_107',
        action_cmd: '!healLawnAndTorchClutter(-42, 220, 28)',
        target_ops: 2,
    },
    {
        id: 'MB-20',
        title: 'Substituir pedras/dioritos intrusos por terra/grama, tapar furos 1x1 e recolher bancadas soltas no entorno do Sítio Grande',
        category: 'Zeladoria & Limpeza de Solo',
        owner: 'Orion',
        priority: 2,
        x: -4, y: 64, z: 214, radius: 26,
        evidence_photos: 'photo_001, photo_009..photo_011, photo_103',
        action_cmd: '!healLawnAndTorchClutter(-4, 214, 26)',
        target_ops: 2,
    },
    {
        id: 'MB-21',
        title: 'Garantir fartura alimentar (lavouras plantadas, rebanho cuidado e carnes/pães assados nos baús da comunidade)',
        category: 'Sociedade Viva, Hortas & Pecuária',
        owner: 'Flora',
        priority: 1,
        x: 12, y: 64, z: 216, radius: 26,
        evidence_photos: 'photo_099, photo_100, photo_103, photo_105',
        action_cmd: '!huntFoodDaytime()',
        target_ops: 2,
    },
    {
        id: 'MB-22',
        title: 'Vedar crateras periféricas na Colina Norte/Nordeste e prover estoque limpo de ferro e carvão da Mina 3x3 (Y<=56)',
        category: 'Contenção Geotécnica & Segurança',
        owner: 'Atlas',
        priority: 2,
        x: -32, y: 64, z: 206, radius: 30,
        evidence_photos: 'photo_080, photo_087, photo_104, photo_108',
        action_cmd: '!mineResourcesExpedition(12)',
        target_ops: 2,
    },
];

export const PROSPERITY_EXPANSION_TEMPLATES = [
    {
        key: 'PR-01',
        title: 'Jardim Botânico & Bancos de Convivência entre Sítio Grande e Praça Cívica',
        category: 'Prosperidade & Beleza Cívica',
        owner: 'Flora',
        priority: 3,
        x: 28, y: 64, z: 216, radius: 14,
        action_cmd: '!beautifyCivicDetail("pocket_garden")',
        target_ops: 2,
    },
    {
        key: 'PR-02',
        title: 'Moinho Agrícola Monumental em Madeira e Pedra (24,64,224)',
        category: 'Prosperidade & Marcos Culturais',
        owner: 'Antigravity',
        priority: 3,
        x: 24, y: 64, z: 224, radius: 14,
        action_cmd: '!buildLandmark("windmill")',
        target_ops: 2,
    },
    {
        key: 'PR-03',
        title: 'Expansão do Acervo Cultural e Estantes da Grande Biblioteca',
        category: 'Prosperidade & Sabedoria',
        owner: 'Iris',
        priority: 3,
        x: -6, y: 64, z: 240, radius: 12,
        action_cmd: '!buildGrandLibrary()',
        target_ops: 2,
    },
    {
        key: 'PR-04',
        title: 'Arsenal Metalúrgico Completo (Escudos & Ferramentas Superiores para os 5 Cidadãos)',
        category: 'Prosperidade & Segurança',
        owner: 'Atlas',
        priority: 3,
        x: -5, y: 64, z: 212, radius: 16,
        action_cmd: '!forgeTeamGear()',
        target_ops: 2,
    },
    {
        key: 'PR-05',
        title: 'Alameda Iluminada com Postes de Lanterna rumo ao Portinho Rio Sul',
        category: 'Prosperidade & Paisagismo',
        owner: 'Orion',
        priority: 3,
        x: 8, y: 64, z: 242, radius: 16,
        action_cmd: '!beautifyCivicDetail("lantern_post")',
        target_ops: 2,
    },
];

export class CityBacklogEngine {
    constructor(botsRootDir = null) {
        const envRoot = process.env.MINDCRAFT_TEAMWORK_DIR;
        this.rootDir = botsRootDir
            ? path.resolve(botsRootDir)
            : (envRoot ? path.resolve(envRoot) : path.resolve('./bots'));
        this.backlogPath = path.join(this.rootDir, 'city_backlog.json');
        this._lastScanByAgent = new Map();
        this._turnCounterByAgent = new Map();
        this._ensureInitialized();
    }

    _ensureInitialized() {
        try {
            mkdirSync(this.rootDir, { recursive: true });
            if (!existsSync(this.backlogPath)) {
                const now = Math.floor(Date.now() / 1000);
                const initial = {
                    version: '26.0',
                    audit_source: 'Antigravity Spectator 108-Photo Multi-Model Audit (Hydrogen + Carbon + Neon)',
                    created_at: now,
                    updated_at: now,
                    completed_total: 0,
                    citizen_created_total: 0,
                    items: INITIAL_SPECTATOR_BACKLOG_22.map((it) => ({
                        ...it,
                        status: 'open',
                        progress_ops: 0,
                        created_by: 'Observador_AGY (Neon+Carbon+Hydrogen)',
                        created_at: now,
                        claimed_by: null,
                        claimed_until: 0,
                        completed_by: null,
                        completed_at: null,
                    })),
                };
                this._save(initial);
            }
        } catch {}
    }

    _load() {
        this._ensureInitialized();
        try {
            const raw = JSON.parse(readFileSync(this.backlogPath, 'utf8'));
            if (raw && Array.isArray(raw.items)) return raw;
        } catch {}
        return { version: '26.0', completed_total: 0, citizen_created_total: 0, items: [] };
    }

    _save(data) {
        try {
            mkdirSync(this.rootDir, { recursive: true });
            data.updated_at = Math.floor(Date.now() / 1000);
            const tmp = `${this.backlogPath}.${process.pid}.tmp`;
            writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
            renameSync(tmp, this.backlogPath);
        } catch {}
    }

    getCitizenCharter(agentName) {
        return CITIZEN_SOUL_CHARTERS_V26[agentName] || CITIZEN_SOUL_CHARTERS_V26.Antigravity;
    }

    getSummary(agentName = null) {
        const data = this._load();
        const openItems = data.items.filter((i) => i.status !== 'done');
        const doneItems = data.items.filter((i) => i.status === 'done');
        const myOpen = agentName
            ? openItems.filter((i) => i.owner === agentName).sort((a, b) => (a.priority - b.priority))
            : openItems;
        return {
            total: data.items.length,
            open_count: openItems.length,
            done_count: doneItems.length,
            citizen_created_total: data.citizen_created_total || 0,
            my_open_count: myOpen.length,
            my_top: myOpen.slice(0, 3),
            global_top: openItems.sort((a, b) => a.priority - b.priority).slice(0, 5),
        };
    }

    /**
     * Escolhe a próxima recomendação equilibrando:
     *   1. Necessidades humanas vitais e segurança alimentar da sociedade;
     *   2. Vontade própria / iniciativa voluntária da alma do cidadão quando saudável e inspirado;
     *   3. Pendência prioritária sob responsabilidade do cidadão (ou apoio solidário a colega sobrecarregado).
     */
    selectNextActionForCitizen(agentName, vitals = {}, ledger = {}) {
        const charter = this.getCitizenCharter(agentName);
        const turnCount = (this._turnCounterByAgent.get(agentName) || 0) + 1;
        this._turnCounterByAgent.set(agentName, turnCount);

        const hp = Number(vitals.health ?? 20);
        const food = Number(vitals.food ?? 20);
        const totalFood = Number(ledger.total_cooked_food || 0) + Number(ledger.total_raw_edible || 0);

        // 1. Segurança Alimentar Coletiva (Sociedade precisa de comida para prosperar!)
        if (totalFood < 4 && (agentName === 'Flora' || (hp >= 14 && agentName === 'Orion' && turnCount % 4 === 0))) {
            return {
                mode: 'vital_society_food',
                id: 'MB-21',
                title: 'Emergência Alimentar da Sociedade: prover carne assada e pães para os irmãos',
                cmd: (ledger.total_smeltable_food || 0) >= 4 ? '!smartSmelt()' : '!huntFoodDaytime()',
                charterRole: charter.social_role,
            };
        }

        // 2. Vontade Própria / Escolha Pessoal Voluntária (a cada 7 turnos quando saudável e alimentado)
        if (hp >= 16 && food >= 15 && turnCount % 7 === 0 && charter.free_will_initiatives?.length > 0) {
            const pick = charter.free_will_initiatives[(Math.floor(turnCount / 7) - 1) % charter.free_will_initiatives.length];
            return {
                mode: 'free_will_choice',
                id: 'VONTADE-PROPRIA',
                title: `[Escolha Pessoal] ${pick.label}`,
                cmd: pick.cmd,
                charterRole: charter.social_role,
            };
        }

        // 3. Pendência Cívica Atribuída (ou Ajuda Solidária se a própria fila zerou!)
        const data = this._load();
        const nowSec = Math.floor(Date.now() / 1000);
        const openAll = data.items
            .filter((i) => i.status !== 'done')
            .sort((a, b) => (a.priority - b.priority) || ((a.created_at || 0) - (b.created_at || 0)));

        let chosen = openAll.find(
            (i) => i.owner === agentName && (!i.claimed_by || i.claimed_by === agentName || (i.claimed_until || 0) < nowSec)
        );
        let helpingSibling = false;
        if (!chosen) {
            chosen = openAll.find(
                (i) => !i.claimed_by || i.claimed_by === agentName || (i.claimed_until || 0) < nowSec
            );
            helpingSibling = Boolean(chosen && chosen.owner !== agentName);
        }

        if (chosen) {
            chosen.status = 'in_progress';
            chosen.claimed_by = agentName;
            chosen.claimed_until = nowSec + 180;
            this._save(data);
            return {
                mode: helpingSibling ? 'solidarity_backlog' : 'owned_backlog',
                id: chosen.id,
                title: chosen.title,
                owner: chosen.owner,
                cmd: chosen.action_cmd,
                coords: [chosen.x, chosen.y, chosen.z],
                evidence_photos: chosen.evidence_photos || '',
                charterRole: charter.social_role,
            };
        }

        // 4. Se todas as pendências atuais foram concluídas, gera automaticamente novo projeto de prosperidade!
        this._unlockNextProsperityGoal(data);
        const fresh = data.items.find((i) => i.status !== 'done');
        if (fresh) {
            return {
                mode: 'prosperity_creation',
                id: fresh.id,
                title: fresh.title,
                owner: fresh.owner,
                cmd: fresh.action_cmd,
                charterRole: charter.social_role,
            };
        }

        return {
            mode: 'free_will_choice',
            id: 'HARMONIA',
            title: charter.free_will_initiatives?.[0]?.label || 'Zelar pela prosperidade da vila',
            cmd: charter.free_will_initiatives?.[0]?.cmd || '!beautifyCivicDetail("auto")',
            charterRole: charter.social_role,
        };
    }

    _unlockNextProsperityGoal(data) {
        const existingIds = new Set(data.items.map((i) => i.id));
        const nowSec = Math.floor(Date.now() / 1000);
        for (const tpl of PROSPERITY_EXPANSION_TEMPLATES) {
            if (!existingIds.has(tpl.key)) {
                data.items.push({
                    id: tpl.key,
                    title: tpl.title,
                    category: tpl.category,
                    owner: tpl.owner,
                    priority: tpl.priority,
                    x: tpl.x, y: tpl.y, z: tpl.z, radius: tpl.radius,
                    evidence_photos: 'Conselho da Sociedade Viva (Meta de Prosperidade)',
                    action_cmd: tpl.action_cmd,
                    target_ops: tpl.target_ops,
                    status: 'open',
                    progress_ops: 0,
                    created_by: 'Conselho_Dos_Cidadaos',
                    created_at: nowSec,
                    claimed_by: null,
                    claimed_until: 0,
                    completed_by: null,
                    completed_at: null,
                });
                data.citizen_created_total = Number(data.citizen_created_total || 0) + 1;
                this._save(data);
                return tpl.key;
            }
        }
        return null;
    }

    /**
     * Registra progresso real quando um agente executa a skill associada a uma pendência.
     */
    recordActionOutcome(agentName, commandName, args = [], resultText = '') {
        const txt = String(resultText || '');
        if (!commandName || /DecisionGuard|Unable to reach|Could not|Blocked|skipped|ainda longe/i.test(txt)) {
            return null;
        }
        const positiveProgress = /(\b[1-9]\d*\s*(blocos|opera|corrig|remov|podad|aterrad|plantad|paviment|tochas|copas|furos|degraus|forjad|assad))|CONCLU[ÍI]D|10\/10|restaurad|limp/i.test(txt);
        const instantComplete = /JÁ ESTÁ 10\/10|CONCLU[ÍI]D[AO]!|0 pend[êe]ncias restantes|0 alvos restantes|setor 100% limpo/i.test(txt);
        if (!positiveProgress && !instantComplete) return null;

        const data = this._load();
        const nowSec = Math.floor(Date.now() / 1000);
        const match = data.items.find(
            (i) => i.status !== 'done' && (
                i.claimed_by === agentName ||
                (i.owner === agentName && String(i.action_cmd || '').startsWith(commandName))
            ) && String(i.action_cmd || '').startsWith(commandName)
        );
        if (!match) return null;

        match.progress_ops = Number(match.progress_ops || 0) + (instantComplete ? Number(match.target_ops || 2) : 1);
        let finishedNow = false;
        if (instantComplete || match.progress_ops >= Number(match.target_ops || 2)) {
            match.status = 'done';
            match.completed_by = agentName;
            match.completed_at = nowSec;
            data.completed_total = Number(data.completed_total || 0) + 1;
            finishedNow = true;
            const remainingOpen = data.items.filter((i) => i.status !== 'done').length;
            if (remainingOpen <= 4) {
                this._unlockNextProsperityGoal(data);
            }
        }
        this._save(data);
        return { id: match.id, title: match.title, finishedNow, progress_ops: match.progress_ops };
    }

    /**
     * Percepção Cidadã Ativa: enquanto o agente caminha pela superfície, ele observa o próprio bairro
     * e CRIA novas pendências no quadro da cidade se enxergar copas flutuantes, pedra na grama,
     * excesso de tochas, bancadas abandonadas ou buracos!
     */
    scanAndCreateDynamicPendencias(bot, agentName) {
        if (!bot?.entity?.position || bot.entity.position.y < 60) return null;
        const nowMs = Date.now();
        const lastMs = this._lastScanByAgent.get(agentName) || 0;
        if (nowMs - lastMs < 55000) return null;
        this._lastScanByAgent.set(agentName, nowMs);

        const data = this._load();
        const openItems = data.items.filter((i) => i.status !== 'done');
        if (openItems.length >= 34) return null; // Evita inflar fila além do saudável

        const p = bot.entity.position.floored();
        if (Math.abs(p.x) > 95 || p.z < 172 || p.z > 262) return null;

        let floatingLeaves = 0;
        let stoneOnLawn = 0;
        let closeTorches = 0;
        const torchPts = [];
        const Vec3Ctor = p.constructor;

        for (let dx = -10; dx <= 10; dx += 2) {
            for (let dz = -10; dz <= 10; dz += 2) {
                const x = p.x + dx;
                const z = p.z + dz;
                const b63 = bot.blockAt(new Vec3Ctor(x, 63, z));
                const b64 = bot.blockAt(new Vec3Ctor(x, 64, z));
                if (b64 && (b64.name === 'torch' || b64.name === 'wall_torch')) {
                    torchPts.push([x, z]);
                }
                const inRoadOrHouse = (
                    (x >= -22 && x <= 23 && z >= 191 && z <= 246) ||
                    (x >= -64 && x <= 64 && z >= 213 && z <= 219) ||
                    (x >= 35 && x <= 49 && z >= 209 && z <= 240) ||
                    (Math.abs(x) >= 48 && Math.abs(x) <= 67 && z >= 207 && z <= 243)
                );
                if (!inRoadOrHouse && b63 && ['cobblestone', 'cobbled_deepslate', 'diorite', 'andesite', 'granite'].includes(b63.name)) {
                    stoneOnLawn++;
                }
                for (let y = 68; y <= 75; y += 2) {
                    const bl = bot.blockAt(new Vec3Ctor(x, y, z));
                    if (bl && bl.name?.endsWith('_leaves')) {
                        const trunk = bot.blockAt(new Vec3Ctor(x, 64, z));
                        if (!trunk || !trunk.name?.endsWith('_log')) floatingLeaves++;
                    }
                }
            }
        }
        for (let i = 0; i < torchPts.length; i++) {
            for (let j = 0; j < i; j++) {
                if (Math.abs(torchPts[i][0] - torchPts[j][0]) + Math.abs(torchPts[i][1] - torchPts[j][1]) <= 4) {
                    closeTorches++;
                    break;
                }
            }
        }

        const hasNearbyOpen = (tx, tz, catPrefix) => openItems.some(
            (it) => Math.hypot((it.x || 0) - tx, (it.z || 0) - tz) <= 18 && String(it.action_cmd || '').startsWith(catPrefix)
        );

        let newTask = null;
        if (floatingLeaves >= 14 && !hasNearbyOpen(p.x, p.z, '!pruneFloatingTreesAndBlocks')) {
            newTask = {
                title: `Copa/galhos flutuantes avistados por ${agentName} perto de (${p.x}, 64, ${p.z})`,
                category: 'Percepção Cidadã · Silvicultura',
                owner: 'Orion',
                priority: 2,
                x: p.x, y: 64, z: p.z, radius: 18,
                action_cmd: `!pruneFloatingTreesAndBlocks(${p.x}, ${p.z}, 18)`,
            };
        } else if ((stoneOnLawn >= 6 || closeTorches >= 3) && !hasNearbyOpen(p.x, p.z, '!healLawnAndTorchClutter')) {
            newTask = {
                title: `Gramado com pedras intrusas/excesso de tochas avistado por ${agentName} em (${p.x}, 64, ${p.z})`,
                category: 'Percepção Cidadã · Paisagismo & Luz',
                owner: stoneOnLawn > closeTorches ? 'Flora' : 'Orion',
                priority: 2,
                x: p.x, y: 64, z: p.z, radius: 18,
                action_cmd: `!healLawnAndTorchClutter(${p.x}, ${p.z}, 18)`,
            };
        }

        if (!newTask) return null;

        const nowSec = Math.floor(Date.now() / 1000);
        const nextNum = Number(data.citizen_created_total || 0) + 1;
        const id = `CID-${String(nextNum).padStart(2, '0')}`;
        const entry = {
            id,
            ...newTask,
            evidence_photos: `Criada dinamicamente em campo por ${agentName}`,
            target_ops: 1,
            status: 'open',
            progress_ops: 0,
            created_by: agentName,
            created_at: nowSec,
            claimed_by: null,
            claimed_until: 0,
            completed_by: null,
            completed_at: null,
        };
        data.items.push(entry);
        data.citizen_created_total = nextNum;
        this._save(data);
        return entry;
    }

    formatBacklogReport(agentName = null) {
        const sum = this.getSummary(agentName);
        const charter = agentName ? this.getCitizenCharter(agentName) : null;
        const lines = [
            `=== QUADRO VIVO DE PENDÊNCIAS DA CIDADE v26.0 (Abertas=${sum.open_count} | Concluídas=${sum.done_count} | Criadas pelos Cidadãos=${sum.citizen_created_total}) ===`,
        ];
        if (charter) {
            lines.push(`Seu Papel Social (${charter.agent}): ${charter.social_role}`);
            lines.push(`Sua Essência & Vontade Própria: ${charter.inner_desires_and_free_will}`);
            if (sum.my_top.length > 0) {
                lines.push(`Suas Pendências Prioritárias (${sum.my_open_count}):`);
                for (const t of sum.my_top) {
                    lines.push(`  - [${t.id} P${t.priority}] ${t.title} -> ${t.action_cmd} (${t.evidence_photos})`);
                }
            }
        }
        lines.push('Top Pendências Globais da Sociedade:');
        for (const t of sum.global_top) {
            lines.push(`  - [${t.id} · Resp: ${t.owner} · P${t.priority}] ${t.title} -> ${t.action_cmd}`);
        }
        return lines.join('\n');
    }
}

let _sharedBacklogSingleton = null;
export function getSharedCityBacklog(botsRootDir = null) {
    if (!_sharedBacklogSingleton || (botsRootDir && _sharedBacklogSingleton.rootDir !== path.resolve(botsRootDir))) {
        _sharedBacklogSingleton = new CityBacklogEngine(botsRootDir);
    }
    return _sharedBacklogSingleton;
}
