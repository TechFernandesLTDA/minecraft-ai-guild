/**
 * Viniccius13 & DaviGamer Codex v99.0 — Códice das 55 Boas Práticas (VD-01..VD-55)
 * e dos 10 Refatoramentos Gigantes (MR-01..MR-10).
 *
 * Módulo FOLHA puro (ZERO imports de outros módulos de `src/agent/` ou `library/`),
 * garantindo ausência total de ciclos ESM.
 *
 * Referências de jogo Survival brasileiro:
 *   - Viniccius13 ("Em Busca da Casa Automática" — EBCA): engenharia lógica, planejamento pré-obra,
 *     sala de baús categorizada, super-smelter/fornalhas em paralelo, irrigação embutida, iluminação
 *     anti-spawn, simetria funcional e zero retrabalho.
 *   - DaviGamer ("CraftGames"): zoneamento temático, terraplanagem com muros de arrimo, fachadas 3D
 *     com profundidade, paletas coesas de 3–4 blocos, estradas texturizadas em curvas de nível,
 *     iluminação orgânica com postes/lanternas, interiores mobiliados e farms camufladas em arquitetura.
 */

export const TEN_GIANT_REFACTORINGS_V99 = Object.freeze([
    Object.freeze({
        id: 'MR-01',
        title: 'Códice & Motor Doutrinário Viniccius13 + DaviGamer',
        schoolFocus: 'Dupla_EBCA',
        modules: Object.freeze(['viniccius_davi_codex.js', 'docs/CODEX_VINICCIUS13_DAVIGAMER_50_PRATICAS.md']),
        practiceIds: Object.freeze(['VD-01', 'VD-02', 'VD-03', 'VD-04', 'VD-05', 'VD-06']),
        goal: 'Unificar 55 práticas concretas de players veteranos como fonte única de verdade sem ciclos ESM.',
    }),
    Object.freeze({
        id: 'MR-02',
        title: 'Inteligência Geotécnica, Terraplanagem Orgânica & Muros de Arrimo',
        schoolFocus: 'DaviGamer',
        modules: Object.freeze(['library/world.js']),
        practiceIds: Object.freeze(['VD-07', 'VD-08', 'VD-09', 'VD-10', 'VD-11']),
        goal: 'Planejar platôs, muros de arrimo escalonados, pilotis em declives e malha matemática anti-spawn.',
    }),
    Object.freeze({
        id: 'MR-03',
        title: 'Arquitetura Anti-Caixote com Profundidade 3D, Saia de Fundação & Reforma Atômica',
        schoolFocus: 'DaviGamer',
        modules: Object.freeze(['library/skills.js']),
        practiceIds: Object.freeze(['VD-12', 'VD-13', 'VD-14', 'VD-15', 'VD-16', 'VD-17']),
        goal: 'Eliminar caixas cinzas/terra, selar fundações até solo firme e reforçar pilares, beirais, venezianas e interiores.',
    }),
    Object.freeze({
        id: 'MR-04',
        title: 'Estradas Orgânicas em Curvas de Nível, Texturização Gradiente, Pontes & Postes',
        schoolFocus: 'DaviGamer',
        modules: Object.freeze(['library/skills.js']),
        practiceIds: Object.freeze(['VD-18', 'VD-19', 'VD-20', 'VD-21', 'VD-22', 'VD-23']),
        goal: 'Selar subleito, acompanhar relevo ±1, instalar guarda-corpos em quedas e postes de lanterna a cada 10m.',
    }),
    Object.freeze({
        id: 'MR-05',
        title: 'Sala de Baús Inteligente Estilo Viniccius13 & Fim do Loop Vazio',
        schoolFocus: 'Viniccius13',
        modules: Object.freeze(['library/skills.js', 'decision_engine.js']),
        practiceIds: Object.freeze(['VD-24', 'VD-25', 'VD-26', 'VD-27', 'VD-28', 'VD-29']),
        goal: 'Triar itens nos 5 Baús Duplos por categoria e pular viagens perdidas quando o Kit Padrão já está limpo.',
    }),
    Object.freeze({
        id: 'MR-06',
        title: 'Estruturas Engenhosas, Fornalhas em Paralelo & Farms Camufladas',
        schoolFocus: 'Viniccius13',
        modules: Object.freeze(['library/skills.js']),
        practiceIds: Object.freeze(['VD-30', 'VD-31', 'VD-32', 'VD-33', 'VD-34']),
        goal: 'Priorizar ferro/comida/vidro/carvão em lotes, cobrir água irrigadora da horta e manter silvicultura modular.',
    }),
    Object.freeze({
        id: 'MR-07',
        title: 'Limpeza Cirúrgica, Anti-Entropia, Gramado Puro & Desmonte LIFO',
        schoolFocus: 'Dupla_EBCA',
        modules: Object.freeze(['library/skills.js']),
        practiceIds: Object.freeze(['VD-35', 'VD-36', 'VD-37', 'VD-38', 'VD-39', 'VD-40']),
        goal: 'Curar crateras com topo de terra/grama, recolher bancadas/fornalhas órfãs e podar spam de tochas.',
    }),
    Object.freeze({
        id: 'MR-08',
        title: 'Cérebro Bicameral Mente de Player & Foco Dinâmico da Sociedade',
        schoolFocus: 'Viniccius13',
        modules: Object.freeze(['bicameral_brain.js', 'society_engine.js', 'urban_master_plan.js']),
        practiceIds: Object.freeze(['VD-41', 'VD-42', 'VD-43', 'VD-44', 'VD-45']),
        goal: 'Injetar diretriz Viniccius13+DaviGamer, priorizar madeira/ferro críticos e destravar Casa Vega.',
    }),
    Object.freeze({
        id: 'MR-09',
        title: 'Disciplina Começar-e-Terminar, Guardas Anti-Caixote & Perfis v5.0',
        schoolFocus: 'Dupla_EBCA',
        modules: Object.freeze(['decision_engine.js', 'city_backlog.js', 'profiles/guild/*.json']),
        practiceIds: Object.freeze(['VD-46', 'VD-47', 'VD-48', 'VD-49', 'VD-50']),
        goal: 'Redirecionar depósito redundante, vetar paredes de cobble/terra/acácia e alinhar os 6 perfis.',
    }),
    Object.freeze({
        id: 'MR-10',
        title: 'Auditoria Arquitetônica 3D Raio-X v10.0 & Contrato de Testes',
        schoolFocus: 'Viniccius13',
        modules: Object.freeze(['orchestrator/city_architect_audit.py', 'tests/test_v2_mind_society.mjs']),
        practiceIds: Object.freeze(['VD-51', 'VD-52', 'VD-53', 'VD-54', 'VD-55']),
        goal: 'Medir fundações seladas, profundidade 3D, spam de tochas e padrão Viniccius13/DaviGamer em testes.',
    }),
]);

