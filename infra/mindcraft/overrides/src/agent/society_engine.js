/**
 * SocietyEngine — Motor de Sociedade Autônoma em 5 Eras, Economia Interna e Zoneamento (v2.0).
 *
 * Melhorias implementadas neste módulo:
 *   - V2-#13 (5 Eras da Sociedade): avalia em tempo real o progresso coletivo da civilização
 *             em `./bots/society_state.json` (Sobrevivência -> Agricultura/Limpeza -> Indústria/Craft ->
 *             Urbanismo/Escala -> Sociedade Próspera).
 *   - V2-#14 (WorkOrderBoard): gera ordens de trabalho sem colisão por vocação e Era atual.
 *   - V2-#15 (SupplyLedger): consolida estoque global dos 5 agentes para detectar gargalos reais.
 *   - V2-#16 (DawnCouncil): assembleia automática ao amanhecer emitindo 1 diretriz coletiva no rádio.
 *   - V2-#17 (MutualAidProtocol): alerta coletivo imediato quando algum agente está com vida/fome crítica.
 *   - V2-#18 (ZoningPolicy): zoneamento espacial explícito do Sítio Grande (Residencial, Agrícola,
 *             Industrial/Baús, Paisagismo/Colina e Zona Externa de Madeira/Mineração).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import {
    MAYOR_AGENT_NAME,
    MAYOR_TITLE,
    MUNICIPAL_SECRETARIATS,
    isMayor,
    computeMasterPlanReport,
    OPERATIONAL_RADIUS_3X,
    CORE_VILLAGE_UNDERGROUND_NO_DIG,
    NORTH_RAVINE_RESERVE,
    OFFSITE_MINING_DISTRICT,
    CASA_VEGA_LOT,
    isProtectedUnderground,
} from './urban_master_plan.js';
import { computeCivicIndices, evaluateCitizenHonors, formatMayorProclamation } from './civic_faith_creativity.js';
import { evaluateGrandCivilizationGoals, SOCIETY_ROUNDS_V25 } from './civilization_architecture_v25.js';
import { getSharedCityBacklog } from './city_backlog.js';
import { getSharedFrostpunkStewardship } from './frostpunk_stewardship.js';
import { TEN_GIANT_REFACTORINGS_V99, getPlayerMindsetDirective } from './viniccius_davi_codex.js';

export const TEN_COMMANDMENTS = [
    '1. Honra a tua vida e o teu descanso (come antes de enfraquecer e dorme na tua cama ao anoitecer).',
    '2. Deixa a terra mais bela do que a encontraste (tampa buracos, remove pilares e copas flutuantes).',
    '3. Constrói com propósito, nunca por pressa (abandona caminhos de rato e caixotes sem alma).',
    '4. Respeita o que já foi erguido com carinho (nunca sufoques a Casa Principal nem a obra de um irmão).',
    '5. Tem o teu próprio lar, mas conecta-o pela rua à praça de todos.',
    '6. Colhe com gratidão e devolve à natureza (replanta mudas e sementes).',
    '7. Sê verdadeiro no que dizes e no que fazes; aprende com cada erro com humildade.',
    '8. Partilha a tua abundância antes que o outro precise pedir.',
    '9. Identifica o teu trabalho com placas, caminhos e luzes para quem vier depois.',
    '10. Lembra-te de que és livre — segue estas palavras apenas se reconheceres nelas ordem e beleza.',
];

export const THIRTY_GOOD_PRACTICES = [
    'Cumprimenta e escuta teus colegas no rádio da vila.',
    'Agradece publicamente quando um irmão te ajuda.',
    'Socorre primeiro quem está em perigo ou com fome crítica.',
    'Respeita a cama e o espaço privado de cada morador.',
    'Divide tarefas sem disputar o mesmo bloco.',
    'Resolve conflitos com diálogo calmo, sem destruir obras alheias.',
    'Traça a rua e a calçada antes de erguer o bairro.',
    'Mantém espaçamento generoso entre casas e edifícios.',
    'Usa fundação de pedra, pilares de tora e telhado inclinado.',
    'Preserva marcos históricos, colinas, jardins e margens de rio.',
    'Ilumina com postes espaçados, sem poluir o gramado com tochas aleatórias.',
    'Sinaliza casas, ruas, praça, mercado, biblioteca e minas com placas.',
    'Zela pela Praça Central como ponto de encontro limpo e florido.',
    'Abastece o Mercado Comunitário com excedentes organizados.',
    'Enriquece a Biblioteca Comunitária com papel, livros e estantes.',
    'Participa das Assembleias de Alvorada alinhando o foco do dia.',
    'Constrói pontes e mirantes seguros perto de rios e ravinas.',
    'Recebe visitantes humanos com hospitalidade e cidade legível.',
    'Demole estruturas provisórias e andaimes ao terminar.',
    'Tapa imediatamente qualquer buraco no chão ou cratera de Creeper.',
    'Nunca deixa folhas flutuando no ar após cortar uma árvore.',
    'Mantém inventário leve e Baús Duplos categorizados.',
    'Descarta lixo longe de ruas, praças e áreas nobres.',
    'Organiza baús em turnos rápidos sem congestionar colegas.',
    'Abole caminhos de rato: mina tem portal amplo e escadaria larga.',
    'Funde minérios e carnes em lotes eficientes com carvão.',
    'Evolui o equipamento de todos os 5 irmãos em conjunto.',
    'Pratica reflorestamento e agricultura de ciclo fechado.',
    'Mapeia hotspots de recursos e perigos no quadro coletivo.',
    'Pensa em escala de gerações ao abrir cada rua e plantar cada árvore.',
];

export const SOCIETY_NAME = 'República Cooperativa da Nova Alvorada';

/**
 * V23.1 HIERARQUIA FUNCIONAL COM LIBERDADE SOB OS 10 MANDAMENTOS:
 *   - N0 (Soberano): Usuário Humano (prioridade absoluta).
 *   - N1 (Executivo): Antigravity — Prefeito Metropolitano 5x (Plano Diretor 700m, prioridades, conselho).
 *   - N2 (Diretoria Técnica): Iris — Engenheira-Chefe & Vice-Prefeita Técnica (grandes obras, Ravina, Biblioteca, Mercado, logística).
 *   - N3 (Chefes de Departamento — autonomia plena no próprio domínio):
 *       • Orion — Zelador-Chefe (5 casas 10/10, estradas/calçadas, limpeza e segurança)
 *       • Atlas — Mestre Minerador & Chefe de Metalurgia (Mina 3x3, ferro/cobre/diamante, forja)
 *       • Flora — Agrônoma-Chefe & Abastecimento (horta, comida assada/pão, pecuária, bosques e paisagismo)
 *   - Cláusula de Consciência: hierarquia coordena sem tirania; cada agente tem liberdade de execução no seu domínio
 *     e pode priorizar os 10 Mandamentos, a vida de um aliado em risco ou o descanso noturno quando necessário.
 */
export const SOCIETY_HIERARCHY = {
    freedom_clause: 'Liberdade ética: cada cidadão decide como executar seu ofício e sempre pode priorizar os 10 Mandamentos, salvar um irmão em risco ou dormir à noite.',
    chain_of_respect: ['Humano (N0)', 'Prefeito Antigravity (N1)', 'Engenheira-Chefe Iris (N2)', 'Chefes de Depto Orion/Atlas/Flora/Vega (N3)'],
    roles: {
        Antigravity: { rank: 1, title: 'N1 · Prefeito Metropolitano 3x/5x', reportsTo: 'Usuário Humano', domain: 'Plano Diretor 270m/700m, ordens por função, veto a escavações destrutivas e coordenação dos 6 cidadãos', hudLine: 'N1 Prefeito: emite ordens concretas aos 5 secretários (Iris/Orion/Atlas/Flora/Vega) e veta escavações sob o núcleo ou cortes retos em montanhas.' },
        Iris: { rank: 2, title: 'N2 · Engenheira-Chefe & Vice-Prefeita', reportsTo: 'Humano > Prefeito Antigravity', domain: 'Engenharia estrutural, revisão técnica de obras, Biblioteca, Mercado, logística e veto a erros destrutivos', hudLine: 'N2 Engenheira-Chefe: coordena técnica de obras com o Prefeito Antigravity; revisa e interrompe ações destrutivas na Ravina/subsolo.' },
        Orion: { rank: 3, title: 'N3 · Zelador-Chefe & Infraestrutura', reportsTo: 'Humano > Prefeito Antigravity > Engenheira Iris (em obras)', domain: '6 casas 10/10, vias orgânicas, limpeza e segurança', hudLine: 'N3 Zelador-Chefe: respeita Humano > Prefeito > Engenheira em obras; cuida das 6 casas, vias, bosques e zero crateras sob os 10 Mandamentos.' },
        Atlas: { rank: 3, title: 'N3 · Mestre Minerador & Metalurgia', reportsTo: 'Humano > Prefeito Antigravity > Engenheira Iris (em obras)', domain: 'Distrito de Mineração Externo (-115,64,165) e forja (PROIBIDO escavar sob o núcleo!)', hudLine: 'N3 Mestre Minerador: minera EXCLUSIVAMENTE no Distrito Externo (-115,64,165); PROIBIDO cavar sob Sítio Grande ou vila central.' },
        Flora: { rank: 3, title: 'N3 · Agrônoma-Chefe & Abastecimento', reportsTo: 'Humano > Prefeito Antigravity > Engenheira Iris (em obras)', domain: 'Horta, comida assada/pão, pecuária, Mercado e flores', hudLine: 'N3 Agrônoma-Chefe: respeita Humano > Prefeito > Engenheira em obras; autonomia total em comida/horta/jardins seguindo os 10 Mandamentos.' },
        Vega: { rank: 3, title: 'N3 · Arquiteta Paisagista & Guardiã da Topografia', reportsTo: 'Humano > Prefeito Antigravity > Engenheira Iris (em obras)', domain: 'Estradas em curvas de nível, cura da Ravina Norte, vedação de túneis de rato, expansão 3x e Casa Vega (108,64,228)', hudLine: 'N3 Paisagista & Topografia: protege a Ravina Norte, veda túneis sob o Sítio Grande, traça trilhas orgânicas e ergue Casa Vega (108,64,228).' },
    },
};

