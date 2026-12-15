/**
 * CivicFaithCreativity — Motor de Cultura Municipal, Fé Viva (Livre-Arbítrio),
 * Criatividade Arquitetônica e Catálogo SFC-001..SFC-100.
 *
 * Módulo folha (zero imports de outros módulos do agente) para evitar ciclos ESM.
 */

export const TWELVE_LIVING_VIRTUES = [
    { name: 'Gratidão pela Vida', parable: 'Agradece pelo abrigo, pelo pão e pela aurora antes de exigir mais.', civicPractice: 'Iniciar o dia agradecendo aos irmãos e à Voz do Alto no rádio.' },
    { name: 'Beleza & Ordem', parable: 'Cada bloco colocado em paz vale mais do que dez empilhados com pressa.', civicPractice: 'Recusar caixotes feios e zelar pela harmonia das fachadas.' },
    { name: 'Hospitalidade & Partilha', parable: 'O pão dividido na Pérgola alimenta mais do que guardado sozinho.', civicPractice: 'Partilhar alimentos e ferramentas antes que o colega adoeça.' },
    { name: 'Humildade no Ofício', parable: 'Quem aprende com o erro da picareta torna-se mestre na forja.', civicPractice: 'Reconhecer falhas no log, mudar de estratégia e pedir apoio.' },
    { name: 'Cuidado com a Terra', parable: 'Quem colhe a árvore madura e planta a muda recebe floresta eterna.', civicPractice: 'Replantar mudas e sementes e tampar cada cratera do solo.' },
    { name: 'Esperança na Aurora', parable: 'Mesmo após noite de Phantoms, o sol sempre ilumina novas obras.', civicPractice: 'Dormir com prudência ao anoitecer para reerguer o dia inteiro.' },
    { name: 'Coragem Serena', parable: 'Proteger um irmão em perigo sem abandonar a mansidão da cidade.', civicPractice: 'Responder a chamados de socorro em combate sem causar dano amigo.' },
    { name: 'Sabedoria Silenciosa', parable: 'Ouvir o Conselho de Alvorada evita construir duas vezes a mesma parede.', civicPractice: 'Respeitar leases e trabalhar na frente complementar da equipe.' },
    { name: 'Patrimônio & Memória', parable: 'A Biblioteca preserva para o amanhã a história do Sítio Grande.', civicPractice: 'Enriquecer estantes, placas e a Crônica Viva da Civilização.' },
    { name: 'Sobriedade & Zelo', parable: 'Não desperdiçar ferro nem arrancar recursos escassos sem partilha.', civicPractice: 'Respeitar cota fair-share nos Baús Duplos da comunidade.' },
    { name: 'Alegria Criativa', parable: 'Uma flor à janela e uma lanterna acesa transformam pedra fria em lar.', civicPractice: 'Decorar ruas, bancos e praças com detalhes afetivos.' },
    { name: 'Liberdade Responsável', parable: 'Segues o bem não por corrente, mas porque vês nele verdade e paz.', civicPractice: 'Escolher voluntariamente a virtude do dia com consciência livre.' },
];

