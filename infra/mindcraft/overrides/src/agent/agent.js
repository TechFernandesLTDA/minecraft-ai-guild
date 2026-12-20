import { History } from './history.js';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { Coder } from './coder.js';
import { VisionInterpreter } from './vision/vision_interpreter.js';
import { Prompter } from '../models/prompter.js';
import { initModes } from './modes.js';
import { initBot } from '../utils/mcdata.js';
import { containsCommand, commandExists, executeCommand, truncCommandMessage, isAction, blacklistCommands } from './commands/index.js';
import { ActionManager } from './action_manager.js';
import { NPCContoller } from './npc/controller.js';
import { MemoryBank } from './memory_bank.js';
import { isAdaptiveMoveEnabled, registerAdaptiveNav } from './adaptive_nav.js';
import { registerDecisionEngine } from './decision_engine.js';
import { getSharedKnowledgeLedger } from './ecology_codex.js';
import * as skills from './library/skills.js';
import * as world from './library/world.js';
import { GuildBoard } from './guild_board.js';
import { registerTeamCoordinator } from './team_coordinator.js';
import { AgentMind } from './agent_mind.js';
import { SocietyEngine } from './society_engine.js';
import { getSharedCityBacklog } from './city_backlog.js';
import { getAgentBicameralBrain } from './bicameral_brain.js';
import { SelfPrompter } from './self_prompter.js';
import convoManager from './conversation.js';
import { handleTranslation, handleEnglishTranslation } from '../utils/translator.js';
import { addBrowserViewer } from './vision/browser_viewer.js';
import { serverProxy, sendOutputToServer } from './mindserver_proxy.js';
import settings from './settings.js';
import { Task } from './tasks/tasks.js';
import { speak } from './speak.js';
import { log, validateNameFormat, handleDisconnection } from './connection_handler.js';