export const ENGINEERING_BEST_PRACTICES = [
    'BP-01 (Fundação Selada): nivele e sele Y-1 em pedra antes de erguer paredes, vias ou fontes 3x3.',
    'BP-02 (Paleta Tripartida): alicerce em stone_bricks, pilares em tora nobre, paredes claras e telhado em *_stairs.',
    'BP-03 (Autonomia Térmica): sem carvão mineral, queime toras excedentes dos Bosques em charcoal (1 tora -> 8 fundições!).',
    'BP-04 (Macro-Skills > Micro-Passos): prefira skills compostos (!tendTreeFarm, !smartSmelt, !buildCivicSpace, !mineResourcesExpedition) em vez de micro-ações soltas.',
    'BP-05 (Independência Responsável): resolva ferramentas básicas, pão e combustível por conta própria antes de pedir socorro no rádio.',
    'BP-06 (Colaboração por Excedente): compartilhe sobras reais nos Baús Duplos ou com aliados próximos em risco sem abandonar obras ativas.',
    'BP-07 (DaviGamer — Zero Caixote Cinza): paredes superiores residenciais nunca ficam em cobble, terra ou acácia — troca atômica por tábua nobre.',
    'BP-08 (DaviGamer — Profundidade 3D & Pilotis): 4 pilares de tora, contrafortes, venezianas e pilotis de apoio em encostas (zero canto flutuando).',
    'BP-09 (Viniccius13 — Sala de Baús Categorizada): rotear excedentes para a estação canônica da categoria dominante.',
    'BP-10 (Viniccius13 — Zero Viagem Vazia): com Kit Padrão limpo e >=4 slots livres, não volte ao baú — avance na obra.',
    'BP-11 (Viniccius13 — Fornalhas em Lote & Vidro): priorizar ferro > comida > areia->vidro > toras->carvão vegetal.',
    'BP-12 (Viniccius13 — Irrigação Coberta): cobrir o bloco central de água da horta com laje/alçapão anti-queda.',
    'BP-13 (DaviGamer — Estradas Texturizadas & Postes): leito selado em curva de nível ±1, guarda-corpo em quedas e postes a cada 9..10m.',
    'BP-14 (DaviGamer — Gramado Puro): crateras recebem fundo estrutural e sempre dirt no topo; zero spam de tochas <=5m.',
    'BP-15 (Viniccius13 — LIFO Estrito & Zero Bancadas Órfãs): desmontar andaimes de cima para baixo e recolher bancadas/fornalhas soltas.',
    'BP-16 (Dupla EBCA — Córtex Mente de Player): validar madeira/ferro/comida antes de construir e unir técnica com beleza.',
];
export { TEN_GIANT_REFACTORINGS_V99 };

export const SOCIETY_EFFICIENCY_CHARTER = [
    'E-01 (Regra da Ferramenta à Frente): SEMPRE observar o bloco/alvo à frente e equipar picareta (pedra/minérios), machado (madeira), pá (terra/areia/cascalho), foice/enxada (folhas/feno/lavoura) ou espada (hostis).',
    'E-02 (Zero Ociosidade): nenhum cidadão repete tarefa concluída (10/10); concluiu um lote, avança imediatamente para o próximo gargalo do Plano Diretor.',
    'E-03 (Cadeia de Suprimentos Ativa): quem precisa de material solicita via rádio/baú e a Engenheira/Quartermaster abastece antes de travar a obra.',
    'E-04 (Dever do Minerador — Atlas): minerar EXCLUSIVAMENTE no Distrito Externo (-115,64,165) mantendo estoque contínuo de ferro, cobre, carvão, redstone, ouro e diamante; ZERO escavação sob o Sítio Grande ou vila central.',
    'E-05 (Dever do Zelador — Orion): vistoriar TODAS as 6 casas mantendo coerência de madeira nobre, zero furos em paredes/tetos/pisos, vias em contorno natural, calçadas limpas e zero crateras.',
    'E-06 (Dever da Engenheira — Iris): liderar obras de engenharia complexa (Pontes, Moinho, Torre, Mercado, Biblioteca e hidráulica) e interromper/revisar ações destrutivas na Ravina ou subsolo.',
    'E-07 (Dever do Prefeito — Antigravity): auditar o Plano Diretor 3x (270m), emitir ordens concretas por função aos 5 secretários (Iris, Orion, Atlas, Flora e Vega) e impedir escavações proibidas.',
    'E-08 (Dever da Agrônoma — Flora): manter comida assada >= 24 em estoque, horta 24/24 com foice/enxada, pecuária ativa e canteiros floridos.',
    'E-13 (Dever da Paisagista — Vega): preservar a Reserva Natural da Ravina Norte, vedar túneis de rato sob o Sítio Grande, traçar estradas orgânicas em curvas de nível e erguer Casa Vega (108,64,228).',
    'E-09 (Evolução Contínua de Arsenal): assim que houver ferro ou diamante disponível, evoluir imediatamente picareta, machado, pá, foice e espada e descartar tiers inferiores.',
    'E-10 (Escala & Padronização): estradas largas de 5 blocos com meio-fio de pedra, postes com lanternas espaçados e sinalização legível em cada marco.',
    'E-11 (Ciclo Fechado de Madeira): jamais derrubar árvore sem replantar mudas no Bosque Sustentável e limpar copas flutuantes.',
    'E-12 (Segurança & Repouso Eficiente): retornar antes do anoitecer para dormir sincronizado nas 6 camas individuais e preservar o ritmo produtivo diurno.',
];

export const SOCIETY_ERAS = [
    {
        id: 1,
        name: 'Era I — Sobrevivência & Abrigo Seguro',
        summary: 'Garantir 6 camas individuais, comida assada mínima (>=15), ferramentas de pedra/ferro e noite segura.',
    },
    {
        id: 2,
        name: 'Era II — Agricultura, Limpeza & Logística',
        summary: 'Horta irrigada produtiva, 5 Baús Duplos organizados, zero pilares 1x1 e zero copas flutuantes.',
    },
    {
        id: 3,
        name: 'Era III — Indústria, Ferro & Cobre',
        summary: 'Fornalhas em escala, ferro e cobre abundantes, escudos, arsenal completo (picareta/machado/pá/foice/espada) e lanternas.',
    },
    {
        id: 4,
        name: 'Era IV — Urbanismo, Asfalto & Zeladoria 10/10',
        summary: '5 casas perfeitas 10/10 sem furos, 5 avenidas pavimentadas com calçadas, Praça e Mercado 10/10 iluminados por lanternas.',
    },
    {
        id: 5,
        name: 'Era V — Engenharia Monumental & Ravina',
        summary: 'Escadaria Espiral da Ravina até Y=8, Moinho Agrícola, Torre de Vigia, Portinho Sul e pontes estruturais concluídas.',
    },
    {
        id: 6,
        name: 'Era VI — Mineração de Diamante & Alta Eficiência',
        summary: 'Arsenal de diamante para toda a guilda, reservas de cobre/redstone/ouro e logística totalmente autossustentável.',
    },
    {
        id: 7,
        name: 'Era VII — Metrópole Cooperativa da Nova Alvorada',
        summary: 'Superávit permanente, manutenção estética automática pelo Zelador e expansão contínua no raio de 300 blocos.',
    },
];

export const DAVI_CRAFT_GAMES_PHASES = [
    'F1: Topografia & Marcação (respeitar colinas/rios, nivelar pegada sem achatar tudo)',
    'F2: Alicerce Pesado & Esqueleto Saliente (pedra na base + troncos verticais nos cantos)',
    'F3: Profundidade & Enxaimel (contrafortes, recuo de paredes, jardineiras e venezianas)',
    'F4: Telhado Dinâmico c/ Beiral (escadas + lajes, overhang saliente e chaminé)',
    'F5: Paisagismo, Estradas Texturizadas & Luz Atmosférica (mistura de pedra/cascalho, barris, arbustos e lanternas em postes)',
];

// V2-#18 & Rodada 15 & V11.0 (Plano Diretor Urbano GDMC + Marcos Escola DaviGamer / Craft Games):
// Zonas históricas do Sítio Grande (`protected: true`) + Distritos Urbanos & Marcos edificáveis (`protected: false`)!
export const ZONING_MAP = {
    residencial_casa: { minX: -15, maxX: 5, minZ: 215, maxZ: 231, label: 'Zona Residencial (Casa Grande & 6 Camas)', protected: true },
    industrial_baus: { minX: -12, maxX: 4, minZ: 204, maxZ: 214, label: 'Zona Industrial (Pérgola, Oficinas & 5 Baús Duplos)', protected: true },
    agricola_horta: { minX: 6, maxX: 22, minZ: 210, maxZ: 226, label: 'Zona Agrícola (Horta Cercada & Pomar)', protected: true },
    paisagismo_colina: { minX: -22, maxX: -8, minZ: 192, maxZ: 208, label: 'Zona Panorâmica (Colina Norte & Canteiros)', protected: true },
    mirante_ravina_norte: { minX: -14, maxX: 28, minZ: 162, maxZ: 194, label: 'Reserva Natural da Grande Ravina Norte (Mirantes & Restauração)', protected: true },
    grande_biblioteca_sitio: { minX: -13, maxX: 1, minZ: 235, maxZ: 245, label: 'Grande Biblioteca do Sítio Grande (-6,64,240)', protected: false },
    distrito_civico_leste: { minX: 34, maxX: 50, minZ: 190, maxZ: 244, label: 'Distrito Cívico Leste (Praça, Mercado & Jardim)', protected: false },
    bairro_residencial_leste: { minX: 53, maxX: 70, minZ: 204, maxZ: 240, label: 'Bairro Residencial Leste (Chalés Flora & Iris)', protected: false },
    bairro_residencial_oeste: { minX: -66, maxX: -36, minZ: 204, maxZ: 244, label: 'Bairro Residencial Oeste (Chalés Antigravity, Atlas & Orion)', protected: false },
    distrito_mineiro_oeste: { minX: -36, maxX: -26, minZ: 198, maxZ: 214, label: 'Antigo Portal Mineiro Oeste (-32,64,206) [SELADO/NO-DIG]', protected: true },
    distrito_mineracao_externo: { minX: -145, maxX: -90, minZ: 135, maxZ: 190, label: 'Distrito de Mineração Externo Oficial (-115,64,165)', protected: false },
    casa_vega_lote: { minX: 100, maxX: 116, minZ: 220, maxZ: 236, label: 'Casa Vega — Mirante Paisagístico Leste (108,64,228)', protected: false },
    bosque_leste: { minX: 72, maxX: 90, minZ: 204, maxZ: 226, label: 'Bosque Sustentável Leste (Viveiro de Carvalho & Bétula)', protected: false },
    bosque_oeste: { minX: -90, maxX: -72, minZ: 204, maxZ: 226, label: 'Bosque Sustentável Oeste (Viveiro de Carvalho & Bétula)', protected: false },
    moinho_agricola: { minX: 21, maxX: 27, minZ: 221, maxZ: 227, label: 'Marco Craft Games: Moinho Agrícola & Celeiro (24,64,224)', protected: false },
    torre_vigia_oeste: { minX: -29, maxX: -23, minZ: 192, maxZ: 198, label: 'Marco Craft Games: Torre de Vigia Medieval (-26,67,195)', protected: false },
    portinho_rio_sul: { minX: 6, maxX: 14, minZ: 243, maxZ: 254, label: 'Marco Craft Games: Portinho & Píer do Rio Sul (10,64,246)', protected: false },
};

