// Launch Radar dashboard. Reads window.RADAR (written beside dashboard/ by main.ts) and renders
// the ranked board, its filters, and one detail page per protocol. No network, no framework:
// every byte on screen comes from data.js, and the arithmetic it shows is the model's own.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;
  var ROWS = DATA.rows;
  var bySlug = {};
  ROWS.forEach(function (r) { bySlug[r.slug] = r; });

  var state = { q: '', cat: 'all', chain: 'all', watch: false, sort: 'rank', dir: 1 };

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
      t.eligible + ' launch candidates ranked to a board of ' + t.board_size + '.</p>' +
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
      '<td class="farm"><b>' + fmtUsd(r.est_setup_usd) + '</b> setup &middot; ' + r.est_weekly_min + 'm/wk</td></tr>';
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
    app.innerHTML = headerHtml() + modelHtml() +
      '<div class="toolbar"><label for="q">SEARCH</label>' +
      '<input type="search" id="q" placeholder="name or slug" value="' + esc(state.q) + '">' +
      '<label for="cat">CATEGORY</label><select id="cat"><option value="all">All categories</option>' +
      cats.map(function (c) { return '<option' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<label for="chain">CHAIN</label><select id="chain"><option value="all">All chains</option>' +
      chains.map(function (c) { return '<option' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<label class="check"><input type="checkbox" id="watch"' + (state.watch ? ' checked' : '') + '> Watchlist only</label>' +
      '<span class="count" id="count"></span></div>' +
      '<div id="tableWrap"></div>' + footerHtml();
    app.setAttribute('aria-busy', 'false');

    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; renderRows(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.cat = e.target.value; renderRows(); });
    document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; renderRows(); });
    document.getElementById('watch').addEventListener('change', function (e) { state.watch = e.target.checked; renderRows(); });
    renderRows();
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
      '<th class="n hideS">VALUE/TVL</th><th>FARM</th></tr></thead><tbody>' +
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
    wrap.querySelectorAll('tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { location.hash = '#/p/' + tr.getAttribute('data-slug'); });
    });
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
      app.innerHTML = headerHtml() + '<p class="note">No board row for &ldquo;' + esc(slug) + '&rdquo;. <a href="#/">Back to the board</a></p>';
      return;
    }
    var maxTvl = Math.max.apply(null, ROWS.map(function (x) { return x.tvl_usd; }));
    var maxImp = Math.max.apply(null, ROWS.map(function (x) { return x.implied_value_usd; }));
    var maxMult = Math.max.apply(null, DATA.model.categories.map(function (c) { return c.multiple; }));
    function logFrac(v, max) { return Math.log10(Math.max(v, 1)) / Math.log10(max); }
    var catEntry = null;
    DATA.model.categories.forEach(function (c) { if (c.category === catOf(r)) catEntry = c; });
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
    app.innerHTML = headerHtml() +
      '<a class="back" href="#/">&larr; BACK TO THE BOARD</a>' +
      '<section class="detail-head"><h2>' + esc(r.name) + (r.watchlist ? '<span class="wtag">WATCHLIST</span>' : '') + '</h2>' +
      '<div class="sub">' + esc(r.slug) + ' &middot; rank #' + r.rank + ' of ' + ROWS.length + ' on the board</div>' +
      '<div class="tags"><span class="tag green">' + esc(catOf(r)) + '</span>' +
      r.chains.map(function (c) { return '<span class="tag">' + esc(c) + '</span>'; }).join('') + '</div></section>' +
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
      '<ol class="steps">' + steps + '</ol>' +
      '<p class="note">' + esc(r.name) + ' records no token in this snapshot (no CoinGecko id and no symbol in its DefiLlama record). That is the snapshot\'s record, not proof that no token exists.</p></section>' +
      footerHtml();
    app.setAttribute('aria-busy', 'false');
    window.scrollTo(0, 0);
  }

  function route() {
    var h = location.hash || '#/';
    if (h.indexOf('#/p/') === 0) {
      renderDetail(decodeURIComponent(h.slice(4)));
      return;
    }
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
