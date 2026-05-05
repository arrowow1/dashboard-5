/* =========================================================================
   ARROWOW Analytics Dashboard
   Live Google Sheets data → block-layout parser → overview + persona drilldown
   ========================================================================= */

// --------------------------- CONFIGURATION ---------------------------
const DEFAULT_CONFIG = {
  sheetId: '1GsRwXXvWMVikwKFQGEb35XbmNesprPJyp5SyTAVWtn0',
  tabName: '',  // empty = first tab (gid=0)
};

const STORAGE_KEY = 'arrowow-dashboard-config-v2';
const PAGE_SIZE = 6;

// ---------------------------- STATE ----------------------------------
const state = {
  config: loadConfig(),
  rawRows: [],
  allPersonas: [],          // master roster from the sheet
  periods: [],              // sorted, Overall first
  currentPeriod: null,
  sortBy: 'views',
  page: 1,
  view: 'overview',         // 'overview' | 'detail'
  detailPersona: null,
  detailSort: { col: 'month', dir: 'desc' },
};

// ---------------------------- BOOTSTRAP ------------------------------
document.addEventListener('DOMContentLoaded', init);

async function init() {
  bindUI();
  await loadAndRender();
}

function bindUI() {
  document.getElementById('period-select').addEventListener('change', (e) => {
    state.currentPeriod = e.target.value;
    state.page = 1;
    render();
  });

  document.getElementById('sort-select').addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    render();
  });

  document.getElementById('refresh-btn').addEventListener('click', loadAndRender);

  // Logo / "home" link returns to overview
  document.getElementById('home-link').addEventListener('click', (e) => {
    e.preventDefault();
    showOverview();
  });

  const settingsModal = document.getElementById('settings-modal');
  document.getElementById('settings-btn').addEventListener('click', openSettings);
  document.getElementById('settings-close').addEventListener('click', closeSettings);
  document.getElementById('settings-cancel').addEventListener('click', closeSettings);
  document.getElementById('settings-save').addEventListener('click', saveSettings);
  settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) closeSettings();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeSettings();
      if (state.view === 'detail') showOverview();
    }
  });
}

// ---------------------------- DEBUG ---------------------------------
const DEBUG = new URLSearchParams(location.search).has('debug');
function dbg(label, data) {
  if (!DEBUG) return;
  const panel = ensureDebugPanel();
  const entry = document.createElement('div');
  entry.style.cssText = 'border-bottom:1px solid rgba(255,255,255,0.06);padding:8px 0;font-family:"IBM Plex Mono",monospace;font-size:11px;line-height:1.5';
  const t = new Date().toLocaleTimeString();
  let body = '';
  if (data instanceof Error) body = `<span style="color:#fca5a5">${escapeHTML(data.name)}: ${escapeHTML(data.message)}</span>`;
  else if (typeof data === 'string') body = `<span style="color:#cbd5e1;white-space:pre-wrap;word-break:break-all">${escapeHTML(data.slice(0, 800))}${data.length > 800 ? '…' : ''}</span>`;
  else if (data !== undefined) body = `<span style="color:#67e8f9">${escapeHTML(JSON.stringify(data, null, 2).slice(0, 800))}</span>`;
  entry.innerHTML = `<span style="color:#64748b">${t}</span> <span style="color:#22d3ee;font-weight:600">${escapeHTML(label)}</span>${body ? '<br>' + body : ''}`;
  panel.querySelector('[data-log]').appendChild(entry);
  panel.scrollTop = panel.scrollHeight;
  console.log('[DBG]', label, data);
}
function ensureDebugPanel() {
  let p = document.getElementById('debug-panel');
  if (p) return p;
  p = document.createElement('div');
  p.id = 'debug-panel';
  p.style.cssText = 'position:fixed;bottom:0;left:0;right:0;max-height:50vh;overflow-y:auto;background:#04070d;border-top:2px solid #22d3ee;z-index:9999;padding:12px 16px;color:#fff;font-size:12px';
  p.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
      <strong style="color:#22d3ee;font-family:Manrope,sans-serif">🔍 Debug Log</strong>
      <button onclick="this.closest('#debug-panel').remove()" style="background:transparent;border:1px solid rgba(255,255,255,0.2);color:#fff;padding:4px 10px;border-radius:6px;cursor:pointer">Close</button>
    </div>
    <div data-log></div>`;
  document.body.appendChild(p);
  return p;
}

// ---------------------------- DATA LOADING ---------------------------
async function loadAndRender() {
  showSkeletons();
  clearStatus();
  dbg('config', state.config);
  try {
    const [csv, avatarMap] = await Promise.all([
      fetchSheetCSV(state.config.sheetId, state.config.tabName),
      fetchAvatarMap(state.config.sheetId),
    ]);
    dbg('csv length', csv.length);

    const grid = parseCSV(csv);
    dbg('grid', { rows: grid.length });

    const records = parseGridToRecords(grid);
    dbg('records', { count: records.length, personas: state.allPersonas });

    if (Object.keys(avatarMap).length) {
      records.forEach(r => { if (avatarMap[r.persona]) r.avatar = avatarMap[r.persona]; });
    }

    state.rawRows = records;
    state.periods = derivePeriods(state.rawRows);

    if (!state.currentPeriod || !state.periods.includes(state.currentPeriod)) {
      state.currentPeriod = pickDefaultPeriod(state.periods);
    }

    populatePeriodSelect();
    render();
    updateLastUpdated();

    if (!records.length) {
      showError(
        'Connected to your sheet, but no persona blocks were detected. ' +
        'Each persona block must have a header like "Ava Sinclair Instagram" ' +
        'with the row directly underneath starting with "Month".'
      );
    }
  } catch (err) {
    console.error(err);
    dbg('❌ ERROR', err);
    showError(err.message || 'Failed to load data from Google Sheet.');
    renderEmptyState();
  }
}

async function fetchSheetCSV(sheetId, tabName) {
  const tab = (tabName || '').trim();
  const url = tab
    ? `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tab)}`
    : `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=0`;

  dbg('fetching', url);

  if (location.protocol === 'file:') {
    throw new Error(
      'You are opening this dashboard from a local file (file://). Browsers block external requests from local files. ' +
      'Run a local server: in this folder run "python3 -m http.server 8080", then visit http://localhost:8080.'
    );
  }

  let res;
  try {
    res = await fetch(url, { cache: 'no-store' });
  } catch (e) {
    dbg('fetch threw', e);
    throw new Error('Network error fetching the sheet. Check internet, ad-blockers, or use HTTP not file://.');
  }

  dbg('response status', res.status);

  if (!res.ok) {
    throw new Error(`Sheet fetch returned HTTP ${res.status}. The sheet must be shared as "Anyone with the link can view".`);
  }
  const text = await res.text();
  if (text.trim().startsWith('<')) {
    dbg('got HTML response (sharing issue)', text.slice(0, 200));
    throw new Error('Sheet returned an HTML page, not CSV — the sheet is NOT publicly viewable. Share → General access → Anyone with the link → Viewer.');
  }
  return text;
}

async function fetchAvatarMap(sheetId) {
  try {
    const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=Personas`;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return {};
    const text = await res.text();
    if (text.trim().startsWith('<')) return {};
    const grid = parseCSV(text);
    const map = {};
    for (const row of grid) {
      const name = (row[0] || '').trim();
      const url  = (row[1] || '').trim();
      if (name && url && !/^persona$/i.test(name)) map[name] = url;
    }
    return map;
  } catch {
    return {};
  }
}