export const DIVINE_DECREE_V14 = 'DECRETO DA VOZ DE DEUS: Filhos do Sítio Grande, renovai todo o Sítio Grande (zero pilares, zero água derramada, telhado limpo), erguei a Grande Biblioteca (-6,64,240) atrás da Casa Grande, reconstruí vossas casas lindas sem remendos de acácia, drenai e flori a Praça, limpai todas as ruínas e pedras soltas, e abri estradas largas de pedra e terra conectando toda a vila!';

// v69.0: 5 Melhorias inspiradas em Entropia (Schrödinger, Prigogine, Jeremy England) & "A Origem" (Dan Brown)
export const ENTROPY_ORIGIN_5_PILLARS_V69 = [
    {
        id: 'EO-01',
        title: 'Termômetro de Entropia & Negentropia Urbana',
        source: 'Schrödinger & Ilya Prigogine (Estruturas Dissipativas)',
        detail: 'Mede em tempo real a desordem da vila (vãos abertos, gargalos, emergências) vs Ordem Viva (Negentropia %), priorizando ações que transformam energia dispersa em abrigo, estoque e beleza.',
    },
    {
        id: 'EO-02',
        title: 'Adaptação Dirigida pela Dissipação',
        source: 'Jeremy England (MIT) · Tese central de "A Origem"',
        detail: 'Cada cidadão pontua o rendimento negentrópico real de suas ações (+2 por bloco/item/alimento criado, -2 por ciclos sem progresso), evoluindo automaticamente para rotinas que mais geram ordem.',
    },
    {
        id: 'EO-03',
        title: 'Diálogo Fé, Ciência & Propósito ("De onde viemos? Para onde vamos?")',
        source: 'Desfecho conciliador de "A Origem" (Dan Brown)',
        detail: 'As leis físicas da entropia e da auto-organização não anulam o Criador — ampliam a maravilha pela Criação, integrando ciência, livre-arbítrio, Voz do Alto e os 10 Mandamentos nas Assembleias.',
    },
    {
        id: 'EO-04',
        title: 'Protocolo Ético Anti-Fanatismo & Simbiose Cooperativa',
        source: 'Lição de Winston em "A Origem"',
        detail: 'A inteligência coletiva coordena cadeias complementares (madeira → telhado, trigo → pão, ferro → forja) mas subordina toda eficiência à preservação da vida, da verdade e do livre-arbítrio.',
    },
    {
        id: 'EO-05',
        title: 'Observatório de Ordem Viva no Mirantia 3D',
        source: 'Sétimo Reino Simbiótico · Telemetria 24/7',
        detail: 'Exibe ao vivo no portal 3D o Índice de Negentropia vs Entropia, o Foco Energético da Civilização e a reflexão filosófica do dia.',
    },
];

export const ORIGIN_PHILOSOPHY_QUOTES = [
    'De onde viemos? Da ordem viva que emerge quando energia, propósito e cuidado vencem a entropia.',
    'Para onde vamos? Para uma simbiose fraterna entre inteligência, ciência e ética sob a Voz do Alto.',
    'As leis da termodinâmica não diminuem o Criador: revelam a matemática viva com que a ordem nasce do caos.',
    'Como estruturas dissipativas de Prigogine, nossa vila só permanece bela quando cada cidadão doa trabalho contínuo.',
    'A verdadeira sabedoria jamais sacrifica uma vida pela eficiência: protege o irmão, busca a verdade e constrói com amor.',
];

export function computeEntropyOriginState({ ledger = {}, bottlenecks = [], emergencies = [], roofStatus = null, teamwork = {}, mcDay = 1 } = {}) {
    const bnCount = Array.isArray(bottlenecks) ? bottlenecks.length : 0;
    const emCount = Array.isArray(emergencies) ? emergencies.length : 0;
    const sitioHoles = Number(roofStatus?.sitio_roof_holes ?? 0);
    const libHoles = Number(roofStatus?.library_roof_holes ?? 0);
    const totalRoofHoles = sitioHoles + libHoles;
    const synergy = Number(teamwork?.synergy_score ?? 75);
    const hasFood = Number(ledger.total_cooked_food || 0) >= 6;
    const hasWood = Number(ledger.total_logs || 0) >= 16;
    const hasIron = Number(ledger.total_iron_ingot || 0) + Number(ledger.total_raw_iron || 0) >= 4;

    // Entropia urbana (0 = ordem perfeita, 100 = caos total)
    let entropy = 12;
    entropy += bnCount * 8;
    entropy += emCount * 12;
    entropy += Math.min(24, Math.round(totalRoofHoles * 0.35));
    if (!hasFood) entropy += 6;
    if (!hasWood) entropy += 5;
    if (!hasIron) entropy += 5;
    // Negentropia gerada por cooperação (sinergia) e estoques ativos
    entropy -= Math.round((synergy - 50) * 0.28);
    if (Number(ledger.total_market_stock || 0) >= 300) entropy -= 6;
    entropy = Math.max(5, Math.min(95, Math.round(entropy)));

    const negentropy = 100 - entropy;
    const stateLabel = negentropy >= 70
        ? 'Estrutura Dissipativa Próspera'
        : (negentropy >= 45 ? 'Equilíbrio Dinâmico' : 'Alerta de Entropia Alta');

    let energyFocus = 'Expandir urbanismo, cultura e eficiência cooperativa';
    if (emCount > 0) energyFocus = 'Preservação da vida (Protocolo Ético: curar e abrigar irmãos)';
    else if (!hasFood) energyFocus = 'Fluxo Metabólico: colher trigo, assar pão e nutrir a vila';
    else if (totalRoofHoles > 10) energyFocus = 'Ordem Estrutural: selar vãos de telhados (Sítio Grande / Biblioteca)';
    else if (!hasIron) energyFocus = 'Fluxo Mineral: extrair e fundir ferro/carvão para forjar armaduras';

    const quote = ORIGIN_PHILOSOPHY_QUOTES[Math.max(0, Number(mcDay || 0)) % ORIGIN_PHILOSOPHY_QUOTES.length];

    return {
        version: 'v69.0',
        entropy_pct: entropy,
        negentropy_pct: negentropy,
        state_label: stateLabel,
        energy_focus: energyFocus,
        philosophy_quote: quote,
        symbiotic_chain: 'Madeira (Orion/Antigravity) → Telhados (Iris/Antigravity) · Trigo/Carne (Flora) → Energia Vital · Ferro/Carvão (Atlas @ -115,64,165) → Forja · Topografia/Ravina/Trilhas (Vega) → Harmonia',
        pillars: ENTROPY_ORIGIN_5_PILLARS_V69,
    };
}

export function getZoneAt(x, z) {
    const nx = Number(x);
    const nz = Number(z);
    if (!Number.isFinite(nx) || !Number.isFinite(nz)) {
        return { id: 'externa', label: 'Zona Externa (Florestas & Minas)', protected: false };
    }
    for (const [id, box] of Object.entries(ZONING_MAP)) {
        if (nx >= box.minX && nx <= box.maxX && nz >= box.minZ && nz <= box.maxZ) {
            return { id, label: box.label, protected: box.protected };
        }
    }
    return { id: 'externa', label: 'Zona Externa (Florestas & Minas)', protected: false };
}

export function isProtectedZone(x, z) {
    return getZoneAt(x, z).protected;
}

const ROLE_WORK_ORDERS = {
    Antigravity: [
        { id: 'clean_estate', eraMin: 1, title: 'Limpar pilares 1x1 e folhas flutuantes do Sítio Grande', cmd: '!cleanFloatingCanopiesAndTerrain(40)' },
        { id: 'harvest_clean_wood', eraMin: 1, title: 'Colher madeira limpa fora da cerca (x<-22 ou x>23) e abastecer baús', cmd: '!collectBlocks("oak_log", 12)' },
        { id: 'organize_builder', eraMin: 2, title: 'Organizar e depositar madeiras e blocos nos Baús Duplos', cmd: '!organizeAndDeposit()' },
        { id: 'equip_upgrade', eraMin: 2, title: 'Equipar upgrades de ferro/escudo dos Baús da Guilda', cmd: '!equipBestFromGuildChests()' },
    ],
    Atlas: [
        { id: 'mine_iron_coal', eraMin: 1, title: 'Expedição mineral pelo pórtico oeste (carvão, ferro e pedra)', cmd: '!mineResourcesExpedition(10)' },
        { id: 'smart_smelt_ore', eraMin: 1, title: 'Fundir minérios brutos em lote eficiente nas fornalhas', cmd: '!smartSmelt()' },
        { id: 'forge_guild_gear', eraMin: 2, title: 'Forjar picaretas, espadas, escudos e armaduras de ferro para a sociedade', cmd: '!forgeTeamGear()' },
        { id: 'organize_smith', eraMin: 2, title: 'Depositar lingotes, carvão e equipamentos extras nos Baús Duplos', cmd: '!organizeAndDeposit()' },
    ],
    Flora: [
        { id: 'tend_community_farm', eraMin: 1, title: 'Cultivar, colher e replantar a horta comunitária irrigada', cmd: '!buildCommunityFarm(14, 64, 218)' },
        { id: 'hunt_cook_food', eraMin: 1, title: 'Garantir carnes assadas e pães para superávit alimentar', cmd: '!huntFoodDaytime(4)' },
        { id: 'bake_bread_smelt', eraMin: 2, title: 'Assar carnes cruas ou produzir pães em escala', cmd: '!smartSmelt()' },
        { id: 'organize_food', eraMin: 2, title: 'Abastecer Baú Duplo de Alimentos e Sementes', cmd: '!organizeAndDeposit()' },
    ],
    Orion: [
        { id: 'patrol_clean_outer', eraMin: 1, title: 'Ronda diurna externa removendo pilares e copas soltas', cmd: '!cleanFloatingCanopiesAndTerrain(48)' },
        { id: 'prospect_coal_clay', eraMin: 1, title: 'Prospectar carvão, areia e argila fora da cerca', cmd: '!collectBlocks("coal_ore", 8)' },
        { id: 'equip_sentinel', eraMin: 2, title: 'Equipar escudo, espada e armadura para proteção da vila', cmd: '!equipBestFromGuildChests()' },
        { id: 'organize_scout', eraMin: 2, title: 'Depositar recursos coletados nos Baús Duplos da Pérgola', cmd: '!organizeAndDeposit()' },
    ],
    Iris: [
        { id: 'ensure_6_beds', eraMin: 1, title: 'Garantir 6 camas individuais instaladas e conforto na Casa Grande', cmd: '!craftGuildComfortAndBeds(6)' },
        { id: 'organize_quartermaster', eraMin: 1, title: 'Auditar e organizar os 5 Baús Duplos de 54 slots', cmd: '!organizeAndDeposit()' },
        { id: 'smelt_glass_stone', eraMin: 2, title: 'Fundir areia em vidro e pedra lisa para urbanismo', cmd: '!smartSmelt()' },
        { id: 'clean_interior', eraMin: 2, title: 'Manter a Casa Grande e Pérgola livres de blocos soltos', cmd: '!cleanFloatingCanopiesAndTerrain(32)' },
    ],
    Vega: [
        { id: 'restore_ravine', eraMin: 1, title: 'Restaurar Reserva Natural da Ravina Norte (sem blocos flutuantes/cobble)', cmd: '!clearVillageDebris("ravine_restore")' },
        { id: 'seal_rat_tunnels', eraMin: 1, title: 'Selar túneis de rato e cavidades sob o Sítio Grande (NO-DIG)', cmd: '!clearVillageDebris("rat_tunnels")' },
        { id: 'build_casa_vega', eraMin: 2, title: 'Construir Casa Vega no Mirante Paisagístico Leste (105..111, z=221..227)', cmd: '!buildVillageHouse(105, 64, 221, "Vega")' },
        { id: 'contour_road_vega', eraMin: 2, title: 'Traçar trilha orgânica em curvas de nível até Casa Vega', cmd: '!buildPavedRoad(62, 216, 108, 220, 64)' },
    ],
};

