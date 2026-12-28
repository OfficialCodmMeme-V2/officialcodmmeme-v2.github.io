/* CodmCinema Arcade: offline mini-games, profile, badges, skins, leaderboards, launcher + HUD.
   Classic script (no imports). Saves live in localStorage per username; scores sync to Firestore when online. */
(function () {
'use strict';
const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const pad = (n) => String(n).padStart(2, '0');

const AVATARS = ['🦊', '🐺', '🐉', '🦅', '🤖', '👾', '🎮', '💀', '🔥', '⚡', '🥷', '🚀'];
const SKINS = [
    { id: 'red', n: 'Crimson', c: '#ff4655', cost: 0 }, { id: 'cyan', n: 'Cyber Cyan', c: '#46bcff', cost: 200 },
    { id: 'gold', n: 'Gold Rush', c: '#fbbf24', cost: 500 }, { id: 'lime', n: 'Toxic Lime', c: '#46f5a0', cost: 800 }
];
const BADGES = [
    ['rookie', 'Rookie', 'Play your first game', '🎮'], ['offline', 'Offline Warrior', 'Play while offline', '📴'],
    ['pin', 'PIN Master', 'Log in with your PIN', '🔐'], ['streak3', '3-Day Streak', 'Play 3 days in a row', '🔥'],
    ['runner', 'Speed Demon', 'Score 500 in Neon Runner', '🏃'], ['memory', 'Elephant Memory', 'Clear Memory Match in 14 moves or less', '🧠'],
    ['clicker', 'Idle Tycoon', 'Earn 5,000 lifetime coins in Idle Miner', '⛏️'], ['skin', 'Collector', 'Unlock a skin', '🎨'],
    ['rival', 'Rival', 'Play a 2-player versus match', '⚔️'], ['clipper', 'Clip Star', 'Post a gaming clip', '🎬'], ['lvl5', 'Pass Climber', 'Reach Battle Pass level 5', '🎖️'], ['sharp', 'Sharpshooter', 'Score 400 in Range Rush', '🎯']
];
const TITLES = [['Rookie', null], ['Ghost', 'offline'], ['Guardian', 'pin'], ['Blaze', 'streak3'], ['Speedster', 'runner'], ['Mastermind', 'memory'], ['Tycoon', 'clicker']];
const THEMES = { crimson: ['Crimson', '#ff4655'], blue: ['Cyber Blue', '#46bcff'], gold: ['Gold', '#fbbf24'], lime: ['Toxic Lime', '#46f5a0'], violet: ['Violet Storm', '#a78bfa'] };
const BORDERS = { none: 'Classic', neon: 'Neon', flame: 'Flame', rainbow: 'Rainbow', diamond: 'Diamond' };
const PASS = { 2: { c: 50 }, 3: { theme: 'blue' }, 4: { border: 'neon' }, 5: { title: 'Arcade Champion' }, 6: { c: 100 }, 8: { theme: 'gold' }, 10: { border: 'flame', title: 'Speedrunner' },
    12: { c: 150 }, 14: { theme: 'lime' }, 16: { border: 'rainbow', theme: 'violet' }, 18: { c: 200 }, 20: { border: 'diamond', title: 'Legend' } };
const MAXLVL = 20, XPL = 100;
const QUESTS = {
    play3: { t: 'Play 3 arcade matches', ev: 'play', goal: 3, xp: 30 }, run500: { t: 'Score 500 in Neon Runner', ev: 'runner', goal: 500, xp: 50, max: 1 },
    mem1: { t: 'Clear Memory Match', ev: 'memory', goal: 1, xp: 30 }, mine500: { t: 'Earn 500 coins in Idle Miner', ev: 'mine', goal: 500, xp: 30 },
    vs1: { t: 'Play a versus match', ev: 'versus', goal: 1, xp: 40 }, login3: { t: 'Log in 3 days in a row', ev: 'streak', goal: 3, xp: 60, max: 1 },
    shoot300: { t: 'Score 300 in Range Rush', ev: 'shooter', goal: 300, xp: 50, max: 1 },
    play15: { t: 'Play 15 arcade matches', ev: 'play', goal: 15, xp: 150 }, vs3: { t: 'Win 3 versus matches', ev: 'vswin', goal: 3, xp: 150 }
};
const DAILY = ['play3', 'run500', 'mem1', 'mine500', 'vs1', 'shoot300'], WEEKLY = ['play15', 'vs3', 'login3'];
const SCORED = ['runner', 'memory', 'miner', 'shooter'];
const EXT = {}; // extra sections registered by social.js
const GAMES = {
    runner: { n: 'Neon Runner', i: '🏃', cat: 'Arcade', d: 'Tap to jump. Survive.' },
    memory: { n: 'Memory Match', i: '🧠', cat: 'Puzzle', d: 'Match all the pairs.' },
    miner: { n: 'Idle Miner', i: '⛏️', cat: 'Idle', d: 'Keeps earning while you are away.' },
    shooter: { n: 'Range Rush', i: '🎯', cat: 'Arcade', d: 'CODM-style target practice. 30 seconds.' },
    ttt: { n: 'Tic-Tac-Toe', i: '❌', cat: 'Versus (2 players)', d: 'Pass the phone. Turn-based.', vs: 1 },
    duel: { n: 'Runner Duel', i: '⚔️', cat: 'Versus (2 players)', d: 'Same track, best distance wins.', vs: 1 }
};

let P, user = '', root, active = false, raf = 0, last = 0, G = null, sess = 0, fpsN = 0, fpsT = 0, fps = 0, minerTimer = 0, curView = 'home', curGame = '';

// ---------- storage ----------
function blank(n) {
    return { name: n || 'Player', avatar: '🎮', title: 'Rookie', skin: 'red', skins: ['red'], coins: 0, paid: 0, badges: {},
        best: { runner: 0, memory: 0, miner: 0, shooter: 0 }, synced: { runner: 0, memory: 0, miner: 0, shooter: 0 }, streak: 0, lastDay: '', plays: 0, mins: 0, hud: true,
        xp: 0, passDone: 1, themes: ['crimson'], theme: 'crimson', borders: ['none'], border: 'none', xtitles: [], pins: [], pinClip: null, matches: [], opp: '', mLast: 0,
        q: { day: '', d: {}, cl: {}, wk: '', w: {}, wcl: {} },
        miner: { coins: 0, life: 0, power: 1, auto: 0, t: Date.now() } };
}
function verified() { return user && localStorage.getItem('codm_auth') === user + ':' + localStorage.getItem('codm_session_id'); }
function load() {
    user = (localStorage.getItem('codm_username') || '').trim();
    let d = null;
    try { d = JSON.parse(localStorage.getItem('codm_arcade_v1_' + (user || 'guest'))); } catch (e) { /* ignore */ }
    const b = blank(user);
    P = Object.assign(b, d || {});
    ['best', 'synced', 'badges', 'miner', 'q'].forEach((k) => { P[k] = Object.assign(blank(user)[k], P[k]); });
}
function save() { try { localStorage.setItem('codm_arcade_v1_' + (user || 'guest'), JSON.stringify(P)); } catch (e) { /* storage full */ } }
function toast(m) {
    const t = document.createElement('div'); t.className = 'arc-toast'; t.textContent = m; document.body.appendChild(t);
    setTimeout(() => t.remove(), 2800);
}
function award(id) {
    if (P.badges[id]) return;
    const b = BADGES.find((x) => x[0] === id);
    P.badges[id] = Date.now(); P.coins += 50; toast('🏅 Badge unlocked: ' + b[1] + ' (+50 coins)'); save();
}
function daily() {
    const t = new Date().toLocaleDateString('en-CA');
    if (P.lastDay === t) return;
    const y = new Date(Date.now() - 864e5).toLocaleDateString('en-CA');
    P.streak = P.lastDay === y ? P.streak + 1 : 1; P.lastDay = t;
    if (P.streak >= 3) award('streak3');
    save();
}
const skinColor = () => (SKINS.find((s) => s.id === P.skin) || SKINS[0]).c;

// ---------- sync + boards ----------
function sync() {
    if (window.__codmOffline || !verified() || !window.firebase || !window.firebase.firestore) return;
    SCORED.forEach((g) => {
        const s = Math.floor(P.best[g]);
        if (s > P.synced[g]) {
            window.firebase.firestore().collection('arcade_' + g).doc(user).set({ user, name: P.name, avatar: P.avatar, title: P.title, border: P.border, score: s, at: window.firebase.firestore.FieldValue.serverTimestamp() })
                .then(() => { P.synced[g] = Math.max(P.synced[g], s); save(); }).catch(() => {});
        }
    });
}
setInterval(sync, 10000);
window.addEventListener('online', () => setTimeout(sync, 1500));

let champCache = { t: 0, h: '' };
function champs() {
    const el = $('#arcChamps'); if (!el) return;
    if (champCache.h && Date.now() - champCache.t < 120000) { el.innerHTML = champCache.h; return; }
    if (window.__codmOffline || !window.firebase || !window.firebase.firestore) return;
    Promise.all(SCORED.map((g) => window.firebase.firestore().collection('arcade_' + g).orderBy('score', 'desc').limit(1).get().then((sn) => {
        let r = ''; sn.forEach((d) => { const v = d.data(); r = '<span>' + GAMES[g].i + ' ' + esc(v.avatar || '🎮') + ' <b>' + esc(v.name || v.user) + '</b> ' + (+v.score || 0) + '</span>'; }); return r;
    }).catch(() => ''))).then((a) => {
        const h = a.filter(Boolean).join(''); if (!h) return;
        champCache = { t: Date.now(), h: '<h4>🏆 Current champions</h4><div class="arc-champs">' + h + '</div>' };
        const e = $('#arcChamps'); if (e) e.innerHTML = champCache.h;
    });
}
const ST = { online: 'Online', lfs: 'Looking for Squad', ingame: 'In Game' };
const TIERS = { runner: [200, 500, 1000], memory: [400, 600, 800], miner: [1000, 5000, 20000], shooter: [150, 300, 500] };
let lastPub = '';
const effStatus = () => (active && curView === 'game' ? 'ingame' : (P && P.status === 'lfs' ? 'lfs' : 'online'));
function pubStatus() {
    if (!user || !P || !verified() || window.__codmOffline || !window.firebase || !window.firebase.firestore) return;
    const st = effStatus(); if (st === lastPub) return; lastPub = st;
    window.firebase.firestore().collection('users').doc(user).set({ gameStatus: ST[st], gameStatusAt: window.firebase.firestore.FieldValue.serverTimestamp() }, { merge: true }).catch(() => { lastPub = ''; });
}
function vsStats() {
    let w = 0, l = 0, d = 0, cur = 0, best = 0;
    (P.matches || []).slice().reverse().forEach((m) => { if (m.w === 0) { w++; cur++; best = Math.max(best, cur); } else { cur = 0; if (m.w === 1) l++; else d++; } });
    return { w, l, d, cur, best };
}
const tier = (g) => { const x = P.best[g] || 0, t = TIERS[g]; return x >= t[2] ? '🥇' : x >= t[1] ? '🥈' : x >= t[0] ? '🥉' : '–'; };
function profileCard() {
    const host = document.getElementById('profileSection'), anchor = document.getElementById('newUsernameInput');
    if (!host || !anchor) return;
    load();
    let c = document.getElementById('gamerStats');
    if (!c) {
        c = document.createElement('div'); c.id = 'gamerStats'; c.className = 'gs'; host.insertBefore(c, anchor.parentElement);
        c.onclick = (e) => { const b = e.target.closest('[data-st]'); if (!b) return; load(); P.status = b.dataset.st; save(); pubStatus(); profileCard(); };
    }
    if (!user || !verified()) { c.innerHTML = ''; return; }
    const v = vsStats(), tiles = [['Games played', P.plays], ['Level', lvl()], ['Daily streak', P.streak + ' d'], ['Versus W-L-D', v.w + '-' + v.l + '-' + v.d], ['Win streak', v.cur + ' (best ' + v.best + ')'], ['Badges', Object.keys(P.badges).length + '/' + BADGES.length]];
    c.innerHTML = '<h4>🎮 Gamer stats</h4><div class="gs-status"><span>Status: <b>' + ST[effStatus()] + '</b></span><button type="button" data-st="online" class="' + (P.status !== 'lfs' ? 'sel' : '') + '">🟢 Online</button><button type="button" data-st="lfs" class="' + (P.status === 'lfs' ? 'sel' : '') + '">🔍 Looking for Squad</button></div>' +
        '<div class="gs-grid">' + tiles.map((t) => '<div><small>' + t[0] + '</small><b>' + esc(t[1]) + '</b></div>').join('') + '</div>' +
        '<div class="gs-grid">' + Object.keys(TIERS).map((g) => '<div><small>' + GAMES[g].i + ' ' + GAMES[g].n + '</small><b>' + Math.floor(P.best[g] || 0) + ' ' + tier(g) + '</b></div>').join('') + '</div>';
}
let boardUnsub = null;
function board(g) {
    const el = $('#arcBoard'); if (!el) return;
    if (boardUnsub) { boardUnsub(); boardUnsub = null; }
    const mine = '<div class="arc-row me"><b>Your best (this device)</b><span>' + Math.floor(P.best[g]) + '</span></div>';
    if (window.__codmOffline || !window.firebase || !window.firebase.firestore) { el.innerHTML = mine + '<p class="arc-dim">Offline: global board unavailable. Your best scores sync automatically when you reconnect.</p>'; return; }
    el.innerHTML = mine + '<p class="arc-dim">Connecting to live ranking...</p>';
    boardUnsub = window.firebase.firestore().collection('arcade_' + g).orderBy('score', 'desc').limit(10).onSnapshot((sn) => {
        const box = $('#arcBoard'); if (!box) return;
        let h = '', i = 0;
        sn.forEach((d) => { const v = d.data(); i++; h += '<div class="arc-row' + (v.user === user ? ' me' : '') + '"><span>' + (i <= 3 ? ['🥇', '🥈', '🥉'][i - 1] : '#' + i) + ' ' + esc(v.avatar || '🎮') + ' ' + esc(v.name || v.user) + '<small> ' + esc(v.title || '') + '</small></span><b>' + (+v.score || 0) + '</b></div>'; });
        box.innerHTML = mine + '<p class="arc-dim">🟢 Live top 10 · updates in real time</p>' + (h || '<p class="arc-dim">No global scores yet. Be the first!</p>');
    }, () => { const box = $('#arcBoard'); if (box) box.innerHTML = mine + '<p class="arc-dim">Could not load the global board.</p>'; });
}

// ---------- results ----------
function finish(g, s) {
    P.plays++; award('rookie'); if (window.__codmOffline) award('offline');
    track('play', 1); if (g === 'runner') track('runner', s); if (g === 'shooter') { track('shooter', s); if (s >= 400) award('sharp'); } if (g === 'memory') track('memory', 1); addXP(5);
    P.coins += g === 'runner' ? Math.floor(s / 10) : Math.floor(s / 20);
    if (s > P.best[g]) { P.best[g] = s; toast('🏆 New best: ' + s); }
    if (g === 'runner' && s >= 500) award('runner');
    save(); sync();
}

// ---------- games ----------
let dl = { s: [] };
function startRunner(duel) {
    dl = { s: [] };
    $('#arcStage').innerHTML = (duel ? '<p id="duelInfo" class="arc-duel"></p>' : '') + '<canvas id="arcCv" width="360" height="200"></canvas><p class="arc-dim">Tap the screen or press Space to jump. Best: <b id="rBest">' + P.best.runner + '</b></p>';
    const c = $('#arcCv'), x = c.getContext('2d'), col = skinColor();
    let py = 0, vy = 0, obs = [], sp = 4.2, dist = 0, next = 60, dead = false, started = false;
    const reset = () => { py = 0; vy = 0; obs = []; sp = 4.2; dist = 0; next = 60; dead = false; };
    const dInfo = () => { const e = $('#duelInfo'); if (!e) return; e.textContent = dl.s.length >= 2 ? (dl.s[0] === dl.s[1] ? 'Draw! ' : (dl.s[0] > dl.s[1] ? P.name : P.opp) + ' wins! ') + dl.s[0] + ' vs ' + dl.s[1] : (dl.s.length ? P.opp : P.name) + "'s turn" + (dl.s.length ? ' - pass the phone, tap to play' : ' - tap to start'); };
    dInfo();
    const jump = () => { if (dead) { if (duel && dl.s.length >= 2) return; reset(); started = true; return; } started = true; if (py === 0) vy = -11; };
    c.onpointerdown = jump;
    G = {
        key(e) { if (e.code === 'Space') { e.preventDefault(); jump(); } },
        tick(k) {
            if (started && !dead) {
                vy += 0.8 * k; py += vy * k; if (py > 0) { py = 0; vy = 0; }
                dist += sp * k * 0.12; sp += 0.0015 * k; next -= k;
                if (next <= 0) { obs.push({ x: 380, w: 14 + Math.random() * 14, h: 18 + Math.random() * 22 }); next = 55 + Math.random() * 60 - Math.min(sp * 2, 25); }
                obs.forEach((o) => { o.x -= sp * k; }); obs = obs.filter((o) => o.x + o.w > 0);
                const top = 128 + py;
                for (const o of obs) {
                    if (62 > o.x + 3 && 40 < o.x + o.w - 3 && top + 22 > 150 - o.h) { dead = true; finish('runner', Math.floor(dist)); const b = $('#rBest'); if (b) b.textContent = P.best.runner;
                        if (duel) { dl.s.push(Math.floor(dist)); if (dl.s.length === 2) record('duel', dl.s[0] === dl.s[1] ? -1 : (dl.s[0] > dl.s[1] ? 0 : 1)); dInfo(); }
                        break; }
                }
            }
            x.fillStyle = '#0b0f19'; x.fillRect(0, 0, 360, 200);
            x.fillStyle = '#1b2438'; x.fillRect(0, 150, 360, 50);
            x.fillStyle = col; x.shadowColor = col; x.shadowBlur = 12; x.fillRect(40, 128 + py, 22, 22); x.shadowBlur = 0;
            x.fillStyle = '#94a3b8'; obs.forEach((o) => x.fillRect(o.x, 150 - o.h, o.w, o.h));
            x.fillStyle = '#fff'; x.font = '700 16px monospace'; x.fillText(String(Math.floor(dist)), 12, 24);
            if (!started) { x.textAlign = 'center'; x.fillText('TAP TO START', 180, 90); x.textAlign = 'left'; }
            if (dead) { x.textAlign = 'center'; x.fillText('GAME OVER - TAP TO RETRY', 180, 90); x.textAlign = 'left'; }
        }
    };
}

function startShooter() {
    $('#arcStage').innerHTML = '<canvas id="arcCv" width="360" height="360"></canvas><p class="arc-dim">30 seconds. Tap targets: bullseye = bonus, chain hits for a x5 combo. Do NOT shoot the blue friendlies. Best: <b id="sBest">' + P.best.shooter + '</b></p>';
    const c = $('#arcCv'), x = c.getContext('2d'), col = skinColor();
    let t = 30, score = 0, combo = 0, hits = 0, shots = 0, tg = [], spawn = 0, state = 'idle', fx = [];
    const rad = (o) => o.r * (0.55 + 0.45 * o.life / o.max);
    const begin = () => { t = 30; score = 0; combo = 0; hits = 0; shots = 0; tg = []; spawn = 0; fx = []; state = 'run'; };
    c.onpointerdown = (e) => {
        if (state !== 'run') { begin(); return; }
        const r = c.getBoundingClientRect(), px = (e.clientX - r.left) * 360 / r.width, py = (e.clientY - r.top) * 360 / r.height;
        shots++;
        for (let i = tg.length - 1; i >= 0; i--) {
            const o = tg[i], d = Math.hypot(px - o.x, py - o.y);
            if (d > rad(o)) continue;
            tg.splice(i, 1);
            if (o.f) { score = Math.max(0, score - 25); combo = 0; fx.push({ x: o.x, y: o.y, t: .5, s: '-25', c: '#46bcff' }); return; }
            hits++; combo = Math.min(combo + 1, 5);
            const pts = (10 + (d <= o.r * 0.3 ? 10 : 0)) * combo; score += pts; fx.push({ x: o.x, y: o.y, t: .5, s: '+' + pts, c: '#fff' });
            return;
        }
        combo = 0;
    };
    G = {
        tick(k) {
            const dt = k / 60;
            if (state === 'run') {
                t -= dt; spawn -= dt;
                if (spawn <= 0) { const r = 20 + Math.random() * 16; tg.push({ x: r + Math.random() * (360 - 2 * r), y: 40 + r + Math.random() * (280 - 2 * r), r, life: 1.6, max: 1.6, f: Math.random() < 0.18 }); spawn = Math.max(0.35, 0.75 - (30 - t) * 0.012); }
                tg.forEach((o) => { o.life -= dt; if (o.life <= 0 && !o.f) combo = 0; });
                tg = tg.filter((o) => o.life > 0);
                if (t <= 0) { t = 0; state = 'over'; finish('shooter', score); const b = $('#sBest'); if (b) b.textContent = P.best.shooter; }
            }
            fx.forEach((f) => { f.t -= dt; f.y -= 30 * dt; }); fx = fx.filter((f) => f.t > 0);
            x.fillStyle = '#0b0f19'; x.fillRect(0, 0, 360, 360);
            x.strokeStyle = 'rgba(255,255,255,.05)'; x.lineWidth = 1;
            for (let i = 0; i <= 360; i += 40) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 360); x.moveTo(0, i); x.lineTo(360, i); x.stroke(); }
            tg.forEach((o) => {
                const r = rad(o);
                x.fillStyle = o.f ? '#46bcff' : col; x.beginPath(); x.arc(o.x, o.y, r, 0, 7); x.fill();
                x.fillStyle = o.f ? '#0b2a44' : '#fff'; x.beginPath(); x.arc(o.x, o.y, r * 0.62, 0, 7); x.fill();
                x.fillStyle = o.f ? '#46bcff' : col; x.beginPath(); x.arc(o.x, o.y, r * 0.3, 0, 7); x.fill();
            });
            x.font = '700 16px monospace'; x.textAlign = 'center';
            fx.forEach((f) => { x.fillStyle = f.c; x.fillText(f.s, f.x, f.y); });
            x.textAlign = 'left'; x.fillStyle = '#fff'; x.fillText('TIME ' + Math.ceil(t) + 's', 10, 22); x.fillText('SCORE ' + score, 125, 22);
            x.fillStyle = col; x.fillText('x' + Math.max(combo, 1), 250, 22); x.fillStyle = '#94a3b8'; x.fillText(shots ? Math.round(hits / shots * 100) + '%' : '--', 305, 22);
            x.textAlign = 'center'; x.fillStyle = '#fff';
            if (state === 'idle') x.fillText('TAP TO START', 180, 190);
            if (state === 'over') { x.fillText('TIME UP! SCORE ' + score, 180, 180); x.fillText('TAP TO PLAY AGAIN', 180, 205); }
            x.textAlign = 'left';
        }
    };
}

