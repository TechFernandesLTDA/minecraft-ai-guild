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
import { TEN_GIANT_REFACTORINGS_V99 } from './viniccius_davi_codex.js';
export { TEN_GIANT_REFACTORINGS_V99 };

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
            { label: 'Cultura e organização de estantes na Grande Biblioteca', cmd: '!buildGrandLibrary(-6, 64, 240)' },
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
    Vega: {
        agent: 'Vega',
        social_role: 'Arquiteta Paisagista & Guardiã da Topografia (Raio 3x)',
        inner_desires_and_free_will:
            'Sente profunda reverência pela forma natural das colinas, vales, árvores e ravinas: corta montanhas ao meio ou ' +
            'abrir túneis de rato sob o Sítio Grande fere sua alma de paisagista. Sonha com trilhas orgânicas que abraçam o relevo, ' +
            'uma Ravina Norte selvagem e segura com mirantes, e uma Casa Vega integrada à encosta leste em (108, 64, 228).',
        civic_responsibilities: [
            'Restaurar a Reserva Natural da Ravina Norte (x=-14..28, z=162..194): remover blocos flutuantes, muros de cobble aleatórios e túneis de rato.',
            'Selar permanentemente cavidades e túneis de rato sob o Sítio Grande (-24..24, 196..250, y<=63) e Vila Central.',
            'Traçar estradas orgânicas em curvas de nível (degraus/lajes ±1, rampas e pontes) integrando a expansão 3x (270m).',
            'Erguer e cuidar da Casa Vega (108, 64, 228) no Bairro Jardim Leste II, compartilhando recursos com os 6 irmãos.',
        ],
        free_will_initiatives: [
            { label: 'Restauração paisagística da Reserva Natural da Ravina Norte', cmd: '!clearVillageDebris("ravine_restore")' },
            { label: 'Vedação ecológica de túneis de rato sob o Sítio Grande', cmd: '!clearVillageDebris("rat_tunnels")' },
            { label: 'Construção da Casa Vega no terraço leste (105..111, z=221..227)', cmd: '!buildVillageHouse(105, 64, 221, "Vega")' },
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
        action_cmd: '!buildGrandLibrary(-6, 64, 240)',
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
        title: 'Consolidar Portal da Mina Oficial Externa (-115,64,165) e selar túneis de rato do antigo portal (-32,64,206)',
        category: 'Mineração & Contenção',
        owner: 'Atlas',
        priority: 1,
        x: -115, y: 64, z: 165, radius: 28,
        evidence_photos: 'photo_085..photo_088, photo_106',
        action_cmd: '!buildOrganizedMine(-115, 64, 165)',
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
        action_cmd: '!buildLandmark("watchtower", -26, 67, 195)',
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
        action_cmd: '!huntFoodDaytime(6)',
        target_ops: 2,
    },
    {
        id: 'MB-22',
        title: 'Vedar crateras periféricas na Colina Norte/Nordeste e prover estoque limpo de ferro e carvão da Mina Externa (-115,64,165)',
        category: 'Contenção Geotécnica & Segurança',
        owner: 'Atlas',
        priority: 2,
        x: -115, y: 64, z: 165, radius: 30,
        evidence_photos: 'photo_080, photo_087, photo_104, photo_108',
        action_cmd: '!mineResourcesExpedition(12)',
        target_ops: 2,
    },
];

