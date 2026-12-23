// gal_folio front-end — talks to the local Node server, renders the portfolio.

const state = {
  holdings: [],
  quotes: {},
  errors: {},
  ratings: {}, // SYMBOL -> { label, total, counts, period, prev }
  history: [],
  realized: [], // completed sales
  realizedTotal: 0,
  espp: null, // { plan, period, lots, status }
  market: null, // { state: 'PRE'|'REGULAR'|'POST'|'CLOSED', label }
  currency: 'USD',
  hasApiKey: false,
  fxRate: null,
  fxUpdated: null,
  fxSource: null, // 'live' | 'manual'
  manualUsdIls: null,
};

// ------------------------------------------------------------- formatting

function money(n, { sign = false } = {}) {
  if (n == null || isNaN(n)) return '—';
  const opts = { style: 'currency', currency: state.currency, minimumFractionDigits: 2, maximumFractionDigits: 2 };
  let s;
  try {
    s = new Intl.NumberFormat('en-US', opts).format(Math.abs(n));
  } catch {
    s = '$' + Math.abs(n).toFixed(2);
  }
  if (n < 0) return '-' + s;
  return sign ? '+' + s : s;
}

function pct(n) {
  if (n == null || isNaN(n)) return '';
  return (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
}

function ils(n) {
  if (n == null || isNaN(n)) return '—';
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }).format(n);
  } catch {
    return '₪' + Math.round(n).toLocaleString('en-US');
  }
}

function signClass(n) {
  if (n == null || isNaN(n) || n === 0) return '';
  return n > 0 ? 'pos' : 'neg';
}

// ------------------------------------------------------------- computation

function computeRow(h) {
  const q = state.quotes[h.symbol];
  const price = q && q.price ? q.price : null;
  const totalCost = h.cost * h.shares;
  const marketValue = price != null ? price * h.shares : null;
  const gain = marketValue != null ? marketValue - totalCost : null;
  const gainPct = gain != null && totalCost > 0 ? (gain / totalCost) * 100 : null;
  const dayChange = q && price != null ? q.change * h.shares : null;
  return { q, price, totalCost, marketValue, gain, gainPct, dayChange, dayPct: q ? q.changePercent : null };
}

function computeTotals() {
  let value = 0, costAll = 0, costValued = 0, day = 0, anyValued = false;
  for (const h of allHoldings()) {
    const r = computeRow(h);
    costAll += r.totalCost;
    if (r.marketValue != null) {
      anyValued = true;
      value += r.marketValue;
      costValued += r.totalCost;
      if (r.dayChange != null) day += r.dayChange;
    }
  }
  const gain = anyValued ? value - costValued : null;
  const gainPct = costValued > 0 ? (gain / costValued) * 100 : null;
  const prevValue = value - day;
  const dayPct = prevValue > 0 ? (day / prevValue) * 100 : null;
  // ESPP cash counts at face value in worth and invested, never as gain.
  const cash = esppCash();
  const dayKnown = anyValued;
  if (cash && cash.now > 0) {
    costAll += cash.now;
    if (anyValued || !allHoldings().length) {
      value += cash.now;
      anyValued = true;
    }
  }
  return { value: anyValued ? value : null, costAll, gain, gainPct, day: dayKnown ? day : null, dayPct };
}

// ------------------------------------------------------------- sorting

let sortKey = 'value'; // null = natural (insertion) order
let sortDir = 'desc';

// The value a column sorts by. Note "Today" sorts by % change (comparable across
// stocks) while "Today's G/L" and "Gain/Loss" sort by their dollar figure.
function sortValue(h, key) {
  const r = computeRow(h);
  switch (key) {
    case 'symbol': return h.symbol;
    case 'shares': return h.shares;
    case 'cost': return h.cost;
    case 'price': return r.price;
    case 'today': return r.q ? r.q.changePercent : null;
    case 'todayGl': return r.dayChange;
    case 'value': return r.marketValue;
    case 'gain': return r.gain;
    default: return null;
  }
}

function compareHoldings(a, b, key, dir) {
  const va = sortValue(a, key);
  const vb = sortValue(b, key);
  const na = va == null || (typeof va === 'number' && isNaN(va));
  const nb = vb == null || (typeof vb === 'number' && isNaN(vb));
  if (na && nb) return 0;
  if (na) return 1; // missing values always sink to the bottom
  if (nb) return -1;
  const cmp = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
  return dir === 'asc' ? cmp : -cmp;
}

function updateSortIndicators() {
  document.getElementById('sortSelect').value = sortKey || '';
  const dirBtn = document.getElementById('sortDirBtn');
  dirBtn.textContent = sortDir === 'asc' ? '↑' : '↓';
  dirBtn.disabled = !sortKey;
  document.querySelectorAll('#holdingsTable th.sortable').forEach((th) => {
    const ind = th.querySelector('.sort-ind');
    if (th.dataset.sort === sortKey) {
      th.classList.add('active-sort');
      if (ind) ind.textContent = sortDir === 'asc' ? '▲' : '▼';
    } else {
      th.classList.remove('active-sort');
      if (ind) ind.textContent = '';
    }
  });
}

// ------------------------------------------------------------- rendering

let rowsIntroDone = false;

function render() {
  const body = document.getElementById('holdingsBody');
  const empty = document.getElementById('emptyState');
  body.innerHTML = '';

  const holdings = allHoldings();
  if (holdings.length === 0) {
    empty.classList.remove('hidden');
  } else {
    empty.classList.add('hidden');
    const rows = sortKey
      ? [...holdings].sort((a, b) => compareHoldings(a, b, sortKey, sortDir))
      : holdings;
    for (const h of rows) {
      body.appendChild(renderRow(h));
      if (h.espp && esppExpanded) {
        for (const lot of [...state.espp.lots].sort((a, b) => a.date.localeCompare(b.date))) {
          body.appendChild(renderLotRow(lot));
        }
      }
    }
    if (!rowsIntroDone && !reducedMotion.matches) {
      rowsIntroDone = true;
      [...body.children].slice(0, 12).forEach((tr, i) => {
        tr.classList.add('row-in');
        tr.style.animationDelay = i * 35 + 'ms';
      });
    }
  }
  updateSortIndicators();
  if (!stockModal.classList.contains('hidden')) renderStock();

  const t = computeTotals();
  document.body.dataset.trend = t.day == null ? '' : t.day >= 0 ? 'up' : 'down';
  setCard('sumValue', money(t.value), '');
  animateTotal(t.value);
  const ilsSub = document.getElementById('sumValueIls');
  if (ilsSub) ilsSub.textContent = state.fxRate && t.value != null ? '≈ ' + ils(t.value * state.fxRate) : '';
  maybePrefillConverter();
  setCard('sumDay', t.day == null ? '—' : money(t.day, { sign: true }), signClass(t.day));
  document.getElementById('sumDayPct').textContent = pct(t.dayPct);
  document.getElementById('sumDayPct').className = 'card-sub ' + signClass(t.day);
  setCard('sumGain', t.gain == null ? '—' : money(t.gain, { sign: true }), signClass(t.gain));
  document.getElementById('sumGainPct').textContent = pct(t.gainPct);
  document.getElementById('sumGainPct').className = 'card-sub ' + signClass(t.gain);
  // Realised profit lives on its own line: it's money already banked, so
  // folding it into the unrealised figure (and its %) would muddle both.
  const realizedEl = document.getElementById('sumRealized');
  if (realizedEl) {
    const r = state.realizedTotal || 0;
    realizedEl.textContent = r ? money(r, { sign: true }) + ' realised' : '';
    realizedEl.className = 'card-sub realized-sub ' + signClass(r) + (r ? '' : ' hidden');
  }
  setCard('sumCost', money(t.costAll), '');

  renderBanner();
  renderEspp();
  renderSales();
  renderAllocation();
  renderChart();
  renderGainChart();
}

function setCard(id, text, cls) {
  const el = document.getElementById(id);
  el.textContent = text;
  el.className = 'card-value ' + (cls || '');
}

function renderRow(h) {
  const r = computeRow(h);
  const tr = document.createElement('tr');
  const err = state.errors[h.symbol];

  // In pre/post the price IS the extended-hours print, so say so — and show
  // how far it has moved since the regular close.
  const ext = r.q && r.q.extPrice != null && (r.q.marketState === 'PRE' || r.q.marketState === 'POST')
    ? `<span class="ext-line ${signClass(r.q.extChange)}" title="${escapeHtml(
        (r.q.marketState === 'PRE' ? 'Pre-market' : 'After hours') +
          ' price' + (r.q.extTime ? ' at ' + r.q.extTime : '') +
          ' — regular close ' + money(r.q.regularPrice)
      )}">${r.q.marketState === 'PRE' ? 'Pre' : 'Aft'} ${pct(r.q.extChangePercent)}</span>`
    : '';

  // A stale price means the feed didn't answer this round and we're showing the
  // last one we got — worth saying, quietly.
  const staleTip = r.q && r.q.stale
    ? ` class="stale" title="${escapeHtml(
        'Last known price' +
          (r.q.asOf ? ' from ' + new Date(r.q.asOf).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : '') +
          " — the price feed didn't respond just now"
      )}"`
    : '';

  const priceCell = r.price != null ? `<span${staleTip}>${money(r.price)}</span>` + ext
    : err ? `<span class="quote-missing" title="${escapeHtml(err)}">error</span>`
    : `<span class="quote-missing">—</span>`;

  const dayCell = r.q && r.price != null
    ? `<span class="${signClass(r.q.change)}">${money(r.q.change, { sign: true })}<br><span class="pct">${pct(r.q.changePercent)}</span></span>`
    : '—';

  const todayGlCell = r.dayChange != null
    ? `<span class="${signClass(r.dayChange)}">${money(r.dayChange, { sign: true })}</span>`
    : '—';

  const glCell = r.gain != null
    ? `<div class="gl-cell"><span class="${signClass(r.gain)}">${money(r.gain, { sign: true })}</span><span class="pct ${signClass(r.gain)}">${pct(r.gainPct)}</span></div>`
    : '—';

  tr.innerHTML = `
    <td class="left">
      <div class="sym-cell">
        <span class="ticker">${escapeHtml(h.symbol)}${h.espp ? ' <span class="espp-badge">ESPP</span>' : ''}${ratingTag(h.symbol)}</span>
        <span class="name">${escapeHtml(h.name || '')}</span>
      </div>
    </td>
    <td class="num" data-label="Shares">${trimNum(h.shares)}</td>
    <td class="num" data-label="Avg cost">${money(h.cost)}</td>
    <td class="num" data-label="Price">${priceCell}</td>
    <td class="num" data-label="Today">${dayCell}</td>
    <td class="num" data-label="Today's G/L">${todayGlCell}</td>
    <td class="num" data-label="Value">${r.marketValue != null ? money(r.marketValue) : '—'}</td>
    <td class="num" data-label="Gain / loss">${glCell}</td>
    <td class="actions-col"><span class="row-menu${h.espp && esppExpanded ? ' open' : ''}" title="${h.espp ? 'Show lots' : 'Details'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></span></td>
  `;
  const tag = tr.querySelector('.rating-tag');
  if (tag) {
    tag.addEventListener('click', (e) => {
      e.stopPropagation();
      openRating(h);
    });
  }
  if (h.espp) {
    tr.classList.add('espp-row');
    tr.addEventListener('click', () => {
      esppExpanded = !esppExpanded;
      render();
    });
  } else {
    tr.addEventListener('click', () => openStock(h.id));
  }
  return tr;
}