function startMemory() {
    const E = ['🚀', '👾', '🔥', '⚡', '🎯', '💎', '🐉', '🎧'];
    const cards = E.concat(E).sort(() => Math.random() - 0.5);
    let open = [], lock = false, moves = 0, matched = 0, t0 = 0;
    $('#arcStage').innerHTML = '<div class="arc-stats"><span id="mvM">Moves: 0</span><span id="mvT">0s</span><span>Best: ' + P.best.memory + '</span></div><div class="arc-grid">' +
        cards.map((e, i) => '<button type="button" class="arc-flip" data-i="' + i + '"><span>?</span></button>').join('') + '</div>';
    G = { tick() { const t = $('#mvT'); if (t && t0 && matched < 8) t.textContent = Math.floor((Date.now() - t0) / 1000) + 's'; } };
    $('.arc-grid').onclick = (e) => {
        const b = e.target.closest('.arc-flip');
        if (!b || lock || b.classList.contains('on')) return;
        if (!t0) t0 = Date.now();
        b.classList.add('on'); b.firstChild.textContent = cards[+b.dataset.i]; open.push(b);
        if (open.length < 2) return;
        moves++; $('#mvM').textContent = 'Moves: ' + moves;
        const a = open[0], c2 = open[1];
        if (cards[+a.dataset.i] === cards[+c2.dataset.i]) {
            a.classList.add('ok'); c2.classList.add('ok'); open = []; matched++;
            if (matched === 8) {
                const s = Math.max(0, 1000 - moves * 25 - Math.floor((Date.now() - t0) / 1000) * 3);
                if (moves <= 14) award('memory');
                finish('memory', s); toast('Cleared! Score ' + s);
            }
        } else {
            lock = true;
            setTimeout(() => { open.forEach((n) => { n.classList.remove('on'); n.firstChild.textContent = '?'; }); open = []; lock = false; }, 700);
        }
    };
}

