import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'fs';
import settings from './settings.js';
import { isAdaptiveMoveEnabled } from './adaptive_nav.js';

function compactTurnText(raw) {
    if (typeof raw !== 'string') return '';
    let s = raw
        .replace(/You have reached at\s*-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?\.?/gi, '')
        .replace(/Code execution finished successfully\.?/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (s.length > 190) {
        s = s.slice(0, 180).trim() + '…';
    }
    return s;
}

export function compactMemoryLocally(prevMemory, turns) {
    // Rodada 2 (Zero-LLM Local Memory Compactor): 0 tokens, 0 ms, US$ 0.00!
    // Extrai fatos estruturados (pedidos humanos, comandos executados, resultados-chave e coords)
    // mantendo a memória abaixo de 380 caracteres sem gastar 20% das chamadas OpenRouter!
    const facts = [];
    const seen = new Set();
    const pushFact = (txt) => {
        const clean = String(txt || '').replace(/\s+/g, ' ').trim();
        if (!clean || clean.length < 4) return;
        const key = clean.toLowerCase().slice(0, 48);
        if (seen.has(key)) return;
        seen.add(key);
        facts.push(clean);
    };

    // 1) Preserva fatos recentes relevantes da memória anterior (máx 2 itens curtos)
    const prevParts = String(prevMemory || '')
        .split(/\s*\|\s*|\n+/)
        .map((p) => p.trim())
        .filter((p) => p.length >= 6);
    for (const p of prevParts.slice(-2)) {
        pushFact(p.slice(0, 110));
    }

    // 2) Extrai sinais úteis do bloco de turnos descartado
    for (const t of (Array.isArray(turns) ? turns : [])) {
        const txt = String(t?.content || '').replace(/\s+/g, ' ').trim();
        if (!txt) continue;
        if (/Renan_kakinho/i.test(txt)) {
            pushFact(`Parceiro: ${txt.slice(0, 120)}`);
            continue;
        }
        const cmdMatch = txt.match(/!([a-zA-Z0-9_]+)\(([^)]{0,70})\)/);
        if (t?.role === 'assistant' && cmdMatch) {
            pushFact(`Cmd: !${cmdMatch[1]}(${cmdMatch[2]})`);
            continue;
        }
        if (/^system:/i.test(txt) || /Action output:/i.test(txt)) {
            const cleaned = txt
                .replace(/^system:\s*/i, '')
                .replace(/Action output:\s*/i, '')
                .replace(/You have reached at[^.]*\.?/gi, '')
                .replace(/(?:Picked up 0 items\.?\s*)+/gi, '')
                .replace(/\s{2,}/g, ' ')
                .trim();
            if (cleaned && !/^Pr[oó]ximo passo/i.test(cleaned)) {
                pushFact(`Res: ${cleaned.slice(0, 95)}`);
            }
            continue;
        }
        if (t?.role === 'user' && !/^Pr[oó]ximo passo/i.test(txt)) {
            pushFact(txt.slice(0, 100));
        }
    }

    let merged = facts.slice(-5).join(' | ');
    const MAX_LOCAL_MEM = 380;
    if (merged.length > MAX_LOCAL_MEM) {
        merged = merged.slice(merged.length - MAX_LOCAL_MEM);
        const sepIdx = merged.indexOf(' | ');
        if (sepIdx > 0 && sepIdx < 120) {
            merged = merged.slice(sepIdx + 3);
        }
    }
    return merged || String(prevMemory || '').slice(0, MAX_LOCAL_MEM);
}

export class History {
    constructor(agent) {
        this.agent = agent;
        this.name = agent.name;
        this.memory_fp = `./bots/${this.name}/memory.json`;
        this.full_history_fp = undefined;

        mkdirSync(`./bots/${this.name}/histories`, { recursive: true });

        this.turns = [];
        this.memory = '';
        // Rodada 2: Janela enxuta (8 msgs, compactação local a cada 4) -> corta ~50% de histórico não-cacheado!
        this.max_messages = isAdaptiveMoveEnabled() ? 8 : settings.max_messages;
        this.summary_chunk_size = isAdaptiveMoveEnabled() ? 4 : 5;
    }