// Table of completed sales. Hidden entirely until there's something in it.
function renderSales() {
  const section = document.getElementById('salesSection');
  const body = document.getElementById('salesBody');
  if (!section || !body) return;

  const sales = state.realized || [];
  section.classList.toggle('hidden', sales.length === 0);
  if (!sales.length) {
    body.innerHTML = '';
    return;
  }

  const total = document.getElementById('salesTotal');
  const r = state.realizedTotal || 0;
  total.textContent = money(r, { sign: true }) + ' realised';
  total.className = 'sales-total ' + signClass(r);

  body.innerHTML = '';
  // Newest first — the most recent sale is the one you want to see.
  for (const sale of [...sales].reverse()) {
    const gainPctVal = sale.cost > 0 ? ((sale.price - sale.cost) / sale.cost) * 100 : null;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="left">
        <div class="sym-cell">
          <span class="ticker">${escapeHtml(sale.symbol)}</span>
          <span class="name">${escapeHtml(sale.name || '')}</span>
        </div>
      </td>
      <td class="num" data-label="Date">${escapeHtml(fmtDate(sale.date))}</td>
      <td class="num" data-label="Shares">${trimNum(sale.shares)}</td>
      <td class="num" data-label="Avg cost">${money(sale.cost)}</td>
      <td class="num" data-label="Sold at">${money(sale.price)}</td>
      <td class="num" data-label="Proceeds">${money(sale.proceeds)}</td>
      <td class="num" data-label="Realised"><div class="gl-cell"><span class="${signClass(sale.gain)}">${money(sale.gain, { sign: true })}</span>${
        gainPctVal != null ? `<span class="pct ${signClass(sale.gain)}">${pct(gainPctVal)}</span>` : ''
      }</div></td>
    `;
    body.appendChild(tr);
  }
}

function renderBanner() {
  document.getElementById('banner').classList.add('hidden');
}

function trimNum(n) {
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: 6 });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
}

// ------------------------------------------------------------- data loading

async function loadPortfolio() {
  const btn = document.getElementById('refreshBtn');
  btn.classList.add('spinning');
  try {
    const res = await fetch('/api/portfolio');
    if (res.status === 401) {
      location.href = '/login'; // session expired
      return;
    }
    const data = await res.json();
    state.holdings = data.holdings || [];
    state.quotes = data.quotes || {};
    state.errors = data.errors || {};
    state.history = data.history || [];
    state.realized = data.realized || [];
    state.realizedTotal = data.realizedTotal || 0;
    state.espp = data.espp || null;
    state.market = data.market || null;
    state.currency = data.settings.currency || 'USD';
    state.hasApiKey = data.settings.hasApiKey;
    document.getElementById('logoutBtn').classList.toggle('hidden', !data.settings.authEnabled);
    state.manualUsdIls = data.settings.usdIls || null;
    // Use the manual rate unless we've already got a live one this session.
    if (state.fxSource !== 'live' && state.manualUsdIls) {
      state.fxRate = state.manualUsdIls;
      state.fxSource = 'manual';
    }
    render();
    renderMarketState();
    stampUpdated();
    loadRatings();
  } catch (e) {
    document.getElementById('banner').textContent = 'Could not reach the server: ' + e.message;
    document.getElementById('banner').classList.remove('hidden');
  } finally {
    btn.classList.remove('spinning');
  }
}

// Badge in the top bar naming the session the prices came from.
function renderMarketState() {
  const el = document.getElementById('marketState');
  if (!el) return;
  const m = state.market;
  if (!m || !m.state) {
    el.classList.add('hidden');
    return;
  }
  el.textContent = m.label || '';
  el.className =
    'mkt-badge ' +
    (m.state === 'REGULAR' ? 'open' : m.state === 'PRE' || m.state === 'POST' ? 'ext' : '');
  el.classList.remove('hidden');
}

function stampUpdated() {
  const now = new Date();
  document.getElementById('lastUpdated').textContent =
    'Updated ' + now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// ------------------------------------------------------------- add holding

const addForm = document.getElementById('addForm');
const symbolInput = document.getElementById('symbolInput');
const sharesInput = document.getElementById('sharesInput');
const costInput = document.getElementById('costInput');
let pendingName = '';

let addNoteTimer = null;
function showAddNote(msg) {
  const el = document.getElementById('addNote');
  el.textContent = msg;
  el.classList.remove('hidden', 'closing');
  clearTimeout(addNoteTimer);
  addNoteTimer = setTimeout(() => {
    el.classList.add('closing');
    setTimeout(() => {
      if (el.classList.contains('closing')) el.classList.add('hidden');
    }, 260);
  }, 4000);
}

addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const errBox = document.getElementById('addError');
  errBox.classList.add('hidden');
  document.getElementById('addNote').classList.add('hidden');
  const symbol = symbolInput.value.trim().toUpperCase();
  const shares = Number(sharesInput.value);
  const cost = Number(costInput.value);
  if (!symbol || !(shares > 0) || !(cost >= 0)) {
    errBox.textContent = 'Enter a symbol, shares greater than 0, and a cost.';
    errBox.classList.remove('hidden');
    return;
  }
  const btn = document.getElementById('addBtn');
  btn.disabled = true;
  try {
    const res = await fetch('/api/holdings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol, shares, cost, name: pendingName }),
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(result.error || 'Failed to add');
    addForm.reset();
    pendingName = '';
    hideSearch();
    closeModals();
    await loadPortfolio();
    showAddNote(
      result.merged
        ? `Merged into ${result.symbol} — now ${trimNum(result.shares)} shares at avg cost ${money(result.cost)}.`
        : `Added ${symbol}.`
    );
  } catch (e2) {
    errBox.textContent = e2.message;
    errBox.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
});

// ------------------------------------------------------------- symbol search

const searchBox = document.getElementById('searchResults');
let searchTimer = null;

symbolInput.addEventListener('input', () => {
  pendingName = '';
  const q = symbolInput.value.trim();
  clearTimeout(searchTimer);
  if (!q || !state.hasApiKey) return hideSearch();
  searchTimer = setTimeout(() => runSearch(q), 280);
});

symbolInput.addEventListener('blur', () => setTimeout(hideSearch, 150));

async function runSearch(q) {
  try {
    const res = await fetch('/api/search?q=' + encodeURIComponent(q));
    if (!res.ok) return hideSearch();
    const { results } = await res.json();
    if (!results || !results.length) return hideSearch();
    searchBox.innerHTML = '';
    for (const r of results) {
      const div = document.createElement('div');
      div.className = 'search-item';
      div.innerHTML = `<span class="sym">${escapeHtml(r.displaySymbol)}</span> <span class="desc">${escapeHtml(r.description)}</span>`;
      div.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        symbolInput.value = r.symbol;
        pendingName = r.description;
        hideSearch();
        sharesInput.focus();
      });
      searchBox.appendChild(div);
    }
    searchBox.classList.remove('hidden');
  } catch {
    hideSearch();
  }
}

function hideSearch() {
  searchBox.classList.add('hidden');
  searchBox.innerHTML = '';
}

// ------------------------------------------------------------- analyst ratings

const RATING_NAMES = ['Strong buy', 'Buy', 'Hold', 'Sell', 'Strong sell'];
let ratingsFor = '';
let ratingsDue = 0;

async function loadRatings() {
  const key = state.hasApiKey ? [...new Set(allHoldings().map((h) => h.symbol))].sort().join() : '';
  if (key === ratingsFor && Date.now() < ratingsDue) return;
  ratingsFor = key;
  ratingsDue = Date.now() + 5 * 60_000;
  if (!key) return;
  try {
    const res = await fetch('/api/ratings');
    if (!res.ok) return;
    const { ratings, complete } = await res.json();
    if (complete) ratingsDue = Date.now() + 6 * 60 * 60_000;
    state.ratings = ratings;
    render();
  } catch {
    // Ratings are an extra; the next refresh after ratingsDue tries again.
  }
}

function ratingTone(label) {
  return /buy/i.test(label) ? 'buy' : /sell/i.test(label) ? 'sell' : 'hold';
}

function analysts(n) {
  return n + (n === 1 ? ' analyst' : ' analysts');
}

function ratingTag(symbol) {
  const r = state.ratings[symbol];
  if (!r) return '';
  return `<button type="button" class="rating-tag ${ratingTone(r.label)}" title="${analysts(r.total)}" aria-label="Analyst rating: ${r.label}, ${analysts(r.total)}">${r.label} · ${r.total}</button>`;
}

function ratingChange(r) {
  if (!r.prev) return 'No earlier month to compare with.';
  const when = new Date(r.prev.period + 'T00:00:00').toLocaleDateString('en-US', { month: 'long' });
  if (r.prev.label !== r.label) return `Was ${r.prev.label} in ${when}.`;
  const diff = r.score - r.prev.score;
  if (Math.abs(diff) < 0.05) return `Little changed since ${when}.`;
  return `Slightly more ${diff > 0 ? 'positive' : 'negative'} than in ${when}.`;
}

function ratingHtml(r) {
  const month = new Date(r.period + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  return (
    `<div class="rating-label ${ratingTone(r.label)}">${r.label}</div>` +
    `<div class="rating-sub">${analysts(r.total)}, ${month}. ${ratingChange(r)}</div>` +
    '<div class="rating-bars">' +
    r.counts
      .map(
        (n, i) =>
          `<div class="rating-bar ${ratingTone(RATING_NAMES[i])}"><span>${RATING_NAMES[i]}</span>` +
          `<span class="rating-track"><i style="width:${(n / r.total) * 100}%"></i></span><b>${n}</b></div>`
      )
      .join('') +
    '</div>' +
    '<p class="hint">The label is the average of these ratings, from Finnhub. Analysts rarely say sell, so a Hold is often lukewarm.</p>'
  );
}

function openRating(h) {
  const r = state.ratings[h.symbol];
  if (!r) return;
  document.getElementById('ratingTitle').textContent = h.symbol + ' analyst rating';
  document.getElementById('ratingBody').innerHTML = ratingHtml(r);
  openModal(document.getElementById('ratingModal'));
}

// ------------------------------------------------------------- stock page

const stockModal = document.getElementById('stockModal');
let stockId = null;

function currentStock() {
  return state.holdings.find((h) => h.id === stockId);
}

function openStock(id) {
  stockId = id;
  if (!currentStock()) return closeModals();
  renderStock();
  openModal(stockModal);
  stockModal.querySelector('.modal').scrollTop = 0;
}

function stockHistory(h) {
  const buys = (Array.isArray(h.buys) ? h.buys : []).map((b) => ({
    date: b.date || '',
    when: b.opening ? 'Before tracking' : b.date ? fmtDateY(b.date) : '—',
    what: 'Bought',
    shares: b.shares,
    price: b.price,
  }));
  const sales = state.realized
    .filter((s) => s.symbol === h.symbol && !String(s.name || '').startsWith('ESPP ·'))
    .map((s) => ({ date: s.date, when: fmtDateY(s.date), what: 'Sold', shares: s.shares, price: s.price, gain: s.gain }));
  return [...buys, ...sales].reverse().sort((a, b) => b.date.localeCompare(a.date));
}

function renderStock() {
  const h = currentStock();
  if (!h) return;
  const r = computeRow(h);
  const total = computeTotals().value;
  const rating = state.ratings[h.symbol];
  const history = stockHistory(h);

  document.getElementById('stockSymbol').textContent = h.symbol;
  document.getElementById('stockName').textContent = h.name || '';

  const extended = r.q && r.q.extPrice != null && (r.q.marketState === 'PRE' || r.q.marketState === 'POST');
  const priceHtml =
    r.price == null
      ? '<div class="stock-price">—</div><div class="stock-move">No price available right now</div>'
      : `<div class="stock-price">${money(r.price)}</div>` +
        `<div class="stock-move"><b class="${signClass(r.q.change)}">${money(r.q.change, { sign: true })} (${pct(r.q.changePercent)})</b> today</div>` +
        (extended
          ? `<div class="stock-move">${r.q.marketState === 'PRE' ? 'Pre-market' : 'After hours'} price, last close ${money(r.q.regularPrice)}</div>`
          : '');

  const row = (label, value, cls = '') => `<div class="row"><span>${label}</span><b class="${cls}">${value}</b></div>`;
  const position = [
    row('Value', money(r.marketValue)),
    r.gain != null && row('Gain / loss', `${money(r.gain, { sign: true })} <small>${pct(r.gainPct)}</small>`, signClass(r.gain)),
    r.dayChange != null && row('Today', money(r.dayChange, { sign: true }), signClass(r.dayChange)),
    row('Shares', trimNum(h.shares)),
    row('Avg cost', money(h.cost)),
    row('Invested', money(r.totalCost)),
    r.marketValue != null && total > 0 && row('Share of portfolio', ((r.marketValue / total) * 100).toFixed(1) + '%'),
  ];

  document.getElementById('stockBody').innerHTML =
    priceHtml +
    `<h3>Your position</h3><div class="stock-list">${position.filter(Boolean).join('')}</div>` +
    (rating ? `<h3>Analyst rating</h3>${ratingHtml(rating)}` : '') +
    (history.length
      ? `<h3>History</h3><div class="stock-list">${history
          .map(
            (e) =>
              `<div class="row"><span>${e.what} ${trimNum(e.shares)} @ ${money(e.price)}<small>${e.when}</small></span>` +
              (e.gain != null
                ? `<b class="${signClass(e.gain)}">${money(e.gain, { sign: true })}</b>`
                : `<b>${money(e.shares * e.price)}</b>`) +
              '</div>'
          )
          .join('')}</div>`
      : '');
}

document.getElementById('openEditBtn').addEventListener('click', () => {
  const h = currentStock();
  if (h) openEdit(h);
});

// ------------------------------------------------------------- edit / delete

const editModal = document.getElementById('editModal');

function openEdit(h) {
  document.getElementById('editId').value = h.id;
  document.getElementById('editTitle').textContent = h.symbol + (h.name ? ' — ' + h.name : '');
  document.getElementById('editShares').value = h.shares;
  document.getElementById('editCost').value = h.cost;
  openModal(editModal);
}

document.getElementById('saveEditBtn').addEventListener('click', async () => {
  const id = document.getElementById('editId').value;
  const shares = Number(document.getElementById('editShares').value);
  const cost = Number(document.getElementById('editCost').value);
  if (!(shares > 0) || !(cost >= 0)) return;
  await fetch('/api/holdings/' + encodeURIComponent(id), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shares, cost }),
  });
  await loadPortfolio();
  openStock(id);
});

document.getElementById('deleteHoldingBtn').addEventListener('click', async () => {
  const id = document.getElementById('editId').value;
  const title = document.getElementById('editTitle').textContent;
  if (!confirm('Delete ' + title + '?')) return;
  await fetch('/api/holdings/' + encodeURIComponent(id), { method: 'DELETE' });
  closeModals();
  await loadPortfolio();
});

// ------------------------------------------------------------- buy more

const moreModal = document.getElementById('moreModal');

document.getElementById('openBuyBtn').addEventListener('click', () => {
  const h = currentStock();
  if (!h) return;
  const q = state.quotes[h.symbol];
  document.getElementById('moreId').value = h.id;
  document.getElementById('moreTitle').textContent = 'Buy more ' + h.symbol;
  document.getElementById('moreHeld').textContent = '(you hold ' + trimNum(h.shares) + ')';
  document.getElementById('moreShares').value = '';
  document.getElementById('morePrice').value = q && q.price ? q.price : '';
  document.getElementById('morePriceHint').textContent = q && q.price ? '(live: ' + money(q.price) + ')' : '';
  document.getElementById('moreDate').value = localToday();
  document.getElementById('moreDate').max = localToday();
  document.getElementById('moreError').classList.add('hidden');
  closeModals();
  openModal(moreModal);
  updateMorePreview();
  setTimeout(() => document.getElementById('moreShares').focus(), 50);
});

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function updateMorePreview() {
  const el = document.getElementById('morePreview');
  const h = state.holdings.find((x) => x.id === document.getElementById('moreId').value);
  const shares = Number(document.getElementById('moreShares').value);
  const price = Number(document.getElementById('morePrice').value);
  if (!h || !(shares > 0) || !(document.getElementById('morePrice').value !== '' && price >= 0)) {
    el.innerHTML = '<span class="muted">Enter shares and a price to see the new average.</span>';
    return;
  }
  const total = h.shares + shares;
  const avg = (h.shares * h.cost + shares * price) / total;
  el.innerHTML =
    `<div class="row"><span>Cost of this buy</span><b>${money(shares * price)}</b></div>` +
    `<div class="row"><span>Shares after</span><b>${trimNum(Math.round(total * 1e6) / 1e6)}</b></div>` +
    `<div class="row"><span>Avg cost</span><b>${money(h.cost)} → ${money(avg)}</b></div>`;
}
document.getElementById('moreShares').addEventListener('input', updateMorePreview);
document.getElementById('morePrice').addEventListener('input', updateMorePreview);

document.getElementById('confirmMoreBtn').addEventListener('click', async () => {
  const btn = document.getElementById('confirmMoreBtn');
  const id = document.getElementById('moreId').value;
  const shares = Number(document.getElementById('moreShares').value);
  const priceRaw = document.getElementById('morePrice').value;
  const price = Number(priceRaw);
  const date = document.getElementById('moreDate').value;

  document.getElementById('moreError').classList.add('hidden');
  if (!(shares > 0)) return showMoreError('Enter how many shares you bought.');
  if (priceRaw === '' || !(price >= 0)) return showMoreError('Enter the price you paid.');

  btn.disabled = true;
  btn.textContent = 'Recording…';
  try {
    const res = await fetch('/api/holdings/' + encodeURIComponent(id) + '/buy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shares, price, date }),
    });
    const j = await res.json();
    if (!res.ok) return showMoreError(j.error || 'Could not record that buy.');
    await loadPortfolio();
    openStock(id);
  } catch (e) {
    showMoreError('Could not reach the server: ' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Record buy';
  }
});

function showMoreError(msg) {
  const err = document.getElementById('moreError');
  err.textContent = msg;
  err.classList.remove('hidden');
}

// ------------------------------------------------------------- sell

const sellModal = document.getElementById('sellModal');

// Prefills the whole position at the current live
// price — the common case is "I sold the lot at roughly what it's worth now".
document.getElementById('openSellBtn').addEventListener('click', () => {
  const h = currentStock();
  if (!h) return;
  const q = state.quotes[h.symbol];

  document.getElementById('sellId').value = h.id;
  document.getElementById('sellTitle').textContent = 'Sell ' + h.symbol;
  document.getElementById('sellHeld').textContent = '(you hold ' + trimNum(h.shares) + ')';
  document.getElementById('sellShares').value = h.shares;
  document.getElementById('sellPrice').value = q && q.price ? q.price : '';
  document.getElementById('sellPriceHint').textContent = q && q.price ? '(live: ' + money(q.price) + ')' : '';
  document.getElementById('sellError').classList.add('hidden');
  closeModals();
  openModal(sellModal);
  updateSellPreview();
});

// Running total of what the sale comes to, so there's no surprise on confirm.
function updateSellPreview() {
  const el = document.getElementById('sellPreview');
  const h = state.holdings.find((x) => x.id === document.getElementById('sellId').value);
  const shares = Number(document.getElementById('sellShares').value);
  const price = Number(document.getElementById('sellPrice').value);
  if (!h || !(shares > 0) || !(price >= 0)) {
    el.innerHTML = '<span class="muted">Enter shares and a price to see the result.</span>';
    return;
  }
  const proceeds = shares * price;
  const gain = (price - h.cost) * shares;
  const gainPct = h.cost > 0 ? ((price - h.cost) / h.cost) * 100 : null;
  const left = h.shares - shares;
  el.innerHTML =
    `<div class="row"><span>Proceeds</span><b>${money(proceeds)}</b></div>` +
    `<div class="row"><span>Realised gain / loss</span><b class="${signClass(gain)}">${money(gain, { sign: true })}` +
    (gainPct != null ? ` <span class="pct">${pct(gainPct)}</span>` : '') +
    `</b></div>` +
    `<div class="row"><span>Shares left</span><b>${
      left <= 1e-9 ? 'none — position closed' : trimNum(Math.round(left * 1e6) / 1e6)
    }</b></div>`;
}
document.getElementById('sellShares').addEventListener('input', updateSellPreview);
document.getElementById('sellPrice').addEventListener('input', updateSellPreview);

document.getElementById('confirmSellBtn').addEventListener('click', async () => {
  const btn = document.getElementById('confirmSellBtn');
  const err = document.getElementById('sellError');
  const id = document.getElementById('sellId').value;
  const shares = Number(document.getElementById('sellShares').value);
  const price = Number(document.getElementById('sellPrice').value);

  err.classList.add('hidden');
  if (!(shares > 0)) return showSellError('Enter how many shares you sold.');
  if (!(price >= 0)) return showSellError('Enter the price you sold at.');

  btn.disabled = true;
  btn.textContent = 'Recording…';
  try {
    const res = await fetch('/api/holdings/' + encodeURIComponent(id) + '/sell', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shares, price }),
    });
    const j = await res.json();
    if (!res.ok) return showSellError(j.error || 'Could not record that sale.');
    await loadPortfolio();
    openStock(id);
  } catch (e) {
    showSellError('Could not reach the server: ' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Record sale';
  }
});

function showSellError(msg) {
  const err = document.getElementById('sellError');
  err.textContent = msg;
  err.classList.remove('hidden');
}

// ------------------------------------------------------------- espp

let esppExpanded = false;

const ESPP_DEFAULTS = {
  plan: { symbol: 'NICE', discount: 15, lookback: true, contribution: 4500, contributions: [], payday: 10, periodMonths: 6, holdMonths: 24 },
  period: { start: '2026-11-01', end: '2027-05-01', startPrice: null, override: null, carryUsd: 0 },
};

// All ESPP lots roll up into one holdings row; the lots show when it's expanded.
function esppHolding() {
  const e = state.espp;
  if (!e || !e.lots.length) return null;
  const shares = e.lots.reduce((t, l) => t + l.shares, 0);
  const paid = e.lots.reduce((t, l) => t + l.shares * l.price, 0);
  const n = e.lots.length;
  return {
    id: '__espp',
    espp: true,
    symbol: e.plan.symbol,
    name: `${n} purchase${n === 1 ? '' : 's'} · tap for lots`,
    shares: Math.round(shares * 1e6) / 1e6,
    cost: shares > 0 ? paid / shares : 0,
  };
}

function allHoldings() {
  const x = esppHolding();
  return x ? [...state.holdings, x] : state.holdings;
}

// Uninvested money in the plan, in USD at the current rate.
function esppCash() {
  const st = state.espp && state.espp.status;
  if (!st) return null;
  const fx = state.fxRate || st.fx;
  if (!fx) return null;
  const carry = state.espp.period.carryUsd || 0;
  return { fx, now: st.contributedIls / fx + carry, atPurchase: st.projectedIls / fx + carry };
}

// What `usd` would buy if purchase day were today.
function esppEstimate(usd) {
  const e = state.espp;
  const q = e && state.quotes[e.plan.symbol];
  if (!q || !q.price || !(usd > 0)) return null;
  const sp = e.period.startPrice;
  const ref = e.plan.lookback && sp ? Math.min(sp, q.price) : q.price;
  const buy = ref * (1 - e.plan.discount / 100);
  const shares = Math.floor(usd / buy);
  const cost = shares * buy;
  const value = shares * q.price;
  return { price: q.price, ref, buy, shares, cost, value, gain: value - cost, leftover: usd - cost };
}

function fmtDateY(dateStr) {
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function daysUntil(dateStr) {
  return Math.round((new Date(dateStr + 'T00:00:00') - new Date(ymd(new Date()) + 'T00:00:00')) / 86400000);
}

function renderLotRow(lot) {
  const r = computeRow({ symbol: state.espp.plan.symbol, shares: lot.shares, cost: lot.price });
  const sellable = lot.sellableFrom <= ymd(new Date());
  const tr = document.createElement('tr');
  tr.className = 'lot-row';
  tr.innerHTML = `
    <td class="left">
      <div class="sym-cell">
        <span class="ticker">Bought ${escapeHtml(fmtDateY(lot.date))}</span>
        <span class="name ${sellable ? 'pos' : ''}">${sellable ? 'Sellable now' : 'Sellable from ' + escapeHtml(fmtDateY(lot.sellableFrom))}</span>
      </div>
    </td>
    <td class="num" data-label="Shares">${trimNum(lot.shares)}</td>
    <td class="num" data-label="Paid">${money(lot.price)}</td>
    <td class="num" data-label="Price">${r.price != null ? money(r.price) : '—'}</td>
    <td class="num" data-label="Today">${r.q && r.price != null ? `<span class="${signClass(r.q.change)}">${money(r.q.change, { sign: true })}<br><span class="pct">${pct(r.q.changePercent)}</span></span>` : '—'}</td>
    <td class="num" data-label="Today's G/L">${r.dayChange != null ? `<span class="${signClass(r.dayChange)}">${money(r.dayChange, { sign: true })}</span>` : '—'}</td>
    <td class="num" data-label="Value">${r.marketValue != null ? money(r.marketValue) : '—'}</td>
    <td class="num" data-label="Gain / loss">${
      r.gain != null
        ? `<div class="gl-cell"><span class="${signClass(r.gain)}">${money(r.gain, { sign: true })}</span><span class="pct ${signClass(r.gain)}">${pct(r.gainPct)}</span></div>`
        : '—'
    }</td>
    <td class="actions-col"><span class="row-menu" title="Sell"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></span></td>
  `;
  tr.addEventListener('click', () => openLot(lot));
  return tr;
}

function renderEspp() {
  const panel = document.getElementById('esppPanel');
  const e = state.espp;
  document.getElementById('esppSetupBtn').textContent = e ? 'Edit ESPP plan…' : 'Set up ESPP…';
  panel.classList.toggle('hidden', !e);
  if (!e) return;

  const st = e.status || {};
  const cash = esppCash();
  const days = daysUntil(e.period.end);
  const started = daysUntil(e.period.start) <= 0;
  document.getElementById('esppPeriod').textContent =
    `${e.plan.symbol} · ${fmtDateY(e.period.start)} → ${fmtDateY(e.period.end)} · ${e.plan.discount}% off${e.plan.lookback ? ', lookback' : ''}`;

  const usd = (n) => (n == null ? '—' : money(n));
  const now = cash ? esppEstimate(cash.now) : null;
  const end = cash ? esppEstimate(cash.atPurchase) : null;
  const q = state.quotes[e.plan.symbol];

  const countdown = st.purchaseDue
    ? '<span class="pos">Purchase day reached</span>'
    : !started
      ? `Starts in ${daysUntil(e.period.start)} day${daysUntil(e.period.start) === 1 ? '' : 's'}`
      : `${days} day${days === 1 ? '' : 's'} to go`;

  const estRows = (est, label) =>
    est
      ? `<div class="row"><span>${label}</span><b>~${trimNum(est.shares)} shares</b></div>` +
        `<div class="row"><span>Worth at today's price</span><b>${money(est.value)}</b></div>` +
        `<div class="row"><span>Built-in gain</span><b class="${signClass(est.gain)}">${money(est.gain, { sign: true })}</b></div>`
      : '';

  let estimate;
  if (!q || !q.price) {
    estimate = `<span class="muted">Waiting for a ${escapeHtml(e.plan.symbol)} price to run the estimate.</span>`;
  } else if (!cash) {
    estimate = '<span class="muted">Needs a USD → ILS rate (⚙ Settings) to run the estimate.</span>';
  } else {
    const ref = end || now;
    estimate =
      (ref
        ? `<div class="row"><span>Buy price ${e.plan.lookback && e.period.startPrice ? `(${100 - e.plan.discount}% of lower of ${money(e.period.startPrice)} / ${money(q.price)})` : `(${100 - e.plan.discount}% of ${money(q.price)})`}</span><b>${money(ref.buy)}</b></div>`
        : '') +
      (now && now.shares > 0 && st.projectedIls > st.contributedIls
        ? estRows(now, 'With the money in now') + '<div class="espp-sep"></div>'
        : '') +
      (end ? estRows(end, `By purchase day (${ils(st.projectedIls)})`) : '');
  }

  const hints = [];
  if (e.plan.lookback && !e.period.startPrice) {
    hints.push(`Add the ${escapeHtml(e.plan.symbol)} price on ${fmtDateY(e.period.start)} (✎) so the lookback can use it.`);
  }
  hints.push('An estimate at today\'s price and exchange rate — both will move by purchase day.');

  document.getElementById('esppBody').innerHTML = `
    <div class="espp-stats">
      <div class="espp-stat">
        <div class="espp-stat-label">In the plan</div>
        <div class="espp-stat-value">${ils(st.contributedIls)}</div>
        <div class="espp-stat-sub">${cash ? '≈ ' + usd(cash.now) : ''}${e.period.carryUsd ? ` · incl. ${money(e.period.carryUsd)} carried` : ''}</div>
      </div>
      <div class="espp-stat">
        <div class="espp-stat-label">Purchase</div>
        <div class="espp-stat-value">${escapeHtml(fmtDate(e.period.end))}</div>
        <div class="espp-stat-sub">${countdown}</div>
      </div>
      <div class="espp-stat">
        <div class="espp-stat-label">Paydays</div>
        <div class="espp-stat-value">${st.paydaysPaid || 0} / ${st.paydaysTotal || 0}</div>
        <div class="espp-stat-sub">${e.period.override != null ? 'set by hand' : st.nextPayday ? 'next ' + escapeHtml(fmtDate(st.nextPayday)) : ''}</div>
      </div>
    </div>
    <div class="sell-preview espp-estimate"><div class="espp-est-head">Estimate</div>${estimate}</div>
    ${st.purchaseDue ? '<button type="button" class="btn primary espp-confirm" id="esppConfirmBtn">Confirm purchase…</button>' : ''}
    <p class="hint">${hints.join(' ')}</p>
  `;
  const confirmBtn = document.getElementById('esppConfirmBtn');
  if (confirmBtn) confirmBtn.addEventListener('click', openPurchase);
}

// ---- plan settings

const esppModal = document.getElementById('esppModal');

function openEsppPlan() {
  const e = state.espp || ESPP_DEFAULTS;
  const v = (id, x) => (document.getElementById(id).value = x == null ? '' : x);
  v('esppSymbol', e.plan.symbol);
  v('esppDiscount', e.plan.discount);
  v('esppContribution', e.plan.contribution);
  v('esppContributionFrom', '');
  v('esppPayday', e.plan.payday);
  renderSchedule(e.plan.contributions);
  v('esppStart', e.period.start);
  v('esppEnd', e.period.end);
  v('esppLookback', e.plan.lookback ? '1' : '0');
  v('esppStartPrice', e.period.startPrice);
  v('esppHold', e.plan.holdMonths);
  v('esppOverride', e.period.override);
  v('esppCarry', e.period.carryUsd || 0);
  document.getElementById('esppRemoveBtn').classList.toggle('hidden', !state.espp);
  document.getElementById('esppError').classList.add('hidden');
  openModal(esppModal);
}

function renderSchedule(list) {
  const el = document.getElementById('esppSchedule');
  const items = (list || []).map((c, i) => {
    const next = list[i + 1];
    const amount = ils(c.amount);
    if (list.length === 1) return `${amount} on every payday.`;
    if (i === 0) return `${amount} until ${fmtDateY(addMonthsYmd(next.from, 0, -1))}`;
    return `${amount} from ${fmtDateY(c.from)}`;
  });
  el.textContent = state.espp
    ? (items.length > 1 ? items.join(' · ') + '. ' : items.join('') + ' ') +
      'To change the amount, enter the new one and the first payday it applies to.'
    : '';
}

document.getElementById('esppEditBtn').addEventListener('click', openEsppPlan);
document.getElementById('esppSetupBtn').addEventListener('click', openEsppPlan);

function showFormError(id, msg) {
  const el = document.getElementById(id);
  el.textContent = msg;
  el.classList.remove('hidden');
}

document.getElementById('esppSaveBtn').addEventListener('click', async () => {
  const g = (id) => document.getElementById(id).value.trim();
  const start = g('esppStart');
  const end = g('esppEnd');
  if (!start || !end || end <= start) return showFormError('esppError', 'The purchase date has to come after the offering start.');
  if (!g('esppSymbol')) return showFormError('esppError', 'Enter the ticker.');
  const amount = g('esppContribution');
  const from = g('esppContributionFrom');
  const amountChanged = !state.espp || Number(amount) !== state.espp.plan.contribution;
  const contribution = amountChanged || from
    ? { contribution: amount, contributionFrom: from || (state.espp ? ymd(new Date()) : null) }
    : {};
  const res = await fetch('/api/espp', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      plan: {
        symbol: g('esppSymbol'),
        discount: g('esppDiscount'),
        lookback: g('esppLookback') === '1',
        ...contribution,
        payday: g('esppPayday'),
        holdMonths: g('esppHold'),
      },
      period: {
        start,
        end,
        startPrice: g('esppStartPrice') || null,
        override: g('esppOverride') === '' ? null : g('esppOverride'),
        carryUsd: g('esppCarry') || 0,
      },
    }),
  });
  if (!res.ok) return showFormError('esppError', (await res.json().catch(() => ({}))).error || 'Could not save the plan.');
  closeModals();
  await loadPortfolio();
});