function minerCommit() {
    const M = P.miner;
    if (M.life > P.best.miner) P.best.miner = Math.floor(M.life);
    const g = Math.floor((M.life - P.paid) / 50);
    if (g > 0) { P.coins += g; P.paid += g * 50; }
    if (M.life >= 5000) award('clicker');
    const d = Math.floor(M.life - P.mLast); if (d > 0) { track('mine', d); P.mLast = M.life; }
    save(); sync();
}
function startMiner() {
    const M = P.miner, now = Date.now(), away = Math.min((now - M.t) / 1000, 28800);
    award('rookie'); if (window.__codmOffline) award('offline');
    if (away > 5 && M.auto > 0) { const e = Math.floor(away * M.auto); M.coins += e; M.life += e; toast('⛏️ Away ' + Math.max(1, Math.floor(away / 60)) + ' min: +' + e + ' coins'); }
    M.t = now;
    $('#arcStage').innerHTML = '<div class="arc-stats"><span id="mC"></span><span id="mR"></span></div><button type="button" id="mTap" class="arc-mine">⛏️</button>' +
        '<div class="arc-up"><button type="button" data-act="up" data-u="power"></button><button type="button" data-act="up" data-u="auto"></button></div><p class="arc-dim">Lifetime: <b id="mL"></b> coins. Progress is saved on this device.</p>';
    const cost = (u) => (u === 'power' ? Math.floor(15 * Math.pow(1.35, M.power - 1)) : Math.floor(50 * Math.pow(1.4, M.auto)));
    const paint = () => {
        $('#mC').textContent = 'Coins: ' + Math.floor(M.coins); $('#mR').textContent = '+' + M.auto + '/sec'; $('#mL').textContent = Math.floor(M.life);
        $('[data-u="power"]').textContent = '⛏️ Pickaxe Lv' + M.power + ' (+1 per tap) - ' + cost('power');
        $('[data-u="auto"]').textContent = '🤖 Drill Lv' + M.auto + ' (+1 per sec) - ' + cost('auto');
    };
    G = { up(u) { const c = cost(u); if (M.coins >= c) { M.coins -= c; if (u === 'power') M.power++; else M.auto++; paint(); save(); } } };
    $('#mTap').onpointerdown = () => { M.coins += M.power; M.life += M.power; paint(); };
    let n = 0;
    minerTimer = setInterval(() => { M.coins += M.auto; M.life += M.auto; M.t = Date.now(); paint(); if (++n % 10 === 0) minerCommit(); }, 1000);
    paint();
}

