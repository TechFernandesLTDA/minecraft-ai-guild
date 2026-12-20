// Módulo puro (zero dependências externas) para geração de PIX BR Code (EMVCo / BCB)
// e QR Code SVG ISO/IEC 18004 (Byte Mode, ECC Level L, versões 1..10).
// Chave PIX oficial configurada pelo responsável: CPF 06875277913.

export const PIX_CPF_KEY = '06875277913';
export const PIX_CPF_FORMATTED = '068.752.779-13';
export const MIN_PIX_AMOUNT_BRL = 3.00;
export const MAX_PIX_AMOUNT_BRL = 10000.00;
export const MAX_PATRON_MESSAGE_CHARS = 300;
export const MAX_PATRON_NAME_CHARS = 32;

export function crc16CcittFalse(str) {
    const bytes = Buffer.from(String(str), 'utf8');
    let crc = 0xFFFF;
    for (let i = 0; i < bytes.length; i++) {
        crc ^= (bytes[i] << 8);
        for (let b = 0; b < 8; b++) {
            if ((crc & 0x8000) !== 0) {
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
            } else {
                crc = (crc << 1) & 0xFFFF;
            }
        }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(id, value) {
    const v = String(value);
    const len = Buffer.byteLength(v, 'utf8');
    if (len > 99) {
        throw new Error(`Campo EMV ${id} excede 99 bytes (${len}).`);
    }
    return `${id}${String(len).padStart(2, '0')}${v}`;
}

function toAsciiUpper(input, maxLen, fallback) {
    const cleaned = String(input || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9 .\-]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
    return cleaned || fallback;
}

export function normalizePixAmount(amountInput) {
    const raw = typeof amountInput === 'string'
        ? amountInput.replace(',', '.').trim()
        : amountInput;
    const amount = Number(raw);
    if (!Number.isFinite(amount)) {
        throw new Error('Informe um valor numérico válido em reais (mínimo R$ 3,00).');
    }
    const rounded = Math.round(amount * 100) / 100;
    if (rounded < MIN_PIX_AMOUNT_BRL) {
        throw new Error(`O valor mínimo de contribuição via PIX é R$ ${MIN_PIX_AMOUNT_BRL.toFixed(2).replace('.', ',')}.`);
    }
    if (rounded > MAX_PIX_AMOUNT_BRL) {
        throw new Error(`Valor máximo por envio é R$ ${MAX_PIX_AMOUNT_BRL.toFixed(2).replace('.', ',')}.`);
    }
    return rounded;
}

export function buildPixBrCode({
    amountBrl = MIN_PIX_AMOUNT_BRL,
    txid = 'MIRANTIA3D',
    merchantName = 'TECHFERNANDES',
    merchantCity = 'SAO PAULO',
    pixKey = PIX_CPF_KEY,
} = {}) {
    const amount = normalizePixAmount(amountBrl);
    const amountStr = amount.toFixed(2);
    const cleanTxid = String(txid || 'MIRANTIA3D').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || 'MIRANTIA3D';
    const cleanName = toAsciiUpper(merchantName, 25, 'TECHFERNANDES');
    const cleanCity = toAsciiUpper(merchantCity, 15, 'SAO PAULO');
    const cleanKey = String(pixKey || PIX_CPF_KEY).replace(/\D/g, '');
    if (cleanKey.length !== 11) {
        throw new Error('Chave PIX CPF inválida (esperado 11 dígitos).');
    }

    const merchantAccountInfo = tlv('00', 'br.gov.bcb.pix') + tlv('01', cleanKey);
    const additionalData = tlv('05', cleanTxid);
    const payloadWithoutCrc =
        tlv('00', '01') +
        tlv('26', merchantAccountInfo) +
        tlv('52', '0000') +
        tlv('53', '986') +
        tlv('54', amountStr) +
        tlv('58', 'BR') +
        tlv('59', cleanName) +
        tlv('60', cleanCity) +
        tlv('62', additionalData) +
        '6304';

    const crc = crc16CcittFalse(payloadWithoutCrc);
    return payloadWithoutCrc + crc;
}

export function sanitizePatronSubmission({ supporter, amountBrl, message } = {}) {
    const amount = normalizePixAmount(amountBrl);

    const cleanSupporter = String(supporter || '')
        .replace(/[\x00-\x1F\x7F]/g, ' ')
        .replace(/[<>[\]{}`$]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const supporterFinal = Array.from(cleanSupporter || 'Apoiador PIX').slice(0, MAX_PATRON_NAME_CHARS).join('').trim() || 'Apoiador PIX';

    let cleanMsg = String(message || '')
        .replace(/[\x00-\x1F\x7F]/g, ' ')
        .replace(/[`<>]/g, '')
        .replace(/\$\{/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    // Neutraliza tentativas de injeção de comando RCON (/setblock, /fill, /give, etc.) ou eval/newAction
    cleanMsg = cleanMsg
        .replace(/(^|\s)\/[a-zA-Z_][a-zA-Z0-9_:]*/g, '$1')
        .replace(/!(?:newAction|eval|exec|rcon|cmd|run|sudo|stop|restart|ban|op|deop|kick|fill|setblock|give|tp)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

    const charCount = Array.from(cleanMsg).length;
    if (charCount === 0) {
        throw new Error('Escreva uma mensagem ou missão de até 300 caracteres para os agentes.');
    }
    if (charCount > MAX_PATRON_MESSAGE_CHARS) {
        throw new Error(`A mensagem deve ter no máximo ${MAX_PATRON_MESSAGE_CHARS} caracteres (enviado: ${charCount}).`);
    }

    return {
        supporter: supporterFinal,
        amountBrl: amount,
        message: cleanMsg,
        charCount,
    };
}

// ===== QR Code ISO/IEC 18004 (Byte Mode, ECC Level L, Versões 1..10) =====

// [version, totalCodewords, ecPerBlock, g1Blocks, g1DataCW, g2Blocks, g2DataCW, alignCenters]
const QR_VERSION_SPECS_L = [
    null,
    { v: 1, total: 26, ec: 7, g1b: 1, g1d: 19, g2b: 0, g2d: 0, align: [] },
    { v: 2, total: 44, ec: 10, g1b: 1, g1d: 34, g2b: 0, g2d: 0, align: [6, 18] },
    { v: 3, total: 70, ec: 15, g1b: 1, g1d: 55, g2b: 0, g2d: 0, align: [6, 22] },
    { v: 4, total: 100, ec: 20, g1b: 1, g1d: 80, g2b: 0, g2d: 0, align: [6, 26] },
    { v: 5, total: 134, ec: 26, g1b: 1, g1d: 108, g2b: 0, g2d: 0, align: [6, 30] },
    { v: 6, total: 172, ec: 18, g1b: 2, g1d: 68, g2b: 0, g2d: 0, align: [6, 34] },
    { v: 7, total: 196, ec: 20, g1b: 2, g1d: 78, g2b: 0, g2d: 0, align: [6, 22, 38] },
    { v: 8, total: 242, ec: 24, g1b: 2, g1d: 97, g2b: 0, g2d: 0, align: [6, 24, 42] },
    { v: 9, total: 292, ec: 30, g1b: 2, g1d: 116, g2b: 0, g2d: 0, align: [6, 26, 46] },
    { v: 10, total: 346, ec: 18, g1b: 2, g1d: 68, g2b: 2, g2d: 69, align: [6, 28, 50] },
];

// Tabelas GF(256) com polinômio primitivo 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11D;
    }
    for (let i = 255; i < 512; i++) {
        GF_EXP[i] = GF_EXP[i - 255];
    }
})();

function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
        const next = new Uint8Array(poly.length + 1);
        const factor = GF_EXP[i];
        for (let j = 0; j < poly.length; j++) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], factor);
        }
        poly = next;
    }
    return poly;
}

