/**
 * TeamCoordinator — Motor de Trabalho Cooperativo Multi-Agente v17.0 (TW-01..TW-50).
 *
 * Opt-in estrito via `isAdaptiveMoveEnabled()` (preserva 100% do protocolo TCC congelado).
 * Módulo folha (sem imports de skills/adaptive_nav/guild_board) para zero ciclos ESM.
 *
 * Coordena em tempo real entre os 5 processos independentes via `guild_member_<Name>.json`:
 *   - Proteção absoluta de pilares/andaimes ativos e blocos sob aliados (`TW-01..TW-10`);
 *   - Leases distribuídos de setores, Sítio Grande, frentes de estrada, quadrantes A-frame e viveiros (`TW-11..TW-20`);
 *   - Desconflito de baús/fornalhas, fair-share de estoque e pedidos de suprimento (`TW-21..TW-30`);
 *   - Espaçamento físico, combate coordenado anti-fogo-amigo e resgate único (`TW-31..TW-40`);
 *   - Revezamento [Relay], telemetria de sinergia e comandos cooperativos (`TW-41..TW-50`).
 */
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import Vec3 from 'vec3';

const botToCoordinator = new WeakMap();

export function isAdaptiveMoveForTeam() {
    if (process.env.MINDCRAFT_ADAPTIVE_MOVE === '1') return true;
    for (const arg of process.argv) {
        if (/^[A-Za-z0-9_]{2,20}$/.test(arg) && existsSync(path.resolve(`./bots/${arg}/.adaptive_move`))) {
            return true;
        }
    }
    return false;
}

export function registerTeamCoordinator(agent) {
    if (!agent) return null;
    const tc = new TeamCoordinator(agent);
    if (agent.bot) {
        tc.attachBot(agent.bot);
    }
    return tc;
}

export function getTeamCoordinator(bot) {
    if (!bot || !isAdaptiveMoveForTeam()) return null;
    return botToCoordinator.get(bot) || bot._agent?.team_coordinator || null;
}

function posKeyOf(pos) {
    if (!pos) return '';
    return `${Math.floor(pos.x)},${Math.floor(pos.y)},${Math.floor(pos.z)}`;
}

export class TeamCoordinator {
    constructor(agent) {
        this.agent = agent;
        this.name = agent?.name || 'Unknown';
        this.bot = null;
        this._activeScaffolds = [];
        this._workLeases = {};
        this._activeContainer = null;
        this._furnaceJobs = {};
        this._supplyRequests = [];
        this._combatDistress = null;
        this._dropHotspots = [];
        this._lastYieldMs = 0;
        this._lastRelayMsByKey = {};
        this.stats = {
            pillar_saves: 0,
            scaffolds_leased: 0,
            sector_redirects: 0,
            coop_slices: 0,
            supply_fulfilled: 0,
            chest_deconflicts: 0,
            combat_assists: 0,
            relays_posted: 0,
        };
    }

    isEnabled() {
        return isAdaptiveMoveForTeam();
    }

    attachBot(bot) {
        if (!bot) return;
        this.bot = bot;
        botToCoordinator.set(bot, this);
    }

    _readAllies() {
        if (!this.isEnabled()) return [];
        const gb = this.agent?.guild_board;
        if (gb && typeof gb.readActiveMembers === 'function') {
            return gb.readActiveMembers(false) || [];
        }
        return [];
    }

    _flushSnapshot() {
        if (!this.isEnabled()) return;
        try {
            this.agent?.guild_board?.publishSnapshot?.(true);
        } catch {}
    }

    gcExpiredState() {
        const nowSec = Math.floor(Date.now() / 1000);
        this._activeScaffolds = this._activeScaffolds.filter(s => s && nowSec <= (s.expires_ts || 0));
        for (const [k, lease] of Object.entries(this._workLeases)) {
            if (!lease || nowSec > (lease.expires_ts || 0)) {
                delete this._workLeases[k];
            }
        }
        if (this._activeContainer && nowSec > (this._activeContainer.expires_ts || 0)) {
            this._activeContainer = null;
        }
        for (const [k, job] of Object.entries(this._furnaceJobs)) {
            if (!job || nowSec > (job.ready_ts || 0) + 120) {
                delete this._furnaceJobs[k];
            }
        }
        this._supplyRequests = this._supplyRequests.filter(r => r && nowSec <= (r.expires_ts || 0));
        if (this._combatDistress && nowSec > (this._combatDistress.expires_ts || 0)) {
            this._combatDistress = null;
        }
        this._dropHotspots = this._dropHotspots.filter(h => h && nowSec <= (h.expires_ts || 0));
    }

    // --------------------------------------------------------- Pilar I: Andaimes & Segurança (TW-01..TW-10)
    hasActiveScaffold() {
        this.gcExpiredState();
        return this._activeScaffolds.length > 0;
    }