export class Agent {
    async start(load_mem=false, init_message=null, count_id=0) {
        this.last_sender = null;
        this.count_id = count_id;
        this._disconnectHandled = false;

        // Initialize components
        this.actions = new ActionManager(this);
        this.prompter = new Prompter(this, settings.profile);
        this.name = (this.prompter.getName() || '').trim();
        console.log(`Initializing agent ${this.name}...`);
        
        // Validate Name Format
        // connection_handler now ensures the message has [LoginGuard] prefix
        const nameCheck = validateNameFormat(this.name);
        if (!nameCheck.success) {
            log(this.name, nameCheck.msg);
            process.exit(1);
            return;
        }
        
        this.history = new History(this);
        this.coder = new Coder(this);
        this.npc = new NPCContoller(this);
        this.memory_bank = new MemoryBank();
        this.adaptive_nav = registerAdaptiveNav(this);
        this.decision_engine = registerDecisionEngine(this);
        this.guild_board = isAdaptiveMoveEnabled() ? new GuildBoard(this) : null;
        this.team_coordinator = isAdaptiveMoveEnabled() ? registerTeamCoordinator(this) : null;
        this.mind = new AgentMind(this);
        this.society = new SocietyEngine(this);
        this.bicameral_brain = isAdaptiveMoveEnabled() ? getAgentBicameralBrain(this.name) : null;
        if (this.bicameral_brain && typeof this.prompter?.chat_model?.generateFreeCreativeText === 'function') {
            this.bicameral_brain.attachFreeDreamGenerator((prompt) => this.prompter.chat_model.generateFreeCreativeText(prompt));
        }
        if (typeof this.prompter?.chat_model?.attachAgentContext === 'function') {
            this.prompter.chat_model.attachAgentContext(
                this.name,
                (thought) => {
                    this.mind?.recordThought(thought);
                },
                this.bicameral_brain
            );
        }
        this._guildInbox = [];
        this._lastPeerWakeMs = {};
        this.self_prompter = new SelfPrompter(this);
        convoManager.initAgent(this);
        await this.prompter.initExamples();

        // load mem first before doing task
        let save_data = null;
        if (load_mem) {
            save_data = this.history.load();
        }
        let taskStart = null;
        if (save_data) {
            taskStart = save_data.taskStart;
        } else {
            taskStart = Date.now();
        }
        this.task = new Task(this, settings.task, taskStart);
        this.blocked_actions = settings.blocked_actions.concat(this.task.blocked_actions || []);
        blacklistCommands(this.blocked_actions);

        console.log(this.name, 'logging into minecraft...');
        this.bot = initBot(this.name);
        this.bot._agent = this;
        if (this.adaptive_nav) {
            this.adaptive_nav.attachBot(this.bot);
        }
        if (this.decision_engine) {
            this.decision_engine.attachBot(this.bot);
        }
        if (this.team_coordinator) {
            this.team_coordinator.attachBot(this.bot);
        }
        if (isAdaptiveMoveEnabled()) {
            this.bot._autoEnsureToolClass = (cls) => skills.ensureFullArsenalAndUpgrade(this.bot, { onlyClass: cls });
            this.bot.on('playerCollect', (collector) => {
                if (collector && this.bot?.entity && collector !== this.bot.entity) return;
                if (this._purgeCollectTimer) clearTimeout(this._purgeCollectTimer);
                this._purgeCollectTimer = setTimeout(() => {
                    if (this.isIdle() && !this.decision_engine?._turnBusy) {
                        skills.purgeInferiorAndEquipBestGear(this.bot).catch(() => {});
                    }
                }, 1200);
            });
        }
        
        // Connection Handler
        const onDisconnect = (event, reason) => {
            if (this._disconnectHandled) return;
            this._disconnectHandled = true;

            // Log and Analyze
            // handleDisconnection handles logging to console and server
            const { type } = handleDisconnection(this.name, reason);
     
            process.exit(1);
        };
        
        // Bind events
        this.bot.once('kicked', (reason) => onDisconnect('Kicked', reason));
        this.bot.once('end', (reason) => onDisconnect('Disconnected', reason));
        this.bot.on('error', (err) => {
            if (String(err).includes('Duplicate') || String(err).includes('ECONNREFUSED')) {
                 onDisconnect('Error', err);
            } else {
                 log(this.name, `[LoginGuard] Connection Error: ${String(err)}`);
            }
        });

        initModes(this);

        this.bot.on('login', () => {
            console.log(this.name, 'logged in!');
            serverProxy.login();
            
            // Set skin for profile, requires Fabric Tailor. (https://modrinth.com/mod/fabrictailor)
            if (this.prompter.profile.skin)
                this.bot.chat(`/skin set URL ${this.prompter.profile.skin.model} ${this.prompter.profile.skin.path}`);
            else
                this.bot.chat(`/skin clear`);
        });
		const spawnTimeoutDuration = settings.spawn_timeout;
        const spawnTimeout = setTimeout(() => {
            const msg = `Bot has not spawned after ${spawnTimeoutDuration} seconds. Exiting.`;
            log(this.name, msg);
            process.exit(1);
        }, spawnTimeoutDuration * 1000);
        this.bot.once('spawn', async () => {
            try {
                clearTimeout(spawnTimeout);
                addBrowserViewer(this.bot, count_id);
                console.log('Initializing vision intepreter...');
                this.vision_interpreter = new VisionInterpreter(this, settings.allow_vision);

                // wait for a bit so stats are not undefined
                await new Promise((resolve) => setTimeout(resolve, 1000));
                
                console.log(`${this.name} spawned.`);
                this.clearBotLogs();
              
                this._setupEventHandlers(save_data, init_message);
                this.startEvents();
              
                if (!load_mem) {
                    if (settings.task) {
                        this.task.initBotTask();
                        this.task.setAgentGoal();
                    }
                } else {
                    // set the goal without initializing the rest of the task
                    if (settings.task) {
                        this.task.setAgentGoal();
                    }
                }

                await new Promise((resolve) => setTimeout(resolve, 10000));
                this.checkAllPlayersPresent();

            } catch (error) {
                console.error('Error in spawn event:', error);
                process.exit(0);
            }
        });
    }