function rsComputeEc(dataBytes, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const buf = new Uint8Array(dataBytes.length + ecLen);
    buf.set(dataBytes, 0);
    for (let i = 0; i < dataBytes.length; i++) {
        const coef = buf[i];
        if (coef !== 0) {
            for (let j = 1; j < gen.length; j++) {
                buf[i + j] ^= gfMul(gen[j], coef);
            }
        }
    }
    return buf.slice(dataBytes.length);
}

function chooseVersionL(byteLen) {
    for (let v = 1; v <= 10; v++) {
        const sp = QR_VERSION_SPECS_L[v];
        const totalDataCW = sp.g1b * sp.g1d + sp.g2b * sp.g2d;
        const countBits = v <= 9 ? 8 : 16;
        const neededBits = 4 + countBits + byteLen * 8;
        if (neededBits <= totalDataCW * 8) {
            return sp;
        }
    }
    throw new Error(`Payload muito grande para QR Code versão 1..10 (${byteLen} bytes).`);
}

function buildInterleavedCodewords(bytes, spec) {
    const totalDataCW = spec.g1b * spec.g1d + spec.g2b * spec.g2d;
    const countBits = spec.v <= 9 ? 8 : 16;

    const bits = [];
    const pushBits = (val, n) => {
        for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    pushBits(0b0100, 4); // Byte Mode
    pushBits(bytes.length, countBits);
    for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

    const maxBits = totalDataCW * 8;
    const termLen = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < termLen; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCW = [];
    for (let i = 0; i < bits.length; i += 8) {
        let b = 0;
        for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
        dataCW.push(b);
    }
    let padToggle = 0;
    while (dataCW.length < totalDataCW) {
        dataCW.push(padToggle === 0 ? 0xEC : 0x11);
        padToggle ^= 1;
    }

    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < spec.g1b; i++) {
        const blk = Uint8Array.from(dataCW.slice(offset, offset + spec.g1d));
        offset += spec.g1d;
        dataBlocks.push(blk);
        ecBlocks.push(rsComputeEc(blk, spec.ec));
    }
    for (let i = 0; i < spec.g2b; i++) {
        const blk = Uint8Array.from(dataCW.slice(offset, offset + spec.g2d));
        offset += spec.g2d;
        dataBlocks.push(blk);
        ecBlocks.push(rsComputeEc(blk, spec.ec));
    }

    const out = [];
    const maxDataLen = Math.max(spec.g1d, spec.g2d);
    for (let i = 0; i < maxDataLen; i++) {
        for (const blk of dataBlocks) {
            if (i < blk.length) out.push(blk[i]);
        }
    }
    for (let i = 0; i < spec.ec; i++) {
        for (const blk of ecBlocks) {
            if (i < blk.length) out.push(blk[i]);
        }
    }
    return out;
}