// ---------------------------- CSV PARSER -----------------------------
/**
 * Robust CSV parser. Returns a 2D array of cell strings — keeps empty rows.
 */
function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { inQuotes = false; }
      } else { field += c; }
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ',') { row.push(field.trim()); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field.trim()); field = '';
        rows.push(row);
        row = [];
      } else { field += c; }
    }
  }
  if (field !== '' || row.length) {
    row.push(field.trim());
    rows.push(row);
  }
  return rows;
}

// ---------------------------- BLOCK-LAYOUT PARSER --------------------
const PLATFORM_PATTERNS = [
  { name: 'Instagram', regex: /\binstagram\b/i },
  { name: 'TikTok',    regex: /\btik\s*tok\b/i },
  { name: 'Facebook',  regex: /\bfacebook\b/i },
  { name: 'YouTube',   regex: /\byou\s*tube\b/i },
  // Add new platforms here — they'll be picked up automatically:
  // { name: 'Twitter', regex: /\b(twitter|x)\b/i },
  // { name: 'Threads', regex: /\bthreads\b/i },
];

const MONTH_NAMES = [
  'january','february','march','april','may','june',
  'july','august','september','october','november','december'
];

const MONTH_RANK = MONTH_NAMES.reduce((m, n, i) => (m[n] = i + 1, m), {});

/**
 * Detect a platform header cell. Returns { persona, platform } or null.
 * Strips leading numbering, normalizes whitespace, matches platform keywords.
 */
function detectPlatformHeader(cell) {
  if (!cell) return null;
  const cleaned = String(cell).replace(/^\s*\d+[\.\)]\s*/, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  for (const { name, regex } of PLATFORM_PATTERNS) {
    if (regex.test(cleaned)) {
      const persona = cleaned.replace(regex, '').trim();
      if (persona.length >= 2) return { persona, platform: name };
    }
  }
  return null;
}

function isMonthCell(cell) {
  if (!cell) return false;
  return MONTH_NAMES.includes(String(cell).toLowerCase().trim());
}

/**
 * Recognise summary rows ("Overall", "Character Total", etc.) so the parser
 * skips them. The new sheet format has these as decorative summary rows we
 * recompute from raw monthly data anyway.
 */
function isSummaryRowCell(cell) {
  if (!cell) return false;
  const s = String(cell).toLowerCase().trim();
  return s === 'overall' || s === 'all-time' || s === 'character total' || s === 'total';
}

