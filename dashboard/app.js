// Launch Radar dashboard. Reads window.RADAR (written beside dashboard/ by main.ts) and renders
// five tabs — the ranked board, a compare view, a what-if sandbox, the tokenized evidence table
// and the full method — plus one detail page per protocol. No network, no framework: every byte
// on screen comes from data.js, and the arithmetic it shows is the model's own.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;
  var ROWS = DATA.rows;
  var TOK = DATA.tokenized_rows || [];
  var bySlug = {};
  ROWS.forEach(function (r) { bySlug[r.slug] = r; });

  var state = { q: '', cat: 'all', chain: 'all', watch: false, sort: 'rank', dir: 1 };
  var sb = { scale: 1, gw: 1, aw: 1 };
  var tokState = { sort: 'tvl_usd', dir: -1 };

  // Pins: a working shortlist the reader builds from the board. Persisted in localStorage when
  // the browser allows it, held in memory otherwise; capped at 8, and never written by the page
  // itself — the defaults the compare tab shows are display only, not pins.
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
  function fmtPct(n) {
    if (n === null || n === undefined) return null;
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtMult(n) { return n.toFixed(3) + 'x'; }
  function catOf(r) { return r.category === null ? 'Uncategorized' : r.category; }
  function catEntryOf(r) {
    var found = null;
    DATA.model.categories.forEach(function (c) { if (c.category === catOf(r)) found = c; });
    return found;
  }
  function multBasis(r) {
    var e = catEntryOf(r);
    return e && !e.fallback ? 'category median' : 'global median';
  }

  function headerHtml() {
    var t = DATA.totals;
    return '<header class="top"><div class="brand"><span class="mark">&#9650;</span>' +
      '<h1>LAUNCH <span class="thin">RADAR</span></h1>' +
      '<span class="tagline">Pre-token protocols ranked by implied value</span>' +
      '<span class="asof">SNAPSHOT AS OF ' + esc(DATA.as_of) + '</span></div>' +
      '<div class="chips">' +
      '<span class="chip">SCANNED<b>' + t.scanned + '</b></span>' +
      '<span class="chip">RECORD A TOKEN<b>' + t.tokenized + '</b></span>' +
      '<span class="chip">RECORD NO TOKEN<b>' + t.pre_token + '</b></span>' +
      '<span class="chip warn">NOT LAUNCHES<b>' + t.excluded_not_launch + '</b></span>' +
      '<span class="chip">CANDIDATES<b>' + t.eligible + '</b></span>' +
      '<span class="chip hot">BOARD<b>' + t.board_size + '</b></span>' +
      '<span class="chip warn">WATCHLIST<b>' + t.watchlist_covered + '/' + t.watchlist_size + '</b></span>' +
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

  function modelHtml() {
    var m = DATA.model;
    var t = DATA.totals;
    var bySamples = m.categories.slice().sort(function (a, b) { return b.samples - a.samples; });
    var top = bySamples.slice(0, 5);
    var rowsHtml = top.map(function (c) {
      var fb = c.fallback;
      return '<tr' + (fb ? ' class="fb"' : '') + '><td class="cat">' + esc(c.category) + '</td><td>' +
        (fb ? 'global' : c.samples) + '</td><td>' + fmtMult(c.multiple) + '</td></tr>';
    }).join('');
    var rest = m.categories.length - top.length;
    if (rest > 0) {
      rowsHtml += '<tr class="fb"><td class="cat" colspan="2">+' + rest + ' more categories, mostly at the global median</td><td>' +
        fmtMult(m.global_median) + '</td></tr>';
    }
    return '<section class="model"><h2>HOW IMPLIED VALUE IS DERIVED</h2><div class="model-cols">' +
      '<div class="model-left">' +
      '<p class="funnel">' + t.scanned + ' scanned &middot; ' + t.tokenized + ' already record a token &middot; ' + t.pre_token +
      ' record none &middot; ' + t.excluded_not_launch + ' wrapped, staked or bridged products excluded &middot; ' +
      t.eligible + ' launch candidates, all ranked.</p>' +
      '<p>Wrapped, staked and bridged products of tokens that already trade are excluded as launch candidates, mirroring the watchlist rule: ' +
      'the token they track already exists, so there is no launch to find. The screen reads category and name only: bridge, staking and restaking ' +
      'categories, version-marked names, names carrying the word wrapped, staked or staking, and names that begin with an exchange.</p>' +
      '<p>Implied value = <span class="f">TVL &times; category median mcap/TVL</span> &times; growth &times; age &times; chain adjustments. ' +
      'The multiples are not assumed: they are the medians of the market-cap-to-TVL ratios of the ' + m.tokenized_samples +
      ' tokenized protocols in this same snapshot (global median <span class="f">' + fmtMult(m.global_median) + '</span>, middle half ' +
      fmtMult(m.global_q1) + '&ndash;' + fmtMult(m.global_q3) + '); a category with fewer than 3 tokenized protocols borrows the global median. ' +
      'Growth = clamp(1 + 7d change/100, 0.70, 1.60); age = 1 + min(years listed, 6) &times; 0.06; chains = 1 + min(chains &minus; 1, 4) &times; 0.03.</p>' +
      '</div><div class="model-right">' +
      '<table class="mult-table"><tr><th>CATEGORY</th><th>TOKENIZED SAMPLES</th><th>MEDIAN MCAP/TVL</th></tr>' + rowsHtml + '</table>' +
      '</div></div></section>';
  }

  function footerHtml() {
    return '<footer>Method: every figure on this page is computed from the snapshot alone; no protocol name is special-cased, and tokenized protocols are excluded by the snapshot\'s own fields. ' +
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
      if (state.watch && !r.watchlist) return false;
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
    var chains = r.chains.slice(0, 2).join(', ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '');
    var rank = r.rank <= 3 ? '<span class="rankchip">' + r.rank + '</span>' : String(r.rank);
    return '<tr data-slug="' + esc(r.slug) + '"><td class="rank">' + rank + '</td>' +
      '<td class="proto"><span class="nm">' + esc(r.name) + '</span>' +
      (r.watchlist ? '<span class="wtag">WATCHLIST</span>' : '') +
      '<span class="sl">' + esc(r.slug) + '</span></td>' +
      '<td class="cat">' + esc(catOf(r)) + '</td>' +
      '<td class="chains">' + esc(chains || '—') + '</td>' +
      '<td class="n">' + fmtUsd(r.tvl_usd) + '</td>' +
      '<td class="n">' + pill(r.change_7d) + '</td>' +
      '<td class="n hideS">' + fmtMult(r.multiple) + '</td>' +
      '<td class="n imp">' + fmtUsd(r.implied_value_usd) + '</td>' +
      '<td class="n hideS">' + (r.implied_value_usd / r.tvl_usd).toFixed(2) + 'x</td>' +
      '<td class="farm"><b>' + fmtUsd(r.est_setup_usd) + '</b> setup &middot; ' + r.est_weekly_min + 'm/wk</td>' +
      '<td class="pincell">' + pinBtnHtml(r) + '</td></tr>';
  }

  function thHtml(label, key, cls) {
    var dir = state.sort === key ? ' <span class="dir">' + (state.dir === 1 ? '&#9650;' : '&#9660;') + '</span>' : '';
    return '<th class="sortable ' + (cls || '') + '" data-sort="' + key + '">' + label + dir + '</th>';
  }

  function renderBoard() {
    var cats = [];
    var chains = [];
    ROWS.forEach(function (r) {
      if (cats.indexOf(catOf(r)) === -1) cats.push(catOf(r));
      r.chains.forEach(function (c) { if (chains.indexOf(c) === -1) chains.push(c); });
    });
    cats.sort(); chains.sort();
    app.innerHTML = headerHtml() + tabsHtml('board') + modelHtml() +
      '<div class="toolbar"><label for="q">SEARCH</label>' +
      '<input type="search" id="q" placeholder="name or slug" value="' + esc(state.q) + '">' +
      '<label for="cat">CATEGORY</label><select id="cat"><option value="all">All categories</option>' +
      cats.map(function (c) { return '<option' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<label for="chain">CHAIN</label><select id="chain"><option value="all">All chains</option>' +
      chains.map(function (c) { return '<option' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<label class="check"><input type="checkbox" id="watch"' + (state.watch ? ' checked' : '') + '> Watchlist only</label>' +
      '<span class="count" id="count"></span></div>' +
      '<div id="pinStrip"></div>' +
      '<div id="tableWrap"></div>' + footerHtml();
    app.setAttribute('aria-busy', 'false');

    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; renderRows(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.cat = e.target.value; renderRows(); });
    document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; renderRows(); });
    document.getElementById('watch').addEventListener('change', function (e) { state.watch = e.target.checked; renderRows(); });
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
      thHtml('RANK', 'rank') + '<th>PROTOCOL</th><th>CATEGORY</th><th>CHAINS</th>' +
      thHtml('TVL', 'tvl', 'n') + thHtml('7D %', 'change', 'n') +
      '<th class="n hideS">MULTIPLE</th>' + thHtml('IMPLIED VALUE', 'implied', 'n') +
      '<th class="n hideS">VALUE/TVL</th><th>FARM</th><th></th></tr></thead><tbody>' +
      list.map(rowHtml).join('') + '</tbody></table>';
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

  // Compare: the pinned shortlist side by side, or the board's top 3 when fewer than two are
  // pinned. Every numeric row marks its best column, so the table reads as a verdict, not as
  // detail pages pasted together.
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
        'Pin protocols from the board with the PIN button on each row and they will be compared here instead. ' +
        'Suggested pins: ' + list.map(function (r) { return esc(r.name); }).join(', ') + '.';
    }
    var specs = [
      { label: 'RANK', fmt: function (r) { return '#' + r.rank; }, num: function (r) { return r.rank; }, best: 'min' },
      { label: 'CATEGORY', fmt: function (r) { return esc(catOf(r)); } },
      { label: 'CHAINS', fmt: function (r) { return r.chains.length + ' &middot; ' + esc(r.chains.join(', ') || '—'); }, num: function (r) { return r.chains.length; }, best: 'max' },
      { label: 'TVL', fmt: function (r) { return fmtUsd(r.tvl_usd); }, num: function (r) { return r.tvl_usd; }, best: 'max' },
      { label: '7D CHANGE', fmt: function (r) { return pill(r.change_7d); }, num: function (r) { return r.change_7d; }, best: 'max' },
      { label: 'AGE, NO TOKEN', fmt: function (r) { return r.age_years.toFixed(1) + ' yrs'; }, num: function (r) { return r.age_years; }, best: 'max' },
      { label: 'MULTIPLE', fmt: function (r) { return fmtMult(r.multiple) + ' <span class="mut">(' + multBasis(r) + ')</span>'; }, num: function (r) { return r.multiple; }, best: 'max' },
      { label: 'GROWTH ADJ', fmt: function (r) { return '&times;' + r.growth_adj.toFixed(3); }, num: function (r) { return r.growth_adj; }, best: 'max' },
      { label: 'AGE ADJ', fmt: function (r) { return '&times;' + r.age_adj.toFixed(3); }, num: function (r) { return r.age_adj; }, best: 'max' },
      { label: 'CHAIN ADJ', fmt: function (r) { return '&times;' + r.chain_adj.toFixed(3); }, num: function (r) { return r.chain_adj; }, best: 'max' },
      { label: 'IMPLIED VALUE', fmt: function (r) { return fmtFull(r.implied_value_usd); }, num: function (r) { return r.implied_value_usd; }, best: 'max', hero: true },
      { label: 'VALUE / TVL', fmt: function (r) { return (r.implied_value_usd / r.tvl_usd).toFixed(2) + 'x'; }, num: function (r) { return r.implied_value_usd / r.tvl_usd; }, best: 'max' },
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
      '<p class="note">The best figure in each row is marked in green: highest for value, TVL, growth and reach; lowest for rank, setup cost and weekly time.</p></section>' +
      footerHtml();
    app.setAttribute('aria-busy', 'false');
    window.scrollTo(0, 0);
  }

  // Sandbox: the published model with its three knobs exposed. Recomputed live from the same
  // rows the board shows; board.json and the official ranking are never touched.
  function sandboxRows() {
    return ROWS.map(function (r) {
      var v = r.tvl_usd * r.multiple * sb.scale * Math.pow(r.growth_adj, sb.gw) * Math.pow(r.age_adj, sb.aw) * r.chain_adj;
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
      '<p class="note">The published model with its knobs exposed. The multiple scale multiplies every category multiple at once; ' +
      'the growth and age weights raise each protocol\'s growth and age adjustments to that power — 1 is the model as published, ' +
      '0 switches that adjustment off, 2 doubles its pull. The official board never changes: this is a sandbox, recomputed live from the same rows.</p>' +
      '<div class="slider-row"><label for="sbScale">MULTIPLE SCALE</label>' +
      '<input type="range" id="sbScale" min="0.5" max="2" step="0.05" value="' + sb.scale + '"><span class="sbval" id="sbScaleVal"></span></div>' +
      '<div class="slider-row"><label for="sbGw">GROWTH WEIGHT</label>' +
      '<input type="range" id="sbGw" min="0" max="2" step="0.1" value="' + sb.gw + '"><span class="sbval" id="sbGwVal"></span></div>' +
      '<div class="slider-row"><label for="sbAw">AGE WEIGHT</label>' +
      '<input type="range" id="sbAw" min="0" max="2" step="0.1" value="' + sb.aw + '"><span class="sbval" id="sbAwVal"></span></div>' +
      '<div class="slider-row"><span class="slider-spacer"></span><button class="pinbtn" id="sbReset">RESET TO THE PUBLISHED MODEL</button></div>' +
      '<p class="note">At the default settings this reproduces the official board exactly.</p>' +
      '<div id="sbTable"></div></section>' + footerHtml();
    app.setAttribute('aria-busy', 'false');
    function syncLabels() {
      document.getElementById('sbScaleVal').textContent = sb.scale.toFixed(2) + 'x';
      document.getElementById('sbGwVal').textContent = sb.gw.toFixed(1);
      document.getElementById('sbAwVal').textContent = sb.aw.toFixed(1);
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
    bind('sbAw', 'aw');
    document.getElementById('sbReset').addEventListener('click', function () {
      sb.scale = 1; sb.gw = 1; sb.aw = 1;
      document.getElementById('sbScale').value = '1';
      document.getElementById('sbGw').value = '1';
      document.getElementById('sbAw').value = '1';
      syncLabels();
      renderSandboxTable();
    });
    syncLabels();
    renderSandboxTable();
    window.scrollTo(0, 0);
  }

  // Tokenized: the model's evidence base, shown in full — every protocol that already records a
  // token, with the market-cap-to-TVL ratio each one measured. None of these is a launch
  // candidate; the 128 carrying a ratio are the sample the Method tab's multiples are medians of.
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
      '<section class="panel"><h3>ALREADY TOKENIZED — THE CALIBRATION SET</h3>' +
      '<p class="note">These ' + TOK.length + ' protocols already record a token in the snapshot, so none of them is a launch candidate and none appears on the board. ' +
      'They are the model\'s calibration set: the ' + withRatio + ' with a recorded market cap produce the multiples on the Method tab; ' +
      'the other ' + (TOK.length - withRatio) + ' record a token but no market cap in this snapshot, so they carry no ratio. ' +
      'The board\'s category multiples are medians of the ratios in the last column — sort by it to inspect the evidence row by row.</p>' +
      '<div id="tokWrap"></div></section>' + footerHtml();
    app.setAttribute('aria-busy', 'false');
    renderTokRows();
    window.scrollTo(0, 0);
  }

  // Charts for the Method tab: inline SVG drawn from window.RADAR at render time. The scatter
  // plots every board row (log TVL against log implied value, watchlist in amber); the histogram
  // buckets the measured mcap/TVL ratios of the calibration set and marks the global median.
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
    var ratios = TOK.filter(function (t) { return t.ratio !== null; }).map(function (t) { return t.ratio; });
    var buckets = [
      { lo: 0, hi: 0.1, label: '0–0.1' }, { lo: 0.1, hi: 0.25, label: '0.1–0.25' },
      { lo: 0.25, hi: 0.5, label: '0.25–0.5' }, { lo: 0.5, hi: 1, label: '0.5–1' },
      { lo: 1, hi: 2, label: '1–2' }, { lo: 2, hi: Infinity, label: '2+' }
    ];
    var counts = buckets.map(function (b) {
      return ratios.filter(function (r) { return r >= b.lo && r < b.hi; }).length;
    });
    var med = DATA.model.global_median;
    var medAt = 0;
    buckets.forEach(function (b, i) { if (med >= b.lo && med < b.hi) medAt = i; });
    var max = Math.max.apply(null, counts.concat([1]));
    var W = 620, H = 172, L = 10, R = 10, T = 22, B = 20;
    var iw = W - L - R, ih = H - T - B;
    var bw = iw / buckets.length;
    var s = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Histogram of the measured market-cap-to-TVL ratios">';
    buckets.forEach(function (b, i) {
      var h = counts[i] / max * ih;
      var x = L + i * bw + 5, w = bw - 10, y = T + ih - h;
      var cx = (L + i * bw + bw / 2).toFixed(1);
      s += '<rect class="bar' + (i === medAt ? ' med' : '') + '" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h.toFixed(1) + '"/>';
      s += '<text class="lab" x="' + cx + '" y="' + (y - 4).toFixed(1) + '" text-anchor="middle">' + counts[i] + '</text>';
      s += '<text class="lab" x="' + cx + '" y="' + (H - 5) + '" text-anchor="middle">' + b.label + '</text>';
      if (i === medAt) {
        s += '<line class="medline" x1="' + cx + '" y1="14" x2="' + cx + '" y2="' + y.toFixed(1) + '"/>';
        s += '<text class="med" x="' + cx + '" y="10" text-anchor="middle">GLOBAL MEDIAN ' + med.toFixed(3) + 'x</text>';
      }
    });
    return s + '</svg>';
  }

  // Method: the long-form methodology — the screen, the formula piece by piece, and the complete
  // table of category multiples the board priced with.
  function renderMethod() {
    var m = DATA.model;
    var t = DATA.totals;
    var cats = m.categories.slice().sort(function (a, b) {
      return b.samples - a.samples || (a.category < b.category ? -1 : 1);
    });
    var catRows = cats.map(function (c) {
      return '<tr' + (c.fallback ? ' class="fb"' : '') + '><td class="cat">' + esc(c.category) + '</td><td>' +
        (c.fallback ? '&mdash;' : c.samples) + '</td><td>' + fmtMult(c.multiple) + '</td><td>' +
        (c.fallback ? 'global median' : 'category median') + '</td></tr>';
    }).join('');
    app.innerHTML = headerHtml() + tabsHtml('method') +
      '<section class="panel"><h3>THE SCREEN</h3>' +
      '<p class="funnel">' + t.scanned + ' scanned &middot; ' + t.tokenized + ' already record a token &middot; ' + t.pre_token +
      ' record none &middot; ' + t.excluded_not_launch + ' wrapped, staked or bridged products excluded &middot; ' +
      t.eligible + ' launch candidates, all ranked.</p>' +
      '<p class="note">A protocol records no token when its snapshot entry carries neither a CoinGecko id nor a symbol. That alone is not enough: ' +
      'a wrapped, staked or bridged product of a token that already trades is not a launch candidate — the token it tracks already exists, so there is no launch to find. ' +
      'Non-watchlist protocols are screened out on the snapshot\'s own fields, mirroring the rule the house documented for its watchlist: bridge, liquid staking, ' +
      'liquid restaking, restaked BTC and exchange categories; names ending in a version marker; names carrying the whole word wrapped, staked or staking; ' +
      'and names that begin with an exchange (Binance, Coinbase, Bybit, Kraken, Bitget, OKX, Bitfinex, Gemini). Watchlist members are always ranked: the house vetted them when the list was made. ' +
      'That screen removed ' + t.excluded_not_launch + ' of the ' + t.pre_token + ' pre-token protocols, leaving ' + t.eligible + ' candidates — every one of them is on the board.</p></section>' +
      '<section class="panel"><h3>THE FORMULA</h3>' +
      '<div class="formula-box">' + esc(m.formula) + '</div>' +
      '<div class="defs">' +
      '<div class="def"><b>Category multiple</b><span>The median market-cap-to-TVL ratio of the snapshot\'s own tokenized protocols in the same category. A category with fewer than 3 tokenized samples borrows the global median (' + fmtMult(m.global_median) + ', from ' + m.tokenized_samples + ' tokenized protocols; middle half ' + fmtMult(m.global_q1) + '&ndash;' + fmtMult(m.global_q3) + '). No multiple is assumed or hard-coded.</span></div>' +
      '<div class="def"><b>Growth adjustment</b><span>clamp(1 + 7d TVL change / 100, 0.70, 1.60). A protocol whose TVL grew 10% in the snapshot week is priced 1.10x; a 30% fall floors at 0.70x. An unreported change counts as no change.</span></div>' +
      '<div class="def"><b>Age adjustment</b><span>1 + min(years listed, 6) &times; 0.06. The longer a protocol has operated with no token recorded, the more pent-up launch value the board credits — capped at six years so ancient listings do not run away with the board.</span></div>' +
      '<div class="def"><b>Chain adjustment</b><span>1 + min(chains &minus; 1, 4) &times; 0.03. Each additional chain a protocol already operates on widens the wallet base a launch would reach.</span></div>' +
      '</div>' +
      '<p class="note">Rank is by implied value alone, ties broken by TVL then slug, so the board is reproducible byte for byte from the snapshot. The Sandbox tab re-runs this formula with the adjustments re-weighted, live.</p></section>' +
      '<section class="panel"><h3>THE EVIDENCE IN PICTURES</h3>' +
      '<div class="chart-title">Every candidate: TVL vs implied value</div>' + scatterSvg() +
      '<p class="note">One dot per board row (' + ROWS.length + '), amber for the ' + t.watchlist_size + ' watchlist protocols. Both axes are log scale: ' +
      'a candidate\'s height above the diagonal band is its multiple and adjustments at work — the same TVL prices higher where the category median and the growth, age and chain adjustments compound.</p>' +
      '<div class="chart-title">Where the multiples come from: the ' + m.tokenized_samples + ' measured ratios</div>' + histSvg() +
      '<p class="note">The market-cap-to-TVL ratio of every tokenized protocol in the snapshot that records a market cap — the full sample behind the multiples, ' +
      'row by row on the Tokenized tab. Most measured ratios sit under 0.5x, which is why the global median of ' + fmtMult(m.global_median) + ' — not an assumed round number — anchors the categories without three samples of their own.</p></section>' +
      '<section class="panel"><h3>CATEGORY MULTIPLES — THE COMPLETE TABLE</h3>' +
      '<p class="note">Every category the board prices, the tokenized sample count behind its multiple, and the multiple used. ' +
      'Categories marked global median had fewer than 3 tokenized protocols in the snapshot and borrow the global median of ' + fmtMult(m.global_median) + '.</p>' +
      '<table class="mult-table full"><tr><th>CATEGORY</th><th>TOKENIZED SAMPLES</th><th>MEDIAN MCAP/TVL</th><th>BASIS</th></tr>' + catRows + '</table></section>' +
      '<section class="panel"><h3>FARM PLANS</h3>' +
      '<p class="note">Every board row carries a farm plan of six steps — seven for a watchlist protocol, which adds a priority step — drawn from its category\'s playbook and the row\'s own figures: ' +
      'wallet setup stating its cost, with a position-size band set by the protocol\'s TVL tier and a per-chain gas estimate; the category\'s core action; its weekly mechanic with the minutes it takes, ' +
      'plus a momentum line read from the sign of the protocol\'s own 7-day TVL change (growers bring the second tranche forward, decliners stage in smaller with a tighter review); ' +
      'a hold-and-exit discipline step whose horizon in weeks is tied to the protocol\'s listed age — older protocols get the shorter horizon — with claim and vesting checks; ' +
      'a records step, logging every action with its date, transaction count and running cost so a snapshot or claim can be evidenced; and a risk-and-exit step. ' +
      'The board shows each plan\'s setup and weekly time; the detail page prints a plan summary — setup, weekly minutes, hold horizon, step count — and the plan in full.</p></section>' +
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
    var maxMult = Math.max.apply(null, DATA.model.categories.map(function (c) { return c.multiple; }));
    function logFrac(v, max) { return Math.log10(Math.max(v, 1)) / Math.log10(max); }
    var catEntry = catEntryOf(r);
    var multNote = catEntry && !catEntry.fallback
      ? catOf(r) + ' median, ' + catEntry.samples + ' tokenized samples'
      : 'global median (category has &lt; 3 samples)';
    var bars =
      barRow('TVL', 'the base the multiple prices', logFrac(r.tvl_usd, maxTvl), fmtFull(r.tvl_usd), false) +
      barRow('Category multiple', multNote, r.multiple / maxMult, fmtMult(r.multiple), !!(catEntry && catEntry.fallback)) +
      barRow('Growth adjustment', '7d TVL change ' + (fmtPct(r.change_7d) || 'unreported'), (r.growth_adj - 0.7) / 0.9, '&times;' + r.growth_adj.toFixed(3), false) +
      barRow('Age adjustment', r.age_years.toFixed(1) + ' years listed, no token recorded', (r.age_adj - 1) / 0.36, '&times;' + r.age_adj.toFixed(3), false) +
      barRow('Chain adjustment', r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains'), (r.chain_adj - 1) / 0.12, '&times;' + r.chain_adj.toFixed(3), false) +
      barRow('Implied value', 'TVL &times; multiple &times; the three adjustments', logFrac(r.implied_value_usd, maxImp), fmtFull(r.implied_value_usd), false);
    var steps = r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    app.innerHTML = headerHtml() + tabsHtml('board') +
      '<a class="back" href="#/">&larr; BACK TO THE BOARD</a>' +
      '<section class="detail-head"><h2>' + esc(r.name) + (r.watchlist ? '<span class="wtag">WATCHLIST</span>' : '') + '</h2>' +
      '<div class="sub">' + esc(r.slug) + ' &middot; rank #' + r.rank + ' of ' + ROWS.length + ' on the board</div>' +
      '<div class="tags"><span class="tag green">' + esc(catOf(r)) + '</span>' +
      r.chains.map(function (c) { return '<span class="tag">' + esc(c) + '</span>'; }).join('') + '</div>' +
      '<div class="detail-actions">' + pinBtnHtml(r) + '<span class="mut">Pin this protocol to compare it from the Compare tab.</span></div></section>' +
      '<div class="stats">' +
      '<div class="stat big"><span>IMPLIED VALUE</span><b>' + fmtFull(r.implied_value_usd) + '</b></div>' +
      '<div class="stat"><span>TVL</span><b>' + fmtUsd(r.tvl_usd) + '</b></div>' +
      '<div class="stat"><span>7D CHANGE</span><b>' + (fmtPct(r.change_7d) || 'n/a') + '</b></div>' +
      '<div class="stat"><span>LISTED</span><b>' + (r.listed_at || 'n/a') + '</b></div>' +
      '<div class="stat"><span>AGE, NO TOKEN</span><b>' + r.age_years.toFixed(1) + ' yrs</b></div>' +
      '<div class="stat"><span>VALUE / TVL</span><b>' + (r.implied_value_usd / r.tvl_usd).toFixed(2) + 'x</b></div>' +
      '</div>' +
      '<section class="panel"><h3>WHY THIS VALUE</h3>' + bars +
      '<p class="note">Implied = ' + fmtFull(r.tvl_usd) + ' &times; ' + fmtMult(r.multiple) + ' &times; ' + r.growth_adj.toFixed(3) +
      ' &times; ' + r.age_adj.toFixed(3) + ' &times; ' + r.chain_adj.toFixed(3) + ' = ' + fmtFull(r.implied_value_usd) + '.</p></section>' +
      '<section class="panel"><h3>FARM PLAN &mdash; SETUP ABOUT ' + fmtUsd(r.est_setup_usd) + ', THEN ' + r.est_weekly_min + ' MIN/WK</h3>' +
      '<div class="planstrip">' +
      '<div class="pstat"><span>SETUP</span><b>' + fmtFull(r.est_setup_usd) + '</b></div>' +
      '<div class="pstat"><span>WEEKLY TIME</span><b>' + r.est_weekly_min + ' min</b></div>' +
      '<div class="pstat"><span>HOLD HORIZON</span><b>' + r.hold_weeks + ' weeks</b></div>' +
      '<div class="pstat"><span>PLAN STEPS</span><b>' + r.farm_steps.length + '</b></div>' +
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
    if (qi >= 0) {
      var params = new URLSearchParams(h.slice(qi + 1));
      state.q = params.get('q') || '';
      state.cat = params.get('cat') || 'all';
      state.chain = params.get('chain') || 'all';
      state.watch = params.get('watch') === '1';
    }
    renderBoard();
  }

  window.addEventListener('hashchange', route);
  route();
})();