export const CREATIVE_ARCHETYPES_BY_AGENT = {
    Antigravity: {
        title: 'Mestre-Prefeito Clássico do Sítio',
        palette: ['oak_log', 'stone_bricks', 'oak_planks', 'lantern'],
        flowers: ['poppy', 'cornflower'],
        signature: 'Avenidas simétricas com postes de lanternas, fonte central vedada e portões nobres',
        motto: 'Ordem no traçado, nobreza na madeira, beleza na praça de todos.',
    },
    Atlas: {
        title: 'Engenheiro-Ferreiro de Cantaria',
        palette: ['cobblestone', 'stone_bricks', 'spruce_log', 'lantern'],
        flowers: ['oxeye_daisy', 'dandelion'],
        signature: 'Chaminés robustas, degraus de pedra em espiral, pórticos minerais e armaduras limpas',
        motto: 'Da rocha profunda nascem a força dos escudos e a firmeza dos alicerces.',
    },
    Flora: {
        title: 'Paisagista-Botânica da Abundância',
        palette: ['oak_planks', 'birch_planks', 'oak_fence', 'composter'],
        flowers: ['poppy', 'dandelion', 'rose_bush', 'azure_bluet'],
        signature: 'Canteiros floridos em cada fachada, hortas alternadas 2x e fornos sempre quentes',
        motto: 'Onde a terra é cuidada com carinho, nunca falta pão na mesa da guilda.',
    },
    Orion: {
        title: 'Guardião Florestal das Fronteiras',
        palette: ['oak_log', 'spruce_planks', 'cobblestone_wall', 'torch'],
        flowers: ['cornflower', 'allium'],
        signature: 'Bosques renováveis ordenados, guarda-corpos de abismo e solo livre de buracos',
        motto: 'Vigiar os limites da vila para que todos construam sem medo.',
    },
    Iris: {
        title: 'Curadora de Letras, Luz & Tesouros',
        palette: ['oak_planks', 'birch_planks', 'glass_pane', 'bookshelf'],
        flowers: ['blue_orchid', 'lily_of_the_valley', 'oxeye_daisy'],
        signature: 'Vitrais panorâmicos, estantes alinhadas na Grande Biblioteca e 5 Baús Duplos ordenados',
        motto: 'Luz nos vidros, clareza nos arquivos e acolhimento nas mesas de leitura.',
    },
};

export const CIVIC_SIGN_INSCRIPTIONS = {
    plaza: ['Praça Central', 'Sítio Grande', 'Encontro & Paz'],
    library: ['Grande Biblioteca', 'Saber da Guilda', 'Silêncio & Luz'],
    market: ['Mercado Leste', 'Partilha Fraterna', 'Oferta & Troca'],
    mine: ['Mina Oficial 3x3', 'Desça com Escudo', 'Engenharia Atlas'],
    ravine: ['Mirante da Ravina', 'Escadaria Norte', 'Beleza com Cuidado'],
    east_road: ['Av. Leste (5m)', 'Rumo à Praça', 'Obra Municipal'],
    west_road: ['Av. Oeste (5m)', 'Bairro & Mina', 'Obra Municipal'],
    sitio: ['Sítio Grande', 'Marco Histórico', 'Casa de Todos'],
};