export const RENAN_ORDER_DECREE_V78 = [
    {
        id: 'REQ-01',
        title: '[Decreto P0] Limpar terra/grama acima das ruas de expansão (y..y+3) e nivelar Estrada Oeste',
        category: 'Decreto de Ordem Urbana (P0)',
        owner: 'Antigravity',
        priority: 0,
        x: -38, y: 64, z: 216, radius: 28,
        action_cmd: '!buildPavedRoad(-15, 216, -62, 216, 64)',
        target_ops: 3,
    },
    {
        id: 'REQ-02',
        title: '[Decreto P0] Fechar buracos nas paredes e restaurar pilares originais das Casas Oeste (Antigravity/Atlas/Orion)',
        category: 'Decreto de Ordem Urbana (P0)',
        owner: 'Antigravity',
        priority: 0,
        x: -44, y: 64, z: 224, radius: 24,
        action_cmd: '!cleanRoofAndHoles()',
        target_ops: 3,
    },
    {
        id: 'REQ-03',
        title: '[Decreto P0] Fechar buracos nas paredes, recolocar portas e pilares originais das Casas Leste (Flora/Iris)',
        category: 'Decreto de Ordem Urbana (P0)',
        owner: 'Iris',
        priority: 0,
        x: 58, y: 64, z: 220, radius: 22,
        action_cmd: '!cleanRoofAndHoles()',
        target_ops: 3,
    },
    {
        id: 'REQ-04',
        title: '[Decreto P0] Limpar terra/grama sobre a Estrada Leste e acabar Praça Central sem obstáculos',
        category: 'Decreto de Ordem Urbana (P0)',
        owner: 'Iris',
        priority: 0,
        x: 32, y: 64, z: 216, radius: 24,
        action_cmd: '!buildPavedRoad(12, 216, 56, 216, 64)',
        target_ops: 3,
    },
    {
        id: 'REQ-05',
        title: '[Decreto P0] Remover excesso de tochas (<5m), crafting tables sobrando e blocos soltos/flutuantes por toda a cidade',
        category: 'Decreto de Ordem Urbana (P0)',
        owner: 'Orion',
        priority: 0,
        x: -5, y: 64, z: 216, radius: 70,
        action_cmd: '!clearVillageDebris("clutter_purge")',
        target_ops: 4,
    },
    {
        id: 'REQ-06',
        title: '[Decreto P0] Remover todas as folhas órfãs de árvores cujo tronco já foi cortado',
        category: 'Decreto de Ordem Urbana (P0)',
        owner: 'Orion',
        priority: 0,
        x: -5, y: 64, z: 220, radius: 42,
        action_cmd: '!pruneFloatingTreesAndBlocks(-5, 220, 32)',
        target_ops: 3,
    },
    {
        id: 'REQ-07',
        title: '[Decreto P0] Tapar buracos perto da Torre de Vigia Noroeste (-26,64,195), Ravina e Escadaria',
        category: 'Decreto de Ordem Urbana (P0)',
        owner: 'Orion',
        priority: 0,
        x: -20, y: 64, z: 196, radius: 28,
        action_cmd: '!clearVillageDebris("watchtower_ravine")',
        target_ops: 3,
    },
    {
        id: 'REQ-08',
        title: '[Decreto P0] Desativar portal antigo (-32,64,206) e consolidar Distrito de Mineração Externo (-115,64,165)',
        category: 'Decreto de Ordem Urbana (P0)',
        owner: 'Atlas',
        priority: 0,
        x: -115, y: 64, z: 165, radius: 28,
        action_cmd: '!buildOrganizedMine(-115, 64, 165)',
        target_ops: 3,
    },
    {
        id: 'REQ-09',
        title: '[Decreto P0] Operação Zero Buracos no gramado de toda a vila e provisões para o mutirão',
        category: 'Decreto de Ordem Urbana (P0)',
        owner: 'Flora',
        priority: 0,
        x: 0, y: 64, z: 216, radius: 68,
        action_cmd: '!clearVillageDebris("craters")',
        target_ops: 3,
    },
    {
        id: 'REQ-10',
        title: '[Decreto P0 · Vega] Restaurar Reserva Natural da Ravina Norte (remover blocos flutuantes e muros de cobble)',
        category: 'Decreto de Paisagismo & Reserva (P0)',
        owner: 'Vega',
        backup_owner: 'Orion',
        priority: 0,
        x: 6, y: 64, z: 180, radius: 24,
        action_cmd: '!clearVillageDebris("ravine_restore")',
        target_ops: 3,
    },
    {
        id: 'REQ-11',
        title: '[Decreto P0 · Vega] Selar túneis de rato e cavidades subterrâneas sob o Sítio Grande (Subsolo NO-DIG)',
        category: 'Decreto de Proteção Subterrânea (P0)',
        owner: 'Vega',
        backup_owner: 'Orion',
        priority: 0,
        x: -5, y: 62, z: 222, radius: 24,
        action_cmd: '!clearVillageDebris("rat_tunnels")',
        target_ops: 3,
    },
    {
        id: 'REQ-12',
        title: '[Decreto P0 · Atlas] Transferir oficialmente mineração para o Distrito Externo (-115,64,165)',
        category: 'Decreto de Proteção Subterrânea (P0)',
        owner: 'Atlas',
        backup_owner: 'Orion',
        priority: 0,
        x: -115, y: 64, z: 165, radius: 28,
        action_cmd: '!buildOrganizedMine(-115, 64, 165)',
        target_ops: 2,
    },
    {
        id: 'REQ-13',
        title: '[Decreto P0 · Vega] Construir Casa Vega no Mirante Paisagístico Leste (105..111, z=221..227) e trilha orgânica',
        category: 'Expansão 3x & Casa Vega (P0)',
        owner: 'Vega',
        backup_owner: 'Iris',
        priority: 0,
        x: 108, y: 64, z: 228, radius: 16,
        action_cmd: '!buildVillageHouse(105, 64, 221, "Vega")',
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
        action_cmd: '!buildLandmark("windmill", 24, 64, 224)',
        target_ops: 2,
    },
    {
        key: 'PR-03',
        title: 'Expansão do Acervo Cultural e Estantes da Grande Biblioteca',
        category: 'Prosperidade & Sabedoria',
        owner: 'Iris',
        priority: 3,
        x: -6, y: 64, z: 240, radius: 12,
        action_cmd: '!buildGrandLibrary(-6, 64, 240)',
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
                    version: '78.0',
                    audit_source: 'Antigravity Spectator 108-Photo Multi-Model Audit + Decreto P0 do Renan (v78.0)',
                    created_at: now,
                    updated_at: now,
                    completed_total: 0,
                    citizen_created_total: 0,
                    items: [...RENAN_ORDER_DECREE_V78, ...INITIAL_SPECTATOR_BACKLOG_22].map((it) => ({
                        ...it,
                        status: 'open',
                        progress_ops: 0,
                        created_by: String(it.id).startsWith('REQ-') ? 'Renan (Voz do Alto / Prefeito)' : 'Observador_AGY (Neon+Carbon+Hydrogen)',
                        created_at: now,
                        claimed_by: null,
                        claimed_until: 0,
                        completed_by: null,
                        completed_at: null,
                    })),
                };
                this._save(initial);
            } else {
                // v96.0: Injeta automaticamente as frentes P0 (REQ-01..REQ-13) do Decreto v78 + v96 (Ravina, Subsolo NO-DIG, Mina Externa, Casa Vega)!
                try {
                    const existing = JSON.parse(readFileSync(this.backlogPath, 'utf8'));
                    if (existing && Array.isArray(existing.items)) {
                        const existingIds = new Set(existing.items.map((x) => x.id));
                        const now = Math.floor(Date.now() / 1000);
                        let added = 0;
                        for (const req of RENAN_ORDER_DECREE_V78) {
                            if (!existingIds.has(req.id)) {
                                existing.items.unshift({
                                    ...req,
                                    status: 'open',
                                    progress_ops: 0,
                                    created_by: 'Renan (Voz do Alto / Prefeito)',
                                    created_at: now,
                                    claimed_by: null,
                                    claimed_until: 0,
                                    completed_by: null,
                                    completed_at: null,
                                });
                                added++;
                            }
                        }
                        if (added > 0) {
                            existing.version = '78.0';
                            this._save(existing);
                        }
                        // v83.0: normaliza comandos antigos salvos com aridade errada (!buildLandmark exige tipo + x, y, z)
                        const lmCoords = { windmill: '24, 64, 224', watchtower: '-26, 67, 195', port: '10, 64, 246' };
                        let normalized = 0;
                        for (const it of existing.items) {
                            const m = String(it.action_cmd || '').match(/^!buildLandmark\(\s*"(windmill|watchtower|port)"\s*\)$/);
                            if (m) {
                                it.action_cmd = `!buildLandmark("${m[1]}", ${lmCoords[m[1]]})`;
                                normalized++;
                            }
                            if (String(it.action_cmd || '').includes('!pruneFloatingTreesAndBlocks(-5, 220, 42)')) {
                                it.action_cmd = '!pruneFloatingTreesAndBlocks(-5, 220, 32)';
                                normalized++;
                            }
                            if (String(it.id) === 'MB-09' || String(it.id) === 'REQ-08') {
                                if (String(it.action_cmd || '').includes('-32, 64, 206')) {
                                    it.action_cmd = '!buildOrganizedMine(-115, 64, 165)';
                                    it.x = -115; it.y = 64; it.z = 165;
                                    normalized++;
                                }
                            }
                            if (String(it.action_cmd || '').includes('!buildVillageHouse(108, 64, 228, "Vega")')) {
                                it.action_cmd = '!buildVillageHouse(105, 64, 221, "Vega")';
                                normalized++;
                            }
                            if (String(it.action_cmd || '').trim() === '!buildVillageRoads()') {
                                it.action_cmd = '!buildPavedRoad(5, 216, 62, 216, 64)';
                                normalized++;
                            }
                            if (String(it.action_cmd || '').trim() === '!harvestAndReplant()') {
                                it.action_cmd = '!buildCommunityFarm(14, 64, 218)';
                                normalized++;
                            }
                            if (/^!buildCivicSpace\(\s*"plaza"/i.test(String(it.action_cmd || '')) && !/42\s*,\s*64\s*,\s*216/.test(String(it.action_cmd || ''))) {
                                it.action_cmd = '!buildCivicSpace("plaza", 42, 64, 216)';
                                it.x = 42; it.y = 64; it.z = 216;
                                normalized++;
                            }
                            if (String(it.id || '').startsWith('AUD-') && String(it.action_cmd || '').trim() === '!cleanRoofAndHoles()') {
                                const spec = resolveAuditBuildingSpec(String(it.title || ''));
                                if (spec && spec.cmd !== '!cleanRoofAndHoles()') {
                                    it.action_cmd = spec.cmd;
                                    it.owner = spec.owner;
                                    it.x = spec.x; it.y = spec.y; it.z = spec.z;
                                    normalized++;
                                }
                            }
                        }
                        if (normalized > 0) this._save(existing);
                    }
                } catch {}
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
        const inProgressItems = openItems.filter((i) => i.status === 'in_progress');
        const doneItems = data.items.filter((i) => i.status === 'done');
        const humanOpen = openItems.filter((i) => String(i.id || '').startsWith('REQ-'));
        const myOpen = agentName
            ? openItems.filter((i) => i.owner === agentName).sort((a, b) => (a.priority - b.priority) || ((a.created_at || 0) - (b.created_at || 0)))
            : openItems;
        return {
            total: data.items.length,
            open_count: openItems.length,
            in_progress_count: inProgressItems.length,
            done_count: doneItems.length,
            citizen_created_total: data.citizen_created_total || 0,
            human_requests_open: humanOpen.length,
            mayor_management: data.mayor_management || null,
            my_open_count: myOpen.length,
            my_top: myOpen.slice(0, 3),
            global_top: [...openItems].sort((a, b) => (a.priority - b.priority) || ((a.created_at || 0) - (b.created_at || 0))).slice(0, 6),
        };
    }

    /**
     * M10-R03: Enfileira múltiplos pedidos humanos (ou da Voz do Alto) como cards REQ-xx
     * no backlog sem sobrescrever pedidos anteriores, deixando o Prefeito organizar e distribuir.
     */
    queueHumanRequests(source, rawMessage) {
        const msg = String(rawMessage || '').trim();
        if (!msg || msg.length < 4) return { queued: [], reconfirmed: [], immediate_only: true };

        // Ignora comandos puramente de reunião imediata ("venham aqui") sem pedido de obra
        const isPureMovement = /^\s*(venham|vem|venha|aqui|me sig|siga|parem|oi|ol[aá]|bom dia|boa noite)[^a-zA-Z0-9]*$/i.test(msg);
        if (isPureMovement) return { queued: [], reconfirmed: [], immediate_only: true };

        // Divide pedidos compostos por quebra de linha, ponto-e-vírgula, vírgula ou " e "
        const rawClauses = msg
            .split(/(?:\r?\n|[;.]|\s+,\s+|,\s+|\s+e\s+(?=(?:fa[cç]|arrum|consert|constru|termin|limp|plant|miner|ilumin|reform|melhor|cri|fech|tamp|coloc|fazer|precis|quero|telhad|bibliot|s[ií]tio|pra[cç]a|mercad|estrad|ravin|mina|casas?|comid|arvor|[aá]rvor)))/i)
            .map((s) => s.trim())
            .filter((s) => s.length >= 4);

        const clauses = rawClauses.length > 0 ? rawClauses : [msg];
        const data = this._load();
        const nowSec = Math.floor(Date.now() / 1000);
        const queued = [];
        const reconfirmed = [];
        const seenRulesInMsg = new Set();

        for (const clause of clauses) {
            const matchedRule = HUMAN_REQUEST_ROUTING_RULES_V39.find((r) => r.pattern.test(clause));
            if (!matchedRule) continue;
            if (seenRulesInMsg.has(matchedRule.key)) continue;
            seenRulesInMsg.add(matchedRule.key);

            // Deduplica contra qualquer card aberto com a mesma skill de execução
            const existingOpen = data.items.find(
                (it) => it.status !== 'done' && String(it.action_cmd || '') === matchedRule.action_cmd
            );
            if (existingOpen) {
                existingOpen.priority = 0;
                existingOpen.reconfirmed_by = source;
                existingOpen.reconfirmed_at = nowSec;
                if (!existingOpen.human_note) {
                    existingOpen.human_note = clause.slice(0, 140);
                }
                reconfirmed.push(existingOpen);
                continue;
            }

            const nextReq = Number(data.human_requests_total || 0) + 1;
            const id = `REQ-${String(nextReq).padStart(2, '0')}`;
            const entry = {
                id,
                title: `[Pedido ${source}] ${clause.slice(0, 110)}`,
                category: matchedRule.category,
                owner: matchedRule.owner,
                backup_owner: matchedRule.backup_owner,
                priority: matchedRule.priority,
                x: matchedRule.x,
                y: matchedRule.y,
                z: matchedRule.z,
                radius: matchedRule.radius,
                evidence_photos: `Solicitado por ${source} em tempo real`,
                action_cmd: matchedRule.action_cmd,
                target_ops: 2,
                status: 'open',
                progress_ops: 0,
                source_type: 'human_request',
                created_by: source,
                created_at: nowSec,
                claimed_by: null,
                claimed_until: 0,
                completed_by: null,
                completed_at: null,
            };
            data.items.push(entry);
            data.human_requests_total = nextReq;
            queued.push(entry);
        }

        if (queued.length > 0 || reconfirmed.length > 0) {
            this._save(data);
            this.triageAndRebalanceByMayor({});
        }
        return { queued, reconfirmed, immediate_only: queued.length === 0 && reconfirmed.length === 0 };
    }

    /**
     * v100.0: Enfileira contribuição PIX de apoiador (mín. R$ 3,00, até 300 caracteres)
     * como missão prioritária PIX-xx no topo absoluto do backlog municipal.
     * Nunca descarta pedidos livres: aplica roteamento semântico expandido com fallback garantido.
     */
    queuePatronPixRequest({ supporter = 'Apoiador PIX', amountBrl = 3.00, message = '' } = {}) {
        const cleanMsg = String(message || '').replace(/\s+/g, ' ').trim().slice(0, 300);
        const cleanSupporter = String(supporter || 'Apoiador PIX').replace(/\s+/g, ' ').trim().slice(0, 32) || 'Apoiador PIX';
        const amount = Math.max(3.00, Math.round(Number(amountBrl || 3.00) * 100) / 100);
        if (!cleanMsg) {
            throw new Error('Mensagem PIX vazia.');
        }

        const data = this._load();
        const nowSec = Math.floor(Date.now() / 1000);
        const amountFmt = amount.toFixed(2).replace('.', ',');

        // Verifica se o apoiador citou explicitamente algum dos 6 cidadãos
        const citedAgent = MAYOR_CITIZENS_ORDER.find((name) => new RegExp(`\\b${name}\\b`, 'i').test(cleanMsg)) || null;

        // Regras extras específicas para comandos Survival canônicos
        let spec = null;
        if (/\b(fornalh|fundir|vidro|ferrament|armadur|espada|picareta|craft|forj)\w*/i.test(cleanMsg)) {
            spec = { owner: 'Atlas', category: 'Apoio PIX · Fundição & Forja', action_cmd: '!smartSmelt()', x: -6, y: 64, z: 222, radius: 14 };
        } else if (/\b(ba[uú]|estoque|organiz|deposit|guardar|armaz[eé]m)\w*/i.test(cleanMsg)) {
            spec = { owner: 'Atlas', category: 'Apoio PIX · Logística & Estoque', action_cmd: '!organizeAndDeposit()', x: -5, y: 64, z: 222, radius: 14 };
        } else if (/\b(ca[cç]a|carne|vaca|porco|ovelha|frango|alimento)\w*/i.test(cleanMsg)) {
            spec = { owner: 'Flora', category: 'Apoio PIX · Caça & Culinária', action_cmd: '!huntFoodDaytime(6)', x: 10, y: 64, z: 205, radius: 22 };
        } else if (/\b(reflorestar|plantar\s+[aá]rvore|muda|lenha|madeira|bosque)\w*/i.test(cleanMsg)) {
            spec = { owner: 'Vega', category: 'Apoio PIX · Silvicultura Sustentável', action_cmd: '!tendTreeFarm("auto")', x: 78, y: 64, z: 214, radius: 22 };
        } else if (/\b(escadaria|silo|ravina)\w*/i.test(cleanMsg)) {
            spec = { owner: 'Iris', category: 'Apoio PIX · Escadaria da Ravina', action_cmd: '!buildRavineSpiralStaircase(6, 64, 185, 8)', x: 6, y: 64, z: 185, radius: 18 };
        } else if (/\b(organizar\s+mina|nova\s+mina|construir\s+mina)\w*/i.test(cleanMsg)) {
            spec = { owner: 'Atlas', category: 'Apoio PIX · Mina Organizada', action_cmd: '!buildOrganizedMine(-115, 64, 165)', x: -115, y: 64, z: 165, radius: 22 };
        } else if (/\b(construir\s+casa|fazer\s+casa|nova\s+casa|chal[eé])\w*/i.test(cleanMsg)) {
            const houseByAgent = {
                Antigravity: [-44, 64, 224],
                Atlas: [-58, 64, 210],
                Orion: [-58, 64, 234],
                Flora: [58, 64, 210],
                Iris: [58, 64, 228],
                Vega: [105, 64, 221],
            };
            const targetName = citedAgent || 'Iris';
            const [hx, hy, hz] = houseByAgent[targetName] || [58, 64, 228];
            spec = { owner: targetName, category: 'Apoio PIX · Arquitetura Residencial', action_cmd: `!buildVillageHouse(${hx}, ${hy}, ${hz}, "${targetName}")`, x: hx, y: hy, z: hz, radius: 16 };
        } else {
            const matchedRule = HUMAN_REQUEST_ROUTING_RULES_V39.find((r) => r.pattern.test(cleanMsg));
            if (matchedRule) {
                spec = {
                    owner: matchedRule.owner,
                    category: `Apoio PIX · ${matchedRule.category.replace(/^Pedido Humano\s*·\s*/i, '')}`,
                    action_cmd: matchedRule.action_cmd,
                    x: matchedRule.x,
                    y: matchedRule.y,
                    z: matchedRule.z,
                    radius: matchedRule.radius,
                };
            }
        }

        // Fallback universal garantido: NUNCA descarta uma missão de apoiador PIX!
        if (!spec) {
            const openCounts = Object.fromEntries(MAYOR_CITIZENS_ORDER.map((c) => [c, 0]));
            for (const it of data.items) {
                if (it.status !== 'done' && it.is_pix_patron && MAYOR_CITIZENS_ORDER.includes(it.owner)) {
                    openCounts[it.owner]++;
                }
            }
            const fallbackOwner = citedAgent || MAYOR_CITIZENS_ORDER.slice().sort((a, b) => openCounts[a] - openCounts[b])[0] || 'Antigravity';
            spec = {
                owner: fallbackOwner,
                category: 'Apoio PIX · Missão Especial da Comunidade',
                action_cmd: '!beautifyCivicDetail("auto")',
                x: 20, y: 64, z: 216, radius: 24,
            };
        }

        const assignedOwner = citedAgent || spec.owner || 'Antigravity';
        const nextPixNum = Number(data.pix_requests_total || 0) + 1;
        const id = `PIX-${String(nextPixNum).padStart(2, '0')}`;
        const entry = {
            id,
            title: `[PIX R$ ${amountFmt} · ${cleanSupporter}] ${cleanMsg}`,
            category: spec.category,
            owner: assignedOwner,
            backup_owner: assignedOwner === 'Antigravity' ? 'Iris' : 'Antigravity',
            priority: 0,
            is_pix_patron: true,
            patron_supporter: cleanSupporter,
            patron_amount_brl: amount,
            patron_message: cleanMsg,
            human_note: cleanMsg,
            x: spec.x,
            y: spec.y,
            z: spec.z,
            radius: spec.radius,
            evidence_photos: `Contribuição PIX R$ ${amountFmt} por ${cleanSupporter}`,
            action_cmd: spec.action_cmd,
            target_ops: 1,
            status: 'open',
            progress_ops: 0,
            source_type: 'pix_patron',
            created_by: `${cleanSupporter} (PIX R$ ${amountFmt})`,
            // created_at=1 coloca missões PIX no topo absoluto de P0 na triagem do Prefeito!
            created_at: 1,
            created_at_real: nowSec,
            claimed_by: null,
            claimed_until: 0,
            completed_by: null,
            completed_at: null,
            completion_summary: null,
        };

        data.items.push(entry);
        data.pix_requests_total = nextPixNum;
        this._save(data);
        this.triageAndRebalanceByMayor({});
        return entry;
    }

    /**
     * M10-R01 + M10-R02 + M10-R07:
     * Orquestrador Executivo do Prefeito Antigravity:
     *  1) Sincroniza o backlog com a auditoria 3D real do mundo Anvil (fecha cards zerados, eleva telhados abertos);
     *  2) Garante guardas vitais recorrentes (SYS-FOOD e SYS-FUEL) quando estoques caem;
     *  3) Rebalanceia automaticamente a carga entre os 5 cidadãos para que ninguém fique gargalado
     *     enquanto um colega compatível está ocioso (ex: Iris na Biblioteca + Orion no Sítio Grande).
     */
    triageAndRebalanceByMayor({ auditRaw = null, ledger = null, mcDay = null } = {}) {
        const data = this._load();
        const nowSec = Math.floor(Date.now() / 1000);
        let autoClosed = 0;
        let autoOpened = 0;
        let rebalancedNow = 0;

        // 1. M10-R02: Auto-Sync com Auditoria 3D Anvil
        let roofStatus = data.mayor_management?.roof_status || {
            sitio_roof_holes: null,
            library_roof_holes: null,
            sitio_score: null,
            library_score: null,
        };
        if (auditRaw && typeof auditRaw === 'object') {
            const defects = auditRaw.landscape_defects || auditRaw.defects || {};
            const buildings = Array.isArray(auditRaw.buildings) ? auditRaw.buildings : [];
            const sitioBld = buildings.find((b) => /s[ií]tio grande/i.test(String(b.name || '')));
            const libBld = buildings.find((b) => /grande biblioteca/i.test(String(b.name || '')));

            const sitioHoles = Number.isFinite(Number(defects.sitio_roof_holes))
                ? Number(defects.sitio_roof_holes)
                : (sitioBld && Number.isFinite(Number(sitioBld.roof_holes)) ? Number(sitioBld.roof_holes) : null);
            const libHoles = Number.isFinite(Number(defects.library_roof_holes))
                ? Number(defects.library_roof_holes)
                : (libBld && Number.isFinite(Number(libBld.roof_holes)) ? Number(libBld.roof_holes) : null);

            roofStatus = {
                sitio_roof_holes: sitioHoles,
                library_roof_holes: libHoles,
                sitio_score: sitioBld ? Number(sitioBld.score) : null,
                library_score: libBld ? Number(libBld.score) : null,
            };

            const syncRoofCard = (cardId, cmdName, holes, score, label) => {
                if (holes === null) return;
                const matching = data.items.filter(
                    (it) => it.id === cardId || String(it.action_cmd || '') === cmdName
                );
                if (holes === 0 && (score === null || score >= 9.5)) {
                    for (const it of matching) {
                        if (it.status !== 'done') {
                            it.status = 'done';
                            it.completed_by = 'Auditoria_3D_Anvil';
                            it.completed_at = nowSec;
                            it.audit_metric = `0 vãos abertos (${label} 100% fechado)`;
                            data.completed_total = Number(data.completed_total || 0) + 1;
                            autoClosed++;
                        }
                    }
                } else if (holes > 0) {
                    const primary = data.items.find((it) => it.id === cardId);
                    if (primary) {
                        if (primary.status === 'done') {
                            primary.status = 'open';
                            primary.completed_at = null;
                            primary.completed_by = null;
                            autoOpened++;
                        }
                        primary.priority = 0;
                        primary.audit_metric = `${holes} vãos abertos no telhado`;
                    }
                }
            };

            syncRoofCard('MB-01', '!renovateSitioGrande()', sitioHoles, roofStatus.sitio_score, 'Sítio Grande');
            syncRoofCard('MB-03', '!buildGrandLibrary(-6, 64, 240)', libHoles, roofStatus.library_score, 'Grande Biblioteca');

            // Sincroniza edifícios com nota baixa (< 8.5) exceto Sítio/Biblioteca (já cobertos acima)
            for (const b of buildings) {
                const name = String(b.name || '');
                if (/s[ií]tio grande|grande biblioteca/i.test(name)) continue;
                const slug = name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 14);
                const audId = `AUD-${slug}`;
                const existing = data.items.find((it) => it.id === audId);
                const score = Number(b.score ?? 10);
                if (score >= 9.5 && existing && existing.status !== 'done') {
                    existing.status = 'done';
                    existing.completed_by = 'Auditoria_3D_Anvil';
                    existing.completed_at = nowSec;
                    data.completed_total = Number(data.completed_total || 0) + 1;
                    autoClosed++;
                } else if (existing && existing.status !== 'done' && String(existing.action_cmd || '').trim() === '!cleanRoofAndHoles()') {
                    const spec = resolveAuditBuildingSpec(name);
                    if (spec && spec.cmd !== '!cleanRoofAndHoles()') {
                        existing.action_cmd = spec.cmd;
                        existing.owner = spec.owner;
                        existing.x = spec.x; existing.y = spec.y; existing.z = spec.z;
                        autoOpened++;
                    }
                } else if (score < 8.4 && !existing) {
                    const spec = resolveAuditBuildingSpec(name, b);
                    data.items.push({
                        id: audId,
                        title: `[Auditoria 3D] Elevar padrão de ${name} (nota atual ${score}/10)`,
                        category: 'Auditoria 3D Automática',
                        owner: spec.owner,
                        priority: 1,
                        x: spec.x, y: spec.y, z: spec.z, radius: 16,
                        evidence_photos: `Raio-X 3D Anvil: nota ${score}/10`,
                        action_cmd: spec.cmd,
                        target_ops: 2,
                        status: 'open',
                        progress_ops: 0,
                        source_type: 'audit_3d',
                        created_by: 'Auditoria_3D_Anvil',
                        created_at: nowSec,
                        claimed_by: null,
                        claimed_until: 0,
                        completed_by: null,
                        completed_at: null,
                    });
                    autoOpened++;
                }
            }
        }

        // 2. M10-R07: Guardas Vitais Recorrentes (SYS-FOOD & SYS-FUEL)
        // Só aciona quando há telemetria real de inventário/agentes (evita falso alarme em boot a frio)
        const hasTelemetry = ledger && typeof ledger === 'object' && (
            Number(ledger.active_agents || 0) > 0 ||
            Number(ledger.total_cooked_food || 0) > 0 ||
            Number(ledger.total_coal || 0) > 0 ||
            Number(ledger.total_logs || 0) > 0
        );
        if (hasTelemetry) {
            const totalFood = Number(ledger.total_cooked_food || 0) + Number(ledger.total_raw_edible || 0);
            const totalFuel = Number(ledger.total_coal || 0) + Number(ledger.total_logs || 0);

            const upsertVitalCard = (id, needed, healthy, spec) => {
                const existing = data.items.find((it) => it.id === id);
                if (needed) {
                    if (!existing) {
                        data.items.push({
                            id,
                            ...spec,
                            target_ops: 1,
                            status: 'open',
                            progress_ops: 0,
                            source_type: 'vital_guard',
                            created_by: 'Prefeito_Antigravity',
                            created_at: nowSec,
                            claimed_by: null,
                            claimed_until: 0,
                            completed_by: null,
                            completed_at: null,
                        });
                        autoOpened++;
                    } else if (existing.status === 'done') {
                        existing.status = 'open';
                        existing.priority = 0;
                        existing.completed_at = null;
                        existing.completed_by = null;
                        autoOpened++;
                    }
                } else if (healthy && existing && existing.status !== 'done') {
                    existing.status = 'done';
                    existing.completed_by = 'Estoque_Verificado';
                    existing.completed_at = nowSec;
                    data.completed_total = Number(data.completed_total || 0) + 1;
                    autoClosed++;
                }
            };

            upsertVitalCard('SYS-FOOD', totalFood < 6, totalFood >= 12, {
                title: 'Guarda Vital: Estoque de comida baixo (<6) — caçar, colher e assar para a cidade',
                category: 'Guarda Vital · Segurança Alimentar',
                owner: 'Flora',
                backup_owner: 'Antigravity',
                priority: 0,
                x: 10, y: 64, z: 205, radius: 18,
                evidence_photos: `Estoque atual: ${totalFood} itens`,
                action_cmd: Number(ledger.total_smeltable_food || 0) >= 4 ? '!smartSmelt()' : '!huntFoodDaytime(6)',
            });

            upsertVitalCard('SYS-FUEL', totalFuel < 12, totalFuel >= 24, {
                title: 'Guarda Vital: Combustível da Lareira Central baixo (<12) — minerar carvão/madeira na Mina Externa (-115,64,165)',
                category: 'Guarda Vital · Lareira Central',
                owner: 'Atlas',
                backup_owner: 'Orion',
                priority: 0,
                x: -115, y: 64, z: 165, radius: 22,
                evidence_photos: `Estoque atual: ${totalFuel} carvão+troncos`,
                action_cmd: '!mineResourcesExpedition(10)',
            });

            // MR-09 (VD-43 / VD-55): Guarda vital de madeira nobre para nunca travar obras em 0 toras!
            const totalLogs = Number(ledger.total_logs || 0);
            upsertVitalCard('SYS-TIMBER', totalLogs < 8, totalLogs >= 18, {
                title: 'Guarda Vital: Estoque de madeira nobre baixo (<8 toras) — colher e replantar nos Bosques Sustentáveis',
                category: 'Guarda Vital · Silvicultura Sustentável',
                owner: 'Orion',
                backup_owner: 'Vega',
                priority: 0,
                x: 78, y: 64, z: 214, radius: 22,
                evidence_photos: `Estoque atual: ${totalLogs} toras`,
                action_cmd: '!tendTreeFarm("auto")',
            });
        }

        // 3. M10-R01 / v100.2: Limpa cards CID-* de floresta selvagem fora do perímetro urbano & duplicata antiga Casa Vega (108,64,228)
        for (const it of data.items) {
            if (it.status === 'done' || it.is_pix_patron) continue;
            const idStr = String(it.id || '');
            const ix = Number(it.x ?? 0);
            const iz = Number(it.z ?? 220);
            const outOfUrbanCore = idStr.startsWith('CID-') && (ix < -90 || ix > 125 || iz < 165 || iz > 265);
            const legacyVegaDup = idStr === 'AUD-CASA_VEGA_108_';
            if (outOfUrbanCore || legacyVegaDup) {
                it.status = 'done';
                it.completed_by = 'Prefeito_Antigravity';
                it.completed_at = nowSec;
                it.audit_metric = legacyVegaDup
                    ? 'Consolidado em AUD-CASA_VEGA_105_ (105,64,221)'
                    : 'Fora do perímetro urbano (preserva floresta selvagem natural)';
                data.completed_total = Number(data.completed_total || 0) + 1;
                autoClosed++;
            }
        }

        // Rebalanceamento Executivo de Carga pelo Prefeito Antigravity
        const openItems = data.items
            .filter((i) => i.status !== 'done')
            .sort((a, b) => (a.priority - b.priority) || ((a.created_at || 0) - (b.created_at || 0)));

        const p0Counts = Object.fromEntries(MAYOR_CITIZENS_ORDER.map((c) => [c, 0]));
        const totalOpenCounts = Object.fromEntries(MAYOR_CITIZENS_ORDER.map((c) => [c, 0]));
        for (const it of openItems) {
            if (MAYOR_CITIZENS_ORDER.includes(it.owner)) {
                totalOpenCounts[it.owner]++;
                if (Number(it.priority) <= 0) p0Counts[it.owner]++;
            }
        }

        // Se alguém acumular >= 2 tarefas P0 enquanto um colega compatível tem 0 P0, o Prefeito rebalanceia!
        for (const owner of MAYOR_CITIZENS_ORDER) {
            if (p0Counts[owner] < 2) continue;
            const ownerP0s = openItems.filter((it) => it.owner === owner && Number(it.priority) <= 0);
            for (let idx = 1; idx < ownerP0s.length; idx++) {
                const task = ownerP0s[idx];
                if (task.is_pix_patron) continue; // Missões PIX permanecem com o cidadão designado/pedido pelo apoiador!
                const candidates = [
                    ...(task.backup_owner ? [task.backup_owner] : []),
                    ...(COMPATIBLE_BACKUP_OWNERS[owner] || []),
                ].filter((c, pos, arr) => MAYOR_CITIZENS_ORDER.includes(c) && c !== owner && arr.indexOf(c) === pos);

                const freePeer = candidates.find((c) => p0Counts[c] === 0);
                if (freePeer) {
                    task.reassigned_from = task.reassigned_from || owner;
                    task.reassigned_by = 'Prefeito Antigravity';
                    task.owner = freePeer;
                    p0Counts[owner]--;
                    p0Counts[freePeer]++;
                    totalOpenCounts[owner]--;
                    totalOpenCounts[freePeer]++;
                    rebalancedNow++;
                }
            }
        }

        // v100.2: Rebalanceamento de carga geral (P1/P2) — impede que Flora/Orion fiquem com 10+ tarefas enquanto Antigravity/Iris estão com 0!
        for (const owner of MAYOR_CITIZENS_ORDER) {
            if (totalOpenCounts[owner] < 4) continue;
            const ownerLater = openItems.filter(
                (it) => it.owner === owner && !it.is_pix_patron && Number(it.priority) >= 1 && String(it.source_type || '') !== 'vital_guard'
            );
            for (const task of ownerLater) {
                if (totalOpenCounts[owner] <= 3) break;
                const candidates = (COMPATIBLE_BACKUP_OWNERS[owner] || [])
                    .filter((c) => MAYOR_CITIZENS_ORDER.includes(c) && c !== owner);
                const bestPeer = candidates
                    .slice()
                    .sort((a, b) => totalOpenCounts[a] - totalOpenCounts[b])[0];
                if (bestPeer && totalOpenCounts[bestPeer] + 1 < totalOpenCounts[owner]) {
                    task.reassigned_from = task.reassigned_from || owner;
                    task.reassigned_by = 'Prefeito Antigravity';
                    task.owner = bestPeer;
                    totalOpenCounts[owner]--;
                    totalOpenCounts[bestPeer]++;
                    rebalancedNow++;
                }
            }
        }

        // Monta o Sprint Executivo sem colisão: 1 tarefa principal por cidadão
        // v97.7: Ignora cartões da Praça Central enquanto faltar ferro (<3) para o balde d'água da fonte.
        const plazaIronBlocked = Boolean(hasTelemetry && Number(ledger.total_iron_ingot || 0) < 3);
        const isSprintEligible = (it) =>
            !usedIds.has(it.id) &&
            !(plazaIronBlocked && /^!buildCivicSpace\(\s*"plaza"/i.test(String(it.action_cmd || '')));
        const sprintByCitizen = {};
        const usedIds = new Set();
        for (const citizen of MAYOR_CITIZENS_ORDER) {
            let pick = openItems.find((it) => it.owner === citizen && isSprintEligible(it));
            if (!pick) {
                pick = openItems.find((it) => isSprintEligible(it));
            }
            if (!pick) {
                pick = openItems.find((it) => !usedIds.has(it.id));
            }
            if (pick) {
                usedIds.add(pick.id);
                sprintByCitizen[citizen] = {
                    id: pick.id,
                    title: pick.title,
                    priority: pick.priority,
                    status: pick.status,
                    action_cmd: pick.action_cmd,
                    reassigned_by: pick.reassigned_by || null,
                    audit_metric: pick.audit_metric || null,
                };
            } else {
                sprintByCitizen[citizen] = null;
            }
        }

        const prevRebalanced = Number(data.mayor_management?.rebalanced_total || 0);
        data.mayor_management = {
            version: '39.0',
            mayor: 'Antigravity',
            last_triage_day: mcDay ?? data.mayor_management?.last_triage_day ?? 0,
            last_triage_at: nowSec,
            rebalanced_total: prevRebalanced + rebalancedNow,
            rebalanced_last_run: rebalancedNow,
            auto_closed_last_run: autoClosed,
            auto_opened_last_run: autoOpened,
            workload_counts: totalOpenCounts,
            p0_counts: p0Counts,
            sprint_by_citizen: sprintByCitizen,
            roof_status: roofStatus,
            human_requests_open: openItems.filter((i) => String(i.id || '').startsWith('REQ-')).length,
            audit_synced: Boolean(auditRaw),
        };

        this._save(data);
        return data.mayor_management;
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
                cmd: (ledger.total_smeltable_food || 0) >= 4 ? '!smartSmelt()' : '!huntFoodDaytime(6)',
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
        const isPureMoveCmd = /^!(?:goToCoordinates|goToSurface|goToPlayer|stop|stats|inventory)\b/i.test(String(commandName || ''));
        // Prioriza primeiro fechar missão PIX atribuída ao agente (aceita comando roteado ou outra skill produtiva escolhida pelo LLM!)
        let match = data.items.find(
            (i) => i.status !== 'done' && i.is_pix_patron && (i.claimed_by === agentName || i.owner === agentName) && (
                String(i.action_cmd || '').startsWith(commandName) || !isPureMoveCmd
            )
        );
        if (!match) {
            match = data.items.find(
                (i) => i.status !== 'done' && (
                    i.claimed_by === agentName ||
                    (i.owner === agentName && String(i.action_cmd || '').startsWith(commandName))
                ) && String(i.action_cmd || '').startsWith(commandName)
            );
        }
        if (!match) return null;

        match.progress_ops = Number(match.progress_ops || 0) + (instantComplete ? Number(match.target_ops || 2) : 1);
        let finishedNow = false;
        if (instantComplete || match.progress_ops >= Number(match.target_ops || 2)) {
            match.status = 'done';
            match.completed_by = agentName;
            match.completed_at = nowSec;
            if (match.is_pix_patron) {
                match.completion_summary = txt.replace(/\s+/g, ' ').trim().slice(0, 140) || `Executado com ${commandName}`;
            }
            data.completed_total = Number(data.completed_total || 0) + 1;
            finishedNow = true;
            const remainingOpen = data.items.filter((i) => i.status !== 'done').length;
            if (remainingOpen <= 4) {
                this._unlockNextProsperityGoal(data);
            }
        }
        this._save(data);
        return {
            id: match.id,
            title: match.title,
            finishedNow,
            progress_ops: match.progress_ops,
            isPixPatron: Boolean(match.is_pix_patron),
            patronSupporter: match.patron_supporter || null,
            patronAmountBrl: match.patron_amount_brl || null,
            patronMessage: match.patron_message || null,
            completionSummary: match.completion_summary || null,
        };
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
        if (openItems.length >= 42) return null; // Evita inflar fila além do saudável (comportando 22 MB + 13 REQ iniciais)

        const p = bot.entity.position.floored();
        // v100.2: Perímetro estritamente urbano & bairros (não transforma floresta selvagem/Mina Externa em spam CID-*)
        if (p.x < -90 || p.x > 125 || p.z < 165 || p.z > 265) return null;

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
                    (Math.abs(x) >= 48 && Math.abs(x) <= 67 && z >= 207 && z <= 243) ||
                    (x >= 100 && x <= 116 && z >= 220 && z <= 236)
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
            `=== QUADRO VIVO DE PENDÊNCIAS DA CIDADE v39.0 — GESTÃO DO PREFEITO ANTIGRAVITY (Abertas=${sum.open_count} | Em Curso=${sum.in_progress_count} | Concluídas=${sum.done_count} | Pedidos Humanos=${sum.human_requests_open}) ===`,
        ];
        if (sum.mayor_management?.roof_status) {
            const rs = sum.mayor_management.roof_status;
            if (rs.sitio_roof_holes !== null || rs.library_roof_holes !== null) {
                lines.push(`Monitor de Telhados 3D: Sítio Grande=${rs.sitio_roof_holes ?? '?'} vãos | Grande Biblioteca=${rs.library_roof_holes ?? '?'} vãos`);
            }
        }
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

export const TEN_EVALUATION_IMPROVEMENT_ROUNDS_V39 = Object.freeze([
    { id: 'M10-R01', title: 'Orquestração Executiva do Backlog pelo Prefeito', focus: 'Triagem, priorização P0-P3 e rebalanceamento dinâmico de carga entre os 5 cidadãos sem colisões.' },
    { id: 'M10-R02', title: 'Auto-Sync Auditoria 3D Anvil <-> Backlog', focus: 'Defeitos reais de blocos (telhados, ruas, prédios) abrem/fecham cards automaticamente.' },
    { id: 'M10-R03', title: 'Fila Multi-Pedidos Humanos (REQ-xx)', focus: 'Pedidos compostos no chat viram cards REQ-xx triados pelo Prefeito sem sobrescrever pedidos anteriores.' },
    { id: 'M10-R04', title: 'Desbloqueio de Poço & Picareta do Atlas', focus: 'Escape automático de valas (Y<=62) para superfície Y=64 e proteção contra loop de craft.' },
    { id: 'M10-R05', title: 'Roteamento Seguro de Cama Noturna', focus: 'Entrada pela porta frontal (-5, 64, 215) e corredor (-5, 64, 222) antes de clicar na cama pessoal.' },
    { id: 'M10-R06', title: 'Raio-X 3D dos Telhados (Sítio + Biblioteca)', focus: 'Contagem exata de vãos abertos em sitio_roof_holes e library_roof_holes na auditoria Anvil.' },
    { id: 'M10-R07', title: 'Guardas Vitais Recorrentes (SYS-FOOD & SYS-FUEL)', focus: 'Cards P0 automáticos de comida e combustível da Lareira Central quando o estoque baixa.' },
    { id: 'M10-R08', title: 'Assembleia da Alvorada com Sprint Review do Prefeito', focus: 'Prefeito Antigravity publica boletim do Sprint junto às Leis Frostpunk, Fé, Mandamentos e Sonhos.' },
    { id: 'M10-R09', title: 'Quadro Kanban Vivo do Prefeito no Mirantia 3D v39.0', focus: 'Painel interativo com Sprint dos 5 cidadãos, progresso dos telhados e fila REQ-xx em tempo real.' },
    { id: 'M10-R10', title: 'Validação Integrada & Deploy Zero-Downtime OCI', focus: 'Seção 17 de testes automatizados + 45 testes Python + hot-reload sem derrubar o mundo.' },
]);

const MAYOR_CITIZENS_ORDER = ['Antigravity', 'Iris', 'Orion', 'Flora', 'Atlas', 'Vega'];

const HUMAN_REQUEST_ROUTING_RULES_V39 = [
    {
        key: 'sitio_telhado',
        pattern: /\b(telhad|cobert|goteir|teto|reforma|renov)\w*.*\b(s[ií]tio|casa grande|sede)\b|\b(s[ií]tio|casa grande)\b.*\b(telhad|cobert|teto|reforma|renov)/i,
        owner: 'Iris', backup_owner: 'Orion', category: 'Pedido Humano · Telhado Sítio Grande',
        action_cmd: '!renovateSitioGrande()', x: -5, y: 69, z: 222, radius: 18, priority: 0,
    },
    {
        key: 'biblioteca_telhado',
        pattern: /\b(biblioteca|estante|livros)\b/i,
        owner: 'Iris', backup_owner: 'Antigravity', category: 'Pedido Humano · Grande Biblioteca',
        action_cmd: '!buildGrandLibrary(-6, 64, 240)', x: -6, y: 69, z: 240, radius: 16, priority: 0,
    },
    {
        key: 'praca',
        pattern: /\b(pra[cç]a|fonte|coreto|banco|jardim central)\b/i,
        owner: 'Flora', backup_owner: 'Iris', category: 'Pedido Humano · Praça Central',
        action_cmd: '!buildCivicSpace("plaza", 42, 64, 216)', x: 42, y: 64, z: 216, radius: 16, priority: 0,
    },
    {
        key: 'mercado',
        pattern: /\b(mercado|feira|barraca|com[eé]rcio)\b/i,
        owner: 'Orion', backup_owner: 'Iris', category: 'Pedido Humano · Mercado da Vila',
        action_cmd: '!buildCivicSpace("market", 42, 64, 236)', x: 42, y: 64, z: 236, radius: 16, priority: 0,
    },
    {
        key: 'estrada',
        pattern: /\b(estrada|rua|cal[cç]ada|avenida|paviment|caminho)\b/i,
        owner: 'Orion', backup_owner: 'Antigravity', category: 'Pedido Humano · Urbanismo & Vias',
        action_cmd: '!buildPavedRoad(5, 216, 62, 216, 64)', x: 18, y: 64, z: 216, radius: 30, priority: 0,
    },
    {
        key: 'ravina',
        pattern: /\b(ravina|escadaria|penhasco|abismo)\b/i,
        owner: 'Vega', backup_owner: 'Iris', category: 'Pedido Humano · Reserva Natural da Ravina Norte',
        action_cmd: '!clearVillageDebris("ravine_restore")', x: 6, y: 64, z: 180, radius: 22, priority: 0,
    },
    {
        key: 'subsolo_tuneis',
        pattern: /\b(subsolo|t[uú]ne[il]|rato|buraco.*s[ií]tio|s[ií]tio.*buraco|cavidad)\b/i,
        owner: 'Vega', backup_owner: 'Orion', category: 'Pedido Humano · Proteção Subterrânea Sítio Grande',
        action_cmd: '!clearVillageDebris("rat_tunnels")', x: -5, y: 62, z: 222, radius: 24, priority: 0,
    },
    {
        key: 'casa_vega',
        pattern: /\b(vega|paisagis|curva.*n[ií]vel|trilha org[aâ]nica)\b/i,
        owner: 'Vega', backup_owner: 'Iris', category: 'Pedido Humano · Paisagismo & Casa Vega',
        action_cmd: '!buildVillageHouse(105, 64, 221, "Vega")', x: 108, y: 64, z: 228, radius: 16, priority: 0,
    },
    {
        key: 'mina',
        pattern: /\b(mina|minerar|ferro|carv[aã]o|diamante|cobre|pedreira)\b/i,
        owner: 'Atlas', backup_owner: 'Orion', category: 'Pedido Humano · Mineração Externa (-115,64,165)',
        action_cmd: '!mineResourcesExpedition(10)', x: -115, y: 64, z: 165, radius: 22, priority: 0,
    },
    {
        key: 'comida',
        pattern: /\b(comida|alimento|fome|assar|carne|p[aã]o|planta[cç][aã]o|trigo|fazenda|horta)\b/i,
        owner: 'Flora', backup_owner: 'Antigravity', category: 'Pedido Humano · Agricultura & Comida',
        action_cmd: '!buildCommunityFarm(14, 64, 218)', x: 10, y: 64, z: 205, radius: 18, priority: 0,
    },
    {
        key: 'floresta',
        pattern: /\b([aá]rvore|muda|madeira|floresta|reflorest|copa|flutuante|tronco)\b/i,
        owner: 'Flora', backup_owner: 'Orion', category: 'Pedido Humano · Silvicultura',
        action_cmd: '!pruneFloatingTreesAndBlocks(0, 220, 26)', x: 0, y: 64, z: 220, radius: 26, priority: 0,
    },
    {
        key: 'limpeza',
        pattern: /\b(buraco|entulho|limpar|limpeza|pedra solta|gramado|arrumar|nivelar|tocha)\b/i,
        owner: 'Orion', backup_owner: 'Flora', category: 'Pedido Humano · Zeladoria & Limpeza',
        action_cmd: '!healLawnAndTorchClutter(0, 220, 24)', x: 0, y: 64, z: 220, radius: 24, priority: 0,
    },
    {
        key: 'casas',
        pattern: /\b(casa|casas|moradia|telhado|parede|janela|porta|c[oô]modo)\b/i,
        owner: 'Iris', backup_owner: 'Orion', category: 'Pedido Humano · Arquitetura Residencial',
        action_cmd: '!cleanRoofAndHoles()', x: 40, y: 64, z: 216, radius: 28, priority: 0,
    },
    {
        key: 'torre_ou_moinho',
        pattern: /\b(torre|farol|moinho|ponte|cais|observat[oó]rio|museu)\b/i,
        owner: 'Antigravity', backup_owner: 'Iris', category: 'Pedido Humano · Marco Arquitetônico',
        action_cmd: '!beautifyCivicDetail("auto")', x: 20, y: 64, z: 216, radius: 24, priority: 1,
    },
];

const COMPATIBLE_BACKUP_OWNERS = {
    Iris: ['Orion', 'Antigravity', 'Vega', 'Flora'],
    Orion: ['Vega', 'Antigravity', 'Iris', 'Atlas'],
    Antigravity: ['Orion', 'Iris', 'Vega', 'Flora'],
    Flora: ['Vega', 'Antigravity', 'Orion', 'Iris'],
    Atlas: ['Orion', 'Antigravity', 'Flora'],
    Vega: ['Orion', 'Iris', 'Flora', 'Antigravity'],
};

function resolveAuditBuildingSpec(name, b = {}) {
    const s = String(name || '');
    if (/mercado/i.test(s)) return { owner: 'Orion', cmd: '!buildCivicSpace("market", 42, 64, 236)', x: 42, y: 64, z: 236 };
    if (/pra[cç]a/i.test(s)) return { owner: 'Flora', cmd: '!buildCivicSpace("plaza", 42, 64, 216)', x: 42, y: 64, z: 216 };
    if (/mina externa/i.test(s)) return { owner: 'Atlas', cmd: '!buildOrganizedMine(-115, 64, 165)', x: -115, y: 64, z: 165 };
    if (/escadaria.*ravina|ravina norte/i.test(s)) return { owner: 'Iris', cmd: '!buildRavineSpiralStaircase(6, 64, 185, 8)', x: 6, y: 64, z: 185 };
    if (/casa\s+antigravity/i.test(s)) return { owner: 'Antigravity', cmd: '!buildVillageHouse(-44, 64, 224, "Antigravity")', x: -44, y: 64, z: 224 };
    if (/casa\s+atlas/i.test(s)) return { owner: 'Atlas', cmd: '!buildVillageHouse(-58, 64, 210, "Atlas")', x: -58, y: 64, z: 210 };
    if (/casa\s+orion/i.test(s)) return { owner: 'Orion', cmd: '!buildVillageHouse(-58, 64, 234, "Orion")', x: -58, y: 64, z: 234 };
    if (/casa\s+flora/i.test(s)) return { owner: 'Flora', cmd: '!buildVillageHouse(58, 64, 210, "Flora")', x: 58, y: 64, z: 210 };
    if (/casa\s+iris/i.test(s)) return { owner: 'Iris', cmd: '!buildVillageHouse(58, 64, 228, "Iris")', x: 58, y: 64, z: 228 };
    if (/casa\s+vega/i.test(s)) return { owner: 'Vega', cmd: '!buildVillageHouse(105, 64, 221, "Vega")', x: 105, y: 64, z: 221 };
    return { owner: 'Iris', cmd: '!cleanRoofAndHoles()', x: Number(b.x || 0), y: 64, z: Number(b.z || 220) };
}

let _sharedBacklogSingleton = null;
export function getSharedCityBacklog(botsRootDir = null) {
    if (!_sharedBacklogSingleton || (botsRootDir && _sharedBacklogSingleton.rootDir !== path.resolve(botsRootDir))) {
        _sharedBacklogSingleton = new CityBacklogEngine(botsRootDir);
    }
    return _sharedBacklogSingleton;
}