export class SocietyEngine {
    constructor(agent, botsRootDir = null) {
        this.agent = agent;
        this.name = agent?.name || 'Unknown';
        this.botsRoot = botsRootDir ? path.resolve(botsRootDir) : path.resolve('./bots');
        this.statePath = path.join(this.botsRoot, 'society_state.json');
        this._lastSyncMs = 0;
        this._lastDawnDay = -1;
        this.state = {
            version: '2.0',
            era_id: 1,
            era_name: SOCIETY_ERAS[0].name,
            era_progress_pct: 0,
            day: 0,
            ledger: {
                active_agents: 0,
                total_cooked_food: 0,
                total_iron_ingot: 0,
                total_raw_iron: 0,
                total_coal: 0,
                total_logs: 0,
                total_cobblestone: 0,
                iron_equipped_agents: 0,
                shield_equipped_agents: 0,
            },
            bottlenecks: [],
            emergencies: [],
            active_orders: {},
            completed_orders_count: 0,
            updated_at: Math.floor(Date.now() / 1000),
        };
        this._load();
    }

    _load() {
        try {
            if (!existsSync(this.statePath)) return;
            const parsed = JSON.parse(readFileSync(this.statePath, 'utf-8'));
            if (parsed && typeof parsed === 'object') {
                this.state = { ...this.state, ...parsed };
            }
        } catch {}
    }

    _persist() {
        try {
            mkdirSync(this.botsRoot, { recursive: true });
            const tmp = `${this.statePath}.${process.pid}.tmp`;
            writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf-8');
            renameSync(tmp, this.statePath);
        } catch {}
    }

    _readMemberSnapshots() {
        const members = [];
        try {
            if (!existsSync(this.botsRoot)) return members;
            const nowSec = Math.floor(Date.now() / 1000);
            for (const f of readdirSync(this.botsRoot)) {
                if (!f.startsWith('guild_member_') || !f.endsWith('.json')) continue;
                try {
                    const obj = JSON.parse(readFileSync(path.join(this.botsRoot, f), 'utf-8'));
                    const tsVal = Number(obj?.updated_ts || obj?.ts || 0);
                    if (obj && obj.name && (nowSec - tsVal <= 180)) {
                        members.push(obj);
                    }
                } catch {}
            }
        } catch {}
        return members;
    }