document.getElementById('esppRemoveBtn').addEventListener('click', async () => {
  if (!confirm('Remove the ESPP plan and its contribution tracking?')) return;
  const res = await fetch('/api/espp', { method: 'DELETE' });
  if (!res.ok) return showFormError('esppError', (await res.json().catch(() => ({}))).error || 'Could not remove the plan.');
  closeModals();
  await loadPortfolio();
});

// ---- purchase day

const purchaseModal = document.getElementById('purchaseModal');

function openPurchase() {
  const e = state.espp;
  const cash = esppCash();
  const est = cash ? esppEstimate(cash.now) : null;
  const q = state.quotes[e.plan.symbol];
  const v = (id, x) => (document.getElementById(id).value = x == null ? '' : x);
  v('buyDate', e.period.end);
  v('buyShares', est ? est.shares : '');
  v('buyPrice', est ? est.buy.toFixed(4) : '');
  v('buyFmv', q && q.price ? q.price : '');
  v('buyLeftover', est ? Math.max(est.leftover, 0).toFixed(2) : '');
  v('buyCarry', '1');
  v('buyNextStart', q && q.price ? q.price : '');
  document.getElementById('buyError').classList.add('hidden');
  openModal(purchaseModal);
  updateBuyPreview();
}

function updateBuyPreview() {
  const n = (id) => Number(document.getElementById(id).value);
  const shares = n('buyShares'), price = n('buyPrice'), fmv = n('buyFmv');
  const el = document.getElementById('buyPreview');
  if (!(shares > 0) || !(price > 0) || !(fmv > 0)) {
    el.innerHTML = '<span class="muted">Enter shares and both prices to see the result.</span>';
    return;
  }
  const hold = state.espp.plan.holdMonths;
  const date = document.getElementById('buyDate').value;
  el.innerHTML =
    `<div class="row"><span>Paid</span><b>${money(shares * price)}</b></div>` +
    `<div class="row"><span>Worth on purchase day</span><b>${money(shares * fmv)}</b></div>` +
    `<div class="row"><span>Discount gain</span><b class="${signClass(fmv - price)}">${money((fmv - price) * shares, { sign: true })}</b></div>` +
    (date ? `<div class="row"><span>Sellable from</span><b>${fmtDateY(addMonthsYmd(date, hold))}</b></div>` : '');
}
['buyShares', 'buyPrice', 'buyFmv', 'buyDate'].forEach((id) => document.getElementById(id).addEventListener('input', updateBuyPreview));