    registerScaffold(colX, yMin, yMax, colZ, purpose = 'climb', ttlSec = 110) {
        if (!this.isEnabled()) return null;
        this.gcExpiredState();
        const x = Math.floor(colX);
        const z = Math.floor(colZ);
        const y0 = Math.floor(Math.min(yMin, yMax));
        const y1 = Math.floor(Math.max(yMin, yMax));
        const nowSec = Math.floor(Date.now() / 1000);
        this._activeScaffolds = this._activeScaffolds.filter(s => !(s.x === x && s.z === z));
        const entry = {
            x,
            yMin: y0,
            yMax: y1,
            z,
            purpose,
            owner: this.name,
            started_ts: nowSec,
            expires_ts: nowSec + Math.max(25, ttlSec),
        };
        this._activeScaffolds.push(entry);
        this.stats.scaffolds_leased += 1;
        this._flushSnapshot();
        return entry;
    }

    releaseScaffold(colX = null, colZ = null) {
        if (!this.isEnabled()) return;
        if (colX === null || colZ === null) {
            this._activeScaffolds = [];
        } else {
            const x = Math.floor(colX);
            const z = Math.floor(colZ);
            this._activeScaffolds = this._activeScaffolds.filter(s => !(s.x === x && s.z === z));
        }
        this._flushSnapshot();
    }

    isBlockUnderLiveAlly(bot, blockPos, horizRadius = 1.68) {
        if (!this.isEnabled() || !blockPos) return { protected: false };
        const selfName = bot?.username || this.name;
        const bx = Math.floor(blockPos.x) + 0.5;
        const by = Math.floor(blockPos.y);
        const bz = Math.floor(blockPos.z) + 0.5;

        const players = bot?.players || {};
        for (const [uname, pl] of Object.entries(players)) {
            if (!uname || uname === selfName) continue;
            const ap = pl?.entity?.position;
            if (!ap) continue;
            const hDist = Math.hypot(ap.x - bx, ap.z - bz);
            if (hDist <= horizRadius && ap.y >= by - 0.35 && ap.y <= by + 20) {
                return { protected: true, allyName: uname, reason: 'live_entity_above' };
            }
        }

        const allies = this._readAllies();
        for (const ally of allies) {
            if (!ally?.name || ally.name === selfName || !ally.pos) continue;
            const ap = ally.pos;
            const hDist = Math.hypot((Number(ap.x) + 0.5) - bx, (Number(ap.z) + 0.5) - bz);
            if (hDist <= Math.max(horizRadius, 1.8) && Number(ap.y) >= by - 0.35 && Number(ap.y) <= by + 20) {
                return { protected: true, allyName: ally.name, reason: 'guild_snapshot_above' };
            }
        }
        return { protected: false };
    }

    isBlockProtectedByAllyScaffold(bot, blockPos, horizBuffer = 1) {
        if (!this.isEnabled() || !blockPos) return { protected: false };
        const selfName = bot?.username || this.name;
        const bx = Math.floor(blockPos.x);
        const by = Math.floor(blockPos.y);
        const bz = Math.floor(blockPos.z);
        const nowSec = Math.floor(Date.now() / 1000);

        for (const ally of this._readAllies()) {
            if (!ally?.name || ally.name === selfName) continue;
            for (const s of (ally.active_scaffolds || [])) {
                if (!s || nowSec > (s.expires_ts || 0)) continue;
                if (
                    Math.abs(bx - Number(s.x)) <= horizBuffer &&
                    Math.abs(bz - Number(s.z)) <= horizBuffer &&
                    by <= Number(s.yMax) + 1 &&
                    by >= Number(s.yMin) - 1
                ) {
                    return { protected: true, allyName: ally.name, scaffold: s };
                }
            }
        }
        return { protected: false };
    }

    isColumnProtectedForAllies(bot, colX, colZ, checkRadius = 3.0) {
        if (!this.isEnabled()) return { protected: false };
        const px = Math.floor(colX);
        const pz = Math.floor(colZ);
        const under = this.isBlockUnderLiveAlly(bot, new Vec3(px, 64, pz), checkRadius);
        if (under.protected) return under;
        return this.isBlockProtectedByAllyScaffold(bot, new Vec3(px, 65, pz), Math.max(1, Math.round(checkRadius - 1)));
    }

    async waitUntilColumnClearOfAllies(bot, x, y, z, maxWaitMs = 3200) {
        if (!this.isEnabled() || !bot) return true;
        const bx = Math.floor(x) + 0.5;
        const by = Math.floor(y);
        const bz = Math.floor(z) + 0.5;
        const selfName = bot.username || this.name;
        const hasAllyAbove = () => {
            for (const [uname, pl] of Object.entries(bot.players || {})) {
                if (!uname || uname === selfName) continue;
                const ap = pl?.entity?.position;
                if (!ap) continue;
                if (Math.hypot(ap.x - bx, ap.z - bz) <= 1.45 && ap.y >= by - 0.25) {
                    return uname;
                }
            }
            return null;
        };
        const t0 = Date.now();
        let blocker = hasAllyAbove();
        while (blocker && Date.now() - t0 < maxWaitMs && !bot.interrupt_code) {
            await new Promise(r => setTimeout(r, 200));
            blocker = hasAllyAbove();
        }
        if (blocker) {
            this.postRelay(`${blocker} ainda está apoiado no meu andaime em (${Math.floor(x)},${by},${Math.floor(z)}) — mantendo o bloco seguro!`, 'scaffold');
            this.recordTeamworkEvent('pillar_saves', blocker, 'safe_teardown_yield');
            return false;
        }
        return true;
    }

