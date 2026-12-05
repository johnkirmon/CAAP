(() => {
  'use strict';

  // --- Utilities ---
  const $ = (id) => document.getElementById(id);
  const todayISO = () => new Date().toISOString().slice(0, 10);
  const shiftDaysISO = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const money = (v) => '₹' + Math.round(num(v)).toLocaleString('en-IN');

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // --- State & Storage ---
  const EMPTY_DATA = () => ({
    carpenters: [],
    sites: [],
    attendance: [],
    wagePayments: [],
    carpenterAdvances: [],
    clientAdvances: [],
    invoices: [],
    savedInvoiceItems: [],
    invoiceDraft: null,
    lastBatchSite: '',
    updatedAt: null
  });

  let activePin = 'default';
  let cloudDbUrl = '';
  let state = EMPTY_DATA();
  let deferredInstallPrompt = null;

  const STORAGE_META_KEY = 'carpenter_app_meta_v1';
  const dataStorageKey = (pin) => `carpenter_app_data_${pin || 'default'}`;

  function sanitizePin(raw) {
    return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  }

  function normalizeDbUrl(raw) {
    const trimmed = String(raw || '').trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    if (!/^https?:\/\//i.test(trimmed)) return '';
    return trimmed;
  }

  function loadMetaFromUrlAndStorage() {
    const params = new URLSearchParams(window.location.search);
    const savedMeta = JSON.parse(localStorage.getItem(STORAGE_META_KEY) || '{}');

    const urlPin = params.get('pin');
    const urlDb = params.get('db');

    activePin = sanitizePin(urlPin || savedMeta.pin || 'default');
    cloudDbUrl = normalizeDbUrl(urlDb || savedMeta.cloudDbUrl || '');

    saveMeta();
  }

  function saveMeta() {
    localStorage.setItem(
      STORAGE_META_KEY,
      JSON.stringify({ pin: activePin, cloudDbUrl })
    );
  }

  function loadLocalData() {
    try {
      const raw = localStorage.getItem(dataStorageKey(activePin));
      if (!raw) {
        state = EMPTY_DATA();
        return;
      }
      const parsed = JSON.parse(raw);
      state = {
        ...EMPTY_DATA(),
        ...parsed,
        carpenters: Array.isArray(parsed.carpenters) ? parsed.carpenters : [],
        sites: Array.isArray(parsed.sites) ? parsed.sites : [],
        attendance: Array.isArray(parsed.attendance) ? parsed.attendance : [],
        wagePayments: Array.isArray(parsed.wagePayments) ? parsed.wagePayments : [],
        carpenterAdvances: Array.isArray(parsed.carpenterAdvances) ? parsed.carpenterAdvances : [],
        clientAdvances: Array.isArray(parsed.clientAdvances) ? parsed.clientAdvances : [],
        invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
        savedInvoiceItems: Array.isArray(parsed.savedInvoiceItems) ? parsed.savedInvoiceItems : [],
        invoiceDraft: parsed.invoiceDraft && typeof parsed.invoiceDraft === 'object' ? parsed.invoiceDraft : null,
        lastBatchSite: typeof parsed.lastBatchSite === 'string' ? parsed.lastBatchSite : ''
      };
    } catch {
      state = EMPTY_DATA();
    }
  }

  function saveData({ sync = true } = {}) {
    state.updatedAt = new Date().toISOString();
    localStorage.setItem(dataStorageKey(activePin), JSON.stringify(state));
    if (sync && cloudDbUrl && activePin !== 'default') {
      uploadToCloud({ silent: true });
    }
  }

  // --- Cloud Sync (Google Apps Script or Firebase RTDB) ---
  const isAppsScriptUrl = (url) =>
    url.includes('script.google.com') || url.includes('script.googleusercontent.com');

  function setSyncStatus(mode, text) {
    const pill = $('headerSyncPill');
    const label = $('headerSyncText');
    const banner = $('cloudStatusBanner');
    pill.className = 'sync-pill ' + (mode || '');
    label.textContent = text;
    if (banner) {
      banner.className = 'status-banner' + (mode === 'synced' ? ' success' : mode === 'error' ? ' warning' : '');
      banner.innerHTML = `<strong>Live Status:</strong> ${esc(text)}${
        activePin !== 'default' ? ` (PIN: <code>${esc(activePin)}</code>)` : ''
      }`;
    }
  }

  function cloudEndpoint() {
    if (!cloudDbUrl || activePin === 'default') return '';
    if (isAppsScriptUrl(cloudDbUrl)) {
      const sep = cloudDbUrl.includes('?') ? '&' : '?';
      return `${cloudDbUrl}${sep}pin=${encodeURIComponent(activePin)}`;
    }
    return `${cloudDbUrl}/carpenter_rooms/${encodeURIComponent(activePin)}.json`;
  }

  async function downloadFromCloud({ silent = false } = {}) {
    const url = cloudEndpoint();
    if (!url) {
      setSyncStatus('', activePin === 'default' ? 'Local Mode (No PIN)' : 'Local Mode (No Cloud URL)');
      if (!silent) showToast('Enter a Sync PIN and Cloud Sync URL first.');
      return false;
    }
    setSyncStatus('syncing', 'Fetching data...');
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const remote = await res.json();
      if (remote && typeof remote === 'object' && !remote.error) {
        state = {
          ...EMPTY_DATA(),
          ...remote,
          carpenters: Array.isArray(remote.carpenters) ? remote.carpenters : [],
          sites: Array.isArray(remote.sites) ? remote.sites : [],
          attendance: Array.isArray(remote.attendance) ? remote.attendance : [],
          wagePayments: Array.isArray(remote.wagePayments) ? remote.wagePayments : [],
          carpenterAdvances: Array.isArray(remote.carpenterAdvances) ? remote.carpenterAdvances : [],
          clientAdvances: Array.isArray(remote.clientAdvances) ? remote.clientAdvances : [],
          invoices: Array.isArray(remote.invoices) ? remote.invoices : [],
          savedInvoiceItems: Array.isArray(remote.savedInvoiceItems) ? remote.savedInvoiceItems : [],
          invoiceDraft: remote.invoiceDraft && typeof remote.invoiceDraft === 'object' ? remote.invoiceDraft : null,
          lastBatchSite: typeof remote.lastBatchSite === 'string' ? remote.lastBatchSite : ''
        };
        localStorage.setItem(dataStorageKey(activePin), JSON.stringify(state));
        restoreInvoiceDraft();
        renderAll();
      }
      setSyncStatus('synced', 'Cloud Synced');
      if (!silent) showToast('Downloaded latest data from cloud.');
      return true;
    } catch (err) {
      setSyncStatus('error', 'Sync Error');
      if (!silent) showToast('Cloud download failed: ' + err.message);
      return false;
    }
  }

  async function uploadToCloud({ silent = false } = {}) {
    if (!cloudDbUrl || activePin === 'default') {
      if (!silent) showToast('Enter a Sync PIN and Cloud Sync URL first.');
      return false;
    }
    setSyncStatus('syncing', 'Syncing...');
    try {
      const isGas = isAppsScriptUrl(cloudDbUrl);
      const res = await fetch(isGas ? cloudDbUrl : cloudEndpoint(), {
        method: isGas ? 'POST' : 'PUT',
        headers: { 'Content-Type': isGas ? 'text/plain;charset=utf-8' : 'application/json' },
        body: JSON.stringify(isGas ? { pin: activePin, data: state } : state)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSyncStatus('synced', 'Cloud Synced');
      if (!silent) showToast('Uploaded data to cloud.');
      return true;
    } catch (err) {
      setSyncStatus('error', 'Sync Error');
      if (!silent) showToast('Cloud upload failed: ' + err.message);
      return false;
    }
  }

  // --- Navigation ---
  function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabName}`);
    });
  }

  // --- Helpers for Lookups & Calculations ---
  const findCarpenter = (id) => state.carpenters.find((c) => c.id === id);
  const findSite = (id) => state.sites.find((s) => s.id === id);

  function computeEarned(dailyRate, status, overtime) {
    const mult = status === 'P' ? 1 : status === 'H' ? 0.5 : 0;
    return num(dailyRate) * mult + num(overtime);
  }

  function getCarpenterSummaries() {
    return state.carpenters.map((c) => {
      const att = state.attendance.filter((a) => a.carpenterId === c.id);
      const workDays = att.reduce((sum, a) => sum + (a.status === 'P' ? 1 : a.status === 'H' ? 0.5 : 0), 0);
      const otTotal = att.reduce((sum, a) => sum + num(a.overtime), 0);
      const totalEarned = att.reduce((sum, a) => sum + num(a.earned), 0);
      const totalPaid = state.wagePayments
        .filter((p) => p.carpenterId === c.id)
        .reduce((sum, p) => sum + num(p.amount), 0);
      const addedAdvance = state.carpenterAdvances
        .filter((a) => a.carpenterId === c.id)
        .reduce((sum, a) => sum + num(a.amount), 0);
      const totalAdvance = num(c.startingAdvance) + addedAdvance;
      const netBalance = totalEarned - totalPaid - totalAdvance;
      return {
        carpenter: c,
        workDays,
        otTotal,
        totalEarned,
        totalPaid,
        totalAdvance,
        netBalance
      };
    });
  }

  function getSiteSummaries() {
    return state.sites.map((s) => {
      const laborCost = state.attendance
        .filter((a) => a.siteId === s.id)
        .reduce((sum, a) => sum + num(a.earned), 0);
      const advancesReceived = state.clientAdvances
        .filter((ca) => ca.siteId === s.id)
        .reduce((sum, ca) => sum + num(ca.amount), 0);
      const balance = advancesReceived - laborCost;
      return { site: s, laborCost, advancesReceived, balance };
    });
  }

  // --- Rendering ---
  function renderSelectOptions() {
    const siteOptions = ['<option value="">-- Select Client / Site --</option>']
      .concat(state.sites.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`))
      .join('');

    $('attBatchSite').innerHTML = siteOptions;
    if (state.lastBatchSite && state.sites.some((s) => s.id === state.lastBatchSite)) {
      $('attBatchSite').value = state.lastBatchSite;
    }
    $('clientAdvSite').innerHTML = siteOptions;
    if ($('invSiteSelect')) {
      const prev = $('invSiteSelect').value;
      $('invSiteSelect').innerHTML = siteOptions;
      $('invSiteSelect').value = prev;
    }

    const carpOptions = ['<option value="">-- Select Carpenter --</option>']
      .concat(state.carpenters.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${money(c.dailyRate)}/day)</option>`))
      .join('');

    $('payCarpenter').innerHTML = carpOptions;
    $('advCarpenter').innerHTML = carpOptions;

    if ($('repFilterSite')) {
      const prevSite = $('repFilterSite').value;
      $('repFilterSite').innerHTML = ['<option value="">All Sites</option>']
        .concat(state.sites.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`))
        .join('');
      $('repFilterSite').value = prevSite;
    }
    if ($('repFilterCarp')) {
      const prevCarp = $('repFilterCarp').value;
      $('repFilterCarp').innerHTML = ['<option value="">All Carpenters</option>']
        .concat(state.carpenters.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`))
        .join('');
      $('repFilterCarp').value = prevCarp;
    }
  }

  function renderCarpenters() {
    const wrap = $('carpentersTableWrap');
    if (state.carpenters.length === 0) {
      wrap.innerHTML = '<div class="empty-state">No carpenters added yet. Add your workers above.</div>';
      return;
    }

    const rows = state.carpenters
      .map(
        (c) => `
      <tr>
        <td><strong>${esc(c.name)}</strong></td>
        <td>${esc(c.phone || '—')}</td>
        <td>${money(c.dailyRate)}</td>
        <td>${money(c.startingAdvance)}</td>
        <td>
          <button class="btn btn-secondary btn-sm" data-edit-carp="${esc(c.id)}" type="button">Edit</button>
          <button class="btn btn-danger btn-sm" data-del-carp="${esc(c.id)}" type="button">Delete</button>
        </td>
      </tr>`
      )
      .join('');

    wrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Phone</th>
              <th>Daily Wage</th>
              <th>Starting Advance</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  // In-memory draft for attendance entry rows
  const attDraft = {};

  function computeOtAmount(dailyRate, status, otMode) {
    if (status === 'A') return 0;
    if (otMode === 'full') return num(dailyRate);
    if (otMode === 'half') return num(dailyRate) * 0.5;
    return 0;
  }

  function renderAttendanceEntry() {
    const list = $('attendanceEntryList');
    if (state.carpenters.length === 0) {
      list.innerHTML = '<div class="empty-state">No carpenters available. Please add carpenters in Tab 3 (Carpenters &amp; Sites) first.</div>';
      return;
    }

    const batchSite = $('attBatchSite').value;
    const siteOpts = (selectedId) =>
      ['<option value="">-- No Site --</option>']
        .concat(
          state.sites.map(
            (s) =>
              `<option value="${esc(s.id)}" ${s.id === selectedId ? 'selected' : ''}>${esc(s.name)}</option>`
          )
        )
        .join('');

    list.innerHTML = `<div class="att-list">${state.carpenters
      .map((c) => {
        if (!attDraft[c.id]) {
          attDraft[c.id] = { status: 'P', siteId: batchSite || '', otMode: 'none' };
        }
        const d = attDraft[c.id];
        const isTicked = d.status !== 'A';
        const otAmt = computeOtAmount(c.dailyRate, d.status, d.otMode);
        const earned = computeEarned(c.dailyRate, d.status, otAmt);
        const tickText = d.status === 'H' ? 'Half Day' : isTicked ? 'Present' : 'Absent';
        return `
        <div class="att-row" data-carp-id="${esc(c.id)}">
          <div class="att-name">
            <strong>${esc(c.name)}</strong>
            <span>Wage: ${money(c.dailyRate)}/day • Est: <b class="att-est">${money(earned)}</b></span>
          </div>
          <div class="att-tick-wrap">
            <label class="att-tick-label ${isTicked ? 'checked' : ''}">
              <input type="checkbox" class="att-tick-cb" ${isTicked ? 'checked' : ''} />
              <span>${tickText}</span>
            </label>
            <button type="button" class="att-half-btn ${d.status === 'H' ? 'active' : ''}" data-toggle-half="${esc(c.id)}" title="Toggle Half Day">½ Half</button>
          </div>
          <div class="form-group">
            <select class="att-row-site">${siteOpts(d.siteId)}</select>
          </div>
          <div class="form-group">
            <select class="att-row-ot-mode" ${!isTicked ? 'disabled' : ''}>
              <option value="none" ${d.otMode === 'none' ? 'selected' : ''}>No OT (₹0)</option>
              <option value="half" ${d.otMode === 'half' ? 'selected' : ''}>Half OT (+${money(c.dailyRate * 0.5)})</option>
              <option value="full" ${d.otMode === 'full' ? 'selected' : ''}>Full OT (+${money(c.dailyRate)})</option>
            </select>
          </div>
        </div>`;
      })
      .join('')}</div>`;
  }

  function renderAttendanceHistory() {
    const wrap = $('attendanceHistoryWrap');
    const query = ($('attFilterSearch').value || '').trim().toLowerCase();

    let entries = [...state.attendance].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    if (query) {
      entries = entries.filter((a) => {
        const cName = (findCarpenter(a.carpenterId)?.name || '').toLowerCase();
        const sName = (findSite(a.siteId)?.name || '').toLowerCase();
        return cName.includes(query) || sName.includes(query) || (a.date || '').includes(query);
      });
    }

    if (entries.length === 0) {
      wrap.innerHTML = '<div class="empty-state">No attendance logged yet.</div>';
      return;
    }

    const rows = entries
      .map((a) => {
        const cName = findCarpenter(a.carpenterId)?.name || 'Deleted Carpenter';
        const sName = findSite(a.siteId)?.name || '—';
        const badgeClass = a.status === 'P' ? 'badge-p' : a.status === 'H' ? 'badge-h' : 'badge-a';
        const statusLabel = a.status === 'P' ? 'Present' : a.status === 'H' ? 'Half Day' : 'Absent';
        const otText =
          a.otMode === 'full'
            ? `Full OT (${money(a.overtime)})`
            : a.otMode === 'half'
              ? `Half OT (${money(a.overtime)})`
              : money(a.overtime);
        return `
        <tr>
          <td>${esc(a.date)}</td>
          <td><strong>${esc(cName)}</strong></td>
          <td><span class="badge ${badgeClass}">${statusLabel}</span></td>
          <td>${esc(otText)}</td>
          <td>${esc(sName)}</td>
          <td><strong>${money(a.earned)}</strong></td>
          <td><button class="btn btn-danger btn-sm" data-del-att="${esc(a.id)}" type="button">Delete</button></td>
        </tr>`;
      })
      .join('');

    wrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Carpenter</th>
              <th>Status</th>
              <th>OT</th>
              <th>Client / Site</th>
              <th>Earned</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  function renderSites() {
    const wrap = $('sitesTableWrap');
    if (state.sites.length === 0) {
      wrap.innerHTML = '<div class="empty-state">No clients or sites added yet.</div>';
      return;
    }

    const summaries = getSiteSummaries();
    const rows = summaries
      .map(({ site, laborCost, advancesReceived, balance }) => {
        return `
        <tr>
          <td><strong>${esc(site.name)}</strong><br><small style="color:var(--muted)">${esc(site.address || '')}</small></td>
          <td>${esc(site.contactPerson || '—')}<br><small style="color:var(--muted)">${esc(site.phone || '')}</small></td>
          <td>${money(advancesReceived)}</td>
          <td>${money(laborCost)}</td>
          <td class="${balance >= 0 ? 'text-pos' : 'text-neg'}">${money(balance)}</td>
          <td>
            <button class="btn btn-secondary btn-sm" data-edit-site="${esc(site.id)}" type="button">Edit</button>
            <button class="btn btn-danger btn-sm" data-del-site="${esc(site.id)}" type="button">Delete</button>
          </td>
        </tr>`;
      })
      .join('');

    wrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Client / Site</th>
              <th>Contact</th>
              <th>Client Advances</th>
              <th>Labor Cost</th>
              <th>Site Balance</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  function renderReports() {
    const summaries = getCarpenterSummaries();
    const siteSummaries = getSiteSummaries();

    // KPIs
    const totalEarned = summaries.reduce((s, r) => s + r.totalEarned, 0);
    const totalPaid = summaries.reduce((s, r) => s + r.totalPaid, 0);
    const totalAdv = summaries.reduce((s, r) => s + r.totalAdvance, 0);
    const netPayable = summaries.reduce((s, r) => s + r.netBalance, 0);

    $('reportsKpiGrid').innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Total Earned</div><div class="kpi-value">${money(totalEarned)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Total Paid</div><div class="kpi-value">${money(totalPaid)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Total Advances</div><div class="kpi-value">${money(totalAdv)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Net Balance</div><div class="kpi-value">${money(netPayable)}</div></div>
    `;

    // Carpenter Financial Summary
    const cWrap = $('carpenterSummaryWrap');
    if (summaries.length === 0) {
      cWrap.innerHTML = '<div class="empty-state">No carpenter records available.</div>';
    } else {
      cWrap.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Carpenter</th>
                <th>Work Days</th>
                <th>OT / Extra</th>
                <th>Total Earned</th>
                <th>Paid</th>
                <th>Advance</th>
                <th>Net Balance</th>
              </tr>
            </thead>
            <tbody>
              ${summaries
                .map(
                  (r) => `
                <tr>
                  <td><strong>${esc(r.carpenter.name)}</strong></td>
                  <td>${r.workDays}</td>
                  <td>${money(r.otTotal)}</td>
                  <td>${money(r.totalEarned)}</td>
                  <td>${money(r.totalPaid)}</td>
                  <td>${money(r.totalAdvance)}</td>
                  <td class="${r.netBalance >= 0 ? 'text-pos' : 'text-neg'}">${money(r.netBalance)}</td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`;
    }

    // Site-Wise & Carpenter-Wise Attendance Report
    renderSiteCarpenterReport();

    // Client / Site-Wise Summary
    const clWrap = $('clientSummaryWrap');
    if (siteSummaries.length === 0) {
      clWrap.innerHTML = '<div class="empty-state">No client accounts available.</div>';
    } else {
      clWrap.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Client / Site</th>
                <th>Work Days</th>
                <th>OT Amount</th>
                <th>Labor Cost</th>
                <th>Advances Received</th>
                <th>Balance</th>
              </tr>
            </thead>
            <tbody>
              ${siteSummaries
                .map((s) => {
                  const sAtt = state.attendance.filter((a) => a.siteId === s.site.id);
                  const sDays = sAtt.reduce((sum, a) => sum + (a.status === 'P' ? 1 : a.status === 'H' ? 0.5 : 0), 0);
                  const sOt = sAtt.reduce((sum, a) => sum + num(a.overtime), 0);
                  return `
                <tr>
                  <td><strong>${esc(s.site.name)}</strong></td>
                  <td>${sDays}</td>
                  <td>${money(sOt)}</td>
                  <td>${money(s.laborCost)}</td>
                  <td>${money(s.advancesReceived)}</td>
                  <td class="${s.balance >= 0 ? 'text-pos' : 'text-neg'}">${money(s.balance)}</td>
                </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>`;
    }

    // Payment & Advance History
    const pWrap = $('paymentHistoryWrap');
    const allTx = [
      ...state.wagePayments.map((p) => ({ ...p, kind: 'Wage Paid' })),
      ...state.carpenterAdvances.map((a) => ({ ...a, kind: 'Advance' }))
    ].sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    if (allTx.length === 0) {
      pWrap.innerHTML = '<div class="empty-state">No wage payments recorded yet.</div>';
    } else {
      pWrap.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Carpenter</th>
                <th>Type</th>
                <th>Amount</th>
                <th>Note</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${allTx
                .map((tx) => {
                  const cName = findCarpenter(tx.carpenterId)?.name || 'Deleted Carpenter';
                  const delAttr = tx.kind === 'Wage Paid' ? `data-del-pay="${esc(tx.id)}"` : `data-del-adv="${esc(tx.id)}"`;
                  return `
                  <tr>
                    <td>${esc(tx.date)}</td>
                    <td><strong>${esc(cName)}</strong></td>
                    <td><span class="badge ${tx.kind === 'Wage Paid' ? 'badge-p' : 'badge-h'}">${tx.kind}</span></td>
                    <td><strong>${money(tx.amount)}</strong></td>
                    <td>${esc(tx.note || '—')}</td>
                    <td><button class="btn btn-danger btn-sm" ${delAttr} type="button">Delete</button></td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>`;
    }

    renderWeeklySummary();
  }

  function renderSiteCarpenterReport() {
    const wrap = $('siteCarpenterReportWrap');
    if (!wrap) return;
    const fSite = $('repFilterSite') ? $('repFilterSite').value : '';
    const fCarp = $('repFilterCarp') ? $('repFilterCarp').value : '';
    const fStart = $('repStart') ? $('repStart').value : '';
    const fEnd = $('repEnd') ? $('repEnd').value : '';

    const filtered = state.attendance.filter((a) => {
      if (fSite && a.siteId !== fSite) return false;
      if (fCarp && a.carpenterId !== fCarp) return false;
      if (fStart && a.date < fStart) return false;
      if (fEnd && a.date > fEnd) return false;
      return true;
    });

    if (filtered.length === 0) {
      wrap.innerHTML = '<div class="empty-state">No attendance records match the selected filters.</div>';
      return;
    }

    const groups = new Map();
    filtered.forEach((a) => {
      const key = `${a.siteId || ''}__${a.carpenterId}`;
      if (!groups.has(key)) {
        groups.set(key, {
          siteName: findSite(a.siteId)?.name || 'Unassigned Site',
          carpName: findCarpenter(a.carpenterId)?.name || 'Deleted Carpenter',
          days: 0,
          fullOtCount: 0,
          halfOtCount: 0,
          otAmount: 0,
          earned: 0
        });
      }
      const g = groups.get(key);
      g.days += a.status === 'P' ? 1 : a.status === 'H' ? 0.5 : 0;
      if (a.otMode === 'full') g.fullOtCount += 1;
      else if (a.otMode === 'half') g.halfOtCount += 1;
      g.otAmount += num(a.overtime);
      g.earned += num(a.earned);
    });

    const list = [...groups.values()].sort((a, b) => a.siteName.localeCompare(b.siteName));
    const totDays = list.reduce((s, r) => s + r.days, 0);
    const totOt = list.reduce((s, r) => s + r.otAmount, 0);
    const totEarned = list.reduce((s, r) => s + r.earned, 0);

    wrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Client / Site</th>
              <th>Carpenter</th>
              <th>Days Worked</th>
              <th>Full OT</th>
              <th>Half OT</th>
              <th>OT Amount</th>
              <th>Total Earned</th>
            </tr>
          </thead>
          <tbody>
            ${list
              .map(
                (r) => `
              <tr>
                <td><strong>${esc(r.siteName)}</strong></td>
                <td>${esc(r.carpName)}</td>
                <td>${r.days}</td>
                <td>${r.fullOtCount}</td>
                <td>${r.halfOtCount}</td>
                <td>${money(r.otAmount)}</td>
                <td><strong>${money(r.earned)}</strong></td>
              </tr>`
              )
              .join('')}
            <tr style="background:#f8fafc;">
              <td colspan="2"><strong>Grand Total</strong></td>
              <td><strong>${totDays}</strong></td>
              <td colspan="2"></td>
              <td><strong>${money(totOt)}</strong></td>
              <td><strong>${money(totEarned)}</strong></td>
            </tr>
          </tbody>
        </table>
      </div>`;
  }

  function renderWeeklySummary() {
    const start = $('weekStart').value;
    const end = $('weekEnd').value;
    const wrap = $('weeklySummaryWrap');

    if (state.carpenters.length === 0) {
      wrap.innerHTML = '<div class="empty-state">Add carpenters and attendance to calculate weekly summary.</div>';
      return;
    }

    const rows = state.carpenters.map((c) => {
      const entries = state.attendance.filter(
        (a) => a.carpenterId === c.id && (!start || a.date >= start) && (!end || a.date <= end)
      );
      const days = entries.reduce((s, a) => s + (a.status === 'P' ? 1 : a.status === 'H' ? 0.5 : 0), 0);
      const earnings = entries.reduce((s, a) => s + num(a.earned), 0);
      return { name: c.name, days, earnings };
    });

    const grandTotal = rows.reduce((s, r) => s + r.earnings, 0);

    wrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Carpenter</th>
              <th>Days (${esc(start || '...')} to ${esc(end || '...')})</th>
              <th>Earnings</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr>
                <td><strong>${esc(r.name)}</strong></td>
                <td>${r.days}</td>
                <td><strong>${money(r.earnings)}</strong></td>
              </tr>`
              )
              .join('')}
            <tr style="background:#f8fafc;">
              <td colspan="2"><strong>Total Weekly Earnings</strong></td>
              <td><strong>${money(grandTotal)}</strong></td>
            </tr>
          </tbody>
        </table>
      </div>`;
  }

  // --- Invoice Builder & Direct PDF ---
  let invItems = [{ description: 'Carpentry Work / Labor', unit: 'qty', qty: 1, widthMm: 0, heightMm: 0, rate: 0 }];

  function computeInvItemMetrics(it) {
    const unit = it.unit || 'qty';
    let effectiveQty = num(it.qty);
    let qtyLabel = `${effectiveQty} Qty`;

    if (unit === 'sqft') {
      qtyLabel = `${effectiveQty} Sq.ft`;
    } else if (unit === 'mm_sqft') {
      const w = num(it.widthMm);
      const h = num(it.heightMm);
      effectiveQty = Number(((w * h) / 92903.04).toFixed(2));
      qtyLabel = `${effectiveQty} Sq.ft (${w}x${h} mm)`;
    } else if (unit === 'mm') {
      qtyLabel = `${effectiveQty} mm`;
    }

    const rate = num(it.rate);
    return {
      unit,
      effectiveQty,
      qtyLabel,
      rate,
      amount: effectiveQty * rate
    };
  }

  function getInvoiceFormValues() {
    const bizName = $('invBizName').value.trim() || 'Vinod Monteiro';
    const bizPhone = $('invBizPhone').value.trim() || '8123612333';
    const invNumber = $('invNumber').value.trim() || `INV-${todayISO().replace(/-/g, '')}-01`;
    const invDate = $('invDate').value || todayISO();
    const clientName = $('invClientName').value.trim() || 'Client';
    const clientPhone = $('invClientPhone').value.trim();
    const clientAddress = $('invClientAddress').value.trim();
    const advancePaid = num($('invAdvancePaid').value);
    const notes = $('invNotes').value.trim();
    const template = $('invTemplate') ? $('invTemplate').value : 'slate';
    const items = invItems.map((it) => {
      const m = computeInvItemMetrics(it);
      return {
        description: String(it.description || '').trim() || 'Work Item',
        unit: m.unit,
        qty: num(it.qty),
        widthMm: num(it.widthMm),
        heightMm: num(it.heightMm),
        effectiveQty: m.effectiveQty,
        qtyLabel: m.qtyLabel,
        rate: m.rate,
        amount: m.amount
      };
    });
    const subtotal = items.reduce((s, it) => s + it.amount, 0);
    const balanceDue = subtotal - advancePaid;
    return {
      bizName,
      bizPhone,
      invNumber,
      invDate,
      clientName,
      clientPhone,
      clientAddress,
      items,
      subtotal,
      advancePaid,
      balanceDue,
      notes,
      template
    };
  }

  function formatSavedItemLabel(it) {
    const unit = it.unit || 'qty';
    if (unit === 'mm_sqft') {
      return `${it.description} (${num(it.widthMm)}x${num(it.heightMm)} mm -> Sq.ft @ ${money(it.rate)})`;
    }
    if (unit === 'sqft') {
      return `${it.description} (${num(it.qty)} Sq.ft @ ${money(it.rate)})`;
    }
    if (unit === 'mm') {
      return `${it.description} (${num(it.qty)} mm @ ${money(it.rate)})`;
    }
    return `${it.description} (${num(it.qty)} Qty @ ${money(it.rate)})`;
  }

  function renderInvoiceItems() {
    const wrap = $('invItemsWrap');
    if (!wrap) return;
    const savedList = state.savedInvoiceItems || [];
    const savedOpts = ['<option value="">-- Pick Saved Item --</option>']
      .concat(savedList.map((s, sIdx) => `<option value="${sIdx}">${esc(formatSavedItemLabel(s))}</option>`))
      .join('');

    wrap.innerHTML = invItems
      .map((it, idx) => {
        const unit = it.unit || 'qty';
        const m = computeInvItemMetrics(it);
        const sizeInput =
          unit === 'mm_sqft'
            ? `<div class="inv-dim-pair">
                 <input type="number" class="inv-it-wmm" min="0" step="1" placeholder="W (mm)" value="${esc(it.widthMm || '')}" />
                 <input type="number" class="inv-it-hmm" min="0" step="1" placeholder="H (mm)" value="${esc(it.heightMm || '')}" />
               </div>`
            : `<input type="number" class="inv-it-qty" min="0" step="0.01" placeholder="${unit === 'sqft' ? 'Sq.ft' : unit === 'mm' ? 'mm' : 'Qty'}" value="${esc(it.qty)}" />`;

        return `
      <div class="inv-item-row" data-inv-idx="${idx}">
        <div class="inv-desc-col">
          ${savedList.length ? `<select class="inv-it-saved">${savedOpts}</select>` : ''}
          <input type="text" class="inv-it-desc" list="savedItemsDatalist" placeholder="Item / Work description" value="${esc(it.description)}" />
        </div>
        <select class="inv-it-unit">
          <option value="qty" ${unit === 'qty' ? 'selected' : ''}>Qty</option>
          <option value="sqft" ${unit === 'sqft' ? 'selected' : ''}>Sq.ft</option>
          <option value="mm_sqft" ${unit === 'mm_sqft' ? 'selected' : ''}>mm → Sq.ft</option>
          <option value="mm" ${unit === 'mm' ? 'selected' : ''}>mm</option>
        </select>
        ${sizeInput}
        <input type="number" class="inv-it-rate" min="0" step="1" placeholder="Rate (₹)" value="${esc(it.rate)}" />
        <div class="inv-item-amt">${money(m.amount)}</div>
        <button type="button" class="btn btn-danger btn-sm" data-del-inv-item="${idx}">✕</button>
      </div>`;
      })
      .join('');
    renderInvoicePreview();
  }

  function rememberInvoiceItem(it) {
    const desc = String(it?.description || '').trim();
    const rate = num(it?.rate);
    if (!desc || rate <= 0) return false;
    if (!Array.isArray(state.savedInvoiceItems)) state.savedInvoiceItems = [];
    const existing = state.savedInvoiceItems.find(
      (s) => s.description.toLowerCase() === desc.toLowerCase()
    );
    if (existing) {
      existing.description = desc;
      existing.unit = it.unit || 'qty';
      existing.qty = num(it.qty);
      existing.widthMm = num(it.widthMm);
      existing.heightMm = num(it.heightMm);
      existing.rate = rate;
    } else {
      state.savedInvoiceItems.push({
        description: desc,
        unit: it.unit || 'qty',
        qty: num(it.qty),
        widthMm: num(it.widthMm),
        heightMm: num(it.heightMm),
        rate
      });
    }
    return true;
  }

  function renderSavedItemsCatalog() {
    const list = state.savedInvoiceItems || [];
    const dl = $('savedItemsDatalist');
    if (dl) {
      dl.innerHTML = list
        .map((it) => `<option value="${esc(it.description)}">${esc(formatSavedItemLabel(it))}</option>`)
        .join('');
    }
    const sel = $('invQuickPickItem');
    if (sel) {
      sel.innerHTML = ['<option value="">⚡ Add Saved Item...</option>']
        .concat(list.map((it, idx) => `<option value="${idx}">${esc(formatSavedItemLabel(it))}</option>`))
        .join('');
    }
    const savedOpts = ['<option value="">-- Pick Saved Item --</option>']
      .concat(list.map((s, sIdx) => `<option value="${sIdx}">${esc(formatSavedItemLabel(s))}</option>`))
      .join('');
    document.querySelectorAll('.inv-it-saved').forEach((el) => {
      el.innerHTML = savedOpts;
    });
  }

  function pruneTypingPrefixJunk() {
    const list = state.savedInvoiceItems || [];
    if (list.length < 3) return;
    const sameSpec = (a, b) =>
      (a.unit || 'qty') === (b.unit || 'qty') &&
      num(a.qty) === num(b.qty) &&
      num(a.widthMm) === num(b.widthMm) &&
      num(a.heightMm) === num(b.heightMm) &&
      num(a.rate) === num(b.rate);

    state.savedInvoiceItems = list.filter((item) => {
      const d = item.description.toLowerCase();
      // Only prune if there is a longer item with the exact same spec that starts with d + next char
      // AND there is also a 1-char-longer intermediate prefix (characteristic of keystroke-by-keystroke saving)
      const hasStep = list.some(
        (other) =>
          other !== item &&
          sameSpec(item, other) &&
          other.description.length === item.description.length + 1 &&
          other.description.toLowerCase().startsWith(d)
      );
      const hasLonger = list.some(
        (other) =>
          other !== item &&
          sameSpec(item, other) &&
          other.description.length >= item.description.length + 2 &&
          other.description.toLowerCase().startsWith(d)
      );
      return !(hasStep && hasLonger);
    });
  }

  function renderSavedItemsModal() {
    const wrap = $('savedItemsModalList');
    if (!wrap) return;
    const list = state.savedInvoiceItems || [];
    if (list.length === 0) {
      wrap.innerHTML = '<div class="empty-state">No saved invoice items yet. Add an item with a rate on an invoice and it will appear here automatically.</div>';
      return;
    }
    wrap.innerHTML = list
      .map((it, idx) => {
        const unit = it.unit || 'qty';
        const sizeFields =
          unit === 'mm_sqft'
            ? `<div class="inv-dim-pair">
                 <input type="number" class="sv-wmm" min="0" step="1" placeholder="W (mm)" value="${esc(it.widthMm || 0)}" />
                 <input type="number" class="sv-hmm" min="0" step="1" placeholder="H (mm)" value="${esc(it.heightMm || 0)}" />
               </div>`
            : `<input type="number" class="sv-qty" min="0" step="0.01" placeholder="Qty / Size" value="${esc(it.qty || 1)}" />`;
        return `
        <div class="card" style="padding:12px;margin-bottom:10px;" data-sv-idx="${idx}">
          <div class="form-grid" style="margin-bottom:8px;">
            <div class="form-group">
              <label>Description</label>
              <input type="text" class="sv-desc" value="${esc(it.description)}" />
            </div>
            <div class="form-group">
              <label>Unit</label>
              <select class="sv-unit">
                <option value="qty" ${unit === 'qty' ? 'selected' : ''}>Qty</option>
                <option value="sqft" ${unit === 'sqft' ? 'selected' : ''}>Sq.ft</option>
                <option value="mm_sqft" ${unit === 'mm_sqft' ? 'selected' : ''}>mm → Sq.ft</option>
                <option value="mm" ${unit === 'mm' ? 'selected' : ''}>mm</option>
              </select>
            </div>
            <div class="form-group">
              <label>Size / Qty</label>
              ${sizeFields}
            </div>
            <div class="form-group">
              <label>Rate (₹)</label>
              <input type="number" class="sv-rate" min="0" step="1" value="${esc(it.rate)}" />
            </div>
          </div>
          <div class="btn-row" style="justify-content:flex-end;">
            <button type="button" class="btn btn-primary btn-sm" data-save-sv="${idx}">Save Changes</button>
            <button type="button" class="btn btn-danger btn-sm" data-del-sv="${idx}">Delete</button>
          </div>
        </div>`;
      })
      .join('');
  }

  function saveInvoiceDraft({ sync = false } = {}) {
    if (!$('invBizName')) return;
    state.invoiceDraft = {
      bizName: $('invBizName').value,
      bizPhone: $('invBizPhone').value,
      invNumber: $('invNumber').value,
      invDate: $('invDate').value,
      template: $('invTemplate') ? $('invTemplate').value : 'slate',
      siteId: $('invSiteSelect') ? $('invSiteSelect').value : '',
      clientName: $('invClientName').value,
      clientPhone: $('invClientPhone').value,
      clientAddress: $('invClientAddress').value,
      advancePaid: $('invAdvancePaid').value,
      notes: $('invNotes').value,
      items: invItems.map((it) => ({ ...it }))
    };
    saveData({ sync });
  }

  function restoreInvoiceDraft() {
    const d = state.invoiceDraft;
    if (!d || !$('invBizName')) return;
    if (d.bizName !== undefined) $('invBizName').value = d.bizName;
    if (d.bizPhone !== undefined) $('invBizPhone').value = d.bizPhone;
    if (d.invNumber !== undefined) $('invNumber').value = d.invNumber;
    if (d.invDate !== undefined) $('invDate').value = d.invDate;
    if (d.template && $('invTemplate')) $('invTemplate').value = d.template;
    if (d.clientName !== undefined) $('invClientName').value = d.clientName;
    if (d.clientPhone !== undefined) $('invClientPhone').value = d.clientPhone;
    if (d.clientAddress !== undefined) $('invClientAddress').value = d.clientAddress;
    if (d.advancePaid !== undefined) $('invAdvancePaid').value = d.advancePaid;
    if (d.notes !== undefined) $('invNotes').value = d.notes;
    if (Array.isArray(d.items) && d.items.length > 0) {
      invItems = d.items.map((it) => ({
        description: it.description || '',
        unit: it.unit || 'qty',
        qty: num(it.qty),
        widthMm: num(it.widthMm),
        heightMm: num(it.heightMm),
        rate: num(it.rate)
      }));
    }
  }

  function renderInvoicePreview() {
    const body = $('invoicePreviewBody');
    const card = $('invoicePreviewCard');
    if (!body) return;
    const inv = getInvoiceFormValues();
    if (card) {
      card.className = `card invoice-sheet inv-tpl-${inv.template || 'slate'}`;
    }

    const accentStroke =
      inv.template === 'blue' ? '#1d4ed8' : inv.template === 'sandstone' ? '#78552b' : '#1e3a5f';

    const emblemSvg = `
      <svg viewBox="0 0 40 40" width="24" height="24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M8 26L23 11l5 5-15 15H8v-5z" fill="${accentStroke}"/>
        <path d="M21 13l5 5" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M9 12h9M9 16h5" stroke="${accentStroke}" stroke-width="2" stroke-linecap="round"/>
      </svg>`;

    body.innerHTML = `
      <div class="inv-head">
        <div class="inv-biz-wrap">
          <div class="inv-biz-badge">${emblemSvg}</div>
          <div>
            <h2 class="inv-biz-title">${esc(inv.bizName)}</h2>
            <p class="inv-biz-sub">Carpentry &amp; Woodwork • Mobile: ${esc(inv.bizPhone)}</p>
          </div>
        </div>
        <div class="inv-meta">
          <div class="inv-meta-title">INVOICE</div>
          <div><strong>Invoice #:</strong> ${esc(inv.invNumber)}</div>
          <div><strong>Date:</strong> ${esc(inv.invDate)}</div>
        </div>
      </div>

      <div class="inv-info-grid">
        <div class="inv-billto">
          <div class="inv-billto-label">Bill To</div>
          <strong>${esc(inv.clientName)}</strong>
          ${inv.clientPhone ? `<br>Mobile: ${esc(inv.clientPhone)}` : ''}
          ${inv.clientAddress ? `<br>Site / Address: ${esc(inv.clientAddress)}` : ''}
        </div>
        <div class="inv-billto">
          <div class="inv-billto-label">Issued By</div>
          <strong>${esc(inv.bizName)}</strong>
          <br>Mobile: ${esc(inv.bizPhone)}
          <br>Work Type: Carpentry &amp; Custom Woodwork
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Description</th>
              <th>Qty</th>
              <th>Rate</th>
              <th style="text-align:right;">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${inv.items
              .map(
                (it, i) => `
              <tr>
                <td>${i + 1}</td>
                <td>${esc(it.description)}</td>
                <td>${esc(it.qtyLabel || it.qty)}</td>
                <td>${money(it.rate)}</td>
                <td style="text-align:right;"><strong>${money(it.amount)}</strong></td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>

      <div class="inv-totals">
        <div class="inv-total-line"><span>Subtotal</span><span>${money(inv.subtotal)}</span></div>
        <div class="inv-total-line"><span>Less: Advance / Paid</span><span>${money(inv.advancePaid)}</span></div>
        <div class="inv-total-line grand"><span>Balance Due</span><span>${money(inv.balanceDue)}</span></div>
      </div>

      <div class="inv-footer-row">
        <div class="inv-notes">${inv.notes ? `<strong>Notes:</strong> ${esc(inv.notes)}` : ''}</div>
        <div class="inv-sign">
          <div class="inv-sign-line"></div>
          <div><strong>For ${esc(inv.bizName)}</strong></div>
          <div style="font-size:0.78rem;color:var(--muted);">Authorized Signature</div>
        </div>
      </div>
    `;
  }

  function renderSavedInvoices() {
    const wrap = $('savedInvoicesWrap');
    if (!wrap) return;
    if (!state.invoices || state.invoices.length === 0) {
      wrap.innerHTML = '<div class="empty-state">No invoices saved yet.</div>';
      return;
    }
    const sorted = [...state.invoices].sort((a, b) => (b.invDate || '').localeCompare(a.invDate || ''));
    wrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Invoice #</th>
              <th>Date</th>
              <th>Client</th>
              <th>Total</th>
              <th>Balance Due</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${sorted
              .map(
                (inv) => `
              <tr>
                <td><strong>${esc(inv.invNumber)}</strong></td>
                <td>${esc(inv.invDate)}</td>
                <td>${esc(inv.clientName)}</td>
                <td>${money(inv.subtotal)}</td>
                <td><strong>${money(inv.balanceDue)}</strong></td>
                <td>
                  <button class="btn btn-secondary btn-sm" data-load-inv="${esc(inv.id)}" type="button">Load</button>
                  <button class="btn btn-danger btn-sm" data-del-inv="${esc(inv.id)}" type="button">Delete</button>
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`;
  }

  function buildInvoicePdfBytes(inv) {
    const pdfEsc = (s) =>
      String(s ?? '')
        .replace(/[^\x20-\x7E]/g, ' ')
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)');
    const rs = (v) => 'Rs. ' + Math.round(num(v)).toLocaleString('en-IN');

    const lines = [];
    const tpl = inv.template || 'slate';
    const theme =
      tpl === 'blue'
        ? { accent: '0.15 0.39 0.92', tint: '0.94 0.96 1.0', heading: '0.12 0.25 0.69' }
        : tpl === 'sandstone'
          ? { accent: '0.47 0.33 0.17', tint: '0.97 0.95 0.93', heading: '0.36 0.25 0.12' }
          : { accent: '0.12 0.23 0.37', tint: '0.95 0.96 0.98', heading: '0.12 0.23 0.37' };

    const rectFill = (x, y, w, h, rgb) => {
      lines.push(`q ${rgb} rg ${x} ${y} ${w} ${h} re f Q`);
    };
    const textAt = (x, y, size, font, txt, rgb = '0.12 0.16 0.23') => {
      lines.push(`BT /${font} ${size} Tf ${rgb} rg ${x} ${y} Td (${pdfEsc(txt)}) Tj ET`);
    };
    const hLine = (x1, x2, y) => {
      lines.push(`0.85 0.88 0.92 RG ${x1} ${y} m ${x2} ${y} l S`);
    };

    // Subtle top accent bar & clean white corporate header
    rectFill(35, 804, 525, 4, theme.accent);
    textAt(45, 774, 20, 'F2', inv.bizName, '0.06 0.09 0.16');
    textAt(45, 756, 10, 'F1', `Carpentry & Woodwork | Mobile: ${inv.bizPhone}`, '0.35 0.42 0.50');
    textAt(450, 774, 18, 'F2', 'INVOICE', theme.heading);
    textAt(450, 758, 9, 'F1', `Invoice #: ${inv.invNumber}`, '0.25 0.32 0.40');
    textAt(450, 745, 9, 'F1', `Date: ${inv.invDate}`, '0.25 0.32 0.40');
    hLine(45, 550, 734);

    let y = 712;
    rectFill(45, y - 34, 505, 44, theme.tint);
    textAt(54, y - 2, 8, 'F2', 'BILL TO', '0.42 0.48 0.55');
    textAt(54, y - 16, 11, 'F2', inv.clientName);
    const billMeta = [inv.clientPhone ? `Ph: ${inv.clientPhone}` : '', inv.clientAddress || ''].filter(Boolean).join(' | ');
    if (billMeta) {
      textAt(54, y - 28, 9, 'F1', billMeta.slice(0, 78), '0.30 0.36 0.44');
    }

    y -= 58;
    rectFill(45, y - 6, 505, 22, theme.tint);
    textAt(52, y + 1, 9, 'F2', 'Description', theme.heading);
    textAt(260, y + 1, 9, 'F2', 'Qty / Size', theme.heading);
    textAt(395, y + 1, 9, 'F2', 'Rate', theme.heading);
    textAt(475, y + 1, 9, 'F2', 'Amount', theme.heading);
    hLine(45, 550, y - 6);
    y -= 24;

    inv.items.forEach((it, idx) => {
      if (y < 120) return;
      textAt(52, y, 10, 'F1', `${idx + 1}. ${it.description.slice(0, 35)}`);
      textAt(260, y, 9, 'F1', String(it.qtyLabel || it.qty).slice(0, 26));
      textAt(395, y, 10, 'F1', rs(it.rate));
      textAt(475, y, 10, 'F2', rs(it.amount));
      hLine(45, 550, y - 6);
      y -= 20;
    });

    y -= 12;
    textAt(355, y, 10, 'F1', 'Subtotal:');
    textAt(475, y, 10, 'F1', rs(inv.subtotal));
    y -= 16;
    textAt(355, y, 10, 'F1', 'Less Advance:');
    textAt(475, y, 10, 'F1', rs(inv.advancePaid));
    y -= 26;
    rectFill(345, y - 6, 205, 24, theme.tint);
    textAt(355, y + 2, 11, 'F2', 'Balance Due:', theme.heading);
    textAt(475, y + 2, 11, 'F2', rs(inv.balanceDue), theme.heading);

    if (inv.notes) {
      y -= 32;
      textAt(45, y, 9, 'F1', `Notes: ${inv.notes.slice(0, 75)}`, '0.35 0.42 0.50');
    }
    hLine(420, 545, 86);
    textAt(420, 72, 10, 'F2', `For ${inv.bizName}`);

    const stream = lines.join('\n');
    const objs = [
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >> endobj',
      '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
      '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj',
      `6 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`
    ];

    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (const o of objs) {
      offsets.push(pdf.length);
      pdf += o + '\n';
    }
    const xrefPos = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objs.length; i++) {
      pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    }
    pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
    return new Blob([pdf], { type: 'application/pdf' });
  }

  function renderCloudFields() {
    $('roomPinInput').value = activePin === 'default' ? '' : activePin;
    $('cloudDbUrlInput').value = cloudDbUrl;
  }

  function renderAll() {
    renderSelectOptions();
    renderCarpenters();
    renderAttendanceEntry();
    renderAttendanceHistory();
    renderSites();
    renderReports();
    renderInvoiceItems();
    renderSavedItemsCatalog();
    renderSavedInvoices();
    renderCloudFields();
  }

  // --- Event Listeners ---
  function bindEvents() {
    // Tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    $('headerSyncPill').addEventListener('click', () => switchTab('cloud'));

    // Add Carpenter
    $('carpenterForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('cName').value.trim();
      const rate = num($('cRate').value);
      if (!name || rate < 0) return;
      state.carpenters.push({
        id: uid(),
        name,
        phone: $('cPhone').value.trim(),
        dailyRate: rate,
        startingAdvance: num($('cAdvance').value),
        createdAt: new Date().toISOString()
      });
      e.target.reset();
      $('cAdvance').value = '0';
      saveData();
      renderAll();
      showToast('Carpenter saved.');
    });

    // Edit & Delete Carpenter
    $('carpentersTableWrap').addEventListener('click', (e) => {
      const editBtn = e.target.closest('[data-edit-carp]');
      if (editBtn) {
        const c = findCarpenter(editBtn.dataset.editCarp);
        if (!c) return;
        $('ecId').value = c.id;
        $('ecName').value = c.name || '';
        $('ecPhone').value = c.phone || '';
        $('ecRate').value = String(c.dailyRate ?? 0);
        $('ecAdvance').value = String(c.startingAdvance ?? 0);
        $('editCarpenterModal').classList.add('open');
        $('ecName').focus();
        return;
      }
      const btn = e.target.closest('[data-del-carp]');
      if (!btn) return;
      const id = btn.dataset.delCarp;
      if (!confirm('Delete this carpenter?')) return;
      state.carpenters = state.carpenters.filter((c) => c.id !== id);
      delete attDraft[id];
      saveData();
      renderAll();
      showToast('Carpenter deleted.');
    });

    $('cancelEditCarpBtn').addEventListener('click', () => {
      $('editCarpenterModal').classList.remove('open');
    });
    $('editCarpenterModal').addEventListener('click', (e) => {
      if (e.target === $('editCarpenterModal')) $('editCarpenterModal').classList.remove('open');
    });
    $('editCarpenterForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const id = $('ecId').value;
      const c = findCarpenter(id);
      if (!c) return;
      c.name = $('ecName').value.trim();
      c.phone = $('ecPhone').value.trim();
      c.dailyRate = num($('ecRate').value);
      c.startingAdvance = num($('ecAdvance').value);
      $('editCarpenterModal').classList.remove('open');
      saveData();
      renderAll();
      showToast('Carpenter updated.');
    });

    // Batch Site selection
    $('attBatchSite').addEventListener('change', () => {
      const siteId = $('attBatchSite').value;
      state.lastBatchSite = siteId;
      state.carpenters.forEach((c) => {
        if (!attDraft[c.id]) attDraft[c.id] = { status: 'P', siteId: '', otMode: 'none' };
        attDraft[c.id].siteId = siteId;
      });
      saveData({ sync: false });
      renderAttendanceEntry();
    });

    // Attendance draft interactions (Tick, Half Day, Site, Auto OT)
    $('attendanceEntryList').addEventListener('click', (e) => {
      const halfBtn = e.target.closest('[data-toggle-half]');
      if (!halfBtn) return;
      const carpId = halfBtn.dataset.toggleHalf;
      if (!attDraft[carpId]) attDraft[carpId] = { status: 'P', siteId: '', otMode: 'none' };
      attDraft[carpId].status = attDraft[carpId].status === 'H' ? 'P' : 'H';
      renderAttendanceEntry();
    });

    $('attendanceEntryList').addEventListener('change', (e) => {
      const row = e.target.closest('.att-row');
      if (!row) return;
      const carpId = row.dataset.carpId;
      if (!attDraft[carpId]) attDraft[carpId] = { status: 'P', siteId: '', otMode: 'none' };
      if (e.target.classList.contains('att-tick-cb')) {
        attDraft[carpId].status = e.target.checked ? 'P' : 'A';
        if (!e.target.checked) attDraft[carpId].otMode = 'none';
        renderAttendanceEntry();
        return;
      }
      if (e.target.classList.contains('att-row-site')) {
        attDraft[carpId].siteId = e.target.value;
      }
      if (e.target.classList.contains('att-row-ot-mode')) {
        attDraft[carpId].otMode = e.target.value;
        const c = findCarpenter(carpId);
        if (c) {
          const otAmt = computeOtAmount(c.dailyRate, attDraft[carpId].status, attDraft[carpId].otMode);
          row.querySelector('.att-est').textContent = money(
            computeEarned(c.dailyRate, attDraft[carpId].status, otAmt)
          );
        }
      }
    });

    // Save Attendance
    $('saveAttendanceBtn').addEventListener('click', () => {
      if (state.carpenters.length === 0) {
        showToast('Add carpenters first.');
        return;
      }
      const date = $('attDate').value || todayISO();
      state.carpenters.forEach((c) => {
        const d = attDraft[c.id] || { status: 'P', siteId: '', otMode: 'none' };
        const otAmt = computeOtAmount(c.dailyRate, d.status, d.otMode);
        const earned = computeEarned(c.dailyRate, d.status, otAmt);
        state.attendance.push({
          id: uid(),
          date,
          carpenterId: c.id,
          siteId: d.siteId || '',
          status: d.status,
          otMode: d.status === 'A' ? 'none' : d.otMode || 'none',
          overtime: otAmt,
          earned
        });
      });
      saveData();
      renderAll();
      showToast('Attendance saved for ' + date);
    });

    // Attendance filter & delete
    $('attFilterSearch').addEventListener('input', renderAttendanceHistory);
    $('attendanceHistoryWrap').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-del-att]');
      if (!btn) return;
      state.attendance = state.attendance.filter((a) => a.id !== btn.dataset.delAtt);
      saveData();
      renderAll();
      showToast('Attendance entry deleted.');
    });

    // Quick Add Site Modal
    $('openQuickSiteBtn').addEventListener('click', () => {
      $('quickSiteModal').classList.add('open');
      $('qsName').focus();
    });
    $('cancelQuickSiteBtn').addEventListener('click', () => {
      $('quickSiteModal').classList.remove('open');
    });
    $('quickSiteModal').addEventListener('click', (e) => {
      if (e.target === $('quickSiteModal')) $('quickSiteModal').classList.remove('open');
    });
    $('quickSiteForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('qsName').value.trim();
      if (!name) return;
      const newSite = {
        id: uid(),
        name,
        contactPerson: $('qsCare').value.trim(),
        phone: $('qsPhone').value.trim(),
        address: '',
        createdAt: new Date().toISOString()
      };
      state.sites.push(newSite);
      state.carpenters.forEach((c) => {
        if (!attDraft[c.id]) attDraft[c.id] = { status: 'P', siteId: '', overtime: 0 };
        attDraft[c.id].siteId = newSite.id;
      });
      e.target.reset();
      $('quickSiteModal').classList.remove('open');
      saveData();
      renderAll();
      $('attBatchSite').value = newSite.id;
      showToast('Site added & applied.');
    });

    // Add Site
    $('siteForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('sName').value.trim();
      if (!name) return;
      state.sites.push({
        id: uid(),
        name,
        contactPerson: $('sCare').value.trim(),
        phone: $('sPhone').value.trim(),
        address: $('sAddress').value.trim(),
        createdAt: new Date().toISOString()
      });
      e.target.reset();
      saveData();
      renderAll();
      showToast('Client / Site saved.');
    });

    // Edit & Delete Site
    $('sitesTableWrap').addEventListener('click', (e) => {
      const editBtn = e.target.closest('[data-edit-site]');
      if (editBtn) {
        const s = findSite(editBtn.dataset.editSite);
        if (!s) return;
        $('esId').value = s.id;
        $('esName').value = s.name || '';
        $('esCare').value = s.contactPerson || '';
        $('esPhone').value = s.phone || '';
        $('esAddress').value = s.address || '';
        $('editSiteModal').classList.add('open');
        $('esName').focus();
        return;
      }
      const btn = e.target.closest('[data-del-site]');
      if (!btn) return;
      if (!confirm('Delete this client/site?')) return;
      state.sites = state.sites.filter((s) => s.id !== btn.dataset.delSite);
      saveData();
      renderAll();
      showToast('Client / Site deleted.');
    });

    $('cancelEditSiteBtn').addEventListener('click', () => {
      $('editSiteModal').classList.remove('open');
    });
    $('editSiteModal').addEventListener('click', (e) => {
      if (e.target === $('editSiteModal')) $('editSiteModal').classList.remove('open');
    });
    $('editSiteForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const id = $('esId').value;
      const s = findSite(id);
      if (!s) return;
      s.name = $('esName').value.trim();
      s.contactPerson = $('esCare').value.trim();
      s.phone = $('esPhone').value.trim();
      s.address = $('esAddress').value.trim();
      $('editSiteModal').classList.remove('open');
      saveData();
      renderAll();
      showToast('Client / Site updated.');
    });

    // Client Advance
    $('clientAdvanceForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const siteId = $('clientAdvSite').value;
      const amount = num($('clientAdvAmount').value);
      if (!siteId || amount <= 0) return;
      state.clientAdvances.push({
        id: uid(),
        siteId,
        date: $('clientAdvDate').value || todayISO(),
        amount,
        note: $('clientAdvNote').value.trim()
      });
      $('clientAdvAmount').value = '';
      $('clientAdvNote').value = '';
      saveData();
      renderAll();
      showToast('Client advance recorded.');
    });

    // Wage Payment
    $('wagePaymentForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const carpenterId = $('payCarpenter').value;
      const amount = num($('payAmount').value);
      if (!carpenterId || amount <= 0) return;
      state.wagePayments.push({
        id: uid(),
        carpenterId,
        date: $('payDate').value || todayISO(),
        amount,
        note: $('payNote').value.trim()
      });
      $('payAmount').value = '';
      $('payNote').value = '';
      saveData();
      renderAll();
      showToast('Wage payment recorded.');
    });

    // Carpenter Advance
    $('carpenterAdvanceForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const carpenterId = $('advCarpenter').value;
      const amount = num($('advAmount').value);
      if (!carpenterId || amount <= 0) return;
      state.carpenterAdvances.push({
        id: uid(),
        carpenterId,
        date: $('advDate').value || todayISO(),
        amount,
        note: $('advNote').value.trim()
      });
      $('advAmount').value = '';
      $('advNote').value = '';
      saveData();
      renderAll();
      showToast('Advance recorded.');
    });

    // Delete Payment / Advance
    $('paymentHistoryWrap').addEventListener('click', (e) => {
      const payBtn = e.target.closest('[data-del-pay]');
      if (payBtn) {
        state.wagePayments = state.wagePayments.filter((p) => p.id !== payBtn.dataset.delPay);
        saveData();
        renderAll();
        showToast('Payment deleted.');
        return;
      }
      const advBtn = e.target.closest('[data-del-adv]');
      if (advBtn) {
        state.carpenterAdvances = state.carpenterAdvances.filter((a) => a.id !== advBtn.dataset.delAdv);
        saveData();
        renderAll();
        showToast('Advance deleted.');
      }
    });

    // Reports Filters & Print
    ['repFilterSite', 'repFilterCarp', 'repStart', 'repEnd'].forEach((id) => {
      if ($(id)) $(id).addEventListener('change', renderSiteCarpenterReport);
    });
    if ($('printAllReportsBtn')) {
      $('printAllReportsBtn').addEventListener('click', () => window.print());
    }

    // Weekly Summary & Print
    $('calcWeekBtn').addEventListener('click', renderWeeklySummary);
    $('printSummaryBtn').addEventListener('click', () => window.print());

    // Invoice Events
    ['invBizName', 'invBizPhone', 'invNumber', 'invDate', 'invClientName', 'invClientPhone', 'invClientAddress', 'invAdvancePaid', 'invNotes'].forEach((id) => {
      $(id).addEventListener('input', () => {
        renderInvoicePreview();
        saveInvoiceDraft({ sync: false });
      });
    });
    $('invTemplate').addEventListener('change', () => {
      renderInvoicePreview();
      saveInvoiceDraft({ sync: true });
    });

    $('invSiteSelect').addEventListener('change', () => {
      const site = findSite($('invSiteSelect').value);
      if (!site) return;
      $('invClientName').value = site.name || '';
      $('invClientPhone').value = site.phone || '';
      $('invClientAddress').value = site.address || '';
      renderInvoicePreview();
      saveInvoiceDraft({ sync: true });
    });

    $('invLoadSiteBtn').addEventListener('click', () => {
      const siteId = $('invSiteSelect').value;
      if (!siteId) {
        showToast('Select a Client / Site first.');
        return;
      }
      const site = findSite(siteId);
      const entries = state.attendance.filter((a) => a.siteId === siteId);
      const laborCost = entries.reduce((s, a) => s + num(a.earned), 0);
      const advReceived = state.clientAdvances
        .filter((ca) => ca.siteId === siteId)
        .reduce((s, ca) => s + num(ca.amount), 0);

      invItems = [
        {
          description: `Carpentry Labor - ${site ? site.name : 'Site'} (${entries.length} entries)`,
          unit: 'qty',
          qty: 1,
          widthMm: 0,
          heightMm: 0,
          rate: laborCost
        }
      ];
      $('invAdvancePaid').value = String(advReceived);
      renderInvoiceItems();
      saveInvoiceDraft({ sync: true });
      showToast('Loaded site labor & advances.');
    });

    $('invAddItemBtn').addEventListener('click', () => {
      invItems.push({ description: '', unit: 'sqft', qty: 1, widthMm: 0, heightMm: 0, rate: 0 });
      renderInvoiceItems();
      saveInvoiceDraft({ sync: true });
    });

    $('invQuickPickItem').addEventListener('change', () => {
      const idxStr = $('invQuickPickItem').value;
      if (idxStr === '') return;
      const saved = (state.savedInvoiceItems || [])[Number(idxStr)];
      if (!saved) return;
      const newItem = {
        description: saved.description,
        unit: saved.unit || 'qty',
        qty: num(saved.qty || 1),
        widthMm: num(saved.widthMm || 0),
        heightMm: num(saved.heightMm || 0),
        rate: num(saved.rate)
      };
      if (invItems.length === 1 && !invItems[0].description.trim() && num(invItems[0].rate) === 0) {
        invItems[0] = newItem;
      } else {
        invItems.push(newItem);
      }
      $('invQuickPickItem').value = '';
      renderInvoiceItems();
      saveInvoiceDraft({ sync: true });
      showToast('Added saved item: ' + saved.description);
    });

    $('invManageSavedBtn').addEventListener('click', () => {
      renderSavedItemsModal();
      $('savedItemsModal').classList.add('open');
    });
    $('closeSavedItemsBtn').addEventListener('click', () => {
      $('savedItemsModal').classList.remove('open');
    });
    $('savedItemsModal').addEventListener('click', (e) => {
      if (e.target === $('savedItemsModal')) $('savedItemsModal').classList.remove('open');
    });
    $('savedItemsModalList').addEventListener('change', (e) => {
      if (!e.target.classList.contains('sv-unit')) return;
      const card = e.target.closest('[data-sv-idx]');
      if (!card) return;
      const idx = Number(card.dataset.svIdx);
      const item = state.savedInvoiceItems[idx];
      if (!item) return;
      item.unit = e.target.value;
      renderSavedItemsModal();
    });
    $('savedItemsModalList').addEventListener('click', (e) => {
      const saveBtn = e.target.closest('[data-save-sv]');
      if (saveBtn) {
        const idx = Number(saveBtn.dataset.saveSv);
        const card = saveBtn.closest('[data-sv-idx]');
        const item = state.savedInvoiceItems[idx];
        if (!item || !card) return;
        item.description = card.querySelector('.sv-desc').value.trim() || item.description;
        item.unit = card.querySelector('.sv-unit').value;
        if (item.unit === 'mm_sqft') {
          item.widthMm = num(card.querySelector('.sv-wmm')?.value);
          item.heightMm = num(card.querySelector('.sv-hmm')?.value);
        } else {
          item.qty = num(card.querySelector('.sv-qty')?.value);
        }
        item.rate = num(card.querySelector('.sv-rate').value);
        saveData();
        renderSavedItemsCatalog();
        renderInvoiceItems();
        renderSavedItemsModal();
        showToast('Saved item updated.');
        return;
      }
      const delBtn = e.target.closest('[data-del-sv]');
      if (delBtn) {
        const idx = Number(delBtn.dataset.delSv);
        state.savedInvoiceItems.splice(idx, 1);
        saveData();
        renderSavedItemsCatalog();
        renderInvoiceItems();
        renderSavedItemsModal();
        showToast('Saved item deleted.');
      }
    });

    $('invClearDraftBtn').addEventListener('click', () => {
      state.invoiceDraft = null;
      $('invSiteSelect').value = '';
      $('invClientName').value = '';
      $('invClientPhone').value = '';
      $('invClientAddress').value = '';
      $('invAdvancePaid').value = '0';
      $('invDate').value = todayISO();
      $('invNumber').value = `INV-${todayISO().replace(/-/g, '')}-01`;
      invItems = [{ description: 'Carpentry Work / Labor', unit: 'qty', qty: 1, widthMm: 0, heightMm: 0, rate: 0 }];
      saveData({ sync: true });
      renderInvoiceItems();
      showToast('Started fresh invoice.');
    });

    $('invItemsWrap').addEventListener('change', (e) => {
      const row = e.target.closest('.inv-item-row');
      if (!row) return;
      const idx = Number(row.dataset.invIdx);
      const item = invItems[idx];
      if (!item) return;
      if (e.target.classList.contains('inv-it-saved')) {
        const sIdx = e.target.value;
        if (sIdx === '') return;
        const saved = (state.savedInvoiceItems || [])[Number(sIdx)];
        if (saved) {
          item.description = saved.description;
          item.unit = saved.unit || 'qty';
          item.qty = num(saved.qty || 1);
          item.widthMm = num(saved.widthMm || 0);
          item.heightMm = num(saved.heightMm || 0);
          item.rate = num(saved.rate);
          renderInvoiceItems();
          saveInvoiceDraft({ sync: true });
        }
        return;
      }
      if (e.target.classList.contains('inv-it-unit')) {
        item.unit = e.target.value;
        if (rememberInvoiceItem(item)) renderSavedItemsCatalog();
        renderInvoiceItems();
        saveInvoiceDraft({ sync: true });
        return;
      }
      if (e.target.classList.contains('inv-it-desc')) {
        const match = (state.savedInvoiceItems || []).find(
          (s) => s.description.toLowerCase() === item.description.trim().toLowerCase()
        );
        if (match && num(item.rate) === 0) {
          item.unit = match.unit || 'qty';
          item.qty = num(match.qty || 1);
          item.widthMm = num(match.widthMm || 0);
          item.heightMm = num(match.heightMm || 0);
          item.rate = num(match.rate);
          renderInvoiceItems();
        }
      }
      if (rememberInvoiceItem(item)) renderSavedItemsCatalog();
      saveInvoiceDraft({ sync: true });
    });

    $('invItemsWrap').addEventListener('input', (e) => {
      const row = e.target.closest('.inv-item-row');
      if (!row) return;
      const idx = Number(row.dataset.invIdx);
      const item = invItems[idx];
      if (!item) return;
      if (e.target.classList.contains('inv-it-desc')) {
        item.description = e.target.value;
        const match = (state.savedInvoiceItems || []).find(
          (s) => s.description.toLowerCase() === item.description.trim().toLowerCase()
        );
        if (match && num(item.rate) === 0) {
          item.unit = match.unit || 'qty';
          item.qty = num(match.qty || 1);
          item.widthMm = num(match.widthMm || 0);
          item.heightMm = num(match.heightMm || 0);
          item.rate = num(match.rate);
          renderInvoiceItems();
          saveInvoiceDraft({ sync: false });
          return;
        }
      }
      if (e.target.classList.contains('inv-it-qty')) item.qty = num(e.target.value);
      if (e.target.classList.contains('inv-it-wmm')) item.widthMm = num(e.target.value);
      if (e.target.classList.contains('inv-it-hmm')) item.heightMm = num(e.target.value);
      if (e.target.classList.contains('inv-it-rate')) item.rate = num(e.target.value);
      const m = computeInvItemMetrics(item);
      row.querySelector('.inv-item-amt').textContent = money(m.amount);
      renderInvoicePreview();
      saveInvoiceDraft({ sync: false });
    });

    $('invItemsWrap').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-del-inv-item]');
      if (!btn) return;
      const idx = Number(btn.dataset.delInvItem);
      if (invItems.length <= 1) {
        invItems = [{ description: '', unit: 'qty', qty: 1, widthMm: 0, heightMm: 0, rate: 0 }];
      } else {
        invItems.splice(idx, 1);
      }
      renderInvoiceItems();
      saveInvoiceDraft({ sync: true });
    });

    $('invPrintBtn').addEventListener('click', () => {
      const inv = getInvoiceFormValues();
      const oldTitle = document.title;
      document.title = `${inv.invNumber} - ${inv.clientName}`;
      window.print();
      document.title = oldTitle;
    });

    $('invDownloadPdfBtn').addEventListener('click', () => {
      const inv = getInvoiceFormValues();
      const blob = buildInvoicePdfBytes(inv);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const safeName = (inv.invNumber || 'Invoice').replace(/[^a-zA-Z0-9_-]/g, '_');
      a.download = `${safeName}.pdf`;
      a.click();
      URL.revokeObjectURL(a.href);
      showToast('PDF downloaded!');
    });

    $('invSaveBtn').addEventListener('click', () => {
      const inv = getInvoiceFormValues();
      state.invoices.push({
        id: uid(),
        ...inv,
        createdAt: new Date().toISOString()
      });
      saveData();
      renderSavedInvoices();
      showToast('Invoice saved to history.');
    });

    $('savedInvoicesWrap').addEventListener('click', (e) => {
      const loadBtn = e.target.closest('[data-load-inv]');
      if (loadBtn) {
        const inv = state.invoices.find((x) => x.id === loadBtn.dataset.loadInv);
        if (!inv) return;
        $('invBizName').value = inv.bizName || 'Vinod Monteiro';
        $('invBizPhone').value = inv.bizPhone || '8123612333';
        $('invNumber').value = inv.invNumber || '';
        $('invDate').value = inv.invDate || todayISO();
        $('invClientName').value = inv.clientName || '';
        $('invClientPhone').value = inv.clientPhone || '';
        $('invClientAddress').value = inv.clientAddress || '';
        $('invAdvancePaid').value = String(inv.advancePaid || 0);
        $('invNotes').value = inv.notes || '';
        if ($('invTemplate')) $('invTemplate').value = inv.template || 'slate';
        invItems = Array.isArray(inv.items) && inv.items.length
          ? inv.items.map((it) => ({
              description: it.description,
              unit: it.unit || 'qty',
              qty: it.qty,
              widthMm: it.widthMm || 0,
              heightMm: it.heightMm || 0,
              rate: it.rate
            }))
          : [{ description: 'Carpentry Work / Labor', unit: 'qty', qty: 1, widthMm: 0, heightMm: 0, rate: 0 }];
        renderInvoiceItems();
        showToast('Invoice loaded.');
        return;
      }
      const delBtn = e.target.closest('[data-del-inv]');
      if (delBtn) {
        state.invoices = state.invoices.filter((x) => x.id !== delBtn.dataset.delInv);
        saveData();
        renderSavedInvoices();
        showToast('Invoice deleted.');
      }
    });

    // Cloud Sync Controls
    $('connectPinBtn').addEventListener('click', async () => {
      activePin = sanitizePin($('roomPinInput').value);
      cloudDbUrl = normalizeDbUrl($('cloudDbUrlInput').value);
      saveMeta();
      loadLocalData();
      renderAll();
      if (cloudDbUrl && activePin !== 'default') {
        await downloadFromCloud();
      } else {
        setSyncStatus('', activePin === 'default' ? 'Local Mode' : `PIN: ${activePin} (Local)`);
        showToast('PIN updated.');
      }
    });

    $('downloadCloudBtn').addEventListener('click', () => {
      activePin = sanitizePin($('roomPinInput').value);
      cloudDbUrl = normalizeDbUrl($('cloudDbUrlInput').value);
      saveMeta();
      downloadFromCloud();
    });

    $('uploadCloudBtn').addEventListener('click', () => {
      activePin = sanitizePin($('roomPinInput').value);
      cloudDbUrl = normalizeDbUrl($('cloudDbUrlInput').value);
      saveMeta();
      uploadToCloud();
    });

    $('copyPhoneLinkBtn').addEventListener('click', async () => {
      const pin = sanitizePin($('roomPinInput').value || activePin);
      const db = normalizeDbUrl($('cloudDbUrlInput').value || cloudDbUrl);
      const url = new URL(window.location.href);
      url.search = '';
      if (pin !== 'default') url.searchParams.set('pin', pin);
      if (db) url.searchParams.set('db', db);
      try {
        await navigator.clipboard.writeText(url.toString());
        showToast('1-Click Phone Link copied!');
      } catch {
        prompt('Copy this link for your phone/PC:', url.toString());
      }
    });

    // PWA Install
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
    });

    $('installPwaBtn').addEventListener('click', async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
      } else {
        showToast('Use Chrome/Edge menu → "Install App" or "Add to Home Screen".');
      }
    });

    // Backup & Restore
    $('exportBackupBtn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `carpenter-app-backup-${todayISO()}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      showToast('Backup downloaded.');
    });

    $('restoreFileInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          state = {
            ...EMPTY_DATA(),
            ...parsed,
            carpenters: Array.isArray(parsed.carpenters) ? parsed.carpenters : [],
            sites: Array.isArray(parsed.sites) ? parsed.sites : [],
            attendance: Array.isArray(parsed.attendance) ? parsed.attendance : [],
            wagePayments: Array.isArray(parsed.wagePayments) ? parsed.wagePayments : [],
            carpenterAdvances: Array.isArray(parsed.carpenterAdvances) ? parsed.carpenterAdvances : [],
            clientAdvances: Array.isArray(parsed.clientAdvances) ? parsed.clientAdvances : [],
            invoices: Array.isArray(parsed.invoices) ? parsed.invoices : []
          };
          saveData();
          renderAll();
          showToast('Backup restored successfully!');
        } catch {
          showToast('Invalid JSON backup file.');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    $('clearLocalDataBtn').addEventListener('click', () => {
      if (!confirm('Delete all local data for the current PIN? This cannot be undone.')) return;
      state = EMPTY_DATA();
      localStorage.removeItem(dataStorageKey(activePin));
      renderAll();
      showToast('Local data cleared.');
    });
  }

  // --- Init ---
  function init() {
    $('attDate').value = todayISO();
    $('clientAdvDate').value = todayISO();
    $('payDate').value = todayISO();
    $('advDate').value = todayISO();
    $('weekStart').value = shiftDaysISO(-6);
    $('weekEnd').value = todayISO();
    $('invDate').value = todayISO();
    $('invNumber').value = `INV-${todayISO().replace(/-/g, '')}-01`;

    loadMetaFromUrlAndStorage();
    loadLocalData();
    pruneTypingPrefixJunk();
    restoreInvoiceDraft();
    bindEvents();
    renderAll();

    if (cloudDbUrl && activePin !== 'default') {
      downloadFromCloud({ silent: true });
    } else if (activePin !== 'default') {
      setSyncStatus('', `PIN: ${activePin} (Local)`);
    } else {
      setSyncStatus('', 'Local Mode');
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  init();
})();
