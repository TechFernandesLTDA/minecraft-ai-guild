import { isAdaptiveMoveEnabled } from './adaptive_nav.js';

const STOPPED = 0;
const ACTIVE = 1;
const PAUSED = 2;

function nameJitterMs(name = '') {
    let h = 0;
    for (let i = 0; i < name.length; i++) {
        h = (h * 31 + name.charCodeAt(i)) % 450;
    }
    return h;
}

export class SelfPrompter {
    constructor(agent) {
        this.agent = agent;
        this.state = STOPPED;
        this.loop_active = false;
        this.interrupt = false;
        this.prompt = '';
        this.idle_time = 0;
        this.paused_since = 0;
        this.user_explicit_stop = false;
        // Rodada 2: Pacing inteligente (4.2s..4.65s normal, 7.5s em turnos sem comando)
        this.cooldown = isAdaptiveMoveEnabled() ? (4200 + nameJitterMs(agent?.name || '')) : 2000;
    }

    start(prompt) {
        console.log(`[${this.agent?.name || 'Agent'}] Self-prompting started.`);
        if (!prompt) {
            prompt = this.prompt || (isAdaptiveMoveEnabled() ? this.agent?.prompter?.profile?.autonomous_goal : '');
            if (!prompt)
                return 'No prompt specified. Ignoring request.';
        }
        this.user_explicit_stop = false;
        this.paused_since = 0;
        this.state = ACTIVE;
        this.prompt = prompt;
        this.startLoop();
    }

    isActive() {
        return this.state === ACTIVE;
    }

    isStopped() {
        return this.state === STOPPED;
    }

    isPaused() {
        return this.state === PAUSED;
    }

    async handleLoad(prompt, state) {
        if (state == undefined)
            state = STOPPED;
        this.state = state;
        // Em modo cooperativo adaptativo, sempre sincroniza a meta autônoma mais recente do perfil do agente!
        if (isAdaptiveMoveEnabled() && this.agent?.prompter?.profile?.autonomous_goal) {
            this.prompt = this.agent.prompter.profile.autonomous_goal;
        } else {
            this.prompt = prompt;
        }
        if (state !== STOPPED && !this.prompt) {
            throw new Error('No prompt loaded when self-prompting is active');
        }
        if (state === ACTIVE) {
            await this.start(this.prompt);
        }
    }

    setPromptPaused(prompt) {
        this.prompt = prompt;
        this.state = PAUSED;
        this.paused_since = Date.now();
    }

    async startLoop() {
        if (this.loop_active) {
            return;
        }
        console.log(`[${this.agent?.name || 'Agent'}] starting autonomous brain loop`);
        this.loop_active = true;
        this.interrupt = false;
        let no_command_count = 0;
        let fail_spin_count = 0;
        const MAX_NO_COMMAND = isAdaptiveMoveEnabled() ? 8 : 3;
        try {
            while (!this.interrupt && this.state === ACTIVE) {
                // V4.4 Zero-Token Sleep Guard: se o agente já está deitado dormindo durante a noite,
                // não dispara nenhuma chamada LLM até amanhecer (0 tokens, US$ 0.00 enquanto dorme)!
                if (isAdaptiveMoveEnabled()) {
                    const bot = this.agent?.bot;
                    const tod = bot?.time?.timeOfDay ?? 0;
                    const nightNow = (tod >= 12542 && tod <= 23458) || Boolean((bot?.thunderState || 0) > 0);
                    if (bot?.isSleeping && nightNow) {
                        await new Promise(r => setTimeout(r, 5000));
                        continue;
                    }
                    const lastTurns = this.agent?.history?.turns || [];
                    const lastOut = String(lastTurns[lastTurns.length - 1]?.content || '');
                    if (nightNow && /resting quietly in my personal bed/i.test(lastOut)) {
                        await new Promise(r => setTimeout(r, 14000));
                    }
                }

                const inboxNote = isAdaptiveMoveEnabled() && this.agent?.drainGuildInbox
                    ? this.agent.drainGuildInbox()
                    : '';
                const msg = isAdaptiveMoveEnabled()
                    ? (inboxNote ? `${inboxNote}\nPróximo passo (!comando):` : 'Próximo passo (!comando):')
                    : (inboxNote
                        ? `${inboxNote}\nYou are thinking autonomously with your own brain and goal: '${this.prompt}'. Respond to your teammates if needed AND execute your next !commandName:`
                        : `You are self-prompting with the goal: '${this.prompt}'. Your next response MUST contain a command with this syntax: !commandName. Respond:`);

                let used_command = await this.agent.handleMessage('system', msg, -1);
                if (!used_command) {
                    no_command_count++;
                    if (no_command_count >= MAX_NO_COMMAND) {
                        if (isAdaptiveMoveEnabled()) {
                            // Em modo cooperativo multi-agente, nunca desliga permanentemente o cérebro:
                            // faz uma breve pausa de respiro e retoma o raciocínio autônomo!
                            no_command_count = 0;
                            await new Promise(r => setTimeout(r, this.cooldown + 1500));
                            continue;
                        }
                        let out = `Agent did not use command in the last ${MAX_NO_COMMAND} auto-prompts. Stopping auto-prompting.`;
                        this.agent.openChat(out);
                        console.warn(out);
                        this.state = STOPPED;
                        break;
                    }
                    await new Promise(r => setTimeout(r, isAdaptiveMoveEnabled() ? 7500 : 1200));
                }
                else {
                    no_command_count = 0;
                    let delayMs = this.cooldown;
                    if (isAdaptiveMoveEnabled()) {
                        // V4.3 Anti-Spin Backoff: se o bot cair em loop rápido de pathfinding/baú vazio
                        // (ex: Flora com 323 chamadas por Unable to reach), aumenta progressivamente o respiro!
                        const lastTurns = this.agent?.history?.turns || [];
                        const lastOut = String(lastTurns[lastTurns.length - 1]?.content || '');
                        if (/(Unable to reach|Unable to move away|Could not find any|ActionWatchdogTimeout|blocked oscillatory loop|WorkOrderLock|resting quietly in my personal bed|0 elementos|0 blocos)/i.test(lastOut)) {
                            fail_spin_count = Math.min(3, fail_spin_count + 1);
                            delayMs = this.cooldown + fail_spin_count * 2600;
                        } else {
                            fail_spin_count = 0;
                            // V22.0 Ritmo Fluido de Obra: durante Contrato de Obra Ativo com progresso real,
                            // reduz pausa ociosa em ~45% para terminar a obra sem perder embalo!
                            const activeWo = this.agent?.bot?._activeWorkOrder;
                            if (activeWo && Number(activeWo.expiresAt || 0) > Date.now()) {
                                delayMs = Math.max(1200, Math.round(this.cooldown * 0.55));
                            }
                        }
                    }
                    await new Promise(r => setTimeout(r, delayMs));
                }
            }
        } finally {
            console.log(`[${this.agent?.name || 'Agent'}] self prompt loop stopped`);
            this.loop_active = false;
            this.interrupt = false;
        }
    }