    isVoxelOccupiedByAllyHitbox(bot, x, y, z) {
        if (!this.isEnabled() || !bot?.players) return { occupied: false };
        const selfName = bot.username || this.name;
        const vx = Math.floor(x) + 0.5;
        const vy = Math.floor(y);
        const vz = Math.floor(z) + 0.5;
        for (const [uname, pl] of Object.entries(bot.players)) {
            if (!uname || uname === selfName) continue;
            const ap = pl?.entity?.position;
            if (!ap) continue;
            if (Math.abs(ap.x - vx) < 0.78 && Math.abs(ap.z - vz) < 0.78 && vy >= Math.floor(ap.y) && vy <= Math.floor(ap.y + 1.85)) {
                return { occupied: true, allyName: uname };
            }
        }
        return { occupied: false };
    }

    // --------------------------------------------------------- Pilar II: Leases & Frentes (TW-11..TW-20)
    acquireLease(key, kind, box = null, ttlSec = 135, subSlice = null) {
        if (!this.isEnabled() || !key) return { acquired: true, slice: subSlice };
        this.gcExpiredState();
        const nowSec = Math.floor(Date.now() / 1000);
        const existing = this._workLeases[key];
        const myStarted = existing?.started_ts || nowSec;

        for (const ally of this._readAllies()) {
            const allyLease = ally?.work_leases?.[key];
            if (!allyLease || nowSec > (allyLease.expires_ts || 0)) continue;
            const allyStarted = Number(allyLease.started_ts || 0);
            if (allyStarted < myStarted || (allyStarted === myStarted && String(ally.name) < this.name)) {
                return { acquired: false, holder: ally.name, slice: allyLease.slice || null };
            }
        }

        this._workLeases[key] = {
            kind,
            box,
            slice: subSlice,
            started_ts: myStarted,
            expires_ts: nowSec + Math.max(30, ttlSec),
        };
        this._flushSnapshot();
        return { acquired: true, slice: subSlice };
    }

    releaseLease(keyPrefix = null) {
        if (!this.isEnabled()) return;
        if (!keyPrefix) {
            this._workLeases = {};
        } else {
            for (const k of Object.keys(this._workLeases)) {
                if (k === keyPrefix || k.startsWith(keyPrefix)) {
                    delete this._workLeases[k];
                }
            }
        }
        this._flushSnapshot();
    }

    releaseAllLeases() {
        this._activeScaffolds = [];
        this._workLeases = {};
        this._activeContainer = null;
        this._flushSnapshot();
    }

    claimCanopyCluster(seedX, seedZ, radius = 6) {
        if (!this.isEnabled()) return true;
        this.gcExpiredState();
        const nowSec = Math.floor(Date.now() / 1000);
        for (const ally of this._readAllies()) {
            for (const [lk, lv] of Object.entries(ally.work_leases || {})) {
                if (!lk.startsWith('canopy:') || !lv || nowSec > (lv.expires_ts || 0)) continue;
                const dist = Math.hypot((lv.box?.x ?? 9999) - seedX, (lv.box?.z ?? 9999) - seedZ);
                if (dist <= Math.max(8, radius + 2)) {
                    return false;
                }
            }
        }
        const key = `canopy:${Math.round(seedX)},${Math.round(seedZ)}`;
        const res = this.acquireLease(key, 'canopy', { x: Math.round(seedX), z: Math.round(seedZ), r: radius }, 95);
        return res.acquired;
    }

    pickUnclaimedDebrisSector(requestedSector, candidateOrder, dirtyCheckFn = null) {
        const req = String(requestedSector || 'auto').toLowerCase().trim();
        const nowSec = Math.floor(Date.now() / 1000);
        const lockedByOther = (secKey) => {
            for (const ally of this._readAllies()) {
                const l = ally?.work_leases?.[`debris:${secKey}`];
                if (l && nowSec <= (l.expires_ts || 0)) return ally.name;
            }
            return null;
        };

        if (req && req !== 'auto' && req !== 'global_sweep') {
            const holder = lockedByOther(req);
            if (!holder) {
                return { sector: req, redirected: false };
            }
            for (const alt of candidateOrder) {
                if (alt === req || lockedByOther(alt)) continue;
                if (!dirtyCheckFn || dirtyCheckFn(alt)) {
                    this.recordTeamworkEvent('sector_redirects', holder, `${req}->${alt}`);
                    return { sector: alt, redirected: true, blockedBy: holder };
                }
            }
            return { sector: 'global_sweep', redirected: true, blockedBy: holder };
        }

        for (const cand of candidateOrder) {
            if (lockedByOther(cand)) continue;
            if (!dirtyCheckFn || dirtyCheckFn(cand)) {
                return { sector: cand, redirected: cand !== req && req !== 'auto' };
            }
        }
        return { sector: 'global_sweep', redirected: false };
    }