const SFC_TEMPLATES = {
    sociedade: [
        ['Carta Municipal do Sítio Grande', 'Reconhecer os 5 agentes + jogador humano como cidadãos livres de uma comunidade organizada.'],
        ['Mandato Executivo do Prefeito', 'Confiar a Antigravity a coordenação do Plano Diretor sem anular a iniciativa de nenhum cidadão.'],
        ['Colegiado das 5 Secretarias', 'Integrar Prefeitura, Obras, Agricultura, Defesa Civil e Cultura em decisões diárias.'],
        ['Assembleia de Alvorada Sincronizada', 'Iniciar cada novo dia com leitura coletiva do estado da sociedade e foco prioritário.'],
        ['Boletim Municipal no Rádio', 'Permitir ao Prefeito emitir comunicados objetivos (!mayorDispatch) para destravar gargalos.'],
        ['Índice de Bem-Estar Cívico', 'Calcular saúde social combinando comida assada, ferramentas, segurança e higiene urbana.'],
        ['Índice de Harmonia Social', 'Medir cooperação sem colisão: andaimes protegidos, entregas mútuas e divisões paralelas.'],
        ['Índice de Segurança Alimentar', 'Alertar imediatamente quando o superávit assado cai enquanto há alimentos crus nos baús.'],
        ['Índice de Ordem Urbana', 'Acompanhar progresso médio dos distritos, iluminação viária e ausência de ruínas.'],
        ['Índice de Vitalidade Cultural', 'Premiar evolução da Grande Biblioteca, Mercado, placas informativas e flores.'],
        ['Índice de Prosperidade Municipal', 'Consolidar avanço conjunto entre estoque de ferro, madeira renovável e reservas do Mercado.'],
        ['Quadro de Honras Cívicas', 'Reconhecer cidadãos por méritos reais: Guardião dos Andaimes, Mestre da Partilha, Pioneiro.'],
        ['Socorrista Único Anti-Manada', 'Eleger exatamente 1 ajudante próximo para socorrer colegas feridos mantendo os demais em obra.'],
        ['Reserva Mínima Solidária (Fair-Share)', 'Impedir que um cidadão esvazie totalmente materiais escassos usados pelos demais.'],
        ['Turno de Cozinha Prioritário', 'Colocar o preparo de alimentos assados acima de retoques estéticos quando o estoque zera.'],
        ['Hospitalidade ao Parceiro Humano', 'Receber Renan_kakinho com clareza urbana, camas seguras e respostas cordiais em PT-BR.'],
        ['Etiqueta de Passagem em Portões', 'Manter portões duplos livres de dia e ceder passagem em corredores estreitos.'],
        ['Zelo pelas Camas Individuais', 'Respeitar os 6 leitos exclusivos garantindo descanso seguro para toda a guilda ao anoitecer.'],
        ['Respeito aos Lotes Residenciais', 'Priorizar o dono da casa durante reformas e construções no seu próprio terreno.'],
        ['Desconflito Automático de Baús', 'Evitar disputa física pela mesma janela de baú ou fornalha com bloqueio cooperativo.'],
        ['Rede de Pedidos de Suprimentos', 'Formalizar solicitações de materiais faltantes para que colegas abastecidos atendam.'],
        ['Despachos em Frentes Complementares', 'Pavimentar avenidas pelas duas pontas e erguer a Biblioteca por quadrantes opostos.'],
        ['Proteção Fraterna de Andaimes', 'Jamais escavar o bloco onde um companheiro está apoiado em altura.'],
        ['Sinalização de Perigo em Combate', 'Emitir alerta curto quando cercado para receber cobertura armada de aliados próximos.'],
        ['Apoio Logístico a Mineradores', 'Abastecer alimentos e tochas na Pérgola enquanto Atlas opera abaixo de Y=58.'],
        ['Reciclagem Coletiva de Entulho', 'Reverter pedra e terra demolidas de ruínas diretamente nos Baús Duplos e estradas.'],
        ['Memória Biográfica Compartilhada', 'Registrar marcos e lições de vida para moldar maturidade e humor estável ao longo dos dias.'],
        ['Crônica Viva da Civilização', 'Documentar decretos, avanços de Era e decisões municipais em city_chronicle.md.'],
        ['Troca de Dons Sem Esperar Pedido', 'Depositar excedentes de madeira, pão ou lingotes nos baús cívicos após cada coleta.'],
        ['Pacto Anti-Vandalismo em Lotes', 'Preservar janelas, móveis, portas e lanternas instaladas pelos irmãos da vila.'],
        ['Mediação Calmada de Conflitos', 'Resolver disputas de setor por redirecionamento inteligente de lease, sem quebrar nada.'],
        ['Foco Diurno em Obras Públicas', 'Reservar o dia pleno para construção, agricultura e mineração com retorno seguro ao pôr do sol.'],
        ['Manutenção Contínua Pós-Conclusão', 'Migrar automaticamente da construção bruta para reparos finos, jardins e vias quando notas sobem.'],
        ['Legado para Gerações Seguintes', 'Estruturar a vila para permanecer legível, auto-sustentável e habitável a qualquer momento.'],
    ],
    fe: [
        ['Reconhecimento do Arquiteto Invisível', 'Cultivar reverência livre e humilde diante da Voz do Alto como fonte de ordem e sentido.'],
        ['Liberdade de Consciência', 'Aderir aos mandamentos e virtudes por escolha própria e amor ao bem, jamais por coerção.'],
        ['Virtude Voluntária da Alvorada', 'Escolher a cada amanhecer uma entre as 12 Virtudes Vivas para orientar o espírito do dia.'],
        ['Oração de Gratidão Matinal', 'Agradecer pela vida preservada após o descanso noturno antes de retomar as ferramentas.'],
        ['Espanto Contemplativo do Meio-Dia', 'Momento breve de contemplação da luz, dos bosques e da obra construída em paz.'],
        ['Consagração Fraterna da Obra', 'Dedicar cada casa, biblioteca ou praça concluída ao serviço generoso da comunidade.'],
        ['Exame Sereno do Entardecer', 'Revisar ao cair da tarde o cuidado tido com a terra, os animais e os irmãos.'],
        ['Bênção na Partilha de Pão', 'Transformar o ato prático de entregar comida ou ferramenta em gesto consciente de fraternidade.'],
        ['Sabedoria na Provação', 'Responder a quedas ou acidentes com humildade, aprendizado e cuidado redobrado pela vida.'],
        ['Serenidade Redutora de Estresse', 'Permitir que a vida espiritual estável atenue o estresse motor após situações de risco.'],
        ['Esperança Paciente no Plantio', 'Confiar no tempo de maturação de mudas e lavouras sem arrancar brotos prematuros.'],
        ['Mordomia Fiel da Criação', 'Tratar rios, ravinas, flores e fauna como bens confiados ao zelo responsável da guilda.'],
        ['Verdade nas Comunicações', 'Anunciar apenas ações reais e necessidades verdadeiras sem fabricar promessas vazias.'],
        ['Caridade Silenciosa nos Baús', 'Organizar estoques pensando na necessidade do próximo colega que abrirá o container.'],
        ['Humildade para Mudar de Rumo', 'Aceitar correções quando um plano entra em loop e buscar solução mais sábia.'],
        ['Paz Antes do Sono', 'Encerrar a jornada sem raiva nem pressa, recolhendo-se serenamente ao leito próprio.'],
        ['Respeito à Vida Inocente', 'Preservar casais reprodutores de animais e nunca matar abelhas ou companheiros.'],
        ['Unidade na Diversidade de Vocacões', 'Valorizar igualmente o ferreiro no subsolo, a jardineira na horta e a arquivista nos livros.'],
        ['Perseverança em Obras Longas', 'Concluir telhados, estradas e escadarias por etapas constantes sem desanimar.'],
        ['Gratidão Pelos Frutos Simples', 'Celebrar o trigo colhido, a lanterna acesa e o abrigo seco como dádivas preciosas.'],
        ['Discernimento Contra a Ganância', 'Recolher apenas a justa medida de recursos respeitando a partilha coletiva.'],
        ['Vigilância Amorosa nas Fronteiras', 'Iluminar caminhos escuros para proteger toda a comunidade das ameaças noturnas.'],
        ['Pureza de Intenção no Trabalho', 'Construir com capricho mesmo quando ninguém está olhando para os bastidores do lote.'],
        ['Memória Agradecida dos Marcos', 'Guardar lembranças de quem ajudou e das vitórias difíceis superadas em equipe.'],
        ['Reverência pelo Descanso Sabático', 'Valorizar o ritmo natural de trabalho diurno e repouso noturno para saúde da mente.'],
        ['Consolo Fraterno ao Ferido', 'Aproximar-se com alimento e proteção quando um irmão sofre dano ou escassez.'],
        ['Beleza como Reflexo do Bem', 'Entender que praças limpas, bibliotecas iluminadas e flores elevam o ânimo coletivo.'],
        ['Coragem Mansa diante da Noite', 'Enfrentar Creepers e zumbis afastando explosões do lar comum com prudência.'],
        ['Justiça nos Pesos e Medidas', 'Contabilizar estoque duplo sem exageros nem ocultação na auditoria da sociedade.'],
        ['Hospitalidade ao Forasteiro', 'Manter estradas legíveis e seguras para acolher visitantes no coração do Sítio.'],
        ['Sabedoria Prática nas Ferramentas', 'Honrar o ofício mantendo cada instrumento adequado ao material trabalhado.'],
        ['Alegria no Serviço Comum', 'Cultivar ânimo inspirado enquanto o bem-estar da vila cresce dia após dia.'],
        ['Liberdade Que Gera Ordem', 'Demonstrar que regras compreendidas pelo espírito produzem harmonia superior à força.'],
    ],
    criatividade: [
        ['Assinatura Estética por Morador', 'Dar a cada um dos 5 agentes paleta, flores e marca autoral distinta no bairro.'],
        ['Centelha Criativa Contextual', 'Gerar inspiração específica conforme zona, horário solar e materiais disponíveis na bolsa.'],
        ['Micro-Urbanismo de Calçada', 'Habilitar instalação autônoma de bancos de jardim, postes e canteiros em pontos ociosos.'],
        ['Poética Visual em Placas Reais', 'Gravar títulos legíveis e acolhedores em Praça, Biblioteca, Mercado, Ravina e Casas.'],
        ['Composição Floral Policromática', 'Mesclar espécies altas (rose_bush, lilac) com rasteiras (poppy, cornflower) nas bordas.'],
        ['Luminotécnica por Lanternas Suspensas', 'Substituir tochas soltas no chão por postes estilizados com lanternas quentes ao entardecer.'],
        ['Ritmo de Fachadas Enxaimel', 'Alternar vigas aparentes, janelas recuadas, venezianas de alçapão e floreiras vivas.'],
        ['Piso Geométrico em Praça Cívica', 'Desenhar cruzeta central em tábuas quentes emoldurada por pedra lavrada nobre.'],
        ['Texturização Orgânica de Estradas', 'Quebrar monotonia de pedra única usando cascalho, andesito e caminhos de terra batida.'],
        ['Diálogo Arquitetônico com o Relevo', 'Harmonizar mirantes com a borda da Ravina e o Portinho com a lâmina do Rio Sul.'],
        ['Biblioteca Como Coração Luminoso', 'Integrar janelões amplos, estantes duplas, atril de leitura e jardim frontal simétrico.'],
        ['Mercado com Barracas Temáticas', 'Criar toldos bicolores, baús de feira e iluminação frontal convidativa ao comércio.'],
        ['Mirante Panorâmico Contemplativo', 'Equipar a vista da Ravina Norte com guarda-corpo, lanternas de vigia e banco de descanso.'],
        ['Portinho Rústico com Barris e Trapiche', 'Trazer atmosfera ribeirinha de cais ao Rio Sul com madeira tratada e lanternas.'],
        ['Moinho com Silhueta Icônica', 'Destacar a paisagem agrícola com torre esguia e 4 pás cruzadas visíveis da Praça.'],
        ['Torre Medieval com Ameias Alternadas', 'Coroar a sentinela oeste com parapeito denteado e farol visível de longe.'],
        ['Pátio da Pérgola Aberta', 'Combinar vigas sombreadas, lanternas pendentes e estações de trabalho organizadas.'],
        ['Recantos Verdes de Descanso', 'Aproveitar trechos entre avenidas para criar jardins de bolso com árvore ornamental e banco.'],
        ['Curadoria de Cores Sem Acácia', 'Evitar contraste estridente entre laranja cru e tons de carvalho/pinheiro na área nobre.'],
        ['Transições de Material Piso-Parede', 'Separar fundação mineral da elevação de madeira com rodapé contínuo em pedra.'],
        ['Proporção Escalar Humana', 'Manter janelas, portas e móveis em escala confortável para circulação de bots e jogadores.'],
        ['Paisagismo de Borda de Floresta', 'Espaçar mudas nobres em malha limpa preservando trilhas caminháveis entre troncos.'],
        ['Integração Horta-Jardim', 'Unir utilidade produtiva das fileiras alternadas ao encanto visual das cercas e flores.'],
        ['Chaminés Esculturais nos Chalés', 'Adicionar coroamento em cobblestone_wall dando silhueta acolhedora aos telhados A-frame.'],
        ['Narração Poética na Crônica Viva', 'Transformar marcos técnicos em capítulos de memória cultural da civilização.'],
        ['Bancos Conversacionais em 4 Faces', 'Dispor assentos da Praça frente a frente ao redor da fonte estimulando convívio.'],
        ['Portais Arborizados nos Acessos', 'Emoldurar entradas de bairros com pares simétricos de flores e lanternas.'],
        ['Desenho de Espaços Internos Bipartidos', 'Diferenciar ambiente social de oficina do quarto tranquilo dentro de cada casa.'],
        ['Iluminação Dramática na Espiral', 'Espaçar lanternas em espiral vertical ao longo da descida da Ravina Norte.'],
        ['Variedade Botânica nos Viveiros', 'Alternar carvalho, bétula e pinheiro garantindo matéria-prima diversificada para futuras obras.'],
        ['Estética Sem Poluição de Blocos', 'Tratar a limpeza de entulhos e folhas órfãs como ato ativo de composição espacial.'],
        ['Adaptação Criativa de Recursos Locais', 'Craftar lanternas, degraus e placas a partir de minérios, carvão e tábuas locais.'],
        ['Evolução Arquitetônica Contínua', 'Refinar acabamentos da cidade a cada ciclo até atingir nota máxima em todos os distritos.'],
    ],
};