    async _setupEventHandlers(save_data, init_message) {
        const ignore_messages = [
            "Set own game mode to",
            "Set the time to",
            "Set the difficulty to",
            "Teleported ",
            "Set the weather to",
            "Gamerule "
        ];
        
        const respondFunc = async (username, message) => {
            if (message === "") return;
            if (username === this.name) return;
            if (settings.only_chat_with.length > 0 && !settings.only_chat_with.includes(username)) return;
            try {
                if (ignore_messages.some((m) => message.startsWith(m))) return;

                this.shut_up = false;

                console.log(this.name, 'received message from', username, ':', message);

                if (convoManager.isOtherAgent(username)) {
                    console.warn('received whisper from other bot??')
                }
                else {
                    let translation = await handleEnglishTranslation(message);
                    this.handleMessage(username, translation);
                }
            } catch (error) {
                console.error('Error handling message:', error);
            }
        }

		this.respondFunc = respondFunc;

        const isSpectatorBot = (uname) => (
            !uname ||
            /^(Observador_|Spectator_|AntigravityEye)/i.test(String(uname)) ||
            this.bot?.players?.[uname]?.gamemode === 3
        );

        this.bot.on('whisper', (username, message) => {
            if (isSpectatorBot(username)) return;
            respondFunc(username, message);
        });
        
        this.bot.on('chat', (username, message) => {
            if (username === this.name || isSpectatorBot(username)) return;
            if (serverProxy.getNumOtherAgents() > 0) {
                if (!this.adaptive_nav) return;
                // Interação Cognitiva P2P entre os 5 Cérebros:
                // Quando outro agente menciona nosso nome ou faz pergunta à Guilda, enfileira na caixa de entrada
                // cognitiva (`_guildInbox`) para respondermos e colaborarmos sem interromper a picareta no meio!
                if (convoManager.isOtherAgent(username)) {
                    const cmdIdx = message.indexOf(' !');
                    const speechOnly = (cmdIdx > 0 ? message.slice(0, cmdIdx) : message).trim();
                    if (!speechOnly || speechOnly.startsWith('*used ')) return;
                    const lowerSpeech = speechOnly.toLowerCase();
                    const mentionsMe = lowerSpeech.includes(this.name.toLowerCase());
                    const asksGuild = (speechOnly.startsWith('[Guilda]') && speechOnly.includes('?'));
                    if (mentionsMe || asksGuild) {
                        this._guildInbox.push({ from: username, text: speechOnly.slice(0, 180), ts: Date.now() });
                        if (this._guildInbox.length > 4) this._guildInbox.shift();
                        const nowMs = Date.now();
                        if (
                            this.isIdle() &&
                            !this.decision_engine?._turnBusy &&
                            !this.team_coordinator?.hasActiveScaffold() &&
                            !this.bot?.currentWindow &&
                            nowMs - (this._lastPeerWakeMs[username] || 0) > 14000
                        ) {
                            this._lastPeerWakeMs[username] = nowMs;
                            const drained = this.drainGuildInbox();
                            if (drained) {
                                this.handleMessage('system', `${drained}\nFoque no trabalho em silêncio (NÃO tagarele no chat) e execute sua próxima !ação útil.`);
                            }
                        }
                    }
                    return;
                }
                // Fala aberta de jogador HUMANO num servidor com múltiplos agentes:
                // responde se citar o nome deste bot, se falar com todos, ou se nenhum bot for citado e este for o líder ativo do esquadrão!
                const lower = message.toLowerCase();
                const myMention = lower.includes(this.name.toLowerCase());
                const teamMention = /\b(todos|galera|equipe|time|pessoal|voces|vocês|guilda)\b/i.test(lower);
                const inGameAgents = convoManager.getInGameAgents();
                const anyBotMentioned = inGameAgents.some(b => lower.includes(b.toLowerCase()));
                const leaderName = inGameAgents.includes('Antigravity')
                    ? 'Antigravity'
                    : (inGameAgents.slice().sort()[0] || this.name);
                if (this.name === leaderName) {
                    this._appendPortalOutbox({ from: username, role: 'player', message });
                }
                if (myMention || teamMention || (!anyBotMentioned && this.name === leaderName)) {
                    respondFunc(username, message);
                }
                return;
            }
            // only respond to open chat messages when there are no other agents
            this._appendPortalOutbox({ from: username, role: 'player', message });
            respondFunc(username, message);
        });

        this._startPortalInboxPoller();

        // Set up auto-eat
        this.bot.autoEat.options = {
            priority: 'foodPoints',
            startAt: this.adaptive_nav ? 18 : 14,
            bannedFood: ["rotten_flesh", "spider_eye", "poisonous_potato", "pufferfish", "chicken"]
        };

        if (save_data?.self_prompt) {
            if (init_message) {
                this.history.add('system', init_message);
            }
            await this.self_prompter.handleLoad(save_data.self_prompt, save_data.self_prompting_state);
        }
        if (save_data?.last_sender) {
            this.last_sender = save_data.last_sender;
            if (convoManager.otherAgentInGame(this.last_sender)) {
                const msg_package = {
                    message: `You have restarted and this message is auto-generated. Continue the conversation with me.`,
                    start: true
                };
                convoManager.receiveFromBot(this.last_sender, msg_package);
            }
        }
        else if (init_message && !(this.adaptive_nav && save_data?.self_prompt && /hello world/i.test(init_message))) {
            await this.handleMessage('system', init_message, this.adaptive_nav ? settings.max_commands : 2);
        }
        else {
            this.openChat("Hello world! I am "+this.name);
        }

        // Ativa o Cérebro Autônomo Independente deste agente imediatamente após o boot sempre com a diretriz atualizada do perfil!
        if (this.adaptive_nav && this.prompter?.profile?.autonomous_goal && !this.self_prompter.isActive()) {
            this.self_prompter.start(this.prompter.profile.autonomous_goal);
        }
    }