    resolveSitioRenovationMode() {
        if (!this.isEnabled()) return { mode: 'full', anchor: [6, 64, 220] };
        const nowSec = Math.floor(Date.now() / 1000);
        const allies = this._readAllies();
        let roofHolder = null;
        let groundHolder = null;
        for (const ally of allies) {
            const rLease = ally?.work_leases?.['sitio:roof_climb'];
            if (rLease && nowSec <= (rLease.expires_ts || 0)) roofHolder = ally.name;
            const gLease = ally?.work_leases?.['sitio:ground_perimeter'];
            if (gLease && nowSec <= (gLease.expires_ts || 0)) groundHolder = ally.name;
        }
        if (!roofHolder) {
            const acq = this.acquireLease('sitio:roof_climb', 'sitio_roof', { x1: -16, x2: 10, z1: 204, z2: 233 }, 120, 'full');
            if (acq.acquired) {
                return { mode: 'full', anchor: [6, 64, 220] };
            }
            roofHolder = acq.holder;
        }
        if (!groundHolder) {
            const acqG = this.acquireLease('sitio:ground_perimeter', 'sitio_ground', { x1: 6, x2: 13, z1: 217, z2: 236 }, 90, 'ground_only');
            if (acqG.acquired) {
                this.recordTeamworkEvent('sector_redirects', roofHolder, 'sitio:ground_only');
                return { mode: 'ground_only', holder: roofHolder };
            }
        }
        return { mode: 'skip', holder: roofHolder || groundHolder };
    }

    assignCoopQuadrant(projectKey, maxBuilders = 2) {
        if (!this.isEnabled()) return { allowed: true, slice: 'all' };
        const nowSec = Math.floor(Date.now() / 1000);
        const prefix = `build:${projectKey}`;
        const activeBuilders = [];
        for (const ally of this._readAllies()) {
            for (const [lk, lv] of Object.entries(ally.work_leases || {})) {
                if ((lk === prefix || lk.startsWith(`${prefix}:`)) && lv && nowSec <= (lv.expires_ts || 0)) {
                    activeBuilders.push({ name: ally.name, slice: lv.slice || 'west_north' });
                }
            }
        }
        if (activeBuilders.length >= maxBuilders) {
            return { allowed: false, holder: activeBuilders.map(b => b.name).join(', ') };
        }
        const westTaken = activeBuilders.some(b => b.slice === 'west_north');
        const chosenSlice = westTaken ? 'east_south' : 'west_north';
        const acq = this.acquireLease(`${prefix}:${chosenSlice}`, 'coop_build', { project: projectKey }, 135, chosenSlice);
        if (!acq.acquired) {
            return { allowed: false, holder: acq.holder };
        }
        if (activeBuilders.length > 0) {
            this.recordTeamworkEvent('coop_slices', activeBuilders[0].name, `${projectKey}:${chosenSlice}`);
        }
        return { allowed: true, slice: chosenSlice };
    }

    assignRoadDirection(x1, z1, x2, z2) {
        const ax = Math.floor(x1);
        const az = Math.floor(z1);
        const bx = Math.floor(x2);
        const bz = Math.floor(z2);
        const forwardKey = (ax < bx || (ax === bx && az <= bz)) ? `${ax},${az}->${bx},${bz}` : `${bx},${bz}->${ax},${az}`;
        const leasePrefix = `road:${forwardKey}`;
        if (!this.isEnabled()) return { allowed: true, forward: true, key: leasePrefix };

        const nowSec = Math.floor(Date.now() / 1000);
        const activePavers = [];
        for (const ally of this._readAllies()) {
            for (const [lk, lv] of Object.entries(ally.work_leases || {})) {
                if ((lk === leasePrefix || lk.startsWith(`${leasePrefix}:`)) && lv && nowSec <= (lv.expires_ts || 0)) {
                    activePavers.push({ name: ally.name, slice: lv.slice || 'forward' });
                }
            }
        }
        if (activePavers.length >= 2) {
            return { allowed: false, forward: true, key: leasePrefix, holder: activePavers.map(p => p.name).join(', ') };
        }
        const forwardTaken = activePavers.some(p => p.slice === 'forward');
        const dir = forwardTaken ? 'reverse' : 'forward';
        this.acquireLease(`${leasePrefix}:${dir}`, 'road', { forwardKey }, 120, dir);
        if (activePavers.length > 0) {
            this.recordTeamworkEvent('coop_slices', activePavers[0].name, `${leasePrefix}:${dir}`);
        }
        return { allowed: true, forward: dir === 'forward', key: leasePrefix };
    }

