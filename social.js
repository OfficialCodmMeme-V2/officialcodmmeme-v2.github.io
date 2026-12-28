/* CodmCinema Social: squads + guild chat, tournament brackets, P2P voice rooms, live streams + emotes.
   Classic script. Needs arcade.js (loaded first). Uses Firestore (compat) for sync and WebRTC signalling. */
(function () {
'use strict';
if (!window.Arcade || !window.Arcade.api) return;
const A = window.Arcade.api, esc = A.esc;
const $ = (s, r) => (r || document).querySelector(s);
const P = () => A.P(), U = () => A.user();
const fs = () => (window.firebase && window.firebase.firestore ? window.firebase.firestore() : null);
const FV = () => window.firebase.firestore.FieldValue;
const off = () => window.__codmOffline || !fs();
const need = () => { if (!A.verified()) { A.toast('Log in with your PIN first'); return false; } if (off()) { A.toast('You are offline'); return false; } return true; };
const clean = (v, n) => String(v || '').trim().replace(/[^A-Za-z0-9_\-. ]/g, '').slice(0, n);
const sum = (o) => Object.values(o || {}).reduce((a, b) => a + (+b || 0), 0);
const hex = (b) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join('');
const bind = (el, fn) => { el.onclick = (e) => { const b = e.target.closest('[data-x]'); if (b) fn(b.dataset.x, b.dataset); }; };

const STL = { 'Online': '🟢 Online', 'Looking for Squad': '🔍 Looking for Squad', 'In Game': '🎮 In Game' };
let stCache = { t: 0, m: {} };
async function fillStatus(scope) {
    const els = Array.from((scope || document).querySelectorAll('[data-st-n]'));
    if (!els.length || off()) return;
    try {
        if (Date.now() - stCache.t > 30000) stCache = { t: Date.now(), m: {} };
        const names = Array.from(new Set(els.map((e) => e.dataset.stN))).slice(0, 10), miss = names.filter((n) => !(n in stCache.m));
        if (miss.length) {
            const sn = await fs().collection('users').where(window.firebase.firestore.FieldPath.documentId(), 'in', miss).get();
            sn.forEach((d) => { const v = d.data(); stCache.m[d.id] = v.status === 'offline' ? '⚫ Offline' : (STL[v.gameStatus] || '🟢 Online'); });
            miss.forEach((n) => { if (!(n in stCache.m)) stCache.m[n] = '⚫ Offline'; });
        }
        els.forEach((e) => { e.textContent = stCache.m[e.dataset.stN] || ''; });
    } catch (e) { /* status is cosmetic */ }
}

// ====================== 1. SQUADS + GUILD CHAT ======================
const EMBLEMS = ['🛡️', '⚔️', '🐺', '🐉', '🦅', '💀', '🔥', '⚡'];
const sq = () => fs().collection('squads');
const myPts = () => { const p = P(); return Math.floor((p.best.runner + p.best.memory + p.best.miner) / 10) + p.xp; };
const sLvl = (t) => Math.floor((t || 0) / 500) + 1;
let sTok = 0, sUnsub = null, sEl = null, emb = EMBLEMS[0];

async function pushPts() {
    if (!P() || !P().squad || !A.verified() || off()) return;
    const ref = sq().doc(P().squad);
    try {
        await fs().runTransaction(async (tx) => {
            const s = await tx.get(ref); if (!s.exists) return;
            const d = s.data(); if (!(d.members || []).includes(U())) return;
            const pts = Object.assign({}, d.pts); pts[U()] = myPts();
            tx.update(ref, { pts, total: sum(pts) });
        });
    } catch (e) { /* retry next tick */ }
}
setInterval(pushPts, 60000);

async function mySquad() {
    const p = P(); if (!p.squad) return null;
    const s = await sq().doc(p.squad).get();
    if (!s.exists || !(s.data().members || []).includes(U())) { p.squad = ''; A.save(); return null; }
    return Object.assign({ id: s.id }, s.data());
}
async function squadRender() {
    const el = sEl, tok = ++sTok; if (!el) return;
    if (sUnsub) { sUnsub(); sUnsub = null; }
    if (off()) { el.innerHTML = '<p class="arc-dim">Squads need an internet connection.</p>'; return; }
    el.innerHTML = '<p class="arc-dim">Loading...</p>';
    let s; try { s = await mySquad(); } catch (e) { el.innerHTML = '<p class="arc-dim">Could not load your squad.</p>'; return; }
    if (tok !== sTok) return;
    if (!s) {
        el.innerHTML = '<div class="arc-panel"><b>You are not in a squad.</b><p class="arc-dim">Squads hold 5-10 players and rank globally by combined arcade score + XP.</p><button type="button" data-x="screate">Create a squad</button><button type="button" data-x="sbrowse">Browse &amp; rank squads</button></div>';
        return;
    }
    pushPts();
    setTimeout(() => fillStatus(el), 0);
    const mem = s.members || [], owner = s.owner === U();
    el.innerHTML = '<div class="arc-top"><div class="arc-av">' + esc(s.emblem) + '</div><div><div class="arc-name">[' + esc(s.tag) + '] ' + esc(s.name) + '</div><div class="arc-title">Squad Lv ' + sLvl(s.total) + ' · ' + (s.total || 0) + ' pts · ' + mem.length + '/10' + (mem.length < 5 ? ' (needs 5 to be ranked)' : '') + '</div></div></div>' +
        '<h4>Members</h4>' + mem.map((n) => '<div class="arc-row"><span>' + (n === s.owner ? '👑 ' : '') + esc(n) + ' <small>' + ((s.pts || {})[n] || 0) + ' pts</small> <small class="st-b" data-st-n="' + esc(n) + '"></small></span>' + (owner && n !== U() ? '<button type="button" data-x="skick" data-n="' + esc(n) + '">Kick</button>' : '') + '</div>').join('') +
        '<h4>Squad chat</h4><div id="sqChat" class="sc-chat"></div><div class="sc-send"><input id="sqMsg" maxlength="200" placeholder="Message your squad"><button type="button" data-x="ssend">Send</button></div>' +
        '<button type="button" data-x="sbrowse">Squad leaderboard</button><button type="button" data-x="sleave">Leave squad</button>';
    sUnsub = sq().doc(s.id).collection('chat').orderBy('at', 'desc').limit(40).onSnapshot((sn) => {
        const box = $('#sqChat'); if (!box) return;
        const a = []; sn.forEach((d) => a.push(d.data()));
        box.innerHTML = a.reverse().map((m) => '<div><b>' + esc(m.name) + ':</b> ' + esc(m.t) + '</div>').join('') || '<p class="arc-dim">No messages yet. Say hi!</p>';
        box.scrollTop = box.scrollHeight;
    }, () => {});
}
async function squadAct(x, d) {
    const el = sEl;
    if (x === 'screate') {
        el.innerHTML = '<div class="arc-panel"><label>Squad name</label><input id="sqName" maxlength="20"><label>Clan tag (2-4 letters/numbers)</label><input id="sqTag" maxlength="4"><label>Emblem</label><div class="arc-avs">' +
            EMBLEMS.map((e) => '<button type="button" data-x="semb" data-e="' + e + '" class="' + (e === emb ? 'sel' : '') + '">' + e + '</button>').join('') + '</div><button type="button" data-x="sdo">Create squad</button><button type="button" data-x="sback">Cancel</button></div>';
    } else if (x === 'semb') { emb = d.e; el.querySelectorAll('.arc-avs button').forEach((b) => b.classList.toggle('sel', b.dataset.e === emb)); }
    else if (x === 'sback') squadRender();
    else if (x === 'sdo') {
        const name = clean($('#sqName').value, 20), tag = clean($('#sqTag').value, 4).toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (name.length < 3 || tag.length < 2) { A.toast('Name 3+ chars and tag 2-4 chars'); return; }
        if (!need()) return;
        try {
            const ref = sq().doc();
            await ref.set({ name, tag, emblem: emb, owner: U(), members: [U()], n: 1, pts: { [U()]: myPts() }, total: myPts(), at: FV().serverTimestamp() });
            P().squad = ref.id; A.save(); A.toast('Squad created!'); squadRender();
        } catch (e) { A.toast('Could not create squad'); }
    } else if (x === 'sbrowse') {
        if (off()) { A.toast('You are offline'); return; }
        el.innerHTML = '<p class="arc-dim">Loading leaderboard...</p>';
        try {
            const sn = await sq().orderBy('total', 'desc').limit(20).get(); let i = 0, h = '';
            sn.forEach((doc) => {
                const v = doc.data(), n = (v.members || []).length; i++;
                h += '<div class="arc-row"><span>#' + i + ' ' + esc(v.emblem) + ' [' + esc(v.tag) + '] ' + esc(v.name) + '<br><small>Lv ' + sLvl(v.total) + ' · ' + (v.total || 0) + ' pts · ' + n + '/10' + (n < 5 ? ' · forming' : '') + '</small></span>' +
                    (!P().squad && n < 10 ? '<button type="button" data-x="sjoin" data-id="' + esc(doc.id) + '">Join</button>' : '') + '</div>';
            });
            el.innerHTML = '<button type="button" data-x="sback">◀ My squad</button><h4>Global squad ranking</h4>' + (h || '<p class="arc-dim">No squads yet. Create the first one!</p>');
        } catch (e) { el.innerHTML = '<p class="arc-dim">Could not load squads.</p>'; }
    } else if (x === 'sjoin') {
        if (!need()) return;
        try {
            await fs().runTransaction(async (tx) => {
                const r = sq().doc(d.id), s = await tx.get(r), v = s.data(), m = (v.members || []).slice();
                if (m.length >= 10) throw new Error('full');
                if (!m.includes(U())) m.push(U());
                const pts = Object.assign({}, v.pts); pts[U()] = myPts();
                tx.update(r, { members: m, n: m.length, pts, total: sum(pts) });
            });
            P().squad = d.id; A.save(); A.toast('Joined the squad!'); squadRender();
        } catch (e) { A.toast(e.message === 'full' ? 'That squad is full' : 'Could not join'); }
    } else if (x === 'sleave' || x === 'skick') {
        if (!need()) return;
        const who = x === 'skick' ? d.n : U(), id = P().squad;
        try {
            await fs().runTransaction(async (tx) => {
                const r = sq().doc(id), s = await tx.get(r); if (!s.exists) return;
                const v = s.data(); if (x === 'skick' && v.owner !== U()) throw new Error('no');
                const m = (v.members || []).filter((n) => n !== who), pts = Object.assign({}, v.pts); delete pts[who];
                if (!m.length) tx.delete(r); else tx.update(r, { members: m, n: m.length, pts, total: sum(pts), owner: v.owner === who ? m[0] : v.owner });
            });
            if (x === 'sleave') { P().squad = ''; A.save(); }
            squadRender();
        } catch (e) { A.toast('Action failed'); }
    } else if (x === 'ssend') {
        const i = $('#sqMsg'), t = (i.value || '').trim().slice(0, 200);
        if (!t || !need()) return;
        i.value = '';
        sq().doc(P().squad).collection('chat').add({ name: U(), t, at: FV().serverTimestamp() }).catch(() => A.toast('Message failed'));
    }
}
window.Arcade.register('squad', { icon: '🛡️', label: 'Squads', title: 'Squads & Guild Chat',
    mount(el) { sEl = el; bind(el, squadAct); squadRender(); },
    unmount() { sTok++; sEl = null; if (sUnsub) { sUnsub(); sUnsub = null; } } });

// ====================== 2. TOURNAMENT BRACKETS ======================
function advance(rounds, r, i, w) { const nx = rounds[r + 1]; if (!nx) return; const m = nx[i >> 1]; if (i % 2 === 0) m.a = w; else m.b = w; }
function genSE(pl) {
    let size = 2; while (size < pl.length) size *= 2;
    const p = pl.slice(); while (p.length < size) p.push(null);
    const mk = (a, b) => ({ a, b, sa: null, sb: null, w: null }), r0 = [];
    for (let i = 0; i < size / 2; i++) r0.push(mk(p[i], p[size - 1 - i]));
    const rounds = [r0];
    for (let n = size / 4; n >= 1; n /= 2) { const r = []; for (let i = 0; i < n; i++) r.push(mk(null, null)); rounds.push(r); }
    r0.forEach((m, i) => { if (!m.a || !m.b) { m.w = m.a || m.b; advance(rounds, 0, i, m.w); } });
    return rounds;
}
function reportSE(T, r, i, sa, sb) {
    const m = T.rounds[r][i];
    if (!m.a || !m.b) return 'Waiting for both players';
    if (sa === sb) return 'Knockout matches cannot end in a draw';
    const nx = T.rounds[r + 1];
    if (nx && nx[i >> 1].w) return 'The next match was already played';
    m.sa = sa; m.sb = sb; m.w = sa > sb ? m.a : m.b; advance(T.rounds, r, i, m.w);
    if (r === T.rounds.length - 1) T.champion = m.w;
    return '';
}
function genRR(pl) {
    const p = pl.slice(); if (p.length % 2) p.push(null);
    const n = p.length, ms = [];
    for (let r = 0; r < n - 1; r++) {
        for (let i = 0; i < n / 2; i++) { const a = p[i], b = p[n - 1 - i]; if (a && b) ms.push({ r: r + 1, a, b, sa: null, sb: null }); }
        p.splice(1, 0, p.pop());
    }
    return ms;
}
function table(T) {
    const t = {}; T.players.forEach((n) => { t[n] = { n, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 }; });
    T.matches.forEach((m) => {
        if (m.sa === null || !t[m.a] || !t[m.b]) return;
        const x = t[m.a], y = t[m.b]; x.gf += m.sa; x.ga += m.sb; y.gf += m.sb; y.ga += m.sa;
        if (m.sa > m.sb) { x.w++; x.p += 3; y.l++; } else if (m.sa < m.sb) { y.w++; y.p += 3; x.l++; } else { x.d++; y.d++; x.p++; y.p++; }
    });
    return Object.values(t).sort((a, b) => b.p - a.p || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf);
}
function reportRR(T, idx, sa, sb) {
    const m = T.matches[idx]; if (!m) return 'Match not found';
    m.sa = sa; m.sb = sb;
    T.champion = T.matches.every((x) => x.sa !== null) ? table(T)[0].n : null;
    return '';
}
let T = null, tRO = false, tEl = null, tUnsub = null;
const tList = () => P().tn || (P().tn = []);
function tPush() {
    if (!T || tRO) return;
    const l = tList(), i = l.findIndex((x) => x.id === T.id); if (i >= 0) l[i] = T;
    A.save();
    if (T.live && A.verified() && !off()) fs().collection('tournaments').doc(T.id).set({ name: T.name, host: U(), mode: T.mode, fmt: T.fmt, state: JSON.stringify(T), at: FV().serverTimestamp() }).catch(() => {});
}
function tHome() {
    if (tUnsub) { tUnsub(); tUnsub = null; }
    T = null; tRO = false;
    const rows = tList().map((t) => '<div class="arc-row"><span><b>' + esc(t.name) + '</b><br><small>' + esc(t.mode) + ' · ' + (t.fmt === 'se' ? 'Knockout' : 'Round robin') + ' · ' + t.players.length + ' players' + (t.champion ? ' · 🏆 ' + esc(t.champion) : '') + '</small></span><span><button type="button" data-x="topen" data-id="' + esc(t.id) + '">Open</button><button type="button" data-x="tdel" data-id="' + esc(t.id) + '">🗑️</button></span></div>').join('') || '<p class="arc-dim">No tournaments yet.</p>';
    tEl.innerHTML = '<div class="arc-panel"><label>Tournament name</label><input id="tnName" maxlength="30"><label>Mode</label><select id="tnMode"><option>1v1 CODM</option><option>5v5 CODM (use team names)</option><option>Arcade high-score showdown</option></select><label>Format</label><select id="tnFmt"><option value="se">Single elimination</option><option value="rr">Round robin</option></select>' +
        '<label>Players or teams (one per line, 2-32). First = top seed.</label><textarea id="tnPl" rows="5"></textarea><button type="button" data-x="tcreate">Generate bracket</button></div><h4>My tournaments</h4>' + rows + '<h4>Live tournaments</h4><div id="tnLive"><button type="button" data-x="tlive">Show live tournaments</button></div>';
}
function who(n, r) { return n ? esc(n) : (r === 0 ? 'BYE' : 'TBD'); }
function tView() {
    if (!tEl || !T) return;
    let h = '<button type="button" data-x="tback">◀ All tournaments</button><h4>' + esc(T.name) + ' · ' + esc(T.mode) + '</h4>';
    if (T.champion) h += '<div class="arc-panel sc-champ">🏆 Champion: <b>' + esc(T.champion) + '</b></div>';
    if (!tRO) h += '<button type="button" data-x="tshare">' + (T.live ? '📡 Live is ON (tap to stop)' : '📡 Publish live so others can watch') + '</button>';
    const inp = (id, v) => tRO ? '<b>' + (v === null ? '-' : (+v || 0)) + '</b>' : '<input type="number" min="0" inputmode="numeric" id="' + id + '" value="' + (v === null ? '' : (+v || 0)) + '">';
    if (T.fmt === 'se') {
        const R = T.rounds.length;
        T.rounds.forEach((rd, r) => {
            h += '<h4>' + (r === R - 1 ? 'Final' : r === R - 2 ? 'Semi-finals' : r === R - 3 ? 'Quarter-finals' : 'Round ' + (r + 1)) + '</h4>';
            rd.forEach((m, i) => {
                const bye = r === 0 && (!m.a || !m.b);
                h += '<div class="sc-match"><div class="' + (m.w === m.a && m.a ? 'win' : '') + '">' + who(m.a, r) + '</div>' + (bye ? '<small>auto-advance</small>' : inp('t_' + r + '_' + i + '_a', m.sa) + '<span>:</span>' + inp('t_' + r + '_' + i + '_b', m.sb)) +
                    '<div class="' + (m.w === m.b && m.b ? 'win' : '') + '">' + who(m.b, r) + '</div>' + (!bye && !tRO && m.a && m.b ? '<button type="button" data-x="trep" data-r="' + r + '" data-i="' + i + '">Save</button>' : '') + '</div>';
            });
        });
    } else {
        let cur = 0;
        T.matches.forEach((m, i) => {
            if (m.r !== cur) { cur = m.r; h += '<h4>Round ' + cur + '</h4>'; }
            h += '<div class="sc-match"><div>' + esc(m.a) + '</div>' + inp('t_rr_' + i + '_a', m.sa) + '<span>:</span>' + inp('t_rr_' + i + '_b', m.sb) + '<div>' + esc(m.b) + '</div>' + (!tRO ? '<button type="button" data-x="trr" data-i="' + i + '">Save</button>' : '') + '</div>';
        });
        h += '<h4>Standings</h4><div class="sc-table"><div class="sc-tr sc-th"><span>Team</span><span>P</span><span>W</span><span>D</span><span>L</span><span>GD</span></div>' +
            table(T).map((t) => '<div class="sc-tr"><span>' + esc(t.n) + '</span><span><b>' + t.p + '</b></span><span>' + t.w + '</span><span>' + t.d + '</span><span>' + t.l + '</span><span>' + (t.gf - t.ga) + '</span></div>').join('') + '</div>';
    }
    tEl.innerHTML = h;
}
async function tAct(x, d) {
    if (x === 'tcreate') {
        const name = clean($('#tnName').value, 30), seen = {};
        const list = String($('#tnPl').value || '').split(/[\n,]+/).map((v) => clean(v, 20)).filter((v) => v && !seen[v.toLowerCase()] && (seen[v.toLowerCase()] = 1));
        if (name.length < 3) { A.toast('Give the tournament a name'); return; }
        if (list.length < 2 || list.length > 32) { A.toast('Enter 2-32 different players'); return; }
        const fmt = $('#tnFmt').value === 'rr' ? 'rr' : 'se';
        T = { id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36), name, mode: $('#tnMode').value, fmt, players: list, host: U(), live: false, champion: null };
        if (fmt === 'se') T.rounds = genSE(list); else T.matches = genRR(list);
        tList().unshift(T); P().tn = tList().slice(0, 12); A.save(); tRO = false; tView();
    } else if (x === 'topen') { T = tList().find((t) => t.id === d.id); tRO = false; tView(); }
    else if (x === 'tdel') { P().tn = tList().filter((t) => t.id !== d.id); A.save(); tHome(); }
    else if (x === 'tback') tHome();
    else if (x === 'trep' || x === 'trr') {
        const k = x === 'trep' ? 't_' + d.r + '_' + d.i : 't_rr_' + d.i;
        const a = parseInt($('#' + k + '_a').value, 10), b = parseInt($('#' + k + '_b').value, 10);
        if (!(a >= 0 && b >= 0)) { A.toast('Enter both scores'); return; }
        const err = x === 'trep' ? reportSE(T, +d.r, +d.i, a, b) : reportRR(T, +d.i, a, b);
        if (err) { A.toast(err); return; }
        const had = T.champion; tPush(); tView(); if (had) A.toast('🏆 ' + had + ' is the champion!');
    } else if (x === 'tshare') {
        if (!T.live && !need()) return;
        T.live = !T.live; tPush();
        if (!T.live && !off() && A.verified()) fs().collection('tournaments').doc(T.id).delete().catch(() => {});
        tView();
    } else if (x === 'tlive') {
        if (off()) { A.toast('You are offline'); return; }
        const box = $('#tnLive'); box.innerHTML = '<p class="arc-dim">Loading...</p>';
        try {
            const sn = await fs().collection('tournaments').orderBy('at', 'desc').limit(15).get(); let h = '';
            sn.forEach((doc) => { const v = doc.data(); h += '<div class="arc-row"><span>' + esc(v.name) + '<br><small>by ' + esc(v.host) + ' · ' + esc(v.mode) + '</small></span><button type="button" data-x="twatch" data-id="' + esc(doc.id) + '">Watch</button></div>'; });
            box.innerHTML = h || '<p class="arc-dim">Nobody is running a live tournament right now.</p>';
        } catch (e) { box.innerHTML = '<p class="arc-dim">Could not load.</p>'; }
    } else if (x === 'twatch') {
        if (tUnsub) tUnsub();
        tUnsub = fs().collection('tournaments').doc(d.id).onSnapshot((s) => {
            if (!s.exists) { A.toast('That tournament ended'); tHome(); return; }
            try {
                const t = JSON.parse(s.data().state);
                if (!Array.isArray(t.players) || !(t.rounds || t.matches)) return;
                T = t; tRO = true; tView();
            } catch (e) { /* ignore bad data */ }
        });
    }
}
window.Arcade.register('tourney', { icon: '🏁', label: 'Tournaments', title: 'Tournament Brackets',
    mount(el) { tEl = el; bind(el, tAct); tHome(); },
    unmount() { tEl = null; if (tUnsub) { tUnsub(); tUnsub = null; } } });

// ====================== 3. P2P VOICE ROOMS (WebRTC audio mesh) ======================
// Uses the app's Metered TURN config (script.js sets window.CODM_RTC_CONFIG); falls back to free STUN only.
const FALLBACK_RTC = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] };
const getRtc = () => window.CODM_RTC_CONFIG || FALLBACK_RTC;
const vr = () => fs().collection('voiceRooms');
let V = null, vEl = null;
const camOn = () => { const c = $('#vcCam'); return !!(c && c.checked); };
async function vHash(pw, salt) {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' }, k, 256));
}
function vSend(to, type, data) { return V.ref.collection('signals').add({ from: U(), to, type, data: JSON.stringify(data), at: FV().serverTimestamp() }); }
function vPc(n) {
    if (V.pcs[n]) return V.pcs[n];
    const pc = new RTCPeerConnection(getRtc()); V.pcs[n] = pc; V.q[n] = [];
    V.stream.getTracks().forEach((t) => pc.addTrack(t, V.stream));
    if (!V.vtrack) pc.addTransceiver('video', { direction: 'recvonly' });
    pc.onicecandidate = (e) => { if (e.candidate && V) vSend(n, 'ice', e.candidate.toJSON()).catch(() => {}); };
    pc.ontrack = (e) => { if (e.track.kind === 'video') { vTile(n, e.streams[0], false); return; } let a = document.getElementById('vc_' + n); if (!a) { a = document.createElement('audio'); a.id = 'vc_' + n; a.autoplay = true; document.body.appendChild(a); } a.srcObject = e.streams[0]; };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') vDrop(n); if (V) vPill(); };
    return pc;
}
function vTile(n, stream, me) {
    let box = document.getElementById('vcVideos');
    if (!box) { box = document.createElement('div'); box.id = 'vcVideos'; box.className = 'vc-videos'; document.body.appendChild(box); }
    let t = document.getElementById('vv_' + n);
    if (!t) { t = document.createElement('div'); t.id = 'vv_' + n; t.className = 'vc-tile'; const v = document.createElement('video'); v.autoplay = true; v.playsInline = true; v.muted = true; const l = document.createElement('small'); l.textContent = me ? 'You' : n; t.appendChild(v); t.appendChild(l); box.appendChild(t); }
    t.firstChild.srcObject = stream;
}
function vTilesClear(n) { const e = document.getElementById(n ? 'vv_' + n : 'vcVideos'); if (e) e.remove(); }
function vDrop(n) { if (!V || !V.pcs[n]) return; try { V.pcs[n].close(); } catch (e) { /* ignore */ } delete V.pcs[n]; const a = document.getElementById('vc_' + n); if (a) a.remove(); vTilesClear(n); vPill(); }
async function vOffer(n) { const pc = vPc(n), o = await pc.createOffer(); await pc.setLocalDescription(o); vSend(n, 'offer', { type: o.type, sdp: o.sdp }); }
async function vSignal(m) {
    if (!V) return;
    const f = m.from, pc = vPc(f), data = JSON.parse(m.data);
    const flush = () => { (V.q[f] || []).splice(0).forEach((c) => pc.addIceCandidate(c).catch(() => {})); };
    if (m.type === 'offer') { await pc.setRemoteDescription(data); flush(); const an = await pc.createAnswer(); await pc.setLocalDescription(an); vSend(f, 'answer', { type: an.type, sdp: an.sdp }); }
    else if (m.type === 'answer') { await pc.setRemoteDescription(data); flush(); }
    else if (m.type === 'ice') { if (pc.remoteDescription) pc.addIceCandidate(data).catch(() => {}); else V.q[f].push(data); }
}
function vApplyMute() { const t = V.stream.getAudioTracks()[0]; if (t) t.enabled = !(V.self || V.forced); }
function vPill() {
    let p = document.getElementById('vcPill');
    if (!V) { if (p) p.remove(); return; }
    if (!p) {
        p = document.createElement('div'); p.id = 'vcPill'; p.className = 'vc-pill';
        p.onclick = (e) => { const b = e.target.closest('[data-x]'); if (!b || !V) return; if (b.dataset.x === 'pm') { V.self = !V.self; vApplyMute(); vPill(); if (vEl) vRoom(); } else if (b.dataset.x === 'pc' && V.vtrack) { V.vtrack.enabled = !V.vtrack.enabled; vPill(); } else if (b.dataset.x === 'pl') vLeave('Left the voice room'); };
        document.body.appendChild(p);
    }
    p.innerHTML = '🎙️ <b>' + esc(V.name) + '</b> · ' + Object.keys(V.pcs).length + ' linked <button type="button" data-x="pm">' + (V.forced ? '🔇 Host muted' : V.self ? '🔇 Unmute' : '🎤 Mute') + '</button>' + (V.vtrack ? '<button type="button" data-x="pc">' + (V.vtrack.enabled ? '📷 Cam on' : '🚫 Cam off') + '</button>' : '') + '<button type="button" data-x="pl">Leave</button>';
}
async function vLeave(msg) {
    const v = V; if (!v) return; V = null;
    v.unsubs.forEach((f) => f());
    Object.keys(v.pcs).forEach((n) => { try { v.pcs[n].close(); } catch (e) { /* ignore */ } const a = document.getElementById('vc_' + n); if (a) a.remove(); });
    v.stream.getTracks().forEach((t) => t.stop()); vTilesClear();
    try {
        if (v.host === U()) await v.ref.delete();
        else await fs().runTransaction(async (tx) => { const s = await tx.get(v.ref); if (s.exists) tx.update(v.ref, { members: (s.data().members || []).filter((m) => m !== U()) }); });
        await v.ref.collection('peers').doc(U()).delete();
    } catch (e) { /* room already gone */ }
    if (msg) A.toast(msg);
    vPill(); if (vEl) vLobby();
}
async function vJoin(id, pw, cam) {
    if (V) { A.toast('Leave your current room first'); return; }
    if (!need()) return;
    if (!(navigator.mediaDevices && window.RTCPeerConnection)) { A.toast('Voice is not supported on this device'); return; }
    const ref = vr().doc(id), sn = await ref.get();
    if (!sn.exists) { A.toast('That room no longer exists'); vLobby(); return; }
    const d = sn.data(), mem = d.members || [];
    if ((d.kicked || []).includes(U())) { A.toast('You were removed from this room'); return; }
    if (mem.length >= 6 && !mem.includes(U())) { A.toast('Room is full (6 max)'); return; }
    if (d.pw && (await vHash(pw || '', d.salt)) !== d.pw) { A.toast('Wrong room password'); return; }
    let stream; const aud = { echoCancellation: true, noiseSuppression: true };
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: aud, video: cam ? { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15 } } : false }); }
    catch (e) {
        if (!cam) { A.toast('Microphone permission denied'); return; }
        try { stream = await navigator.mediaDevices.getUserMedia({ audio: aud }); A.toast('Camera unavailable, joining with voice only'); } catch (e2) { A.toast('Microphone permission denied'); return; }
    }
    V = { id, ref, stream, pcs: {}, q: {}, unsubs: [], host: d.host, name: d.name, self: false, forced: false, room: d, vtrack: stream.getVideoTracks()[0] || null };
    if (V.vtrack) vTile('me', new MediaStream([V.vtrack]), true);
    try {
        await fs().runTransaction(async (tx) => {
            const s = await tx.get(ref), m = (s.data().members || []).slice();
            if (m.length >= 6 && !m.includes(U())) throw new Error('full');
            if (!m.includes(U())) m.push(U());
            tx.update(ref, { members: m });
        });
        await ref.collection('peers').doc(U()).set({ at: FV().serverTimestamp() });
    } catch (e) { stream.getTracks().forEach((t) => t.stop()); V = null; A.toast('Could not join the room'); return; }
    V.unsubs.push(ref.onSnapshot((s) => {
        if (!V) return;
        if (!s.exists) { vLeave('The room was closed'); return; }
        const r = s.data(); V.room = r; V.host = r.host;
        if ((r.kicked || []).includes(U())) { vLeave('You were removed from the room'); return; }
        V.forced = (r.muted || []).includes(U()); vApplyMute(); vPill(); if (vEl) vRoom();
    }));
    V.unsubs.push(ref.collection('peers').onSnapshot((s) => s.docChanges().forEach((c) => {
        const n = c.doc.id; if (n === U() || !V) return;
        if (c.type === 'added') { if (U() > n) vOffer(n).catch(() => {}); } else if (c.type === 'removed') vDrop(n);
    })));
    V.unsubs.push(ref.collection('signals').where('to', '==', U()).onSnapshot((s) => s.docChanges().forEach((c) => {
        if (c.type !== 'added') return;
        const m = c.doc.data(); c.doc.ref.delete().catch(() => {}); vSignal(m).catch(() => {});
    })));
    vPill(); if (vEl) vRoom();
}
function vRoom() {
    if (!vEl || !V) return;
    const r = V.room || {}, mem = r.members || [], host = V.host === U();
    vEl.innerHTML = '<div class="arc-panel"><b>🎙️ ' + esc(V.name) + '</b> ' + (r.pw ? '🔒' : '') + '<p class="arc-dim">Voice stays on while you browse other tabs. Use the bar at the bottom to mute or leave.</p><button type="button" data-x="vm">' + (V.forced ? '🔇 Host muted you' : V.self ? '🔇 Unmute myself' : '🎤 Mute myself') + '</button><button type="button" data-x="vl">Leave room</button></div><h4>In this room (' + mem.length + '/6)</h4>' +
        mem.map((n) => '<div class="arc-row"><span>' + (n === V.host ? '👑 ' : '') + esc(n) + ((r.muted || []).includes(n) ? ' 🔇' : '') + '</span>' + (host && n !== U() ? '<span><button type="button" data-x="hm" data-n="' + esc(n) + '">' + ((r.muted || []).includes(n) ? 'Unmute' : 'Mute') + '</button><button type="button" data-x="hk" data-n="' + esc(n) + '">Kick</button></span>' : '') + '</div>').join('');
}
async function vLobby() {
    if (!vEl) return;
    if (V) { vRoom(); return; }
    if (off()) { vEl.innerHTML = '<p class="arc-dim">Voice rooms need an internet connection.</p>'; return; }
    vEl.innerHTML = '<div class="arc-panel"><label>New room name</label><input id="vcName" maxlength="24"><label>Password (optional)</label><input id="vcPw" type="password" maxlength="24"><label class="arc-chk"><input type="checkbox" id="vcCam"> 📹 Join with camera (best with 4 or fewer players)</label><button type="button" data-x="vc">Create &amp; join</button><p class="arc-dim">Audio goes directly between players (up to 6). Allow microphone access when asked.</p></div><h4>Open rooms</h4><div id="vcList"><p class="arc-dim">Loading...</p></div><button type="button" data-x="vr">Refresh</button>';
    try {
        const sn = await vr().orderBy('at', 'desc').limit(15).get(); let h = '';
        sn.forEach((doc) => { if (doc.id.indexOf('lb_') === 0) return; const v = doc.data(), n = (v.members || []).length; h += '<div class="arc-row"><span>' + (v.pw ? '🔒 ' : '') + esc(v.name) + '<br><small>Host ' + esc(v.host) + ' · ' + n + '/6</small></span><span>' + (v.pw ? '<input type="password" id="pw_' + esc(doc.id) + '" placeholder="Password" maxlength="24">' : '') + '<button type="button" data-x="vj" data-id="' + esc(doc.id) + '">Join</button></span></div>'; });
        const L = $('#vcList'); if (L) L.innerHTML = h || '<p class="arc-dim">No rooms yet. Create one!</p>';
    } catch (e) { const L = $('#vcList'); if (L) L.innerHTML = '<p class="arc-dim">Could not load rooms.</p>'; }
}
async function vAct(x, d) {
    if (x === 'vc') {
        const name = clean($('#vcName').value, 24), pw = $('#vcPw').value || '';
        if (name.length < 3) { A.toast('Room name needs 3+ characters'); return; }
        if (!need()) return;
        const ref = vr().doc(), salt = hex(crypto.getRandomValues(new Uint8Array(8)));
        try { await ref.set({ name, host: U(), pw: pw ? await vHash(pw, salt) : '', salt, members: [], muted: [], kicked: [], at: FV().serverTimestamp() }); await vJoin(ref.id, pw, camOn()); } catch (e) { A.toast('Could not create the room'); }
    } else if (x === 'vj') { const i = document.getElementById('pw_' + d.id); vJoin(d.id, i ? i.value : '', camOn()); }
    else if (x === 'vr') vLobby();
    else if (x === 'vl') vLeave('Left the voice room');
    else if (x === 'vm' && V) { V.self = !V.self; vApplyMute(); vPill(); vRoom(); }
    else if ((x === 'hm' || x === 'hk') && V && V.host === U()) {
        const f = FV(), n = d.n, ref = V.ref;
        if (x === 'hm') ref.update({ muted: (V.room.muted || []).includes(n) ? f.arrayRemove(n) : f.arrayUnion(n) }).catch(() => {});
        else { ref.update({ kicked: f.arrayUnion(n), members: f.arrayRemove(n), muted: f.arrayRemove(n) }).catch(() => {}); ref.collection('peers').doc(n).delete().catch(() => {}); }
    }
}
window.Arcade.register('voice', { icon: '🎙️', label: 'Voice Rooms', title: 'Voice Rooms',
    mount(el) { vEl = el; bind(el, vAct); vLobby(); },
    unmount() { vEl = null; } });

