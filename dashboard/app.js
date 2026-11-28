// Launch Radar dashboard: reads window.RADAR; five tabs plus one detail page per protocol.
(function () {
'use strict';

var DATA = window.RADAR;
var app = document.getElementById('board');
if (!DATA || !app) return;
var ROWS = DATA.rows;
var TOK = DATA.tokenized_rows || [];
var COMPS = DATA.comps || [];
var M = DATA.model;
var V = M.validation;
var bySlug = {};
ROWS.forEach(function (r) { bySlug[r.slug] = r; });

var state = { q: '', cat: 'all', chain: 'all', verdict: 'all', sort: 'rank', dir: 1 };
var sb = { scale: 1, gw: M.use_momentum ? 1 : 0, ow: 1 };
var tokState = { sort: 'tvl_usd', dir: -1 };

// Pins: a reader-built shortlist, persisted in localStorage, capped at 8.
var PIN_KEY = 'launchRadarPins.v1';
var PIN_MAX = 8;
var pins = (function () {
try {
var raw = window.localStorage.getItem(PIN_KEY);
var list = raw ? JSON.parse(raw) : [];
if (!Array.isArray(list)) return [];
return list.filter(function (s) { return typeof s === 'string' && bySlug[s]; }).slice(0, PIN_MAX);
} catch (e) { return []; }
})();
function savePins() {
try { window.localStorage.setItem(PIN_KEY, JSON.stringify(pins)); } catch (e) { /* in-memory only */ }
}
function isPinned(slug) { return pins.indexOf(slug) !== -1; }
function togglePin(slug) {
if (!bySlug[slug]) return;
var at = pins.indexOf(slug);
if (at !== -1) pins.splice(at, 1);
else {
if (pins.length >= PIN_MAX) return;
pins.push(slug);
}
savePins();
}

function esc(s) {
return String(s).replace(/[&<>"']/g, function (c) {
return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
});
}
function fmtUsd(n) {
if (n === null || n === undefined || !isFinite(n)) return 'n/a';
if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
return '$' + Math.round(n);
}
function fmtFull(n) {
return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function fmtSigned(n) {
var a = Math.abs(n);
var s = a >= 100 ? Math.round(a).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',') : a.toFixed(2);
return (n < 0 ? '-$' : '$') + s;
}
function fmtPct(n) {
if (n === null || n === undefined) return null;
return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
}
function fmtOdds(n) { return (n * 100).toFixed(1) + '%'; }
function fmtShare(x) {
var p = x * 100;
return (p >= 0.1 ? p.toFixed(2) : p.toPrecision(2)) + '%';
}
function cell(cls, label, value) {
return '<div class="' + cls + '"><span>' + label + '</span><b>' + value + '</b></div>';
}
function catOf(r) { return r.category === null ? 'Uncategorized' : r.category; }
function vchip(v) { return '<span class="vchip v' + v + '">' + v + '</span>'; }

function headerHtml() {
var t = DATA.totals;
return '<header class="top"><div class="brand"><span class="mark">&#9650;</span>' +
'<h1>LAUNCH <span class="thin">RADAR</span></h1>' +
'<span class="tagline">Pre-token protocols ranked by odds-weighted implied value</span>' +
'<span class="asof">SNAPSHOT AS OF ' + esc(DATA.as_of) + '</span></div>' +
'<div class="chips">' +
'<span class="chip">SCANNED<b>' + t.scanned + '</b></span>' +
'<span class="chip">RECORD A TOKEN<b>' + t.tokenized + '</b></span>' +
'<span class="chip">RECORD NO TOKEN<b>' + t.pre_token + '</b></span>' +
'<span class="chip warn">NOT LAUNCHES<b>' + t.excluded_not_launch + '</b></span>' +
'<span class="chip">CANDIDATES<b>' + t.eligible + '</b></span>' +
'<span class="chip hot">BOARD<b>' + t.board_size + '</b></span>' +
'<span class="chip warn">WATCHLIST<b>' + t.watchlist_covered + '/' + t.watchlist_size + '</b></span>' +
'<span class="chip">COMPS<b>' + t.comp_count + '</b></span>' +
'<span class="chip hot">TOTAL IMPLIED<b>' + fmtUsd(t.total_implied_usd) + '</b></span>' +
'</div></header>';
}

function tabsHtml(active) {
function tab(id, label, href) {
return '<a href="' + href + '"' + (active === id ? ' class="active"' : '') + '>' + label + '</a>';
}
return '<nav class="tabs">' + tab('board', 'BOARD', '#/') + tab('compare', 'COMPARE', '#/compare') +
tab('sandbox', 'SANDBOX', '#/sandbox') + tab('tokenized', 'TOKENIZED', '#/tokenized') +
tab('method', 'METHOD', '#/method') + '</nav>';
}

function termStatus(name) {
var t = null;
V.terms.forEach(function (x) { if (x.name === name) t = x; });
return t;
}

function modelHtml() {
var t = DATA.totals;
var poolTotal = 0, poolCover = 0;
ROWS.forEach(function (r) {
poolTotal += 0.075 * r.implied_value_usd;
if (r.expected_drop_usd >= r.fees_usd + r.capital_charge_usd) poolCover++;
});
return '<section class="model"><h2>HOW IMPLIED VALUE IS DERIVED</h2><div class="model-cols">' +
'<div class="model-left">' +
'<p class="funnel">' + t.scanned + ' scanned &middot; ' + t.tokenized + ' already record a token &middot; ' + t.pre_token +
' record none &middot; ' + t.excluded_not_launch + ' wrapped, staked or bridged products excluded &middot; ' +
t.eligible + ' launch candidates, all ranked &middot; ' + M.comp_count + ' stand-alone traded tokens calibrate the curve.</p>' +
'<p>Wrapped, staked and bridged products of tokens that already trade are excluded as launch candidates, mirroring the watchlist rule: the token they track already exists, so there is no launch to find.</p>' +
'<p>Launch value = <span class="f">10^(' + M.alpha.toFixed(4) + ' + ' + M.beta.toFixed(4) + ' &times; log10 TVL)</span>, a power law fitted by least squares to the ' +
M.comp_count + ' stand-alone traded tokens in this same snapshot. Implied value = launch value &times; <span class="f">launch odds</span> — the share of same-age peers ' +
'that go on to record a token within 24 months, read off the snapshot\'s own peer age curve. Two further terms climb a blind-test ladder — ' +
'momentum, then a category premium — kept only if the geometric mean of their two blind misses falls by at least 1% per step. ' +
'On this snapshot: momentum ' + (M.use_momentum ? '<span class="f">KEPT</span>' : 'DROPPED') + ', category premium ' + (M.use_premium ? '<span class="f">KEPT</span>' : 'DROPPED') +
' — the ladder record is on the Method tab. Ranges are the comps\' residual quartiles.</p>' +
'</div><div class="model-right">' +
'<table class="mult-table"><tr><th>VALIDATION</th><th>MEDIAN FOLD</th></tr>' +
'<tr><td class="cat">Leave-one-out, shipped model</td><td>' + V.loo_shipped.toFixed(2) + 'x</td></tr>' +
'<tr><td class="cat">Leave-one-out, flat multiple</td><td>' + V.loo_flat.toFixed(2) + 'x</td></tr>' +
'<tr><td class="cat">Time split, shipped model</td><td>' + V.ts_shipped.toFixed(2) + 'x</td></tr>' +
'<tr><td class="cat">Range honesty, P25&ndash;P75</td><td>' + V.coverage_50.toFixed(1) + '% in (stated 50%)</td></tr>' +
'<tr><td class="cat">Range honesty, P10&ndash;P90</td><td>' + V.coverage_80.toFixed(1) + '% in (stated 80%)</td></tr>' +
'</table>' +
'</div></div>' +
'<p><span class="f">TOKENOMICS, BOARD-WIDE:</span> at the labelled assumption of a community drop pool of 7.5% of launch value, ' +
'the expected pool across all ' + ROWS.length + ' rows totals ' + fmtFull(poolTotal) + ' (7.5% of total implied value, odds-weighted), and in ' +
poolCover + ' of ' + ROWS.length + ' rows the expected drop covers the plan\'s fees + capital charge. Per-row tokenomics are on each detail page.</p></section>';
}

function footerHtml() {
return '<footer>Method: every figure is computed from the snapshot alone; no protocol name is special-cased. ' +
'Assumptions are labelled where they are assumptions: the 7.5% launch pool, the 2% capital charge and the 4% T-bill benchmark in the farm verdicts. ' +
'<span class="m">Data: DefiLlama snapshot, as of ' + esc(DATA.as_of) + '. Implied values are this board\'s own model, not a prediction that a token will be issued.</span></footer>';
}

function pill(change) {
var p = fmtPct(change);
if (p === null) return '<span class="pill na">n/a</span>';
return '<span class="pill ' + (change >= 0 ? 'up' : 'dn') + '">' + (change >= 0 ? '&#9650; ' : '&#9660; ') + p + '</span>';
}

function pinBtnHtml(r) {
var on = isPinned(r.slug);
return '<button class="pinbtn' + (on ? ' on' : '') + '" data-pin="' + esc(r.slug) + '">' + (on ? 'PINNED' : 'PIN') + '</button>';
}

function filtered() {
var q = state.q.trim().toLowerCase();
return ROWS.filter(function (r) {
if (state.verdict === 'watch' && !r.watchlist) return false;
if (state.verdict !== 'all' && state.verdict !== 'watch' && r.verdict !== state.verdict) return false;
if (state.cat !== 'all' && catOf(r) !== state.cat) return false;
if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
if (q && r.name.toLowerCase().indexOf(q) === -1 && r.slug.indexOf(q) === -1) return false;
return true;
});
}

function sorted(list) {
var k = state.sort, d = state.dir;
var val = {
rank: function (r) { return r.rank; },
implied: function (r) { return r.implied_value_usd; },
lv: function (r) { return r.launch_value_usd; },
odds: function (r) { return r.odds; },
nph: function (r) { return r.net_per_hour; },
tvl: function (r) { return r.tvl_usd; },
change: function (r) { return r.change_7d === null ? -Infinity : r.change_7d; }
}[k];
return list.slice().sort(function (a, b) {
var diff = val(a) - val(b);
if (diff !== 0) return diff * d;
return a.rank - b.rank;
});
}

function rowHtml(r) {
var rank = r.rank <= 3 ? '<span class="rankchip">' + r.rank + '</span>' : String(r.rank);
return '<tr data-slug="' + esc(r.slug) + '"><td class="rank">' + rank + '</td>' +
'<td class="proto"><span class="nm">' + esc(r.name) + '</span>' +
(r.watchlist ? '<span class="wtag">WATCHLIST</span>' : '') +
'<span class="sl">' + esc(r.slug) + '</span></td>' +
'<td class="cat">' + esc(catOf(r)) + '</td>' +
'<td class="n">' + fmtUsd(r.tvl_usd) + '</td>' +
'<td class="n">' + pill(r.change_7d) + '</td>' +
'<td class="n">' + fmtOdds(r.odds) + '</td>' +
'<td class="n">' + fmtUsd(r.launch_value_usd) + '</td>' +
'<td class="n imp">' + fmtUsd(r.implied_value_usd) +
'<span class="sub2">P25&ndash;75 ' + fmtUsd(r.range_lo * r.odds) + '&ndash;' + fmtUsd(r.range_hi * r.odds) + '</span></td>' +
'<td>' + vchip(r.verdict) + '<span class="sub2">net ' + fmtSigned(r.net_usd) + '</span></td>' +
'<td class="n nph">' + fmtSigned(r.net_per_hour) + '/h</td>' +
'<td class="pincell">' + pinBtnHtml(r) + '</td></tr>';
}

function thHtml(label, key, cls) {
var dir = state.sort === key ? ' <span class="dir">' + (state.dir === 1 ? '&#9650;' : '&#9660;') + '</span>' : '';
return '<th class="sortable ' + (cls || '') + '" data-sort="' + key + '">' + label + dir + '</th>';
}

function verdictCounts() {
var c = { FARM: 0, MARGINAL: 0, SKIP: 0, watch: 0 };
ROWS.forEach(function (r) { c[r.verdict]++; if (r.watchlist) c.watch++; });
return c;
}

function renderBoard() {
var cats = [];
var chains = [];
ROWS.forEach(function (r) {
if (cats.indexOf(catOf(r)) === -1) cats.push(catOf(r));
r.chains.forEach(function (c) { if (chains.indexOf(c) === -1) chains.push(c); });
});
cats.sort(); chains.sort();
var vc = verdictCounts();
function vtab(id, label, n) {
return '<button data-vtab="' + id + '"' + (state.verdict === id ? ' class="active"' : '') + '>' + label + ' <b>' + n + '</b></button>';
}
app.innerHTML = headerHtml() + tabsHtml('board') + modelHtml() +
'<div class="toolbar"><label for="q">SEARCH</label>' +
'<input type="search" id="q" placeholder="name or slug" value="' + esc(state.q) + '">' +
'<label for="cat">CATEGORY</label><select id="cat"><option value="all">All categories</option>' +
cats.map(function (c) { return '<option' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
'<label for="chain">CHAIN</label><select id="chain"><option value="all">All chains</option>' +
chains.map(function (c) { return '<option' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
'<span class="count" id="count"></span></div>' +
'<div class="vtabs">' + vtab('all', 'ALL', ROWS.length) + vtab('FARM', 'FARM', vc.FARM) +
vtab('MARGINAL', 'MARGINAL', vc.MARGINAL) + vtab('SKIP', 'SKIP', vc.SKIP) + vtab('watch', 'WATCHLIST', vc.watch) + '</div>' +
'<div id="pinStrip"></div>' +
'<div id="tableWrap"></div>' + footerHtml();
app.setAttribute('aria-busy', 'false');

document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; renderRows(); });
document.getElementById('cat').addEventListener('change', function (e) { state.cat = e.target.value; renderRows(); });
document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; renderRows(); });
app.querySelectorAll('button[data-vtab]').forEach(function (b) {
b.addEventListener('click', function () {
state.verdict = b.getAttribute('data-vtab');
app.querySelectorAll('button[data-vtab]').forEach(function (x) {
x.classList.toggle('active', x.getAttribute('data-vtab') === state.verdict);
});
renderRows();
});
});
renderPins();
renderRows();
}

function renderPins() {
var el = document.getElementById('pinStrip');
if (!el) return;
if (pins.length === 0) { el.innerHTML = ''; return; }
var chips = pins.map(function (slug) {
var r = bySlug[slug];
if (!r) return '';
return '<span class="pinchip"><a href="#/p/' + esc(r.slug) + '">' + esc(r.name) + '</a>' +
'<span class="pinmeta">#' + r.rank + ' &middot; ' + fmtUsd(r.implied_value_usd) + '</span>' +
'<button class="unpin" data-unpin="' + esc(r.slug) + '" title="Unpin">&times;</button></span>';
}).join('');
el.innerHTML = '<div class="pinstrip"><span class="pinlabel">PINNED ' + pins.length + '/' + PIN_MAX + '</span>' + chips +
'<a class="pincompare" href="#/compare">Compare pinned &rarr;</a></div>';
el.querySelectorAll('button[data-unpin]').forEach(function (b) {
b.addEventListener('click', function () {
togglePin(b.getAttribute('data-unpin'));
renderPins();
renderRows();
});
});
}

function integrityHtml() {
var byRank = ROWS.slice().sort(function (a, b) { return a.rank - b.rank; });
var ok = byRank.length === ROWS.length;
var total = 0;
byRank.forEach(function (r, i) {
if (r.rank !== i + 1) ok = false;
if (i > 0 && r.implied_value_usd > byRank[i - 1].implied_value_usd) ok = false;
total += r.implied_value_usd;
});
if (total !== DATA.totals.total_implied_usd) ok = false;
var wl = byRank.filter(function (r) { return r.watchlist; }).length;
return '<div class="integrity">' + (ok ? '&#10003;' : 'CHECK FAILED') + ' this table = board.json &middot; ' + byRank.length +
' rows &middot; ranks 1&ndash;' + byRank.length + ' in order &middot; values never rise &middot; total implied ' +
fmtFull(total) + ' = ' + fmtFull(DATA.totals.total_implied_usd) + ' &middot; watchlist ' + wl + ' of ' + DATA.totals.watchlist_size + '</div>';
}

function renderRows() {
var wrap = document.getElementById('tableWrap');
var count = document.getElementById('count');
if (!wrap) return;
var list = sorted(filtered());
count.textContent = 'SHOWING ' + list.length + ' OF ' + ROWS.length;
if (list.length === 0) {
wrap.innerHTML = '<div class="empty">No protocols match this filter. Loosen the search or clear a filter.</div>';
return;
}
wrap.innerHTML = '<table class="board"><thead><tr>' +
thHtml('RANK', 'rank') + '<th>PROTOCOL</th><th>CATEGORY</th>' +
thHtml('TVL', 'tvl', 'n') + thHtml('7D %', 'change', 'n') +
thHtml('ODDS', 'odds', 'n') + thHtml('IF LAUNCHED', 'lv', 'n') +
thHtml('IMPLIED VALUE', 'implied', 'n') + '<th>VERDICT &middot; NET</th>' +
thHtml('NET/H', 'nph', 'n') + '<th></th></tr></thead><tbody>' +
list.map(rowHtml).join('') + '</tbody></table>' + integrityHtml();
wrap.querySelectorAll('th[data-sort]').forEach(function (th) {
th.addEventListener('click', function () {
var k = th.getAttribute('data-sort');
if (state.sort === k) state.dir = -state.dir;
else { state.sort = k; state.dir = k === 'rank' ? 1 : -1; }
renderBoard();
var q = document.getElementById('q');
if (q) q.focus();
});
});
wrap.querySelectorAll('button[data-pin]').forEach(function (b) {
b.addEventListener('click', function (e) {
e.stopPropagation();
togglePin(b.getAttribute('data-pin'));
renderPins();
renderRows();
});
});
wrap.querySelectorAll('tr[data-slug]').forEach(function (tr) {
tr.addEventListener('click', function () { location.hash = '#/p/' + tr.getAttribute('data-slug'); });
});
}

// Compare: pinned shortlist side by side, or the top 3.
function renderCompare() {
var pinned = pins.map(function (s) { return bySlug[s]; }).filter(Boolean);
var list, note;
if (pinned.length >= 2) {
list = pinned.slice(0, 4);
note = pinned.length > 4
? 'Comparing the first 4 of your ' + pinned.length + ' pinned protocols. Unpin one to swap another in.'
: 'Comparing your ' + pinned.length + ' pinned protocols. Pin more from the board (up to ' + PIN_MAX + ') — the first four are compared here.';
} else {
list = ROWS.slice().sort(function (a, b) { return a.rank - b.rank; }).slice(0, 3);
note = 'Fewer than two protocols are pinned, so this is the default comparison: the top 3 by implied value. ' +
'Pin protocols from the board (PIN button on each row) to compare them here instead. ' +
'Suggested pins: ' + list.map(function (r) { return esc(r.name); }).join(', ') + '.';
}
var specs = [
{ label: 'RANK', fmt: function (r) { return '#' + r.rank; }, num: function (r) { return r.rank; }, best: 'min' },
{ label: 'CATEGORY', fmt: function (r) { return esc(catOf(r)); } },
{ label: 'CHAINS', fmt: function (r) { return r.chains.length + ' &middot; ' + esc(r.chains.join(', ') || '—'); }, num: function (r) { return r.chains.length; }, best: 'max' },
{ label: 'TVL', fmt: function (r) { return fmtUsd(r.tvl_usd); }, num: function (r) { return r.tvl_usd; }, best: 'max' },
{ label: '7D CHANGE', fmt: function (r) { return pill(r.change_7d); }, num: function (r) { return r.change_7d; }, best: 'max' },
{ label: 'AGE, NO TOKEN', fmt: function (r) { return r.age_years.toFixed(1) + ' yrs'; }, num: function (r) { return r.age_years; }, best: 'max' },
{ label: 'LAUNCH ODDS', fmt: function (r) { return fmtOdds(r.odds); }, num: function (r) { return r.odds; }, best: 'max' },
{ label: 'LAUNCH VALUE (IF IT LAUNCHES)', fmt: function (r) { return fmtFull(r.launch_value_usd); }, num: function (r) { return r.launch_value_usd; }, best: 'max' },
{ label: 'IMPLIED VALUE', fmt: function (r) { return fmtFull(r.implied_value_usd); }, num: function (r) { return r.implied_value_usd; }, best: 'max', hero: true },
{ label: 'VALUE RANGE (P25–P75)', fmt: function (r) { return fmtUsd(r.range_lo) + ' – ' + fmtUsd(r.range_hi); } },
{ label: 'VERDICT', fmt: function (r) { return vchip(r.verdict); } },
{ label: 'NET / HOUR', fmt: function (r) { return fmtSigned(r.net_per_hour) + '/h'; }, num: function (r) { return r.net_per_hour; }, best: 'max' },
{ label: 'FARM SETUP', fmt: function (r) { return fmtUsd(r.est_setup_usd); }, num: function (r) { return r.est_setup_usd; }, best: 'min' },
{ label: 'WEEKLY TIME', fmt: function (r) { return r.est_weekly_min + ' min'; }, num: function (r) { return r.est_weekly_min; }, best: 'min' },
{ label: 'FIRST FARM STEP', fmt: function (r) { return esc(r.farm_steps[0] || ''); }, steprow: true }
];
var head = '<tr><th class="lab">PROTOCOL</th>' + list.map(function (r) {
return '<th><a href="#/p/' + esc(r.slug) + '">' + esc(r.name) + '</a>' +
(r.watchlist ? '<span class="wtag">WATCHLIST</span>' : '') +
'<span class="sl">' + esc(r.slug) + '</span></th>';
}).join('') + '</tr>';
var body = specs.map(function (sp) {
var bestVal = null;
if (sp.best) {
list.forEach(function (r) {
var v = sp.num(r);
if (v === null || v === undefined) return;
if (bestVal === null || (sp.best === 'max' ? v > bestVal : v < bestVal)) bestVal = v;
});
}
var cells = list.map(function (r) {
var isBest = sp.best && bestVal !== null && sp.num(r) === bestVal;
return '<td' + (isBest ? ' class="best"' : '') + '>' + sp.fmt(r) + '</td>';
}).join('');
return '<tr' + (sp.hero ? ' class="hero"' : '') + (sp.steprow ? ' class="steprow"' : '') + '><td class="lab">' + sp.label + '</td>' + cells + '</tr>';
}).join('');
app.innerHTML = headerHtml() + tabsHtml('compare') +
'<section class="panel"><h3>COMPARE</h3><p class="note">' + note + '</p>' +
'<div class="scrollx"><table class="compare"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
'<p class="note">Best figures are marked in green: highest for value, odds, TVL and net per hour; lowest for rank, setup cost and weekly time.</p></section>' +
footerHtml();
app.setAttribute('aria-busy', 'false');
window.scrollTo(0, 0);
}

// Sandbox.
function sandboxRows() {
return ROWS.map(function (r) {
var lv = r.curve_usd * (M.use_premium ? r.premium : 1) * Math.pow(r.momentum, sb.gw) * sb.scale;
var v = lv * Math.pow(r.odds, sb.ow);
return { r: r, v: v };
}).sort(function (a, b) { return b.v - a.v || a.r.rank - b.r.rank; });
}

function renderSandboxTable() {
var wrap = document.getElementById('sbTable');
if (!wrap) return;
var top = sandboxRows().slice(0, 20);
wrap.innerHTML = '<table class="board static"><thead><tr><th>NEW RANK</th><th>PROTOCOL</th>' +
'<th class="n">WHAT-IF IMPLIED</th><th class="n">OFFICIAL IMPLIED</th><th class="n">RANK CHANGE</th></tr></thead><tbody>' +
top.map(function (e, i) {
var delta = e.r.rank - (i + 1);
var change = delta > 0 ? '<span class="chg-up">&#9650; ' + delta + '</span>'
: delta < 0 ? '<span class="chg-dn">&#9660; ' + (-delta) + '</span>' : '<span class="mut">&mdash;</span>';
return '<tr><td class="rank">' + (i + 1 <= 3 ? '<span class="rankchip">' + (i + 1) + '</span>' : String(i + 1)) + '</td>' +
'<td class="proto"><span class="nm">' + esc(e.r.name) + '</span><span class="sl">' + esc(e.r.slug) + ' &middot; official rank #' + e.r.rank + '</span></td>' +
'<td class="n imp">' + fmtFull(e.v) + '</td>' +
'<td class="n">' + fmtFull(e.r.implied_value_usd) + '</td>' +
'<td class="n">' + change + '</td></tr>';
}).join('') + '</tbody></table>';
}

function renderSandbox() {
app.innerHTML = headerHtml() + tabsHtml('sandbox') +
'<section class="panel"><h3>WHAT-IF MODEL</h3>' +
'<p class="note">The published model with its knobs exposed. The value scale multiplies every launch value at once; ' +
'the momentum weight raises each momentum factor to that power — its published weight is ' + (M.use_momentum ? '1, as shipped' : '0, because the ladder dropped momentum; raising it re-admits the term here only') +
'; the odds weight raises launch odds to that power — 1 is as published, 0 treats every launch as certain.</p>' +
'<div class="slider-row"><label for="sbScale">VALUE SCALE</label>' +
'<input type="range" id="sbScale" min="0.5" max="2" step="0.05" value="' + sb.scale + '"><span class="sbval" id="sbScaleVal"></span></div>' +
'<div class="slider-row"><label for="sbGw">MOMENTUM WEIGHT' + (M.use_momentum ? '' : ' — DROPPED BY THE LADDER') + '</label>' +
'<input type="range" id="sbGw" min="0" max="2" step="0.1" value="' + sb.gw + '"><span class="sbval" id="sbGwVal"></span></div>' +
'<div class="slider-row"><label for="sbAw">ODDS WEIGHT</label>' +
'<input type="range" id="sbAw" min="0" max="2" step="0.1" value="' + sb.ow + '"><span class="sbval" id="sbAwVal"></span></div>' +
'<div class="slider-row"><span class="slider-spacer"></span><button class="pinbtn" id="sbReset">RESET TO THE PUBLISHED MODEL</button></div>' +
'<p class="note">At the default settings this reproduces the official board exactly.</p>' +
'<div id="sbTable"></div></section>' + footerHtml();
app.setAttribute('aria-busy', 'false');
function syncLabels() {
document.getElementById('sbScaleVal').textContent = sb.scale.toFixed(2) + 'x';
document.getElementById('sbGwVal').textContent = sb.gw.toFixed(1);
document.getElementById('sbAwVal').textContent = sb.ow.toFixed(1);
}
function bind(id, key) {
document.getElementById(id).addEventListener('input', function (e) {
sb[key] = parseFloat(e.target.value);
syncLabels();
renderSandboxTable();
});
}
bind('sbScale', 'scale');
bind('sbGw', 'gw');
bind('sbAw', 'ow');
document.getElementById('sbReset').addEventListener('click', function () {
sb.scale = 1; sb.gw = M.use_momentum ? 1 : 0; sb.ow = 1;
document.getElementById('sbScale').value = '1';
document.getElementById('sbGw').value = String(sb.gw);
document.getElementById('sbAw').value = '1';
syncLabels();
renderSandboxTable();
});
syncLabels();
renderSandboxTable();
window.scrollTo(0, 0);
}

// Tokenized: the calibration universe in full; the comps subset is what the curve is fitted to.
function tokSorted() {
var k = tokState.sort, d = tokState.dir;
return TOK.slice().sort(function (a, b) {
var va = a[k], vb = b[k];
if (va === null && vb === null) return b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1);
if (va === null) return 1;
if (vb === null) return -1;
var diff = va - vb;
if (diff !== 0) return diff * d;
return b.tvl_usd - a.tvl_usd;
});
}

function renderTokRows() {
var wrap = document.getElementById('tokWrap');
if (!wrap) return;
function th(label, key) {
var dir = tokState.sort === key ? ' <span class="dir">' + (tokState.dir === 1 ? '&#9650;' : '&#9660;') + '</span>' : '';
return '<th class="sortable n" data-toksort="' + key + '">' + label + dir + '</th>';
}
wrap.innerHTML = '<table class="board static"><thead><tr><th>PROTOCOL</th><th>CATEGORY</th>' +
th('TVL', 'tvl_usd') + th('MARKET CAP', 'mcap_usd') + th('MCAP / TVL', 'ratio') + '</tr></thead><tbody>' +
tokSorted().map(function (t) {
return '<tr><td class="proto"><span class="nm">' + esc(t.name) + '</span>' +
(t.symbol ? '<span class="sym">' + esc(t.symbol) + '</span>' : '') +
'<span class="sl">' + esc(t.slug) + '</span></td>' +
'<td class="cat">' + esc(t.category === null ? 'Uncategorized' : t.category) + '</td>' +
'<td class="n">' + fmtUsd(t.tvl_usd) + '</td>' +
'<td class="n">' + (t.mcap_usd === null ? '<span class="mut">not recorded</span>' : fmtFull(t.mcap_usd)) + '</td>' +
'<td class="n imp">' + (t.ratio === null ? '<span class="mut">&mdash;</span>' : t.ratio.toFixed(3) + 'x') + '</td></tr>';
}).join('') + '</tbody></table>';
wrap.querySelectorAll('th[data-toksort]').forEach(function (thEl) {
thEl.addEventListener('click', function () {
var k = thEl.getAttribute('data-toksort');
if (tokState.sort === k) tokState.dir = -tokState.dir;
else { tokState.sort = k; tokState.dir = -1; }
renderTokRows();
});
});
}

function renderTokenized() {
var withRatio = TOK.filter(function (t) { return t.ratio !== null; }).length;
app.innerHTML = headerHtml() + tabsHtml('tokenized') +
'<section class="panel"><h3>ALREADY TOKENIZED — THE CALIBRATION UNIVERSE</h3>' +
'<p class="note">These ' + TOK.length + ' protocols already record a token, so none is a launch candidate. ' +
'Of the ' + withRatio + ' with a recorded market cap, ' + M.comp_count + ' pass the candidates\' stand-alone screen — those comps are what the curve is fitted to; ' +
'the other ' + (withRatio - M.comp_count) + ' are products of other tokens, screened out of the calibration too. ' +
'The remaining ' + (TOK.length - withRatio) + ' record no market cap.</p>' +
'<div id="tokWrap"></div></section>' + footerHtml();
app.setAttribute('aria-busy', 'false');
renderTokRows();
window.scrollTo(0, 0);
}

// Method charts: inline SVG from window.RADAR — scatter of every board row, histogram of residuals.
function scatterSvg() {
var W = 620, H = 176, L = 66, R = 10, T = 10, B = 24;
var iw = W - L - R, ih = H - T - B;
var loT = Infinity, hiT = -Infinity, loI = Infinity, hiI = -Infinity;
ROWS.forEach(function (r) {
var lt = Math.log10(Math.max(r.tvl_usd, 1)), li = Math.log10(Math.max(r.implied_value_usd, 1));
if (lt < loT) loT = lt; if (lt > hiT) hiT = lt;
if (li < loI) loI = li; if (li > hiI) hiI = li;
});
loT = Math.floor(loT); hiT = Math.ceil(hiT); loI = Math.floor(loI); hiI = Math.ceil(hiI);
function X(v) { return L + (Math.log10(Math.max(v, 1)) - loT) / (hiT - loT) * iw; }
function Y(v) { return T + ih - (Math.log10(Math.max(v, 1)) - loI) / (hiI - loI) * ih; }
var s = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Scatter plot of TVL against implied value for every board row">';
s += '<rect class="frame" x="' + L + '" y="' + T + '" width="' + iw + '" height="' + ih + '"/>';
for (var e = loT; e <= hiT; e++) {
s += '<text class="lab" x="' + X(Math.pow(10, e)).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + fmtUsd(Math.pow(10, e)) + '</text>';
}
for (var f = loI; f <= hiI; f++) {
s += '<text class="lab" x="' + (L - 6) + '" y="' + (Y(Math.pow(10, f)) + 3).toFixed(1) + '" text-anchor="end">' + fmtUsd(Math.pow(10, f)) + '</text>';
}
s += ROWS.map(function (r) {
return '<circle class="dot' + (r.watchlist ? ' wl' : '') + '" cx="' + X(r.tvl_usd).toFixed(1) + '" cy="' + Y(r.implied_value_usd).toFixed(1) + '" r="2.6"/>';
}).join('');
return s + '</svg>';
}

function histSvg() {
var buckets = [
{ lo: -Infinity, hi: -1, label: '<-1' }, { lo: -1, hi: -0.5, label: '-1 to -0.5' },
{ lo: -0.5, hi: 0, label: '-0.5 to 0' }, { lo: 0, hi: 0.5, label: '0 to 0.5' },
{ lo: 0.5, hi: 1, label: '0.5 to 1' }, { lo: 1, hi: Infinity, label: '1+' }
];
var counts = buckets.map(function (b) {
return COMPS.filter(function (c) { return c.residual >= b.lo && c.residual < b.hi; }).length;
});
var max = Math.max.apply(null, counts.concat([1]));
var W = 620, H = 172, L = 10, R = 10, T = 22, B = 20;
var iw = W - L - R, ih = H - T - B;
var bw = iw / buckets.length;
var zeroX = (L + 3 * bw).toFixed(1);
var s = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Histogram of the comps residuals">';
buckets.forEach(function (b, i) {
var h = counts[i] / max * ih;
var x = L + i * bw + 5, w = bw - 10, y = T + ih - h;
var cx = (L + i * bw + bw / 2).toFixed(1);
s += '<rect class="bar" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h.toFixed(1) + '"/>';
s += '<text class="lab" x="' + cx + '" y="' + (y - 4).toFixed(1) + '" text-anchor="middle">' + counts[i] + '</text>';
s += '<text class="lab" x="' + cx + '" y="' + (H - 5) + '" text-anchor="middle">' + b.label + '</text>';
});
s += '<line class="medline" x1="' + zeroX + '" y1="14" x2="' + zeroX + '" y2="' + (T + ih).toFixed(1) + '"/>';
s += '<text class="med" x="' + zeroX + '" y="10" text-anchor="middle">NO MISS (0)</text>';
return s + '</svg>';
}

// Method.
function renderMethod() {
var t = DATA.totals;
var prem = termStatus('Category premium');
var mom = termStatus('Momentum');
function termRow(x) {
return '<tr><td class="cat">' + esc(x.name) + '</td><td>' + x.loo_with.toFixed(2) + 'x</td><td>' + x.loo_without.toFixed(2) +
'x</td><td>' + x.ts_with.toFixed(2) + 'x</td><td>' + x.ts_without.toFixed(2) + 'x</td><td>' +
(x.kept ? 'KEPT' : 'DROPPED') + '</td></tr>';
}
var vc = verdictCounts();
app.innerHTML = headerHtml() + tabsHtml('method') +
'<section class="panel"><h3>THE SCREEN</h3>' +
'<p class="funnel">' + t.scanned + ' scanned &middot; ' + t.tokenized + ' already record a token &middot; ' + t.pre_token +
' record none &middot; ' + t.excluded_not_launch + ' wrapped, staked or bridged products excluded &middot; ' +
t.eligible + ' launch candidates, all ranked &middot; ' + M.comp_count + ' stand-alone traded tokens calibrate the curve.</p>' +
'<p class="note">A protocol records no token when its snapshot entry carries neither a CoinGecko id nor a symbol. That alone is not enough: ' +
'a wrapped, staked or bridged product of a token that already trades is not a launch candidate — the token it tracks already exists, so there is no launch to find. ' +
'Non-watchlist protocols are screened out on the snapshot\'s own fields, mirroring the rule the house documented for its watchlist: bridge, liquid staking, ' +
'liquid restaking, restaked BTC and exchange categories; names ending in a version marker; names carrying the whole word wrapped, staked or staking; ' +
'and names that begin with an exchange (Binance, Coinbase, Bybit, Kraken, Bitget, OKX, Bitfinex, Gemini). Watchlist members are always ranked: the house vetted them when the list was made. ' +
'The calibration set is screened the same way: of the ' + M.priced_tokenized + ' tokenized protocols with a recorded market cap, ' + M.comp_count +
' stand-alone traded tokens remain as comps.</p></section>' +
'<section class="panel"><h3>THE FIT</h3>' +
'<div class="formula-box">' + esc(M.formula) + '</div>' +
'<div class="defs">' +
'<div class="def"><b>Power-law curve</b><span>Least squares in log10 space over the ' + M.comp_count + ' comps: log10(market cap) = ' + M.alpha.toFixed(4) + ' + ' + M.beta.toFixed(4) + ' &times; log10(TVL). A beta under 1 means larger protocols price at fewer dollars of cap per dollar of TVL.</span></div>' +
'<div class="def"><b>Category premium</b><span>Per category, the median of actual/curve over its comps, shrunk toward 1 as premium^(n/(n+4)). Status: ' + (prem && prem.kept ? 'KEPT — it cut the combined blind miss by 1%+ at its ladder step (see VALIDATION).' : 'DROPPED — it did not cut the combined blind miss by 1% at its ladder step (see VALIDATION); the shipped model applies no premium.') + '</span></div>' +
'<div class="def"><b>Momentum</b><span>The 7-day TVL change carried forward one week, capped at &plusmn;20%: factor 1 + clamp(change, &minus;20, +20)/100. Status: ' + (mom && mom.kept ? 'KEPT — it cut the combined blind miss by 1%+ at its ladder step (see VALIDATION).' : 'DROPPED — it did not cut the combined blind miss by 1% at its ladder step; the shipped model applies no momentum. It survives only as a sandbox knob, at weight 0.') + '</span></div>' +
'<div class="def"><b>Launch odds</b><span>F(x) is the share of protocols at least x years old that already record a token, on age bands 0, 0.5, 1, 1.5, 2, 3, 4 and 6 years. odds = (F(age + 2) &minus; F(age)) / max(1 &minus; F(age), 0.05), clamped to 2%&ndash;95%: the share of peers that launch within 24 months of this age, among those that had not launched by it. The curve is the candidate\'s category\'s own when the category has 15+ protocols at least as old as each needed point (age and age + 2); otherwise the global curve.</span></div>' +
'<div class="def"><b>Range</b><span>Each row\'s P25&ndash;P75 is its launch value scaled by the shipped model\'s residual quartiles on the comps: 10^(' + M.residual_q25.toFixed(3) + ') to 10^(' + M.residual_q75.toFixed(3) + '). Measured, not chosen.</span></div>' +
'</div>' +
'<p class="note">Rank is by implied value alone (ties: TVL, then slug), so the board is reproducible byte for byte from the snapshot. ' +
'Honesty note on the odds: a single snapshot cannot observe launch dates; age stands in for time at risk. The odds are a base-rate estimate from this snapshot\'s record, not a forecast.</p></section>' +
'<section class="panel"><h3>VALIDATION — EVERY TERM TESTED BLIND, TWICE</h3>' +
'<table class="mult-table full"><tr><th>TEST</th><th>FULL MODEL</th><th>SHIPPED MODEL</th><th>FLAT BASELINE</th></tr>' +
'<tr><td class="cat">Leave-one-out median fold (each comp predicted from the other ' + (M.comp_count - 1) + ')</td><td>' + V.loo_full.toFixed(2) + 'x</td><td>' + V.loo_shipped.toFixed(2) + 'x</td><td>' + V.loo_flat.toFixed(2) + 'x</td></tr>' +
'<tr><td class="cat">Time split median fold (fit the oldest half of the ' + V.ts_dated + ' dated comps, test the newest half)</td><td>' + V.ts_full.toFixed(2) + 'x</td><td>' + V.ts_shipped.toFixed(2) + 'x</td><td>' + V.ts_flat.toFixed(2) + 'x</td></tr></table>' +
'<p class="note">The flat baseline prices every comp at the global median mcap/TVL multiple — this board\'s previous model. A fold of 3x means the typical prediction is within a factor of three of the actual cap.</p>' +
'<table class="mult-table full"><tr><th>TERM (LADDER ORDER)</th><th>LOO WITH</th><th>LOO WITHOUT</th><th>TIME SPLIT WITH</th><th>TIME SPLIT WITHOUT</th><th>VERDICT</th></tr>' +
termRow(mom) + termRow(prem) + '</table>' +
'<p class="note">Terms climb a ladder — curve alone, then momentum, then the category premium. WITH adds the term, WITHOUT is the previous step; a term is kept only when the geometric mean of its two blind misses falls by at least 1%, and the ladder continues from the last kept configuration. The shipped model is the ladder\'s final configuration — the code ships what this table says. ' +
'Range honesty, measured on the shipped model\'s own leave-one-out ranges: ' + V.coverage_50.toFixed(1) + '% of comps\' actual caps fell inside their P25&ndash;P75 range (stated 50%), and ' +
V.coverage_80.toFixed(1) + '% inside their P10&ndash;P90 range (stated 80%).</p></section>' +
'<section class="panel"><h3>THE EVIDENCE IN PICTURES</h3>' +
'<div class="chart-title">Every candidate: TVL vs implied value</div>' + scatterSvg() +
'<p class="note">One dot per board row (' + ROWS.length + '), amber for the ' + t.watchlist_size + ' watchlist protocols. Both axes are log scale: ' +
'a candidate\'s height above the curve band is its launch odds at work — the same launch value prices lower where fewer of its peers ever launched.</p>' +
'<div class="chart-title">Where the curve misses: the ' + M.comp_count + ' comps\' residuals</div>' + histSvg() +
'<p class="note">Each comp\'s residual, log10(actual cap / curve prediction), under the shipped model. The spread of this distribution — not a chosen confidence figure — ' +
'is what sets every row\'s P25&ndash;P75 range.</p></section>' +
'<section class="panel"><h3>FARM VERDICTS</h3>' +
'<p class="note">Every row carries a verdict computed from its own farm plan. Deposit: the smallest size that clears $25/h, from the ladder $1,000 / $2,500 / $5,000 / $10,000 / $25,000 — cap $25,000 and 0.5% of TVL, rounding down to the ladder; if none clears it, the size with the best net per hour. Every step, budget line and panel uses that chosen deposit. ' +
'Expected drop = 7.5% &times; implied value &times; deposit / TVL (the pool assumption: TOKENOMICS, below). ' +
'Fees are the plan\'s own gas total. The capital charge is 2% a year on the deposit over the hold (an assumption); the benchmark is the same deposit in T-bills at 4% a year (an assumption). ' +
'Net = expected drop &minus; fees &minus; capital charge, divided by the plan\'s total time for net per hour. FARM at $25 an hour or better; MARGINAL when the net is positive; SKIP otherwise. ' +
'On this snapshot: FARM ' + vc.FARM + ' &middot; MARGINAL ' + vc.MARGINAL + ' &middot; SKIP ' + vc.SKIP + ' — the formula\'s output, not a quota.</p></section>' +
'<section class="panel"><h3>TOKENOMICS</h3>' +
'<p class="note">Every detail page also states its launch as token economics — implied FDV at launch, the drop pool, the share of the pool a deposit buys, the break-even capture — ' +
'computed from the same fields as its verdict panel; there is no second set of numbers. The one assumption is the pool: 7.5% of launch value reserved for the community drop. ' +
'It enters in exactly the two places the tokenomics view shows: the verdicts (expected drop = pool &times; odds &times; deposit / TVL) and the per-row tokenomics. ' +
'The 7.5% is an <b>assumption</b>, not snapshot data — no candidate records a token, let alone a supply schedule — and every expected drop scales in proportion to it: ' +
'each detail page shows its drop at 5% and 10% pools beside the assumed 7.5%. Board-wide, the expected pool totals 7.5% of total implied value (the Board tab states it).</p></section>' +
'<section class="panel"><h3>FARM PLANS</h3>' +
'<p class="note">Every row carries a seven-step, day-stamped farm plan from its category\'s playbook and its own figures: Day 0 wallet setup; Day 1 the core action; ' +
'a weekly routine with minutes stated and a momentum line from the sign of its own 7-day change; a week-3 hold-discipline step; a records step, logging every action with date, ' +
'transaction count and running cost; an exit step with a numeric trigger — exit if TVL falls under 70% of today\'s figure; and a budget step summing fees ' +
'and capital charge against the expected drop, stating the verdict — the same numbers as the detail page\'s verdict panel. Every step ends with its own $ cost and minutes; ' +
'the hold horizon is tied to listed age.</p></section>' +
footerHtml();
app.setAttribute('aria-busy', 'false');
window.scrollTo(0, 0);
}

function barRow(label, desc, frac, valueText, amber) {
var pct = Math.max(2, Math.min(100, Math.round(frac * 100)));
return '<div class="bar-row"><div class="bl"><b>' + label + '</b>' + desc + '</div>' +
'<div class="bar"><i' + (amber ? ' class="amber"' : '') + ' style="width:' + pct + '%"></i></div>' +
'<div class="bv">' + valueText + '</div></div>';
}

function renderDetail(slug) {
var r = bySlug[slug];
if (!r) {
app.innerHTML = headerHtml() + tabsHtml('board') + '<p class="note">No board row for &ldquo;' + esc(slug) + '&rdquo;. <a href="#/">Back to the board</a></p>';
return;
}
var maxTvl = Math.max.apply(null, ROWS.map(function (x) { return x.tvl_usd; }));
var maxImp = Math.max.apply(null, ROWS.map(function (x) { return x.implied_value_usd; }));
var maxLv = Math.max.apply(null, ROWS.map(function (x) { return x.launch_value_usd; }));
function logFrac(v, max) { return Math.log10(Math.max(v, 1)) / Math.log10(max); }
var premNote = M.use_premium ? 'applied, shrunk toward 1' : 'dropped by the blind-test ladder — not applied';
var momNote = M.use_momentum ? 'applied' : 'dropped by the blind-test ladder — not applied';
var bars =
barRow('TVL', 'the base the curve prices', logFrac(r.tvl_usd, maxTvl), fmtFull(r.tvl_usd), false) +
barRow('Curve value', '10^(' + M.alpha.toFixed(4) + ' + ' + M.beta.toFixed(4) + ' &times; log10 TVL), fitted on the ' + M.comp_count + ' comps', logFrac(r.curve_usd, maxLv), fmtFull(r.curve_usd), false) +
barRow('Category premium', premNote, M.use_premium ? Math.min(1, r.premium / 4) : 0.02, '&times;' + r.premium.toFixed(3), !M.use_premium) +
barRow('Momentum', momNote, M.use_momentum ? (r.momentum - 0.8) / 0.4 : 0.02, '&times;' + r.momentum.toFixed(3), !M.use_momentum) +
barRow('Launch value', 'what the token would price at, if it launches', logFrac(r.launch_value_usd, maxLv), fmtFull(r.launch_value_usd), false) +
barRow('Launch odds', 'from the snapshot\'s own record — the Method tab shows the form', r.odds, fmtOdds(r.odds), false) +
barRow('Implied value', 'launch value &times; launch odds', logFrac(r.implied_value_usd, maxImp), fmtFull(r.implied_value_usd), false);
var arith = 'Implied = curve ' + fmtFull(r.curve_usd) +
(M.use_premium ? ' &times; premium ' + r.premium.toFixed(3) : ' (premium dropped)') +
(M.use_momentum ? ' &times; momentum ' + r.momentum.toFixed(3) : ' (momentum dropped)') +
' &times; odds ' + r.odds.toFixed(3) + ' = ' + fmtFull(r.implied_value_usd) + '.';
// Sensitivity matrix: deposit x0.2 / x1 / x5 against drop share 3.75% / 7.5% / 15%.
var depMults = [0.2, 1, 5];
var shares = [0.0375, 0.075, 0.15];
var matrix = '<table class="matrix"><tr><th>DEPOSIT \\ POOL SHARE</th>' +
shares.map(function (s) { return '<th>' + (s * 100).toFixed(2) + '%</th>'; }).join('') + '</tr>' +
depMults.map(function (dm) {
var dep = r.est_setup_usd * dm;
return '<tr><th>' + fmtFull(dep) + '</th>' + shares.map(function (s) {
var drop = s * r.implied_value_usd * dep / r.tvl_usd;
var net = drop - r.fees_usd - dep * 0.02 * r.hold_weeks / 52;
return '<td>' + fmtSigned(net) + '</td>';
}).join('') + '</tr>';
}).join('') + '</table>';
var near = COMPS.slice().sort(function (a, b) {
return Math.abs(Math.log10(a.tvl_usd / r.tvl_usd)) - Math.abs(Math.log10(b.tvl_usd / r.tvl_usd));
}).slice(0, 5);
var compRows = near.map(function (c) {
return '<tr><td class="proto"><span class="nm">' + esc(c.name) + '</span><span class="sl">' + esc(c.slug) + '</span></td>' +
'<td class="cat">' + esc(c.category === null ? 'Uncategorized' : c.category) + '</td>' +
'<td class="n">' + fmtUsd(c.tvl_usd) + '</td><td class="n">' + fmtFull(c.mcap_usd) + '</td>' +
'<td class="n">' + fmtFull(c.predicted_usd) + '</td><td class="n">' + c.fold.toFixed(2) + 'x</td></tr>';
}).join('');
var steps = r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
// Tokenomics: the verdict's own fields restated as token economics — no second set of numbers.
var tokHtml = '<section class="panel"><h3>TOKENOMICS — THE LAUNCH AS TOKEN ECONOMICS</h3>' +
'<div class="planstrip">' +
cell('pstat', 'IMPLIED FDV AT LAUNCH', fmtFull(r.launch_value_usd)) +
cell('pstat', 'DROP POOL — 7.5% OF FDV *', fmtFull(0.075 * r.launch_value_usd)) +
cell('pstat', 'EXPECTED POOL (&times; ODDS)', fmtFull(0.075 * r.implied_value_usd)) +
cell('pstat', 'POOL SHARE THE DEPOSIT BUYS', fmtShare(r.est_setup_usd / r.tvl_usd)) +
cell('pstat', 'EXPECTED DROP / $1,000', fmtSigned(r.expected_drop_usd * 1000 / r.est_setup_usd)) +
cell('pstat', 'EXPECTED DROP AT THE DEPOSIT', fmtSigned(r.expected_drop_usd)) +
cell('pstat', 'BREAK-EVEN POOL CAPTURE', fmtShare((r.fees_usd + r.capital_charge_usd) / (0.075 * r.implied_value_usd))) +
cell('pstat', 'COST TO COVER (FEES + CHARGE)', fmtSigned(r.fees_usd + r.capital_charge_usd)) +
'</div>' +
'<div class="chart-title">Expected drop at other pool sizes</div>' +
'<div class="planstrip">' +
cell('pstat', 'POOL 5% OF FDV', fmtSigned(r.expected_drop_usd * 2 / 3)) +
cell('pstat', 'POOL 7.5% OF FDV (ASSUMED)', fmtSigned(r.expected_drop_usd)) +
cell('pstat', 'POOL 10% OF FDV', fmtSigned(r.expected_drop_usd * 4 / 3)) +
'</div>' +
'<p class="note">* One assumption, the same one the verdict above already uses: 7.5% of launch FDV is reserved for the community drop, shared pro-rata to TVL. ' +
'No token exists in the snapshot, so this is the model\'s arithmetic, not a published supply schedule. ' +
'Break-even capture: the share of the pool this deposit must win for the expected drop to cover fees + capital charge.</p></section>';
app.innerHTML = headerHtml() + tabsHtml('board') +
'<a class="back" href="#/">&larr; BACK TO THE BOARD</a>' +
'<section class="detail-head"><h2>' + esc(r.name) + (r.watchlist ? '<span class="wtag">WATCHLIST</span>' : '') + '</h2>' +
'<div class="sub">' + esc(r.slug) + ' &middot; rank #' + r.rank + ' of ' + ROWS.length + ' on the board &middot; bootstrap rank range #' +
r.rank_lo + '&ndash;#' + r.rank_hi + ' across 100 seeded refits</div>' +
'<div class="tags"><span class="tag green">' + esc(catOf(r)) + '</span>' +
r.chains.map(function (c) { return '<span class="tag">' + esc(c) + '</span>'; }).join('') + '</div>' +
'<div class="detail-actions">' + pinBtnHtml(r) + '<span class="mut">Pin this protocol to compare it from the Compare tab.</span></div></section>' +
'<div class="stats">' +
cell('stat big', 'IMPLIED VALUE', fmtFull(r.implied_value_usd)) +
cell('stat', 'LAUNCH VALUE (IF IT LAUNCHES)', fmtFull(r.launch_value_usd)) +
cell('stat', 'LAUNCH ODDS', fmtOdds(r.odds)) +
cell('stat', 'VALUE RANGE P25&ndash;P75', fmtUsd(r.range_lo) + ' &ndash; ' + fmtUsd(r.range_hi)) +
cell('stat', 'TVL', fmtUsd(r.tvl_usd)) +
cell('stat', '7D CHANGE', fmtPct(r.change_7d) || 'n/a') +
cell('stat', 'AGE, NO TOKEN', r.age_years.toFixed(1) + ' yrs') +
'</div>' +
'<section class="panel"><h3>WHY THIS VALUE — THE BUILD-UP</h3>' + bars +
'<p class="note">' + arith + '</p></section>' +
'<section class="panel"><h3>FARM VERDICT — ' + r.verdict + '</h3>' +
'<div class="planstrip">' +
cell('pstat', 'VERDICT', vchip(r.verdict)) +
cell('pstat', 'DEPOSIT (CHOSEN SIZE)', fmtFull(r.est_setup_usd)) +
cell('pstat', 'EXPECTED DROP *', fmtSigned(r.expected_drop_usd)) +
cell('pstat', 'FEES (PLAN TOTAL)', fmtSigned(r.fees_usd)) +
cell('pstat', 'CAPITAL CHARGE (2%/YR)', fmtSigned(r.capital_charge_usd)) +
cell('pstat', 'T-BILL BENCHMARK (4%/YR)', fmtSigned(r.t_bills_usd)) +
cell('pstat', 'NET', fmtSigned(r.net_usd)) +
cell('pstat', 'NET / HOUR', fmtSigned(r.net_per_hour) + '/h') +
'</div>' +
'<div class="chart-title">Net under other assumptions — deposit against launch-pool share</div>' + matrix +
'<p class="note">Deposit: smallest size that clears $25/h, cap $25,000 and 0.5% of TVL (ladder rule, Method tab); if none clears it, the size with the best net per hour. ' +
'* Expected drop: the labelled 7.5% launch-pool assumption, pro-rata to TVL — restated as tokenomics below. ' +
'Fees are this plan\'s own gas total; the charge and T-bill benchmark are assumptions at the stated rates.</p></section>' +
tokHtml +
'<section class="panel"><h3>NEAREST STAND-ALONE COMPS — BY TVL</h3>' +
'<table class="board static"><thead><tr><th>COMP</th><th>CATEGORY</th><th class="n">TVL</th><th class="n">ACTUAL CAP</th><th class="n">CURVE PREDICTION</th><th class="n">MISS</th></tr></thead><tbody>' +
compRows + '</tbody></table>' +
'<p class="note">The five stand-alone traded tokens closest to this protocol in TVL — the fitted curve\'s own record at this size, misses included.</p></section>' +
'<section class="panel"><h3>FARM PLAN &mdash; DEPOSIT ' + fmtFull(r.est_setup_usd) + ', THEN ' + r.est_weekly_min + ' MIN/WK</h3>' +
'<div class="planstrip">' +
cell('pstat', 'DEPOSIT', fmtFull(r.est_setup_usd)) +
cell('pstat', 'WEEKLY TIME', r.est_weekly_min + ' min') +
cell('pstat', 'HOLD HORIZON', r.hold_weeks + ' weeks') +
cell('pstat', 'TOTAL TIME', r.total_hours + ' h') +
cell('pstat', 'PLAN STEPS', r.farm_steps.length) +
'</div>' +
'<ol class="steps">' + steps + '</ol>' +
'<p class="note">' + esc(r.name) + ' records no token in this snapshot (no CoinGecko id and no symbol in its DefiLlama record). That is the snapshot\'s record, not proof that no token exists.</p></section>' +
footerHtml();
app.setAttribute('aria-busy', 'false');
app.querySelectorAll('button[data-pin]').forEach(function (b) {
b.addEventListener('click', function () {
togglePin(b.getAttribute('data-pin'));
renderDetail(slug);
});
});
window.scrollTo(0, 0);
}

function route() {
var h = location.hash || '#/';
if (h.indexOf('#/p/') === 0) {
renderDetail(decodeURIComponent(h.slice(4)));
return;
}
if (h.indexOf('#/compare') === 0) { renderCompare(); return; }
if (h.indexOf('#/sandbox') === 0) { renderSandbox(); return; }
if (h.indexOf('#/tokenized') === 0) { renderTokenized(); return; }
if (h.indexOf('#/method') === 0) { renderMethod(); return; }
var qi = h.indexOf('?');
state.verdict = 'all';
if (qi >= 0) {
var params = new URLSearchParams(h.slice(qi + 1));
state.q = params.get('q') || '';
state.cat = params.get('cat') || 'all';
state.chain = params.get('chain') || 'all';
if (params.get('watch') === '1') state.verdict = 'watch';
}
renderBoard();
}

window.addEventListener('hashchange', route);
route();
})();