    drainGuildInbox() {
        if (!this._guildInbox || this._guildInbox.length === 0) return '';
        const now = Date.now();
        const fresh = this._guildInbox.filter(m => now - m.ts <= 90000);
        this._guildInbox = [];
        if (fresh.length === 0) return '';
        const formatted = fresh.map(m => `${m.from}: "${m.text}"`).join(' | ');
        return `[DIRECT TEAMMATE MESSAGE TO YOUR BRAIN]: ${formatted}`;
    }

    checkAllPlayersPresent() {
        if (!this.task || !this.task.agent_names) {
          return;
        }

        const missingPlayers = this.task.agent_names.filter(name => !this.bot.players[name]);
        if (missingPlayers.length > 0) {
            console.log(`Missing players/bots: ${missingPlayers.join(', ')}`);
            this.cleanKill('Not all required players/bots are present in the world. Exiting.', 4);
        }
    }

    requestInterrupt() {
        this.bot.interrupt_code = true;
        this.bot.stopDigging();
        this.bot.collectBlock.cancelTask();
        this.bot.pathfinder.stop();
        this.bot.pvp.stop();
    }

    clearBotLogs() {
        this.bot.output = '';
        this.bot.interrupt_code = false;
    }

    shutUp() {
        this.shut_up = true;
        if (this.self_prompter.isActive()) {
            this.self_prompter.stop(false, true);
        }
        convoManager.endAllConversations();
    }

    async handleMessage(source, message, max_responses=null) {
        if (this.decision_engine) {
            return await this.decision_engine.runSerializedTurn(
                source,
                message,
                max_responses,
                (s, m, mr) => this._handleMessageCore(s, m, mr),
            );
        }
        return await this._handleMessageCore(source, message, max_responses);
    }