export const VINICCIUS13_DAVIGAMER_55_PRACTICES = Object.freeze([
    // MR-01 (6 práticas: 2 Dupla_EBCA, 2 Viniccius13, 2 DaviGamer)
    Object.freeze({ id: 'VD-01', school: 'Dupla_EBCA', refactoringId: 'MR-01', domain: 'planejamento', title: 'Planejamento Antes da Picareta', rule: 'Avaliar terreno, cota da porta, rota e kit mínimo de materiais antes de iniciar qualquer obra.', antiPattern: 'Começar a quebrar ou empilhar blocos às cegas no meio do mato.' }),
    Object.freeze({ id: 'VD-02', school: 'DaviGamer', refactoringId: 'MR-01', domain: 'zoneamento', title: 'Zoneamento Temático Legível', rule: 'Separar Distrito Residencial, Praça Cívica, Mercado, Bosques, Horta, Ravina e Mina Externa (-115,64,165).', antiPattern: 'Misturar mina aberta, casa e lixo no mesmo quintal.' }),
    Object.freeze({ id: 'VD-03', school: 'Viniccius13', refactoringId: 'MR-01', domain: 'padronizacao', title: 'Padronização Modular & Simetria Funcional', rule: 'Adotar medidas ímpares (7x7, 9x9, 13x9, vias de 5m) para centralizar portas, cumeeiras, fontes e postes.', antiPattern: 'Construções desalinhadas com porta torta ou telhado assimétrico.' }),
    Object.freeze({ id: 'VD-04', school: 'DaviGamer', refactoringId: 'MR-01', domain: 'estetica', title: 'Regra da Paleta Coesa de 4 Camadas', rule: 'Combinar fundação pesada (pedra), pilares estruturais (tora), vedação clara (tábua nobre) e cobertura contrastante (escada/laje).', antiPattern: 'Usar 1 único bloco cinza ou misturar 5 madeiras incompatíveis.' }),
    Object.freeze({ id: 'VD-05', school: 'Viniccius13', refactoringId: 'MR-01', domain: 'logistica', title: 'Kit Padrão de Sobrevivência na Hotbar', rule: 'Manter kit enxuto com ferramentas, escudo, balde, comida assada (8+), tochas (16+), blocos de apoio (24) e tábuas (16).', antiPattern: 'Andar com mochila cheia de lixo ou sem blocos/comida em obras.' }),
    Object.freeze({ id: 'VD-06', school: 'Dupla_EBCA', refactoringId: 'MR-01', domain: 'arquitetura', title: 'Utilidade + Beleza Caminham Juntas', rule: 'Toda estrutura técnica (mina, fornalhas, horta, depósito) recebe moldura arquitetônica limpa e sinalizada.', antiPattern: 'Deixar mecanismos ou depósitos crus jogados no gramado.' }),

    // MR-02 (5 práticas: 3 DaviGamer, 2 Viniccius13)
    Object.freeze({ id: 'VD-07', school: 'DaviGamer', refactoringId: 'MR-02', domain: 'terraplanagem', title: 'Platô Suave vs. Terraço Escalonado', rule: 'Usar saia de pedra em variância <=2, muro de arrimo escalonado em 3..5 e pilotis de tora em declives >=6.', antiPattern: 'Deixar cantos de casas flutuando no ar em terrenos inclinados.' }),
    Object.freeze({ id: 'VD-08', school: 'Viniccius13', refactoringId: 'MR-02', domain: 'terraplanagem', title: 'Balanço Corte-e-Aterro', rule: 'Reaproveitar imediatamente terra/pedra do nivelamento para selar cavidades y-1..y-3 sob pisos e calçadas.', antiPattern: 'Deixar buracos ocos embaixo do piso enquanto descarta terra.' }),
    Object.freeze({ id: 'VD-09', school: 'DaviGamer', refactoringId: 'MR-02', domain: 'paisagismo', title: 'Transição Natural de Encostas', rule: 'Suavizar bordas de cortes com degraus ±1 ou muretas de pedra/madeira integradas ao relevo.', antiPattern: 'Criar paredões verticais retos de terra cortada ao lado das casas.' }),
    Object.freeze({ id: 'VD-10', school: 'DaviGamer', refactoringId: 'MR-02', domain: 'paisagismo', title: 'Recuo Hidráulico & Preservação Arbórea', rule: 'Respeitar margens de rios/lagos (>=2m ou passarela) e preservar árvores nativas fora da projeção exata da obra.', antiPattern: 'Aterrar margens ou derrubar bosques inteiros sem necessidade.' }),
    Object.freeze({ id: 'VD-11', school: 'Viniccius13', refactoringId: 'MR-02', domain: 'iluminacao', title: 'Malha Matemática Anti-Spawn sem Poluição', rule: 'Manter espaçamento Manhattan de luzes entre 8 e 11m (evitando spam <6m e zonas escuras >12m).', antiPattern: 'Cobrir o gramado de tochas coladas ou deixar cantos escuros para Creepers.' }),

    // MR-03 (6 práticas: 5 DaviGamer, 1 Viniccius13)
    Object.freeze({ id: 'VD-12', school: 'DaviGamer', refactoringId: 'MR-03', domain: 'arquitetura', title: 'Fuga Absoluta da Caixa Cinza/Terra', rule: 'Trocar paredes dy>=1 de cobblestone, dirt ou acácia de forma atômica 1-por-1 por tábuas nobres travadas.', antiPattern: 'Moradias cinzas de pedregulho ou caixas de terra e acácia.' }),
    Object.freeze({ id: 'VD-13', school: 'DaviGamer', refactoringId: 'MR-03', domain: 'arquitetura', title: 'Pilares de Tora Marcados & Rodapé de Pedra', rule: 'Garantir 4 cantos inteiriços em *_log (12/12), rodapé dy=0 de pedra e contrafortes externos para relevo 3D.', antiPattern: 'Paredes completamente chapadas sem moldura nem base de pedra.' }),
    Object.freeze({ id: 'VD-14', school: 'Viniccius13', refactoringId: 'MR-03', domain: 'estrutural', title: 'Saia de Fundação Contínua até Solo Firme', rule: 'Estender alicerce perimetral e pilares em y-1..y-4 até encontrar bloco sólido natural sob encostas.', antiPattern: 'Fundação apoiada apenas em 1 canto ou sobre ar.' }),
    Object.freeze({ id: 'VD-15', school: 'DaviGamer', refactoringId: 'MR-03', domain: 'telhados', title: 'Telhado A-Frame com Beiral, Empena & Chaminé', rule: 'Construir águas inclinadas com escadas orientadas, beiral saliente, cumeeira em laje anti-spawn e chaminé limpa.', antiPattern: 'Teto plano de tábua/pedregulho com buracos e mobs em cima.' }),
    Object.freeze({ id: 'VD-16', school: 'DaviGamer', refactoringId: 'MR-03', domain: 'fachada', title: 'Venezianas, Jardineiras & Varanda de Entrada', rule: 'Instalar janelas de vidro, venezianas de alçapão (*_trapdoor), floreira externa e varanda frontal acolhedora.', antiPattern: 'Janelas vazadas sem vidro ou fachadas sem detalhe.' }),
    Object.freeze({ id: 'VD-17', school: 'DaviGamer', refactoringId: 'MR-03', domain: 'interiores', title: 'Interior Funcional & Aconchegante em 2 Cômodos', rule: 'Separar Sala/Oficina (bancada, fornalha, mesa e cadeira) do Quarto Privado (cama, baú, lanterna) por arco interno.', antiPattern: 'Casa vazia com blocos soltos no chão sem setorização.' }),

    // MR-04 (6 práticas: 4 DaviGamer, 2 Viniccius13)
    Object.freeze({ id: 'VD-18', school: 'DaviGamer', refactoringId: 'MR-04', domain: 'vias', title: 'Pavimentação Texturizada Vivida', rule: 'Mesclar stone_bricks, andesite e cobblestone na espinha; coarse_dirt e gravel nas faixas; meio-fio definido.', antiPattern: 'Estradas monocromáticas artificiais de bloco único.' }),
    Object.freeze({ id: 'VD-19', school: 'DaviGamer', refactoringId: 'MR-04', domain: 'vias', title: 'Curva de Nível ±1 com Escadas e Lajes', rule: 'Fazer vias subirem e descerem colinas suavemente (±1), jamais furando túneis cegos sob montanhas.', antiPattern: 'Atravessar montanhas com túneis escuros retos ou degraus abruptos.' }),
    Object.freeze({ id: 'VD-20', school: 'Viniccius13', refactoringId: 'MR-04', domain: 'vias', title: 'Leito Viário Selado Anti-Cratera', rule: 'Verificar e selar vazios rasos em colY-1 sob toda fatia pavimentada para evitar ruas ocas.', antiPattern: 'Calçadas finas flutuando sobre buracos ou cavernas.' }),
    Object.freeze({ id: 'VD-21', school: 'DaviGamer', refactoringId: 'MR-04', domain: 'seguranca_viaria', title: 'Guarda-Corpos & Pontes Rústicas em Vales', rule: 'Instalar cercas ou muretas laterais em pontes ou quando houver queda lateral >=3 blocos.', antiPattern: 'Estradas estreitas à beira de penhascos sem proteção.' }),
    Object.freeze({ id: 'VD-22', school: 'DaviGamer', refactoringId: 'MR-04', domain: 'iluminacao', title: 'Postes de Lanterna Integrados a Cada 10m', rule: 'Posicionar postes (cerca + lanterna/tocha) na borda da via a cada 10 passos onde não houver luz próxima.', antiPattern: 'Tochas fincadas no meio da rua atrapalhando passagem e estética.' }),
    Object.freeze({ id: 'VD-23', school: 'Viniccius13', refactoringId: 'MR-04', domain: 'logistica', title: 'Logística Bidirecional sem Colisão', rule: 'Coordenar frentes opostas ou vias distintas via lease para conectar portas das casas e Mina Externa.', antiPattern: 'Dois jogadores refazendo o mesmo trecho de estrada juntos.' }),

    // MR-05 (6 práticas: 6 Viniccius13)
    Object.freeze({ id: 'VD-24', school: 'Viniccius13', refactoringId: 'MR-05', domain: 'armazenamento', title: 'Triagem Estrita por Categoria nos 5 Baús Duplos', rule: 'Rotear excedentes primeiro para a estação canônica da categoria dominante (Minérios, Arsenal, Alimentos, Construção).', antiPattern: 'Jogar tudo misturado no primeiro baú que encontrar.' }),
    Object.freeze({ id: 'VD-25', school: 'Viniccius13', refactoringId: 'MR-05', domain: 'armazenamento', title: 'Zero Viagem Perdida ao Depósito', rule: 'Calcular excedente antes de caminhar; com Kit Padrão limpo e >=4 slots livres, pular depósito por 3 min.', antiPattern: 'Ir ao baú repetidamente para depositar 0 itens (ZERO_WORK_DONE).' }),
    Object.freeze({ id: 'VD-26', school: 'Viniccius13', refactoringId: 'MR-05', domain: 'armazenamento', title: 'Consolidação de Pilhas & Descarte Seletivo', rule: 'Descartar lixo real (rotten_flesh, poisonous_potato, spider_eye) preservando sementes/mudas até o teto.', antiPattern: 'Lotar baús comunitários com carne podre e ervas inúteis.' }),
    Object.freeze({ id: 'VD-27', school: 'Viniccius13', refactoringId: 'MR-05', domain: 'armazenamento', title: 'Proteção de Materiais de Obra Ativa', rule: 'Nunca devolver ao baú blocos reservados pelo WorkOrderLock ativo (exceto emergência <=1 slot livre).', antiPattern: 'Pegar madeira para a casa, depositar tudo de volta e repetir.' }),
    Object.freeze({ id: 'VD-28', school: 'Viniccius13', refactoringId: 'MR-05', domain: 'logistica', title: 'Retirada Inteligente Multi-Baú Pré-Obra', rule: 'Consultar snapshots dos baús e reservar 3 iron_ingot prioritários para o balde d’água da fonte da Praça.', antiPattern: 'Gastar os últimos ferros em itens secundários e travar a Praça.' }),
    Object.freeze({ id: 'VD-29', school: 'Viniccius13', refactoringId: 'MR-05', domain: 'armazenamento', title: 'Padronização de Fechaduras & Baús Duplos 54 Slots', rule: 'Alinhar facing idêntico entre metades adjacentes e manter bloco acima livre para abertura rápida.', antiPattern: 'Baús solteiros desalinhados ou bloqueados por teto sólido.' }),

    // MR-06 (5 práticas: 4 Viniccius13, 1 DaviGamer)
    Object.freeze({ id: 'VD-30', school: 'Viniccius13', refactoringId: 'MR-06', domain: 'industria', title: 'Array de Fornalhas / Super-Smelter Survival', rule: 'Priorizar fila crítica (raw_iron > comida > sand->glass > log->charcoal) usando fornalhas próximas em paralelo.', antiPattern: 'Deixar minérios e areia parados enquanto falta ferro, vidro ou pão.' }),
    Object.freeze({ id: 'VD-31', school: 'Viniccius13', refactoringId: 'MR-06', domain: 'agricultura', title: 'Irrigação Embutida Anti-Queda (Water-Cover)', rule: 'Cobrir o bloco central de água da horta com laje ou alçapão para impedir quedas e perda de sementes.', antiPattern: 'Fosso aberto de água no meio da plantação pisoteando cultivos.' }),
    Object.freeze({ id: 'VD-32', school: 'DaviGamer', refactoringId: 'MR-06', domain: 'farms', title: 'Camuflagem Rústica de Farms', rule: 'Emoldurar horta e bosques com cercas nobres, composteira/barril e postes de luz nos cantos.', antiPattern: 'Fazenda industrial feia sem cerca nem acabamento.' }),
    Object.freeze({ id: 'VD-33', school: 'Viniccius13', refactoringId: 'MR-06', domain: 'silvicultura', title: 'Silvicultura Modular em Grade >=5m com Bone Meal', rule: 'Plantar mudas nobres espaçadas em grade nos Bosques Leste/Oeste e acelerar com bone_meal quando faltar madeira.', antiPattern: 'Colher árvores sem replantar até zerar o estoque da vila.' }),
    Object.freeze({ id: 'VD-34', school: 'Viniccius13', refactoringId: 'MR-06', domain: 'silvicultura', title: 'Colheita Integral de Tronco + Poda de Copa', rule: 'Remover o tronco inteiro e liberar folhas órfãs para maximizar queda de mudas e maçãs.', antiPattern: 'Deixar tocos ou copas inteiras suspensas no ar.' }),

    // MR-07 (6 práticas: 2 DaviGamer, 2 Viniccius13, 2 Dupla_EBCA)
    Object.freeze({ id: 'VD-35', school: 'DaviGamer', refactoringId: 'MR-07', domain: 'limpeza', title: 'Cura de Crateras com Topo Natural dirt/grass', rule: 'Encher o fundo (y=62) com pedra/terra e finalizar sempre o topo (y=63) com dirt para a grama crescer verde.', antiPattern: 'Tampar cratera de Creeper no gramado com cobblestone cinza.' }),
    Object.freeze({ id: 'VD-36', school: 'DaviGamer', refactoringId: 'MR-07', domain: 'iluminacao', title: 'Despoluição Visual de Tochas Soltas', rule: 'Remover tochas extras no chão quando já houver outra luz a <=7m Manhattan, preservando lanternas.', antiPattern: 'Tapete de dezenas de tochas lado a lado no mesmo gramado.' }),
    Object.freeze({ id: 'VD-37', school: 'Viniccius13', refactoringId: 'MR-07', domain: 'limpeza', title: 'Zero Bancadas/Fornalhas Órfãs pelo Mapa', rule: 'Recolher crafting_table e furnace abandonadas em ruas ou gramados fora de oficinas oficiais.', antiPattern: 'Deixar bancadas espalhadas por onde passou.' }),
    Object.freeze({ id: 'VD-38', school: 'Viniccius13', refactoringId: 'MR-07', domain: 'seguranca', title: 'Regra LIFO Estrita de Andaimes em try/finally', rule: 'Registrar cada bloco de subida e desmontar de cima para baixo ao finalizar ou interromper.', antiPattern: 'Esquecer torres 1x1 de terra/pedra pelo cenário.' }),
    Object.freeze({ id: 'VD-39', school: 'Dupla_EBCA', refactoringId: 'MR-07', domain: 'paisagismo', title: 'Proteção Paisagística da Ravina Norte', rule: 'Remover apenas blocos artificiais/flutuantes em scan local assíncrono, preservando rocha natural e Escadaria Silo.', antiPattern: 'Deixar entulho flutuando ou destruir a parede natural da ravina.' }),
    Object.freeze({ id: 'VD-40', school: 'Dupla_EBCA', refactoringId: 'MR-07', domain: 'geotecnica', title: 'Vedação Geotécnica de Túneis de Rato', rule: 'Selar galerias 1x1/1x2 rasas sob o Sítio Grande usando blocos naturais compatíveis com os vizinhos.', antiPattern: 'Minerar por baixo da base deixando o solo oco como queijo suíço.' }),

    // MR-08 (5 práticas: 3 Viniccius13, 2 DaviGamer)
    Object.freeze({ id: 'VD-41', school: 'Viniccius13', refactoringId: 'MR-08', domain: 'cognicao', title: 'Hemisfério Racional Técnico-Logístico', rule: 'Validar madeira, ferro, comida, slots e ferramentas antes de despachar execução de obra.', antiPattern: 'Mandar cidadão construir casa sem tábuas nem toras.' }),
    Object.freeze({ id: 'VD-42', school: 'DaviGamer', refactoringId: 'MR-08', domain: 'cognicao', title: 'Hemisfério Criativo Arquitetônico-Paisagístico', rule: 'Injetar intenção estética (relevo 3D, beiral, flores, curvas de nível) na síntese bicameral.', antiPattern: 'Decisões puramente mecânicas sem cuidado com harmonia visual.' }),
    Object.freeze({ id: 'VD-43', school: 'Viniccius13', refactoringId: 'MR-08', domain: 'economia', title: 'Resposta Imediata a madeira_baixa e ferro_insuficiente', rule: 'Priorizar bosques quando total_logs<16 e Mina Externa quando total_iron_ingot<3.', antiPattern: 'Insistir em construir telhado ou fonte sem matéria-prima básica.' }),
    Object.freeze({ id: 'VD-44', school: 'DaviGamer', refactoringId: 'MR-08', domain: 'urbanismo', title: 'Equilíbrio Casa Vega + Curadoria de Topografia', rule: 'Ler chaves reais de auditoria e alternar foco de Vega para concluir Casa Vega (>=8.5/10) com madeira disponível.', antiPattern: 'Travar paisagista eternamente em cavidades naturais profundas.' }),
    Object.freeze({ id: 'VD-45', school: 'Viniccius13', refactoringId: 'MR-08', domain: 'logistica', title: 'Supressão Inteligente de Depósito Sem Excedente', rule: 'Respeitar cooldown _noDepositNeededUntil nos briefs e ordens quando a mochila já estiver limpa.', antiPattern: 'Gerar ordem de depósito a cada turno sem ter sobras.' }),

    // MR-09 (5 práticas: 2 Viniccius13, 2 DaviGamer, 1 Dupla_EBCA)
    Object.freeze({ id: 'VD-46', school: 'Viniccius13', refactoringId: 'MR-09', domain: 'execucao', title: 'Foco Inabalável até o Checkpoint da Obra', rule: 'Com WorkOrderLock ativo e materiais em mãos, concluir a etapa atual antes de trocar de projeto.', antiPattern: 'Começar 5 obras ao mesmo tempo e não acabar nenhuma.' }),
    Object.freeze({ id: 'VD-47', school: 'DaviGamer', refactoringId: 'MR-09', domain: 'arquitetura', title: 'Guarda Anti-Caixa de Pedregulho/Terra em Fachadas', rule: 'Bloquear colocação manual de cobblestone/dirt/acácia nas paredes superiores das 6 casas oficiais.', antiPattern: 'Remendar janela ou parede residencial com terra ou pedregulho.' }),
    Object.freeze({ id: 'VD-48', school: 'Viniccius13', refactoringId: 'MR-09', domain: 'logistica', title: 'Redirecionamento Limpo de Depósito Redundante', rule: 'Converter !organizeAndDeposit redundante em tarefa produtiva do papel durante cooldown limpo.', antiPattern: 'Entrar em loop de bloqueio do DecisionGuard no depósito.' }),
    Object.freeze({ id: 'VD-49', school: 'DaviGamer', refactoringId: 'MR-09', domain: 'ferramentas', title: 'Regra da Ferramenta Correta & Upgrade Contínuo', rule: 'Equipar picareta/machado/pá/enxada/espada conforme o alvo e descartar tiers inferiores após upgrade.', antiPattern: 'Quebrar pedra na mão ou acumular 4 picaretas de madeira.' }),
    Object.freeze({ id: 'VD-50', school: 'Dupla_EBCA', refactoringId: 'MR-09', domain: 'identidade', title: 'Identidade Viva de Player nos 6 Perfis da Guilda', rule: 'Alinhar os 6 perfis (GUILD PROTOCOL v5.0) às práticas de player veterano sem perder fé, ética e sonhos.', antiPattern: 'Perfis genéricos desconectados da especialidade de cada cidadão.' }),

    // MR-10 (5 práticas: 2 Viniccius13, 2 DaviGamer, 1 Dupla_EBCA)
    Object.freeze({ id: 'VD-51', school: 'DaviGamer', refactoringId: 'MR-10', domain: 'auditoria', title: 'Auditoria de Saia de Fundação & Zero Bordas Flutuantes', rule: 'Medir foundation_gaps em y=63 no perímetro das 6 casas e reportar selagem real.', antiPattern: 'Dar nota alta para casa apoiada sobre buraco.' }),
    Object.freeze({ id: 'VD-52', school: 'DaviGamer', refactoringId: 'MR-10', domain: 'auditoria', title: 'Auditoria de Coerência de Paleta & Profundidade 3D', rule: 'Expor player_craft_metrics com foundation_sealed, has_3d_pillars e palette_clean por residência.', antiPattern: 'Avaliar estética apenas por contagem bruta de blocos.' }),
    Object.freeze({ id: 'VD-53', school: 'Viniccius13', refactoringId: 'MR-10', domain: 'auditoria', title: 'Auditoria de Clusters de Spam de Tochas', rule: 'Contabilizar torch_spam_clusters (tochas de chão <=3m entre si fora de interiores).', antiPattern: 'Ignorar poluição luminosa no gramado da vila.' }),
    Object.freeze({ id: 'VD-54', school: 'Viniccius13', refactoringId: 'MR-10', domain: 'auditoria', title: 'Índice Integrado Viniccius13 & DaviGamer', rule: 'Publicar viniccius_davi_standard no relatório 3D consolidando fundações, spam de tochas e cobertura.', antiPattern: 'Evoluir agentes sem métrica objetiva de qualidade.' }),
    Object.freeze({ id: 'VD-55', school: 'Dupla_EBCA', refactoringId: 'MR-10', domain: 'qualidade', title: 'Contrato Testado 100% Automatizado', rule: 'Garantir em testes unitários as 55 práticas, os 10 refatoramentos e todas as invariantes sociais.', antiPattern: 'Refatorar regras críticas sem validação automatizada.' }),
]);