function bchFormatInfo(maskId) {
    // ECC Level L = 01 (bits 4..3), maskId = 0..7 (bits 2..0)
    const data = (0b01 << 3) | (maskId & 0x07);
    let d = data << 10;
    const poly = 0x537;
    for (let i = 14; i >= 10; i--) {
        if ((d & (1 << i)) !== 0) {
            d ^= poly << (i - 10);
        }
    }
    return ((data << 10) | d) ^ 0x5412;
}

function bchVersionInfo(version) {
    let d = version << 12;
    const poly = 0x1F25;
    for (let i = 17; i >= 12; i--) {
        if ((d & (1 << i)) !== 0) {
            d ^= poly << (i - 12);
        }
    }
    return (version << 12) | d;
}

function applyMaskBit(maskId, r, c) {
    switch (maskId) {
        case 0: return ((r + c) % 2) === 0;
        case 1: return (r % 2) === 0;
        case 2: return (c % 3) === 0;
        case 3: return ((r + c) % 3) === 0;
        case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0;
        case 5: return (((r * c) % 2) + ((r * c) % 3)) === 0;
        case 6: return ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
        case 7: return ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
        default: return false;
    }
}

function buildBaseMatrix(spec) {
    const size = spec.v * 4 + 17;
    const modules = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, dark) => {
        if (r < 0 || c < 0 || r >= size || c >= size) return;
        modules[r][c] = dark ? 1 : 0;
        isFunc[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
        for (let dr = -1; dr <= 7; dr++) {
            for (let dc = -1; dc <= 7; dc++) {
                const r = r0 + dr;
                const c = c0 + dc;
                if (r < 0 || c < 0 || r >= size || c >= size) continue;
                const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
                const onBorder = inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6);
                const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
                setFunc(r, c, onBorder || inCore);
            }
        }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    const centers = spec.align;
    for (let i = 0; i < centers.length; i++) {
        for (let j = 0; j < centers.length; j++) {
            const r0 = centers[i];
            const c0 = centers[j];
            // Pula cantos sobrepostos aos finders
            if ((i === 0 && j === 0) || (i === 0 && j === centers.length - 1) || (i === centers.length - 1 && j === 0)) {
                continue;
            }
            for (let dr = -2; dr <= 2; dr++) {
                for (let dc = -2; dc <= 2; dc++) {
                    const dist = Math.max(Math.abs(dr), Math.abs(dc));
                    setFunc(r0 + dr, c0 + dc, dist === 2 || dist === 0);
                }
            }
        }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
        if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
        if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
    }

    // Dark module obrigatório
    setFunc(4 * spec.v + 9, 8, true);

    // Reserva de Format Info (valores escritos depois por máscara)
    for (let i = 0; i <= 8; i++) {
        if (i !== 6) {
            isFunc[8][i] = 1;
            isFunc[i][8] = 1;
        }
    }
    for (let i = 0; i < 8; i++) {
        isFunc[8][size - 1 - i] = 1;
    }
    for (let i = 0; i < 7; i++) {
        isFunc[size - 1 - i][8] = 1;
    }

    // Version Info (versões 7+)
    if (spec.v >= 7) {
        const vInfo = bchVersionInfo(spec.v);
        for (let i = 0; i < 18; i++) {
            const bit = ((vInfo >>> i) & 1) === 1;
            const a = size - 11 + (i % 3);
            const b = Math.floor(i / 3);
            setFunc(a, b, bit); // inferior esquerdo (3x6)
            setFunc(b, a, bit); // superior direito (6x3)
        }
    }

    return { size, modules, isFunc };
}