// ---------- quests + battle pass ----------
const today = () => new Date().toLocaleDateString('en-CA');
function weekKey() { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toLocaleDateString('en-CA'); }
const dailyIds = () => { const n = Math.floor(Date.now() / 864e5); return [0, 1, 2].map((i) => DAILY[(n + i) % DAILY.length]); };
function quests() {
    if (P.q.day !== today()) { P.q.day = today(); P.q.d = {}; P.q.cl = {}; }
    if (P.q.wk !== weekKey()) { P.q.wk = weekKey(); P.q.w = {}; P.q.wcl = {}; }
}
function track(ev, v) {
    quests();
    [['d', dailyIds()], ['w', WEEKLY]].forEach((x) => x[1].forEach((id) => {
        const q = QUESTS[id]; if (q.ev !== ev) return;
        P.q[x[0]][id] = q.max ? Math.max(P.q[x[0]][id] || 0, v) : (P.q[x[0]][id] || 0) + v;
    }));
    save();
}
const lvl = () => Math.min(MAXLVL, 1 + Math.floor(P.xp / XPL));
function addXP(n) { P.xp += n; passCheck(); save(); }
function passCheck() {
    const L = lvl();
    for (let i = P.passDone + 1; i <= L; i++) {
        const r = PASS[i]; if (!r) continue;
        if (r.c) P.coins += r.c;
        if (r.theme && !P.themes.includes(r.theme)) P.themes.push(r.theme);
        if (r.border && !P.borders.includes(r.border)) P.borders.push(r.border);
        if (r.title && !P.xtitles.includes(r.title)) P.xtitles.push(r.title);
        toast('🎖️ Pass level ' + i + ' reward unlocked!');
    }
    P.passDone = Math.max(P.passDone, L);
    if (L >= 5) award('lvl5');
}
function rewardText(r) { return !r ? '' : [r.c ? '🪙 ' + r.c + ' coins' : '', r.theme ? '🎨 ' + THEMES[r.theme][0] + ' theme' : '', r.border ? '🖼️ ' + BORDERS[r.border] + ' border' : '', r.title ? '🏷️ "' + r.title + '"' : ''].filter(Boolean).join(' + '); }
function applyTheme() {
    const c = (THEMES[P.theme] || THEMES.crimson)[1], st = document.documentElement.style;
    if (P.theme && P.theme !== 'crimson') { st.setProperty('--accent', c); st.setProperty('--accent-glow', c + '66'); }
    else { st.removeProperty('--accent'); st.removeProperty('--accent-glow'); }
}
const titleList = () => TITLES.filter((t) => !t[1] || P.badges[t[1]]).map((t) => t[0]).concat(P.xtitles);
function questRow(k, id) {
    const q = QUESTS[id], p = Math.min(q.goal, P.q[k][id] || 0), done = p >= q.goal, cl = P.q[k === 'd' ? 'cl' : 'wcl'][id];
    return '<div class="arc-row"><span>' + q.t + '<div class="arc-prog"><i style="width:' + Math.round(p / q.goal * 100) + '%"></i></div><small>' + p + '/' + q.goal + ' · +' + q.xp + ' XP</small></span>' +
        (cl ? '<small>Claimed ✓</small>' : done ? '<button type="button" data-act="claim" data-k="' + k + '" data-id="' + id + '">Claim</button>' : '') + '</div>';
}

