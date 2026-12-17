/**
 * RoofArchitectureCodex v47.0 — 50 Evidências Arquitetônicas de Telhados no Minecraft
 * Sintetizadas de referências reais da comunidade (Grian Build School, BlueNerd, TheMythicalSausage,
 * Folli, DaviGamer Craft Games, r/DetailCraft, Minecraft Wiki Roof Guide, GrabCraft, PlanetMinecraft e TheBlockAtlas).
 *
 * Objetivo prático: eliminar definitivamente telhados em "grelha aberta" (faixas puladas de 2 em 2)
 * e telhados "denteados" (escadas giradas em facing aleatório), garantindo orientação exata de cada
 * bloco *_stairs, continuidade 1:1 / 1:2, beirais com profundidade, cumeeira homogênea e frontões fechados.
 */

export const ROOF_MASTERY_50_EVIDENCES_V47 = Object.freeze([
    // I. Geometria, Inclinação (Pitch) & Continuidade Estrutural (RF-01..RF-08)
    { id: 'RF-01', source: 'Grian Build School', group: 'Geometria & Pitch', rule: 'Telhado de duas águas (Gable) clássico usa inclinação 1:1 (45°): cada passo horizontal para dentro sobe exatamente 1 bloco vertical.' },
    { id: 'RF-02', source: 'Minecraft Roof Pitch Chart', group: 'Geometria & Pitch', rule: 'NUNCA pule fileiras de 2 em 2 deixando fendas abertas (efeito grelha/churrasqueira): toda coluna (x, z) do telhado deve ter cobertura contínua.' },
    { id: 'RF-03', source: 'Minecraft Roof Pitch Chart', group: 'Geometria & Pitch', rule: 'Em edifícios largos (>= 11 blocos), inclinação suave 1:2 (~26.5°) alternando laje/escada evita telhados excessivamente altos.' },
    { id: 'RF-04', source: 'BlueNerd Medieval Guide', group: 'Geometria & Pitch', rule: 'Largura ímpar (7, 9, 11, 13 blocos) converge perfeitamente para uma cumeeira central de 1 bloco único.' },
    { id: 'RF-05', source: 'Minecraft Wiki Roof Guide', group: 'Geometria & Pitch', rule: 'Largura par (8, 10, 12 blocos) termina em cumeeira dupla de 2 blocos selada com lajes (*_slab) niveladas.' },
    { id: 'RF-06', source: 'Nordic/Viking Roof Guide', group: 'Geometria & Pitch', rule: 'Telhados nórdicos/góticos usam inclinação 2:1 (63°) alternando bloco cheio + escada na mesma coluna para silhueta imponente.' },
    { id: 'RF-07', source: 'Grian Build School', group: 'Geometria & Pitch', rule: 'Telhado Gambrel (celeiro/sítio) inicia íngreme nas laterais e suaviza próximo à cumeeira, maximizando espaço de sótão.' },
    { id: 'RF-08', source: 'r/DetailCraft', group: 'Geometria & Pitch', rule: 'Telhado A-Frame dramático desce até próximo à fundação, ideal para cabanas de madeira e mirantes.' },

    // II. Orientação Exata de Escadas (*_stairs facing) — Zero Efeito Denteado (RF-09..RF-15)
    { id: 'RF-09', source: 'Engenharia Mineflayer/Vanilla', group: 'Orientação de Escadas', rule: 'No Minecraft, *_stairs herda o facing da direção para onde o construtor está olhando (yaw) no instante exato de placeBlock.' },
    { id: 'RF-10', source: 'Engenharia Mineflayer/Vanilla', group: 'Orientação de Escadas', rule: 'Em telhados com cumeeira no eixo X (frente Norte/Sul): toda a água Norte (z < zRidge) DEVE ter facing="south" (subindo para o Sul).' },
    { id: 'RF-11', source: 'Engenharia Mineflayer/Vanilla', group: 'Orientação de Escadas', rule: 'Em telhados com cumeeira no eixo X: toda a água Sul (z > zRidge) DEVE ter facing="north" (subindo para o Norte).' },
    { id: 'RF-12', source: 'Engenharia Mineflayer/Vanilla', group: 'Orientação de Escadas', rule: 'Em telhados com cumeeira no eixo Z (frente Leste/Oeste): água Oeste usa facing="east" e água Leste usa facing="west".' },
    { id: 'RF-13', source: 'Auditoria Visual Mirantia', group: 'Orientação de Escadas', rule: 'Escadas giradas perpendicularmente (east/west numa água norte/sul) destroem a rampa lisa e criam aspecto denteado/castelado — devem ser removidas e recolocadas alinhadas.' },
    { id: 'RF-14', source: 'TheMythicalSausage', group: 'Orientação de Escadas', rule: 'Todas as escadas de uma mesma água devem ter half="bottom" na camada principal, reservando half="top" apenas para cornijas sob o beiral.' },
    { id: 'RF-15', source: 'Folli Tutorials', group: 'Orientação de Escadas', rule: 'Antes de colocar cada bloco de escada, o construtor deve alinhar o olhar (bot.look) e aguardar estabilização do vetor de direção.' },

    // III. Beirais, Cornijas & Escadas Invertidas (Overhangs) (RF-16..RF-22)
    { id: 'RF-16', source: 'Grian Build School', group: 'Beirais & Profundidade', rule: 'Regra do Beiral (Eaves): estender o telhado pelo menos 1 bloco além das paredes externas para projetar sombra real.' },
    { id: 'RF-17', source: 'BlueNerd Medieval Guide', group: 'Beirais & Profundidade', rule: 'Beiral Frontal/Traseiro (Gable Overhang): puxar a moldura externa do telhado 1 bloco à frente da parede da empena.' },
    { id: 'RF-18', source: 'TheMythicalSausage', group: 'Beirais & Profundidade', rule: 'Escadas Invertidas (Upside-Down Stairs) logo abaixo das escadas do beiral criam espessura estrutural e acabamento de cornija.' },
    { id: 'RF-19', source: 'r/DetailCraft', group: 'Beirais & Profundidade', rule: 'Mãos-francesas / Corbels (escadas invertidas ou muretas sob os cantos do beiral) dão sensação de peso sustentado.' },
    { id: 'RF-20', source: 'DaviGamer Craft Games', group: 'Beirais & Profundidade', rule: 'Pendurar lanternas sob as pontas do beiral ilumina a fachada sem poluir o gramado com excesso de tochas.' },
    { id: 'RF-21', source: 'TheBlockAtlas', group: 'Beirais & Profundidade', rule: 'Em sobrados/tavernas, o segundo andar pode avançar 1 bloco (jetty) apoiado por troncos horizontais e escadas invertidas.' },
    { id: 'RF-22', source: 'Folli Tutorials', group: 'Beirais & Profundidade', rule: 'Nunca encerrar um telhado rente à parede lisa — o contraste entre parede recuada e beiral saliente é a base da profundidade.' },

    // IV. Empenas Triangulares (Gable Walls) & Treliças Internas (RF-23..RF-29)
    { id: 'RF-23', source: 'Gable Wall Guide', group: 'Empenas & Treliças', rule: 'Toda extremidade de telhado de duas águas exige uma parede triangular fechada (empena/gable) acompanhando a inclinação até a cumeeira.' },
    { id: 'RF-24', source: 'TheMythicalSausage', group: 'Empenas & Treliças', rule: 'Recuar a empena 1 bloco atrás da moldura do telhado cria moldura tridimensional e sombra arquitetônica.' },
    { id: 'RF-25', source: 'Gable Wall Guide', group: 'Empenas & Treliças', rule: 'Viga Tirante (Tie Beam): tora descascada horizontal ligando as duas paredes opostas na base do telhado.' },
    { id: 'RF-26', source: 'Gable Wall Guide', group: 'Empenas & Treliças', rule: 'Viga Colarinho (Collar Beam): viga horizontal menor no terço superior do triângulo interno, dando realismo ao sótão.' },
    { id: 'RF-27', source: 'Gable Wall Guide', group: 'Empenas & Treliças', rule: 'Caibros/Mãos-francesas internos de madeira descascada quebram o vazio do teto visto de dentro da casa ou biblioteca.' },
    { id: 'RF-28', source: 'DaviGamer Craft Games', group: 'Empenas & Treliças', rule: 'Adicionar uma pequena janela/vitral ou cerca central na empena dá charme e ventilação visual ao sótão.' },
    { id: 'RF-29', source: 'GrabCraft Library Blueprints', group: 'Empenas & Treliças', rule: 'Na Grande Biblioteca, o pé-direito alto abobadado sob o telhado valoriza estantes altas e lanternas suspensas.' },

    // V. Cumeeira, Moldura de Borda (Trim) & Paleta Homogênea (RF-30..RF-37)
    { id: 'RF-30', source: 'PlanetMinecraft Mansions', group: 'Cumeeira & Paleta', rule: 'Cumeeira (Ridge) deve ser 100% contínua e de material homogêneo (ex.: toda em oak_slab ou dark_oak_slab — nunca metade madeira metade pedregulho aleatório).' },
    { id: 'RF-31', source: 'DaviGamer Craft Games', group: 'Cumeeira & Paleta', rule: 'Moldura de Borda (Stone Trim): usar stone_brick_stairs ou cobblestone_stairs APENAS nas duas bordas externas (xMin e xMax), preservando 100% madeira no miolo.' },
    { id: 'RF-32', source: 'BlueNerd Medieval Guide', group: 'Cumeeira & Paleta', rule: 'Contraste Parede vs. Telhado: paredes claras (carvalho/bétula) pedem telhado mais escuro (pinheiro/spruce ou carvalho escuro) e vice-versa.' },
    { id: 'RF-33', source: 'r/DetailCraft', group: 'Cumeeira & Paleta', rule: 'Regra 70-20-10 de textura: 70% bloco principal, 20% variante tonal próxima e 10% detalhe de borda/cumeeira — sem "salada" de blocos.' },
    { id: 'RF-34', source: 'r/DetailCraft', group: 'Cumeeira & Paleta', rule: 'Gradiente vertical opcional: tons levemente mais escuros no beiral inferior e madeira limpa próximo à cumeeira.' },
    { id: 'RF-35', source: 'GrabCraft Mansions', group: 'Cumeeira & Paleta', rule: 'Proibido deixar blocos de terra, andesito ou pedregulho solto sobre telhados (sobras de andaimes devem ser 100% desmontadas).' },
    { id: 'RF-36', source: 'r/DetailCraft', group: 'Cumeeira & Paleta', rule: 'Em mansões grandes, muretas ou lajes alinhadas sobre a cumeeira criam acabamento de telha de cumeeira medieval.' },
    { id: 'RF-37', source: 'PlanetMinecraft Libraries', group: 'Cumeeira & Paleta', rule: 'Manter a mesma espécie de madeira em todo o plano de cada água (nunca misturar acácia laranja com carvalho/pinheiro no mesmo plano).' },

    // VI. Lucarnas (Dormers), Chaminés & Telhados Cruzados (RF-38..RF-44)
    { id: 'RF-38', source: 'Grian Build School', group: 'Lucarnas & Chaminés', rule: 'Lucarnas (Dormers): janelas projetadas com mini-telhado de duas águas quebram grandes planos monótonos em mansões.' },
    { id: 'RF-39', source: 'TheMythicalSausage', group: 'Lucarnas & Chaminés', rule: 'Chaminé de pedra (pedregulho + tijolo de pedra + andesito) deve atravessar o telhado e subir 2–3 blocos acima da cumeeira.' },
    { id: 'RF-40', source: 'TheBlockAtlas', group: 'Lucarnas & Chaminés', rule: 'Fogueira (campfire) oculta no topo da chaminé com alçapões ou muretas cria fumaça viva e acolhedora.' },
    { id: 'RF-41', source: 'Grian Build School', group: 'Lucarnas & Chaminés', rule: 'Telhados cruzados (plantas em L ou T) criam águas-furtadas e silhueta orgânica de vila real.' },
    { id: 'RF-42', source: 'TheBlockAtlas Library', group: 'Lucarnas & Chaminés', rule: 'Clarabóia central discreta de vidro na biblioteca traz luz natural mantendo vedação total contra chuva.' },
    { id: 'RF-43', source: 'Folli Tutorials', group: 'Lucarnas & Chaminés', rule: 'Jardineiras sob janelas de lucarnas (alçapão + bloco de folha/flor) humanizam a fachada superior.' },
    { id: 'RF-44', source: 'TheMythicalSausage', group: 'Lucarnas & Chaminés', rule: 'Esculpir cuidadosamente as escadas ao redor da chaminé para que a pedra se integre ao telhado sem buracos.' },

    // VII. Aplicação Prática na Vila do Sítio Grande & Manutenção (RF-45..RF-50)
    { id: 'RF-45', source: 'Plano Diretor Sítio Grande', group: 'Aplicação na Vila', rule: 'Sítio Grande (x=-13..2, z=218..228): fechar integralmente as 4 faixas intermediárias (z=219, 221 em Y=70/71 facing=south; z=225, 227 em Y=71/70 facing=north).' },
    { id: 'RF-46', source: 'Plano Diretor Sítio Grande', group: 'Aplicação na Vila', rule: 'Grande Biblioteca (x=-12..0, z=236..244): realinhar todas as oak_stairs (norte=south, sul=north) e unificar a cumeeira Y=70 em 100% oak_slab.' },
    { id: 'RF-47', source: 'Plano Diretor Sítio Grande', group: 'Aplicação na Vila', rule: 'Casas individuais (7x7): manter A-frame simétrico com beiral de 1 bloco, empenas fechadas e 0 blocos flutuantes.' },
    { id: 'RF-48', source: 'Engenharia de Andaimes', group: 'Aplicação na Vila', rule: 'Construir telhados grandes por estações internas/perimetrais dentro de 3.8 blocos de alcance real e desmontar 100% dos andaimes ao sair.' },
    { id: 'RF-49', source: 'Logística Comunitária', group: 'Aplicação na Vila', rule: 'Abastecer-se antes nos baús comunitários (oak_slab, oak_stairs, spruce_stairs) evitando misturar pedregulho por falta de madeira na mochila.' },
    { id: 'RF-50', source: 'Auditoria Visual + 3D', group: 'Aplicação na Vila', rule: 'Um telhado só é considerado pronto (10/10) quando tem: 0 vãos abertos, 100% facing alinhado, cumeeira homogênea e 0 andaimes sobrando.' },
]);