function writeFormatInfo(modules, size, maskId) {
    const fmt = bchFormatInfo(maskId);
    // Bit 0 = LSB, bit 14 = MSB
    const getBit = (idx) => ((fmt >>> idx) & 1);

    // Cópia 1 (ao redor do finder superior-esquerdo)
    for (let i = 0; i <= 5; i++) modules[8][i] = getBit(14 - i);
    modules[8][7] = getBit(14 - 6);
    modules[8][8] = getBit(14 - 7);
    modules[7][8] = getBit(14 - 8);
    for (let i = 9; i <= 14; i++) modules[14 - i][8] = getBit(14 - i);

    // Cópia 2 (inferior-esquerdo e superior-direito)
    for (let i = 0; i < 7; i++) modules[size - 1 - i][8] = getBit(14 - i);
    for (let i = 0; i < 8; i++) modules[8][size - 8 + i] = getBit(7 - i);
}

function computePenalty(modules, size) {
    let score = 0;

    // Regra 1: corridas horizontais e verticais >= 5
    for (let r = 0; r < size; r++) {
        let runColor = modules[r][0];
        let runLen = 1;
        for (let c = 1; c < size; c++) {
            if (modules[r][c] === runColor) {
                runLen++;
            } else {
                if (runLen >= 5) score += 3 + (runLen - 5);
                runColor = modules[r][c];
                runLen = 1;
            }
        }
        if (runLen >= 5) score += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c++) {
        let runColor = modules[0][c];
        let runLen = 1;
        for (let r = 1; r < size; r++) {
            if (modules[r][c] === runColor) {
                runLen++;
            } else {
                if (runLen >= 5) score += 3 + (runLen - 5);
                runColor = modules[r][c];
                runLen = 1;
            }
        }
        if (runLen >= 5) score += 3 + (runLen - 5);
    }

    // Regra 2: blocos 2x2 da mesma cor
    for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
            const v = modules[r][c];
            if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
                score += 3;
            }
        }
    }

    // Regra 3: padrões tipo finder (1:1:3:1:1 com 4 brancos antes ou depois)
    const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let r = 0; r < size; r++) {
        for (let c = 0; c <= size - 11; c++) {
            let m1 = true; let m2 = true;
            for (let k = 0; k < 11; k++) {
                if (modules[r][c + k] !== p1[k]) m1 = false;
                if (modules[r][c + k] !== p2[k]) m2 = false;
                if (!m1 && !m2) break;
            }
            if (m1 || m2) score += 40;
        }
    }
    for (let c = 0; c < size; c++) {
        for (let r = 0; r <= size - 11; r++) {
            let m1 = true; let m2 = true;
            for (let k = 0; k < 11; k++) {
                if (modules[r + k][c] !== p1[k]) m1 = false;
                if (modules[r + k][c] !== p2[k]) m2 = false;
                if (!m1 && !m2) break;
            }
            if (m1 || m2) score += 40;
        }
    }

    // Regra 4: proporção de módulos escuros
    let dark = 0;
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) dark += modules[r][c];
    }
    const pct = (dark * 100) / (size * size);
    const prev5 = Math.abs(Math.floor(pct / 5) * 5 - 50) / 5;
    const next5 = Math.abs(Math.ceil(pct / 5) * 5 - 50) / 5;
    score += Math.min(prev5, next5) * 10;

    return score;
}