// ---------- versus (pass-and-play) ----------
function record(g, w) {
    P.matches.unshift({ g, o: P.opp, w, t: Date.now() }); P.matches = P.matches.slice(0, 60);
    P.plays++; award('rookie'); award('rival'); if (window.__codmOffline) award('offline');
    track('play', 1); track('versus', 1); if (w === 0) track('vswin', 1); addXP(10); save();
}
function startTTT() {
    const names = { X: P.name, O: P.opp }, L = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
    let b = Array(9).fill(''), turn = 'X', over = false;
    $('#arcStage').innerHTML = '<div class="arc-stats"><span id="tInfo"></span></div><div class="arc-ttt">' + b.map((_, i) => '<button type="button" data-i="' + i + '"></button>').join('') + '</div><button type="button" id="tAgain" style="display:none;margin-top:10px">Rematch</button>';
    const say = (m) => { $('#tInfo').textContent = m; };
    say(names[turn] + ' (X) starts - then pass the phone');
    $('#tAgain').onclick = startTTT;
    $('.arc-ttt').onclick = (e) => {
        const c = e.target.closest('button'); if (!c || over) return;
        const i = +c.dataset.i; if (b[i]) return;
        b[i] = turn; c.textContent = turn === 'X' ? '❌' : '⭕';
        const win = L.some((l) => l.every((k) => b[k] === turn));
        if (win) { over = true; say(names[turn] + ' wins! 🏆'); record('ttt', turn === 'X' ? 0 : 1); $('#tAgain').style.display = 'block'; }
        else if (b.every(Boolean)) { over = true; say("It's a draw!"); record('ttt', -1); $('#tAgain').style.display = 'block'; }
        else { turn = turn === 'X' ? 'O' : 'X'; say(names[turn] + ' (' + turn + ') - pass the phone'); }
    };
}
function history() {
    const h = {};
    P.matches.forEach((m) => { const k = m.o.toLowerCase(); h[k] = h[k] || { n: m.o, w: 0, l: 0, d: 0 }; if (m.w === 0) h[k].w++; else if (m.w === 1) h[k].l++; else h[k].d++; });
    const rows = Object.keys(h).map((k) => '<div class="arc-row"><span>You vs <b>' + esc(h[k].n) + '</b></span><b>' + h[k].w + ' - ' + h[k].l + (h[k].d ? ' (' + h[k].d + ' draw)' : '') + '</b></div>').join('');
    const last = P.matches.slice(0, 8).map((m) => '<div class="arc-row"><span>' + GAMES[m.g].i + ' ' + GAMES[m.g].n + ' vs ' + esc(m.o) + '</span><small>' + (m.w === 0 ? 'Win' : m.w === 1 ? 'Loss' : 'Draw') + ' · ' + new Date(m.t).toLocaleDateString() + '</small></div>').join('');
    return (rows ? '<h4>Head to head</h4>' + rows + '<h4>Recent matches</h4>' + last : '<p class="arc-dim">No versus matches yet. Pick Tic-Tac-Toe or Runner Duel from the launcher.</p>');
}