    getHistory() {
        return JSON.parse(JSON.stringify(this.turns));
    }

    async summarizeMemories(turns) {
        console.log("Storing memories...");
        if (!isAdaptiveMoveEnabled()) {
            // Protocolo experimental congelado: comportamento 100% original (500 chars)
            this.memory = await this.agent.prompter.promptMemSaving(turns);
            if (this.memory.length > 500) {
                this.memory = this.memory.slice(0, 500);
                this.memory += '...(Memory truncated to 500 chars. Compress it more next time)';
            }
            console.log("Memory updated to: ", this.memory);
            return;
        }

        // Rodada 2 (Zero-LLM Local Rolling Memory): elimina 100% das chamadas extras `kind=memory`
        // (que custavam $0.000121 cada com 0% KV-cache!) mantendo memória estruturada em 0 ms.
        this.memory = compactMemoryLocally(this.memory, turns);
        console.log("Memory compacted locally (0 tokens):", this.memory);
    }

    async appendFullHistory(to_store) {
        if (this.full_history_fp === undefined) {
            const string_timestamp = new Date().toLocaleString().replace(/[/:]/g, '-').replace(/ /g, '').replace(/,/g, '_');
            this.full_history_fp = `./bots/${this.name}/histories/${string_timestamp}.json`;
            writeFileSync(this.full_history_fp, '[]', 'utf8');
        }
        try {
            const data = readFileSync(this.full_history_fp, 'utf8');
            let full_history = JSON.parse(data);
            full_history.push(...to_store);
            writeFileSync(this.full_history_fp, JSON.stringify(full_history, null, 4), 'utf8');
        } catch (err) {
            console.error(`Error reading ${this.name}'s full history file: ${err.message}`);
        }
    }

    async add(name, content) {
        let role = 'assistant';
        if (name === 'system') {
            role = 'system';
        }
        else if (name !== this.name) {
            role = 'user';
            content = `${name}: ${content}`;
        }
        if (isAdaptiveMoveEnabled() && typeof content === 'string') {
            content = compactTurnText(content);
        }
        this.turns.push({ role, content });

        if (this.turns.length >= this.max_messages) {
            let chunk = this.turns.splice(0, this.summary_chunk_size);
            while (this.turns.length > 0 && this.turns[0].role === 'assistant')
                chunk.push(this.turns.shift());

            await this.summarizeMemories(chunk);
            await this.appendFullHistory(chunk);
        }
    }

    async save() {
        try {
            const data = {
                memory: this.memory,
                turns: this.turns,
                self_prompting_state: this.agent.self_prompter.state,
                self_prompt: this.agent.self_prompter.isStopped() ? null : this.agent.self_prompter.prompt,
                taskStart: this.agent.task.taskStartTime,
                last_sender: this.agent.last_sender
            };
            writeFileSync(this.memory_fp, JSON.stringify(data, null, 2));
            console.log('Saved memory to:', this.memory_fp);
        } catch (error) {
            console.error('Failed to save history:', error);
            throw error;
        }
    }

    load() {
        try {
            if (!existsSync(this.memory_fp)) {
                console.log('No memory file found.');
                return null;
            }
            const data = JSON.parse(readFileSync(this.memory_fp, 'utf8'));
            this.memory = data.memory || '';
            this.turns = data.turns || [];
            if (isAdaptiveMoveEnabled()) {
                if (this.turns.length > this.max_messages - 2) {
                    const overflow = this.turns.splice(0, this.turns.length - (this.max_messages - 2));
                    this.memory = compactMemoryLocally(this.memory, overflow);
                }
                this.turns = this.turns.map((t) => ({ ...t, content: compactTurnText(t?.content || '') }));
                if (this.memory.length > 380) {
                    this.memory = compactMemoryLocally(this.memory, []);
                }
            }
            console.log('Loaded memory:', this.memory);
            return data;
        } catch (error) {
            console.error('Failed to load history:', error);
            throw error;
        }
    }

    clear() {
        this.turns = [];
        this.memory = '';
    }
}