function titleMonth(s) {
  s = String(s).toLowerCase().trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Walks the 2D grid, detects every persona-platform block, emits flat records.
 * - Skips summary rows (Overall, Character Total) — we recompute these client-side
 *   so summary-row errors in the sheet can't pollute the dashboard
 * - Treats truly-empty cells (all numerics blank) as "no record"
 * - Treats explicit 0 values as valid data
 * - Adds every detected persona to `state.allPersonas` even if all months blank
 */
function parseGridToRecords(grid) {
  const records = [];
  const personaRoster = new Set();
  if (!grid || !grid.length) {
    state.allPersonas = [];
    return records;
  }

  const year = new Date().getFullYear();

  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      const cell = grid[r][c];
      const header = detectPlatformHeader(cell);
      if (!header) continue;

      const subHeaderRow = grid[r + 1] || [];
      if (String(subHeaderRow[c] || '').toLowerCase().trim() !== 'month') continue;

      // Persona detected — add to roster regardless of data
      personaRoster.add(header.persona);

      // Walk down the block, looking for monthly rows. Summary rows are
      // simply skipped (we keep scanning past them, since the new sheet
      // structure has them mixed in).
      let monthsRead = 0;
      let consecutiveBlanks = 0;
      for (let dr = 2; dr <= 80 && monthsRead < 12; dr++) {
        const dataRow = grid[r + dr];
        if (!dataRow) break;
        const monthCell = dataRow[c];

        // Skip summary rows (Overall, Character Total)
        if (isSummaryRowCell(monthCell)) continue;

        if (!isMonthCell(monthCell)) {
          // Stop scanning if we've read months and now hit a non-month cell
          // (we're past the block). Also tolerate a few consecutive blanks.
          if (monthsRead > 0) {
            consecutiveBlanks++;
            if (consecutiveBlanks > 2) break;
            continue;
          }
          if (monthCell === '' || monthCell == null) continue;
          break;
        }
        consecutiveBlanks = 0;

        const month       = titleMonth(monthCell);
        const followersRaw   = dataRow[c + 1];
        const viewsRaw       = dataRow[c + 2];
        const engagementRaw  = dataRow[c + 3];
        const notes       = (dataRow[c + 4] || '').trim();

        const followers   = parseNum(followersRaw);
        const views       = parseNum(viewsRaw);
        const engagement  = parseNum(engagementRaw);

        // Has any cell been intentionally filled? (cell is non-empty, even if 0)
        const hasAnyValue = !isBlank(followersRaw) || !isBlank(viewsRaw) || !isBlank(engagementRaw);

        if (hasAnyValue) {
          records.push({
            persona:      header.persona,
            platform:     header.platform,
            period:       `${month} ${year}`,
            month:        month,
            year:         year,
            monthRank:    MONTH_RANK[month.toLowerCase()],
            followers, views, interactions: engagement,
            notes,
            avatar:       '',
            active:       true,
          });
        }
        monthsRead++;
      }
    }
  }

  state.allPersonas = Array.from(personaRoster);
  return records;
}

function isBlank(v) {
  return v == null || String(v).trim() === '';
}

