import assert from 'assert';
import { AsyncLocalStorage } from 'node:async_hooks';
import { isAdaptiveMoveEnabled } from './adaptive_nav.js';

const actionEpochStorage = new AsyncLocalStorage();

export class ActionManager {
    constructor(agent) {
        this.agent = agent;
        this.executing = false;
        this.currentActionLabel = '';
        this.currentActionFn = null;
        this.timedout = false;
        this.resume_func = null;
        this.resume_name = '';
        this.last_action_time = 0;
        this.recent_action_counter = 0;
        this._actionEpoch = 0;
        this._currentEpoch = 0;
    }

    async resumeAction(actionFn, timeout) {
        return this._executeResume(actionFn, timeout);
    }

    async runAction(actionLabel, actionFn, { timeout, resume = false } = {}) {
        if (resume) {
            return this._executeResume(actionLabel, actionFn, timeout);
        } else {
            return this._executeAction(actionLabel, actionFn, timeout);
        }
    }

    async stop() {
        if (!this.executing) return;
        if (isAdaptiveMoveEnabled()) {
            this._currentEpoch = ++this._actionEpoch;
        }
        if (isAdaptiveMoveEnabled() && this.agent?.bot?.currentWindow) {
            try { this.agent.bot.closeWindow(this.agent.bot.currentWindow); } catch {}
        }
        const timeout = setTimeout(() => {
            this.agent.cleanKill('Code execution refused stop after 10 seconds. Killing process.');
        }, 10000);
        let spins = 0;
        while (this.executing) {
            this.agent.requestInterrupt();
            console.log('waiting for code to finish executing...');
            await new Promise(resolve => setTimeout(resolve, 300));
            spins++;
            // Em modo adaptativo, se uma Promise nativa do Mineflayer (ex.: openContainer) ignorar interrupt,
            // libera o lock em 2.4s sem matar o processo do agente!
            if (isAdaptiveMoveEnabled() && spins >= 8) {
                console.warn(`[ActionWatchdog] Force-releasing hung action "${this.currentActionLabel}" without killing brain.`);
                try { this.agent.bot?.stopDigging?.(); } catch {}
                try { this.agent.bot?.pathfinder?.setGoal?.(null); this.agent.bot?.pathfinder?.stop?.(); } catch {}
                try { this.agent.bot?.clearControlStates?.(); } catch {}
                try { this.agent?.team_coordinator?.onActionSettled?.(); } catch {}
                this.executing = false;
                this.currentActionLabel = '';
                this.currentActionFn = null;
                break;
            }
        }
        clearTimeout(timeout);
    }

    cancelResume() {
        this.resume_func = null;
        this.resume_name = null;
    }

    async _executeResume(actionLabel = null, actionFn = null, timeout = 10) {
        const new_resume = actionFn != null;
        if (new_resume) {
            this.resume_func = actionFn;
            assert(actionLabel != null, 'actionLabel is required for new resume');
            this.resume_name = actionLabel;
        }
        if (this.resume_func != null && (this.agent.isIdle() || new_resume) && (!this.agent.self_prompter.isActive() || new_resume)) {
            this.currentActionLabel = this.resume_name;
            let res = await this._executeAction(this.resume_name, this.resume_func, timeout);
            this.currentActionLabel = '';
            return res;
        } else {
            return { success: false, message: null, interrupted: false, timedout: false };
        }
    }

    _adaptiveWatchdogMs(actionLabel) {
        if (!isAdaptiveMoveEnabled() || actionLabel === 'action:stay') return 0;
        if (this.agent?.bot?._inStructuredBuild > 0) return 135000;
        if (/build|patrol|forge|hunt|gather|mine|cleanFloating|organizeGuild|craftGuildComfort|night_sleep|goToBed|goToSurface|clearVillageDebris|tendTreeFarm|healTerrain|healSitio|cleanRoof|renovateSitio|prepareBuild|smartSmelt|husbandry/i.test(actionLabel)) return 120000;
        if (/Chest|viewChest|equipBest/i.test(actionLabel)) return 75000;
        if (/equip|consume|craft|useOn/i.test(actionLabel)) return 35000;
        return 65000;
    }

