import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'fs';
import settings from './settings.js';
import { isAdaptiveMoveEnabled } from './adaptive_nav.js';

export class History {
    constructor(agent) {
        this.agent = agent;
        this.name = agent.name;
        this.memory_fp = `./bots/${this.name}/memory.json`;
        this.full_history_fp = undefined;

        mkdirSync(`./bots/${this.name}/histories`, { recursive: true });

        this.turns = [];
        this.memory = '';
        // V4.1b: Janela otimizada para KV-cache (14 msgs, sumariza a cada 10 -> 2x menos chamadas extras de memória e mais prefix cache hits!)
        this.max_messages = isAdaptiveMoveEnabled() ? 14 : settings.max_messages;
        this.summary_chunk_size = isAdaptiveMoveEnabled() ? 10 : 5;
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

        // Melhoria #9 (Project Sid / PIANO Resilient Bipartite Memory):
        // - Preserva memória anterior caso a chamada de sumarização falhe/retorne vazio;
        // - Orçamento expandido (1400 chars) cortado na última fronteira limpa de sentença
        //   para nunca serrar coordenadas (x, y, z) ao meio.
        const prevMemory = this.memory || '';
        try {
            const candidate = await this.agent.prompter.promptMemSaving(turns);
            if (typeof candidate === 'string' && candidate.trim().length >= 12) {
                this.memory = candidate.trim();
            } else if (prevMemory) {
                this.memory = prevMemory;
            }
        } catch (err) {
            console.warn('[History] Falha ao sumarizar memória, preservando memória anterior:', err?.message || err);
            this.memory = prevMemory;
        }

        const MAX_ADAPTIVE_MEM = 720;
        if (this.memory.length > MAX_ADAPTIVE_MEM) {
            let cut = this.memory.slice(0, MAX_ADAPTIVE_MEM);
            const lastBoundary = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '), cut.lastIndexOf('\n'));
            if (lastBoundary > MAX_ADAPTIVE_MEM * 0.65) {
                cut = cut.slice(0, lastBoundary + 1);
            }
            this.memory = cut;
        }

        console.log("Memory updated to: ", this.memory);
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
        if (isAdaptiveMoveEnabled() && typeof content === 'string' && content.length > 360) {
            // V4.1: Compacta saídas longas (ex.: dump de 30 itens de baú) antes de armazenar no histórico!
            content = content.slice(0, 340).replace(/\s+/g, ' ').trim() + ' ...[compactado]';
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