function addMonthsYmd(dateStr, n, days = 0) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1 + n, 1);
  dt.setDate(Math.min(d, new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate()) + days);
  return ymd(dt);
}

document.getElementById('confirmBuyBtn').addEventListener('click', async () => {
  const g = (id) => document.getElementById(id).value;
  const btn = document.getElementById('confirmBuyBtn');
  btn.disabled = true;
  try {
    const res = await fetch('/api/espp/purchase', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: g('buyDate'),
        shares: Number(g('buyShares')),
        price: Number(g('buyPrice')),
        fmv: Number(g('buyFmv')),
        leftoverUsd: Number(g('buyLeftover')) || 0,
        carry: g('buyCarry') === '1',
        nextStartPrice: Number(g('buyNextStart')) || null,
      }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return showFormError('buyError', j.error || 'Could not book the purchase.');
    closeModals();
    await loadPortfolio();
    showAddNote(`Booked ${trimNum(j.lot.shares)} ${state.espp.plan.symbol} shares. Next purchase ${fmtDateY(j.period.end)}.`);
  } finally {
    btn.disabled = false;
  }
});

// ---- a single lot

const lotModal = document.getElementById('lotModal');

function openLot(lot) {
  const e = state.espp;
  const q = state.quotes[e.plan.symbol];
  document.getElementById('lotId').value = lot.id;
  document.getElementById('lotTitle').textContent = `${e.plan.symbol} ESPP · ${fmtDateY(lot.date)}`;
  document.getElementById('lotInfo').innerHTML =
    `<div class="row"><span>Paid / share</span><b>${money(lot.price)}</b></div>` +
    `<div class="row"><span>Market price at purchase</span><b>${money(lot.fmv)}</b></div>` +
    `<div class="row"><span>Discount gain at purchase</span><b class="${signClass(lot.fmv - lot.price)}">${money((lot.fmv - lot.price) * lot.shares, { sign: true })}</b></div>` +
    `<div class="row"><span>Sellable from</span><b>${fmtDateY(lot.sellableFrom)}</b></div>`;
  document.getElementById('lotHeld').textContent = '(lot has ' + trimNum(lot.shares) + ')';
  document.getElementById('lotShares').value = lot.shares;
  document.getElementById('lotPrice').value = q && q.price ? q.price : '';
  document.getElementById('lotPriceHint').textContent = q && q.price ? '(live: ' + money(q.price) + ')' : '';
  const warn = document.getElementById('lotWarn');
  const early = lot.sellableFrom > ymd(new Date());
  warn.textContent = early
    ? `Still inside the holding period until ${fmtDateY(lot.sellableFrom)}. Selling earlier may not be allowed by the trustee, or may be taxed worse.`
    : '';
  warn.classList.toggle('hidden', !early);
  document.getElementById('lotError').classList.add('hidden');
  openModal(lotModal);
  updateLotPreview();
}