export const UGLY_UPPER_WALL_BLOCKS = new Set([
    'cobblestone',
    'cobbled_deepslate',
    'dirt',
    'coarse_dirt',
    'gravel',
    'netherrack',
    'acacia_planks',
]);

export const DAVIGAMER_HOUSE_PALETTES = Object.freeze({
    antigravity: Object.freeze({
        wood: 'oak', foundation: 'stone_bricks', pillar: 'oak_log', wall: 'oak_planks',
        roofStair: 'spruce_stairs', roofSlab: 'spruce_slab', trim: 'polished_andesite', accentFlower: 'cornflower',
    }),
    iris: Object.freeze({
        wood: 'birch', foundation: 'stone_bricks', pillar: 'oak_log', wall: 'birch_planks',
        roofStair: 'oak_stairs', roofSlab: 'oak_slab', trim: 'stone_bricks', accentFlower: 'allium',
    }),
    orion: Object.freeze({
        wood: 'spruce', foundation: 'cobblestone', pillar: 'spruce_log', wall: 'spruce_planks',
        roofStair: 'oak_stairs', roofSlab: 'oak_slab', trim: 'stone_bricks', accentFlower: 'dandelion',
    }),
    flora: Object.freeze({
        wood: 'oak', foundation: 'stone_bricks', pillar: 'birch_log', wall: 'oak_planks',
        roofStair: 'oak_stairs', roofSlab: 'oak_slab', trim: 'cobblestone', accentFlower: 'poppy',
    }),
    atlas: Object.freeze({
        wood: 'spruce', foundation: 'stone_bricks', pillar: 'spruce_log', wall: 'spruce_planks',
        roofStair: 'cobblestone_stairs', roofSlab: 'stone_brick_slab', trim: 'polished_andesite', accentFlower: 'oxeye_daisy',
    }),
    vega: Object.freeze({
        wood: 'oak', foundation: 'stone_bricks', pillar: 'oak_log', wall: 'oak_planks',
        roofStair: 'spruce_stairs', roofSlab: 'spruce_slab', trim: 'polished_andesite', accentFlower: 'blue_orchid',
    }),
});