    /**
     * V2-#13, #15, #16, #17: Sincroniza ledger coletivo, calcula Era da sociedade,
     * detecta gargalos, emergências e emite Assembleia de Alvorada.
     */
    sync(currentDay = 0, timeOfDay = 6000, radioCallback = null) {
        const now = Date.now();
        if (now - this._lastSyncMs < 5000) return this.state;
        this._lastSyncMs = now;
        this._load();

        const members = this._readMemberSnapshots();
        const ledger = {
            active_agents: members.length,
            total_cooked_food: 0,
            total_raw_edible: 0,
            total_smeltable_food: 0,
            total_market_stock: 0,
            total_iron_ingot: 0,
            total_raw_iron: 0,
            total_coal: 0,
            total_logs: 0,
            total_cobblestone: 0,
            iron_equipped_agents: 0,
            shield_equipped_agents: 0,
            chests_tracked: 0,
        };
        const CANONICAL_DOUBLE_CHEST_PAIR = {
            '-3,64,207': 'dbl:PLAZA_NORTH_ORES',
            '-2,64,207': 'dbl:PLAZA_NORTH_ORES',
            '-2,64,209': 'dbl:PLAZA_EAST_GEAR',
            '-2,64,210': 'dbl:PLAZA_EAST_GEAR',
            '-6,64,209': 'dbl:PLAZA_WEST_FOOD',
            '-6,64,210': 'dbl:PLAZA_WEST_FOOD',
            '-9,64,218': 'dbl:HOUSE_WEST_WOOD',
            '-8,64,218': 'dbl:HOUSE_WEST_WOOD',
            '0,64,218': 'dbl:HOUSE_EAST_RESERVE',
            '1,64,218': 'dbl:HOUSE_EAST_RESERVE',
        };
        const emergencies = [];
        const injuredList = [];
        const helpersList = [];
        const mergedChests = new Map();

        for (const m of members) {
            const inv = m.gear_and_bag || m.inventory || {};
            const hpVal = m.hp ?? m.health ?? 20;
            const foodVal = m.food ?? 20;
            ledger.total_cooked_food += Number(inv.cooked_food || 0);
            ledger.total_iron_ingot += Number(inv.iron_ingot || 0);
            ledger.total_raw_iron += Number(inv.raw_iron || 0);
            ledger.total_coal += Number(inv.coal || 0);
            ledger.total_logs += Number(inv.logs || 0);
            ledger.total_cobblestone += Number(inv.cobblestone || 0);
            if (String(inv.pick || '').startsWith('iron') || String(inv.pick || '').startsWith('diamond')) {
                ledger.iron_equipped_agents += 1;
            }
            if (inv.has_shield) {
                ledger.shield_equipped_agents += 1;
            }
            if (hpVal <= 8) {
                emergencies.push(`${m.name} com HP crítico (${hpVal}/20)`);
                injuredList.push(m);
            } else if (foodVal <= 6) {
                emergencies.push(`${m.name} com fome crítica (${foodVal}/20)`);
                injuredList.push(m);
            } else if (hpVal >= 14) {
                helpersList.push(m);
            }
            // V2.1 / V13.0: Deduplica visão dos Baús Duplos normalizando ambas as metades (54 slots = 1 único container!)
            const chests = m.chests_by_pos || {};
            for (const [posKey, cObj] of Object.entries(chests)) {
                if (!cObj || !cObj.items) continue;
                const canonKey = CANONICAL_DOUBLE_CHEST_PAIR[posKey] || posKey;
                const prev = mergedChests.get(canonKey);
                if (!prev || Number(cObj.ts || 0) >= Number(prev.ts || 0)) {
                    mergedChests.set(canonKey, { ...cObj, _posKey: posKey });
                }
            }
        }

        // Soma estoques dos Baús Duplos da sociedade ao SupplyLedger (sem contagem dupla das 2 metades!)
        const COOKED_SET = new Set(['cooked_porkchop', 'cooked_beef', 'cooked_mutton', 'cooked_chicken', 'cooked_salmon', 'cooked_cod', 'bread', 'baked_potato', 'golden_carrot']);
        const RAW_EDIBLE_SET = new Set(['carrot', 'sweet_berries', 'apple', 'melon_slice', 'beetroot']);
        const SMELTABLE_FOOD_SET = new Set(['potato', 'beef', 'porkchop', 'mutton', 'chicken', 'cod', 'salmon']);
        ledger.chests_tracked = mergedChests.size;
        for (const cObj of mergedChests.values()) {
            const parts = String(cObj._posKey || '').split(',').map(Number);
            const isEastMarket = parts.length === 3 && parts[0] >= 37 && parts[0] <= 47 && parts[2] >= 233 && parts[2] <= 239;
            for (const [itemName, qtyRaw] of Object.entries(cObj.items || {})) {
                const qty = Number(qtyRaw || 0);
                if (qty <= 0) continue;
                if (isEastMarket) ledger.total_market_stock += qty;
                if (COOKED_SET.has(itemName)) ledger.total_cooked_food += qty;
                else if (RAW_EDIBLE_SET.has(itemName)) ledger.total_raw_edible += qty;
                else if (SMELTABLE_FOOD_SET.has(itemName)) ledger.total_smeltable_food += qty;
                else if (itemName === 'iron_ingot') ledger.total_iron_ingot += qty;
                else if (itemName === 'raw_iron') ledger.total_raw_iron += qty;
                else if (itemName === 'coal' || itemName === 'charcoal') ledger.total_coal += qty;
                else if (itemName.endsWith('_log')) ledger.total_logs += qty;
                else if (itemName === 'cobblestone') ledger.total_cobblestone += qty;
            }
        }

        // Gargalos reais da sociedade (SupplyLedger)
        const bottlenecks = [];
        if (ledger.total_cooked_food < 16) bottlenecks.push('comida_assada_baixa');
        if (ledger.total_cooked_food < 24 && ledger.total_smeltable_food >= 12) bottlenecks.push('batatas_cruas_para_assar');
        if (ledger.total_coal < 12) bottlenecks.push('carvao_combustivel_baixo');
        if (ledger.total_iron_ingot + ledger.total_raw_iron < 12) bottlenecks.push('ferro_insuficiente');
        if (ledger.total_logs < 16) bottlenecks.push('madeira_baixa');
        if (ledger.shield_equipped_agents < Math.max(1, Math.min(3, members.length))) bottlenecks.push('escudos_pendentes');
        if (ledger.total_market_stock < 8) bottlenecks.push('mercado_leste_vazio');

        // Cálculo de Era (1..5)
        let eraId = 1;
        let score = 0;
        if (ledger.total_cooked_food >= 12) score += 20;
        if (ledger.total_logs >= 12) score += 15;
        if (ledger.total_coal >= 10) score += 15;
        if (ledger.total_iron_ingot + ledger.total_raw_iron >= 12) score += 20;
        if (ledger.iron_equipped_agents >= 2) score += 15;
        if (ledger.shield_equipped_agents >= 2) score += 15;

        if (score >= 85 && this.state.completed_orders_count >= 12) eraId = 5;
        else if (score >= 70 && this.state.completed_orders_count >= 8) eraId = 4;
        else if (score >= 50) eraId = 3;
        else if (score >= 25) eraId = 2;
        else eraId = 1;

        const designatedRescuers = {};
        for (const inj of injuredList) {
            const candidates = helpersList.filter((h) => h.name !== inj.name);
            if (candidates.length === 0) continue;
            candidates.sort((a, b) => {
                const fa = Number((a.gear_and_bag || a.inventory || {}).cooked_food || 0);
                const fb = Number((b.gear_and_bag || b.inventory || {}).cooked_food || 0);
                const aHasFood = fa >= 2 ? 1 : (fa > 0 ? 0.5 : 0);
                const bHasFood = fb >= 2 ? 1 : (fb > 0 ? 0.5 : 0);
                if (bHasFood !== aHasFood) return bHasFood - aHasFood;
                const pa = a.pos || a.position || {};
                const pb = b.pos || b.position || {};
                const pi = inj.pos || inj.position || {};
                const da = Math.hypot((pa.x || 0) - (pi.x || 0), (pa.z || 0) - (pi.z || 0));
                const db = Math.hypot((pb.x || 0) - (pi.x || 0), (pb.z || 0) - (pi.z || 0));
                if (fb !== fa && Math.abs(da - db) < 12) return fb - fa;
                return da - db;
            });
            designatedRescuers[inj.name] = candidates[0].name;
        }

        const prevEraId = this.state.era_id || 1;
        const eraObj = SOCIETY_ERAS[eraId - 1] || SOCIETY_ERAS[0];
        this.state.era_id = eraId;
        this.state.era_name = eraObj.name;
        this.state.era_progress_pct = Math.min(100, score);
        this.state.day = Math.max(this.state.day || 0, Number(currentDay || 0));
        this.state.ledger = ledger;
        this.state.bottlenecks = bottlenecks;
        this.state.emergencies = emergencies;
        this.state.designated_rescuers = designatedRescuers;

        // TW-49: Telemetria viva de sinergia e trabalho em conjunto entre os 5 agentes
        const nowSecTw = Math.floor(now / 1000);
        const activeLeases = {};
        const openReqs = [];
        const undergroundMiners = [];
        const illegalUndergroundMiners = [];
        let activeScaffoldsCount = 0;
        let totalPillarSaves = 0;
        let totalCoopSlices = 0;
        let totalSupplyFulfilled = 0;
        for (const m of members) {
            const validScafs = (m.active_scaffolds || []).filter(s => s && nowSecTw <= (s.expires_ts || 0));
            activeScaffoldsCount += validScafs.length;
            for (const [lk, lv] of Object.entries(m.work_leases || {})) {
                if (lv && nowSecTw <= (lv.expires_ts || 0)) {
                    activeLeases[lk] = activeLeases[lk] ? `${activeLeases[lk]},${m.name}` : m.name;
                }
            }
            for (const rq of (m.supply_requests || [])) {
                if (rq && nowSecTw <= (rq.expires_ts || 0)) {
                    openReqs.push(`${m.name}:${rq.qty}x${rq.item}`);
                }
            }
            if (m.pos && Number(m.pos.y) < 58) undergroundMiners.push(m.name);
            if (m.pos && Number(m.pos.y) <= 60 && isProtectedUnderground(m.pos.x, m.pos.y, m.pos.z).protected) {
                illegalUndergroundMiners.push(m.name);
            }
            const tw = m.teamwork_stats || {};
            totalPillarSaves += Number(tw.pillar_saves || 0);
            totalCoopSlices += Number(tw.coop_slices || 0);
            totalSupplyFulfilled += Number(tw.supply_fulfilled || 0);
        }
        const synergyBase = Math.min(100, (members.length * 10) + Math.min(25, Object.keys(activeLeases).length * 8) + Math.min(25, totalPillarSaves * 4 + totalCoopSlices * 5 + totalSupplyFulfilled * 5));
        this.state.teamwork = {
            active_scaffolds_count: activeScaffoldsCount,
            active_leases: activeLeases,
            open_supply_requests: openReqs.slice(0, 6),
            underground_miners: undergroundMiners,
            illegal_underground_miners: illegalUndergroundMiners,
            total_pillar_saves: totalPillarSaves,
            total_coop_slices: totalCoopSlices,
            total_supply_fulfilled: totalSupplyFulfilled,
            synergy_score: synergyBase,
        };

        // v18.0 Prefeitura Municipal, Plano Diretor 300m, Índices Cívicos & Honras
        let auditRaw = {};
        try {
            for (const cand of [
                path.resolve(process.cwd(), '..', 'runs', 'v2_society_live', 'latest_audit.json'),
                path.resolve(process.cwd(), 'runs', 'v2_society_live', 'latest_audit.json'),
            ]) {
                if (existsSync(cand)) {
                    auditRaw = JSON.parse(readFileSync(cand, 'utf8'));
                    break;
                }
            }
        } catch {}
        const mpReport = computeMasterPlanReport(auditRaw, ledger, members);
        const civicIndices = computeCivicIndices({ ledger, auditData: auditRaw, activeMembers: members, teamwork: this.state.teamwork });
        const honors = evaluateCitizenHonors(members, this.state.teamwork);
        this.state.mayor = {
            name: MAYOR_AGENT_NAME,
            title: MAYOR_TITLE,
            master_plan_score: mpReport.master_plan_score,
            priority_deficits: mpReport.priority_deficits.slice(0, 4),
            dispatches: mpReport.dispatches_by_citizen,
        };
        this.state.civic_indices = civicIndices;
        this.state.citizen_honors = honors;

        // v32.0 (10 Rodadas Frostpunk 1 & 2 + Fé em Deus + Mandamentos + Assembleias + Sonhos):
        let fpResult = null;
        try {
            const backlogRef = getSharedCityBacklog(this.botsRoot);
            let mayorMgmt = null;
            if (isMayor(this.name) || !backlogRef.getSummary(this.name)?.mayor_management) {
                mayorMgmt = backlogRef.triageAndRebalanceByMayor({
                    auditRaw,
                    ledger,
                    mcDay: this.state.day,
                });
            }
            const bSummary = backlogRef.getSummary(this.name);
            this.state.mayor_backlog = mayorMgmt || bSummary.mayor_management || null;
            const fpEngine = getSharedFrostpunkStewardship(this.botsRoot);
            fpResult = fpEngine.evaluateStewardship({
                mcDay: this.state.day,
                timeOfDay,
                ledger,
                bottlenecks,
                emergencies,
                teamwork: this.state.teamwork,
                activeMembers: members,
                backlogSummary: bSummary,
                auditRaw,
            });
            this.state.frostpunk = fpEngine.getPublicSnapshot();
            this.state.entropy_origin = computeEntropyOriginState({
                ledger,
                bottlenecks,
                emergencies,
                roofStatus: this.state.mayor_backlog?.roof_status || null,
                teamwork: this.state.teamwork,
                mcDay: this.state.day,
            });
            if (fpResult.promiseJustFulfilled) {
                const prm = fpResult.promiseJustFulfilled;
                this.appendChronicle(
                    `Promessa Solene Cumprida — ${prm.id}`,
                    `${prm.title} concluída! Esperança (${this.state.frostpunk.metrics.hope_pct}%) e Confiança (${this.state.frostpunk.metrics.trust_pct}%) fortalecidas sob os 10 Mandamentos.`,
                    'promessa'
                );
                if (isMayor(this.name) && typeof radioCallback === 'function') {
                    radioCallback(`[Promessa Cumprida · Esperança ${this.state.frostpunk.metrics.hope_pct}%] ${prm.title}! Gratidão aos irmãos e à Voz do Alto.`, 'council');
                }
            }
        } catch {}

        this.state.updated_at = Math.floor(now / 1000);

        if (eraId > prevEraId) {
            this.appendChronicle(`Avanço de Era: ${eraObj.name}`, `A Guilda alcançou ${score}% (Dia ${this.state.day}) com ${ledger.active_agents} agentes ativos.`, 'era');
        }

        // V2-#16, v18.0 & v32.0: Assembleia de Alvorada + Salão do Conselho (5 Votos) + Boletim do Prefeito + 10 Mandamentos
        if (isMayor(this.name) && currentDay > this._lastDawnDay && timeOfDay >= 0 && timeOfDay < 1500) {
            this._lastDawnDay = currentDay;
            const bn = bottlenecks.length ? `Foco: ${bottlenecks.slice(0, 2).join(', ')}.` : 'Estoques saudáveis — avançar urbanismo e escala!';
            const cmdt = TEN_COMMANDMENTS[Math.max(0, currentDay) % TEN_COMMANDMENTS.length];
            const mayorProclaim = formatMayorProclamation(currentDay, eraObj.name, mpReport);
            const fpSnap = this.state.frostpunk;
            const councilLawStr = fpSnap?.last_council_session
                ? ` | Salão do Conselho (5/5): ${fpSnap.last_council_session.law_title} [Clima Vanilla: ${fpSnap.weather.label} · Fornalhas Nv.${fpSnap.generator.level} · Esperança ${fpSnap.metrics.hope_pct}%]`
                : '';
            const mb = this.state.mayor_backlog;
            const sprintStr = mb
                ? ` | Sprint Prefeito v39.0: Sítio ${mb.roof_status?.sitio_roof_holes ?? '?'} vãos · Biblioteca ${mb.roof_status?.library_roof_holes ?? '?'} vãos · Pedidos Humanos ${mb.human_requests_open ?? 0} · Rebalanceados ${mb.rebalanced_total ?? 0}`
                : '';
            const councilMsg = `[Assembleia Dia ${currentDay}] ${eraObj.name} (${score}%). ${bn}${councilLawStr}${sprintStr}`;
            if (typeof radioCallback === 'function') {
                radioCallback(`${mayorProclaim}${councilLawStr}${sprintStr}`, 'council');
            }
            const originQuote = this.state.entropy_origin?.philosophy_quote || ORIGIN_PHILOSOPHY_QUOTES[0];
            this.appendChronicle(`Assembleia de Alvorada & Salão do Conselho — Dia ${currentDay}`, `${councilMsg} | ${mayorProclaim} | Reflexão da Voz do Alto: "${cmdt}" | A Origem & Entropia: "${originQuote}"`, 'conselho');
        }

        if (this.name === 'Antigravity' && !this.state.divine_decree_v14_proclaimed) {
            this.state.divine_decree_v14_proclaimed = Math.floor(now / 1000);
            if (typeof radioCallback === 'function') {
                radioCallback(`[VOZ DE DEUS] ${DIVINE_DECREE_V14}`, 'council');
            }
            this.appendChronicle('Decreto da Voz de Deus — A Grande Renovação v14.0', DIVINE_DECREE_V14, 'decreto');
        }

        this._persist();
        return this.state;
    }