/**
 * Converte o facing desejado de uma escada (*_stairs) para o yaw (em radianos) no Mineflayer.
 * No Minecraft/Mineflayer:
 *   - yaw = 0         -> olhando para o Norte (-Z) -> escada nasce facing='north' (sobe para o Norte)
 *   - yaw = Math.PI   -> olhando para o Sul (+Z)   -> escada nasce facing='south' (sobe para o Sul)
 *   - yaw = -Math.PI/2 -> olhando para o Leste (+X) -> escada nasce facing='east'  (sobe para o Leste)
 *   - yaw = Math.PI/2 -> olhando para o Oeste (-X) -> escada nasce facing='west'  (sobe para o Oeste)
 */
export function getYawForStairFacing(facing = 'south') {
    switch (String(facing || '').toLowerCase()) {
        case 'north': return 0;
        case 'south': return Math.PI;
        case 'east':  return -Math.PI / 2;
        case 'west':  return Math.PI / 2;
        default:      return Math.PI;
    }
}

/**
 * Gera planta completa de telhado de duas águas (Gable Roof) 100% contínuo (RF-01..RF-50),
 * sem faixas puladas, com facing exato de cada escada, moldura opcional nas bordas e cumeeira homogênea.
 */
export function buildCleanGableRoofBlueprint({
    x1,
    x2,
    z1,
    z2,
    yEave = 67,
    mainMat = 'oak_stairs',
    trimMat = null,
    ridgeMat = 'oak_slab',
    gableMat = 'oak_planks',
}) {
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minZ = Math.min(z1, z2);
    const maxZ = Math.max(z1, z2);
    const spanZ = maxZ - minZ;
    const midZ = (minZ + maxZ) / 2;
    const steps = [];

    for (let z = minZ; z <= maxZ; z++) {
        const distFromEdge = Math.min(z - minZ, maxZ - z);
        const y = yEave + distFromEdge;
        const isRidge = Math.abs(z - midZ) < 0.51;
        const facing = z < midZ ? 'south' : 'north';

        for (let x = minX; x <= maxX; x++) {
            const isBorderX = (x === minX || x === maxX);
            if (isRidge) {
                steps.push({ x, y, z, mat: ridgeMat, facing: null, role: 'ridge' });
            } else {
                steps.push({
                    x,
                    y,
                    z,
                    mat: (isBorderX && trimMat) ? trimMat : mainMat,
                    facing,
                    role: isBorderX ? 'trim' : 'slope',
                });
            }
        }

        // Frontões triangulares fechados (empenas) nas extremidades x=minX+1 e x=maxX-1 abaixo da rampa
        if (distFromEdge >= 1 && gableMat && (maxX - minX) >= 4) {
            for (const gx of [minX + 1, maxX - 1]) {
                for (let gy = yEave; gy < y; gy++) {
                    steps.push({ x: gx, y: gy, z, mat: gableMat, facing: null, role: 'gable' });
                }
            }
        }
    }

    return {
        bounds: { minX, maxX, minZ, maxZ, yEave, yPeak: yEave + Math.floor(spanZ / 2) },
        totalBlocks: steps.length,
        steps,
    };
}
