// Token Radar radar-5 dashboard. All numbers come from data.js, which
// main.ts computes from the sealed snapshot at build time; this file only
// renders them. Rank is by expected value (gross implied value x launch
// odds); the Model view states the formulas and the held-out evidence.
(function () {
  'use strict';
  var D = window.RADAR_DATA;
  var rows = D.rows;
  var bySlug = {};
  rows.forEach(function (r) { bySlug[r.slug] = r; });

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(v) {
    var sign = v < 0 ? '-' : '';
    v = Math.abs(v);
    if (v >= 1e9) return sign + '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return sign + '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return sign + '$' + (v / 1e3).toFixed(1) + 'K';
    return sign + '$' + v.toFixed(0);
  }
  function pct(v, digits) { return (v * 100).toFixed(digits == null ? 0 : digits) + '%'; }
  function ageLabel(days) {
    if (days == null) return 'age n/a';
    if (days < 365) return days + 'd';
    return (days / 365).toFixed(1) + 'y';
  }
  function el(id) { return document.getElementById(id); }

  // ---------- masthead: evidence first, then the ledger ----------
  el('modelTag').textContent = D.model_version;
  el('snapshotNote').innerHTML =
    'Snapshot <strong>' + esc(D.as_of) + '</strong> &middot; ' + D.protocol_count + ' protocols<br>' +
    'Watchlist covered <strong>' + D.watchlist_covered + '/' + D.watchlist_count + '</strong>' +
    ' &middot; board <strong>' + rows.length + ' rows</strong>';
  var ev = D.evidence;
  function errCard(title, now, before, detail) {
    return '<div class="card"><div class="k">' + title + '</div>' +
      '<div class="v">&times;' + now.medianFactor.toFixed(2) +
      ' <span class="vs">vs radar-4 &times;' + before.medianFactor.toFixed(2) + '</span></div>' +
      '<div class="d">' + detail + ' Within 2&times;: <span class="up">' + pct(now.within2x) +
      '</span> vs ' + pct(before.within2x) + '.</div></div>';
  }
  el('evidenceStrip').innerHTML =
    errCard('Value error, leave-one-out', ev.radar5.leave_one_out, ev.radar4.leave_one_out,
      'Median factor error predicting ' + ev.peers + ' live market caps, each held out once.') +
    errCard('Value error, repeated 5-fold', ev.radar5.repeated_5fold, ev.radar4.repeated_5fold,
      'Same peers, 20 shuffled 5-fold rounds; the second held-out test.') +
    '<div class="card"><div class="k">Launch-odds model</div>' +
      '<div class="v">AUC ' + ev.odds.auc.toFixed(2) + '</div>' +
      '<div class="d">5-fold cross-validated on ' + ev.odds.n + ' comparable peers; Brier ' +
      ev.odds.brier.toFixed(3) + ' vs ' + ev.odds.baseBrier.toFixed(3) + ' for the base rate. ' +
      'Odds fall with age.</div></div>' +
    '<div class="card"><div class="k">Board expected value</div>' +
      '<div class="v">' + money(D.total_ev_usd) + '</div>' +
      '<div class="d">Gross implied ' + money(D.total_gross_usd) + ' before odds. Farm verdicts: ' +
      D.verdicts.farm + ' farm, ' + D.verdicts.thin + ' thin, ' + D.verdicts.skip + ' skip.</div></div>';

  var ledgerTotal = D.ledger.reduce(function (s, l) { return s + l.count; }, 0);
  el('ledgerStrip').innerHTML =
    '<span><strong style="color:var(--ink)">Integrity ledger</strong> — every protocol in one lane:</span>' +
    D.ledger.filter(function (l) { return l.count > 0; }).map(function (l) {
      return '<span class="lane ' + l.key + '" title="' + esc(l.note) + '"><strong>' + l.count +
        '</strong> ' + esc(l.label.toLowerCase()) + '</span>';
    }).join('<span aria-hidden="true">&middot;</span>') +
    '<span class="sum">= ' + ledgerTotal + ' / ' + D.protocol_count + '</span>';

  // ---------- board state ----------
  var state = { view: 'board', scope: 'all', category: '', chain: '', verdict: '',
                search: '', sortKey: 'rank', sortDir: 1 };
  var COLUMNS = [
    { key: 'rank', label: 'Rank (bootstrap range)', num: false },
    { key: 'name', label: 'Protocol', num: false },
    { key: 'tvl_usd', label: 'TVL', num: true },
    { key: 'change_7d', label: '7d', num: true },
    { key: 'age_days', label: 'Age', num: true },
    { key: 'gross_value_usd', label: 'Gross value', num: true },
    { key: 'launch_odds_2y', label: 'Odds 2y', num: true },
    { key: 'implied_value_usd', label: 'Expected value', num: true },
    { key: 'verdict', label: 'Verdict', num: false },
  ];

  function filteredRows() {
    var q = state.search.trim().toLowerCase();
    return rows.filter(function (r) {
      if (state.scope === 'watchlist' && !r.watchlist) return false;
      if (state.scope === 'early' && r.watchlist) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.verdict && r.farm.verdict !== state.verdict) return false;
      if (q) {
        var hay = (r.name + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function sortedRows(list) {
    var key = state.sortKey, dir = state.sortDir;
    return list.slice().sort(function (a, b) {
      var va = key === 'verdict' ? a.farm.net_per_hour : a[key];
      var vb = key === 'verdict' ? b.farm.net_per_hour : b[key];
      if (va == null) va = -Infinity;
      if (vb == null) vb = -Infinity;
      if (typeof va === 'string') return dir * va.localeCompare(vb);
      return dir * (va - vb) || a.rank - b.rank;
    });
  }

  var maxEv = rows[0].implied_value_usd;
  function renderBoard() {
    el('boardHead').innerHTML = COLUMNS.map(function (c) {
      var arrow = state.sortKey === c.key ? (state.sortDir === 1 ? ' &#9650;' : ' &#9660;') : '';
      return '<th class="sortable' + (c.num ? ' num' : '') + '" data-key="' + c.key + '">' +
        c.label + arrow + '</th>';
    }).join('');
    Array.prototype.forEach.call(el('boardHead').children, function (th) {
      th.addEventListener('click', function () {
        var key = th.getAttribute('data-key');
        if (state.sortKey === key) state.sortDir *= -1;
        else { state.sortKey = key; state.sortDir = key === 'name' || key === 'rank' ? 1 : -1; }
        renderBoard();
      });
    });

    var list = sortedRows(filteredRows());
    el('rowCount').textContent = list.length + ' of ' + rows.length + ' rows';
    el('boardBody').innerHTML = list.map(function (r) {
      var gain = r.change_7d == null ? '—'
        : '<span class="' + (r.change_7d >= 0 ? 'pos' : 'neg') + '">' +
          (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%</span>';
      var badge = r.watchlist ? '<span class="badge watch">watchlist</span>'
        : '<span class="badge early">early</span>';
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="rank-cell">#' + r.rank +
          ' <span class="rank-range">(' + r.rank_range[0] + '–' + r.rank_range[2] + ')</span></td>' +
        '<td><span class="proto-name">' + esc(r.name) + '</span>' + badge +
          '<div class="proto-sub">' + esc(r.category) + ' &middot; ' + esc(r.chains.slice(0, 3).join(', ')) +
          (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</div></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + gain + '</td>' +
        '<td class="num">' + ageLabel(r.age_days) + '</td>' +
        '<td class="num">' + money(r.gross_value_usd) + '</td>' +
        '<td class="num">' + pct(r.launch_odds_2y) + '</td>' +
        '<td class="num"><strong>' + money(r.implied_value_usd) + '</strong>' +
          '<div class="ev-bar"><div class="ev-fill" style="width:' +
          Math.max(1.5, 100 * r.implied_value_usd / maxEv) + '%"></div></div></td>' +
        '<td><span class="badge ' + r.farm.verdict + '">' + r.farm.verdict + '</span>' +
          '<div class="proto-sub">' + money(r.farm.net_per_hour) + '/h net</div></td>' +
        '</tr>';
    }).join('');
    Array.prototype.forEach.call(el('boardBody').children, function (tr) {
      tr.addEventListener('click', function () { openDetail(tr.getAttribute('data-slug')); });
    });
    renderTopChart(list);
  }

  function barChart(title, items) {
    var max = items.length ? items[0].value : 1;
    return '<h3>' + title + '</h3>' + items.map(function (it) {
      return '<div class="bar-row" data-slug="' + esc(it.slug || '') + '">' +
        '<span class="name">' + esc(it.name) + '</span>' +
        '<span class="bar-track"><span class="bar-fill" style="display:block;width:' +
        Math.max(1, 100 * it.value / max) + '%"></span></span>' +
        '<span class="val">' + money(it.value) + '</span></div>';
    }).join('');
  }

  function renderTopChart(list) {
    var unfiltered = list.length === rows.length && state.sortKey === 'rank';
    el('topChart').style.display = unfiltered ? '' : 'none';
    if (!unfiltered) return;
    el('topChart').innerHTML = barChart('Top 10 by expected value',
      rows.slice(0, 10).map(function (r) {
        return { name: '#' + r.rank + ' ' + r.name, value: r.implied_value_usd, slug: r.slug };
      }));
    Array.prototype.forEach.call(el('topChart').querySelectorAll('.bar-row'), function (row) {
      row.addEventListener('click', function () { openDetail(row.getAttribute('data-slug')); });
    });
  }

  // Top movers by 7d TVL growth among ranked rows.
  var movers = rows.filter(function (r) { return r.change_7d != null; })
    .slice().sort(function (a, b) { return b.change_7d - a.change_7d; }).slice(0, 5);
  el('movers').innerHTML = '<span class="label">Top movers 7d</span>' + movers.map(function (r) {
    return '<span class="mover" data-slug="' + esc(r.slug) + '"><strong>' + esc(r.name) +
      '</strong> <span class="gain">+' + r.change_7d.toFixed(1) + '%</span> &middot; #' + r.rank + '</span>';
  }).join('');
  Array.prototype.forEach.call(el('movers').querySelectorAll('.mover'), function (m) {
    m.addEventListener('click', function () { openDetail(m.getAttribute('data-slug')); });
  });

  // ---------- filters ----------
  function fillSelect(id, values, allLabel) {
    el(id).innerHTML = '<option value="">' + allLabel + '</option>' + values.map(function (v) {
      return '<option value="' + esc(v) + '">' + esc(v) + '</option>';
    }).join('');
  }
  var categories = [], chains = [];
  rows.forEach(function (r) {
    if (categories.indexOf(r.category) < 0) categories.push(r.category);
    r.chains.forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); });
  });
  fillSelect('categoryFilter', categories.sort(), 'All categories');
  fillSelect('chainFilter', chains.sort(), 'All chains');
  el('search').addEventListener('input', function () { state.search = this.value; renderBoard(); });
  el('categoryFilter').addEventListener('change', function () { state.category = this.value; renderBoard(); });
  el('chainFilter').addEventListener('change', function () { state.chain = this.value; renderBoard(); });
  el('verdictFilter').addEventListener('change', function () { state.verdict = this.value; renderBoard(); });
  Array.prototype.forEach.call(el('scopeTabs').children, function (btn) {
    btn.addEventListener('click', function () {
      state.scope = btn.getAttribute('data-scope');
      Array.prototype.forEach.call(el('scopeTabs').children, function (b) {
        b.classList.toggle('active', b === btn);
      });
      renderBoard();
    });
  });

  // ---------- detail drawer ----------
  function openDetail(slug) {
    var r = bySlug[slug];
    if (!r) return;
    var top = rows[0];
    var vsTop = r.slug === top.slug ? 'This is the board leader.'
      : 'Expected value is ' + (r.implied_value_usd / top.implied_value_usd).toFixed(2) +
        '&times; the leader (' + esc(top.name) + '): gross ' +
        (r.gross_value_usd / top.gross_value_usd).toFixed(2) + '&times;, odds ' +
        pct(r.launch_odds_2y) + ' vs ' + pct(top.launch_odds_2y) + '.';
    var f = r.farm;
    el('drawerBody').innerHTML =
      '<h2>' + esc(r.name) + '</h2>' +
      '<div class="sub">#' + r.rank + ' of ' + rows.length + ' &middot; bootstrap rank range ' +
        r.rank_range[0] + '–' + r.rank_range[2] + ' (median ' + r.rank_range[1] + ') &middot; ' +
        esc(r.category) + ' &middot; ' + esc(r.chains.join(', ')) +
        (r.watchlist ? ' &middot; watchlist' : ' &middot; early, below the $50M floor') + '</div>' +
      '<h3>Expected value</h3><div class="kv">' +
        kv('TVL', money(r.tvl_usd)) +
        kv('7d TVL change', r.change_7d == null ? 'not reported' : r.change_7d.toFixed(1) + '%') +
        kv('Age (DefiLlama listing)', ageLabel(r.age_days)) +
        kv('Calibration A: median-ratio', money(r.model_parts.median_ratio_usd)) +
        kv('Calibration B: Huber size curve', money(r.model_parts.size_curve_usd)) +
        kv('Category multiple (A)', r.model_parts.category_multiple.toFixed(2) + '&times;') +
        kv('Gross implied value (geometric mean)', money(r.gross_value_usd)) +
        kv('Launch odds, next two years', pct(r.launch_odds_2y, 1)) +
        '<span class="k total">Expected value</span><span class="v total">' +
          money(r.implied_value_usd) + '</span>' +
      '</div><p class="footnote">' + vsTop + '</p>' +
      '<h3>Farm economics (pro-rata, netted)</h3><div class="kv">' +
        kv('Working capital', money(f.capital_usd)) +
        kv('Hold', f.hold_days + ' days, ' + f.tx_count + ' tx, ' + f.hours.toFixed(1) + ' h') +
        kv('Expected pool share', money(f.expected_usd)) +
        kv('Gas', '-' + money(f.gas_usd)) +
        kv('Time at $20/h', '-' + money(f.time_usd)) +
        kv('Capital at 4.5% T-bill', '-' + money(f.capital_cost_usd)) +
        '<span class="k total">Expected net</span><span class="v total">' + money(f.net_usd) +
          ' (' + money(f.net_per_hour) + '/h)</span>' +
        kv('Break-even launch odds', pct(Math.min(f.break_even_odds, 9.99), 0)) +
        kv('Verdict', '<span class="badge ' + f.verdict + '">' + f.verdict + '</span>') +
      '</div>' +
      '<h3>Farm plan</h3><ol class="steps">' +
        r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
      '</ol>';
    el('drawer').hidden = false;
    el('scrim').hidden = false;
    history.replaceState(null, '', '#p=' + encodeURIComponent(slug));
  }
  function kv(k, v) {
    return '<span class="k">' + k + '</span><span class="v">' + v + '</span>';
  }
  function closeDetail() {
    el('drawer').hidden = true;
    el('scrim').hidden = true;
    history.replaceState(null, '', location.pathname + location.search);
  }
  el('drawerClose').addEventListener('click', closeDetail);
  el('scrim').addEventListener('click', closeDetail);

  // ---------- live + market views ----------
  el('liveBody').innerHTML = D.live.map(function (p) {
    return '<tr><td><span class="proto-name">' + esc(p.name) + '</span>' +
      '<div class="proto-sub">' + esc(p.chains.slice(0, 3).join(', ')) + '</div></td>' +
      '<td>' + esc(p.category) + '</td>' +
      '<td class="num">' + money(p.tvl_usd) + '</td>' +
      '<td class="num">' + money(p.mcap_usd) + '</td>' +
      '<td class="num">' + p.ratio.toFixed(2) + '&times;</td>' +
      '<td>' + esc(p.symbol || '—') + '</td></tr>';
  }).join('');

  el('categoryChart').innerHTML = barChart('Expected value by category',
    D.categories.slice(0, 10).map(function (c) {
      return { name: c.category, value: c.ev_usd, slug: '' };
    }));
  el('marketBody').innerHTML = D.categories.map(function (c) {
    return '<tr data-category="' + esc(c.category) + '"><td><span class="proto-name">' +
      esc(c.category) + '</span></td>' +
      '<td class="num">' + c.rows + '</td>' +
      '<td class="num">' + money(c.tvl_usd) + '</td>' +
      '<td class="num"><strong>' + money(c.ev_usd) + '</strong></td>' +
      '<td class="num">' + (c.multiple ? c.multiple.toFixed(2) + '&times;' : '—') + '</td>' +
      '<td class="num">' + pct(c.token_rate) + '</td>' +
      '<td>' + esc(c.top) + '</td></tr>';
  }).join('');
  Array.prototype.forEach.call(el('marketBody').children, function (tr) {
    tr.addEventListener('click', function () {
      state.category = tr.getAttribute('data-category');
      el('categoryFilter').value = state.category;
      switchView('board');
      renderBoard();
    });
  });

  // ---------- model view ----------
  function errRows(label, e) {
    return '<tr><td>' + label + '</td><td class="num">&times;' + e.medianFactor.toFixed(2) +
      '</td><td class="num">' + pct(e.within2x, 1) + '</td><td class="num">' +
      pct(e.within3x, 1) + '</td><td class="num">' + e.meanLogError.toFixed(3) + '</td></tr>';
  }
  el('modelBody').innerHTML =
    '<div class="model-grid">' +
    '<div class="model-card"><h3>Value model</h3>' +
      '<div class="formula">gross = sqrt(A x B)\n' +
      'A = sqrt(TVL x $' + (ev.reference_tvl_usd / 1e6).toFixed(0) + 'M) x category multiple\n' +
      '    x growth x maturity\n' +
      'B = Huber size curve (slope ' + ev.size_slope.toFixed(2) + ')\n' +
      '    + shrunk category offset</div>' +
      '<p>Market cap does not scale linearly with TVL: the fitted log-log slope is about ' +
      ev.size_slope.toFixed(2) + ', so a protocol with 100&times; the TVL is worth roughly ' +
      '10&times; as much, not 100&times;. Calibration A prices that with an effective TVL ' +
      '(geometric mean of TVL and the peer median) and each category&rsquo;s median ' +
      'mcap/effective-TVL multiple, shrunk toward the global median in log space. ' +
      'Calibration B fits the size curve by Huber regression, which downweights zombie and ' +
      'moonshot outliers, then adds each category&rsquo;s shrunk median residual. ' +
      'The geometric mean of two differently-built calibrations beat either alone in both ' +
      'held-out tests.</p></div>' +
    '<div class="model-card"><h3>Launch odds</h3>' +
      '<div class="formula">odds = P(launch in 2y | no token today)\n' +
      '     = (F(age+2y) - F(age)) / (1 - F(age))</div>' +
      '<p>F is a logistic peer model of &ldquo;token recorded&rdquo; fitted on ' + ev.odds.n +
      ' comparable protocols: category token rate, TVL, age and 7d growth. Older protocols ' +
      'are likelier to have launched already, so a protocol still pre-token at five years ' +
      'has lower forward odds than a young one — the conditional form above is what makes ' +
      'odds fall with age. Cross-validated AUC ' + ev.odds.auc.toFixed(3) + ', Brier ' +
      ev.odds.brier.toFixed(3) + ' against ' + ev.odds.baseBrier.toFixed(3) +
      ' for always predicting the base rate.</p>' +
      '<p>Expected value = gross &times; odds is the ranking key and the board&rsquo;s ' +
      'implied value; gross and odds are shown separately on every row.</p></div>' +
    '<div class="model-card wide"><h3>Held-out evidence (recomputed at build time)</h3>' +
      '<table><thead><tr><th>Model / test</th><th class="num">Median error</th>' +
      '<th class="num">Within 2&times;</th><th class="num">Within 3&times;</th>' +
      '<th class="num">Mean log error</th></tr></thead><tbody>' +
      errRows('radar-5, leave-one-out (' + ev.peers + ' peers)', ev.radar5.leave_one_out) +
      errRows('radar-4, leave-one-out', ev.radar4.leave_one_out) +
      errRows('radar-5, repeated 5-fold (20 rounds)', ev.radar5.repeated_5fold) +
      errRows('radar-4, repeated 5-fold', ev.radar4.repeated_5fold) +
      '</tbody></table>' +
      '<p>Terms were kept only if they helped in both tests. Dropped after failing both: ' +
      'a chain-breadth multiplier (radar-4 had it; removing it cut the leave-one-out median ' +
      'from &times;3.36 to &times;3.23) and a fitted age coefficient inside the value model ' +
      '(age already enters through maturity and the odds). A shuffled-noise placebo term ' +
      'also failed to help, which is the control that the tests can say no. Growth and ' +
      'maturity multipliers stayed: each helped at least one test and hurt neither ' +
      'materially. On an older-to-newer split (train on the older half of peers, test on ' +
      'the newer) radar-5&rsquo;s median error was &times;2.49 against radar-4&rsquo;s ' +
      '&times;2.83.</p></div>' +
    '<div class="model-card"><h3>Board and ledger</h3>' +
      '<p>The board ranks all ' + rows.length + ' protocols that record no token and pass the ' +
      'house rule — not a bridge, staked or wrapped product of a token that trades, not an ' +
      'exchange product, not a versioned re-deploy. That includes the full ' +
      D.watchlist_count + '-protocol watchlist above the $50M floor and ' +
      (rows.length - D.watchlist_count) + ' early protocols below it. Every other protocol ' +
      'sits in a named ledger lane above; the lanes sum to ' + D.protocol_count + ', so ' +
      'nothing is silently dropped. Rank ranges come from 200 bootstrap refits of both ' +
      'models.</p></div>' +
    '<div class="model-card"><h3>Farm verdicts</h3>' +
      '<p>Each plan is netted to money. The expected community pool is 10% of expected ' +
      'value, shared pro-rata by capital against the points-farming slice of TVL (about ' +
      '4% of it; the rest is passive or mercenary capital that does not chase points); ' +
      'gas by chain, time at $20/hour and ' +
      'capital at a 4.5% T-bill rate come off the top. <strong>Farm</strong> means the ' +
      'expected net clears $20/hour, <strong>thin</strong> means positive but below that, ' +
      '<strong>skip</strong> means the pro-rata share does not cover costs at the stated ' +
      'capital tier — the break-even odds in each detail view say what would have to ' +
      'change. Capital tiers: $2,500 at $1B+ TVL, $1,000 at $250M+, $500 at $50M+, ' +
      'else $250.</p></div>' +
    '<div class="model-card wide"><h3>Category calibration</h3>' +
      '<table><thead><tr><th>Category</th><th class="num">Live peers</th>' +
      '<th class="num">Multiple (A)</th><th class="num">Offset (B, log)</th></tr></thead><tbody>' +
      D.calibration.map(function (c) {
        return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.live +
          '</td><td class="num">' + c.multiple.toFixed(2) + '&times;</td>' +
          '<td class="num">' + c.offset.toFixed(2) + '</td></tr>';
      }).join('') +
      '</tbody></table></div>' +
    '</div>';

  // ---------- view switching + hash ----------
  function switchView(view) {
    state.view = view;
    ['board', 'live', 'market', 'model'].forEach(function (v) {
      el('view-' + v).hidden = v !== view;
    });
    Array.prototype.forEach.call(el('viewTabs').children, function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-view') === view);
    });
  }
  Array.prototype.forEach.call(el('viewTabs').children, function (btn) {
    btn.addEventListener('click', function () { switchView(btn.getAttribute('data-view')); });
  });

  renderBoard();
  var hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (hash.get('view')) switchView(hash.get('view'));
  if (hash.get('category')) {
    state.category = hash.get('category');
    el('categoryFilter').value = state.category;
    renderBoard();
  }
  if (hash.get('scope')) {
    state.scope = hash.get('scope');
    Array.prototype.forEach.call(el('scopeTabs').children, function (b) {
      b.classList.toggle('active', b.getAttribute('data-scope') === state.scope);
    });
    renderBoard();
  }
  if (hash.get('p')) openDetail(hash.get('p'));
})();