    async _executeAction(actionLabel, actionFn, timeout = 10) {
        let TIMEOUT;
        let watchdogTimer = null;
        try {
            if (this.last_action_time > 0) {
                let time_diff = Date.now() - this.last_action_time;
                if (time_diff < 20) {
                    this.recent_action_counter++;
                }
                else {
                    this.recent_action_counter = 0;
                }
                if (this.recent_action_counter > 3) {
                    console.warn('Fast action loop detected, cancelling resume.');
                    this.cancelResume();
                }
                if (this.recent_action_counter > 5) {
                    console.error('Infinite action loop detected, shutting down.');
                    this.agent.cleanKill('Infinite action loop detected, shutting down.');
                    return { success: false, message: 'Infinite action loop detected, shutting down.', interrupted: false, timedout: false };
                }
            }
            this.last_action_time = Date.now();
            console.log('executing code...\n');

            if (this.executing) {
                console.log(`action "${actionLabel}" trying to interrupt current action "${this.currentActionLabel}"`);
            }
            await this.stop();

            this.agent.clearBotLogs();

            const myEpoch = ++this._actionEpoch;
            this._currentEpoch = myEpoch;
            if (isAdaptiveMoveEnabled() && this.agent?.bot) {
                this.agent.bot._isStaleAction = () => {
                    const ep = actionEpochStorage.getStore();
                    return ep !== undefined && ep !== this._currentEpoch;
                };
            }

            this.executing = true;
            this.timedout = false;
            this.currentActionLabel = actionLabel;
            this.currentActionFn = actionFn;

            if (timeout > 0) {
                TIMEOUT = this._startTimeout(timeout);
            }

            const runScoped = () => isAdaptiveMoveEnabled()
                ? actionEpochStorage.run(myEpoch, () => actionFn())
                : actionFn();

            const wdMs = this._adaptiveWatchdogMs(actionLabel);
            if (wdMs > 0) {
                await Promise.race([
                    runScoped(),
                    new Promise((_, reject) => {
                        watchdogTimer = setTimeout(() => {
                            this.timedout = true;
                            this._currentEpoch = ++this._actionEpoch;
                            try { this.agent.requestInterrupt(); } catch {}
                            try { this.agent.bot?.stopDigging?.(); } catch {}
                            try { this.agent.bot?.pathfinder?.setGoal?.(null); this.agent.bot?.pathfinder?.stop?.(); } catch {}
                            try { this.agent.bot?.clearControlStates?.(); } catch {}
                            try {
                                if (this.agent.bot?.currentWindow) {
                                    this.agent.bot.closeWindow(this.agent.bot.currentWindow);
                                }
                            } catch {}
                            reject(new Error(`ActionWatchdogTimeout(${actionLabel}, ${Math.round(wdMs / 1000)}s)`));
                        }, wdMs);
                    }),
                ]);
            } else {
                await runScoped();
            }

            this.executing = false;
            this.currentActionLabel = '';
            this.currentActionFn = null;
            clearTimeout(TIMEOUT);
            if (watchdogTimer) clearTimeout(watchdogTimer);
            try { this.agent?.team_coordinator?.onActionSettled?.(); } catch {}

            let output = this.getBotOutputSummary();
            let interrupted = this.agent.bot.interrupt_code;
            let timedout = this.timedout;
            this.agent.clearBotLogs();

            if (!interrupted) {
                this.agent.bot.emit('idle');
            }

            return { success: true, message: output, interrupted, timedout };
        } catch (err) {
            this.executing = false;
            this.currentActionLabel = '';
            this.currentActionFn = null;
            clearTimeout(TIMEOUT);
            if (watchdogTimer) clearTimeout(watchdogTimer);
            try { this.agent?.team_coordinator?.onActionSettled?.(); } catch {}
            this.cancelResume();
            console.error("Code execution triggered catch:", err);
            await this.stop();
            try { this.agent?.team_coordinator?.onActionSettled?.(); } catch {}
            const errStr = err ? err.toString() : 'Unknown error';

            let message = this.getBotOutputSummary() +
                `Action interrupted/failed: ${errStr}\n`;

            let interrupted = this.agent.bot.interrupt_code;
            this.agent.clearBotLogs();
            if (!interrupted) {
                this.agent.bot.emit('idle');
            }
            return { success: false, message, interrupted, timedout: this.timedout };
        }
    }

    getBotOutputSummary() {
        const { bot } = this.agent;
        if (bot.interrupt_code && !this.timedout) return '';
        let output = bot.output;
        const MAX_OUT = 500;
        if (output.length > MAX_OUT) {
            output = `Action output is very long (${output.length} chars) and has been shortened.\n
          First outputs:\n${output.substring(0, MAX_OUT / 2)}\n...skipping many lines.\nFinal outputs:\n ${output.substring(output.length - MAX_OUT / 2)}`;
        }
        else {
            output = 'Action output:\n' + output.toString();
        }
        bot.output = '';
        return output;
    }

    _startTimeout(TIMEOUT_MINS = 10) {
        return setTimeout(async () => {
            console.warn(`Code execution timed out after ${TIMEOUT_MINS} minutes. Attempting force stop.`);
            this.timedout = true;
            this.agent.history.add('system', `Code execution timed out after ${TIMEOUT_MINS} minutes. Attempting force stop.`);
            await this.stop();
        }, TIMEOUT_MINS * 60 * 1000);
    }
}