function currentLot() {
  const id = document.getElementById('lotId').value;
  return state.espp && state.espp.lots.find((l) => l.id === id);
}

function updateLotPreview() {
  const el = document.getElementById('lotPreview');
  const lot = currentLot();
  const shares = Number(document.getElementById('lotShares').value);
  const price = Number(document.getElementById('lotPrice').value);
  if (!lot || !(shares > 0) || !(price >= 0)) {
    el.innerHTML = '<span class="muted">Enter shares and a price to see the result.</span>';
    return;
  }
  const gain = (price - lot.price) * shares;
  const left = lot.shares - shares;
  el.innerHTML =
    `<div class="row"><span>Proceeds</span><b>${money(shares * price)}</b></div>` +
    `<div class="row"><span>Realised gain / loss</span><b class="${signClass(gain)}">${money(gain, { sign: true })}</b></div>` +
    `<div class="row"><span>Shares left in lot</span><b>${left <= 1e-9 ? 'none — lot closed' : trimNum(Math.round(left * 1e6) / 1e6)}</b></div>`;
}
document.getElementById('lotShares').addEventListener('input', updateLotPreview);
document.getElementById('lotPrice').addEventListener('input', updateLotPreview);

document.getElementById('confirmLotSellBtn').addEventListener('click', async () => {
  const lot = currentLot();
  if (!lot) return;
  const shares = Number(document.getElementById('lotShares').value);
  const price = Number(document.getElementById('lotPrice').value);
  if (!(shares > 0)) return showFormError('lotError', 'Enter how many shares you sold.');
  if (!(price >= 0)) return showFormError('lotError', 'Enter the price you sold at.');
  const res = await fetch('/api/espp/lots/' + encodeURIComponent(lot.id) + '/sell', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shares, price }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) return showFormError('lotError', j.error || 'Could not record that sale.');
  closeModals();
  await loadPortfolio();
});

document.getElementById('deleteLotBtn').addEventListener('click', async () => {
  const lot = currentLot();
  if (!lot || !confirm(`Delete the ${fmtDateY(lot.date)} lot? Use this only to fix a mistake — it leaves no sale on record.`)) return;
  await fetch('/api/espp/lots/' + encodeURIComponent(lot.id), { method: 'DELETE' });
  closeModals();
  await loadPortfolio();
});

// ------------------------------------------------------------- settings

const settingsModal = document.getElementById('settingsModal');

document.getElementById('settingsBtn').addEventListener('click', async () => {
  const res = await fetch('/api/settings');
  const s = await res.json();
  document.getElementById('apiKeyInput').value = '';
  document.getElementById('apiKeyInput').placeholder = s.hasApiKey
    ? 'Key saved — paste a new one to replace it'
    : 'Paste your free API key';
  document.getElementById('currencyInput').value = s.currency || 'USD';
  document.getElementById('usdIlsInput').value = s.usdIls || '';
  openModal(settingsModal);
});

document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
  const apiKey = document.getElementById('apiKeyInput').value.trim();
  const currency = document.getElementById('currencyInput').value;
  const usdIlsVal = parseFloat(document.getElementById('usdIlsInput').value);
  await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey, currency, usdIls: isFinite(usdIlsVal) ? usdIlsVal : undefined }),
  });
  // A manually-set rate should take effect immediately, even over a cached live one.
  state.fxSource = null;
  closeModals();
  await loadPortfolio();
  await loadFxRate();
});

// Import: pick a backup file, validate it, then replace current data.
document.getElementById('importBtn').addEventListener('click', () => {
  document.getElementById('importFile').click();
});

document.getElementById('importFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = ''; // allow re-selecting the same file later
  if (!file) return;

  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    alert('That file is not valid JSON.');
    return;
  }
  if (!data || !Array.isArray(data.holdings)) {
    alert("That doesn't look like a gal_folio backup (no holdings found).");
    return;
  }
  const n = data.holdings.length;
  if (!confirm(`Import ${n} holding${n === 1 ? '' : 's'}?\n\nThis REPLACES your current holdings, history and settings. A backup of the current data is saved first.`)) {
    return;
  }

  const res = await fetch('/api/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await res.json().catch(() => ({}));
  if (!res.ok) {
    alert('Import failed: ' + (result.error || 'unknown error'));
    return;
  }
  state.fxSource = null;
  fxPrefilled = false;
  closeModals();
  await loadPortfolio();
  await loadFxRate();
  showAddNote(`Imported ${result.holdings} holding${result.holdings === 1 ? '' : 's'} from backup.`);
});

// ------------------------------------------------------------- appearance

// Per-device choice, so it lives in localStorage rather than the shared data file.
const THEME_COLORS = { light: '#f2f2f7', dark: '#000000' };

function currentThemeChoice() {
  try {
    const t = localStorage.getItem('gal_theme');
    return t === 'light' || t === 'dark' ? t : 'auto';
  } catch {
    return 'auto';
  }
}

function applyTheme(choice) {
  const root = document.documentElement;
  if (choice === 'auto') delete root.dataset.theme;
  else root.dataset.theme = choice;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    const scheme = m.media.includes('light') ? 'light' : 'dark';
    m.content = THEME_COLORS[choice === 'auto' ? scheme : choice];
  });
  document.querySelectorAll('#appearanceToggle button').forEach((b) =>
    b.classList.toggle('active', b.dataset.themeChoice === choice)
  );
}

document.getElementById('appearanceToggle').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-theme-choice]');
  if (!btn) return;
  const choice = btn.dataset.themeChoice;
  try {
    if (choice === 'auto') localStorage.removeItem('gal_theme');
    else localStorage.setItem('gal_theme', choice);
  } catch {}
  applyTheme(choice);
});

applyTheme(currentThemeChoice());

// ------------------------------------------------------------- modal plumbing

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const sheetQuery = matchMedia('(max-width: 620px)');