    update(delta) {
        // Heartbeat Cognitivo Multi-Agente: garante que cada agente mantenha seu próprio cérebro vivo!
        if (isAdaptiveMoveEnabled() && !this.user_explicit_stop) {
            const defaultGoal = this.agent?.prompter?.profile?.autonomous_goal;
            if (this.state === PAUSED && this.paused_since > 0 && Date.now() - this.paused_since > 22000 && this.agent.isIdle()) {
                console.log(`[${this.agent?.name}] Recovering brain from stale PAUSED state...`);
                this.state = ACTIVE;
                this.paused_since = 0;
            } else if (this.state === STOPPED && defaultGoal && this.agent.isIdle()) {
                this.idle_time += delta;
                if (this.idle_time >= this.cooldown + 1500) {
                    this.idle_time = 0;
                    this.start(this.prompt || defaultGoal);
                    return;
                }
            }
        }

        // automatically restarts loop when ACTIVE
        if (this.state === ACTIVE && !this.loop_active && !this.interrupt) {
            if (this.agent.isIdle())
                this.idle_time += delta;
            else
                this.idle_time = 0;

            if (this.idle_time >= this.cooldown) {
                console.log(`[${this.agent?.name || 'Agent'}] Restarting self-prompting...`);
                this.startLoop();
                this.idle_time = 0;
            }
        }
        else if (this.state === ACTIVE) {
            this.idle_time = 0;
        }
    }

    async stopLoop() {
        if (!this.loop_active) {
            this.interrupt = false;
            return;
        }
        console.log(`[${this.agent?.name || 'Agent'}] signaling self-prompt loop to yield`);
        this.interrupt = true;
        // Evita deadlock caso stopLoop() seja invocado de dentro de um comando rodando no próprio startLoop()!
        if (isAdaptiveMoveEnabled()) {
            return;
        }
        while (this.loop_active) {
            await new Promise(r => setTimeout(r, 500));
        }
        this.interrupt = false;
    }

    async stop(stop_action=true, explicitByUser=false) {
        if (explicitByUser) {
            this.user_explicit_stop = true;
        }
        this.interrupt = true;
        if (stop_action)
            await this.agent.actions.stop();
        this.stopLoop();
        this.state = STOPPED;
    }

    async pause() {
        this.interrupt = true;
        this.paused_since = Date.now();
        this.state = PAUSED;
        if (!isAdaptiveMoveEnabled()) {
            await this.agent.actions.stop();
        }
        this.stopLoop();
    }

    shouldInterrupt(is_self_prompt) {
        return is_self_prompt && (this.state === ACTIVE || this.state === PAUSED) && this.interrupt;
    }

    handleUserPromptedCmd(is_self_prompt, is_action) {
        if (!is_self_prompt && is_action) {
            this.stopLoop();
        }
    }
}