export const VINICCIUS13_PLAYER_STARTER_KIT = Object.freeze({
    cookedFoodMin: 8,
    torchesMin: 16,
    planksKeep: 16,
    cobbleKeep: 24,
    dirtKeep: 16,
    sticksKeep: 8,
    coalKeep: 8,
});

const JUNK_DROP_ITEMS = new Set(['rotten_flesh', 'poisonous_potato', 'spider_eye', 'dead_bush']);
const ESSENTIAL_GEAR_SUFFIXES = [
    '_pickaxe', '_axe', '_shovel', '_hoe', '_sword',
    '_helmet', '_chestplate', '_leggings', '_boots',
    'shield', '_bed', 'water_bucket', 'bucket',
];
const ACTIVE_BUILD_EXACT = new Set([
    'stone_bricks', 'polished_andesite', 'glass', 'glass_pane', 'lantern', 'bookshelf', 'chiseled_bookshelf', 'dirt', 'cobblestone', 'torch',
]);
const ACTIVE_BUILD_SUFFIXES = ['_planks', '_stairs', '_slab', '_fence', '_wall', '_log', '_door', '_trapdoor', '_sign', '_sapling'];

/**
 * Avalia se a mochila do jogador tem lixo ou excedente real que justifique ir à Sala de Baús (VD-25).
 * @param {Array<{name?: string, count?: number}>} items
 * @param {boolean} hasActiveBuildOrder
 */