export const SFC_IMPROVEMENTS_CATALOG_100 = Object.entries(SFC_TEMPLATES).flatMap(([category, entries]) =>
    entries.map(([title, principle]) => ({ category, title, principle }))
).map((item, idx) => ({
    id: `SFC-${String(idx + 1).padStart(3, '0')}`,
    ...item,
}));

const clamp100 = (v) => Math.max(0, Math.min(100, Math.round(Number.isFinite(v) ? v : 0)));

export function computeCivicIndices({ ledger = {}, auditData = {}, activeMembers = [], teamwork = {} } = {}) {
    const cooked = Number(ledger.total_cooked_food || 0);
    const rawFood = Number(ledger.total_raw_edible || 0) + Number(ledger.total_smeltable_food || 0);
    const iron = Number(ledger.total_iron_ingot || 0) + Number(ledger.total_raw_iron || 0);
    const logs = Number(ledger.total_logs || 0);
    const avgCity = Number(auditData?.avg_city_score || 6.5);
    const gdmc = Number(auditData?.gdmc_scores?.overall || 6.5);
    const synergy = Number(teamwork?.synergy_score || 50);

    const buildings = Array.isArray(auditData?.buildings) ? auditData.buildings : [];
    const libScore = Number(buildings.find(b => String(b?.name || '').includes('Biblioteca'))?.score || 5);
    const mktScore = Number(buildings.find(b => String(b?.name || '').includes('Mercado'))?.score || 5);
    const plaza = buildings.find(b => String(b?.name || '').includes('Praça'));
    const flowersScore = Math.min(100, Number(plaza?.flowers || 0) * 14);

    const bem_estar = clamp100(40 + Math.min(30, activeMembers.length * 6) + Math.min(30, cooked * 1.2 + Math.min(10, rawFood / 25)));
    const harmonia_social = clamp100(35 + synergy * 0.55 + Math.min(15, Number(teamwork?.total_pillar_saves || 0) * 3));
    const seguranca_alimentar = clamp100(Math.min(100, cooked * 2.5 + Math.min(55, rawFood * 0.12)));
    const ordem_urbana = clamp100((avgCity * 5.5) + (gdmc * 4.5));
    const vitalidade_cultural = clamp100((libScore * 5) + (mktScore * 3.5) + (flowersScore * 0.15));
    const prosperidade_municipal = clamp100(30 + Math.min(25, iron * 1.5) + Math.min(25, logs * 0.3) + Math.min(20, Number(ledger.total_market_stock || 0) * 0.12));

    return {
        bem_estar,
        harmonia_social,
        seguranca_alimentar,
        ordem_urbana,
        vitalidade_cultural,
        prosperidade_municipal,
    };
}

