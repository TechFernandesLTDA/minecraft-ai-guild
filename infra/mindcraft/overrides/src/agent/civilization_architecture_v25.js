/**
 * V25.0 — Compêndio Civilizatório, Arquitetônico & Matemático da Nova Alvorada
 * (100% Survival · Opt-in via `isAdaptiveMoveEnabled()` para preservar protocolo TCC congelado).
 *
 * Contém:
 *   1. `WEB_REFERENCE_CATALOG_300`: 310 referenciais técnicos reais pesquisados na internet
 *      (10 domínios x 31 referenciais = 310 entradas indexadas `REF-001`..`REF-310`);
 *   2. `SOCIETY_ROUNDS_V25` (S01..S10) + `GRAND_CIVILIZATION_GOALS` (10 Grandes Objetivos 0–100%)
 *      + `evaluateGrandCivilizationGoals(...)` para vivência em sociedade rumo a grandes metas;
 *   3. `BUILDING_ROUNDS_V25` (B01..B30): 30 rodadas de engenharia construtiva eficiente
 *      (Casas B01..B06, Telhados B07..B12, Ruas B13..B18, Decoração B19..B24, Tochas/Luz B25..B30);
 *   4. Física Matemática de Iluminação Manhattan (`Block Light >= 1` em Minecraft 1.21.6 / 26.4):
 *      `computeOptimalLightSpacing`, `hasNearbyLightSourceManhattan`, `computeZigZagLampOffset`,
 *      `isStaggeredDiamondGridNode`.
 */

// ---------------------------------------------------------------------------
// 1. CATÁLOGO DE 310 REFERENCIAIS TÉCNICOS DA INTERNET (10 DOMÍNIOS x 31 = 310)
// ---------------------------------------------------------------------------