export function computeInventorySurplusSummary(items = [], hasActiveBuildOrder = false) {
    const list = Array.isArray(items) ? items : [];
    const occupiedSlots = list.filter((it) => it && Number(it.count || 0) > 0).length;
    const isEssential = (n) => ESSENTIAL_GEAR_SUFFIXES.some((s) => n === s || n.endsWith(s));
    const isBuildMat = (n) => ACTIVE_BUILD_EXACT.has(n) || ACTIVE_BUILD_SUFFIXES.some((s) => n.endsWith(s));
    const isFood = (n) => n.startsWith('cooked_') || n === 'bread' || n === 'baked_potato' || n === 'apple';

    let junkCount = 0;
    let surplusCount = 0;
    for (const it of list) {
        const name = String(it?.name || '').toLowerCase();
        const count = Number(it?.count || 0);
        if (!name || count <= 0) continue;
        if (JUNK_DROP_ITEMS.has(name)) {
            junkCount += count;
            continue;
        }
        if (isEssential(name)) continue;
        if (hasActiveBuildOrder && occupiedSlots < 33 && isBuildMat(name)) continue;

        let keep = 0;
        if (isFood(name)) keep = VINICCIUS13_PLAYER_STARTER_KIT.cookedFoodMin;
        else if (name === 'torch') keep = VINICCIUS13_PLAYER_STARTER_KIT.torchesMin;
        else if (name === 'oak_planks' || name === 'spruce_planks' || name === 'birch_planks') keep = VINICCIUS13_PLAYER_STARTER_KIT.planksKeep;
        else if (name === 'cobblestone') keep = VINICCIUS13_PLAYER_STARTER_KIT.cobbleKeep;
        else if (name === 'dirt') keep = VINICCIUS13_PLAYER_STARTER_KIT.dirtKeep;
        else if (name === 'stick') keep = VINICCIUS13_PLAYER_STARTER_KIT.sticksKeep;
        else if (name === 'coal' || name === 'charcoal') keep = VINICCIUS13_PLAYER_STARTER_KIT.coalKeep;

        if (count > keep) surplusCount += (count - keep);
    }

    const shouldVisitChest = junkCount > 0 || surplusCount >= 8 || occupiedSlots >= 33;
    return {
        junkCount,
        surplusCount,
        occupiedSlots,
        shouldVisitChest,
        summary: `lixo=${junkCount}, excedente=${surplusCount}, slots=${occupiedSlots}/36`,
    };
}

/**
 * Retorna uma diretriz compacta (<=160 chars) combinando 1 prática Viniccius13 + 1 DaviGamer (MR-08).
 */
export function getPlayerMindsetDirective(agentName = 'Antigravity', domain = 'geral', mcDay = 0) {
    const vList = VINICCIUS13_DAVIGAMER_55_PRACTICES.filter((p) => p.school === 'Viniccius13');
    const dList = VINICCIUS13_DAVIGAMER_55_PRACTICES.filter((p) => p.school === 'DaviGamer');
    const seed = Math.abs(Math.floor(Number(mcDay) || 0) + String(agentName || '').length + String(domain || '').length);
    const vp = vList[seed % vList.length];
    const dp = dList[(seed * 3 + 1) % dList.length];
    const text = `[V13 ${vp.id}] ${vp.title} | [DG ${dp.id}] ${dp.title}`;
    return text.slice(0, 160);
}