function parseNum(v) {
  if (v == null) return 0;
  const s = String(v).trim();
  if (s === '') return 0;
  const n = parseFloat(s.replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

// ---------------------------- PERIOD HANDLING ------------------------
function derivePeriods(rows) {
  const set = new Set(rows.map(r => r.period).filter(Boolean));
  const periods = Array.from(set);

  const sortKey = (p) => {
    if (p.toLowerCase() === 'overall') return -1;
    const parts = p.trim().split(/\s+/);
    const m = MONTH_RANK[parts[0]?.toLowerCase()] || 0;
    const y = parseInt(parts[1], 10) || new Date().getFullYear();
    return y * 100 + m;
  };
  periods.sort((a, b) => {
    const ra = sortKey(a), rb = sortKey(b);
    if (ra === -1) return -1;
    if (rb === -1) return 1;
    return rb - ra;
  });
  if (!periods.some(p => p.toLowerCase() === 'overall')) {
    periods.unshift('Overall');
  }
  return periods;
}

function pickDefaultPeriod(periods) {
  // Prefer the most recent month (Overall is at index 0, so [1] is most recent)
  const firstMonth = periods.find(p => p.toLowerCase() !== 'overall');
  return firstMonth || periods[0] || null;
}

/**
 * Returns the period label that comes BEFORE the given one (one month earlier)
 * for MoM growth calcs. Returns null if none exists.
 */
function previousPeriod(period) {
  if (!period || period.toLowerCase() === 'overall') return null;
  const idx = state.periods.indexOf(period);
  if (idx === -1 || idx + 1 >= state.periods.length) return null;
  const prev = state.periods[idx + 1];
  return prev && prev.toLowerCase() !== 'overall' ? prev : null;
}

// ---------------------------- AGGREGATION ----------------------------
/**
 * Returns one summary row per persona for the given period.
 * Includes personas with no data (hasData: false → faded card).
 * For "Overall": views & interactions sum across all months;
 * followers = sum of latest followers per platform.
 */
function aggregateForPeriod(period) {
  const isOverall = !period || period.toLowerCase() === 'overall';
  const filtered = isOverall ? state.rawRows : state.rawRows.filter(r => r.period === period);

  const byPersona = new Map();

  // Seed roster
  for (const personaName of state.allPersonas) {
    byPersona.set(personaName, makeAggBucket(personaName));
  }

  for (const r of filtered) {
    if (!byPersona.has(r.persona)) byPersona.set(r.persona, makeAggBucket(r.persona));
    const agg = byPersona.get(r.persona);
    agg.hasData = true;
    if (r.avatar && !agg.avatar) agg.avatar = r.avatar;
    agg.views        += r.views;
    agg.interactions += r.interactions;
    if (isOverall) {
      const key = r.platform || '_default';
      const existing = agg.platforms.find(p => (p.platform || '_default') === key);
      if (existing) {
        existing.views        += r.views;
        existing.interactions += r.interactions;
        // Keep latest followers per platform: pick the highest-rank month seen
        if (r.monthRank > existing._latestRank) {
          existing.followers   = r.followers;
          existing._latestRank = r.monthRank;
        }
      } else {
        agg.platforms.push({
          platform: r.platform, views: r.views, followers: r.followers,
          interactions: r.interactions, _latestRank: r.monthRank
        });
      }
    } else {
      agg.followers += r.followers;
      agg.platforms.push({
        platform: r.platform, views: r.views, followers: r.followers,
        interactions: r.interactions
      });
    }
  }

  if (isOverall) {
    for (const agg of byPersona.values()) {
      agg.followers = agg.platforms.reduce((s, p) => s + p.followers, 0);
    }
  }
  return Array.from(byPersona.values());
}

function makeAggBucket(name) {
  return {
    persona: name, avatar: '', hasData: false,
    views: 0, followers: 0, interactions: 0,
    platforms: [],
  };
}

/** Calculate % change between two values; returns { kind, pct }. */
function calcGrowth(curr, prev) {
  // "NEW" only when there's literally no prior data — not just a 0 month
  if (prev == null) {
    if (curr > 0) return { kind: 'new', pct: null };
    return { kind: 'flat', pct: 0 };
  }
  if (prev === 0) {
    if (curr > 0) return { kind: 'up', pct: null }; // recovered from 0 — show ▲ but no useful %
    return { kind: 'flat', pct: 0 };
  }
  const pct = ((curr - prev) / prev) * 100;
  if (pct > 0.5)  return { kind: 'up',   pct };
  if (pct < -0.5) return { kind: 'down', pct };
  return { kind: 'flat', pct };
}

// ---------------------------- VIEW: OVERVIEW -------------------------
function showOverview() {
  state.view = 'overview';
  state.detailPersona = null;
  document.getElementById('overview-view').classList.remove('hidden');
  document.getElementById('persona-detail-view').classList.add('hidden');
  document.getElementById('persona-detail-view').innerHTML = '';
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function render() {
  if (state.view === 'detail') {
    renderDetail();
    return;
  }

  if (!state.rawRows.length) {
    renderEmptyState();
    return;
  }
  const period = state.currentPeriod;
  const personas = aggregateForPeriod(period);
  const prevPeriod = previousPeriod(period);
  const prevPersonas = prevPeriod ? aggregateForPeriod(prevPeriod) : [];
  const prevByName = new Map(prevPersonas.map(p => [p.persona, p]));

  // Attach growth info per persona
  for (const p of personas) {
    const prev = prevByName.get(p.persona);
    p.growth = {
      views:        calcGrowth(p.views,        prev?.views),
      followers:    calcGrowth(p.followers,    prev?.followers),
      interactions: calcGrowth(p.interactions, prev?.interactions),
    };
    // Composite "growth" sort key — average of view/follower growth
    const pcts = [p.growth.views, p.growth.followers, p.growth.interactions]
      .map(g => (g.pct ?? 0));
    p._growthScore = pcts.reduce((a, b) => a + b, 0) / pcts.length;
  }

  // Sort
  const sorted = [...personas].sort((a, b) => {
    if (a.hasData !== b.hasData) return a.hasData ? -1 : 1;
    if (state.sortBy === 'name')   return a.persona.localeCompare(b.persona);
    if (state.sortBy === 'growth') return (b._growthScore || 0) - (a._growthScore || 0);
    return (b[state.sortBy] || 0) - (a[state.sortBy] || 0);
  });

  // Combined totals
  const totals = sorted.reduce((acc, p) => {
    acc.views        += p.views;
    acc.followers    += p.followers;
    acc.interactions += p.interactions;
    if (p.hasData) acc.active++;
    return acc;
  }, { views: 0, followers: 0, interactions: 0, active: 0 });

  const prevTotals = prevPersonas.reduce((acc, p) => {
    acc.views        += p.views;
    acc.followers    += p.followers;
    acc.interactions += p.interactions;
    return acc;
  }, { views: 0, followers: 0, interactions: 0 });

  document.getElementById('dashboard-subtitle-period').textContent = period;
  document.getElementById('total-views').textContent        = formatNum(totals.views);
  document.getElementById('total-followers').textContent    = formatNum(totals.followers);
  document.getElementById('total-interactions').textContent = formatNum(totals.interactions);
  document.getElementById('active-count').textContent       = `${totals.active} / ${sorted.length} Active`;

  // Combined deltas
  setDelta('delta-views',        calcGrowth(totals.views,        prevTotals.views));
  setDelta('delta-followers',    calcGrowth(totals.followers,    prevTotals.followers));
  setDelta('delta-interactions', calcGrowth(totals.interactions, prevTotals.interactions));

  renderPersonaGrid(sorted);
}

function setDelta(elId, growth) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (state.currentPeriod?.toLowerCase() === 'overall') {
    el.innerHTML = '';
    return;
  }
  if (growth.kind === 'new') {
    el.className = 'metric-delta metric-delta--up';
    el.innerHTML = `<svg width="10" height="10" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24"><polyline points="6 12 10 16 18 8"/></svg> NEW`;
  } else if (growth.kind === 'up') {
    el.className = 'metric-delta metric-delta--up';
    const pctText = growth.pct != null ? `${growth.pct.toFixed(1)}% MoM` : 'recovered';
    el.innerHTML = `<svg width="10" height="10" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24"><polyline points="18 15 12 9 6 15"/></svg> ${pctText}`;
  } else if (growth.kind === 'down') {
    el.className = 'metric-delta metric-delta--down';
    el.innerHTML = `<svg width="10" height="10" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg> ${Math.abs(growth.pct).toFixed(1)}% MoM`;
  } else {
    el.className = 'metric-delta metric-delta--flat';
    el.innerHTML = `<span style="opacity:0.6">— flat</span>`;
  }
}

function renderPersonaGrid(personas) {
  const grid = document.getElementById('persona-grid');
  grid.innerHTML = '';

  if (!personas.length) {
    grid.innerHTML = `
      <div class="col-span-full text-center py-16 text-slate-500">
        <p class="text-sm">No personas found for <strong class="text-slate-300">${escapeHTML(state.currentPeriod)}</strong>.</p>
      </div>`;
    document.getElementById('pagination').classList.add('hidden');
    document.getElementById('pagination-info').textContent = '';
    return;
  }

  const totalPages = Math.max(1, Math.ceil(personas.length / PAGE_SIZE));
  if (state.page > totalPages) state.page = totalPages;
  const start = (state.page - 1) * PAGE_SIZE;
  const pageItems = personas.slice(start, start + PAGE_SIZE);

  pageItems.forEach((p, idx) => {
    const card = document.createElement('div');
    card.className = 'persona-card card-enter' + (p.hasData ? '' : ' persona-card--inactive');
    card.style.animationDelay = `${idx * 60}ms`;
    card.innerHTML = personaCardHTML(p);
    card.addEventListener('click', () => openDetail(p.persona));
    card.addEventListener('mousemove', (e) => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      card.style.setProperty('--my', `${e.clientY - rect.top}px`);
    });
    grid.appendChild(card);
  });

  renderPagination(totalPages);
  document.getElementById('pagination-info').textContent =
    `Showing ${start + 1}–${Math.min(start + PAGE_SIZE, personas.length)} of ${personas.length}`;
}

function personaCardHTML(p) {
  const avatar = p.avatar
    ? `<img src="${escapeHTML(p.avatar)}" alt="${escapeHTML(p.persona)}" class="persona-avatar" onerror="this.outerHTML='<div class=&quot;persona-avatar-fallback&quot;>${escapeHTML(initials(p.persona))}</div>'" loading="lazy" />`
    : `<div class="persona-avatar-fallback">${escapeHTML(initials(p.persona))}</div>`;

  const platforms = p.platforms.filter(x => x.platform);
  const platformStrip = platforms.length
    ? `<div class="platform-strip mt-1">${platforms.map(pl => `<span class="platform-pill">${escapeHTML(pl.platform)}</span>`).join('')}</div>`
    : '';

  const growthChip = p.hasData && p.growth && state.currentPeriod?.toLowerCase() !== 'overall'
    ? growthChipHTML(p.growth.views)
    : '';

  return `
    <div class="persona-header">
      ${avatar}
      <div class="persona-name">${escapeHTML(p.persona)}</div>
      ${growthChip}
    </div>
    ${platformStrip}
    <div class="persona-stats">
      ${statRowHTML('Views / Impressions',
        '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
        p.views)}
      ${statRowHTML('Followers / Subscribers',
        '<path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/>',
        p.followers)}
      ${statRowHTML('Engagement',
        '<path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>',
        p.interactions)}
    </div>
    <div class="persona-footer ${p.hasData ? '' : 'persona-footer--inactive'}">
      ${p.hasData
        ? `<span>View full details</span>
           <svg width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>`
        : `<span style="color:#475569">No data for ${escapeHTML(state.currentPeriod)}</span>`
      }
    </div>
  `;
}

function statRowHTML(label, svgPaths, value) {
  return `
    <div class="persona-stat">
      <div class="persona-stat-icon">
        <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">${svgPaths}</svg>
      </div>
      <div class="persona-stat-text">
        <span class="persona-stat-label">${label}</span>
        <span class="persona-stat-value">${formatNum(value)}</span>
      </div>
    </div>
  `;
}

function growthChipHTML(g) {
  if (g.kind === 'new')  return `<span class="growth-chip growth-chip--new">★ NEW</span>`;
  if (g.kind === 'up')   return `<span class="growth-chip growth-chip--up">▲ ${g.pct != null ? g.pct.toFixed(0) + '%' : ''}</span>`;
  if (g.kind === 'down') return `<span class="growth-chip growth-chip--down">▼ ${Math.abs(g.pct).toFixed(0)}%</span>`;
  return `<span class="growth-chip growth-chip--flat">— flat</span>`;
}

function renderPagination(totalPages) {
  const pag = document.getElementById('pagination');
  if (totalPages <= 1) { pag.classList.add('hidden'); return; }
  pag.classList.remove('hidden');
  pag.classList.add('flex');
  pag.innerHTML = '';

  const mkBtn = (label, page, opts = {}) => {
    const b = document.createElement('button');
    b.className = 'page-btn' + (opts.active ? ' active' : '');
    b.disabled = !!opts.disabled;
    b.innerHTML = label;
    b.addEventListener('click', () => {
      state.page = page;
      render();
      window.scrollTo({ top: document.getElementById('personas-section').offsetTop - 40, behavior: 'smooth' });
    });
    return b;
  };

  pag.appendChild(mkBtn('‹ Prev', state.page - 1, { disabled: state.page === 1 }));
  for (let i = 1; i <= totalPages; i++) {
    pag.appendChild(mkBtn(String(i), i, { active: i === state.page }));
  }
  pag.appendChild(mkBtn('Next ›', state.page + 1, { disabled: state.page === totalPages }));
}

function renderEmptyState() {
  const grid = document.getElementById('persona-grid');
  grid.innerHTML = `
    <div class="col-span-full text-center py-16 text-slate-500">
      <p class="text-sm">No data yet. Open <button onclick="document.getElementById('settings-btn').click()" class="text-accent underline">Settings</button> to configure your Google Sheet.</p>
    </div>`;
  ['total-views','total-followers','total-interactions'].forEach(id => document.getElementById(id).textContent = '0');
  ['delta-views','delta-followers','delta-interactions'].forEach(id => document.getElementById(id).innerHTML = '');
  document.getElementById('active-count').textContent = '0 / 0 Active';
  document.getElementById('dashboard-subtitle-period').textContent = '—';
}

function showSkeletons() {
  const grid = document.getElementById('persona-grid');
  grid.innerHTML = Array.from({ length: 6 }).map(() => '<div class="skeleton-card"></div>').join('');
}

// ---------------------------- VIEW: PERSONA DETAIL -------------------
function openDetail(personaName) {
  state.view = 'detail';
  state.detailPersona = personaName;
  state.detailSort = { col: 'monthRank', dir: 'desc' };
  document.getElementById('overview-view').classList.add('hidden');
  document.getElementById('persona-detail-view').classList.remove('hidden');
  renderDetail();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderDetail() {
  const view = document.getElementById('persona-detail-view');
  const personaName = state.detailPersona;
  if (!personaName) { showOverview(); return; }

  // Build all-time history for this persona
  const personaRecords = state.rawRows.filter(r => r.persona === personaName);
  const overall = aggregateForPeriod('Overall').find(p => p.persona === personaName) || makeAggBucket(personaName);
  const platforms = overall.platforms.filter(p => p.platform);

  // Per-month totals (across platforms)
  const monthlyMap = new Map();
  for (const r of personaRecords) {
    if (!monthlyMap.has(r.period)) {
      monthlyMap.set(r.period, {
        period: r.period, month: r.month, monthRank: r.monthRank,
        views: 0, followers: 0, interactions: 0, platforms: [],
      });
    }
    const row = monthlyMap.get(r.period);
    row.views        += r.views;
    row.followers    += r.followers;
    row.interactions += r.interactions;
    row.platforms.push({ platform: r.platform, views: r.views, followers: r.followers, interactions: r.interactions });
  }

  // Sorted list of monthly rows per current sort
  const monthly = Array.from(monthlyMap.values());
  sortDetailRows(monthly);

  // Sparkline data — always chronological for the chart
  const sparkSorted = [...monthly].sort((a, b) => a.monthRank - b.monthRank);

  // Avatar
  const avatarHTML = overall.avatar
    ? `<img src="${escapeHTML(overall.avatar)}" alt="${escapeHTML(personaName)}" class="w-20 h-20 rounded-full object-cover border-2 border-cyan-400/30 flex-shrink-0" onerror="this.outerHTML='<div class=&quot;persona-avatar-fallback&quot; style=&quot;width:80px;height:80px;font-size:1.6rem&quot;>${escapeHTML(initials(personaName))}</div>'" />`
    : `<div class="persona-avatar-fallback" style="width:80px;height:80px;font-size:1.6rem;flex-shrink:0">${escapeHTML(initials(personaName))}</div>`;

  // Latest month (for headline metrics)
  const latest = sparkSorted[sparkSorted.length - 1];
  const prev   = sparkSorted[sparkSorted.length - 2];
  const headlineGrowth = latest && prev ? {
    views:        calcGrowth(latest.views, prev.views),
    followers:    calcGrowth(latest.followers, prev.followers),
    interactions: calcGrowth(latest.interactions, prev.interactions),
  } : null;

  view.innerHTML = `
    <div class="fade-in">
      <button class="back-btn mb-6" id="back-to-overview">
        <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
        Back to overview
      </button>

      <!-- Persona hero -->
      <section class="detail-section">
        <div class="flex items-start gap-5 flex-wrap">
          ${avatarHTML}
          <div class="flex-1 min-w-0">
            <h2 class="font-display font-extrabold text-3xl sm:text-4xl tracking-tight">${escapeHTML(personaName)}</h2>
            <p class="text-sm text-slate-400 mt-1">
              ${platforms.length} platform${platforms.length === 1 ? '' : 's'} · ${monthly.length} month${monthly.length === 1 ? '' : 's'} of data
            </p>
            <div class="platform-strip mt-3">
              ${platforms.map(p => `<span class="platform-badge platform-badge--${p.platform.toLowerCase()}">${escapeHTML(p.platform)}</span>`).join('')}
            </div>
          </div>
        </div>
      </section>

      <!-- Headline metrics: All-time + latest month deltas -->
      <section class="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        ${headlineMetricHTML('Total Views', overall.views, headlineGrowth?.views, latest?.views)}
        ${headlineMetricHTML('Current Followers', overall.followers, headlineGrowth?.followers, latest?.followers)}
        ${headlineMetricHTML('Total Engagement', overall.interactions, headlineGrowth?.interactions, latest?.interactions)}
      </section>

      <!-- Trend chart -->
      <section class="detail-section">
        <div class="flex items-center justify-between mb-4 flex-wrap gap-3">
          <div>
            <h3 class="font-display font-bold text-lg">Monthly Trend</h3>
            <p class="text-xs text-slate-500">Views per month across all platforms</p>
          </div>
          <div class="text-xs text-slate-500 font-mono">${sparkSorted.length} data point${sparkSorted.length === 1 ? '' : 's'}</div>
        </div>
        <div id="sparkline-container">${renderSparkline(sparkSorted, 'views')}</div>
      </section>

      <!-- Monthly breakdown table -->
      <section class="detail-section">
        <div class="flex items-center justify-between mb-4 flex-wrap gap-3">
          <h3 class="font-display font-bold text-lg">Monthly Breakdown</h3>
          <p class="text-xs text-slate-500">Click any column header to sort</p>
        </div>
        <div class="overflow-x-auto">
          <table class="detail-table">
            <thead>
              <tr>
                ${detailThHTML('Month',     'monthRank')}
                ${detailThHTML('Views',     'views')}
                ${detailThHTML('Followers', 'followers')}
                ${detailThHTML('Engagement','interactions')}
                <th>Platforms</th>
              </tr>
            </thead>
            <tbody>
              ${monthly.length ? monthly.map(rowDetailHTML).join('') : `<tr><td colspan="5" style="text-align:center;color:#64748b;padding:2rem">No monthly data yet</td></tr>`}
            </tbody>
          </table>
        </div>
      </section>

      <!-- Per-platform breakdown (all-time) -->
      <section class="detail-section">
        <h3 class="font-display font-bold text-lg mb-4">Platform Breakdown <span class="text-xs text-slate-500 font-normal ml-2">(all-time)</span></h3>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          ${platforms.map(p => `
            <div class="detail-tile">
              <div class="flex items-center justify-between mb-3">
                <span class="platform-badge platform-badge--${p.platform.toLowerCase()}">${escapeHTML(p.platform)}</span>
              </div>
              <div class="grid grid-cols-3 gap-2 text-center">
                <div>
                  <div class="text-[10px] uppercase tracking-wider text-slate-500">Views</div>
                  <div class="font-mono font-semibold text-sm mt-1">${formatNum(p.views)}</div>
                </div>
                <div>
                  <div class="text-[10px] uppercase tracking-wider text-slate-500">Followers</div>
                  <div class="font-mono font-semibold text-sm mt-1">${formatNum(p.followers)}</div>
                </div>
                <div>
                  <div class="text-[10px] uppercase tracking-wider text-slate-500">Engagement</div>
                  <div class="font-mono font-semibold text-sm mt-1">${formatNum(p.interactions)}</div>
                </div>
              </div>
            </div>
          `).join('') || '<p class="text-sm text-slate-500">No platform data available.</p>'}
        </div>
      </section>
    </div>
  `;

  document.getElementById('back-to-overview').addEventListener('click', showOverview);

  // Wire up column header sorting
  view.querySelectorAll('th[data-sort]').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.dataset.sort;
      if (state.detailSort.col === col) {
        state.detailSort.dir = state.detailSort.dir === 'asc' ? 'desc' : 'asc';
      } else {
        state.detailSort.col = col;
        state.detailSort.dir = col === 'monthRank' ? 'desc' : 'desc';
      }
      renderDetail();
    });
  });
}