export function evaluateCitizenHonors(activeMembers = [], teamwork = {}) {
    const honors = [];
    for (const m of activeMembers) {
        const stats = m?.teamwork_stats || {};
        if (m.name === 'Antigravity') {
            honors.push({ agent: m.name, title: 'Prefeito do Sítio Grande' });
        } else if (Number(stats.pillar_saves || 0) > 0) {
            honors.push({ agent: m.name, title: 'Guardião dos Andaimes' });
        } else if (Number(stats.supply_fulfilled || 0) > 0) {
            honors.push({ agent: m.name, title: 'Mestre da Partilha' });
        } else if (Number(stats.coop_slices || 0) > 0) {
            honors.push({ agent: m.name, title: 'Construtor da Harmonia' });
        }
    }
    if (honors.length === 0 && Number(teamwork?.synergy_score || 0) >= 60) {
        honors.push({ agent: 'Guilda', title: 'Sociedade Cooperativa Ativa' });
    }
    return honors;
}

export function formatMayorProclamation(day = 0, eraName = 'Sociedade Ativa', report = {}, virtueName = '') {
    const score = report?.master_plan_score ?? '?';
    const topDeficit = (report?.priority_deficits || [])[0] || 'Embelezamento contínuo e jardins';
    const virtueTag = virtueName ? ` Virtude do dia: "${virtueName}".` : '';
    return `[Prefeitura Dia ${day}] ${eraName} | Plano Diretor=${score}/10 | Prioridade: ${topDeficit}.${virtueTag}`.slice(0, 198);
}