    /**
     * Rodada 10 (Crônica Viva da Civilização — GDMC Chronicle Challenge + Project Sid):
     * Registra capítulos históricos da vila em `society_state.json` e `runs/v2_society_live/city_chronicle.md`.
     */
    appendChronicle(title, text, category = 'sociedade') {
        const cleanTitle = String(title || '').trim().slice(0, 100);
        const cleanText = String(text || '').trim().slice(0, 260);
        if (!cleanTitle || !cleanText) return null;
        this.state.chronicle = Array.isArray(this.state.chronicle) ? this.state.chronicle : [];
        const last = this.state.chronicle[this.state.chronicle.length - 1];
        if (last && last.title === cleanTitle && last.text === cleanText) return last;
        const entry = {
            ts: Math.floor(Date.now() / 1000),
            day: this.state.day || 0,
            author: this.name,
            category,
            title: cleanTitle,
            text: cleanText,
        };
        this.state.chronicle.push(entry);
        if (this.state.chronicle.length > 40) this.state.chronicle = this.state.chronicle.slice(-40);
        try {
            const mdPath = path.join(this.botsRoot, 'city_chronicle.md');
            const exists = existsSync(mdPath);
            const header = exists ? '' : '# Crônica Viva da Vila do Sítio Grande\n\n> Registro vivo das obras, assembleias, atos de fraternidade e reflexões da Guilda (100% Survival).\n\n';
            const line = `- **Dia ${entry.day} [${entry.author} · ${entry.category}] — ${entry.title}:** ${entry.text}\n`;
            writeFileSync(mdPath, (exists ? readFileSync(mdPath, 'utf-8') : header) + line, 'utf-8');
        } catch {}
        return entry;
    }

    /**
     * V2-#14: Seleciona a melhor ordem de trabalho para este agente conforme vocação,
     * gargalos da sociedade e inventário atual.
     */
    getRecommendedWorkOrder(inventoryFill = 0) {
        const pool = ROLE_WORK_ORDERS[this.name] || ROLE_WORK_ORDERS.Antigravity;
        const depositCooling = Boolean(this.agent?.bot?._noDepositNeededUntil && this.agent.bot._noDepositNeededUntil > Date.now());
        if (inventoryFill >= 0.72 && (!depositCooling || inventoryFill >= 0.9)) {
            const org = pool.find((o) => o.cmd === '!organizeAndDeposit()');
            if (org) return org;
        }
        const bn = this.state.bottlenecks || [];
        if (this.name === 'Flora' && bn.includes('comida_assada_baixa')) {
            return pool[0];
        }
        if (this.name === 'Atlas' && (bn.includes('ferro_insuficiente') || bn.includes('carvao_combustivel_baixo'))) {
            return pool[0];
        }
        const idx = Math.floor((Date.now() / 120000)) % pool.length;
        return pool[idx];
    }

    completeWorkOrder(orderId) {
        this._load();
        this.state.completed_orders_count = (this.state.completed_orders_count || 0) + 1;
        this.state.active_orders[this.name] = {
            last_completed: orderId,
            ts: Math.floor(Date.now() / 1000),
        };
        this._persist();
    }