// Critically damped by default; bounce only when the gesture carried momentum.
function springTo({ from, to, velocity = 0, response = 0.4, damping = 1, onUpdate, onDone }) {
  const k = (2 * Math.PI / response) ** 2;
  const c = 4 * Math.PI * damping / response;
  let x = from, v = velocity, last = performance.now(), raf = 0;
  const step = (now) => {
    let dt = Math.min((now - last) / 1000, 0.032);
    last = now;
    while (dt > 0) {
      const h = Math.min(dt, 1 / 240);
      v += (-k * (x - to) - c * v) * h;
      x += v * h;
      dt -= h;
    }
    if (Math.abs(x - to) < 0.3 && Math.abs(v) < 8) {
      onUpdate(to);
      if (onDone) onDone();
      return;
    }
    onUpdate(x);
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return { cancel: () => cancelAnimationFrame(raf), get value() { return x; }, get velocity() { return v; } };
}

function project(velocity, rate = 0.998) {
  return (velocity / 1000) * rate / (1 - rate);
}

function rubberband(over, dim, constant = 0.55) {
  return (over * dim * constant) / (dim + constant * Math.abs(over));
}

// The total re-targets from whatever is on screen, so back-to-back refreshes never jump.
let totalAnim = null;
let totalShown = null;
function animateTotal(target) {
  const el = document.getElementById('sumValue');
  if (totalAnim) totalAnim.cancel();
  totalAnim = null;
  if (target == null || totalShown == null || reducedMotion.matches || Math.abs(target - totalShown) < 0.005) {
    totalShown = target;
    return;
  }
  el.textContent = money(totalShown);
  totalAnim = springTo({
    from: totalShown,
    to: target,
    response: 0.6,
    onUpdate: (v) => { totalShown = v; el.textContent = money(v); },
    onDone: () => { totalShown = target; el.textContent = money(target); totalAnim = null; },
  });
}

function showOverlay(m) {
  m.classList.remove('hidden', 'closing');
  m.style.removeProperty('--p');
  const sheet = m.querySelector('.modal');
  sheet.style.transform = '';
}

function openModal(m) {
  document.querySelectorAll('.modal-overlay').forEach((o) => {
    if (o !== m) { o.classList.add('hidden'); o.classList.remove('closing'); }
  });
  showOverlay(m);
}

document.querySelectorAll('[data-open-add]').forEach((b) =>
  b.addEventListener('click', () => {
    document.getElementById('addError').classList.add('hidden');
    openModal(document.getElementById('addModal'));
    setTimeout(() => symbolInput.focus(), 50);
  })
)

function hideOverlay(o) {
  o.classList.add('hidden');
  o.classList.remove('closing');
  o.style.removeProperty('--p');
  o.querySelector('.modal').style.transform = '';
}

function closeModals() {
  document.querySelectorAll('.modal-overlay:not(.hidden):not(.closing)').forEach((o) => {
    if (reducedMotion.matches) { hideOverlay(o); return; }
    o.classList.add('closing');
    setTimeout(() => { if (o.classList.contains('closing')) hideOverlay(o); }, 320);
  });
}
document.querySelectorAll('[data-close-modal]').forEach((b) => b.addEventListener('click', closeModals));
document.querySelectorAll('.modal-overlay').forEach((overlay) => {
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModals(); });
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModals(); });

// Phone sheets follow the finger from the grabber/title, then are thrown by release velocity.
document.querySelectorAll('.modal-overlay').forEach((overlay) => {
  const sheet = overlay.querySelector('.modal');
  const head = sheet.querySelector('.modal-head');
  let drag = null;
  let anim = null;

  const apply = (y) => {
    sheet.style.transform = `translateY(${y}px)`;
    overlay.style.setProperty('--p', String(Math.max(0, 1 - Math.max(y, 0) / sheet.offsetHeight)));
  };

  head.addEventListener('pointerdown', (e) => {
    if (!sheetQuery.matches || e.target.closest('button')) return;
    if (anim) { anim.cancel(); anim = null; }
    const current = new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42;
    sheet.style.animation = 'none';
    head.setPointerCapture(e.pointerId);
    drag = { startY: e.clientY, base: current, y: current, samples: [{ t: e.timeStamp, y: e.clientY }] };
    apply(current);
  });

  head.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const raw = drag.base + (e.clientY - drag.startY);
    drag.y = raw >= 0 ? raw : -rubberband(-raw, sheet.offsetHeight);
    drag.samples.push({ t: e.timeStamp, y: e.clientY });
    if (drag.samples.length > 6) drag.samples.shift();
    apply(drag.y);
  });

  const release = (e) => {
    if (!drag) return;
    const first = drag.samples.find((s) => e.timeStamp - s.t < 120) || drag.samples[0];
    const dt = Math.max(e.timeStamp - first.t, 1);
    const velocity = ((e.clientY - first.y) / dt) * 1000;
    const height = sheet.offsetHeight;
    const dismiss = velocity > 0 || drag.y > height * 0.3
      ? drag.y + project(velocity) > height * 0.5
      : false;
    const from = drag.y;
    drag = null;
    anim = springTo({
      from,
      to: dismiss ? height : 0,
      velocity,
      response: dismiss ? 0.3 : 0.35,
      damping: dismiss ? 1 : 0.8,
      onUpdate: apply,
      onDone: () => {
        anim = null;
        if (dismiss) hideOverlay(overlay);
        sheet.style.animation = '';
        if (!dismiss) { sheet.style.transform = ''; overlay.style.removeProperty('--p'); }
      },
    });
  };
  head.addEventListener('pointerup', release);
  head.addEventListener('pointercancel', release);
});

function syncSegment(t) {
  const a = t.querySelector('button.active');
  if (!a || !t.offsetWidth) return;
  t.style.setProperty('--x', a.offsetLeft + 'px');
  t.style.setProperty('--w', a.offsetWidth + 'px');
  if (!t.classList.contains('has-thumb')) {
    t.classList.add('has-thumb');
    requestAnimationFrame(() => t.classList.add('ready'));
  }
}
document.querySelectorAll('.range-toggle').forEach((t) => {
  syncSegment(t);
  new MutationObserver(() => syncSegment(t)).observe(t, { attributes: true, subtree: true, attributeFilter: ['class'] });
  new ResizeObserver(() => syncSegment(t)).observe(t);
});

document.querySelectorAll('details.foldable').forEach((d) => {
  const summary = d.querySelector(':scope > summary');
  let anim = null;
  summary.addEventListener('click', (e) => {
    if (e.target.closest('.range-toggle')) return;
    e.preventDefault();
    if (reducedMotion.matches) { d.open = !d.open; return; }
    const opening = !d.open || d.dataset.closing === '1';
    const start = d.offsetHeight;
    if (anim) anim.cancel();
    d.classList.add('animating');
    d.dataset.closing = opening ? '' : '1';
    d.open = true;
    const end = opening ? d.scrollHeight : summary.offsetHeight + parseFloat(getComputedStyle(d).paddingTop) + parseFloat(getComputedStyle(d).paddingBottom);
    anim = d.animate({ height: [start + 'px', end + 'px'] }, { duration: 420, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });
    anim.onfinish = () => {
      if (!opening) d.open = false;
      d.dataset.closing = '';
      d.classList.remove('animating');
      anim = null;
    };
    anim.oncancel = () => d.classList.remove('animating');
  });
});

const topbar = document.querySelector('.topbar');
const syncTopbar = () => topbar.classList.toggle('scrolled', window.scrollY > 4);
window.addEventListener('scroll', syncTopbar, { passive: true });
syncTopbar();

function refreshNow() {
  return loadPortfolio().then(scheduleRefresh); // manual refresh restarts the clock
}
document.getElementById('refreshBtn').addEventListener('click', refreshNow);

(() => {
  const main = document.querySelector('main');
  const ptr = document.getElementById('ptr');
  const svg = ptr.querySelector('svg');
  const THRESHOLD = 64;
  const HOLD = 56;
  let startY = 0, startX = 0, pull = 0, tracking = false, pulling = false, busy = false, anim = null;
  let lastY = 0, lastT = 0, velocity = 0;

  const paint = (d) => {
    pull = d;
    main.style.transform = d > 0.5 ? `translateY(${d}px)` : '';
    const p = Math.min(d / THRESHOLD, 1);
    ptr.style.opacity = p;
    if (!busy) svg.style.transform = `rotate(${p * 270}deg) scale(${0.6 + 0.4 * p})`;
    ptr.classList.toggle('armed', d >= THRESHOLD);
  };

  const settle = (to, v = 0) => {
    if (anim) anim.cancel();
    if (reducedMotion.matches) { paint(to); return; }
    anim = springTo({ from: pull, to, velocity: v, response: 0.35, onUpdate: paint, onDone: () => { anim = null; } });
  };

  const blocked = () =>
    busy || window.scrollY > 0 || document.querySelector('.modal-overlay:not(.hidden)');

  window.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || blocked()) return;
    if (anim) { anim.cancel(); anim = null; }
    tracking = true;
    pulling = false;
    startY = lastY = e.touches[0].clientY;
    startX = e.touches[0].clientX;
    lastT = performance.now();
    velocity = 0;
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (!tracking) return;
    const y = e.touches[0].clientY;
    const dy = y - startY;
    if (!pulling) {
      if (Math.abs(e.touches[0].clientX - startX) > Math.abs(dy) || dy <= 0 || window.scrollY > 0) {
        if (Math.abs(dy) > 8 || Math.abs(e.touches[0].clientX - startX) > 8) tracking = false;
        return;
      }
      pulling = true;
    }
    e.preventDefault();
    const now = performance.now();
    if (now > lastT) velocity = ((y - lastY) / (now - lastT)) * 1000;
    lastY = y;
    lastT = now;
    paint(Math.max(0, rubberband(dy, window.innerHeight, 0.5)));
  }, { passive: false });

  const end = () => {
    if (!tracking) return;
    tracking = false;
    if (!pulling) return;
    pulling = false;
    if (pull < THRESHOLD) { settle(0, velocity * 0.3); return; }
    busy = true;
    svg.style.transform = '';
    ptr.classList.add('spinning');
    if (navigator.vibrate) navigator.vibrate(8);
    settle(HOLD);
    refreshNow().finally(() => {
      busy = false;
      ptr.classList.remove('spinning');
      settle(0);
    });
  };
  window.addEventListener('touchend', end);
  window.addEventListener('touchcancel', end);
})();

// ------------------------------------------------------------- allocation donut

const ALLOC_PALETTE = [
  '#0a84ff', '#30d158', '#ff9f0a', '#bf5af2', '#ff453a', '#64d2ff',
  '#ffd60a', '#ff375f', '#5e5ce6', '#66d4cf', '#ac8e68', '#ff6482',
];

// Group holdings by symbol (so multiple lots of the same ticker form one slice)
// and total their market value.
function computeAllocation() {
  const bySym = new Map();
  for (const h of allHoldings()) {
    const r = computeRow(h);
    if (r.marketValue == null || r.marketValue <= 0) continue;
    const key = h.espp ? h.symbol + ' ESPP' : h.symbol;
    const cur = bySym.get(key) || { symbol: key, value: 0 };
    cur.value += r.marketValue;
    bySym.set(key, cur);
  }
  const cash = esppCash();
  if (cash && cash.now > 0) bySym.set('ESPP cash', { symbol: 'ESPP cash', value: cash.now });
  const arr = [...bySym.values()].sort((a, b) => b.value - a.value);
  const total = arr.reduce((s, x) => s + x.value, 0);
  return { arr, total };
}

function ptOnCircle(cx, cy, radius, angleDeg) {
  const rad = (Math.PI / 180) * (angleDeg - 90);
  return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
}

function donutSegment(cx, cy, R, r, startAngle, endAngle) {
  const p1 = ptOnCircle(cx, cy, R, startAngle);
  const p2 = ptOnCircle(cx, cy, R, endAngle);
  const p3 = ptOnCircle(cx, cy, r, endAngle);
  const p4 = ptOnCircle(cx, cy, r, startAngle);
  const large = endAngle - startAngle > 180 ? 1 : 0;
  return (
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} ` +
    `A ${R} ${R} 0 ${large} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} ` +
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)} ` +
    `A ${r} ${r} 0 ${large} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)} Z`
  );
}