    pickBalancedTreeFarmSide(requestedSide = 'auto') {
        const req = String(requestedSide || 'auto').toLowerCase().trim();
        if (!this.isEnabled()) {
            return { side: req === 'west' ? 'west' : 'east', rowSlice: 'all', redirected: false };
        }
        const nowSec = Math.floor(Date.now() / 1000);
        const inEast = [];
        const inWest = [];
        for (const ally of this._readAllies()) {
            const leases = ally.work_leases || {};
            if (leases['treefarm:east'] && nowSec <= (leases['treefarm:east'].expires_ts || 0)) inEast.push(ally.name);
            else if (ally.pos && ally.pos.x >= 70 && ally.pos.x <= 92 && ally.pos.z >= 202 && ally.pos.z <= 228) inEast.push(ally.name);
            if (leases['treefarm:west'] && nowSec <= (leases['treefarm:west'].expires_ts || 0)) inWest.push(ally.name);
            else if (ally.pos && ally.pos.x <= -70 && ally.pos.x >= -92 && ally.pos.z >= 202 && ally.pos.z <= 228) inWest.push(ally.name);
        }
        // v100.5: Em modo 'auto', prefere Bosque Oeste (-78,64,214, onde há 48 toras maduras!) quando livre/empatado,
        // eliminando 45 bloqueios DG em !tendTreeFarm(["auto"]) no Bosque Leste sem toras maduras!
        let side = req === 'east' || req === 'west' ? req : (inWest.length <= inEast.length ? 'west' : 'east');
        let redirected = false;
        if (side === 'east' && inEast.length > 0 && inWest.length === 0) {
            side = 'west';
            redirected = true;
            this.recordTeamworkEvent('sector_redirects', inEast[0], 'treefarm:east->west');
        } else if (side === 'west' && inWest.length > 0 && inEast.length === 0) {
            side = 'east';
            redirected = true;
            this.recordTeamworkEvent('sector_redirects', inWest[0], 'treefarm:west->east');
        }
        const sameSideCount = side === 'east' ? inEast.length : inWest.length;
        const rowSlice = sameSideCount === 0 ? 'all' : (sameSideCount % 2 === 1 ? 'south' : 'north');
        this.acquireLease(`treefarm:${side}`, 'treefarm', { side }, 105, rowSlice);
        return { side, rowSlice, redirected };
    }

    canWorkOnPersonalHouse(ownerName, botPos = null) {
        if (!this.isEnabled() || !ownerName) return { allowed: true };
        const cleanOwner = String(ownerName).trim();
        if (cleanOwner.toLowerCase() === this.name.toLowerCase()) {
            this.acquireLease(`house:${cleanOwner}`, 'personal_house', { owner: cleanOwner }, 120, 'owner');
            return { allowed: true };
        }
        const nowSec = Math.floor(Date.now() / 1000);
        for (const ally of this._readAllies()) {
            if (ally.name.toLowerCase() !== cleanOwner.toLowerCase()) continue;
            if (ally.work_leases?.[`house:${cleanOwner}`] && nowSec <= (ally.work_leases[`house:${cleanOwner}`].expires_ts || 0)) {
                return { allowed: false, holder: ally.name, reason: `${ally.name} está construindo sua própria casa agora` };
            }
            if (botPos && ally.pos && Math.hypot((ally.pos.x || 0) - botPos.x, (ally.pos.z || 0) - botPos.z) <= 12) {
                return { allowed: false, holder: ally.name, reason: `${ally.name} está no próprio lote agora` };
            }
        }
        return { allowed: true };
    }

    // --------------------------------------------------------- Pilar III: Logística Cooperativa (TW-21..TW-30)
    setActiveContainer(pos, kind = 'chest', ttlSec = 12) {
        if (!this.isEnabled() || !pos) return;
        const nowSec = Math.floor(Date.now() / 1000);
        this._activeContainer = {
            key: posKeyOf(pos),
            kind,
            expires_ts: nowSec + Math.max(4, ttlSec),
        };
        this._flushSnapshot();
    }

    clearActiveContainer() {
        if (!this._activeContainer) return;
        this._activeContainer = null;
        this._flushSnapshot();
    }

    isContainerBusyByAlly(pos) {
        if (!this.isEnabled() || !pos) return { busy: false };
        const k = posKeyOf(pos);
        const nowSec = Math.floor(Date.now() / 1000);
        for (const ally of this._readAllies()) {
            const c = ally.active_container;
            if (!c || nowSec > (c.expires_ts || 0)) continue;
            if (c.key === k) {
                return { busy: true, allyName: ally.name };
            }
        }
        return { busy: false };
    }

    computeFairShareQty(itemName, desiredQty, totalChestStock, activeAlliesCount = 1) {
        const want = Math.max(1, Math.floor(desiredQty || 1));
        const stock = Math.max(0, Math.floor(totalChestStock || 0));
        if (stock === 0) return 0;
        if (!this.isEnabled() || activeAlliesCount < 1) return Math.min(want, stock);
        if (stock < want * 1.7 && stock > 4) {
            return Math.max(1, Math.min(want, Math.floor(stock * 0.6)));
        }
        return Math.min(want, stock);
    }

    registerFurnaceBatch(pos, itemName, count, durationSec = 90) {
        if (!this.isEnabled() || !pos) return;
        const nowSec = Math.floor(Date.now() / 1000);
        const k = posKeyOf(pos);
        this._furnaceJobs[k] = {
            owner: this.name,
            item: itemName,
            count: Math.max(1, Math.floor(count || 1)),
            started_ts: nowSec,
            ready_ts: nowSec + Math.max(12, Math.floor(durationSec)),
        };
        this._flushSnapshot();
    }