function detailThHTML(label, col) {
  const active = state.detailSort.col === col;
  const arrow = active ? (state.detailSort.dir === 'asc' ? '▲' : '▼') : '';
  return `<th data-sort="${col}" class="${active ? 'sort-active' : ''}">${label}<span class="sort-arrow">${arrow}</span></th>`;
}

function sortDetailRows(rows) {
  const { col, dir } = state.detailSort;
  rows.sort((a, b) => {
    const av = a[col] ?? 0;
    const bv = b[col] ?? 0;
    return dir === 'asc' ? av - bv : bv - av;
  });
}

function rowDetailHTML(row) {
  const platformPills = row.platforms.filter(p => p.platform).map(p =>
    `<span class="platform-pill" style="font-size:0.6rem">${escapeHTML(p.platform)}: ${formatNum(p.views)}</span>`
  ).join(' ');
  return `
    <tr>
      <td>${escapeHTML(row.month)}</td>
      <td>${formatNum(row.views)}</td>
      <td>${formatNum(row.followers)}</td>
      <td>${formatNum(row.interactions)}</td>
      <td><div class="platform-strip">${platformPills}</div></td>
    </tr>
  `;
}

function headlineMetricHTML(label, value, growth, latestVal) {
  let deltaHTML = '';
  if (growth) {
    if (growth.kind === 'new')        deltaHTML = `<div class="metric-delta metric-delta--up">★ NEW THIS MONTH</div>`;
    else if (growth.kind === 'up')    deltaHTML = `<div class="metric-delta metric-delta--up">▲ ${growth.pct != null ? growth.pct.toFixed(1) + '%' : 'recovered'} vs last month</div>`;
    else if (growth.kind === 'down')  deltaHTML = `<div class="metric-delta metric-delta--down">▼ ${Math.abs(growth.pct).toFixed(1)}% vs last month</div>`;
    else                              deltaHTML = `<div class="metric-delta metric-delta--flat">— flat vs last month</div>`;
  }
  return `
    <div class="detail-tile">
      <div class="text-xs uppercase tracking-wider text-slate-400">${label}</div>
      <div class="font-mono font-semibold text-3xl mt-2 mb-1">${formatNum(value)}</div>
      ${latestVal != null ? `<div class="text-[11px] text-slate-500">Latest month: <span class="text-slate-300 font-mono">${formatNum(latestVal)}</span></div>` : ''}
      ${deltaHTML}
    </div>
  `;
}