    async _handleMessageCore(source, message, max_responses=null) {
        await this.checkTaskDone();
        if (!source || !message) {
            console.warn('Received empty message from', source);
            return false;
        }

        let used_command = false;
        if (max_responses === null) {
            max_responses = settings.max_commands === -1 ? Infinity : settings.max_commands;
        }
        if (max_responses === -1) {
            max_responses = Infinity;
        }

        const self_prompt = source === 'system' || source === this.name;
        const from_other_bot = convoManager.isOtherAgent(source);

        if (!self_prompt && !from_other_bot) { // from user, check for forced commands
            const user_command_name = containsCommand(message);
            if (user_command_name) {
                if (!commandExists(user_command_name)) {
                    this.routeResponse(source, `Command '${user_command_name}' does not exist.`);
                    return false;
                }
                this.routeResponse(source, `*${source} used ${user_command_name.substring(1)}*`);
                if (user_command_name === '!newAction') {
                    // all user-initiated commands are ignored by the bot except for this one
                    // add the preceding message to the history to give context for newAction
                    this.history.add(source, message);
                }
                let execute_res = await executeCommand(this, message);
                if (execute_res) 
                    this.routeResponse(source, execute_res);
                return true;
            }
        }

        if (from_other_bot)
            this.last_sender = source;

        // Now translate the message
        message = await handleEnglishTranslation(message);
        console.log('received message from', source, ':', message);

        const checkInterrupt = () => (
            this.self_prompter.shouldInterrupt(self_prompt) ||
            this.shut_up ||
            convoManager.responseScheduledFor(source) ||
            Boolean(this.decision_engine?.shouldAbortCurrentTurn(self_prompt))
        );
        
        let behavior_log = this.bot.modes.flushBehaviorLog().trim();
        if (behavior_log.length > 0) {
            const MAX_LOG = 500;
            if (behavior_log.length > MAX_LOG) {
                behavior_log = '...' + behavior_log.substring(behavior_log.length - MAX_LOG);
            }
            behavior_log = 'Recent behaviors log: \n' + behavior_log;
            await this.history.add('system', behavior_log);
        }

        // Handle other user messages
        // V23.0 Respeito & Obediência Absoluta ao Usuário Humano:
        // Quando um jogador humano fala, suspende qualquer WorkOrder autônomo e prioriza 100% a ordem do humano!
        if (isAdaptiveMoveEnabled() && !self_prompt && !from_other_bot) {
            if (this.bot) {
                this.bot._activeWorkOrder = null;
                this.bot._humanDirective = {
                    player: source,
                    text: String(message || '').slice(0, 200),
                    ts: Date.now(),
                    expiresAt: Date.now() + 3 * 60 * 1000,
                };
            }
            const isComeHere = /\b(venham|vem|v[eê]m|venha|aqui|c[aá]|come here|follow me|me sig|siga|reunir|juntar|chega aqui)\b/i.test(String(message || ''));
            const botY = this.bot?.entity?.position?.y ?? 64;
            let backlogDirectiveSuffix = '';
            if (!isComeHere) {
                try {
                    const backlog = getSharedCityBacklog();
                    const reqRes = backlog.queueHumanRequests(source, message);
                    if (reqRes.queued.length > 0 || reqRes.reconfirmed.length > 0) {
                        const mySummary = backlog.getSummary(this.name);
                        const mySprint = mySummary.mayor_management?.sprint_by_citizen?.[this.name];
                        if (mySprint) {
                            backlogDirectiveSuffix = ` [BACKLOG DO PREFEITO ANTIGRAVITY v39.0]: Todos os pedidos foram organizados sem perda. Sua tarefa atribuída agora é [${mySprint.id} P${mySprint.priority}] ${mySprint.title} -> execute ${mySprint.action_cmd}!`;
                        }
                    }
                } catch {}
            }
            const directiveNote = isComeHere
                ? `[ORDEM DIRETA DO HUMANO ${source} — PRIORIDADE MÁXIMA ABSOLUTA]: ${source} chamou você ("${message}"). PARE tudo o que estava fazendo! Responda em 1 frase curta e respeitosa (máx 10 palavras) e execute IMEDIATAMENTE ${botY < 56 ? `!goToSurface() e em seguida !goToPlayer("${source}", 3)` : `!goToPlayer("${source}", 3)`}!`
                : `[ORDEM DIRETA DO HUMANO ${source} — PRIORIDADE MÁXIMA ABSOLUTA]: ${source} pediu: "${message}". Obedeça IMEDIATAMENTE antes de qualquer obra autônoma da guilda. Responda em no máximo 1 frase curta e objetiva e execute o !comando correspondente!${backlogDirectiveSuffix}`;
            await this.history.add(source, `${message}\n${directiveNote}`);
        } else {
            await this.history.add(source, message);
        }
        this.history.save();

        if (!self_prompt && this.self_prompter.isActive()) // message is from user during self-prompting
            max_responses = 1; // force only respond to this message, then let self-prompting take over
        for (let i=0; i<max_responses; i++) {
            if (checkInterrupt()) break;
            let history = this.history.getHistory();
            if (this.decision_engine) {
                await this.decision_engine.assessTurnWithJev(history, !self_prompt && i === 0);
            }
            let res = await this.prompter.promptConvo(history);

            console.log(`${this.name} full response to ${source}: ""${res}""`);

            if (res.trim().length === 0) {
                console.warn('no response')
                break; // empty response ends loop
            }

            let command_name = containsCommand(res);

            if (command_name) { // contains query or command
                res = truncCommandMessage(res); // everything after the command is ignored
                this.history.add(this.name, res);
                
                if (!commandExists(command_name)) {
                    this.history.add('system', `Command ${command_name} does not exist.`);
                    console.warn('Agent hallucinated command:', command_name)
                    continue;
                }

                if (checkInterrupt()) break;
                this.self_prompter.handleUserPromptedCmd(self_prompt, isAction(command_name));

                if (isAdaptiveMoveEnabled() && self_prompt) {
                    // V23.0 Modo Silencioso: turnos autônomos (system) executam em silêncio sem spammar o chat público!
                } else if (isAdaptiveMoveEnabled() && !self_prompt && !from_other_bot) {
                    // Ao responder ao jogador humano, fala apenas o texto curto/respeitoso sem sujar o chat com sintaxe !comando(...)
                    let pre_message = res.substring(0, res.indexOf(command_name)).trim();
                    if (pre_message.length > 0) {
                        this.routeResponse(source, pre_message.slice(0, 140));
                    }
                } else if (settings.show_command_syntax === "full") {
                    this.routeResponse(source, res);
                }
                else if (settings.show_command_syntax === "shortened") {
                    // show only "used !commandname"
                    let pre_message = res.substring(0, res.indexOf(command_name)).trim();
                    let chat_message = `*used ${command_name.substring(1)}*`;
                    if (pre_message.length > 0)
                        chat_message = `${pre_message}  ${chat_message}`;
                    this.routeResponse(source, chat_message);
                }
                else {
                    // no command at all
                    let pre_message = res.substring(0, res.indexOf(command_name)).trim();
                    if (pre_message.trim().length > 0)
                        this.routeResponse(source, pre_message);
                }

                let execute_res = await executeCommand(this, res);

                console.log('Agent executed:', command_name, 'and got:', execute_res);
                used_command = true;

                if (execute_res)
                    this.history.add('system', execute_res);
                else
                    break;
            }
            else { // conversation response
                this.history.add(this.name, res);
                this.routeResponse(source, res);
                break;
            }
            
            this.history.save();
        }

        return used_command;
    }