    canCollectFurnace(pos) {
        if (!this.isEnabled() || !pos) return { allowed: true };
        const k = posKeyOf(pos);
        const nowSec = Math.floor(Date.now() / 1000);
        for (const ally of this._readAllies()) {
            const job = ally?.furnace_jobs?.[k];
            if (!job) continue;
            if (nowSec < Number(job.ready_ts || 0) + 45) {
                return { allowed: false, owner: ally.name, waitSec: Math.max(1, Number(job.ready_ts || 0) - nowSec) };
            }
        }
        return { allowed: true };
    }

    postSupplyRequest(item, qty, project = 'build') {
        if (!this.isEnabled() || !item) return;
        this.gcExpiredState();
        const nowSec = Math.floor(Date.now() / 1000);
        this._supplyRequests = this._supplyRequests.filter(r => r.item !== item);
        this._supplyRequests.push({
            item,
            qty: Math.max(1, Math.floor(qty || 1)),
            project,
            requester: this.name,
            ts: nowSec,
            expires_ts: nowSec + 240,
        });
        if (this._supplyRequests.length > 6) this._supplyRequests = this._supplyRequests.slice(-6);
        this._flushSnapshot();
    }

    clearSupplyRequest(item = null) {
        if (!item) this._supplyRequests = [];
        else this._supplyRequests = this._supplyRequests.filter(r => r.item !== item);
        this._flushSnapshot();
    }

    /**
     * V24.0 RODADA 3 — Auto-resolução de pedidos satisfeitos:
     * Limpa automaticamente pedidos de suprimento quando o próprio agente já obteve o item na mochila,
     * evitando que aliados interrompam suas tarefas para entregar algo que não falta mais.
     */
    autoResolveSatisfiedSupplyRequests(bagCounts = {}) {
        if (!this._supplyRequests || this._supplyRequests.length === 0) return 0;
        const before = this._supplyRequests.length;
        this._supplyRequests = this._supplyRequests.filter((req) => {
            if (!req?.item) return false;
            const have = Number(bagCounts[req.item] || 0);
            return have < Math.max(1, Number(req.qty || 1));
        });
        const cleared = before - this._supplyRequests.length;
        if (cleared > 0) this._flushSnapshot();
        return cleared;
    }

    /**
     * V24.0 RODADA 3 — Colaboração Inteligente por Excedente & Proximidade:
     * Identifica oportunidades de alto impacto para ajudar um aliado próximo SEM sacrificar a própria autonomia.
     */
    findBestCollaborativeAction(bagCounts = {}, myPos = null) {
        if (!this.isEnabled()) return null;
        this.autoResolveSatisfiedSupplyRequests(bagCounts);
        const allies = this._readAllies();
        if (allies.length === 0) return null;

        const READY_FOODS = ['bread', 'cooked_beef', 'cooked_porkchop', 'cooked_mutton', 'cooked_chicken', 'baked_potato', 'golden_carrot', 'carrot'];
        const myTotalFood = READY_FOODS.reduce((s, k) => s + Number(bagCounts[k] || 0), 0);
        const bestFoodKey = READY_FOODS.find((k) => Number(bagCounts[k] || 0) >= 3);

        // 1. Socorro vital próximo (<= 28m): aliado em HP<=8 ou Food<=6 e temos excedente real (>= 6 comidas prontas)
        if (myTotalFood >= 6 && bestFoodKey) {
            for (const ally of allies) {
                if ((ally.hp ?? 20) > 8 && (ally.food ?? 20) > 6) continue;
                const dist = (myPos && ally.pos)
                    ? Math.hypot((myPos.x || 0) - (ally.pos.x || 0), (myPos.z || 0) - (ally.pos.z || 0))
                    : 20;
                if (dist <= 28) {
                    const giveQty = Math.min(3, Math.floor(Number(bagCounts[bestFoodKey]) / 2));
                    if (giveQty >= 1) {
                        return {
                            kind: 'vital_food_rescue',
                            ally: ally.name,
                            item: bestFoodKey,
                            qty: giveQty,
                            cmd: `!shareWithAlly("${ally.name}", "${bestFoodKey}", ${giveQty})`,
                        };
                    }
                }
            }
        }

        // 2. Suprimento de obra por excedente real (<= 40m): temos >= 2x o pedido e sobram >= 16 unidades para nós
        for (const req of this.getOpenAllySupplyRequests()) {
            const have = Number(bagCounts[req.item] || 0);
            const want = Math.max(1, Number(req.qty || 1));
            if (have < Math.max(want + 16, want * 2)) continue;
            const dist = (myPos && req.allyPos)
                ? Math.hypot((myPos.x || 0) - (req.allyPos.x || 0), (myPos.z || 0) - (req.allyPos.z || 0))
                : 25;
            if (dist <= 40) {
                const shareQty = Math.min(want, have - 16);
                if (shareQty >= 2) {
                    return {
                        kind: 'surplus_supply_match',
                        ally: req.allyName,
                        item: req.item,
                        qty: shareQty,
                        cmd: `!shareWithAlly("${req.allyName}", "${req.item}", ${shareQty})`,
                    };
                }
            }
        }
        return null;
    }