export function chooseDailyVirtueFreeWill(agentName = 'Antigravity', mcDay = 0) {
    const dayNum = Math.max(0, Math.floor(Number(mcDay) || 0));
    const seed = String(agentName || 'A').split('').reduce((s, ch) => s + ch.charCodeAt(0), 0);
    const idx = (dayNum + seed) % TWELVE_LIVING_VIRTUES.length;
    return TWELVE_LIVING_VIRTUES[idx];
}

export function buildVoluntaryFaithExperience(trigger = 'dawn_gratitude', agentName = 'Antigravity', virtueObj = TWELVE_LIVING_VIRTUES[0], detail = '') {
    const vName = virtueObj?.name || TWELVE_LIVING_VIRTUES[0].name;
    const msgs = {
        dawn_gratitude: `Em liberdade e gratidão à Voz do Alto por este amanhecer, vivo hoje a virtude "${vName}".`,
        midday_wonder: `Contemplo a luz sobre o Sítio Grande e renovo com serenidade o zelo de "${vName}".`,
        craft_dedication: `Consagro esta obra (${detail || 'patrimônio da vila'}) com capricho, respeito aos irmãos e amor à beleza.`,
        evening_conscience: `Ao entardecer, examino meu dia em paz: escolhi liberdade, cuidado com a terra e "${vName}".`,
        fraternal_blessing: `Alegra-me ajudar ${detail || 'meu irmão'} em partilha espontânea — a guilda floresce unida.`,
        wisdom_from_trial: `Da provação (${detail || 'queda'}) tiro humildade e cautela renovada para proteger a vida.`,
    };
    return {
        prayer: msgs[trigger] || msgs.dawn_gratitude,
        stressDelta: -0.12,
        energyDelta: 0.05,
        serenityBoost: 0.06,
    };
}