    async routeResponse(to_player, message) {
        if (this.shut_up) return;
        let self_prompt = to_player === 'system' || to_player === this.name;
        // V23.0 Modo Silencioso: mensagens de turno autônomo (system) nunca poluem o chat público em modo adaptativo!
        if (isAdaptiveMoveEnabled() && self_prompt && !this.last_sender) {
            return;
        }
        if (self_prompt && this.last_sender) {
            // this is for when the agent is prompted by system while still in conversation
            // so it can respond to events like death but be routed back to the last sender
            to_player = this.last_sender;
        }

        if (convoManager.isOtherAgent(to_player) && convoManager.inConversation(to_player)) {
            // if we're in an ongoing conversation with the other bot, send the response to it
            convoManager.sendToBot(to_player, message);
        }
        else {
            // otherwise, use open chat
            this.openChat(message);
            // note that to_player could be another bot, but if we get here the conversation has ended
        }
    }

    async openChat(message) {
        let to_translate = message;
        let remaining = '';
        let command_name = containsCommand(message);
        let translate_up_to = command_name ? message.indexOf(command_name) : -1;
        if (translate_up_to != -1) { // don't translate the command
            to_translate = to_translate.substring(0, translate_up_to);
            remaining = message.substring(translate_up_to);
        }
        message = (await handleTranslation(to_translate)).trim() + " " + remaining;
        // newlines are interpreted as separate chats, which triggers spam filters. replace them with spaces
        message = message.replaceAll('\n', ' ');

        if (settings.only_chat_with.length > 0) {
            for (let username of settings.only_chat_with) {
                this.bot.whisper(username, message);
            }
        }
        else {
            if (settings.speak) {
                speak(to_translate, this.prompter.profile.speak_model);
            }
            if (settings.chat_ingame) {this.bot.chat(message);}
            sendOutputToServer(this.name, message);
            this._appendPortalOutbox({ from: this.name, role: 'agent', message });
        }
    }

    _appendPortalOutbox(entry) {
        const portalDir = process.env.MINDCRAFT_PORTAL_DIR;
        if (!portalDir) return;
        try {
            const outPath = path.join(portalDir, 'portal_outbox.jsonl');
            appendFileSync(outPath, JSON.stringify({ ts: Date.now(), ...entry }) + '\n', 'utf8');
        } catch {
            // telemetria do Portal nunca deve interromper o agente
        }
    }

    _startPortalInboxPoller() {
        const portalDir = process.env.MINDCRAFT_PORTAL_DIR;
        if (!portalDir || this._portalPoller) return;
        const inboxFile = path.join(portalDir, `inbox_${this.name}.jsonl`);
        this._portalPoller = setInterval(() => {
            try {
                if (!existsSync(inboxFile)) return;
                const raw = readFileSync(inboxFile, 'utf8').trim();
                if (!raw) return;
                writeFileSync(inboxFile, '', 'utf8');
                for (const line of raw.split('\n')) {
                    if (!line.trim()) continue;
                    const item = JSON.parse(line);
                    if (item && item.kind === 'pix_patron') {
                        this._handlePixPatronInbox(item);
                        continue;
                    }
                    const sender = (item.from || process.env.MINDCRAFT_HUMAN_PLAYER || 'Jogador').trim();
                    const text = String(item.message || '').trim();
                    if (text && this.respondFunc) {
                        this.respondFunc(sender, text);
                    }
                }
            } catch {
                // ignora arquivo em escrita parcial
            }
        }, 900);
    }

    _handlePixPatronInbox(item) {
        try {
            const missionId = String(item.mission_id || 'PIX-01').trim();
            const supporter = String(item.supporter || 'Apoiador PIX').trim().slice(0, 32);
            const amountBrl = Math.max(3, Number(item.amount_brl || 3));
            const amtFmt = amountBrl.toFixed(2).replace('.', ',');
            const message = String(item.message || '').trim().slice(0, 300);
            const actionCmd = String(item.action_cmd || '!beautifyCivicDetail("auto")').trim();
            const title = String(item.title || message).trim();
            if (!message) return;

            this.mind?.recordThought?.(
                `Recebi missão PIX ${missionId} de ${supporter} (R$ ${amtFmt}): "${message}". Agradeci e vou executar ${actionCmd}!`,
                'sociedade'
            );
            if (this.bot) {
                this.bot._activeWorkOrder = null;
                this.bot._pixPatronDirective = {
                    missionId,
                    supporter,
                    amountBrl,
                    message,
                    actionCmd,
                    title,
                    announcedAck: true,
                    executedTurn: false,
                    ts: Date.now(),
                    expiresAt: Date.now() + 10 * 60 * 1000,
                };
            }

            const shortPreview = message.length > 90 ? `${message.slice(0, 90)}…` : message;
            const ackText = `[PIX R$ ${amtFmt} · ${missionId}] Muito obrigado pelo apoio ao projeto, ${supporter}! Assumi sua missão ("${shortPreview}") — mãos à obra agora!`;
            this.openChat(ackText).catch(() => {});

            if (this.isIdle() && !this.decision_engine?._turnBusy && !this.bot?.currentWindow) {
                this._dispatchPixPatronTurn();
            }
        } catch (err) {
            console.warn(`[PIX] Falha ao processar missão de apoiador:`, err?.message || err);
        }
    }