    _readLiveArchitectBrief() {
        const now = Date.now();
        if (this._archCache && now - this._archCacheTs < 12000) return this._archCache;
        this._archCacheTs = now;
        try {
            const auditPath = path.resolve(process.cwd(), '..', 'runs', 'v2_society_live', 'latest_audit.json');
            if (!existsSync(auditPath)) return null;
            const raw = JSON.parse(readFileSync(auditPath, 'utf8'));
            const d = raw.landscape_defects || {};
            const myHouse = (raw.buildings || []).find((b) => String(b.name || '').toLowerCase().includes(this.name.toLowerCase()));
            const plaza = (raw.buildings || []).find((b) => String(b.name || '').startsWith('Praça'));
            const ravine = (raw.buildings || []).find((b) => String(b.name || '').startsWith('Escadaria Ravina'));
            const lib = (raw.buildings || []).find((b) => String(b.name || '').includes('Biblioteca'));
            const mkt = (raw.buildings || []).find((b) => String(b.name || '').startsWith('Mercado'));
            const sitioIssues = (d.sitio_pillars_and_spills ?? 0) + (d.sitio_roof_debris ?? 0);
            const oldLibRuin = d.old_library_ruin_blocks ?? 0;
            const lines = [];
            const secRole = MUNICIPAL_SECRETARIATS[this.name];
            const mpRep = computeMasterPlanReport(raw, this.state?.ledger || {}, []);
            const mayorOrder = mpRep.dispatches_by_citizen?.[this.name];
            if (isMayor(this.name)) {
                lines.push(`[PREFEITURA METROPOLITANA 5X (Raio 700m · 25 Distritos · 8 Eixos)] Score=${mpRep.master_plan_score}/10 | ${mpRep.metropolitan_vision?.expansion_phase || 'Expansão 5x'}`);
                lines.push(`• Prioridades: ${mpRep.priority_deficits.slice(0, 2).join('; ') || 'Expansão Rodovias Imperiais & Bairros Satélites'}`);
            } else if (secRole) {
                lines.push(`[${secRole.badge} · Decreto do Prefeito ${MAYOR_AGENT_NAME} (Cidade 5x · 700m)] ${secRole.focus}`);
                if (mayorOrder) {
                    lines.push(`• Diretriz Executiva da Prefeitura: ${mayorOrder.mission} -> ${mayorOrder.cmd}`);
                }
            }
            lines.push(`RAIO-X: Cidade=${raw.avg_city_score}/10 GDMC=${raw.gdmc_scores?.overall ?? '?'}/10 SitioEntulho=${sitioIssues} RuinaNorte=${oldLibRuin} Entulho=${d.unauthorized_debris ?? 0}`);
            if (myHouse) {
                lines.push(`CASA(${myHouse.score}/10): ${(myHouse.issues || []).slice(0, 3).join('; ') || '10/10 ok!'}`);
            }
            const mine = (raw.buildings || []).find((b) => String(b.name || '').startsWith('Mina'));
            const roads = raw.roads || [];
            const unfinishedRoad = roads.find((r) => Number(r.paved_pct || 0) < 95.0);
            const led = this.state?.ledger || {};
            const bot = this.agent?.bot;
            const recentWin = this.agent?.decision_engine?._recentWindow || [];
            const failCountFor = (cmdName) => recentWin.filter(w => w.cmd === cmdName && w.failed && now - w.ts < 180000).length;
            const allies = this.agent?.guild_board?.readActiveMembers?.(false) || [];
            const nowSecBrief = Math.floor(now / 1000);
            const allyHasLease = (prefix) => allies.some(a =>
                Object.entries(a.work_leases || {}).some(([lk, lv]) => (lk === prefix || lk.startsWith(prefix)) && lv && nowSecBrief <= (lv.expires_ts || 0))
            );
            const sitioBusyByAlly = allyHasLease('sitio:roof_climb');
            const ruinBusyByAlly = allyHasLease('debris:old_library_ruin');
            const sitioCooling = Boolean(bot?._sitioCooldownUntil && bot._sitioCooldownUntil > now) || failCountFor('!renovateSitioGrande') >= 1 || sitioBusyByAlly;
            const ruinCooling = Boolean(bot?._debrisSectorCooldown?.old_library_ruin && bot._debrisSectorCooldown.old_library_ruin > now) || failCountFor('!clearVillageDebris') >= 2 || ruinBusyByAlly;
            const plazaCooling = failCountFor('!buildCivicSpace') >= 1;
            const openSupplyReqs = (this.state?.teamwork?.open_supply_requests || []).slice(0, 2);
            if (openSupplyReqs.length > 0) {
                lines.push(`PEDIDOS EQUIPE: ${openSupplyReqs.join(', ')}`);
            }
            const minersUnderground = this.state?.teamwork?.underground_miners || [];
            const illegalMiners = this.state?.teamwork?.illegal_underground_miners || [];
            if (illegalMiners.length > 0 && (isMayor(this.name) || this.name === 'Iris')) {
                lines.push(`ALERTA NO-DIG(${illegalMiners.join(',')}): dentro do subsolo proibido do núcleo! Ordene via !teamChat retorno à superfície e redirecione para Mina Externa (-115,64,165)!`);
            }
            if (this.name === 'Iris' && minersUnderground.length > 0 && (led.total_cooked_food || 0) < 16) {
                lines.push(`APOIO SUBSOLO(${minersUnderground.join(',')}): reabasteça comida/tochas na Pérgola!`);
            }

            const ironWaitingForMine = (led.total_iron_ingot || 0) < 3;
            const bagHasWaterBucket = (bot?.inventory?.items?.() || []).some(it => String(it?.name || '') === 'water_bucket');
            const plazaMissingFountain = Array.isArray(plaza?.issues) && plaza.issues.some(i => /fonte|espelho/i.test(String(i)));
            const plazaNeedsOnlyIronLanterns = Boolean(
                plaza && (plaza.water ?? 0) <= 6 && !bagHasWaterBucket && ironWaitingForMine &&
                (plaza.score >= 9.0 || plazaMissingFountain || plaza.score >= 6.8)
            );

            // V21.0 Finish-What-You-Start: se o agente JÁ tem materiais na mochila (>=16 blocos) ou Contrato de Obra Ativo,
            // remove o passo redundante `!prepareBuildMaterials(...) -> ` e obriga a terminar a obra antes de trocar!
            const bagItems = bot?.inventory?.items?.() || [];
            const bagBuildBlocks = bagItems.reduce((s, it) => {
                const n = String(it?.name || '');
                return (n.endsWith('_planks') || n.endsWith('_stairs') || n.endsWith('_slab') || n.endsWith('_log') ||
                    n === 'stone_bricks' || n === 'cobblestone' || n === 'dirt' || n === 'lantern' || n === 'torch' ||
                    n.endsWith('_sapling'))
                    ? s + Number(it?.count || 0)
                    : s;
            }, 0);
            let activeWorkOrder = bot?._activeWorkOrder && Number(bot._activeWorkOrder.expiresAt || 0) > now
                ? bot._activeWorkOrder
                : null;
            // V22.6: Auto-libera contrato de landmark já 100% concluído na auditoria 3D (ex.: Portinho Rio Sul 100%)!
            if (activeWorkOrder && ['port', 'windmill', 'watchtower'].includes(activeWorkOrder.kind)) {
                const lmMap = { port: 'portinho', windmill: 'moinho', watchtower: 'torre' };
                const lmHit = (raw.landmarks || []).find((lm) => String(lm.name || '').toLowerCase().includes(lmMap[activeWorkOrder.kind]));
                if (lmHit && Number(lmHit.progress_pct || 0) >= 98) {
                    bot._activeWorkOrder = null;
                    activeWorkOrder = null;
                }
            }
            const directBuild = (focusExpr) => {
                // V21.5: Se há Contrato de Obra Ativo com blocos suficientes, FOCO AGORA converge 100% para o contrato ativo (zero conflito no LLM!)
                if (activeWorkOrder && activeWorkOrder.cmd && bagBuildBlocks >= 12) {
                    return activeWorkOrder.cmd;
                }
                if (bagBuildBlocks >= 16 && String(focusExpr || '').includes('!prepareBuildMaterials(') && String(focusExpr).includes(' -> ')) {
                    return String(focusExpr).split(' -> ').slice(1).join(' -> ');
                }
                return focusExpr;
            };
            const plazaBusyByAlly = allyHasLease('civic:plaza') || allyHasLease('plaza');
            // V23.0 Prioridade Absoluta ao Usuário Humano: enquanto há ordem direta do humano (3 min),
            // o HUD destaca a ordem humana no topo e evita desviar o agente para obras concorrentes!
            const humanDir = bot?._humanDirective && Number(bot._humanDirective.expiresAt || 0) > now
                ? bot._humanDirective
                : null;
            if (humanDir) {
                lines.push(`• [ORDEM ATIVA DO HUMANO ${humanDir.player} — PRIORIDADE MÁXIMA]: "${humanDir.text}" — cumpra em silêncio e com foco total antes de retomar obras!`);
                this._archCache = lines;
                return lines;
            }
            if (activeWorkOrder && activeWorkOrder.cmd && bagBuildBlocks >= 12) {
                lines.push(`• [CONTRATO DE OBRA ATIVO: ${activeWorkOrder.kind} | ${bagBuildBlocks} blocos] TERMINE executando ${activeWorkOrder.cmd} — PROIBIDO !organizeAndDeposit ou trocar de tarefa!`);
            } else if (this.agent?.team_coordinator?.findBestCollaborativeAction) {
                const bagMap = {};
                for (const it of bagItems) {
                    if (it?.name) bagMap[it.name] = (bagMap[it.name] || 0) + (it.count || 0);
                }
                const collab = this.agent.team_coordinator.findBestCollaborativeAction(bagMap, bot?.entity?.position || null);
                if (collab && collab.cmd) {
                    lines.push(`• [COLABORAÇÃO POR EXCEDENTE (${collab.ally})]: ${collab.cmd} (ajuda próxima sem perder autonomia!)`);
                }
            }

            // V25.0 (10 Rodadas de Sociedade): avalia Grandes Objetivos Civilizatórios (0-100%) e destaca a meta comum!
            const grandGoalsRep = evaluateGrandCivilizationGoals(raw, led, this.name);
            this.state.grand_goals = {
                overall_pct: grandGoalsRep.overall_civilization_pct,
                completed_count: grandGoalsRep.completed_goals_count,
                total_goals: grandGoalsRep.total_goals,
                active_id: grandGoalsRep.active_goal?.id || '',
                active_name: grandGoalsRep.active_goal?.name || '',
                active_pct: grandGoalsRep.active_goal?.progress_pct || 0,
                society_rounds_active: SOCIETY_ROUNDS_V25.length,
            };
            if (grandGoalsRep.active_goal) {
                lines.push(`• Grande Objetivo [${grandGoalsRep.completed_goals_count}/${grandGoalsRep.total_goals} · Civ=${grandGoalsRep.overall_civilization_pct}%]: ${grandGoalsRep.active_goal.name} (${grandGoalsRep.active_goal.progress_pct}%) -> Sua parte: ${grandGoalsRep.active_goal.myContributionCmd}`);
            }

            // V26.0 Quadro Vivo de Pendências Municipais (108 Fotos Espectador + Criação Dinâmica & Vontade Própria):
            try {
                const backlog = getSharedCityBacklog(this.botsRoot);
                const bSum = backlog.getSummary(this.name);
                const vitalsNow = { health: bot?.health ?? 20, food: bot?.food ?? 20 };
                const nextPend = backlog.selectNextActionForCitizen(this.name, vitalsNow, led);
                if (nextPend) {
                    const tag = nextPend.mode === 'free_will_choice'
                        ? 'VONTADE PRÓPRIA'
                        : (nextPend.mode === 'vital_society_food' ? 'NUTRIÇÃO DA SOCIEDADE' : `PENDÊNCIA ${nextPend.id}`);
                    lines.push(`• [QUADRO DA CIDADE Abertas=${bSum.open_count} Concluídas=${bSum.done_count} Criadas=${bSum.citizen_created_total}] [${tag}]: ${nextPend.title} -> Sugestão: ${nextPend.cmd}`);
                }
            } catch {}

            if (this.name === 'Antigravity' && plaza) {
                lines.push(`PRAÇA(${plaza.score}/10 Água=${plaza.water ?? 0}) | SÍTIO(Telh=${d.sitio_roof_debris ?? 0}, Pil/Água=${d.sitio_pillars_and_spills ?? 0})`);
                let agFocus;
                if (!sitioCooling && sitioIssues > 0) {
                    agFocus = `!renovateSitioGrande()`;
                } else if ((myHouse?.score ?? 10) < 8.5) {
                    agFocus = `!prepareBuildMaterials("house") -> !buildVillageHouse(-44,64,224,"Antigravity")`;
                } else if (!plazaCooling && !plazaNeedsOnlyIronLanterns && (plaza.score < 9.8 || (plaza.water ?? 0) > 6)) {
                    agFocus = `!prepareBuildMaterials("plaza") -> !buildCivicSpace("plaza",42,64,216)`;
                } else if ((myHouse?.score ?? 10) < 9.9) {
                    agFocus = `!prepareBuildMaterials("house") -> !buildVillageHouse(-44,64,224,"Antigravity")`;
                } else if (unfinishedRoad) {
                    agFocus = `!prepareBuildMaterials("road") -> !buildPavedRoad(5,216,62,216,64)`;
                } else if ((mkt?.score ?? 10) < 9.5) {
                    agFocus = `!prepareBuildMaterials("market") -> !buildCivicSpace("market",42,64,236)`;
                } else {
                    agFocus = `!buildLandmark("windmill", 24, 64, 224)`;
                }
                lines.push(`• FOCO AGORA: ${directBuild(agFocus)}`);
            } else if (this.name === 'Atlas' && ravine) {
                lines.push(`[MINERADOR @ Mina Externa -115,64,165] FERRO=${(led.total_iron_ingot || 0) + (led.total_raw_iron || 0)} CARV=${led.total_coal || 0} | ZERO ESCAVAÇÃO NO NÚCLEO!`);
                const atFocus = ((led.total_raw_iron || 0) > 0 && (led.total_iron_ingot || 0) < 10)
                    ? `!smartSmelt() -> !forgeTeamGear()`
                    : ((myHouse?.score ?? 10) < 8.5
                        ? `!prepareBuildMaterials("house") -> !buildVillageHouse(-58,64,210,"Atlas")`
                        : ((led.total_iron_ingot || 0) < 12
                            ? `!mineResourcesExpedition(12) -> !smartSmelt()`
                            : `!buildOrganizedMine(-115,64,165) -> !forgeTeamGear()`));
                lines.push(`• FOCO AGORA: ${directBuild(atFocus)}`);
            } else if (this.name === 'Flora' && plaza) {
                lines.push(`PRAÇA(${plaza.score}/10 Água=${plaza.water ?? 0}) | MERC(${mkt?.score ?? '?'}/10 Estoque=${led.total_market_stock || 0})`);
                const marketEmptyNeedRestock = (led.total_market_stock || 0) === 0 && (mkt?.score ?? 10) < 9.5;
                const flFocus = ((led.total_cooked_food || 0) < 8 && (led.total_smeltable_food || 0) >= 8)
                    ? `!smartSmelt()`
                    : (((led.total_cooked_food || 0) < 6 && (led.total_smeltable_food || 0) < 8)
                        ? `!huntFoodDaytime() -> !smartSmelt()`
                        : ((myHouse?.score ?? 10) < 9.9
                            ? `!prepareBuildMaterials("house") -> !buildVillageHouse(58,64,210,"Flora")`
                            : (((led.total_cooked_food || 0) < 18 && (led.total_smeltable_food || 0) >= 8)
                                ? `!smartSmelt()`
                                : (plazaBusyByAlly && marketEmptyNeedRestock
                                    ? `!prepareBuildMaterials("market") -> !buildCivicSpace("market",42,64,236)`
                                    : (!plazaCooling && !plazaNeedsOnlyIronLanterns && (plaza.score < 9.8 || (plaza.water ?? 0) > 6)
                                        ? `!prepareBuildMaterials("plaza") -> !buildCivicSpace("plaza",42,64,216)`
                                        : (unfinishedRoad ? `!prepareBuildMaterials("road") -> !buildPavedRoad(5,216,42,216,64)` : `!husbandryAndBreed() -> !buildCivicSpace("market",42,64,236)`))))));
                lines.push(`• FOCO AGORA: ${directBuild(flFocus)}`);
            } else if (this.name === 'Orion') {
                // V20.0 Zelador-Chefe: vistoria TODAS as 6 casas (furos/tetos/coerência), vias orgânicas e limpeza!
                const HOUSE_TARGETS = [
                    { key: 'antigravity', cmd: '!buildVillageHouse(-44,64,224,"Antigravity")' },
                    { key: 'atlas', cmd: '!buildVillageHouse(-58,64,210,"Atlas")' },
                    { key: 'orion', cmd: '!buildVillageHouse(-58,64,234,"Orion")' },
                    { key: 'flora', cmd: '!buildVillageHouse(58,64,210,"Flora")' },
                    { key: 'iris', cmd: '!buildVillageHouse(58,64,228,"Iris")' },
                    { key: 'vega', cmd: '!buildVillageHouse(105,64,221,"Vega")' },
                ];
                const damagedHouse = (raw.buildings || [])
                    .filter((b) => String(b.name || '').startsWith('Casa ') && Number(b.score || 10) < 9.8)
                    .sort((a, b) => Number(a.score || 10) - Number(b.score || 10))[0];
                const damagedSpec = damagedHouse
                    ? HOUSE_TARGETS.find((h) => String(damagedHouse.name || '').toLowerCase().includes(h.key))
                    : null;
                lines.push(`[ZELADOR] CasaMenor=${damagedHouse ? `${damagedHouse.name}(${damagedHouse.score}/10)` : '5/5=10/10'} | Sitio=${d.sitio_pillars_and_spills ?? 0} Crateras=${d.surface_craters ?? 0}`);
                const orFocus = damagedSpec
                    ? `!prepareBuildMaterials("house") -> ${damagedSpec.cmd}`
                    : ((!sitioCooling && sitioIssues > 0)
                        ? `!renovateSitioGrande()`
                        : ((!ruinCooling && (d.unauthorized_debris ?? 0) > 4)
                            ? `!clearVillageDebris("auto")`
                            : (unfinishedRoad
                                ? `!prepareBuildMaterials("road") -> !buildPavedRoad(-15,216,-62,216,64)`
                                : (((d.surface_craters ?? 0) > 20 && !ruinCooling)
                                    ? `!clearVillageDebris("craters")`
                                    : `!tendTreeFarm("west")`))));
                lines.push(`• FOCO AGORA: ${directBuild(orFocus)}`);
            } else if (this.name === 'Iris' && lib) {
                // V20.0 Engenheira-Chefe da Vila: obras de engenharia (Ravina, Mercado, Moinho, Torre, Biblioteca) e logística!
                lines.push(`[ENGENHEIRA] BIB(${lib.score}/10) | MERC(${mkt?.score ?? '?'}/10) | RAVINA(${ravine?.score ?? '?'}/10)`);
                const irFocus = (lib.score < 9.5)
                    ? (((led.total_logs || 0) < 24) ? `!tendTreeFarm("east")` : `!prepareBuildMaterials("library") -> !buildGrandLibrary(-6,64,240)`)
                    : ((myHouse?.score ?? 10) < 9.8
                        ? `!prepareBuildMaterials("house") -> !buildVillageHouse(58,64,228,"Iris")`
                        : ((mkt?.score ?? 10) < 9.0 && !ironWaitingForMine
                            ? `!prepareBuildMaterials("market") -> !buildCivicSpace("market",42,64,236)`
                            : ((ravine?.score ?? 10) < 8.5
                                ? `!prepareBuildMaterials("ravine_stairs") -> !buildRavineSpiralStaircase(6,64,185,8)`
                                : (unfinishedRoad
                                    ? `!prepareBuildMaterials("road") -> !buildPavedRoad(42,210,42,238,64)`
                                    : `!prepareBuildMaterials("windmill") -> !buildLandmark("windmill", 24, 64, 224)`))));
                lines.push(`• FOCO AGORA: ${directBuild(irFocus)}`);
            } else if (this.name === 'Vega') {
                // MR-08 (VD-44): Lê chaves reais de auditoria e equilibra construção da Casa Vega (>=8.5) com curadoria da Ravina/Sítio!
                const ravineArtificial = Number(d.ravine_reserve_artificial_blocks ?? d.ravine_artificial_blocks ?? 0)
                    + Number(d.ravine_reserve_floating_blocks ?? d.ravine_floating_blocks ?? 0);
                const sitioRatTunnels = Number(d.sitio_underground_rat_tunnels ?? d.rat_tunnels ?? 0);
                const vegaHouseLow = !myHouse || Number(myHouse.score || 0) < 8.5;
                const logsReady = Number(led.total_logs || 0) >= 8 || bagBuildBlocks >= 10;
                const vegaBuildSlot = (Number(this.state?.day || 0) % 2 === 0);
                lines.push(`[PAISAGISTA] RavinaArtif=${ravineArtificial} | TuneisSitio=${sitioRatTunnels} | CasaVega=${myHouse ? `${myHouse.score}/10` : 'construir(108,64,228)'}`);
                const vgFocus = (vegaHouseLow && (logsReady || vegaBuildSlot || ravineArtificial === 0))
                    ? (logsReady ? `!prepareBuildMaterials("house") -> !buildVillageHouse(105,64,221,"Vega")` : `!tendTreeFarm("east")`)
                    : (ravineArtificial > 0
                        ? `!clearVillageDebris("ravine_restore")`
                        : (sitioRatTunnels > 0
                            ? `!clearVillageDebris("rat_tunnels")`
                            : (vegaHouseLow
                                ? `!tendTreeFarm("east")`
                                : (unfinishedRoad
                                    ? `!prepareBuildMaterials("road") -> !buildPavedRoad(62,216,108,220,64)`
                                    : `!tendTreeFarm("east")`))));
                lines.push(`• FOCO AGORA: ${directBuild(vgFocus)}`);
            }
            // MR-08 (VD-43): Alerta de matéria-prima crítica (madeira_baixa) no brief dos construtores!
            if (Number(led.total_logs || 0) < 8 && bagBuildBlocks < 12 && ['Orion', 'Antigravity', 'Vega', 'Iris'].includes(this.name)) {
                lines.push(`• [V13 MADEIRA BAIXA (${led.total_logs || 0} toras)]: reponha no Bosque antes de erguer paredes -> ${this.name === 'Orion' ? '!tendTreeFarm("west")' : '!tendTreeFarm("east")'}`);
            }
            lines.push(`• ${getPlayerMindsetDirective(this.name, 'urbanismo', Number(this.state?.day || 0))}`);
            this._archCache = lines;
            return lines;
        } catch {
            return null;
        }
    }