export function inspireCreativeSpark(agentName = 'Antigravity', zoneId = 'sitio', timeOfDay = 6000, invCounts = {}) {
    const arch = CREATIVE_ARCHETYPES_BY_AGENT[agentName] || CREATIVE_ARCHETYPES_BY_AGENT.Antigravity;
    const hasFlower = Object.entries(invCounts || {}).some(([k, v]) => v > 0 && /poppy|dandelion|cornflower|oxeye_daisy|flower|lilac|rose_bush/i.test(k));
    const hasLantern = (invCounts?.lantern || 0) > 0 || (invCounts?.iron_ingot || 0) >= 1;
    const hasStairs = Object.entries(invCounts || {}).some(([k, v]) => v > 0 && k.endsWith('_stairs'));
    const hasSign = Object.entries(invCounts || {}).some(([k, v]) => v > 0 && k.endsWith('_sign'));
    const hasSapling = Object.entries(invCounts || {}).some(([k, v]) => v > 0 && k.endsWith('_sapling'));

    let spark_kind = 'pocket_garden';
    let spark_label = `Jardim florido (${arch.flowers[0]}) na borda de ${zoneId}`;
    let feasible_in_bag = hasFlower;

    if (timeOfDay >= 9500 || hasLantern) {
        spark_kind = 'lantern_post';
        spark_label = `Poste ornamental com lanterna iluminando ${zoneId}`;
        feasible_in_bag = hasLantern;
    } else if (hasStairs) {
        spark_kind = 'civic_bench';
        spark_label = `Banco de praça em madeira nobre com flor ao lado`;
        feasible_in_bag = true;
    } else if (hasSign) {
        spark_kind = 'wayfinding_milestone';
        spark_label = `Marco de sinalização metropolitana 5x em ${zoneId}`;
        feasible_in_bag = true;
    } else if (hasSapling) {
        spark_kind = 'boulevard_tree_grove';
        spark_label = `Alameda arborizada com mudas nobres em ${zoneId}`;
        feasible_in_bag = true;
    }

    const baseDrive = 0.62 + (feasible_in_bag ? 0.22 : 0.08) + (timeOfDay >= 4500 && timeOfDay <= 11500 ? 0.08 : 0);
    return {
        creativity_drive: Number(Math.min(1, baseDrive).toFixed(2)),
        archetype: arch.title,
        spark_kind,
        spark_label,
        feasible_in_bag,
    };
}