    _dispatchPixPatronTurn() {
        const d = this.bot?._pixPatronDirective;
        if (!d || d.executedTurn) return false;
        if (Date.now() > Number(d.expiresAt || 0)) {
            this.bot._pixPatronDirective = null;
            return false;
        }
        d.executedTurn = true;
        const amtFmt = Number(d.amountBrl || 3).toFixed(2).replace('.', ',');
        const prompt = `[MISSÃO PIX APOIADOR ${d.missionId} — PRIORIDADE MÁXIMA DE ${d.supporter} (PIX R$ ${amtFmt})]: O apoiador enviou: "${d.message}". Assuma esta atividade imediatamente em modo 100% Survival e execute ${d.actionCmd} (ou a !skill Survival mais fiel ao pedido) até concluir!`;
        this.handleMessage('system', prompt).catch(() => {});
        return true;
    }

    startEvents() {
        // Custom events
        this.bot.on('time', () => {
            if (this.bot.time.timeOfDay == 0)
            this.bot.emit('sunrise');
            else if (this.bot.time.timeOfDay == 6000)
            this.bot.emit('noon');
            else if (this.bot.time.timeOfDay == 12000)
            this.bot.emit('sunset');
            else if (this.bot.time.timeOfDay == 18000)
            this.bot.emit('midnight');
        });

        let prev_health = this.bot.health;
        this.bot.lastDamageTime = 0;
        this.bot.lastDamageTaken = 0;
        this.bot.on('health', () => {
            if (this.bot.health < prev_health) {
                this.bot.lastDamageTime = Date.now();
                this.bot.lastDamageTaken = prev_health - this.bot.health;
                this.adaptive_nav?.onDamage(this.bot.lastDamageTaken);
            }
            prev_health = this.bot.health;
        });
        // Logging callbacks
        this.bot.on('error' , (err) => {
            console.error('Error event!', err);
        });
        // Use connection handler for runtime disconnects
        this.bot.on('end', (reason) => {
            if (!this._disconnectHandled) {
                const { msg } = handleDisconnection(this.name, reason);
                this.cleanKill(msg);
            }
        });
        this.bot.on('death', () => {
            this.actions.cancelResume();
            this.actions.stop();
            this.mind?.recordDeath('queda_no_mundo');
        });
        this.bot.on('sleep', () => {
            this.mind?.recordSleep();
        });
        this.bot.on('kicked', (reason) => {
            if (!this._disconnectHandled) {
                const { msg } = handleDisconnection(this.name, reason);
                this.cleanKill(msg);
            }
        });
        this.bot.on('messagestr', async (message, _, jsonMsg) => {
            if (jsonMsg.translate && jsonMsg.translate.startsWith('death') && message.startsWith(this.name)) {
                console.log('Agent died: ', message);
                this.adaptive_nav?.onDeath();
                let death_pos = this.bot.entity.position;
                this.memory_bank.rememberPlace('last_death_position', death_pos.x, death_pos.y, death_pos.z);
                let death_pos_text = null;
                if (death_pos) {
                    death_pos_text = `x: ${death_pos.x.toFixed(2)}, y: ${death_pos.y.toFixed(2)}, z: ${death_pos.z.toFixed(2)}`;
                }
                let dimention = this.bot.game.dimension;
                this.handleMessage('system', `You died at position ${death_pos_text || "unknown"} in the ${dimention} dimension with the final message: '${message}'. Your place of death is saved as 'last_death_position' if you want to return. Previous actions were stopped and you have respawned.`);
            }
        });
        this.bot.on('idle', () => {
            this.bot.clearControlStates();
            this.bot.pathfinder.stop(); // clear any lingering pathfinder
            this.bot.modes.unPauseAll();
            setTimeout(() => {
                if (this.isIdle()) {
                    if (this.bot?._pixPatronDirective && !this.bot._pixPatronDirective.executedTurn && !this.decision_engine?._turnBusy) {
                        this._dispatchPixPatronTurn();
                        return;
                    }
                    this.actions.resumeAction();
                }
            }, 1000);
        });

        // Init NPC controller
        this.npc.init();

        // This update loop ensures that each update() is called one at a time, even if it takes longer than the interval
        const INTERVAL = 300;
        let last = Date.now();
        setTimeout(async () => {
            while (true) {
                let start = Date.now();
                await this.update(start - last);
                let remaining = INTERVAL - (Date.now() - start);
                if (remaining > 0) {
                    await new Promise((resolve) => setTimeout(resolve, remaining));
                }
                last = start;
            }
        }, INTERVAL);

        this.bot.emit('idle');
    }