export function encodeQrMatrix(text) {
    const bytes = Buffer.from(String(text), 'utf8');
    const spec = chooseVersionL(bytes.length);
    const codewords = buildInterleavedCodewords(bytes, spec);
    const { size, modules: base, isFunc } = buildBaseMatrix(spec);

    // Preenche bits dos codewords em zig-zag de 2 colunas (da direita para a esquerda, pulando col 6)
    const dataBits = [];
    for (const cw of codewords) {
        for (let i = 7; i >= 0; i--) dataBits.push((cw >>> i) & 1);
    }

    let bitIdx = 0;
    let upward = true;
    for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
        if (rightCol === 6) rightCol = 5;
        for (let step = 0; step < size; step++) {
            const r = upward ? (size - 1 - step) : step;
            for (let dc = 0; dc < 2; dc++) {
                const c = rightCol - dc;
                if (!isFunc[r][c]) {
                    base[r][c] = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
                }
            }
        }
        upward = !upward;
    }

    let bestMask = 0;
    let bestScore = Infinity;
    let bestMatrix = null;

    for (let maskId = 0; maskId < 8; maskId++) {
        const candidate = base.map((row) => Uint8Array.from(row));
        for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) {
                if (!isFunc[r][c] && applyMaskBit(maskId, r, c)) {
                    candidate[r][c] ^= 1;
                }
            }
        }
        writeFormatInfo(candidate, size, maskId);
        const s = computePenalty(candidate, size);
        if (s < bestScore) {
            bestScore = s;
            bestMask = maskId;
            bestMatrix = candidate;
        }
    }

    return {
        version: spec.v,
        size,
        mask: bestMask,
        matrix: bestMatrix,
    };
}

export function renderPixQrSvg(brcode, { margin = 4, darkColor = '#0f172a', bgColor = '#ffffff', sizePx = 160 } = {}) {
    const qr = encodeQrMatrix(brcode);
    const total = qr.size + margin * 2;
    const paths = [];
    for (let r = 0; r < qr.size; r++) {
        let c = 0;
        while (c < qr.size) {
            if (qr.matrix[r][c]) {
                const start = c;
                while (c < qr.size && qr.matrix[r][c]) c++;
                paths.push(`M${start + margin},${r + margin}h${c - start}v1h-${c - start}z`);
            } else {
                c++;
            }
        }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="QR Code PIX TECHFERNANDES"><rect width="${total}" height="${total}" fill="${bgColor}"/><path d="${paths.join('')}" fill="${darkColor}"/></svg>`;
}