function renderAllocation() {
  const donut = document.getElementById('allocDonut');
  const legend = document.getElementById('allocLegend');
  if (!donut || !legend) return;

  const { arr, total } = computeAllocation();
  if (!arr.length || total <= 0) {
    donut.innerHTML = '';
    legend.innerHTML =
      '<div class="chart-empty" style="height:auto;padding:12px 4px">' +
      (state.hasApiKey
        ? 'Add holdings to see how your money is split across them.'
        : 'Add your Finnhub key so live prices can size the breakdown.') +
      '</div>';
    return;
  }

  const cx = 120, cy = 120, R = 104, r = 66;
  let angle = 0;
  let paths = '';
  let legendHtml = '';

  arr.forEach((slice, i) => {
    const frac = slice.value / total;
    const color = ALLOC_PALETTE[i % ALLOC_PALETTE.length];
    const pctStr = (frac * 100).toFixed(1) + '%';
    if (frac >= 0.9999) {
      paths +=
        `<circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="${color}" ` +
        `stroke-width="${R - r}" data-sym="${escapeHtml(slice.symbol)}" data-pct="100.0" />`;
    } else {
      const start = angle;
      const end = angle + frac * 360;
      angle = end;
      paths +=
        `<path class="alloc-slice" d="${donutSegment(cx, cy, R, r, start, end)}" fill="${color}" ` +
        `data-sym="${escapeHtml(slice.symbol)}" data-pct="${(frac * 100).toFixed(1)}" />`;
    }
    legendHtml +=
      `<div class="legend-row" data-sym="${escapeHtml(slice.symbol)}">` +
      `<span class="legend-dot" style="background:${color}"></span>` +
      `<span class="legend-sym">${escapeHtml(slice.symbol)}</span>` +
      `<span class="legend-pct">${pctStr}</span>` +
      `<span class="legend-val">${money(slice.value)}</span>` +
      `</div>`;
  });

  const center =
    `<text x="${cx}" y="${cy - 6}" text-anchor="middle" class="donut-center-label">Total</text>` +
    `<text x="${cx}" y="${cy + 16}" text-anchor="middle" class="donut-center-val">${money(total)}</text>`;

  donut.innerHTML = paths + center;
  legend.innerHTML = legendHtml;
  attachAllocHover(donut, legend, total);
}

// Hovering a slice or legend row highlights it and shows its share in the center.
function attachAllocHover(donut, legend, total) {
  const slices = [...donut.querySelectorAll('[data-sym]')];
  const rows = [...legend.querySelectorAll('.legend-row')];
  const label = donut.querySelector('.donut-center-label');
  const val = donut.querySelector('.donut-center-val');
  const defLabel = label.textContent;
  const defVal = val.textContent;

  function focus(sym) {
    slices.forEach((s) => (s.style.opacity = s.getAttribute('data-sym') === sym ? '1' : '0.28'));
    rows.forEach((row) => row.classList.toggle('active', row.getAttribute('data-sym') === sym));
    const s = slices.find((x) => x.getAttribute('data-sym') === sym);
    if (s) {
      label.textContent = sym;
      val.textContent = s.getAttribute('data-pct') + '%';
    }
  }
  function clear() {
    slices.forEach((s) => (s.style.opacity = '1'));
    rows.forEach((row) => row.classList.remove('active'));
    label.textContent = defLabel;
    val.textContent = defVal;
  }

  slices.forEach((s) => {
    s.addEventListener('mouseenter', () => focus(s.getAttribute('data-sym')));
    s.addEventListener('mouseleave', clear);
  });
  rows.forEach((row) => {
    row.addEventListener('mouseenter', () => focus(row.getAttribute('data-sym')));
    row.addEventListener('mouseleave', clear);
  });
}

// ------------------------------------------------------------- chart

let currentRange = 'all';
let chartPoints = [];
let gainRange = 'all';
let gainChartPoints = [];

function ymd(d) {
  return (
    d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  );
}

function fmtDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function currencySymbol() {
  try {
    return (0).toLocaleString('en-US', { style: 'currency', currency: state.currency }).replace(/[\d.,\s]/g, '') || '$';
  } catch {
    return '$';
  }
}

function shortMoney(n) {
  const sym = currencySymbol();
  const a = Math.abs(n);
  const s = n < 0 ? '-' : '';
  if (a >= 1e6) return s + sym + (a / 1e6).toFixed(1) + 'M';
  if (a >= 1e3) return s + sym + (a / 1e3).toFixed(1) + 'k';
  return s + sym + Math.round(a);
}

function filterByRange(history, range) {
  if (range === 'all') return history.slice();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - Number(range));
  const cut = ymd(cutoff);
  return history.filter((h) => h.date >= cut);
}

function renderChart() {
  const body = document.getElementById('chartBody');
  if (!body) return;
  const points = filterByRange(state.history, currentRange);

  if (points.length === 0) {
    body.innerHTML =
      '<div class="chart-empty">📈 Your value chart builds automatically as you use gal_folio.<br>' +
      (state.hasApiKey
        ? "Today's value is being recorded — check back tomorrow to see the line start."
        : 'Add your Finnhub key in ⚙ Settings to start recording daily values.') +
      '</div>';
    return;
  }
  if (points.length === 1) {
    body.innerHTML =
      '<div class="chart-empty">Only one day recorded so far — ' +
      money(points[0].value) + ' on ' + fmtDate(points[0].date) +
      '.<br>The line appears once there are at least two days of history.</div>';
    return;
  }

  const W = Math.max(body.clientWidth || 800, 320);
  const H = 280;
  const padL = 64, padR = 18, padT = 18, padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const values = points.map((p) => p.value);
  const costs = points.map((p) => (p.cost != null ? p.cost : p.value));
  let min = Math.min(...values, ...costs);
  let max = Math.max(...values, ...costs);
  if (min === max) { min -= 1; max += 1; }
  const rpad = (max - min) * 0.08;
  min -= rpad;
  max += rpad;

  const n = points.length;
  const X = (i) => padL + (i / (n - 1)) * plotW;
  const Y = (v) => padT + plotH - ((v - min) / (max - min)) * plotH;

  const up = points[n - 1].value >= points[0].value;
  const lineColor = up ? 'var(--green)' : 'var(--red)';
  const fillColor = up ? '#30d158' : '#ff453a';

  let linePath = '';
  let costPath = '';
  chartPoints = [];
  points.forEach((p, i) => {
    const px = X(i), py = Y(p.value);
    chartPoints.push({ px, py, date: p.date, value: p.value, cost: p.cost });
    linePath += (i === 0 ? 'M' : 'L') + px.toFixed(1) + ' ' + py.toFixed(1) + ' ';
    const cy = Y(p.cost != null ? p.cost : p.value);
    costPath += (i === 0 ? 'M' : 'L') + px.toFixed(1) + ' ' + cy.toFixed(1) + ' ';
  });
  const baseY = (padT + plotH).toFixed(1);
  const areaPath = linePath + 'L' + X(n - 1).toFixed(1) + ' ' + baseY + ' L' + X(0).toFixed(1) + ' ' + baseY + ' Z';

  const GRID = 4;
  let grid = '';
  for (let g = 0; g <= GRID; g++) {
    const v = min + (g / GRID) * (max - min);
    const gy = Y(v).toFixed(1);
    grid += '<line x1="' + padL + '" y1="' + gy + '" x2="' + (W - padR) + '" y2="' + gy + '" class="grid-line" />';
    grid += '<text x="' + (padL - 8) + '" y="' + gy + '" class="axis-label" dominant-baseline="middle" text-anchor="end">' + shortMoney(v) + '</text>';
  }

  const xIdx = n <= 2 ? [0, n - 1] : [0, Math.floor((n - 1) / 2), n - 1];
  let xlabels = '';
  xIdx.forEach((i) => {
    xlabels += '<text x="' + X(i).toFixed(1) + '" y="' + (H - 8) + '" class="axis-label" text-anchor="middle">' + fmtDate(points[i].date) + '</text>';
  });

  body.innerHTML =
    '<svg id="chartSvg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' +
    '<defs><linearGradient id="valueFill" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="' + fillColor + '" stop-opacity="0.32" />' +
    '<stop offset="1" stop-color="' + fillColor + '" stop-opacity="0" /></linearGradient></defs>' +
    grid + xlabels +
    '<path d="' + areaPath + '" fill="url(#valueFill)" stroke="none" />' +
    '<path d="' + costPath + '" fill="none" stroke="var(--text-dim)" stroke-width="1.5" stroke-dasharray="4 4" opacity="0.7" />' +
    '<path d="' + linePath + '" fill="none" stroke="' + lineColor + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />' +
    '<line id="crosshair" class="crosshair hidden" y1="' + padT + '" y2="' + (padT + plotH) + '" />' +
    '<circle id="hoverDot" class="hover-dot hidden" r="4.5" />' +
    '<rect id="chartOverlay" x="' + padL + '" y="' + padT + '" width="' + plotW + '" height="' + plotH + '" fill="transparent" />' +
    '</svg>' +
    '<div class="chart-legend"><span class="lg-value" style="color:' + lineColor + '">— Value</span><span>- - Invested</span></div>' +
    '<div id="chartTip" class="chart-tip hidden"></div>';

  attachChartHover(body);
}

function attachChartHover(body) {
  const svg = document.getElementById('chartSvg');
  const overlay = document.getElementById('chartOverlay');
  const dot = document.getElementById('hoverDot');
  const cross = document.getElementById('crosshair');
  const tip = document.getElementById('chartTip');
  if (!svg || !overlay) return;

  overlay.addEventListener('mousemove', (e) => {
    // Map the mouse position into SVG user-space via the element's own transform
    // matrix. This is robust to CSS scaling and avoids dividing by a measured
    // width (which some renderers report as 0).
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const loc = pt.matrixTransform(ctm.inverse());
    const mx = loc.x;
    let best = Infinity, sel = null;
    for (const p of chartPoints) {
      const d = Math.abs(p.px - mx);
      if (d < best) { best = d; sel = p; }
    }
    if (!sel) return;

    dot.setAttribute('cx', sel.px);
    dot.setAttribute('cy', sel.py);
    dot.classList.remove('hidden');
    cross.setAttribute('x1', sel.px);
    cross.setAttribute('x2', sel.px);
    cross.classList.remove('hidden');

    // Map the selected point back to screen coords, then to body-relative px.
    const bodyRect = body.getBoundingClientRect();
    const back = svg.createSVGPoint();
    back.x = sel.px;
    back.y = sel.py;
    const screenPos = back.matrixTransform(ctm);
    const cssX = screenPos.x - bodyRect.left;
    const cssY = screenPos.y - bodyRect.top;
    const gain = sel.cost != null ? sel.value - sel.cost : null;
    tip.innerHTML =
      '<div class="tip-date">' + fmtDate(sel.date) + '</div>' +
      '<div class="tip-val">' + money(sel.value) + '</div>' +
      (gain != null ? '<div class="tip-gain ' + signClass(gain) + '">' + money(gain, { sign: true }) + ' vs invested</div>' : '');
    tip.style.left = cssX + 'px';
    tip.style.top = cssY - 14 + 'px';
    tip.classList.remove('hidden');
  });

  overlay.addEventListener('mouseleave', () => {
    dot.classList.add('hidden');
    cross.classList.add('hidden');
    tip.classList.add('hidden');
  });
}