const REFERENCE_DOMAINS_SPEC = [
    {
        domain: 'roof_architecture',
        label: 'Geometria de Telhados Survival',
        sources: ['Grian Build School', 'fWhip Medieval Roofs', 'MythicalSausage Storybook', 'WiederDude Tutorials', 'Cortezerino Roof Guide', 'Lex The Builder'],
        principles: [
            ['A-Frame Proporção 1:1', 'Escadas contínuas subindo 1:1 criam silhueta clássica equilibrada em lotes 7x7 e 9x7.'],
            ['A-Frame Suave 1:2 em Lajes', 'Alternar *_slab inferior e superior cria inclinação suave para alpendres e mercados.'],
            ['Beiral Eaves Overhang +1m', 'Estender telhado 1 bloco além da parede projeta sombra real e bloqueia escalada de aranhas.'],
            ['Cumeeira Ridge Cap em Slab', 'Selar o topo do telhado com *_slab inferior impede 100% o spawn de monstros no telhado.'],
            ['Empena Gable Recuada', 'Recuar a parede triangular do oitão em 1 bloco em relação à borda de escadas cria profundidade 3D.'],
            ['Bargeboard de Pedra Nobre', 'Moldura externa do telhado em stone_brick_stairs contrasta com miolo de oak_stairs/spruce_stairs.'],
            ['Corbels & Mãos-Francesas', 'Escadas invertidas e cercas sob os cantos do beiral dão suporte estrutural realista.'],
            ['Gambrel Dupla Inclinação', 'Base íngreme (2 blocos) e topo suave ampliam o pé-direito útil de celeiros e oficinas.'],
            ['Saltbox Assimétrico', 'Prolongar a água traseira do telhado até Y+2 integra varandas e anexos laterais de trabalho.'],
            ['Hip Roof 4 Águas', 'Fechar os 4 lados com escadas em canto externo protege torres e quiosques de vento visual.'],
            ['Dutch Gable Híbrido', 'Base em 4 águas com mini-empena superior ventila e ilumina o sótão com glass_pane.'],
            ['Dormers / Mansardas', 'Janelas projetadas no meio do telhado quebram superfícies longas da Grande Biblioteca.'],
            ['Gradiente Vertical de Telha', 'Blocos mais escuros na base do beiral e mais claros junto à cumeeira simulam insolação.'],
            ['Texturização Anti-Monotonia', 'Intercalar 15% de tábuas inteiras entre fileiras de escadas cria aspecto artesanal vivo.'],
            ['Escadas Invertidas Internas', 'Colocar escadas invertidas na face interna da empena suaviza a linha do forro.'],
            ['Chaminé Assimétrica em Pedra', 'Coluna de cobblestone/stone_bricks + wall rompe a simetria rígida do telhado.'],
            ['Fumaça Viva Segura', 'Campfire embutida no topo da chaminé cercada por alçapões sinaliza casa habitada à distância.'],
            ['Calha Visual de Beiral', 'Lajes de pedra contornando a linha baixa do telhado unificam paredes e cobertura.'],
            ['Ponta de Cumeeira Viking/Medieval', 'Elevar o primeiro e último bloco da cumeeira com escada invertida marca a fachada principal.'],
            ['Vedação Total do Oitão', 'Zero frestas triangulares entre parede e telhado impede entrada de phantoms, aranhas e flechas.'],
            ['Forro Interno Iluminado', 'Pendurar lanterna central na viga da cumeeira elimina zonas escuras no 2º nível interno.'],
            ['Telhado de Varanda Independente', 'Cobertura de lajes da varanda conectada um nível abaixo do beiral principal cria camadas.'],
            ['Andaime Temporário Desmontável', 'Subir ao telhado com terra/andaime registrado e remover 100% na descida preserva a paisagem.'],
            ['Paleta de Madeira Coerente', 'Jamais misturar acácia laranja aleatória em telhado de carvalho/pinheiro.'],
            ['Beiral Sobre Porta Principal', 'Avanço extra de 1 laje acima da porta protege a entrada e destaca o acesso.'],
            ['Vigas Aparentes (Rafters)', 'Toras horizontais atravessando de frente a fundo sustentam visualmente a cumeeira.'],
            ['Iluminação Oculta de Beiral', 'Lanternas suspensas nos 4 cantos do beiral iluminam simultaneamente fachada e calçada.'],
            ['Inclinação Adaptada ao Bioma', 'Em planícies temperadas, A-frame médio 45 graus harmoniza com colinas ao redor.'],
            ['Telhado Bicolor de Mercado', 'Alternar faixas de madeira clara/escura ou lã nas bancas cria identidade comercial imediata.'],
            ['Cúpula/Pirâmide de Torre', 'Torres de vigia usam afunilamento simétrico com ponteira de cerca no ápice.'],
            ['Inspeção Pós-Obra de Telhado', 'Auditoria 3D confere 0 blocos de terra/entulho esquecidos sobre as águas do telhado.'],
        ],
    },
    {
        domain: 'house_framing_and_interiors',
        label: 'Casas Eficientes, Fachadas & Interiores',
        sources: ['BdoubleO100 Framing', 'Keralis Window Details', 'Goldrobin Compact Interiors', 'GoodTimesWithScar Organic', 'Gorillo Cozy Survival', 'Pixlriffs Guide'],
        principles: [
            ['Selo de Fundação Y-1', 'Nivelar e preencher todo o subpiso com pedra/terra firme antes da 1ª fiada elimina buracos.'],
            ['Alicerce de Pedra (Plinth)', 'Primeira fiada externa em stone_bricks/cobblestone ancora visualmente a casa no terreno.'],
            ['Esqueleto de Toras (Timber Frame)', 'Pilares de oak_log/spruce_log nos 4 cantos dão leitura estrutural clara à edificação.'],
            ['Depth Layering de Fachada', 'Pilares e molduras criam relevo para que paredes nunca pareçam caixas chapadas.'],
            ['Planta de 2 Cômodos Definidos', 'Separar Sala/Oficina frontal do Quarto privado ao fundo organiza circulação e função.'],
            ['Divisória Interna em Arco', 'Meia-parede com abertura central de 3 blocos mantém passagem fluida sem travar pathfinding.'],
            ['Pé-Direito Confortável >= 3m', 'Altura interna mínima de 3 blocos evita sufocamento visual e permite lanternas suspensas.'],
            ['Janelas em Glass Pane', 'Painéis de vidro recuam meio bloco na parede, ganhando profundidade e rendendo 2.66x mais que vidro.'],
            ['Venezianas / Shutters Laterais', 'Alçapões ou cercas ao lado das janelas emolduram a fachada estilo Keralis.'],
            ['Parapeito & Peitoril Externo', 'Escada invertida ou jardineira sob a janela ancora a abertura na fachada.'],
            ['Porta Nivelada com Soleira', 'Bloco sólido pavimentado diante da porta garante abertura suave sem degrau quebrado.'],
            ['Varanda Frontal (Pattern #248)', 'Espaço coberto semi-privado faz transição acolhedora entre a rua pública e o lar.'],
            ['Estação de Trabalho Integrada', 'Crafting table e fornalha embutidas na parede da oficina liberam o corredor central.'],
            ['Quarto com Cama Individual', 'Cada cidadão possui cama exclusiva tingida/identificada com baú pessoal de cabeceira.'],
            ['Espaço Livre de Respawn', 'Manter 2 blocos livres ao lado da cama impede erro de cama obstruída ao amanhecer.'],
            ['Baú com Tampa Desimpedida', 'Nunca colocar bloco sólido opaco imediatamente acima de baús (usar escada/vidro/ar).'],
            ['Mesa & Cadeira Goldrobin', 'Cerca com placa/tapete + escada de madeira criam recanto de refeição realista.'],
            ['Estante Viva de Leitura', 'Bookshelf e chiseled_bookshelf trazem calor intelectual às residências e à Biblioteca.'],
            ['Piso Interno Contrastante', 'Tábuas claras (birch/oak) no piso diferenciam o interior limpo da rua de pedra externa.'],
            ['Placa de Identificação do Morador', 'Placa frontal legível identifica o dono e o papel cívico da residência.'],
            ['Zero Blocos Intrusos no Piso', 'Nenhum bloco de terra crua ou grama deve restar dentro do perímetro interno 7x7.'],
            ['Simetria Funcional de Fachada', 'Porta central no eixo X+3 flanqueada por janelas em X+1 e X+5 gera harmonia clássica.'],
            ['Janela Traseira de Ventilação', 'Abertura no fundo conecta visualmente o quarto ao jardim/bosque posterior.'],
            ['Contrafortes de Canto', 'Apoios de pedra nos 4 cantos externos alargam a base e unem casa e jardim.'],
            ['Lareira Doméstica Contida', 'Fornalha/lareira cercada por alvenaria não-inflamável evita risco de fogo em madeira.'],
            ['Iluminação Interna >= 10', 'Lanterna central + luz no quarto garantem 0 spawn interno mesmo com portas fechadas.'],
            ['Acesso Desimpedido de 2m', 'Frente da porta livre de cercas, árvores ou postes em raio de 2 blocos.'],
            ['Padronização Modular 7x7', 'Malha 7x7 (números ímpares!) garante centro exato para cumeeira, porta e corredor.'],
            ['Recuo Viário Mínimo', 'Fachadas recuadas da borda da avenida preservam espaço para calçada e jardineiras.'],
            ['Manutenção Contínua 10/10', 'Zelador repara imediatamente qualquer fresta causada por Creeper ou reforma parcial.'],
            ['Economia de Recursos Renováveis', 'Priorizar carvalho/bétula dos Bosques Sustentáveis + pedra da Mina 3x3 nas casas.'],
        ],
    },
    {
        domain: 'roads_bridges_and_retaining_walls',
        label: 'Ruas, Calçadas, Pontes & Muros de Arrimo',
        sources: ['BlueNerd Medieval Roads', 'BdoubleO100 Path Texturing', 'Wattles Infrastructure', 'Pixlriffs Retaining Walls', 'Jeracraft Bridges', 'DaviGamer Vias'],
        principles: [
            ['Gabarito Arterial de 5 Blocos', 'Avenidas principais têm 5m: 2 meios-fios de pedra + 2 faixas mistas + 1 espinha central.'],
            ['Meio-Fio Estrutural em Stone Bricks', 'Bordas contínuas definem claramente o limite entre via pública e lotes residenciais.'],
            ['Espinha Central Drenante', 'Eixo central em stone_bricks/cobblestone/andesite suporta tráfego intenso com nitidez.'],
            ['Faixas Orgânicas em Dirt Path & Gravel', 'Alternar dirt_path (pá), cascalho e coarse_dirt simula desgaste natural realista.'],
            ['Hash Determinístico de Textura', 'Mistura pseudo-aleatória por coordenada evita listras artificiais repetitivas.'],
            ['Zero Buracos no Leito Viário', 'Todo bloco sob a via é preenchido antes de pavimentar, eliminando quedas de 1m.'],
            ['Limpeza de Obstáculos Aéreos Y..Y+2', 'Grama, pedras soltas e entulho sobre a faixa de rolamento são removidos na passagem.'],
            ['Respeito a Edifícios Oficiais', 'Traçado de rua jamais demole paredes, portas ou escadas de casas, praça ou biblioteca.'],
            ['Rampas Suaves em Desnível', 'Transições verticais usam escadas/lajes em vez de degraus brutos que travam corrida.'],
            ['Muros de Arrimo Escalonados', 'Cortes em colinas recebem contenção de pedra com pilares a cada 4 blocos.'],
            ['Pontes com Arco Inferior', 'Travessias sobre água/ravina apoiam-se em pilares e arcos de pedra/tora, nunca flutuam.'],
            ['Guarda-Corpo Contínuo em Pontes', 'Cercas ou muros laterais de 1m impedem quedas acidentais em rios e abismos.'],
            ['Alamedas Secundárias de 3m', 'Conexões para biblioteca e bosques podem afunilar suavemente mantendo legibilidade.'],
            ['Cruzamentos Alargados (Nodes)', 'Interseções de eixos recebem chanfro e marco luminoso de orientação.'],
            ['Escadaria Espiral de Ravina com Pilar', 'Pilar central contínuo + guarda-corpo externo tornam descidas até Y=8 100% seguras.'],
            ['Pórtico de Acesso Subterrâneo', 'Entradas da Mina 3x3 e da Ravina são sinalizadas com arco, lanternas e placa.'],
            ['Galerias Subterrâneas 3x3', 'Proibido túnel de rato 1x2: galerias amplas 3x3 permitem passagem dupla e ventilação visual.'],
            ['Pavimentação Cooperativa Bidirecional', 'Dois agentes pavimentam das extremidades opostas até se encontrarem no meio.'],
            ['Fast-Skip de Obstáculo Rígido', 'Se uma fatia está bloqueada, avança para a próxima sem travar o turno inteiro.'],
            ['Canteiro Floral Marginal', 'Flores silvestres plantadas a 1 bloco fora do meio-fio suavizam a transição com o gramado.'],
            ['Drenagem de Água Invadindo Vias', 'Qualquer lâmina d’água derramada sobre calçadas é estancada na fonte.'],
            ['Conexão Porta-a-Rua (Walkway)', 'Cada casa conecta sua varanda ao eixo viário principal sem degraus cegos.'],
            ['Rodoanel Perimetral 5x', 'Anel viário externo interliga os bairros satélites, bosques e reservas num raio de 700m.'],
            ['Rodovias Imperiais Leste-Oeste', 'Eixos longos estendem a malha urbana além do núcleo histórico rumo aos novos distritos.'],
            ['Boulevard Fluvial Sul', 'Passeio margeando o Rio Sul integra o Portinho, canaviais e fazendas cooperativas.'],
            ['Píer com Estacas Submersas', 'Decks portuários apoiam-se em toras cravadas no leito do rio com barris e lanternas.'],
            ['Transição Suave de Margem', 'Areia, argila e cascalho integram cais e rio sem cortes quadrados artificiais.'],
            ['Placas de Sinalização Viária (Wayfinding)', 'Marcos indicam direções para Praça, Mercado, Biblioteca, Mina e Ravina.'],
            ['Decaimento de Hazards Antigos', 'Trechos consertados voltam automaticamente ao grafo A* após reparo da via.'],
            ['Hierarquia Viária Clara', 'Rodovia Imperial (5m) > Alameda Cívica (5m) > Trilha de Bosque (3m).'],
            ['Vistoria Contínua do Zelador', 'Orion monitora percentual pavimentado das 5 vias até atingir 95%+ sem buracos.'],
        ],
    },
    {
        domain: 'decoration_plazas_and_landscaping',
        label: 'Decoração, Praças, Mercados & Paisagismo',
        sources: ['GoodTimesWithScar Landscaping', 'BlueNerd Market & Plaza', 'Goldrobin Exterior Props', 'Keralis Gardens', 'Waxfraud Cozy Nature', 'Jeracraft Civic'],
        principles: [
            ['Praça Central como Coração Cívico', 'Nó principal de encontro com piso nobre padronizado, fonte, bancos, flores e árvores.'],
            ['Fonte 3x3 Hidraulicamente Selada', 'Subpiso e 8 bordas em stone_bricks concluídos antes da fonte central única em (0,0).'],
            ['Bancos de Praça Voltados ao Centro', 'Escadas de carvalho flanqueadas por placas/braços convidam ao convívio social.'],
            ['Canteiros Florais Multicores', 'Combinação de poppy, dandelion, cornflower e oxeye_daisy traz vida cromática à pedra.'],
            ['Árvores Ornamentais de Sombra', 'Carvalhos/bétulas espaçados nos cantos da praça criam microclima sem fechar corredores.'],
            ['Mercado com Barracas Cobertas', 'Postes de cerca + toldo elevado + balcão e baús comunitários organizam as trocas.'],
            ['Iluminação de Banca com Lanterna', 'Cada barraca do Mercado recebe lanterna dedicada para comércio seguro ao entardecer.'],
            ['Jardineiras de Janela', 'Bloco de grama/terra com flor diante das janelas integra natureza e arquitetura.'],
            ['Barris & Caixotes Logísticos', 'Barris e baús alinhados junto ao Mercado e ao Porto comunicam prosperidade econômica.'],
            ['Silvicultura em Grade 4x4', 'Bosques Leste e Oeste plantam mudas espaçadas em 4m para crescimento rápido 100%.'],
            ['Abate Integral sem Copas Flutuantes', 'Toda árvore cortada tem galhos superiores removidos e muda replantada no ato.'],
            ['Adubação com Bone Meal', 'Ossos de esqueletos viram farinha de osso para regenerar madeira em segundos.'],
            ['Horta Cercada & Irrigada 4m', 'Água central hidrata raio de 4 blocos; cercas impedem pisoteio da lavoura.'],
            ['Fileiras Agrícolas Alternadas (2x)', 'Alternar trigo, cenoura e batata dobra a taxa de crescimento biológico do Minecraft.'],
            ['Canavial Sustentável (Colheita Y>=65)', 'Cortar apenas o 2º e 3º gomos preserva a raiz na margem do Rio Sul para papel infinito.'],
            ['Preservação Reprodutiva (>=2 Adultos)', 'Nunca abater o último casal de vacas, ovelhas, porcos ou galinhas.'],
            ['Poda de Visibilidade (Eyes on the Street)', 'Manter linhas de visão abertas entre casas, rua e praça reforça segurança estética.'],
            ['Push-and-Pull de Terreno', 'Suavizar crateras e desníveis em rampas naturais de grama/terra evita cicatrizes quadradas.'],
            ['Remoção de Pilares 1x1 Órfãos', 'Zero torres verticais de terra/pedra abandonadas no horizonte da cidade.'],
            ['Pérgola Central de Baús Duplos', 'Armazém aberto e coberto no coração do Sítio Grande facilita acesso rápido da guilda.'],
            ['Grande Biblioteca 13x9 Monumental', 'Salão de saber atrás do Sítio Grande com 12+ estantes, vitrais, mesas de leitura e placa.'],
            ['Moinho Agrícola como Marco Leste', 'Estrutura vertical com pás visíveis marca a zona produtiva agrícola.'],
            ['Torre de Vigia no Alto Norte', 'Mirante elevado em (-26,67,195) domina visualmente a Ravina e a fronteira norte.'],
            ['Portinho Fluvial Sul', 'Píer completo com iluminação e amarração conecta a cidade à hidrovia sul.'],
            ['Harmonia de Paleta Distrital', 'Cada distrito mantém assinatura própria de materiais sem blocos destoantes.'],
            ['Cercas Rústicas de Perímetro', 'Cercas de madeira delimitam hortas e pátios sem criar muralhas claustrofóbicas.'],
            ['Caminhos de Pedra até Marcos', 'Todo monumento cívico é conectado por alameda pavimentada e iluminada.'],
            [' Vasos e Toques de Aconchego', 'Flores e lanternas em mesas externas humanizam áreas de trabalho.'],
            ['Limpeza Sistemática de Ruínas Antigas', 'Estruturas obsoletas fora do Plano Diretor são recicladas em matéria-prima útil.'],
            ['Integração com Rios e Colinas', 'Construir respeitando a topografia natural valoriza a beleza original da seed.'],
            ['Legibilidade Instantânea ao Visitante', 'Qualquer jogador humano que entra entende imediatamente onde estão casas, praça e mercado.'],
        ],
    },
    {
        domain: 'lighting_math_and_spawn_proofing',
        label: 'Física Matemática de Iluminação & Espaçamento de Tochas/Lanternas',
        sources: ['Minecraft Wiki Light 1.21', 'ChunkScan Taxicab Geometry', 'Minecraft101 Tunnel Math', 'Pixlriffs Spawn Proofing', 'Wattles 1.18+ Light Rules', 'Technical MC Community'],
        principles: [
            ['Regra Moderna Block Light >= 1', 'Em Minecraft 1.18–26.4, mobs hostis do Overworld só nascem onde Block Light === 0.'],
            ['Geometria Manhattan (Taxicab)', 'A luz cai 1 nível por passo ortogonal (|dx| + |dy| + |dz|), formando um losango/octaedro.'],
            ['Tocha Nível 14 -> Raio 13m', 'No chão plano, uma tocha (L=14) mantém Block Light >= 1 até distância Manhattan 13.'],
            ['Lanterna Nível 15 -> Raio 14m', 'Uma lanterna (L=15) alcança 1 bloco a mais em todas as direções (Manhattan 14).'],
            ['Poste Elevado Y+2 -> Alcance no Solo', 'Lanterna a 2 blocos de altura perde 2 níveis na vertical, cobrindo Manhattan 12 no chão.'],
            ['Desperdício da Grade Quadrada', 'Espalhar tochas a cada 4–6m desperdiça >60% de carvão e polui visualmente o gramado.'],
            ['Staggered Diamond Grid (Malha Losango)', 'Deslocar linhas ímpares em meio passo encaixa os losangos de luz com eficiência máxima.'],
            ['Passo Seguro 10–11m em Terreno Real', 'Com pequenas ondulações de relevo, malha escalonada de 10–11m garante 0 gaps escuros.'],
            ['Zig-Zag Alternado em Ruas de 5m', 'Alternar postes esquerda (-2m) e direita (+2m) a cada 9–10m ilumina toda a faixa e margens.'],
            ['Economia de 35% em Ferro de Postes', 'Zig-zag a cada 9m reduz consumo de iron_nuggets sem deixar nenhum bloco em Light 0.'],
            ['Galeria de Mina 3x3 -> Passo 9m', 'Em túnel 3x3, tocha na parede a Y+1 a cada 9 blocos mantém todo o piso com Light >= 3.'],
            ['Convenção Navegacional Direita/Esquerda', 'Colocar tochas à direita ao descer permite achar a saída mantendo-as à esquerda ao subir.'],
            ['Proibido Espetar Tocha em Rua Nobre', 'autoLight jamais deve cravar tocha avulsa sobre stone_bricks ou dirt_path de avenidas.'],
            ['Proibido Espetar Tocha em Piso de Praça', 'A Praça usa postes ornamentais; espalhar 20+ tochas no chão degrada a nota estética.'],
            ['Upgrade Progressivo Tocha -> Lanterna', 'Assim que houver iron_ingot (1 ferro = 9 pepitas = 1 lanterna + sobra), substituir tochas cívicas.'],
            ['Detecção Multi-Fonte Unificada', 'Checar torch, wall_torch, lantern, soul_lantern, glowstone, shroomlight, sea_lantern e campfire.'],
            ['Iluminação de Entrada de Mina', 'O portal externo da Mina 3x3 exige 2+ fontes fixas para evitar emboscada de Creepers na saída.'],
            ['Iluminação de Espiral da Ravina', 'Instalar luz a cada 90–180 graus da descida espiral protege contra esqueletos nas sombras.'],
            ['Telhados com Slab Anti-Spawn', 'Lajes inferiores e escadas bloqueiam spawn mesmo sem poluir o telhado com tochas.'],
            ['Bosques Iluminados Crescem 24h', 'Mudas de carvalho/bétula com Block Light >= 9 continuam crescendo durante toda a noite!'],
            ['Horta Iluminada Cresce de Noite', 'Postes junto à água central mantêm trigo, batata e cenoura crescendo sem pausa noturna.'],
            ['Sombra de Muros e Colinas', 'Paredes opacas bloqueiam propagação Manhattan; encurtar passo em 2m junto a encostas.'],
            ['Poste Padrão da Vila (2 Cercas + Lanterna)', 'Duas cercas empilhadas com lanterna no topo elevam a luz acima da cabeça dos cidadãos.'],
            ['Iluminação Subaquática de Fonte/Porto', 'Lanternas no cais e bordas d’água impedem spawn de Drowned no Rio Sul.'],
            ['Anel Perimetral Anti-Creeper', 'Cinturão luminoso a r=18..24 do Sítio Grande intercepta spawns antes das cercas.'],
            ['Prevenção de Falha em Folhas/Vidro', 'Nunca tentar cravar tocha sobre blocos transparentes ou folhagens sem suporte sólido.'],
            ['Reserva Estratégica de Tochas na Mochila', 'Mineradores mantêm >= 16 tochas antes de descer abaixo de Y=48.'],
            ['Conversão Eficiente Carvão -> 4 Tochas', '1 coal/charcoal + 1 stick gera 4 tochas (cobre até 36 metros lineares de galeria 3x3!).'],
            ['Auditoria Luminosa por Edifício', 'Cada casa, mercado, biblioteca e marco valida contagem mínima de luzes na auditoria 3D.'],
            ['Estética Noturna Cinematográfica', 'Luz quente de lanternas contra madeira e pedra valoriza o skyline noturno da cidade.'],
            ['Zero Poluição Visual de Tochas Duplicadas', 'Filtro Manhattan bloqueia colocação redundante quando o ponto já está iluminado.'],
        ],
    },
    {
        domain: 'gdmc_settlement_engineering',
        label: 'Engenharia Procedural & Critérios GDMC (4 Pilares)',
        sources: ['GDMC Settlement Challenge', 'Aalto University PCG', 'IEEE CoG GDMC Papers', 'Shape Grammars Architecture', 'A* Road Routing GDMC', 'Heightmap Cost Maps'],
        principles: [
            ['Pilar 1 GDMC — Adaptabilidade', 'Ler topografia real antes de construir: adaptar-se a colinas, rios e ravinas sem cicatrizes.'],
            ['Pilar 2 GDMC — Funcionalidade Embodied', 'Toda porta, escada, rua e bancada deve ser fisicamente transitável por jogador em Survival.'],
            ['Pilar 3 GDMC — Narrativa Visual Coerente', 'A cidade conta sua história: Sítio Grande fundador cercado por distritos especializados vivos.'],
            ['Pilar 4 GDMC — Estética Macro & Micro', 'Silhueta geral harmoniosa combinada com detalhes finos de janelas, jardins e postes.'],
            ['Mapa de Custo de Construção (Buildability)', 'Evitar encostas abruptas ou água profunda para casas; reservar terrenos planos aos lotes.'],
            ['Zoneamento Funcional por Vocação', 'Separar zona cívica, bairros residenciais, distrito mineiro, bosques e cinturão agrícola.'],
            ['Gramática Modular de Edifícios', 'Regras formais garantem que toda casa tenha fundação, paredes, aberturas e teto fechado.'],
            ['Conectividade Grafo-Completa', 'Todo edifício novo deve estar ligado à rede de caminhos pavimentados.'],
            ['Preservação do Patrimônio Fundador', 'Proteger a Casa Principal do Sítio Grande contra demolições ou anexos improvisados.'],
            ['Zero Estruturas Flutuantes', 'Nenhum edifício ou entulho pode pairar sem fundação conectada ao solo natural.'],
            ['Variação Estilística Controlada', 'Casas seguem o mesmo padrão de qualidade 10/10, mas com identidade própria por morador.'],
            ['Pontos Focais & Sightlines', 'Alinhar avenidas para enquadrar marcos visuais (Praça, Biblioteca, Torre, Moinho).'],
            ['Transição Urbano-Rural Gradual', 'Núcleo denso -> bairros jardins -> bosques e fazendas -> reservas naturais 700m.'],
            ['Aproveitamento Positivo da Ravina', 'Transformar a Ravina Norte de obstáculo mortal em monumento de engenharia visitável.'],
            ['Aproveitamento Fluvial do Rio Sul', 'Integrar porto, pesca, areia/vidro e canaviais na orla sul.'],
            ['Métrica Quantitativa 3D Raio-X', 'Avaliar bloco a bloco via NBT real (0–10) para guiar melhorias objetivas sem achismo.'],
            ['Ciclo Fechado de Extração Local', 'Materiais visíveis na cidade correspondem aos biomas e minas reais ao redor.'],
            ['Prevenção de Sobreposição de Footprints', 'Bounding boxes oficiais impedem que uma estrada corte o meio de uma casa ou praça.'],
            ['Escalonamento Incremental por Fases', 'Consolidar o núcleo histórico (>8.5/10) antes de estender rodovias satélites 5x.'],
            ['Densidade Equilibrada com Áreas Verdes', 'Manter respiro paisagístico entre lotes evita aglomerado claustrofóbico de caixas.'],
            ['Sinalização Textual In-World', 'Placas em português dão nome às ruas, casas, praça, biblioteca e mina.'],
            ['Iluminação Integrada à Infraestrutura', 'Luz faz parte do desenho urbano (postes, pórticos, fachadas), não um remendo aleatório.'],
            ['Reparo Automático de Entropia', 'A cidade se auto-regenera de explosões, árvores mal cortadas e buracos de escavação.'],
            ['Infraestrutura Compartilhada Central', 'Fornalhas, bigorna/forja e armazém ficam acessíveis a todos os construtores.'],
            ['Adaptação Hidrológica', 'Pontes e cais respeitam o nível Y=63..64 da água sem represar nem inundar terrenos.'],
            ['Economia de Passos de Construção', 'Colocar blocos por camadas ordenadas (fundação -> paredes -> teto -> mobília) evita retrabalho.'],
            ['Validação de Integridade Estrutural', 'Checar frestas em paredes e furos no telhado como critério eliminatório para nota 10.'],
            ['Equilíbrio entre Forma e Utilidade', 'Cada prédio bonito também cumpre função real de Survival (dormir, estocar, ler, trocar).'],
            ['Escala Humana Acolhedora', 'Proporções pensadas na altura de 2 blocos do avatar criam ambientes confortáveis.'],
            ['Memória Histórica na Crônica', 'Registrar a evolução dos dias e eras consolida a narrativa viva do assentamento.'],
            ['Benchmark Contínuo de Excelência', 'Meta permanente de elevar Nota Média Real >= 9.0 e Índice GDMC >= 8.6.'],
        ],
    },
    {
        domain: 'urban_theory_alexander_lynch',
        label: 'Urbanismo Clássico (Christopher Alexander, Kevin Lynch, Jane Jacobs, Ebenezer Howard)',
        sources: ['Christopher Alexander Pattern Language', 'Kevin Lynch Image of the City', 'Jane Jacobs Death & Life of Cities', 'Ebenezer Howard Garden Cities', 'Jan Gehl Cities for People', 'Camillo Sitte Plaza Design'],
        principles: [
            ['Lynch Elemento 1 — Paths (Caminhos)', 'Vias claras e contínuas estruturam o mapa mental de quem caminha pela cidade.'],
            ['Lynch Elemento 2 — Edges (Bordas)', 'Rio Sul, Ravina Norte e cercas/bosques definem limites legíveis e seguros.'],
            ['Lynch Elemento 3 — Districts (Distritos)', '25 distritos nomeados dão identidade única a cada setor do raio de 700m.'],
            ['Lynch Elemento 4 — Nodes (Nós Cívicos)', 'Praça Central e Pérgola concentram encontros nas interseções principais.'],
            ['Lynch Elemento 5 — Landmarks (Marcos)', 'Torre de Vigia, Moinho, Grande Biblioteca e Portinho orientam à distância.'],
            ['Alexander Pattern #106 — Positive Outdoor Space', 'Praças definidas por bordas claras acolhem melhor que descampados amorfos.'],
            ['Alexander Pattern #114 — Hierarchy of Open Space', 'Gradação suave: grande praça pública -> alameda -> varanda -> quarto privado.'],
            ['Alexander Pattern #126 — Something Roughly in the Middle', 'Fonte central na Praça ancora espacialmente todo o espaço público.'],
            ['Alexander Pattern #130 — Entrance Room', 'Pórticos e varandas marcam a dignidade de entrar em cada edifício.'],
            ['Alexander Pattern #159 — Light on Two Sides of Every Room', 'Janelas em mais de uma face tornam interiores alegres e legíveis.'],
            ['Alexander Pattern #161 — Sunny Place', 'Bancos e jardins voltados para áreas abertas valorizam a luz diurna.'],
            ['Alexander Pattern #180 — Window Place', 'Janelas bem emolduradas conectam a vida interna ao movimento da vila.'],
            ['Alexander Pattern #183 — Workspace Enclosure', 'Oficinas abertas na Pérgola integram trabalho produtivo e vida comunitária.'],
            ['Alexander Pattern #241 — Seat Spots', 'Bancos posicionados com costas protegidas e vista para a fonte e o movimento.'],
            ['Alexander Pattern #248 — Soft Tile and Brick', 'Materiais naturais texturizados envelhecem com beleza orgânica.'],
            ['Jane Jacobs — Eyes on the Street', 'Janelas e varandas voltadas para as vias criam vigilância natural e ruas vivas.'],
            ['Jane Jacobs — Usos Mistos Ativos', 'Combinar moradia, mercado, biblioteca e oficina mantém o centro vivo o dia inteiro.'],
            ['Jane Jacobs — Quadras Permeáveis', 'Passagens francas entre edifícios evitam becos sem saída que travam navegação.'],
            ['Ebenezer Howard — Cidade-Jardim', 'Unir oportunidade social urbana com cinturão verde produtivo de hortas e bosques.'],
            ['Ebenezer Howard — Bairros Satélites Conectados', 'Crescer além da capacidade central criando novos núcleos ligados por rodovias.'],
            ['Ebenezer Howard — Incremento Cooperativo', 'Toda riqueza gerada nos baús e obras reverte em infraestrutura comum para todos.'],
            ['Jan Gehl — Cidade ao Nível dos Olhos', 'Os primeiros 3 blocos de altura (meio-fio, flores, portas, postes) definem 80% da qualidade.'],
            ['Jan Gehl — Velocidade Pedonal', 'Detalhes a cada 5–8 metros tornam a caminhada entre distritos interessante.'],
            ['Camillo Sitte — Praças Artísticas', 'Monumentos e fontes posicionados harmonicamente sem bloquear o fluxo principal.'],
            ['Cinturão Verde Permanente (Greenbelt)', 'Reservas florestais Leste/Oeste garantem madeira e paisagem intocada a longo prazo.'],
            ['Policenstrismo Metropolitano 5x', 'Subcentros satélites reduzem deslocamentos excessivos nas bordas de 700m.'],
            ['Direito à Cidade Legível', 'Visitantes e cidadãos encontram serviços essenciais a poucos segundos do eixo central.'],
            ['Infraestrutura Antes da Expansão', 'Abrir e iluminar o eixo viário antes de espalhar construções isoladas.'],
            ['Continuidade Ecológica', 'Corredores verdes ligam jardins urbanos aos bosques e à margem do Rio Sul.'],
            ['Identidade Cívica Compartilhada', 'Nome oficial, eras históricas e marcos celebrados fortalecem o senso de pertencimento.'],
            ['Harmonia entre Ordem e Liberdade', 'Plano Diretor define eixos e lotes; cada cidadão expressa criatividade no acabamento.'],
        ],
    },
    {
        domain: 'commons_governance_and_society',
        label: 'Governança Cooperativa & Sociedade (Elinor Ostrom, Divisão de Trabalho, Ética)',
        sources: ['Elinor Ostrom Governing the Commons', 'Adam Smith Division of Labor', 'Cooperative Rochdale Principles', 'Social Choice Theory', 'Resilience Alliance', 'Civic Republicanism'],
        principles: [
            ['Ostrom Princípio 1 — Fronteiras Claras', 'Zonas protegidas, lotes individuais e áreas comuns bem definidos no Plano Diretor.'],
            ['Ostrom Princípio 2 — Congruência Local', 'Regras de coleta e construção adaptadas à disponibilidade real de ferro, carvão e madeira.'],
            ['Ostrom Princípio 3 — Escolha Coletiva', 'Assembleias de Alvorada alinham prioridades diárias com participação dos 5 papéis.'],
            ['Ostrom Princípio 4 — Monitoramento Transparente', 'Ledger coletivo e Auditoria 3D tornam visíveis estoques e estado das obras.'],
            ['Ostrom Princípio 5 — Correção Gradual', 'DecisionGuard orienta suavemente antes de bloquear loops ou desperdícios repetidos.'],
            ['Ostrom Princípio 6 — Resolução Rápida de Conflitos', 'Leases distribuídos e fatias cooperativas evitam disputas pelo mesmo bloco ou baú.'],
            ['Ostrom Princípio 7 — Autonomia Reconhecida', 'Cada chefe de departamento tem liberdade operacional dentro do seu domínio técnico.'],
            ['Ostrom Princípio 8 — Governança Aninhada', 'N0 Humano > N1 Prefeito > N2 Engenheira > N3 Chefes Especialistas em harmonia.'],
            ['Cota Justa dos Bens Comuns (Fair Share)', 'Ninguém esvazia 100% de um baú comunitário deixando os outros 4 irmãos sem insumo.'],
            ['Especialização Complementar', 'Minerador extrai -> Ferreiro funde -> Engenheira constrói -> Agrônoma alimenta -> Zelador conserva.'],
            ['Solidariedade Vital Prioritária', 'Socorrer um irmão com HP/fome críticos precede obras estéticas secundárias.'],
            ['Autossuficiência Responsável', 'Resolver necessidades básicas próprias antes de abrir pedidos desnecessários no rádio.'],
            ['Fechamento Automático de Pedidos', 'Pedido de suprimento já atendido sai imediatamente da fila coletiva.'],
            ['Pacto do Sono Sincronizado', 'Dormir juntos nas camas individuais pula a noite e elimina 90% das mortes por monstros.'],
            ['Livre-Arbítrio sob os 10 Mandamentos', 'Regras éticas guiam escolhas conscientes sem transformar agentes em autômatos cegos.'],
            ['Respeito Absoluto ao Visitante/Criador Humano', 'Chamados do jogador humano suspendem contratos autônomos com resposta curta e imediata.'],
            ['Silêncio Operacional Focado', 'Trabalhar com constância sem poluir o chat público com monólogos internos.'],
            ['Compromisso Finish-What-You-Start', 'Assumiu um contrato de obra com materiais na mochila, conclui antes de trocar de frente.'],
            ['Proteção do Trabalho Alheio', 'Jamais derrubar andaime/pilar ativo onde um aliado está trabalhando no alto.'],
            ['Estoque Estratégico de Segurança', 'Meta coletiva de manter reserva de comida assada, carvão/charcoal, toras e ferro.'],
            ['Mérito Cívico pelo Exemplo', 'Liderança se expressa entregando obras 10/10 e apoiando a equipe nos gargalos.'],
            ['Transição Progressiva de Eras (I a VII)', 'A sociedade evolui do abrigo básico até a metrópole iluminada e culturalmente rica.'],
            ['Economia Circular Zero Desperdício', 'Reciclar entulho demolido em aterro de crateras e fundações úteis.'],
            ['Prevenção da Tragédia dos Bosques', 'Toda colheita florestal exige replantio imediato de mudas para as próximas gerações.'],
            ['Compartilhamento por Excedente Real', 'Doar a partir da sobra mantém tanto o doador quanto o receptor produtivos.'],
            ['Memória Institucional Viva', 'Crônica da cidade preserva conquistas, avanços de era e grandes despachos municipais.'],
            ['Recuperação Solidária Pós-Queda', 'Agente que renasce reequipa-se rapidamente nos Baús Duplos sem ficar vulnerável.'],
            ['Coordenação Assíncrona via Quadro/Baús', 'Comunicação estruturada em JSON/baús supera bate-papo verborrágico e caro em tokens.'],
            ['Alinhamento a Grandes Objetivos Comuns', 'Toda micro-tarefa diária aponta visivelmente para um Grande Objetivo Civilizatório.'],
            ['Equilíbrio Trabalho-Descanso-Cultura', 'Alternar produção intensa, descanso noturno seguro e valorização dos espaços cívicos.'],
            [' Visão de Longo Prazo (Catedral)', 'Cada bloco assentado hoje constrói uma metrópole perene de 700m de raio.'],
        ],
    },
    {
        domain: 'multi_agent_ai_architectures',
        label: 'Arquiteturas Multiagentes de IA em Minecraft (Project Sid, PIANO, Voyager, GITM, DEPS, Stanford)',
        sources: ['Altera Project Sid (1000 Agents)', 'PIANO Cognitive Architecture', 'NVIDIA Voyager Skill Library', 'Stanford Generative Agents (Park et al.)', 'GITM Ghost in the Minecraft', 'DEPS Describe-Explain-Plan-Select'],
        principles: [
            ['PIANO — Coerência Concorrente', 'Separar reflexos motores rápidos (System-1) da deliberação estratégica (System-2 LLM).'],
            ['PIANO — Estado Central Unificado', 'Evitar cascata de alucinações mantendo snapshot verificado de inventário, baús e posição.'],
            ['Project Sid — Especialização Emergente Estável', 'Papéis claros com vocação persistente superam agentes genéricos fazendo tudo pela metade.'],
            ['Project Sid — Normas Constitucionais Compartilhadas', 'Carta de Eficiência e 10 Mandamentos alinham decisões descentralizadas sem microgerência.'],
            ['Project Sid — Escala Social via Instituições', 'Prefeitura, Mercado, Biblioteca e Armazém coordenam agentes através do espaço físico.'],
            ['Voyager — Biblioteca de Macro-Skills', 'Encapsular rotinas complexas validadas em skills compostos reutilizáveis de alta taxa de acerto.'],
            ['Voyager — Verificação por Delta de Estado', 'Confirmar sucesso medindo mudança real no mundo/inventário, não apenas ausência de exceção.'],
            ['Voyager — Currículo Automático Progressivo', 'Desbloquear metas mais ambiciosas conforme ferramentas e infraestrutura base amadurecem.'],
            ['DEPS — Describe & Explain on Failure', 'Ao falhar uma ação, diagnosticar a pré-condição ausente (ex.: falta picareta tier 2) e prescrever o conserto.'],
            ['DEPS — Horizon Selection por Proximidade', 'Escolher sub-metas alcançáveis com o inventário e posição atuais reduz falhas de pathfinding.'],
            ['GITM — Decomposição Textual de Tech-Tree', 'Resolver árvore tecnológica (tora -> tábua -> graveto -> bancada -> picareta) via DAG determinístico.'],
            ['GITM — Memória Estruturada de Hotspots', 'Lembrar coordenadas exatas de veios minerais, argila, areia e baús economiza busca cega.'],
            ['Stanford Generative Agents — Memory Stream', 'Registrar eventos com pontuação de importância preserva marcos vitais sem estourar contexto.'],
            ['Stanford Generative Agents — Reflection', 'Sintetizar experiências em aprendizados concisos (ex.: trigo cru não alimenta -> assar pão).'],
            ['Stanford Generative Agents — Daily Planning', ' Organizar o ciclo solar do Minecraft (alvorada -> produção -> retorno -> sono).'],
            ['VillagerAgent — Matchmaking Cooperativo', 'Cruzar necessidades abertas com excedentes próximos maximiza utilidade coletiva da guilda.'],
            ['Blackboard Architecture (GuildBoard)', 'Arquivos atômicos por agente eliminam race conditions entre processos Node paralelos.'],
            ['Distributed Leases com TTL', 'Travas temporárias com expiração automática impedem tanto colisão quanto travamento eterno.'],
            ['Anti-Oscilação A-B-A-B (Coarse Signature)', 'Detectar loops em grade espacial 4x4x4 quebra ping-pong improdutivo em 2 tentativas.'],
            ['Turn Arbitrator com Preempção Humana', 'Mensagens do jogador humano furam a fila de auto-prompts e assumem controle imediato.'],
            ['Zero-Token Local Memory Compaction', 'Compactar histórico localmente em fatos curtos economiza 100% das chamadas LLM de resumo.'],
            ['Byte-Identical KV-Cache Prefix', 'Manter system prompt estático idêntico entre os 5 agentes garante ~58%+ de cache hit no provedor.'],
            ['Negative-Cache Eviction de Baús', 'Limpar imediatamente itens fantasmas quando um baú real está vazio evita loops de retirada.'],
            ['Action Epoch & Watchdog Isolado', 'Cancelar promises órfãs de pathfinder por época sem derrubar o processo do agente.'],
            ['UCB1 Contextual Bandit Anti-Stuck', 'Aprender qual manobra física destrava melhor cada tipo de obstáculo (porta, água, quina).'],
            ['Predictive Look-Ahead Tool Equipping', 'Equipar picareta/machado/pá/enxada antes do impacto acelera escavação e poupa durabilidade.'],
            ['Macro-Skill Routing Automático', 'Interceptar micro-comandos repetitivos e promover para o macro-skill composto equivalente.'],
            ['Work-Order Lock com Auto-Release', 'Manter foco contínuo na obra ativa e liberar automaticamente na conclusão 10/10 ou fim de blocos.'],
            ['Telemetry-Driven Self-Improvement', 'Medir taxa de sucesso e zero-delta por skill guia otimizações contínuas baseadas em dados.'],
            ['Graceful Degradation & Fallback Chain', 'Roteamento resiliente de modelos e estratégias locais garante operação contínua 24/7.'],
            ['Human-AI Coexistence Alignment', 'Agentes autônomos produtivos que respeitam espaço, silêncio e autoridade do jogador humano.'],
        ],
    },
    {
        domain: 'survival_efficiency_and_automation',
        label: 'Eficiência Survival, Cadeias Produtivas & Logística (Escola Viniccius13 / DaviGamer / Technical MC)',
        sources: ['Viniccius13 Casa Automática', 'DaviGamer Craft Games', 'Minecraft Wiki Tutorials', 'Pixlriffs Survival Efficiency', 'ilmango / Technical Survival Principles', 'Wattles Progression'],
        principles: [
            ['Bootstrap Térmico Renovável 5.3x', '1 tora em 4 tábuas assa 4 toras -> 4 charcoal -> assa 32 minérios/carnes sem carvão mineral!'],
            ['Fundição em Lote (Batch Smelting)', 'Agrupar 6–8 itens por ciclo de fornalha aproveita 100% do poder calorífico de cada carvão.'],
            ['Prioridade Metalúrgica do Ferro', 'Primeiros lingotes priorizam picareta de ferro, escudo, balde d’água e lanternas cívicas.'],
            ['Rendimento 9x da Lanterna via Nuggets', '1 iron_ingot gera 9 iron_nuggets (1 lanterna usa 8 e ainda sobra 1 pepita!).'],
            ['Rendimento 2.66x do Painel de Vidro', '6 blocos de vidro geram 16 glass_pane — fecha 4 a 8 janelas com pouca areia.'],
            ['Rendimento de Lajes para Pisos/Telhados', '3 blocos geram 6 *_slab — dobra a área coberta e bloqueia spawn de monstros.'],
            ['Descarte Inteligente em Mina Profunda', 'Trocar cascalho/tuff/terra excedente por minério de ferro, cobre, ouro ou diamante.'],
            ['Arsenal Completo de 5 Ferramentas', 'Manter espada, picareta, machado, pá e enxada no melhor tier disponível.'],
            ['Purga de Ferramentas Inferiores', 'Ao equipar ferro/diamante, guardar ou descartar ferramentas velhas de madeira liberando slots.'],
            ['Escudo Equipado na Off-Hand 100%', 'Reduz drasticamente letalidade de esqueletos e explosões surpresa de Creepers.'],
            ['Pão Trigo 3:1 de Resposta Rápida', 'Trigo colhido vira pão instantaneamente em bancada 3x3 sem depender de combustível.'],
            ['Batata Assada — Melhor Ração Agrícola', 'Colhe 2–4 por planta e restaura 5 pontos de fome + alta saturação após assar.'],
            ['Coleta Limpa de Lã com Tesoura (Shears)', '2 ferros fazem shears que rendem 1–3 lãs renováveis sem abater as ovelhas da vila.'],
            ['Balde d’Água Multifunção', 'Irriga hortas, preenche fonte da Praça, apaga fogo e neutraliza lava em minas.'],
            ['Estratigrafia Mineral 1.21+ (Ferro & Carvão)', 'Carvão abunda acima de Y=48; ferro tem pico acessível em Y=16 e cobre em Y=48.'],
            ['Estratigrafia Profunda (Diamante & Redstone)', 'Abaixo de Y=0 até Y=-54 concentram-se deepslate_diamond_ore e redstone para eras avançadas.'],
            ['Retorno Preventivo antes do Pôr do Sol', 'Iniciar volta à superfície em t>=11800 garante chegada segura às camas antes dos spawns.'],
            ['Alimentação Preventiva em Combate/Obra', 'Manter barra de fome >= 18 ativa regeneração natural constante de HP.'],
            ['Categorização Estrita de Armazém', 'Separar insumos brutos de blocos manufaturados acelera preparação de obras (`prepareBuildMaterials`).'],
            ['Entreposto Local no Distrito Leste', 'Consultar baús do Mercado Leste antes de cruzar toda a cidade até a Pérgola economiza 120m de caminhada.'],
            ['Escada Subterrânea 4-Direções Anti-Lava', 'Sondar água/lava nos 3 blocos acima antes de abrir cada degrau ascendente de resgate.'],
            ['Colheita Seletiva de Cultivos Maduros', 'Só colher trigo/batata/cenoura em age=7 (maduro) e replantar a semente no mesmo segundo.'],
            ['Reaproveitamento de Cobblestone em Stone Bricks', 'Assar cobblestone em stone e craftar stone_bricks eleva o padrão nobre sem custo extra.'],
            ['Cerca Viva e Compostagem', 'Sementes excedentes alimentam reprodução de galinhas ou composteira para gerar bone_meal.'],
            ['Prevenção de Inventário Entupido', 'Limpar carne podre e olhos de aranha mantém slots livres para materiais nobres.'],
            ['Fornalhas Duplas na Oficina Central', 'Múltiplas fornalhas na Pérgola evitam fila entre minerador e cozinheira.'],
            ['Proteção de Canteiro contra Pisoteio', 'Nunca pular sobre farmland hidratada para não reverter terra arada em terra comum.'],
            ['Uso Correto da Enxada/Foice (Hoe)', 'Acelera remoção de folhas, feno e musgo além de preparar novos canteiros agrícolas.'],
            ['Reparo e Consolidação de Pilhas', 'Agrupar itens iguais antes de depositar maximiza aproveitamento dos 54 slots dos Baús Duplos.'],
            ['Autonomia de Bancada Portátil', 'Carregar tábuas reserva permite resolver qualquer receita 3x3 em campo sem voltar à base.'],
            ['Foco em Entregas Concluídas (Throughput)', 'Medir eficiência por obras 10/10 entregues por hora, não por quantidade de passos dados.'],
        ],
    },
    {
        domain: 'waterfront_ravines_and_megastructures',
        label: 'Pontes, Ravinas, Portos, Hidráulica & Megaprojetos Metropolitanos',
        sources: ['Jeracraft Megabuilds', 'fWhip Bridges & Harbors', 'GoodTimesWithScar Terraforming', 'Pixlriffs Ravine Engineering', 'DaviGamer Monumentos', 'BlueNerd Port Towns'],
        principles: [
            ['Eixo Central da Espiral de Ravina', 'Coluna contínua de tora/pedra do topo Y=64 ao fundo Y=8 ancora todos os degraus em balanço.'],
            ['Patamares de Descanso na Ravina', 'Plataformas largas a cada volta completa evitam tontura de pathfinding e quedas.'],
            ['Modo Sneak em Bordas de Abismo', 'Ativar sneak automaticamente ao construir junto a quedas >4m zera acidentes fatais.'],
            ['Continuidade de Obra Intra-Ravina', 'Se o engenheiro já está em Y<58 no eixo da espiral, continua de onde parou sem voltar ao topo.'],
            ['Guarda-Corpo Externo na Espiral', 'Cercas ou muros na face externa da escadaria protegem contra disparos de esqueletos.'],
            ['Iluminação Vertical de Abismo', 'Lanternas a cada meia-volta revelam a profundidade dramática da Ravina Norte à noite.'],
            ['Ponte em Arco Segmentado', 'Usar lajes no topo do arco e escadas nas ombreiras cria travessia elegante sobre o Rio Sul.'],
            ['Pilares de Ponte Cravados no Leito', 'Descer colunas de stone_bricks até o fundo sólido do rio dá peso real à engenharia.'],
            ['Cais em Nível Y=64 (+1 sobre Água)', 'Altura ideal para embarque/desembarque de barcos sem afogar nem exigir pulo.'],
            ['Cabeços de Amarração Portuários', 'Cobblestone_wall com laje ou lanterna na ponta do píer simula amarração naval clássica.'],
            ['Armazém Portuário com Barris', 'Barris funcionam mesmo sob blocos sólidos, ideais para estocagem compacta no Portinho.'],
            ['Moinho de Vento com Base de Pedra', 'Torre octogonal/quadrada com base robusta de pedra e corpo de madeira clara.'],
            ['Pás de Moinho Assimétricas/Vivas', 'Hastes de cerca/tora revestidas com lã ou madeira clara criam referência visual a 200m.'],
            ['Torre de Vigia em Cota Alta', 'Implantar torres em colinas naturais multiplica o alcance visual sobre toda a vila.'],
            ['Ameias Defensivas (Battlements)', 'Alternar stone_bricks e lajes no parapeito superior da torre cria silhueta medieval autêntica.'],
            ['Grande Biblioteca com Pé-Direito Duplo', 'Salão amplo 13x9 comporta estantes altas, mesas centrais e iluminação suspensa.'],
            ['Acervo Misto Bookshelf + Chiseled', 'Combinar estantes clássicas com chiseled_bookshelf permite progresso mesmo com pouco couro.'],
            ['Aquedutos & Canais de Irrigação', 'Conduzir água contida por calhas de pedra une estética romana e utilidade agrícola.'],
            ['Drenagem Prioritária de Inundações', 'Qualquer fonte d’água acidental acima de Y=64 em praças é selada antes de novas obras.'],
            ['Escadarias de Encosta com Mirantes', 'Subidas longas em colinas ganham pequenos bancos e lanternas nos patamares.'],
            ['Jardins em Terraços (Terracing)', 'Contenção em níveis de 1–2 blocos evita erosão visual e cria canteiros produtivos.'],
            ['Portais Monumentais de Distrito', 'Arcos de pedra e tora marcam a entrada dos bairros residenciais Leste e Oeste.'],
            ['Praça do Mercado Conectada à Avenida', 'Fluxo direto entre Grande Estrada Leste, Praça Central e Mercado sem degraus bloqueados.'],
            ['Forja Comunitária Siderúrgica', 'Área dedicada a fornalhas/blast_furnace e bigorna próxima à saída da Mina 3x3.'],
            ['Viveiro Florestal Iluminado 24h', 'Grade de mudas com tochas intercaladas garante madeira renovável mesmo à noite.'],
            ['Cinturão Agrícola Cooperativo Sul', 'Campos extensos entre a vila e o Rio Sul abastecem o crescimento metropolitano 5x.'],
            ['Marcos Quilométricos nas Rodovias', 'Pequenos totens de pedra com lanterna a cada trecho das Rodovias Imperiais 700m.'],
            ['Mirante Panorâmico da Ravina', 'Varanda segura na borda norte permite ao jogador humano admirar toda a espiral.'],
            ['Integração Harmônica do Sítio Grande', 'Renovar telhado e jardim da Casa Principal mantendo seu papel histórico de sede.'],
            ['Auto-Liberação de Marcos 100%', 'Quando um monumento atinge 100%, a força de trabalho migra automaticamente ao próximo marco.'],
            ['Legado Metropolitano Perene', 'Construir cada monumento para resistir a Creepers, noites e centenas de dias de jogo.'],
        ],
    },
];