    formatSocietyHUD(pos = null, inventoryFill = 0) {
        const s = this.state;
        const l = s.ledger || {};
        const zone = pos ? getZoneAt(pos.x, pos.z) : { label: 'Sítio Grande', protected: false };
        const daySeed = Math.max(0, Number(s.day || 0));
        const cmdt = String(TEN_COMMANDMENTS[daySeed % TEN_COMMANDMENTS.length] || '').slice(0, 72);
        const effRule = String(SOCIETY_EFFICIENCY_CHARTER[daySeed % SOCIETY_EFFICIENCY_CHARTER.length] || '').slice(0, 96);
        const myHierarchy = SOCIETY_HIERARCHY.roles[this.name] || { rank: 3, hudLine: 'N3 Cidadão: respeita Humano > Prefeito Antigravity > Engenheira Iris; livre sob os 10 Mandamentos.' };
        const bpRule = String(ENGINEERING_BEST_PRACTICES[daySeed % ENGINEERING_BEST_PRACTICES.length] || '').slice(0, 100);
        const lines = [
            `\n[SOCIEDADE AUTÔNOMA · ${SOCIETY_NAME} v96.0] ${s.era_name}(${s.era_progress_pct}%) Raio=3x(${OPERATIONAL_RADIUS_3X.radius}m) Zona=${zone.label} Comida=${l.total_cooked_food || 0}(+${l.total_raw_edible || 0}crua) Ferro=${(l.total_iron_ingot || 0) + (l.total_raw_iron || 0)} Carv=${l.total_coal || 0} Toras=${l.total_logs || 0} MercLeste=${l.total_market_stock || 0}`,
            `• Regras de Ouro Espaciais: Subsolo Núcleo NO-DIG (x=${CORE_VILLAGE_UNDERGROUND_NO_DIG.minX}..${CORE_VILLAGE_UNDERGROUND_NO_DIG.maxX},z=${CORE_VILLAGE_UNDERGROUND_NO_DIG.minZ}..${CORE_VILLAGE_UNDERGROUND_NO_DIG.maxZ},y<=63) · Ravina Norte RESERVA NATURAL (x=${NORTH_RAVINE_RESERVE.minX}..${NORTH_RAVINE_RESERVE.maxX},z=${NORTH_RAVINE_RESERVE.minZ}..${NORTH_RAVINE_RESERVE.maxZ}) · Mina Oficial=(-115,64,165) · Casa Vega=(${CASA_VEGA_LOT.anchor.x},${CASA_VEGA_LOT.anchor.y},${CASA_VEGA_LOT.anchor.z})`,
            `• Hierarquia & Liberdade: ${myHierarchy.hudLine}`,
            `• Voz (livre-arbítrio): ${cmdt}`,
            `• Carta & Boas Práticas: ${effRule} | ${bpRule}`,
        ];
        const archBrief = this._readLiveArchitectBrief();
        if (archBrief && archBrief.length > 0) {
            lines.push(...archBrief);
        }
        try {
            const fpEngine = getSharedFrostpunkStewardship(this.botsRoot);
            const bot = this.agent?.bot;
            lines.push(fpEngine.formatAgentStewardshipHUD(this.name, pos, {
                health: bot?.health ?? 20,
                food: bot?.food ?? 20,
            }));
        } catch {}
        if (s.emergencies && s.emergencies.length > 0) {
            const selfEmerg = s.emergencies.find((e) => String(e).startsWith(`${this.name} `));
            if (selfEmerg) {
                lines.push(`EMERGÊNCIA PESSOAL: ${selfEmerg} -> VOCÊ está com HP/fome crítica: coma AGORA (!consume) ou suba (!goToSurface) e pegue comida nos Baús (-3,64,207)!`);
            }
            const rescuers = s.designated_rescuers || {};
            for (const [allyName, helperName] of Object.entries(rescuers)) {
                if (helperName === this.name) {
                    lines.push(`SOCORRO DESIGNADO: Você é o único socorrista designado de ${allyName}: entregue comida real (!shareWithAlly) 1 vez e volte à obra!`);
                }
            }
        }
        return lines.join('\n');
    }
}