    async update(delta) {
        this.adaptive_nav?.tick(delta);
        this.guild_board?.publishSnapshot();
        if (this.bot?.entity && this.mind && this.society) {
            const nowMs = Date.now();
            if (!this._lastMindSyncMs || nowMs - this._lastMindSyncMs >= 5000) {
                this._lastMindSyncMs = nowMs;
                const invItems = this.bot.inventory?.items?.() || [];
                const invFill = Math.min(1, invItems.length / 36);
                const hasIron = invItems.some(it => String(it?.name || '').startsWith('iron_') || String(it?.name || '').startsWith('diamond_'));
                const missingToolsOrArmor = ['_pickaxe', '_axe', '_shovel', '_sword'].some((sfx) => {
                    const match = invItems.filter(it => it?.name?.endsWith(sfx) && !(sfx === '_axe' && it.name.endsWith('_pickaxe')));
                    return match.length === 0 || match.every(it => it.name.startsWith('wooden_'));
                }) || [5, 6, 7, 8].some(idx => !this.bot.inventory?.slots?.[idx]);
                const curDay = Math.floor((this.bot.time?.age || 0) / 24000);
                const tod = this.bot.time?.timeOfDay ?? 6000;
                const socState = this.society.sync(curDay, tod, (msg, kind) => this.guild_board?.postRadio(msg, kind));
                const ledger = getSharedKnowledgeLedger();
                if (ledger && isAdaptiveMoveEnabled()) {
                    try {
                        const biomeNow = world.getBiomeName(this.bot) || 'plains';
                        const nearAnimals = world.getNearbyEntities(this.bot, 24)
                            .filter(e => e?.name && ['cow', 'sheep', 'pig', 'chicken', 'bee', 'rabbit', 'horse', 'wolf', 'salmon', 'cod'].includes(e.name))
                            .map(e => e.name);
                        const nearRes = world.getNearestBlocks(this.bot, ['oak_log', 'birch_log', 'sugar_cane', 'clay', 'sand', 'iron_ore', 'coal_ore', 'wheat', 'carrots'], 16, 6)
                            .map(b => b?.name)
                            .filter(Boolean);
                        const ecoRes = ledger.recordBiomeObservation(this.name, biomeNow, this.bot.entity.position, nearRes, nearAnimals);
                        if (ecoRes?.isNewBiome) {
                            this.mind.recordMilestone(`Descobriu o bioma ${biomeNow}`);
                            this.mind.recordThought(`Novo bioma descoberto: ${biomeNow}! Registrando recursos locais para toda a Guilda.`);
                        }
                        if (ecoRes?.leveledUp) {
                            this.mind.recordMilestone(`Evoluiu sabedoria Minecraft para Nível ${ecoRes.newLevel}`);
                            this.mind.recordThought(`Meu conhecimento sobre biomas, materiais, animais e plantações evoluiu para o Nível ${ecoRes.newLevel}!`);
                        }
                    } catch {}
                }
                this.mind.updateFromWorld({
                    health: this.bot.health ?? 20,
                    food: this.bot.food ?? 20,
                    timeOfDay: tod,
                    day: curDay,
                    inventoryFill: invFill,
                    hasIronGear: hasIron,
                    missingToolsOrArmor,
                    societyEra: socState?.era_id || 1,
                    allyNeedsCount: (socState?.emergencies || []).length,
                });
            }
        }
        await this.bot.modes.update();
        this.self_prompter.update(delta);
        await this.checkTaskDone();
    }

    isIdle() {
        return !this.actions.executing;
    }
    

    cleanKill(msg='Killing agent process...', code=1) {
        this.adaptive_nav?.flushSync();
        this.decision_engine?.flushSync();
        this.team_coordinator?.releaseAllLeases();
        this.guild_board?.publishSnapshot(true);
        this.mind?.persist(true);
        getSharedKnowledgeLedger()?.persist(true);
        this.history.add('system', msg);
        this.bot.chat(code > 1 ? 'Restarting.': 'Exiting.');
        this.history.save();
        process.exit(code);
    }
    async checkTaskDone() {
        if (this.task.data) {
            let res = this.task.isDone();
            if (res) {
                await this.history.add('system', `Task ended with score : ${res.score}`);
                await this.history.save();
                // await new Promise(resolve => setTimeout(resolve, 3000)); // Wait 3 second for save to complete
                console.log('Task finished:', res.message);
                this.killAll();
            }
        }
    }

    killAll() {
        serverProxy.shutdown();
    }
}