// ====================== 4. LIVE STREAMS + EMOTES ======================
const EMOTES = ['🔥', '👏', '🎯', '❤️', '😂'];
let lEl = null, lUnsub = null, lastEmote = 0, lCur = null;
function parseStream(u) {
    u = String(u || '').trim(); let m;
    if ((m = u.match(/^https:\/\/(?:www\.|m\.)?twitch\.tv\/([A-Za-z0-9_]{3,25})\/?(?:\?.*)?$/))) return { p: 'twitch', r: m[1].toLowerCase() };
    if ((m = u.match(/^https:\/\/(?:www\.|m\.)?youtube\.com\/watch\?(?:[^#]*&)?v=([\w-]{11})(?:[&#]|$)/))) return { p: 'youtube', r: m[1] };
    if ((m = u.match(/^https:\/\/youtu\.be\/([\w-]{11})(?:[?#]|$)/))) return { p: 'youtube', r: m[1] };
    if ((m = u.match(/^https:\/\/(?:www\.)?youtube\.com\/(?:live|embed)\/([\w-]{11})(?:[?#]|$)/))) return { p: 'youtube', r: m[1] };
    return null;
}
function embedUrl(s) {
    if (s.p === 'twitch' && /^[a-z0-9_]{3,25}$/.test(s.r)) return 'https://player.twitch.tv/?channel=' + s.r + '&parent=' + encodeURIComponent(location.hostname || 'localhost') + '&autoplay=true';
    if (s.p === 'youtube' && /^[\w-]{11}$/.test(s.r)) return 'https://www.youtube.com/embed/' + s.r + '?autoplay=1&playsinline=1';
    return '';
}
function floatEmote(e) {
    const L = $('.sc-emotes'); if (!L || !EMOTES.includes(e)) return;
    const s = document.createElement('span'); s.className = 'sc-float'; s.textContent = e; s.style.left = (8 + Math.random() * 80) + '%';
    L.appendChild(s); setTimeout(() => s.remove(), 2400);
}
async function lList() {
    if (!lEl) return;
    if (lUnsub) { lUnsub(); lUnsub = null; }
    if (off()) { lEl.innerHTML = '<p class="arc-dim">Live streams need an internet connection.</p>'; return; }
    lEl.innerHTML = '<div class="arc-panel"><label>Share your Twitch or YouTube live link</label><input id="lvUrl" placeholder="https://twitch.tv/yourchannel"><input id="lvTitle" maxlength="60" placeholder="Stream title"><button type="button" data-x="lpost">Go live in the app</button></div><h4>Live now</h4><div id="lvList"><p class="arc-dim">Loading...</p></div>';
    try {
        const sn = await fs().collection('streams').orderBy('at', 'desc').limit(20).get(); let h = '';
        sn.forEach((doc) => { const v = doc.data(); if (!embedUrl(v)) return; h += '<div class="arc-row"><span>' + (v.p === 'twitch' ? '🟣' : '🔴') + ' <b>' + esc(v.title || 'Live stream') + '</b><br><small>by ' + esc(v.name) + '</small></span><span><button type="button" data-x="lwatch" data-id="' + esc(doc.id) + '">Watch</button>' + (v.user === U() ? '<button type="button" data-x="lrm" data-id="' + esc(doc.id) + '">End</button>' : '') + '</span></div>'; });
        const L = $('#lvList'); if (L) L.innerHTML = h || '<p class="arc-dim">Nobody is live right now.</p>';
    } catch (e) { const L = $('#lvList'); if (L) L.innerHTML = '<p class="arc-dim">Could not load streams.</p>'; }
}
async function lAct(x, d) {
    if (x === 'lpost') {
        const s = parseStream($('#lvUrl').value);
        if (!s) { A.toast('Use a twitch.tv/channel or YouTube watch/live link (https)'); return; }
        if (!need()) return;
        try { await fs().collection('streams').add({ user: U(), name: P().name, title: String($('#lvTitle').value || 'Live stream').trim().slice(0, 60), p: s.p, r: s.r, at: FV().serverTimestamp() }); A.toast('You are live in the app!'); lList(); } catch (e) { A.toast('Could not post stream'); }
    } else if (x === 'lrm') { fs().collection('streams').doc(d.id).delete().then(lList).catch(() => A.toast('Could not remove')); }
    else if (x === 'lback') lList();
    else if (x === 'lwatch') {
        const sn = await fs().collection('streams').doc(d.id).get(); if (!sn.exists) { A.toast('Stream ended'); lList(); return; }
        const v = sn.data(), url = embedUrl(v); if (!url) { A.toast('Invalid stream'); return; }
        lCur = d.id;
        lEl.innerHTML = '<button type="button" data-x="lback">◀ Streams</button><h4>' + esc(v.title || 'Live stream') + ' <small>by ' + esc(v.name) + '</small></h4><div class="sc-stage"><iframe src="' + url + '" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="origin" sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"></iframe><div class="sc-emotes"></div></div>' +
            '<div class="sc-emobar">' + EMOTES.map((e) => '<button type="button" data-x="lemo" data-e="' + e + '">' + e + '</button>').join('') + '</div><p class="arc-dim">Tap an emote. Everyone watching sees it float up. Twitch needs the app to be served over https.</p>';
        let first = true;
        if (lUnsub) lUnsub();
        lUnsub = fs().collection('streams').doc(d.id).collection('emotes').onSnapshot((s) => {
            if (first) { first = false; return; }
            s.docChanges().forEach((c) => { if (c.type === 'removed') return; const e = c.doc.data(); if (e.by !== U()) floatEmote(e.e); });
        }, () => {});
    } else if (x === 'lemo') {
        const now = Date.now(); if (now - lastEmote < 700 || !EMOTES.includes(d.e)) return; lastEmote = now;
        floatEmote(d.e);
        if (!off() && lCur) fs().collection('streams').doc(lCur).collection('emotes').doc(String(Math.floor(Math.random() * 12))).set({ e: d.e, by: U(), at: FV().serverTimestamp() }).catch(() => {});
    }
}
window.Arcade.register('live', { icon: '📺', label: 'Live Streams', title: 'Live Streams & Emotes',
    mount(el) { lEl = el; bind(el, lAct); lList(); },
    unmount() { lEl = null; lCur = null; if (lUnsub) { lUnsub(); lUnsub = null; } } });

// ====================== 5. GAMING LOBBY / MATCHMAKING ======================
const LGAMES = ['CODM Multiplayer', 'CODM Battle Royale', 'CODM Ranked', 'Search & Destroy', 'Hardpoint', 'Private scrims'];
const SIZES = { 2: '1v1', 4: '2v2', 6: '3v3', 8: '4v4', 10: '5v5' };
const lbs = () => fs().collection('lobbies');
const ts = (t) => (t && t.toMillis ? t.toMillis() : Date.now());
let bEl = null, bUnsub = null, bData = [], bGame = 'All';
const bFresh = (v) => Date.now() - ts(v.at) < 3 * 36e5;
function bRows() {
    const L = $('#bRows'); if (!L) return;
    const rows = bData.filter((x) => bFresh(x.v) && (bGame === 'All' || x.v.game === bGame)).map((x) => {
        const v = x.v, p = v.players || [], mine = p.includes(U()), full = p.length >= v.slots;
        return '<div class="arc-row"><span><b>' + (v.num ? 'Room #' + (+v.num) + ' · ' : '') + esc(v.title) + '</b><br><small>' + esc(v.game) + ' · ' + (SIZES[v.slots] || v.slots + ' players') + ' · ' + p.length + '/' + v.slots + ' · host ' + esc(v.host) + (v.status === 'started' ? ' · in match' : '') + '</small></span>' +
            (mine ? '<button type="button" data-x="bopen" data-id="' + esc(x.id) + '">Open</button>' : v.status === 'open' && !full ? '<button type="button" data-x="bjoin" data-id="' + esc(x.id) + '">Join</button>' : '<small>' + (full ? 'Full' : 'Started') + '</small>') + '</div>';
    }).join('');
    L.innerHTML = rows || '<p class="arc-dim">No open lobbies. Create one and invite your squad!</p>';
}
function bList() {
    if (!bEl) return;
    if (bUnsub) { bUnsub(); bUnsub = null; }
    if (off()) { bEl.innerHTML = '<p class="arc-dim">The lobby needs an internet connection.</p>'; return; }
    bEl.innerHTML = '<div class="arc-quick two"><button type="button" data-x="bnew">➕ Create lobby</button><button type="button" data-x="bquick">⚡ Quick match</button></div><div class="arc-panel"><label>Filter by mode</label><select id="bFilter">' +
        ['All'].concat(LGAMES).map((g) => '<option' + (g === bGame ? ' selected' : '') + '>' + g + '</option>').join('') + '</select></div><h4>Open lobbies</h4><div id="bRows"><p class="arc-dim">Loading...</p></div>';
    bEl.onchange = (e) => { if (e.target.id === 'bFilter') { bGame = e.target.value; bRows(); } };
    bUnsub = lbs().orderBy('at', 'desc').limit(30).onSnapshot((sn) => { bData = []; sn.forEach((d) => bData.push({ id: d.id, v: d.data() })); bRows(); }, () => {});
}
function bView(id, v) {
    if (!bEl) return;
    const p = v.players || [], host = v.host === U(), rd = v.ready || {};
    const allReady = p.length >= 2 && p.every((n) => n === v.host || rd[n]);
    bEl.innerHTML = '<div class="arc-panel"><b>' + (v.num ? 'Room #' + (+v.num) + ' · ' : '') + esc(v.title) + '</b><br><small>' + esc(v.game) + ' · ' + (SIZES[v.slots] || v.slots) + ' · ' + p.length + '/' + v.slots + '</small>' + (v.note ? '<p class="arc-dim">' + esc(v.note) + '</p>' : '') +
        (v.code ? '<p>In-game room code: <b class="sc-code">' + esc(v.code) + '</b></p>' : '') + (v.status === 'started' ? '<div class="sc-champ">🎮 MATCH STARTED! Join the in-game room now.</div>' : '') + '</div><h4>Players</h4>' +
        p.map((n) => '<div class="arc-row"><span>' + (n === v.host ? '👑 ' : '') + esc(n) + ' <small class="st-b" data-st-n="' + esc(n) + '"></small></span><span>' + (n === v.host || rd[n] ? '✅' : '⏳') + (host && n !== U() ? ' <button type="button" data-x="bkick" data-n="' + esc(n) + '">Kick</button>' : '') + '</span></div>').join('') +
        (host ? '' : '<button type="button" data-x="bready">' + (rd[U()] ? '⏳ Not ready' : '✅ I am ready') + '</button>') +
        (host && v.status === 'open' ? '<button type="button" data-x="bstart"' + (allReady ? '' : ' disabled') + '>' + (allReady ? '🚀 Start match' : 'Waiting for players to be ready') + '</button>' : '') +
        '<button type="button" data-x="bshare">📋 Copy invite</button><button type="button" data-x="bcall" data-v="0">🎙️ Lobby voice call</button><button type="button" data-x="bcall" data-v="1">📹 Lobby video call</button><button type="button" data-x="bleave">' + (host ? 'Close lobby' : 'Leave lobby') + '</button><button type="button" data-x="bback">◀ All lobbies</button>';
    setTimeout(() => fillStatus(bEl), 0);
}
function bOpen(id) {
    if (bUnsub) bUnsub();
    bUnsub = lbs().doc(id).onSnapshot((sn) => {
        if (!bEl) return;
        if (!sn.exists) { A.toast('Lobby closed'); bList(); return; }
        const v = sn.data(); bEl.dataset.id = id;
        if (!(v.players || []).includes(U())) { A.toast('You are no longer in this lobby'); bList(); return; }
        bView(id, v);
    }, () => {});
}
async function bJoin(id) {
    if (!need()) return;
    try {
        await fs().runTransaction(async (tx) => {
            const r = lbs().doc(id), sn = await tx.get(r); if (!sn.exists) throw new Error('gone');
            const v = sn.data(), p = (v.players || []).slice(); if (p.includes(U())) return;
            if (v.status !== 'open' || p.length >= v.slots) throw new Error('full');
            p.push(U()); tx.update(r, { players: p });
        });
        bOpen(id);
    } catch (e) { A.toast(e.message === 'full' ? 'That lobby is full or already started' : 'Could not join'); }
}
async function bCall(id, video) {
    if (!need()) return;
    if (V) { A.toast('You are already in a voice room'); return; }
    try {
        const ref = vr().doc('lb_' + id);
        if (!(await ref.get()).exists) {
            const l = await lbs().doc(id).get(); if (!l.exists) return;
            const v = l.data();
            await ref.set({ name: 'Lobby: ' + v.title, host: v.host, pw: '', salt: '', members: [], muted: [], kicked: [], lobby: id, at: FV().serverTimestamp() });
        }
        await vJoin('lb_' + id, '', video);
    } catch (e) { A.toast('Could not start the call'); }
}
async function bEdit(id, fn) {
    try { await fs().runTransaction(async (tx) => { const r = lbs().doc(id), sn = await tx.get(r); if (!sn.exists) return; const out = fn(sn.data()); if (out === 'delete') tx.delete(r); else if (out) tx.update(r, out); }); }
    catch (e) { A.toast('Action failed, try again'); }
}
async function bAct(x, d) {
    const id = bEl && bEl.dataset.id;
    if (x === 'bnew') {
        bEl.innerHTML = '<div class="arc-panel"><label>Lobby title</label><input id="bTitle" maxlength="30" placeholder="e.g. Friday ranked grind"><label>Mode</label><select id="bMode">' + LGAMES.map((g) => '<option>' + g + '</option>').join('') + '</select><label>Team size</label><select id="bSize">' +
            Object.keys(SIZES).map((k) => '<option value="' + k + '">' + SIZES[k] + ' (' + k + ' players)</option>').join('') + '</select><label>In-game room code (optional)</label><input id="bCode" maxlength="12" placeholder="CODM custom room code"><label>Note (optional)</label><input id="bNote" maxlength="60" placeholder="Voice on, no toxic players"><button type="button" data-x="bmake">Create lobby</button><button type="button" data-x="bback">Cancel</button></div>';
    } else if (x === 'bmake') {
        const title = clean($('#bTitle').value, 30); if (title.length < 3) { A.toast('Give your lobby a title'); return; }
        if (!need()) return;
        try {
            const ref = lbs().doc();
            await ref.set({ title, game: $('#bMode').value, slots: +$('#bSize').value || 10, host: U(), players: [U()], ready: {}, code: clean($('#bCode').value, 12).replace(/\s/g, ''), note: String($('#bNote').value || '').trim().slice(0, 60), status: 'open', num: 1000 + Math.floor(Math.random() * 9000), at: FV().serverTimestamp() });
            bOpen(ref.id);
        } catch (e) { A.toast('Could not create the lobby'); }
    } else if (x === 'bjoin') bJoin(d.id);
    else if (x === 'bopen') bOpen(d.id);
    else if (x === 'bback') bList();
    else if (x === 'bquick') {
        if (!need()) return;
        try {
            const sn = await lbs().orderBy('at', 'desc').limit(30).get(), c = [];
            sn.forEach((q) => { const v = q.data(), p = v.players || []; if (bFresh(v) && v.status === 'open' && p.length < v.slots && !p.includes(U()) && (bGame === 'All' || v.game === bGame)) c.push({ id: q.id, n: p.length }); });
            if (!c.length) { A.toast('No open lobbies. Create one!'); return; }
            c.sort((a, b) => b.n - a.n); bJoin(c[0].id);
        } catch (e) { A.toast('Quick match failed'); }
    } else if (x === 'bready') bEdit(id, (v) => { const r = Object.assign({}, v.ready); r[U()] = !r[U()]; return { ready: r }; });
    else if (x === 'bkick') bEdit(id, (v) => { if (v.host !== U()) return null; const r = Object.assign({}, v.ready); delete r[d.n]; return { players: (v.players || []).filter((n) => n !== d.n), ready: r }; });
    else if (x === 'bstart') bEdit(id, (v) => { if (v.host !== U() || v.status !== 'open') return null; A.addXP(10); return { status: 'started' }; });
    else if (x === 'bleave') bEdit(id, (v) => {
        const p = (v.players || []).filter((n) => n !== U()), r = Object.assign({}, v.ready); delete r[U()];
        if (!p.length) return 'delete';
        return v.host === U() ? 'delete' : { players: p, ready: r };
    }).then(bList);
    else if (x === 'bshare') {
        const sn = await lbs().doc(id).get(); if (!sn.exists) return; const v = sn.data();
        const t = 'Join my CODM lobby "' + v.title + '" (' + v.game + ', ' + (SIZES[v.slots] || v.slots) + ') on CodmCinema: Arcade > Lobby.' + (v.code ? ' In-game code: ' + v.code : '');
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(() => A.toast('Invite copied!'), () => A.toast(t)); else A.toast(t);
    } else if (x === 'bcall') bCall(id, d.v === '1');
    else if (x === 'bvoice') { if (A.go) A.go('voice'); }
}
window.Arcade.register('lobby', { icon: '🎮', label: 'Match Lobby', title: 'Matchmaking Lobby',
    mount(el) { bEl = el; bind(el, bAct); bList(); },
    unmount() { bEl = null; if (bUnsub) { bUnsub(); bUnsub = null; } } });

if (window.__CODM_TEST__) window.__socialTest = { genSE, reportSE, genRR, reportRR, table, parseStream, embedUrl };
})();