// ---------------------------- SPARKLINE ------------------------------
/**
 * SVG sparkline. `data` = sorted-by-month rows, `field` = property to plot.
 */
function renderSparkline(data, field) {
  if (!data.length) {
    return `<div class="text-center text-sm text-slate-500 py-6">No trend data yet.</div>`;
  }
  const W = 700, H = 100, P = 8; // padding
  const values = data.map(d => d[field] || 0);
  const max = Math.max(...values, 1);
  const min = 0;
  const xStep = data.length > 1 ? (W - 2 * P) / (data.length - 1) : 0;

  const points = values.map((v, i) => {
    const x = P + i * xStep;
    const y = H - P - ((v - min) / (max - min || 1)) * (H - 2 * P);
    return [x, y, v, data[i].month];
  });

  const pathD = points.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt[0].toFixed(1)} ${pt[1].toFixed(1)}`).join(' ');
  const areaD = `${pathD} L ${points[points.length - 1][0].toFixed(1)} ${H - P} L ${points[0][0].toFixed(1)} ${H - P} Z`;

  const dots = points.map((pt, i) =>
    `<circle class="sparkline-dot${i === points.length - 1 ? ' sparkline-dot--current' : ''}" cx="${pt[0].toFixed(1)}" cy="${pt[1].toFixed(1)}" r="${i === points.length - 1 ? 5 : 3}"><title>${escapeHTML(pt[3])}: ${formatNum(pt[2])}</title></circle>`
  ).join('');

  const labels = points.map((pt, i) =>
    `<text x="${pt[0].toFixed(1)}" y="${H - P + 14}" text-anchor="middle" fill="#64748b" font-size="9" font-family="IBM Plex Mono, monospace">${escapeHTML(pt[3].slice(0, 3))}</text>`
  ).join('');

  return `
    <svg viewBox="0 0 ${W} ${H + 20}" preserveAspectRatio="none" class="sparkline">
      <defs>
        <linearGradient id="spark-gradient" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%"  stop-color="#22d3ee" stop-opacity="0.3"/>
          <stop offset="100%" stop-color="#22d3ee" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <path d="${areaD}" class="sparkline-area"/>
      <path d="${pathD}" class="sparkline-line"/>
      ${dots}
      ${labels}
    </svg>
  `;
}

// ---------------------------- SETTINGS / CONFIG ----------------------
function loadConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    return { ...DEFAULT_CONFIG, ...(saved || {}) };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}
function saveConfig(cfg) { localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg)); }

function openSettings() {
  document.getElementById('cfg-sheet-id').value = state.config.sheetId;
  document.getElementById('cfg-tab-name').value = state.config.tabName;
  const modal = document.getElementById('settings-modal');
  modal.classList.remove('hidden'); modal.classList.add('flex');
}
function closeSettings() {
  const modal = document.getElementById('settings-modal');
  modal.classList.add('hidden'); modal.classList.remove('flex');
}
async function saveSettings() {
  const sheetId = document.getElementById('cfg-sheet-id').value.trim();
  const tabName = document.getElementById('cfg-tab-name').value.trim();
  if (!sheetId) { alert('Please provide a Sheet ID.'); return; }
  state.config = { sheetId, tabName };
  saveConfig(state.config);
  closeSettings();
  await loadAndRender();
}

// ---------------------------- UI HELPERS -----------------------------
function populatePeriodSelect() {
  const sel = document.getElementById('period-select');
  sel.innerHTML = state.periods.map(p =>
    `<option value="${escapeHTML(p)}" ${p === state.currentPeriod ? 'selected' : ''}>${escapeHTML(p)}</option>`
  ).join('');
}

function showError(msg) {
  const banner = document.getElementById('status-banner');
  banner.classList.remove('hidden');
  banner.innerHTML = `
    <div class="status-error">
      <svg class="w-5 h-5 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
      <div><strong class="block mb-1">Could not load data</strong><span>${escapeHTML(msg)}</span></div>
    </div>`;
}
function clearStatus() {
  const banner = document.getElementById('status-banner');
  banner.classList.add('hidden');
  banner.innerHTML = '';
}
function updateLastUpdated() {
  const now = new Date();
  document.getElementById('last-updated').textContent =
    `Last updated · ${now.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
}

// ---------------------------- UTILITIES ------------------------------
function formatNum(n) {
  if (n == null || isNaN(n)) return '0';
  return Math.round(n).toLocaleString('en-US');
}
function initials(name) {
  return name.split(/\s+/).map(s => s[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || '?';
}
function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}