// ---------- clips reel ----------
let clipTab = 'hot';
const fsx = () => (window.firebase && window.firebase.firestore ? window.firebase.firestore() : null);
function clipCard(c) {
    const v = c.votes || [], ok = /^https:\/\//.test(c.url || '');
    if (!ok) return '';
    return '<div class="arc-clip"><div class="arc-row"><span><i class="arc-mini bd-' + esc(BORDERS[c.border] ? c.border : 'none') + '">' + esc(c.avatar || '🎮') + '</i> ' + esc(c.name || c.user) + ' <small>' + esc(c.title || '') + '</small></span></div>' +
        '<video src="' + esc(c.url) + '" controls playsinline preload="metadata"></video><div class="arc-row"><b>' + esc(c.caption || '') + '</b><span><button type="button" data-act="vote" data-id="' + esc(c.id) + '" class="' + (v.includes(user) ? 'sel' : '') + '">⬆️ ' + v.length + '</button> ' +
        '<button type="button" data-act="pinclip" data-u="' + esc(c.url) + '" data-t="' + esc(c.caption || 'Clip') + '">📌</button></span></div></div>';
}
function clipsLoad() {
    const L = $('#clipList'); if (!L) return;
    if (window.__codmOffline || !fsx()) { L.innerHTML = '<p class="arc-dim">Clips need an internet connection.</p>'; return; }
    L.innerHTML = '<p class="arc-dim">Loading clips...</p>';
    fsx().collection('clips').orderBy('at', 'desc').limit(40).get().then((sn) => {
        const a = [], now = Date.now();
        sn.forEach((d) => a.push(Object.assign({ id: d.id }, d.data())));
        a.forEach((c) => { const h = Math.max(0, (now - (c.at && c.at.toMillis ? c.at.toMillis() : now)) / 36e5); c.sc = ((c.votes || []).length + 1) / Math.pow(h + 2, 1.4); });
        if (clipTab === 'hot') a.sort((x, y) => y.sc - x.sc);
        L.innerHTML = a.map(clipCard).join('') || '<p class="arc-dim">No clips yet. Post the first one!</p>';
    }).catch(() => { L.innerHTML = '<p class="arc-dim">Could not load clips.</p>'; });
}
async function vote(id) {
    if (!verified()) { toast('Log in with your PIN to vote'); return; }
    const ref = fsx().collection('clips').doc(id);
    try {
        await fsx().runTransaction(async (tx) => {
            const sn = await tx.get(ref), v = (sn.data().votes || []).slice(), i = v.indexOf(user);
            if (i >= 0) v.splice(i, 1); else v.push(user);
            tx.update(ref, { votes: v });
        });
        clipsLoad();
    } catch (e) { toast('Vote failed, try again'); }
}
async function uploadClip() {
    const f = $('#clipFile') && $('#clipFile').files[0], cap = ($('#clipCap').value || '').trim().slice(0, 80);
    if (!verified()) { toast('Log in with your PIN first'); return; }
    if (window.__codmOffline || !fsx()) { toast('You are offline'); return; }
    if (!f || !/^video\//.test(f.type)) { toast('Choose a video file'); return; }
    if (f.size > 30 * 1024 * 1024) { toast('Max file size is 30 MB'); return; }
    const dur = await new Promise((res) => { const v = document.createElement('video'); v.preload = 'metadata'; v.onloadedmetadata = () => { URL.revokeObjectURL(v.src); res(v.duration); }; v.onerror = () => res(0); v.src = URL.createObjectURL(f); });
    if (!(dur >= 15 && dur <= 30)) { toast('Clips must be 15-30 seconds (yours: ' + Math.round(dur) + 's)'); return; }
    const st = window.firebase.storage && window.firebase.storage(); if (!st) { toast('Video storage is not available'); return; }
    const btn = $('[data-act="upload"]'); if (btn) btn.textContent = 'Uploading...';
    try {
        const sn = await st.ref().child('clips/' + user + '_' + Date.now() + '_' + f.name.replace(/[^\w.\-]/g, '_')).put(f);
        const url = await sn.ref.getDownloadURL();
        await fsx().collection('clips').add({ user, name: P.name, avatar: P.avatar, title: P.title, border: P.border, caption: cap || 'My best play', url, votes: [], at: window.firebase.firestore.FieldValue.serverTimestamp() });
        award('clipper'); addXP(25); toast('Clip posted!'); clipsLoad();
    } catch (e) { toast('Upload failed, try again'); }
    if (btn) btn.textContent = 'Upload clip';
}

// ---------- views ----------
function setView(v, g) {
    if (curView === 'game' && curGame === 'miner') minerCommit();
    if (EXT[curView] && EXT[curView].unmount) EXT[curView].unmount();
    if (boardUnsub) { boardUnsub(); boardUnsub = null; }
    clearInterval(minerTimer); G = null; curView = v; curGame = g || ''; render(g); pubStatus();
}
function render(g) {
    if (!root) return;
    root.style.setProperty('--arc', skinColor());
    const hud = '<div id="arcHud" class="arc-hud"></div>';
    const bar = (t) => '<div class="arc-bar"><button type="button" data-act="home">◀ Launcher</button><b>' + t + '</b></div>';
    if (curView === 'home') {
        const cats = {};
        Object.keys(GAMES).forEach((k) => { (cats[GAMES[k].cat] = cats[GAMES[k].cat] || []).push(k); });
        root.innerHTML = hud + '<div id="arcChamps"></div><div class="arc-top"><div class="arc-av">' + P.avatar + '</div><div><div class="arc-name">' + esc(P.name) + '</div><div class="arc-title">' + esc(P.title) + ' · Lv ' + lvl() + ' · 🔥 ' + P.streak + '-day streak</div></div><div class="arc-coins">🪙 ' + Math.floor(P.coins) + '</div></div>' +
            Object.keys(cats).map((c) => '<h4>' + c + '</h4>' + cats[c].map((k) => '<button type="button" class="arc-tile" data-act="play" data-g="' + k + '"><span class="arc-ico">' + GAMES[k].i + '</span><span><b>' + GAMES[k].n + '</b><br><small>' + GAMES[k].d + ' Best: ' + Math.floor(P.best[k]) + '</small></span></button>').join('')).join('') +
            '<h4>Shortcuts</h4><div class="arc-quick"><button type="button" data-act="go" data-v="profile">👤 Profile</button><button type="button" data-act="go" data-v="card">🪪 Gamer Card</button><button type="button" data-act="go" data-v="badges">🏅 Badges</button><button type="button" data-act="go" data-v="quests">📜 Quests</button><button type="button" data-act="go" data-v="pass">🎖️ Battle Pass</button><button type="button" data-act="go" data-v="clips">🎬 Clips</button><button type="button" data-act="go" data-v="history">⚔️ Versus</button><button type="button" data-act="go" data-v="skins">🎨 Skins</button><button type="button" data-act="go" data-v="boards">🏆 Boards</button><button type="button" data-act="hud">📊 HUD ' + (P.hud ? 'ON' : 'OFF') + '</button><button type="button" data-act="exit">🏠 App Home</button></div>' +
            (Object.keys(EXT).length ? '<h4>Community</h4><div class="arc-quick">' + Object.keys(EXT).map((k) => '<button type="button" data-act="go" data-v="' + k + '">' + EXT[k].icon + ' ' + EXT[k].label + '</button>').join('') + '</div>' : '');
    } else if (curView === 'game') {
        root.innerHTML = hud + bar(GAMES[g].n) + '<div id="arcStage"></div>';
        ({ runner: () => startRunner(false), shooter: startShooter, memory: startMemory, miner: startMiner, ttt: startTTT, duel: () => startRunner(true) })[g]();
    } else if (curView === 'profile') {
        root.innerHTML = hud + bar('Profile') + '<div class="arc-panel"><label>Display name</label><input id="pfName" maxlength="16" value="' + esc(P.name) + '"><label>Avatar</label><div class="arc-avs">' +
            AVATARS.map((a) => '<button type="button" data-act="av" data-a="' + a + '" class="' + (a === P.avatar ? 'sel' : '') + '">' + a + '</button>').join('') + '</div><label>Title</label><select id="pfTitle">' +
            titleList().map((t) => '<option' + (t === P.title ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select><label>Avatar border</label><select id="pfBorder">' +
            P.borders.map((x) => '<option value="' + x + '"' + (x === P.border ? ' selected' : '') + '>' + BORDERS[x] + '</option>').join('') + '</select><label>Accent theme</label><select id="pfTheme">' +
            P.themes.map((x) => '<option value="' + x + '"' + (x === P.theme ? ' selected' : '') + '>' + THEMES[x][0] + '</option>').join('') + '</select><label>Showcase: pin up to 3 badges</label><div class="arc-avs">' +
            (BADGES.filter((b) => P.badges[b[0]]).map((b) => '<button type="button" data-act="pinb" data-b="' + b[0] + '" class="' + (P.pins.includes(b[0]) ? 'sel' : '') + '">' + b[3] + '</button>').join('') || '<small>Unlock badges to pin them.</small>') + '</div><button type="button" data-act="saveProfile">Save profile</button>' +
            '<p class="arc-dim">' + (verified() ? '🔐 Protected by your PIN. Your saves open only after PIN login.' : 'Log in with your PIN to protect your saves.') + '</p></div>';
    } else if (curView === 'badges') {
        root.innerHTML = hud + bar('Badges ' + Object.keys(P.badges).length + '/' + BADGES.length) + '<div class="arc-badges">' +
            BADGES.map((b) => '<div class="arc-badge ' + (P.badges[b[0]] ? 'got' : '') + '"><span>' + b[3] + '</span><b>' + b[1] + '</b><small>' + b[2] + '</small></div>').join('') + '</div>';
    } else if (curView === 'skins') {
        root.innerHTML = hud + bar('Skins · 🪙 ' + Math.floor(P.coins)) + SKINS.map((s) => {
            const own = P.skins.includes(s.id);
            return '<div class="arc-row"><span><i class="arc-sw" style="background:' + s.c + '"></i> ' + s.n + '</span>' + (own ? '<button type="button" data-act="equip" data-s="' + s.id + '">' + (P.skin === s.id ? 'Equipped' : 'Equip') + '</button>' : '<button type="button" data-act="buy" data-s="' + s.id + '">Buy ' + s.cost + '</button>') + '</div>';
        }).join('');
    } else if (curView === 'boards') {
        root.innerHTML = hud + bar('Leaderboards') + '<div class="arc-tabs">' + SCORED.map((k) => '<button type="button" data-act="board" data-g="' + k + '">' + GAMES[k].i + ' ' + GAMES[k].n + '</button>').join('') + '</div><div id="arcBoard"></div>';
        board(g || 'runner');
    } else if (curView === 'vs') {
        root.innerHTML = hud + bar(GAMES[g].n + ' · 2 Players') + '<div class="arc-panel"><label>Player 1</label><input value="' + esc(P.name) + '" disabled><label>Player 2 name</label><input id="vsOpp" maxlength="16" value="' + esc(P.opp) + '" placeholder="Friend\'s name"><button type="button" data-act="vsStart" data-g="' + g + '">Start match</button><p class="arc-dim">Pass-and-play on this device. Results are saved to your Versus record.</p></div>';
    } else if (curView === 'history') {
        root.innerHTML = hud + bar('Versus Record') + history();
    } else if (curView === 'quests') {
        quests(); save();
        root.innerHTML = hud + bar('Quests') + '<h4>Daily</h4>' + dailyIds().map((id) => questRow('d', id)).join('') + '<h4>Weekly</h4>' + WEEKLY.map((id) => questRow('w', id)).join('') + '<p class="arc-dim">Daily quests reset every day, weekly quests every Monday.</p>';
    } else if (curView === 'pass') {
        const L = lvl(), inL = P.xp % XPL;
        let rows = ''; for (let i = 1; i <= MAXLVL; i++) { rows += '<div class="arc-row' + (i <= L ? ' got' : '') + '"><span><b>Lv ' + i + '</b> ' + (rewardText(PASS[i]) || '<small>+ bragging rights</small>') + '</span><span>' + (i <= L ? '✅' : '🔒') + '</span></div>'; }
        root.innerHTML = hud + bar('Battle Pass · Level ' + L) + '<div class="arc-panel"><b>' + (L >= MAXLVL ? 'MAX LEVEL' : inL + ' / ' + XPL + ' XP to level ' + (L + 1)) + '</b><div class="arc-prog"><i style="width:' + (L >= MAXLVL ? 100 : inL) + '%"></i></div><small>Earn XP from matches (+5), versus (+10), clips (+25) and quests.</small></div>' + rows;
    } else if (curView === 'card') {
        const pins = P.pins.filter((id) => P.badges[id]).map((id) => { const b = BADGES.find((x) => x[0] === id); return '<span class="arc-pin" title="' + esc(b[1]) + '">' + b[3] + '<small>' + esc(b[1]) + '</small></span>'; }).join('') || '<small>Pin badges in Profile.</small>';
        root.innerHTML = hud + bar('Gamer Card') + '<div class="arc-gcard"><div class="arc-av bd-' + P.border + '">' + P.avatar + '</div><div class="arc-name">' + esc(P.name) + '</div><div class="arc-title">' + esc(P.title) + ' · Level ' + lvl() + '</div><div class="arc-pins">' + pins + '</div>' +
            '<div class="arc-stats"><span>🏃 ' + Math.floor(P.best.runner) + '</span><span>🧠 ' + Math.floor(P.best.memory) + '</span><span>⛏️ ' + Math.floor(P.best.miner) + '</span></div>' +
            (P.pinClip && /^https:\/\//.test(P.pinClip.u) ? '<small>📌 ' + esc(P.pinClip.t) + '</small><video src="' + esc(P.pinClip.u) + '" controls playsinline preload="metadata"></video>' : '<small>📌 Pin a favourite clip from the Clips tab.</small>') + '</div>';
    } else if (curView === 'clips') {
        root.innerHTML = hud + bar('Clips Reel') + '<div class="arc-panel"><label>Post a 15-30 second highlight (max 30 MB)</label><input type="file" id="clipFile" accept="video/*"><input id="clipCap" maxlength="80" placeholder="Caption (e.g. 600 in Runner!)"><button type="button" data-act="upload">Upload clip</button></div>' +
            '<div class="arc-tabs two"><button type="button" data-act="ctab" data-t="hot">🔥 Trending</button><button type="button" data-act="ctab" data-t="new">🆕 New</button></div><div id="clipList"></div>';
        clipsLoad();
    } else if (EXT[curView]) {
        root.innerHTML = hud + bar(EXT[curView].title) + '<div id="extBody"></div>';
        EXT[curView].mount($('#extBody'), g);
    }
    hudPaint();
    if (curView === 'home') champs();
}
function hudPaint() {
    const h = $('#arcHud'); if (!h) return;
    h.style.display = P.hud ? 'flex' : 'none';
    const s = Math.floor((Date.now() - sess) / 1000);
    h.innerHTML = '<span>FPS ' + fps + '</span><span>⏱ ' + pad(Math.floor(s / 60)) + ':' + pad(s % 60) + '</span><span>' + (window.__codmOffline ? '📴 OFFLINE' : '🟢 ONLINE') + '</span>';
}
function frame(ts) {
    if (!active) return;
    const dt = Math.max(0, Math.min(ts - last, 50)); last = ts; fpsN++;
    if (ts - fpsT >= 500) { fps = Math.round(fpsN * 1000 / (ts - fpsT)); fpsN = 0; fpsT = ts; hudPaint(); }
    if (G && G.tick) G.tick(dt / 16.667);
    raf = requestAnimationFrame(frame);
}

function onClick(e) {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act;
    if (a === 'play') setView(GAMES[b.dataset.g].vs ? 'vs' : 'game', b.dataset.g);
    else if (a === 'vsStart') {
        const o = ($('#vsOpp').value || '').trim().replace(/[^A-Za-z0-9_\-. ]/g, '').slice(0, 16);
        if (o.length < 2 || o.toLowerCase() === P.name.toLowerCase()) { toast('Enter a different name for Player 2 (2-16 chars)'); return; }
        P.opp = o; save(); setView('game', b.dataset.g);
    } else if (a === 'claim') {
        const q = QUESTS[b.dataset.id], k = b.dataset.k, cl = P.q[k === 'd' ? 'cl' : 'wcl'];
        if (!cl[b.dataset.id] && (P.q[k][b.dataset.id] || 0) >= q.goal) { cl[b.dataset.id] = 1; addXP(q.xp); toast('Quest complete! +' + q.xp + ' XP'); render(); }
    } else if (a === 'pinb') {
        const i = P.pins.indexOf(b.dataset.b); if (i >= 0) P.pins.splice(i, 1); else if (P.pins.length < 3) P.pins.push(b.dataset.b); else toast('You can pin up to 3 badges');
        const n = $('#pfName'); if (n && n.value.trim().length >= 2) P.name = n.value.trim().replace(/[^A-Za-z0-9_\-. ]/g, '').slice(0, 16);
        save(); render();
    } else if (a === 'vote') vote(b.dataset.id);
    else if (a === 'upload') uploadClip();
    else if (a === 'ctab') { clipTab = b.dataset.t; clipsLoad(); }
    else if (a === 'pinclip') { P.pinClip = { u: b.dataset.u, t: b.dataset.t }; save(); toast('Pinned to your Gamer Card'); }
    else if (a === 'home') setView('home');
    else if (a === 'go') setView(b.dataset.v);
    else if (a === 'exit') { if (typeof window.switchTab === 'function') window.switchTab('homeSection'); }
    else if (a === 'hud') { P.hud = !P.hud; save(); render(); }
    else if (a === 'up' && G && G.up) G.up(b.dataset.u);
    else if (a === 'board') board(b.dataset.g);
    else if (a === 'av' || a === 'saveProfile') {
        const n = $('#pfName'); if (n) { const v = n.value.trim().replace(/[^A-Za-z0-9_\-. ]/g, '').slice(0, 16); if (v.length >= 2) P.name = v; else if (a === 'saveProfile') toast('Name needs 2-16 letters/numbers'); }
        if (a === 'av') P.avatar = b.dataset.a;
        const t = $('#pfTitle'); if (t) P.title = t.value;
        const bd = $('#pfBorder'); if (bd && P.borders.includes(bd.value)) P.border = bd.value;
        const th = $('#pfTheme'); if (th && P.themes.includes(th.value)) { P.theme = th.value; applyTheme(); }
        save(); if (a === 'saveProfile') { toast('Profile saved'); sync(); } render();
    } else if (a === 'buy' || a === 'equip') {
        const s = SKINS.find((x) => x.id === b.dataset.s);
        if (a === 'buy') { if (P.coins < s.cost) { toast('Not enough coins'); return; } P.coins -= s.cost; P.skins.push(s.id); award('skin'); }
        P.skin = s.id; save(); render();
    }
}

function open() {
    stop();
    root = $('#arcRoot'); if (!root) return;
    load();
    if (user && !verified()) {
        root.innerHTML = '<div class="arc-panel arc-lock"><div class="arc-ico">🔒</div><h4>Profile locked</h4><p class="arc-dim">Your saves are protected by your PIN. Log out and log in again with your PIN to unlock the Arcade.</p></div>';
        return;
    }
    if (user) award('pin');
    daily(); track('streak', P.streak); passCheck(); applyTheme();
    root.onclick = onClick;
    active = true; sess = Date.now(); last = performance.now(); fpsT = last; fpsN = 0; curView = 'home';
    render(); pubStatus();
    raf = requestAnimationFrame(frame);
}
function stop() {
    if (!active) return;
    active = false; cancelAnimationFrame(raf);
    if (curView === 'game' && curGame === 'miner') minerCommit();
    if (EXT[curView] && EXT[curView].unmount) EXT[curView].unmount();
    if (boardUnsub) { boardUnsub(); boardUnsub = null; }
    clearInterval(minerTimer); G = null;
    P.mins += (Date.now() - sess) / 60000; save(); pubStatus();
}
document.addEventListener('keydown', (e) => { if (active && G && G.key) G.key(e); });
window.Arcade = {
    onTab(k) { if (k === 'arcade') open(); else { stop(); if (k === 'profile') profileCard(); } },
    register(id, def) { EXT[id] = def; },
    api: { P: () => P, user: () => user, verified, toast, esc, save, addXP, go: (v) => setView(v) }
};
if (window.__CODM_TEST__) window.__arcTest = { setP(x) { P = x; }, vsStats, tier };
})();