    getOpenAllySupplyRequests() {
        const nowSec = Math.floor(Date.now() / 1000);
        const byKey = new Map();
        for (const ally of this._readAllies()) {
            for (const req of (ally.supply_requests || [])) {
                if (!req || nowSec > (req.expires_ts || 0)) continue;
                const k = `${ally.name}:${req.item}`;
                const prev = byKey.get(k);
                if (!prev || (req.ts || 0) >= (prev.ts || 0)) {
                    byKey.set(k, { ...req, allyName: ally.name, allyPos: ally.pos });
                }
            }
        }
        return Array.from(byKey.values())
            .sort((a, b) => (b.qty || 0) - (a.qty || 0))
            .slice(0, 6);
    }

    reportDropHotspot(pos, summary = 'surplus_drops') {
        if (!this.isEnabled() || !pos) return;
        const nowSec = Math.floor(Date.now() / 1000);
        this._dropHotspots.push({
            pos: { x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z) },
            summary: String(summary).slice(0, 60),
            expires_ts: nowSec + 90,
        });
        if (this._dropHotspots.length > 3) this._dropHotspots.shift();
        this._flushSnapshot();
    }

    // --------------------------------------------------------- Pilar IV: Espaçamento & Combate (TW-31..TW-40)
    findCollisionFreeStandSpot(bot, tx, ty, tz, baseCloseness = 2) {
        if (!this.isEnabled() || !bot?.players) return { x: tx, y: ty, z: tz, closeness: baseCloseness };
        const selfName = bot.username || this.name;
        const alliesHere = [];
        for (const [uname, pl] of Object.entries(bot.players)) {
            if (!uname || uname === selfName) continue;
            const ap = pl?.entity?.position;
            if (!ap) continue;
            if (Math.hypot(ap.x - tx, ap.z - tz) <= 1.25 && Math.abs(ap.y - ty) <= 2.5) {
                alliesHere.push(ap);
            }
        }
        if (alliesHere.length === 0) return { x: tx, y: ty, z: tz, closeness: baseCloseness };
        for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
            const cx = tx + ox;
            const cz = tz + oz;
            const occupied = alliesHere.some(ap => Math.hypot(ap.x - cx, ap.z - cz) < 1.1);
            if (!occupied) {
                return { x: cx, y: ty, z: cz, closeness: Math.max(baseCloseness, 2) };
            }
        }
        return { x: tx, y: ty, z: tz, closeness: baseCloseness + 1 };
    }

    shouldYieldNarrowPassage(bot) {
        if (!this.isEnabled() || !bot?.entity?.position || !bot?.players) return false;
        const now = Date.now();
        if (now - this._lastYieldMs < 2500) return false;
        const selfName = bot.username || this.name;
        const bp = bot.entity.position;
        for (const [uname, pl] of Object.entries(bot.players)) {
            if (!uname || uname === selfName) continue;
            const ap = pl?.entity?.position;
            if (!ap) continue;
            const dist = Math.hypot(ap.x - bp.x, ap.z - bp.z);
            if (dist <= 1.9 && Math.abs(ap.y - bp.y) <= 1.5 && uname < selfName) {
                this._lastYieldMs = now;
                return true;
            }
        }
        return false;
    }

    isAllyOrHumanEntity(bot, entity) {
        if (!entity) return false;
        if (entity.type !== 'player') return false;
        if (entity.username === (bot?.username || this.name)) return false;
        return true;
    }

    isAllyInLineOfFire(bot, targetEntity) {
        if (!this.isEnabled() || !bot?.entity?.position || !targetEntity?.position) return false;
        const selfName = bot.username || this.name;
        const bp = bot.entity.position;
        const tp = targetEntity.position;
        const distTarget = bp.distanceTo(tp);
        if (distTarget <= 0.1) return false;
        for (const [uname, pl] of Object.entries(bot.players || {})) {
            if (!uname || uname === selfName) continue;
            const ap = pl?.entity?.position;
            if (!ap) continue;
            const distAlly = bp.distanceTo(ap);
            if (distAlly > distTarget + 0.4) continue;
            const cross = Math.abs((tp.x - bp.x) * (bp.z - ap.z) - (bp.x - ap.x) * (tp.z - bp.z)) / Math.max(0.1, Math.hypot(tp.x - bp.x, tp.z - bp.z));
            if (cross < 1.1 && distAlly < distTarget) {
                return true;
            }
        }
        return false;
    }

    publishCombatDistress(bot, mobName = 'hostile', hostileCount = 1) {
        if (!this.isEnabled() || !bot?.entity?.position) return;
        const nowSec = Math.floor(Date.now() / 1000);
        const p = bot.entity.position;
        this._combatDistress = {
            allyName: this.name,
            mob: mobName,
            hostileCount,
            hp: Math.round(bot.health ?? 20),
            pos: { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) },
            expires_ts: nowSec + 25,
        };
        this._flushSnapshot();
    }

    getNearbyAllyDistress(bot, maxDist = 24) {
        if (!this.isEnabled() || !bot?.entity?.position) return null;
        const nowSec = Math.floor(Date.now() / 1000);
        const bp = bot.entity.position;
        for (const ally of this._readAllies()) {
            const cd = ally.combat_distress;
            if (!cd || nowSec > (cd.expires_ts || 0) || !cd.pos) continue;
            const d = Math.hypot((cd.pos.x || 0) - bp.x, (cd.pos.z || 0) - bp.z);
            if (d <= maxDist) {
                return { ...cd, allyName: ally.name, dist: d };
            }
        }
        return null;
    }

    acquireRescueLease(injuredAllyName) {
        return this.acquireLease(`rescue:${injuredAllyName}`, 'rescue', { target: injuredAllyName }, 75);
    }

    // --------------------------------------------------------- Pilar V: Relays, HUD & Telemetria (TW-41..TW-50)
    postRelay(message, category = 'relay') {
        if (!this.isEnabled() || !message) return;
        const now = Date.now();
        const dedupeKey = `${category}:${String(message).slice(0, 48)}`;
        if (now - (this._lastRelayMsByKey[dedupeKey] || 0) < 45000) return;
        this._lastRelayMsByKey[dedupeKey] = now;
        this.stats.relays_posted += 1;
        try {
            this.agent?.guild_board?.postRadio?.(`[Relay] ${message}`, category);
        } catch {}
    }

    recordTeamworkEvent(kind, allyName = null, detail = '') {
        if (!this.isEnabled()) return;
        if (Object.prototype.hasOwnProperty.call(this.stats, kind)) {
            this.stats[kind] += 1;
        }
        if (allyName && allyName !== this.name) {
            try {
                this.agent?.mind?.recordSocialInteraction?.(allyName, 3);
            } catch {}
        }
        if (kind === 'pillar_saves' && detail) {
            this.postRelay(`Protegi pilar/bloco sob ${allyName || 'aliado'} (${detail})!`, 'safety');
        }
        this._flushSnapshot();
    }

    onActionSettled() {
        this.clearActiveContainer();
        this.gcExpiredState();
        this._combatDistress = null;
        this.releaseLease('canopy:');
        this.releaseLease('rescue:');
    }

    onCommandCompleted(commandName, args = [], failed = false) {
        this.clearActiveContainer();
        if (commandName === '!renovateSitioGrande') {
            this.releaseLease('sitio:');
        } else if (commandName === '!clearVillageDebris') {
            this.releaseLease('debris:');
        } else if (commandName === '!tendTreeFarm') {
            this.releaseLease('treefarm:');
        } else if (commandName === '!buildPavedRoad') {
            this.releaseLease('road:');
        } else if (commandName === '!buildGrandLibrary' || commandName === '!buildCivicSpace') {
            this.releaseLease('build:');
        } else if (commandName === '!buildVillageHouse') {
            this.releaseLease('house:');
        } else if (commandName === '!buildOrganizedMine') {
            this.releaseLease('mine:');
        }
        if (!failed && (commandName === '!shareWithAlly' || commandName === '!forgeTeamGear')) {
            this.recordTeamworkEvent('supply_fulfilled', typeof args?.[0] === 'string' ? args[0] : null);
        }
    }

    exportSnapshotFields() {
        this.gcExpiredState();
        return {
            active_scaffolds: this._activeScaffolds,
            work_leases: this._workLeases,
            active_container: this._activeContainer,
            furnace_jobs: this._furnaceJobs,
            supply_requests: this._supplyRequests,
            combat_distress: this._combatDistress,
            drop_hotspots: this._dropHotspots,
            teamwork_stats: { ...this.stats },
        };
    }

    formatCompactTeamHUD() {
        if (!this.isEnabled()) return '';
        const nowSec = Math.floor(Date.now() / 1000);
        const locks = [];
        for (const ally of this._readAllies()) {
            const scaf = (ally.active_scaffolds || []).filter(s => s && nowSec <= (s.expires_ts || 0));
            const leaseKeys = Object.entries(ally.work_leases || {})
                .filter(([, v]) => v && nowSec <= (v.expires_ts || 0))
                .map(([k]) => k.replace(/^(debris|build|sitio|treefarm):/, ''));
            if (scaf.length > 0) locks.push(`${ally.name}[pilar@${scaf[0].x},${scaf[0].z}]`);
            else if (leaseKeys.length > 0) locks.push(`${ally.name}[${leaseKeys[0]}]`);
        }
        const reqs = this.getOpenAllySupplyRequests().slice(0, 2).map(r => `${r.allyName}:${r.qty}x${r.item}`);
        const parts = [];
        if (locks.length > 0) parts.push(`Frentes:${locks.join(',')}`);
        if (reqs.length > 0) parts.push(`Pedidos:${reqs.join(',')}`);
        if (parts.length === 0) return '';
        return `Team: ${parts.join(' | ')}`.slice(0, 140);
    }
}