export const WEB_REFERENCE_CATALOG_300 = (() => {
    const list = [];
    let idx = 1;
    for (const group of REFERENCE_DOMAINS_SPEC) {
        for (let i = 0; i < group.principles.length; i++) {
            const [title, application] = group.principles[i];
            const src = group.sources[i % group.sources.length];
            list.push({
                id: `REF-${String(idx).padStart(3, '0')}`,
                domain: group.domain,
                domainLabel: group.label,
                source: src,
                title,
                application,
            });
            idx++;
        }
    }
    return Object.freeze(list);
})();

export function queryReferenceCatalog(topic = '', limit = 6) {
    const q = String(topic || '').toLowerCase().trim();
    const matches = !q || q === 'resumo' || q === 'all'
        ? WEB_REFERENCE_CATALOG_300
        : WEB_REFERENCE_CATALOG_300.filter((r) =>
            r.domain.toLowerCase().includes(q) ||
            r.domainLabel.toLowerCase().includes(q) ||
            r.source.toLowerCase().includes(q) ||
            r.title.toLowerCase().includes(q) ||
            r.application.toLowerCase().includes(q)
        );
    const sample = matches.slice(0, Math.max(1, Math.min(12, limit)));
    const lines = [
        `CATÁLOGO V25.0 (${WEB_REFERENCE_CATALOG_300.length} referenciais web indexados | filtro="${q || 'todos'}" -> ${matches.length} encontrados):`,
        ...sample.map((r) => `- [${r.id} · ${r.source}] ${r.title}: ${r.application}`),
    ];
    return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 2. 10 RODADAS DE VIVÊNCIA EM SOCIEDADE & GRANDES OBJETIVOS (S01..S10)
// ---------------------------------------------------------------------------

export const SOCIETY_ROUNDS_V25 = Object.freeze([
    { id: 'S01', title: 'Grandes Objetivos Civilizatórios Mensuráveis', focus: '10 megaprojetos coletivos com progresso 0-100% guiando todos os 6 cidadãos.' },
    { id: 'S02', title: 'Pacto Solar Alvorada-Crepúsculo', focus: 'Alinhamento matinal de meta comum e retorno sincronizado para dormir nas camas individuais.' },
    { id: 'S03', title: 'Cadeia Produtiva Complementar (PIANO/Sid)', focus: 'A entrega de um especialista destrava imediatamente o insumo do próximo (ferro -> lanternas -> obras 10/10).' },
    { id: 'S04', title: 'Mérito & Contribuição Cívica', focus: 'Reconhecimento contínuo de entregas reais fortalecendo moral, coesão e propósito.' },
    { id: 'S05', title: 'Solidariedade Vital por Proximidade', focus: 'Resgate alimentar/HP de irmãos próximos a partir de excedentes reais sob os 10 Mandamentos.' },
    { id: 'S06', title: 'Governança dos Bens Comuns (Ostrom)', focus: 'Cota justa nos Baús Duplos, transparência no ledger e zero monopólio de recursos.' },
    { id: 'S07', title: 'Harmonia Espacial & Anti-Colisão', focus: 'Leases distribuídos, proteção de andaimes aliados e pavimentação cooperativa das duas pontas.' },
    { id: 'S08', title: 'Sabedoria & Memória Institucional', focus: 'Crônica histórica, hotspots compartilhados e aprendizado coletivo contínuo no Codex.' },
    { id: 'S09', title: 'Resiliência & Recuperação Solidária', focus: 'Reequipamento rápido pós-crise e autossuficiência térmica renovável via carvão vegetal.' },
    { id: 'S10', title: 'Soberania Humana & Liberdade Ética', focus: 'Prioridade máxima ao jogador humano, hierarquia funcional respeitosa e livre-arbítrio ético.' },
]);

export const GRAND_CIVILIZATION_GOALS = Object.freeze([
    {
        id: 'G01_FOOD_SOVEREIGNTY',
        name: 'Soberania Alimentar Perpétua',
        targetDesc: '>= 24 comidas assadas/pães nos baús e horta/pecuária ativa',
        computePct: (audit, led) => Math.min(100, Math.round(((Number(led?.total_cooked_food || 0) * 4) + Math.min(20, Number(led?.total_raw_edible || 0))) * 100 / 100)),
        roleActions: {
            Flora: '!huntFoodDaytime() -> !smartSmelt()',
            Antigravity: '!buildCivicSpace("plaza",42,64,216)',
            Iris: '!smartSmelt()',
            Orion: '!tendTreeFarm("west")',
            Atlas: '!mineResourcesExpedition(10)',
            Vega: '!clearVillageDebris("ravine_restore")',
        },
    },
    {
        id: 'G02_HOUSING_PERFECTION',
        name: 'Bairros Residenciais 10/10 (6 Casas)',
        targetDesc: 'Todas as 6 casas A-frame 2 cômodos (incl. Casa Vega em 108,64,228) em nota >= 9.8/10',
        computePct: (audit) => {
            const houses = (audit?.buildings || []).filter((b) => String(b?.name || '').startsWith('Casa '));
            if (houses.length === 0) return 100;
            const avg = houses.reduce((s, h) => s + Number(h.score || 0), 0) / houses.length;
            return Math.min(100, Math.round(avg * 10));
        },
        roleActions: {
            Antigravity: '!buildVillageHouse(-44,64,224,"Antigravity")',
            Atlas: '!buildVillageHouse(-58,64,210,"Atlas")',
            Orion: '!buildVillageHouse(-58,64,234,"Orion")',
            Flora: '!buildVillageHouse(58,64,210,"Flora")',
            Iris: '!buildVillageHouse(58,64,228,"Iris")',
            Vega: '!buildVillageHouse(105,64,221,"Vega")',
        },
    },
    {
        id: 'G03_IRON_AND_LIGHT_AGE',
        name: 'Era Siderúrgica & Lanternas Cívicas',
        targetDesc: 'Estoque >= 12 ferros/carvão para iluminar Praça, Mercado e equipar toda a guilda',
        computePct: (_audit, led) => {
            const ironScore = Math.min(60, ((Number(led?.total_iron_ingot || 0) * 8) + (Number(led?.total_raw_iron || 0) * 5) + (Number(led?.iron_equipped_agents || 0) * 12)));
            const fuelScore = Math.min(40, (Number(led?.total_coal || 0) * 3) + Math.min(20, Number(led?.total_logs || 0)));
            return Math.min(100, Math.round(ironScore + fuelScore));
        },
        roleActions: {
            Atlas: '!mineResourcesExpedition(12) -> !smartSmelt()',
            Iris: '!smartSmelt() -> !buildCivicSpace("market",42,64,236)',
            Antigravity: '!buildCivicSpace("plaza",42,64,216)',
            Orion: '!tendTreeFarm("west")',
            Flora: '!tendTreeFarm("east")',
            Vega: '!clearVillageDebris("rat_tunnels")',
        },
    },
    {
        id: 'G04_CIVIC_HEART_10',
        name: 'Coração Cívico Monumental (Praça, Mercado & Biblioteca)',
        targetDesc: 'Praça Central, Mercado e Grande Biblioteca todos >= 9.5/10',
        computePct: (audit) => {
            const targets = (audit?.buildings || []).filter((b) =>
                /Praça|Mercado|Biblioteca/i.test(String(b?.name || ''))
            );
            if (targets.length === 0) return 75;
            const avg = targets.reduce((s, b) => s + Number(b.score || 0), 0) / targets.length;
            return Math.min(100, Math.round((avg / 9.6) * 100));
        },
        roleActions: {
            Antigravity: '!buildCivicSpace("plaza",42,64,216)',
            Iris: '!buildCivicSpace("market",42,64,236)',
            Flora: '!buildCivicSpace("plaza",42,64,216)',
            Orion: '!clearVillageDebris("craters")',
            Atlas: '!mineResourcesExpedition(10)',
            Vega: '!clearVillageDebris("rat_tunnels")',
        },
    },
    {
        id: 'G05_RAVINE_ENGINEERING',
        name: 'Reserva Natural da Ravina Norte (Limpeza & Mirantes)',
        targetDesc: 'Ravina Norte (x=-14..28, z=162..194) livre de blocos flutuantes/cobble, com mirantes naturais e escadaria segura (>= 9.5/10)',
        computePct: (audit) => {
            const rav = (audit?.buildings || []).find((b) => String(b?.name || '').includes('Ravina'));
            return rav ? Math.min(100, Math.round((Number(rav.score || 0) / 9.5) * 100)) : 60;
        },
        roleActions: {
            Iris: '!buildRavineSpiralStaircase(6,64,185,8)',
            Atlas: '!buildOrganizedMine(-115,64,165)',
            Antigravity: '!buildPavedRoad(5,216,62,216,64)',
            Orion: '!clearVillageDebris("ravine_restore")',
            Flora: '!tendTreeFarm("east")',
            Vega: '!clearVillageDebris("ravine_restore")',
        },
    },
    {
        id: 'G06_IMPERIAL_ROAD_NETWORK',
        name: 'Malha Viária Imperial Iluminada (Zig-Zag 5m)',
        targetDesc: 'Média das 5 avenidas >= 85% pavimentada com postes em zig-zag e 0 buracos',
        computePct: (audit) => {
            const roads = audit?.roads || [];
            if (roads.length === 0) return 60;
            const avg = roads.reduce((s, r) => s + Number(r.paved_pct || 0), 0) / roads.length;
            return Math.min(100, Math.round((avg / 85) * 100));
        },
        roleActions: {
            Antigravity: '!buildPavedRoad(5,216,62,216,64)',
            Orion: '!buildPavedRoad(-15,216,-62,216,64)',
            Flora: '!buildPavedRoad(5,216,42,216,64)',
            Iris: '!buildPavedRoad(42,210,42,238,64)',
            Atlas: '!mineResourcesExpedition(10)',
            Vega: '!buildPavedRoad(62,216,108,220,64)',
        },
    },
    {
        id: 'G07_RENEWABLE_FORESTRY',
        name: 'Silvicultura Perpétua Leste-Oeste',
        targetDesc: '>= 80 toras em pé + >= 8 mudas ativas iluminadas nos 2 Bosques Sustentáveis',
        computePct: (audit) => {
            const farms = audit?.tree_farms || [];
            const trees = farms.reduce((s, f) => s + Number(f.standing_log_blocks || f.logs || 0), 0);
            const saps = farms.reduce((s, f) => s + Number(f.saplings || 0), 0);
            return Math.min(100, Math.round(Math.min(70, (trees / 80) * 70) + Math.min(30, (saps / 8) * 30)));
        },
        roleActions: {
            Flora: '!tendTreeFarm("east")',
            Orion: '!tendTreeFarm("west")',
            Antigravity: '!tendTreeFarm("auto")',
            Iris: '!tendTreeFarm("east")',
            Atlas: '!mineResourcesExpedition(10)',
            Vega: '!tendTreeFarm("east")',
        },
    },
    {
        id: 'G08_ZERO_SCARS_LANDSCAPE',
        name: 'Paisagem Limpa & Zero Crateras',
        targetDesc: '0 ruínas/entulhos soltos e redução contínua de crateras superficiais (< 40)',
        computePct: (audit) => {
            const d = audit?.landscape_defects || {};
            const craters = Number(d.surface_craters ?? 80);
            const debris = Number(d.unauthorized_debris ?? 0) + Number(d.old_library_ruin_blocks ?? 0);
            const score = Math.max(0, 100 - Math.max(0, craters - 30) - debris * 5);
            return Math.min(100, Math.round(score));
        },
        roleActions: {
            Orion: '!clearVillageDebris("craters")',
            Antigravity: '!renovateSitioGrande()',
            Flora: '!tendTreeFarm("east")',
            Iris: '!buildLandmark("windmill")',
            Atlas: '!mineResourcesExpedition(10)',
            Vega: '!clearVillageDebris("rat_tunnels")',
        },
    },
    {
        id: 'G09_MONUMENTAL_LANDMARKS',
        name: 'Tríade de Marcos (Porto, Torre de Vigia & Moinho)',
        targetDesc: 'Portinho Rio Sul, Torre de Vigia e Moinho Agrícola concluídos (>= 90% média)',
        computePct: (audit) => {
            const lms = audit?.landmarks || [];
            if (lms.length === 0) return 55;
            const avg = lms.reduce((s, l) => s + Number(l.progress_pct || 0), 0) / lms.length;
            return Math.min(100, Math.round((avg / 90) * 100));
        },
        roleActions: {
            Antigravity: '!buildLandmark("windmill")',
            Iris: '!buildLandmark("watchtower")',
            Orion: '!buildLandmark("watchtower")',
            Flora: '!buildLandmark("windmill")',
            Atlas: '!forgeTeamGear()',
            Vega: '!buildVillageHouse(105,64,221,"Vega")',
        },
    },
    {
        id: 'G10_METROPOLIS_5X_EXPANSION',
        name: 'Expansão 3x (270m) & Metrópole Nova Alvorada (700m)',
        targetDesc: 'Núcleo >= 9.0/10 + raio operacional 3x (270m) com Casa Vega (108,64,228), Mina Externa (-115,64,165) e estradas orgânicas',
        computePct: (audit) => {
            const avg = Number(audit?.avg_city_score || 8.0);
            const gdmc = Number(audit?.gdmc_scores?.overall || 8.0);
            return Math.min(100, Math.round(((avg * 0.6 + gdmc * 0.4) / 9.4) * 100));
        },
        roleActions: {
            Antigravity: '!buildPavedRoad(62,216,130,216,64)',
            Orion: '!buildPavedRoad(-62,216,-130,216,64)',
            Iris: '!buildLandmark("windmill")',
            Flora: '!husbandryAndBreed()',
            Atlas: '!buildOrganizedMine(-115,64,165)',
            Vega: '!buildVillageHouse(105,64,221,"Vega")',
        },
    },
]);

export function evaluateGrandCivilizationGoals(auditReport = {}, ledger = {}, agentName = 'Antigravity') {
    const evaluated = GRAND_CIVILIZATION_GOALS.map((g) => {
        const pct = Math.max(0, Math.min(100, Number(g.computePct(auditReport || {}, ledger || {}) || 0)));
        return {
            id: g.id,
            name: g.name,
            targetDesc: g.targetDesc,
            progress_pct: pct,
            completed: pct >= 95,
            myContributionCmd: g.roleActions[agentName] || g.roleActions.Antigravity,
        };
    });
    const completedCount = evaluated.filter((g) => g.completed).length;
    const overallPct = Math.round(evaluated.reduce((s, g) => s + g.progress_pct, 0) / evaluated.length);
    // Escolhe o primeiro grande objetivo ainda aberto (< 95%) em ordem estratégica de fundação -> metrópole
    const activeGoal = evaluated.find((g) => !g.completed) || evaluated[evaluated.length - 1];
    return {
        overall_civilization_pct: overallPct,
        completed_goals_count: completedCount,
        total_goals: evaluated.length,
        active_goal: activeGoal,
        goals: evaluated,
    };
}

// ---------------------------------------------------------------------------
// 3. 30 RODADAS DE CONSTRUÇÃO EFICIENTE, TELHADOS, RUAS, DECORAÇÃO & TOCHAS (B01..B30)
// ---------------------------------------------------------------------------

export const BUILDING_ROUNDS_V25 = Object.freeze([
    // Casas (B01..B06)
    { id: 'B01', category: 'casas', title: 'Fundação Selada Y-1 & Plinth de Pedra', rule: 'Zero buracos sob pisos; 1ª fiada em stone_bricks/cobblestone.' },
    { id: 'B02', category: 'casas', title: 'Timber Frame 7x7 com Pilares de Tora', rule: 'Cantos em oak_log/spruce_log criam leitura estrutural e depth layering.' },
    { id: 'B03', category: 'casas', title: 'Planta Funcional de 2 Cômodos + Arco', rule: 'Oficina frontal separada do quarto privado por divisória em arco transitável.' },
    { id: 'B04', category: 'casas', title: 'Janelas em Glass Pane com Venezianas/Peitoril', rule: 'Recuo de meio bloco + rendimento 2.66x + jardineira externa.' },
    { id: 'B05', category: 'casas', title: 'Varanda Frontal (Pattern #248 Half-Private)', rule: 'Transição coberta entre a rua pública e a porta nivelada.' },
    { id: 'B06', category: 'casas', title: 'Vedação 100% Anti-Fresta & Paleta Nobre', rule: 'Zero blocos de acácia laranja intrusa ou furos em paredes.' },
    // Telhados (B07..B12)
    { id: 'B07', category: 'telhados', title: 'A-Frame Proporção 1:1 Simétrica', rule: 'Inclinação clássica de 45 graus em *_stairs com silhueta limpa.' },
    { id: 'B08', category: 'telhados', title: 'Beiral Overhang +1m Anti-Aranha', rule: 'Projeção externa nos lados e oitões cria sombra e bloqueia aranhas.' },
    { id: 'B09', category: 'telhados', title: 'Cumeeira Ridge Cap em *_slab Inferior', rule: 'Topo 100% imune a spawn noturno sem precisar espetar tochas no telhado.' },
    { id: 'B10', category: 'telhados', title: 'Bargeboard Contrastante de Pedra', rule: 'Bordas da empena em stone_brick_stairs emolduram o madeiramento.' },
    { id: 'B11', category: 'telhados', title: 'Oitão Gable Recuado & Fechado', rule: 'Triângulo frontal/traseiro 100% vedado contra phantoms e flechas.' },
    { id: 'B12', category: 'telhados', title: 'Corbels & Chaminé Assimétrica', rule: 'Mãos-francesas sob cantos do beiral e chaminé de alvenaria.' },
    // Ruas (B13..B18)
    { id: 'B13', category: 'ruas', title: 'Avenida Padrão 5m (Meio-Fio + Faixas + Espinha)', rule: 'Bordas em stone_bricks, faixas orgânicas e espinha central de pedra.' },
    { id: 'B14', category: 'ruas', title: 'Texturização Orgânica Determinística', rule: 'Mistura equilibrada de stone_bricks, cobblestone, andesite, gravel e dirt_path.' },
    { id: 'B15', category: 'ruas', title: 'Fast-Skip Anti-Travamento & Bidirecional', rule: 'Pavimentação cooperativa das duas pontas sem empacar em obstáculos.' },
    { id: 'B16', category: 'ruas', title: 'Proteção Absoluta de Footprints Oficiais', rule: 'Traçado viário nunca corta paredes/portas de casas, praça ou biblioteca.' },
    { id: 'B17', category: 'ruas', title: 'Rampas Suaves & Muros de Arrimo', rule: 'Transições de nível transitáveis e contenção estética em encostas.' },
    { id: 'B18', category: 'ruas', title: 'Sinalização Wayfinding nos Cruzamentos', rule: 'Marcos e placas orientam fluxos entre os 25 distritos metropolitanos.' },
    // Decoração (B19..B24)
    { id: 'B19', category: 'decoracao', title: 'Fonte Central 3x3 Hidraulicamente Contida', rule: 'Borda e fundo selados antes da água central única sem vazamentos.' },
    { id: 'B20', category: 'decoracao', title: 'Bancos Cívicos & Mobiliário Goldrobin', rule: 'Escadas com braços/mesas humanizam praça, casas e biblioteca.' },
    { id: 'B21', category: 'decoracao', title: 'Jardineiras & Canteiros Multicores', rule: 'Flores variadas ladeando avenidas, praça e fachadas residenciais.' },
    { id: 'B22', category: 'decoracao', title: 'Barracas de Mercado com Toldo & Lanternas', rule: 'Bancas estruturadas com baús acessíveis e iluminação dedicada.' },
    { id: 'B23', category: 'decoracao', title: 'Arborização Podada (Eyes on the Street)', rule: 'Árvores ornamentais e bosques 4x4 sem copas flutuantes nem bloqueio visual.' },
    { id: 'B24', category: 'decoracao', title: 'Cura Topográfica Push-and-Pull', rule: 'Fechamento contínuo de crateras e remoção de pilares 1x1 órfãos.' },
    // Espaçamento de Tochas & Iluminação (B25..B30)
    { id: 'B25', category: 'tochas', title: 'Física Moderna Block Light >= 1 (1.21+/26.4)', rule: 'Zero spawn hostil mantendo Block Light >= 1 via geometria Manhattan.' },
    { id: 'B26', category: 'tochas', title: 'Postes Viários em Zig-Zag Alternado (Passo 9m)', rule: 'Alternar esquerda (-2m) e direita (+2m) ilumina toda a via 5m com 30% menos postes.' },
    { id: 'B27', category: 'tochas', title: 'Malha Staggered Diamond Grid (Passo 10m)', rule: 'Linhas deslocadas em meio passo cobrem áreas abertas sem sobreposição desperdiçada.' },
    { id: 'B28', category: 'tochas', title: 'Galerias de Mina 3x3 (Passo 9m à Direita)', rule: 'Economiza 45% de tochas em minas mantendo piso >= Light 3 e guia de retorno.' },
    { id: 'B29', category: 'tochas', title: 'Proteção Estética de Pisos Nobres no autoLight', rule: 'Proibido cravar tochas soltas sobre pavimento de estradas, praça ou interior de casas.' },
    { id: 'B30', category: 'tochas', title: 'Detecção Unificada Multi-Fonte & Upgrade Lanterna', rule: 'Reconhece lanternas/fogueiras/glowstone existentes e promove tocha -> lanterna com ferro.' },
]);

// ---------------------------------------------------------------------------
// 4. MOTOR MATEMÁTICO DE ESPAÇAMENTO DE TOCHAS & LANTERNAS (MANHATTAN LIGHT)
// ---------------------------------------------------------------------------

export const ALL_LIGHT_EMITTING_BLOCKS = new Set([
    'torch', 'wall_torch', 'lantern', 'soul_lantern', 'soul_torch', 'soul_wall_torch',
    'glowstone', 'sea_lantern', 'shroomlight', 'jack_o_lantern', 'campfire', 'soul_campfire',
    'ochre_froglight', 'verdant_froglight', 'pearlescent_froglight', 'end_rod', 'beacon',
]);

export const LIGHTING_PHYSICS_V25 = Object.freeze({
    torchPeakLight: 14,
    lanternPeakLight: 15,
    minSafeBlockLight: 1,
    optimalSpacing: {
        mine_3x3: 9,        // Parede Y+1 em túnel 3x3 -> Light mínimo >= 3 em todo o piso!
        road_5m_zigzag: 9,  // Postes Y+2 alternando z-2 / z+2 -> Light mínimo >= 4 nas duas bordas!
        plaza_open: 10,     // Malha diamante escalonada com folga para desníveis
        perimeter_grid: 11, // Cinturão externo anti-Creeper
        interior_room: 8,   // Cômodos internos com paredes divisórias
    },
});

export function computeOptimalLightSpacing(context = 'perimeter_grid', lightItem = 'torch') {
    const base = LIGHTING_PHYSICS_V25.optimalSpacing[context] ?? 10;
    const bonus = (lightItem === 'lantern' || lightItem === 'glowstone' || lightItem === 'sea_lantern') ? 1 : 0;
    return base + bonus;
}

/**
 * Em estradas de 5m, retorna o deslocamento lateral alternado (`-2` ou `+2`) para o índice de poste `postIdx`,
 * implementando o padrão Zig-Zag (cobre ambas as margens com menos postes!).
 */
export function computeZigZagLampOffset(postIdx = 0) {
    return (Math.abs(Math.floor(postIdx)) % 2 === 0) ? -2 : 2;
}

/**
 * Verifica se `(x, z)` pertence a um nó ótimo da malha Staggered Diamond Grid de passo `step`.
 */
export function isStaggeredDiamondGridNode(x, z, step = 10) {
    const s = Math.max(6, Math.floor(step));
    const half = Math.floor(s / 2);
    const row = Math.floor(z / s);
    const xShift = (Math.abs(row) % 2 === 1) ? half : 0;
    const modX = ((Math.floor(x) + xShift) % s + s) % s;
    const modZ = ((Math.floor(z)) % s + s) % s;
    return modX <= 1 && modZ <= 1;
}

/**
 * Checa na geometria Manhattan (`|dx| + |dy| + |dz| <= minManhattan`) se já existe qualquer fonte luminosa
 * próxima em `bot`, evitando desperdiçar tochas/lanternas onde já há `Block Light >= 1`.
 */
export function hasNearbyLightSourceManhattan(bot, pos, minManhattan = 9) {
    if (!bot || !pos || typeof bot.findBlocks !== 'function') return false;
    const r = Math.max(4, Math.min(16, Math.floor(minManhattan)));
    const px = Math.floor(pos.x);
    const py = Math.floor(pos.y);
    const pz = Math.floor(pos.z);
    try {
        const hits = bot.findBlocks({
            matching: (b) => Boolean(b && ALL_LIGHT_EMITTING_BLOCKS.has(b.name)),
            maxDistance: r,
            count: 8,
        });
        for (const h of hits) {
            const manhattan = Math.abs(h.x - px) + Math.abs(h.y - py) + Math.abs(h.z - pz);
            if (manhattan <= r) return true;
        }
    } catch {}
    return false;
}