// Gain/loss over time = value - cost basis at each snapshot. Unlike the value
// chart, buying more doesn't move this line (value and cost rise together), so
// it shows real profit/loss. Green above the zero line, red below.
function renderGainChart() {
  const body = document.getElementById('gainChartBody');
  if (!body) return;

  const points = filterByRange(state.history, gainRange)
    .map((p) => {
      // Unrealised plus everything already banked, so the curve doesn't drop by
      // the profit you took when you sold. Snapshots from before the first sale
      // have no `realized` field, which is correctly nothing banked yet.
      const unreal = p.value != null && p.cost != null ? p.value - p.cost : null;
      const gain = unreal != null ? unreal + (Number(p.realized) || 0) : null;
      const pctVal = gain != null && p.cost > 0 ? (gain / p.cost) * 100 : null;
      return { date: p.date, gain, pct: pctVal };
    })
    .filter((p) => p.gain != null);

  if (points.length === 0) {
    body.innerHTML =
      '<div class="chart-empty">📈 Your profit/loss curve builds automatically as you use gal_folio.<br>' +
      (state.hasApiKey ? "Today's figure is recorded — check back tomorrow for the line." : 'Add your Finnhub key to start recording.') +
      '</div>';
    return;
  }
  if (points.length === 1) {
    body.innerHTML =
      '<div class="chart-empty">Only one day recorded so far — ' +
      money(points[0].gain, { sign: true }) + ' on ' + fmtDate(points[0].date) +
      '.<br>The line appears once there are at least two days.</div>';
    return;
  }

  const W = Math.max(body.clientWidth || 800, 320);
  const H = 280;
  const padL = 64, padR = 18, padT = 18, padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const gains = points.map((p) => p.gain);
  let dataMin = Math.min(0, ...gains); // always keep the zero line in view
  let dataMax = Math.max(0, ...gains);
  if (dataMin === dataMax) { dataMin -= 1; dataMax += 1; }
  const rpad = (dataMax - dataMin) * 0.1;
  const min = dataMin - rpad;
  const max = dataMax + rpad;

  const n = points.length;
  const X = (i) => padL + (i / (n - 1)) * plotW;
  const Y = (v) => padT + plotH - ((v - min) / (max - min)) * plotH;
  const zeroY = Y(0);

  let linePath = '';
  gainChartPoints = [];
  points.forEach((p, i) => {
    const px = X(i), py = Y(p.gain);
    gainChartPoints.push({ px, py, date: p.date, gain: p.gain, pct: p.pct });
    linePath += (i === 0 ? 'M' : 'L') + px.toFixed(1) + ' ' + py.toFixed(1) + ' ';
  });
  const areaPath =
    linePath + 'L' + X(n - 1).toFixed(1) + ' ' + zeroY.toFixed(1) + ' L' + X(0).toFixed(1) + ' ' + zeroY.toFixed(1) + ' Z';

  let grid = '';
  const GRID = 4;
  for (let g = 0; g <= GRID; g++) {
    const v = min + (g / GRID) * (max - min);
    const gy = Y(v).toFixed(1);
    grid += '<line x1="' + padL + '" y1="' + gy + '" x2="' + (W - padR) + '" y2="' + gy + '" class="grid-line" />';
    grid += '<text x="' + (padL - 8) + '" y="' + gy + '" class="axis-label" dominant-baseline="middle" text-anchor="end">' + shortMoney(v) + '</text>';
  }
  const xIdx = n <= 2 ? [0, n - 1] : [0, Math.floor((n - 1) / 2), n - 1];
  let xlabels = '';
  xIdx.forEach((i) => {
    xlabels += '<text x="' + X(i).toFixed(1) + '" y="' + (H - 8) + '" class="axis-label" text-anchor="middle">' + fmtDate(points[i].date) + '</text>';
  });

  // Clip the fill/line into an above-zero (green) and below-zero (red) half —
  // this two-tones the chart without computing zero-crossings by hand.
  const defs =
    '<defs>' +
    '<clipPath id="gainPos"><rect x="0" y="' + padT + '" width="' + W + '" height="' + Math.max(0, zeroY - padT).toFixed(1) + '"/></clipPath>' +
    '<clipPath id="gainNeg"><rect x="0" y="' + zeroY.toFixed(1) + '" width="' + W + '" height="' + Math.max(0, padT + plotH - zeroY).toFixed(1) + '"/></clipPath>' +
    '<linearGradient id="gainFillPos" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#30d158" stop-opacity="0.32" /><stop offset="1" stop-color="#30d158" stop-opacity="0.02" /></linearGradient>' +
    '<linearGradient id="gainFillNeg" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ff453a" stop-opacity="0.32" /><stop offset="1" stop-color="#ff453a" stop-opacity="0.02" /></linearGradient>' +
    '</defs>';

  body.innerHTML =
    '<svg id="gainSvg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' +
    defs + grid + xlabels +
    '<path d="' + areaPath + '" fill="url(#gainFillPos)" clip-path="url(#gainPos)" />' +
    '<path d="' + areaPath + '" fill="url(#gainFillNeg)" clip-path="url(#gainNeg)" />' +
    '<line x1="' + padL + '" y1="' + zeroY.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + zeroY.toFixed(1) + '" class="zero-line" />' +
    '<path d="' + linePath + '" fill="none" stroke="var(--green)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" clip-path="url(#gainPos)" />' +
    '<path d="' + linePath + '" fill="none" stroke="var(--red)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" clip-path="url(#gainNeg)" />' +
    '<line id="gainCross" class="crosshair hidden" y1="' + padT + '" y2="' + (padT + plotH) + '" />' +
    '<circle id="gainDot" class="hover-dot hidden" r="4.5" />' +
    '<rect id="gainOverlay" x="' + padL + '" y="' + padT + '" width="' + plotW + '" height="' + plotH + '" fill="transparent" />' +
    '</svg>' +
    '<div id="gainTip" class="chart-tip hidden"></div>';

  attachGainHover(body);
}

function attachGainHover(body) {
  const svg = document.getElementById('gainSvg');
  const overlay = document.getElementById('gainOverlay');
  const dot = document.getElementById('gainDot');
  const cross = document.getElementById('gainCross');
  const tip = document.getElementById('gainTip');
  if (!svg || !overlay) return;

  overlay.addEventListener('mousemove', (e) => {
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const mx = pt.matrixTransform(ctm.inverse()).x;
    let best = Infinity, sel = null;
    for (const p of gainChartPoints) {
      const d = Math.abs(p.px - mx);
      if (d < best) { best = d; sel = p; }
    }
    if (!sel) return;

    dot.setAttribute('cx', sel.px);
    dot.setAttribute('cy', sel.py);
    dot.classList.remove('hidden');
    cross.setAttribute('x1', sel.px);
    cross.setAttribute('x2', sel.px);
    cross.classList.remove('hidden');

    const bodyRect = body.getBoundingClientRect();
    const back = svg.createSVGPoint();
    back.x = sel.px;
    back.y = sel.py;
    const screenPos = back.matrixTransform(ctm);
    tip.innerHTML =
      '<div class="tip-date">' + fmtDate(sel.date) + '</div>' +
      '<div class="tip-val ' + signClass(sel.gain) + '">' + money(sel.gain, { sign: true }) + '</div>' +
      (sel.pct != null ? '<div class="tip-gain ' + signClass(sel.gain) + '">' + pct(sel.pct) + '</div>' : '');
    tip.style.left = screenPos.x - bodyRect.left + 'px';
    tip.style.top = screenPos.y - bodyRect.top - 14 + 'px';
    tip.classList.remove('hidden');
  });

  overlay.addEventListener('mouseleave', () => {
    dot.classList.add('hidden');
    cross.classList.add('hidden');
    tip.classList.add('hidden');
  });
}

document.getElementById('rangeToggle').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-range]');
  if (!btn) return;
  e.preventDefault(); // it sits inside the panel's <summary>, which would otherwise fold

  currentRange = btn.dataset.range;
  document.querySelectorAll('#rangeToggle button').forEach((b) => b.classList.toggle('active', b === btn));
  renderChart();
});

// Folded panels have no width, so draw the chart once it's actually visible.
document.getElementById('valueChartPanel').addEventListener('toggle', (e) => {
  if (e.target.open) renderChart();
});

document.getElementById('gainRangeToggle').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-range]');
  if (!btn) return;
  gainRange = btn.dataset.range;
  document.querySelectorAll('#gainRangeToggle button').forEach((b) => b.classList.toggle('active', b === btn));
  renderGainChart();
});

// Click a column header to sort. Same header again flips direction; text sorts
// ascending first, numbers descending first (largest at the top).
document.querySelector('#holdingsTable thead').addEventListener('click', (e) => {
  const th = e.target.closest('th.sortable');
  if (!th) return;
  const key = th.dataset.sort;
  if (sortKey === key) {
    sortDir = sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    sortKey = key;
    sortDir = key === 'symbol' ? 'asc' : 'desc';
  }
  render();
});

document.getElementById('sortSelect').addEventListener('change', (e) => {
  sortKey = e.target.value || null;
  sortDir = sortKey === 'symbol' ? 'asc' : 'desc';
  render();
});

document.getElementById('sortDirBtn').addEventListener('click', () => {
  if (!sortKey) return;
  sortDir = sortDir === 'asc' ? 'desc' : 'asc';
  render();
});

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    renderChart();
    renderGainChart();
  }, 150);
});

// ------------------------------------------------------------- fx converter

const usdInput = document.getElementById('usdInput');
const ilsInput = document.getElementById('ilsInput');
let fxPrefilled = false;

async function loadFxRate() {
  try {
    const res = await fetch('/api/fxrate?from=USD&to=ILS');
    if (!res.ok) throw new Error('unavailable');
    const j = await res.json();
    if (!j.rate) throw new Error('unavailable');
    state.fxRate = j.rate;
    state.fxUpdated = j.updated;
    state.fxSource = 'live';
  } catch {
    // Live rate blocked or unavailable — fall back to the manual rate.
    if (state.manualUsdIls) {
      state.fxRate = state.manualUsdIls;
      state.fxSource = 'manual';
    }
  }
  renderFx();
  render(); // refresh the ILS sub-line under Total Value
}

function fxDate(s) {
  try {
    return new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function renderFx() {
  const el = document.getElementById('fxRate');
  if (!state.fxRate) {
    el.textContent = 'USD → ILS · set a rate in ⚙ Settings';
    return;
  }
  const suffix =
    state.fxSource === 'live'
      ? ' · live' + (state.fxUpdated ? ', updated ' + fxDate(state.fxUpdated) : '')
      : ' · manual (edit in ⚙)';
  el.innerHTML = 'USD → ILS · <b>1 USD = ₪' + state.fxRate.toFixed(3) + '</b>' + suffix;
  maybePrefillConverter();
  syncFromUsd();
}

function syncFromUsd() {
  if (!state.fxRate) return;
  const usd = parseFloat(usdInput.value);
  ilsInput.value = isFinite(usd) ? (usd * state.fxRate).toFixed(2) : '';
}

function syncFromIls() {
  if (!state.fxRate) return;
  const v = parseFloat(ilsInput.value);
  usdInput.value = isFinite(v) ? (v / state.fxRate).toFixed(2) : '';
}

// Prefill the USD box with the current portfolio value the first time we can,
// so ILS immediately shows what the whole portfolio is worth in shekels.
function maybePrefillConverter() {
  if (fxPrefilled || !state.fxRate) return;
  const t = computeTotals();
  if (t.value == null) return;
  usdInput.value = t.value.toFixed(2);
  fxPrefilled = true;
  syncFromUsd();
}

usdInput.addEventListener('input', syncFromUsd);
ilsInput.addEventListener('input', syncFromIls);

// ------------------------------------------------------------- boot

loadPortfolio();
loadFxRate();
// Auto-refresh prices. Pre-market, regular hours and after hours all move, so
// poll every 60s through all three; once the market is fully shut there's
// nothing new to fetch, so back off to 5 minutes.
function refreshDelay() {
  const st = state.market && state.market.state;
  return st === 'CLOSED' ? 5 * 60_000 : 60_000;
}

let refreshTimer = null;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    await loadPortfolio();
    scheduleRefresh(); // re-read the state each time — sessions change under us
  }, refreshDelay());
}
scheduleRefresh();

// Phones freeze timers in a backgrounded tab, so a re-opened home-screen app
// would otherwise show whatever the price was when you last looked. Re-fetch
// the moment it comes back to the foreground.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') loadPortfolio().then(scheduleRefresh);
});

setInterval(loadFxRate, 60 * 60 * 1000);
