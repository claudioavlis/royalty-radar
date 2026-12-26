(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  const THEME_KEY = 'kdp_theme';
  const DEFAULT_PREFS = { applyUsTax: true, usTaxRate: 0.30, manualUsdByMonth: {}, kdpDashboardOverrides: {}, kenpMode: 'latest', manualKenpRates: {} };

  const state = {
    store: KDP.emptyStore(),   // dados guardados (nuvem): { meta, months }
    dataset: null,
    analysis: null,
    selectedMonth: null,
    activeTab: 'overview',
    dailyChartMode: 'revenue',
    authorScope: 'month',
    bookSearch: '',
    bookAuthorFilter: 'ALL',
    bookSort: 'totalBrl',
    lastDayFraction: null,     // null = automático (hora atual / dia fechado)
    applyUsTax: true,
    usTaxRate: 0.30,           // 30% retenção na fonte Amazon.com
    fxByMonth: {},             // fechamento do dólar no último dia útil de cada mês
    manualUsdByMonth: {},      // overrides manuais opcionais por mês
    kenpMode: 'latest',        // calibração do KENP: latest | avg3 | avg
    manualKenpRates: {},       // taxa KENP manual por loja (moeda local)
    kdpDashboardOverrides: {}, // { '2026-12': 3520.32 }
    isFetchingFx: false,
    user: null,
    localMode: false,          // sem nuvem: nada é salvo
    busy: false,
  };

  const cloud = () => global.KdpCloud;
  const canSave = () => !state.localMode && cloud() && cloud().user;

  function loadPrefsFromStore() {
    const prefs = Object.assign({}, DEFAULT_PREFS, state.store.meta.prefs || {});
    state.applyUsTax = prefs.applyUsTax !== false;
    state.usTaxRate = Number.isFinite(prefs.usTaxRate) ? prefs.usTaxRate : 0.30;
    state.manualUsdByMonth = Object.assign({}, prefs.manualUsdByMonth || {});
    state.kdpDashboardOverrides = Object.assign({}, prefs.kdpDashboardOverrides || {});
    state.kenpMode = ['latest', 'avg3', 'avg'].includes(prefs.kenpMode) ? prefs.kenpMode : 'latest';
    state.manualKenpRates = Object.assign({}, prefs.manualKenpRates || {});
    if (state.store.meta.fx) {
      KDP.seedFxCache(state.store.meta.fx);
      state.fxByMonth = Object.assign({}, state.store.meta.fx, state.fxByMonth);
    }
  }

  async function persist(changes) {
    if (!canSave()) return;
    try {
      await cloud().save(changes);
    } catch (err) {
      console.error(err);
      showToast(err && err.code === 'permission-denied'
        ? 'Sem permissão para salvar (confira as regras do Firestore).'
        : 'Não foi possível salvar na nuvem. Tente de novo.', true);
    }
  }

  let metaTimer = null;
  function persistMetaSoon() {
    clearTimeout(metaTimer);
    metaTimer = setTimeout(() => persist({ meta: state.store.meta }), 600);
  }

  function savePrefs() {
    state.store.meta.prefs = {
      applyUsTax: state.applyUsTax,
      usTaxRate: state.usTaxRate,
      manualUsdByMonth: state.manualUsdByMonth,
      kdpDashboardOverrides: state.kdpDashboardOverrides,
      kenpMode: state.kenpMode,
      manualKenpRates: state.manualKenpRates,
    };
    persistMetaSoon();
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(message, isError = false) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.className = isError ? 'toast error' : 'toast';
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 4400);
  }

  function formatCurrenciesHtml(map) {
    const parts = Object.entries(map || {})
      .filter(([, v]) => Math.abs(v) > 0.001)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([cur, v]) => `${cur} ${KDP.fmtDec(v, 2)}`);
    return parts.length ? parts.join(' · ') : '—';
  }

  function recomputeAndRender() {
    if (!state.dataset) return;
    const override = state.kdpDashboardOverrides[state.selectedMonth];
    state.analysis = KDP.computeAnalytics(state.dataset, {
      selectedMonth: state.selectedMonth,
      fxByMonth: state.fxByMonth,
      manualUsdByMonth: state.manualUsdByMonth,
      applyUsTax: state.applyUsTax,
      usTaxRate: state.usTaxRate,
      lastDayFraction: state.lastDayFraction,
      kdpDashboardTotalBrl: override,
      kenpMode: state.kenpMode,
      manualKenpRates: state.manualKenpRates,
    });
    renderDashboard();
  }

  async function syncOnlineFx(forceRefresh = false) {
    if (!state.dataset || !KDP.fetchMonthlyFxRates) return;
    state.isFetchingFx = true;
    const btn = document.getElementById('btnSyncFx');
    if (btn) { btn.disabled = true; btn.innerHTML = '↻ <span class="btn-label">Buscando…</span>'; }

    try {
      const results = await KDP.fetchMonthlyFxRates(state.dataset.months, forceRefresh);
      state.fxByMonth = Object.assign({}, state.fxByMonth, results);
      const count = Object.keys(results).length;
      const prevFx = JSON.stringify(state.store.meta.fx || {});
      state.store.meta.fx = Object.assign({}, state.store.meta.fx || {}, results);
      if (JSON.stringify(state.store.meta.fx) !== prevFx) persistMetaSoon();
      recomputeAndRender();
      if (count > 0) {
        const curFx = results[state.selectedMonth];
        const detail = curFx
          ? ` (${KDP.formatMonthLabel(state.selectedMonth)}: USD R$ ${KDP.fmtDec(curFx.usdBrl, 4)} em ${KDP.formatDateBR(curFx.closingDate)})`
          : '';
        showToast(`Câmbio do último dia útil atualizado online para ${count} mês(es)${detail}.`);
      } else {
        showToast('Sem conexão com APIs de câmbio — usando taxas de referência offline.', true);
      }
    } catch (err) {
      console.error(err);
      showToast('Não foi possível consultar o dólar online; usando taxas salvas.', true);
    } finally {
      state.isFetchingFx = false;
      if (btn) { btn.disabled = false; btn.innerHTML = '↻ <span class="btn-label">Dólar online</span>'; }
    }
  }

  function readFileAsArrayBuffer(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.onerror = () => reject(new Error(`Falha ao ler "${file.name}".`));
      reader.readAsArrayBuffer(file);
    });
  }

  function setBusy(text) {
    state.busy = !!text;
    const el = document.getElementById('busyOverlay');
    if (text) document.getElementById('busyText').textContent = text;
    el.classList.toggle('hidden', !text);
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => /\.xlsx?$/i.test(f.name));
    if (!files.length) {
      if (fileList && fileList.length) showToast('Envie o arquivo .xlsx exportado do painel do KDP.', true);
      return;
    }
    if (state.busy) return;
    // Arquivos mais antigos primeiro: o mais recente prevalece nos dias em comum
    files.sort((a, b) => a.lastModified - b.lastModified);
    let store = state.store;
    const changed = new Set();
    const changedRaw = new Set();
    const done = [];
    try {
      for (const file of files) {
        setBusy(`Lendo ${file.name}…`);
        const buf = await readFileAsArrayBuffer(file);
        const parsed = KDP.parseWorkbook(buf, file.name);
        if (!parsed.months.length) throw new Error(`"${file.name}": nenhum registro com data válida foi encontrado.`);
        const res = KDP.mergeParsedIntoStore(store, parsed);
        store = res.store;
        res.changedMonths.forEach((m) => changed.add(m));
        (res.changedRaw || []).forEach((m) => changedRaw.add(m));
        done.push(parsed);
      }
      state.store = store;
      if (canSave()) {
        setBusy('Salvando na sua conta…');
        const changes = { meta: store.meta };
        for (const m of changed) changes[KDP.docKeyForMonth(m)] = store.months[m] || null;
        for (const m of changedRaw) changes[KDP.docKeyForRaw(m)] = (m === 'misc' ? store.rawMisc : store.raw[m]) || null;
        await cloud().save(changes);
      }
      const newest = done[done.length - 1];
      state.selectedMonth = newest.months[0];
      applyStoreToView();
      const range = `${KDP.formatDateBR(newest.minDate)} a ${KDP.formatDateBR(newest.maxDate)}`;
      showToast(files.length > 1
        ? `${files.length} relatórios ${canSave() ? 'salvos' : 'carregados'} (${changed.size} mês(es) atualizados).`
        : `"${newest.fileName}" ${canSave() ? 'salvo na sua conta' : 'carregado'} — ${range}.`);
      syncOnlineFx(false);
    } catch (err) {
      console.error(err);
      showToast(err.message || 'Erro ao ler o arquivo Excel.', true);
    } finally {
      setBusy(null);
    }
  }

  /** Reconstrói o dataset a partir do store e mostra painel ou tela de envio */
  function applyStoreToView() {
    const ds = KDP.datasetFromStore(state.store);
    const hasData = ds.months.length > 0;
    document.getElementById('landingView').classList.toggle('hidden', hasData);
    document.getElementById('dashboardView').classList.toggle('hidden', !hasData);
    document.getElementById('topActions').classList.toggle('hidden', !hasData);
    if (!hasData) {
      state.dataset = null;
      state.analysis = null;
      document.getElementById('brandSub').textContent = 'Envie o relatório .xlsx do Amazon KDP';
      return;
    }
    state.dataset = ds;
    if (!ds.months.includes(state.selectedMonth)) state.selectedMonth = ds.months[0];
    const monthSel = document.getElementById('monthSelect');
    monthSel.innerHTML = ds.months
      .map((m) => `<option value="${m}">${KDP.formatMonthLabel(m)}</option>`)
      .join('');
    monthSel.value = state.selectedMonth;
    recomputeAndRender();
  }

  function renderDashboard() {
    const a = state.analysis;
    const ds = state.dataset;
    const t = a.totals;
    const p = a.projection;
    const taxPct = Math.round(a.usTaxRate * 100);

    document.getElementById('brandSub').textContent = `${KDP.formatDateBR(ds.minDate)} a ${KDP.formatDateBR(ds.maxDate)} • ${ds.months.length} mês(es) guardado(s)`;

    const calBadge = a.reconciliationMode === 'dashboard'
      ? `<span class="pill pill-kenp">✓ Reconciliado c/ Painel KDP</span>`
      : a.reconciliationMode === 'closed_summary'
        ? `<span class="pill pill-kenp">✓ Mês fechado (Resumo KDP)</span>`
        : `<span class="pill pill-primary">KENP ${(() => { const ac = a.autoCalibration; const n = (ac.usedMonths || []).length; return n > 1 ? `calibrado pela média de ${n} meses` : ac.referenceMonth ? `auto-calibrado (${KDP.formatMonthLabel(ac.referenceMonth)})` : 'com taxas padrão'; })()}${Object.keys(state.manualKenpRates || {}).length ? ' + manual' : ''}</span>`;

    const usdDateStr = a.fxInfo.closingDate ? ` (${KDP.formatDateBR(a.fxInfo.closingDate)})` : '';
    const fxBadge = `<span class="pill pill-ebook tabular">USD: R$ ${KDP.fmtDec(a.fxInfo.usdBrl, 4)}${usdDateStr} · ${escapeHtml(a.fxInfo.source)}</span>`;
    const usTaxBadge = a.applyUsTax
      ? `<span class="pill" style="background:var(--danger-soft);color:var(--danger)">Retenção EUA Amazon.com: -${taxPct}% (-${KDP.fmtBRL(t.usTaxBrl)})</span>`
      : `<span class="pill">Retenção EUA desativada</span>`;

    document.getElementById('infoStripLeft').innerHTML = `
      <strong>${escapeHtml(a.selectedMonthLabel)}</strong>
      <span class="curr-tags">(${a.daily.length}d de ${p.totalDaysInMonth})</span>
      ${fxBadge}
      ${usTaxBadge}
      ${calBadge}
    `;

    // KPI Cards (Faturamento Líquido após -30% Amazon.com em destaque!)
    const paidShare = t.totalBrl > 0 ? t.paidBrl / t.totalBrl : 0;
    const kenpShare = t.totalBrl > 0 ? t.kenpBrl / t.totalBrl : 0;
    const vsPrevHtml = a.prevMonth && a.prevMonth.totalBrl > 0
      ? (() => {
          const compVal = p.isPartial ? p.base : t.totalBrl;
          const diffPct = (compVal - a.prevMonth.totalBrl) / a.prevMonth.totalBrl;
          const sign = diffPct >= 0 ? '+' : '';
          const color = diffPct >= 0 ? 'var(--kenp)' : 'var(--danger)';
          return `<span style="color:${color};font-weight:700">${sign}${KDP.fmtPct(diffPct)}</span> vs. ${a.prevMonth.label} líq.`;
        })()
      : 'Sem mês anterior para comparar';

    const us = a.usStoreSummary;

    document.getElementById('kpiGrid').innerHTML = `
      <div class="kpi-card" style="--accent: var(--primary)">
        <div class="kpi-label"><span>Faturamento Líquido</span><span class="pill pill-primary">${escapeHtml(a.selectedMonthLabel)}</span></div>
        <div class="kpi-value tabular">${KDP.fmtBRL(t.totalBrl)}</div>
        <div class="kpi-meta tabular" style="margin-bottom:4px">
          <span>Bruto: <strong>${KDP.fmtBRL(t.grossBrl)}</strong></span>
          ${a.applyUsTax ? `<span style="color:var(--danger)">EUA -${taxPct}%: <strong>-${KDP.fmtBRL(t.usTaxBrl)}</strong></span>` : ''}
        </div>
        <div class="split-bar">
          <div class="split-bar-kenp" style="width:${(kenpShare * 100).toFixed(1)}%"></div>
          <div class="split-bar-ebook" style="width:${(paidShare * 100).toFixed(1)}%"></div>
        </div>
        <div class="kpi-meta tabular">
          <span class="val-kenp">KENP ${KDP.fmtPct(kenpShare, 0)}</span>
          <span>•</span>
          <span class="val-ebook">Livros ${KDP.fmtPct(paidShare, 0)}</span>
        </div>
      </div>

      <div class="kpi-card" style="--accent: #38bdf8">
        <div class="kpi-label"><span>${p.isPartial ? 'Projeção Líquida (Mês)' : 'Fechamento Líquido'}</span><span>${p.totalDaysInMonth} dias</span></div>
        <div class="kpi-value tabular">${KDP.fmtBRL(p.base)}</div>
        <div class="kpi-meta tabular">
          ${p.isPartial
            ? `<span>Faixa: <strong>${KDP.fmtBRL(p.conservative, 0)}</strong> a <strong>${KDP.fmtBRL(p.optimistic, 0)}</strong></span>`
            : `<span>Média líq.: <strong>${KDP.fmtBRL(p.baseAvgDay)}/dia</strong></span>`}
        </div>
        <div class="kpi-meta" style="margin-top:6px">${vsPrevHtml}</div>
      </div>

      <div class="kpi-card" style="--accent: var(--danger)">
        <div class="kpi-label"><span>Amazon.com (EUA -${taxPct}%)</span><span>Líquido EUA</span></div>
        <div class="kpi-value tabular">${KDP.fmtBRL(us.totalBrl)}</div>
        <div class="kpi-meta tabular">
          <span>Bruto EUA: <strong>${KDP.fmtBRL(us.grossBrl)}</strong></span>
        </div>
        <div class="kpi-meta tabular" style="margin-top:6px">
          <span style="color:var(--danger)">Taxa retida (-${taxPct}%): <strong>-${KDP.fmtBRL(us.usTaxBrl)}</strong></span>
        </div>
      </div>

      <div class="kpi-card" style="--accent: var(--kenp)">
        <div class="kpi-label"><span>Pedidos &amp; KENP</span><span>${KDP.fmtInt(t.totalOrders)} pedidos</span></div>
        <div class="kpi-value tabular">${KDP.fmtInt(t.kenpPages)} <span style="font-size:14px;font-weight:600;color:var(--text-muted)">págs.</span></div>
        <div class="kpi-meta tabular">
          <span class="pill pill-ebook">${KDP.fmtInt(t.paidNet)} pagos</span>
          <span class="pill pill-free">${KDP.fmtInt(t.freeNet)} grátis</span>
        </div>
        <div class="kpi-meta tabular" style="margin-top:6px">
          ${t.paidRefunds > 0 ? `<span style="color:var(--danger)">${KDP.fmtInt(t.paidRefunds)} reembolso(s)</span> • ` : ''}Média: <strong>${KDP.fmtInt(p.avgClosed.kenpPages)} págs/dia</strong>
        </div>
      </div>
    `;

    renderOverviewTab();
    renderDailyTab();
    renderAuthorsTab();
    renderBooksAndShopsTab();
    renderExpensesTab();
    renderCatalogTab();
    renderSheetsTab();
  }

  function renderCatalogTab() {
    if (!KDP.renderCatalogTab || state.activeTab !== 'catalog') return;
    KDP.renderCatalogTab({
      root: document.getElementById('catalogRoot'),
      dataset: state.dataset,
      analysis: state.analysis,
      catalogMeta: state.store.meta.catalog || {},
      seriesMap: state.store.meta.seriesMap || null,
      covers: state.store.covers || {},
      onSeriesMapChange(map, error) {
        if (error) { showToast(`Não consegui ler a planilha: ${error}`, true); return; }
        if (map) state.store.meta.seriesMap = map; else delete state.store.meta.seriesMap;
        persistMetaSoon();
        renderCatalogTab();
        showToast(map ? `Planilha de séries importada: ${map.count} livros.` : 'Planilha de séries removida.');
      },
      onMetaChange(key, patch) {
        const cat = Object.assign({}, state.store.meta.catalog || {});
        if (patch) cat[key] = patch; else delete cat[key];
        state.store.meta.catalog = cat;
        persistMetaSoon();
        renderCatalogTab();
      },
      onBusy(text) { setBusy(text); },
      onCoversBulk(found, missed) {
        const n = Object.keys(found).length;
        if (n) {
          const covers = Object.assign({}, state.store.covers || {}, found);
          state.store.covers = covers;
          persist({ covers });
          renderCatalogTab();
        }
        showToast(`${n} capa(s) salva(s).${missed.length ? ` ${missed.length} imagem(ns) sem livro — veja o resumo no Catálogo.` : ''}`, !n);
        if (!n) renderCatalogTab();
      },
      onCoverChange(key, dataUrl) {
        const covers = Object.assign({}, state.store.covers || {});
        if (dataUrl) covers[key] = dataUrl; else delete covers[key];
        state.store.covers = covers;
        persist({ covers });
        renderCatalogTab();
        showToast(dataUrl ? 'Capa salva.' : 'Capa removida.');
      },
    });
  }

  function renderSheetsTab() {
    if (!KDP.renderSheetsTab || state.activeTab !== 'sheets') return;
    KDP.renderSheetsTab({ root: document.getElementById('sheetsRoot'), store: state.store });
  }

  function renderExpensesTab() {
    if (!KDP.renderExpensesTab) return;
    KDP.renderExpensesTab({
      root: document.getElementById('expensesRoot'),
      analysis: state.analysis,
      selectedMonth: state.selectedMonth,
      expenses: state.store.meta.expenses,
      onChange(next) {
        state.store.meta.expenses = next;
        persistMetaSoon();
        renderExpensesTab();
        if (!canSave()) showToast('Modo local: as despesas não ficam salvas.', true);
      },
    });
    const exp = KDP.normalizeExpenses(state.store.meta.expenses);
    const onFiscal = (nextFiscal) => {
      const cur = KDP.normalizeExpenses(state.store.meta.expenses);
      cur.fiscal = nextFiscal;
      state.store.meta.expenses = cur;
      persistMetaSoon();
      renderExpensesTab();
      if (!canSave()) showToast('Modo local: os ajustes não ficam salvos.', true);
    };
    const fiscalCtx = (rootId) => ({
      root: document.getElementById(rootId),
      analysis: state.analysis,
      selectedMonth: state.selectedMonth,
      fiscal: exp.fiscal,
      expenses: exp,
      toast: showToast,
      onChange: onFiscal,
    });
    if (KDP.renderCompanyPanel) KDP.renderCompanyPanel(fiscalCtx('companyRoot'));
    if (KDP.renderFiscalPanel) KDP.renderFiscalPanel(fiscalCtx('fiscalRoot'));
    if (KDP.renderReservePanel) KDP.renderReservePanel(fiscalCtx('reserveRoot'));
    if (KDP.renderInvoicePanel) {
      KDP.renderInvoicePanel({
        root: document.getElementById('invoiceRoot'),
        dataset: state.dataset,
        analysis: state.analysis,
        selectedMonth: state.selectedMonth,
        toast: showToast,
      });
    }
  }

  function renderOverviewTab() {
    const a = state.analysis;
    const p = a.projection;
    const t = a.totals;
    const taxPct = Math.round(a.usTaxRate * 100);

    const projPanel = document.getElementById('projectionPanel');
    if (p.isPartial) {
      const approxHour = Math.floor(p.lastDayFraction * 24);
      const approxMin = Math.round((p.lastDayFraction * 24 - approxHour) * 60);
      const timeHint = p.lastDayFraction >= 0.99
        ? 'Dia fechado (100%)'
        : `~${String(approxHour).padStart(2, '0')}:${String(approxMin).padStart(2, '0')} (${Math.round(p.lastDayFraction * 100)}% do dia)`;

      projPanel.innerHTML = `
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Projeção de Faturamento Líquido — ${escapeHtml(a.selectedMonthLabel)} (${p.totalDaysInMonth} dias)</h3>
            <p class="panel-subtitle">Já descontando -${taxPct}% de retenção na Amazon.com • Baseado em ${p.closedCount} dias fechados (${KDP.fmtBRL(p.closedSummary.totalBrl)}) ${p.partialLastDay ? `+ dia parcial (${KDP.formatDateBR(p.partialLastDay.date)}: ${KDP.fmtBRL(p.partialLastDay.totalBrl)})` : ''}</p>
          </div>
          <span class="pill pill-primary">${KDP.fmtDec(p.elapsedEffectiveDays, 2)} dias decorridos · ${KDP.fmtDec(p.remainingDays, 2)} restantes</span>
        </div>
        <div class="proj-grid">
          <div class="proj-card">
            <div class="proj-tag">Cenário Conservador (Líquido)</div>
            <div class="proj-val tabular">${KDP.fmtBRL(p.conservative)}</div>
            <div class="proj-desc">Média dos ${p.closedCount} dias fechados (<strong>${KDP.fmtBRL(p.avgClosed.totalBrl)}/dia</strong>) × ${p.totalDaysInMonth} dias.</div>
          </div>
          <div class="proj-card featured">
            <div class="proj-tag">Cenário Base / Realista (Líquido)</div>
            <div class="proj-val tabular">${KDP.fmtBRL(p.base)}</div>
            <div class="proj-desc">Ritmo atual (<strong>${KDP.fmtBRL(p.baseAvgDay)}/dia</strong>). Bruto projetado: <strong>${KDP.fmtBRL(p.baseGross, 0)}</strong> · Retenção EUA: <strong style="color:var(--danger)">-${KDP.fmtBRL(p.baseUsTax, 0)}</strong>.</div>
          </div>
          <div class="proj-card">
            <div class="proj-tag">Cenário Otimista (Tendência Recente)</div>
            <div class="proj-val tabular">${KDP.fmtBRL(p.optimistic)}</div>
            <div class="proj-desc">Acumulado real + ${KDP.fmtDec(p.remainingDays, 1)} dias no ritmo recente (<strong>${KDP.fmtBRL(p.avgRecentClosed)}/dia</strong>).</div>
          </div>
        </div>
        <div class="proj-controls">
          <div class="range-wrap">
            <label for="lastDaySlider"><strong>Progresso do último dia (${KDP.formatDateBR(a.daily[a.daily.length - 1].date)}):</strong></label>
            <input type="range" id="lastDaySlider" min="15" max="100" step="1" value="${Math.round(p.lastDayFraction * 100)}" />
            <span class="pill pill-primary tabular">${timeHint}</span>
          </div>
          <div class="range-actions">
            ${p.lastDayFractionIsAuto ? '<span class="pill">automático</span>' : '<button class="btn btn-sm btn-ghost" id="btnAutoDay">Automático</button>'}
            <button class="btn btn-sm" id="btnToggleFullDay">${p.lastDayFraction >= 0.99 ? 'Marcar dia parcial' : 'Considerar dia fechado'}</button>
          </div>
        </div>
      `;

      document.getElementById('lastDaySlider').addEventListener('change', (e) => {
        state.lastDayFraction = Number(e.target.value) / 100;
        recomputeAndRender();
      });
      document.getElementById('btnToggleFullDay').addEventListener('click', () => {
        state.lastDayFraction = p.lastDayFraction >= 0.99 ? 0.6 : 1.0;
        recomputeAndRender();
      });
      const autoBtn = document.getElementById('btnAutoDay');
      if (autoBtn) autoBtn.addEventListener('click', () => { state.lastDayFraction = null; recomputeAndRender(); });
    } else {
      projPanel.innerHTML = `
        <div class="panel-header" style="margin-bottom:0">
          <div>
            <h3 class="panel-title">Mês Completo — ${escapeHtml(a.selectedMonthLabel)} (${p.totalDaysInMonth} dias)</h3>
            <p class="panel-subtitle">Bruto: <strong>${KDP.fmtBRL(t.grossBrl)}</strong> · Retenção EUA (-${taxPct}% Amazon.com): <strong style="color:var(--danger)">-${KDP.fmtBRL(t.usTaxBrl)}</strong> · <strong>Líquido: ${KDP.fmtBRL(t.totalBrl)}</strong> (média ${KDP.fmtBRL(p.baseAvgDay)}/dia).</p>
          </div>
          <span class="pill pill-kenp">Mês completo</span>
        </div>
      `;
    }

    // Monthly History Table (com fechamento do dólar de cada mês + Bruto + Retenção EUA + Líquido)
    document.getElementById('monthlyHistoryBody').innerHTML = a.monthlyHistory.map((m) => `
      <tr class="${m.month === a.selectedMonth ? 'row-highlight' : ''}">
        <td><strong>${escapeHtml(m.label)}</strong> ${m.isPartial ? `<span class="curr-tags">(${m.activeDays}d)</span>` : ''}</td>
        <td class="num tabular">R$ ${KDP.fmtDec(m.usdBrl, 4)}<div class="curr-tags">${m.usdClosingDate ? KDP.formatDateBR(m.usdClosingDate) : escapeHtml(m.usdSource)}</div></td>
        <td class="num">${KDP.fmtInt(m.paidNet)}</td>
        <td class="num">${KDP.fmtInt(m.freeNet)}</td>
        <td class="num">${KDP.fmtInt(m.kenpPages)}</td>
        <td class="num">${KDP.fmtBRL(m.grossBrl)}</td>
        <td class="num" style="color:var(--danger)">${m.usTaxBrl > 0 ? '-' + KDP.fmtBRL(m.usTaxBrl) : '—'}</td>
        <td class="num val-total">${KDP.fmtBRL(m.totalBrl)}</td>
        <td class="num">${KDP.fmtBRL(m.avgPerDay)}</td>
        <td><span class="pill ${m.isClosed ? 'pill-kenp' : 'pill-primary'}">${escapeHtml(m.statusLabel)}</span></td>
      </tr>
    `).join('');

    if (state.activeTab === 'overview') {
      KDP.renderDailyChart('dailyChart', a, state.dailyChartMode);
      KDP.renderSourcesDonut('sourcesDonut', a);
      KDP.renderShopsDonut('shopsDonut', a);
      KDP.renderMonthlyChart('monthlyChart', a);
    }
  }

  function renderDailyTab() {
    const a = state.analysis;
    const t = a.totals;
    const p = a.projection;
    const taxPct = Math.round(a.usTaxRate * 100);

    const bestDay = a.daily.reduce((best, r) => (r.totalBrl > best.totalBrl ? r : best), a.daily[0]);
    const bestKenp = a.daily.reduce((best, r) => (r.kenpPages > best.kenpPages ? r : best), a.daily[0]);

    document.getElementById('dailyMiniStats').innerHTML = `
      <div class="mini-stat"><small>Melhor Dia (Líquido)</small><strong class="tabular">${bestDay ? KDP.fmtBRL(bestDay.totalBrl) : '—'}</strong><div class="curr-tags">${bestDay ? KDP.formatDateBR(bestDay.date) : ''}</div></div>
      <div class="mini-stat"><small>Média Livros Pagos (fechados)</small><strong class="tabular val-ebook">${KDP.fmtBRL(p.avgClosed.paidBrl)}/dia</strong><div class="curr-tags">${KDP.fmtDec(p.avgClosed.paidNet, 1)} pedidos pagos/dia</div></div>
      <div class="mini-stat"><small>Média KENP (fechados)</small><strong class="tabular val-kenp">${KDP.fmtBRL(p.avgClosed.kenpBrl)}/dia</strong><div class="curr-tags">${KDP.fmtInt(p.avgClosed.kenpPages)} páginas/dia</div></div>
      <div class="mini-stat"><small>Total Retenção EUA (-${taxPct}%)</small><strong class="tabular" style="color:var(--danger)">-${KDP.fmtBRL(t.usTaxBrl)}</strong><div class="curr-tags">Recorde KENP: ${bestKenp ? KDP.fmtInt(bestKenp.kenpPages) : '—'} págs.</div></div>
    `;

    const lastIdx = a.daily.length - 1;
    let rowsHtml = a.daily.map((d, idx) => {
      const isPartialDay = p.partialLastDay && idx === lastIdx;
      return `
        <tr>
          <td><strong>${KDP.formatDateBR(d.date)}</strong> ${isPartialDay ? '<span class="pill pill-primary" style="margin-left:6px">parcial</span>' : ''}</td>
          <td class="num">${KDP.fmtInt(d.paidNet)}${d.paidRefunds > 0 ? ` <span style="color:var(--danger);font-size:11px">(-${d.paidRefunds})</span>` : ''}</td>
          <td class="num">${KDP.fmtInt(d.freeNet)}</td>
          <td class="num">${KDP.fmtInt(d.kenpPages)}</td>
          <td class="curr-tags">${escapeHtml(formatCurrenciesHtml(d.currencies))}</td>
          <td class="num val-ebook">${KDP.fmtBRL(d.paidGrossBrl)}</td>
          <td class="num val-kenp">${KDP.fmtBRL(d.kenpGrossBrl)}</td>
          <td class="num" style="color:var(--danger)">${d.usTaxBrl > 0 ? '-' + KDP.fmtBRL(d.usTaxBrl) : '—'}</td>
          <td class="num val-total">${KDP.fmtBRL(d.totalBrl)}</td>
        </tr>
      `;
    }).join('');

    if (p.partialLastDay) {
      rowsHtml += `
        <tr class="row-subtle">
          <td>Subtotal Dias Fechados (${p.closedCount}d)</td>
          <td class="num">${KDP.fmtInt(p.closedSummary.paidNet)}</td>
          <td class="num">${KDP.fmtInt(p.closedSummary.freeNet)}</td>
          <td class="num">${KDP.fmtInt(p.closedSummary.kenpPages)}</td>
          <td class="curr-tags">—</td>
          <td class="num val-ebook">${KDP.fmtBRL(p.closedSummary.paidBrl)}</td>
          <td class="num val-kenp">${KDP.fmtBRL(p.closedSummary.kenpBrl)}</td>
          <td class="num" style="color:var(--danger)">-${KDP.fmtBRL(p.closedSummary.usTaxBrl)}</td>
          <td class="num val-total">${KDP.fmtBRL(p.closedSummary.totalBrl)}</td>
        </tr>
      `;
    }

    rowsHtml += `
      <tr class="row-subtle">
        <td>Média Diária (${p.closedCount} dias fechados)</td>
        <td class="num">${KDP.fmtDec(p.avgClosed.paidNet, 1)}</td>
        <td class="num">${KDP.fmtDec(p.avgClosed.freeNet, 1)}</td>
        <td class="num">${KDP.fmtInt(p.avgClosed.kenpPages)}</td>
        <td class="curr-tags">—</td>
        <td class="num val-ebook">${KDP.fmtBRL(p.avgClosed.paidBrl)}</td>
        <td class="num val-kenp">${KDP.fmtBRL(p.avgClosed.kenpBrl)}</td>
        <td class="num" style="color:var(--danger)">-${KDP.fmtBRL(p.avgClosed.usTaxBrl)}</td>
        <td class="num val-total">${KDP.fmtBRL(p.avgClosed.totalBrl)}</td>
      </tr>
      <tr class="row-highlight">
        <td>TOTAL ${escapeHtml(a.selectedMonthLabel.toUpperCase())}</td>
        <td class="num">${KDP.fmtInt(t.paidNet)}</td>
        <td class="num">${KDP.fmtInt(t.freeNet)}</td>
        <td class="num">${KDP.fmtInt(t.kenpPages)}</td>
        <td class="curr-tags">${escapeHtml(formatCurrenciesHtml(a.paidCurrenciesTotal))}</td>
        <td class="num val-ebook">${KDP.fmtBRL(t.paidGrossBrl)}</td>
        <td class="num val-kenp">${KDP.fmtBRL(t.kenpGrossBrl)}</td>
        <td class="num" style="color:var(--danger)">-${KDP.fmtBRL(t.usTaxBrl)}</td>
        <td class="num val-total">${KDP.fmtBRL(t.totalBrl)}</td>
      </tr>
    `;

    document.getElementById('dailyTableBody').innerHTML = rowsHtml;
  }

  function renderAuthorsTab() {
    const a = state.analysis;
    const list = state.authorScope === 'all' ? a.authorsAll : a.authorsMonth;
    const tot = list.reduce(
      (acc, r) => {
        acc.paidSold += r.paidSold; acc.paidRefunds += r.paidRefunds; acc.paidNet += r.paidNet;
        acc.freeNet += r.freeNet; acc.totalOrders += r.totalOrders; acc.kenpPages += r.kenpPages;
        acc.grossBrl += r.grossBrl; acc.usTaxBrl += r.usTaxBrl;
        acc.paidBrl += r.paidBrl; acc.kenpBrl += r.kenpBrl; acc.totalBrl += r.totalBrl;
        return acc;
      },
      { paidSold: 0, paidRefunds: 0, paidNet: 0, freeNet: 0, totalOrders: 0, kenpPages: 0, grossBrl: 0, usTaxBrl: 0, paidBrl: 0, kenpBrl: 0, totalBrl: 0 }
    );

    document.getElementById('authorSubtitle').textContent = state.authorScope === 'all'
      ? `Acumulado completo do arquivo (${KDP.formatDateBR(state.dataset.minDate)} a ${KDP.formatDateBR(state.dataset.maxDate)}) • Câmbio do último dia útil de cada mês`
      : `Detalhamento referente a ${a.selectedMonthLabel} (já descontando retenção EUA Amazon.com)`;

    document.getElementById('authorCards').innerHTML = list.map((au) => {
      const share = tot.totalBrl > 0 ? au.totalBrl / tot.totalBrl : 0;
      return `
        <div class="author-card">
          <div class="author-card-head">
            <div class="author-name">${escapeHtml(au.author)}</div>
            <span class="pill pill-primary tabular">${KDP.fmtPct(share)} da receita líq.</span>
          </div>
          <div class="author-metrics tabular">
            <div>
              <div class="author-metric-label">Líquido Est.</div>
              <div class="author-metric-val">${KDP.fmtBRL(au.totalBrl)}</div>
              <div class="curr-tags">EUA: -${KDP.fmtBRL(au.usTaxBrl)}</div>
            </div>
            <div>
              <div class="author-metric-label">Pagos / Grátis</div>
              <div class="author-metric-val">${KDP.fmtInt(au.paidNet)} <span style="color:var(--text-muted);font-weight:500">/ ${KDP.fmtInt(au.freeNet)}</span></div>
            </div>
            <div>
              <div class="author-metric-label">Páginas KENP</div>
              <div class="author-metric-val val-kenp">${KDP.fmtInt(au.kenpPages)}</div>
            </div>
          </div>
        </div>
      `;
    }).join('');

    let html = list.map((au) => `
      <tr>
        <td><strong>${escapeHtml(au.author)}</strong></td>
        <td class="num">${KDP.fmtInt(au.paidNet)}${au.paidRefunds > 0 ? ` <span class="curr-tags">(${au.paidSold} brutos, -${au.paidRefunds} reemb.)</span>` : ''}</td>
        <td class="num">${KDP.fmtInt(au.freeNet)}</td>
        <td class="num">${KDP.fmtInt(au.totalOrders)}</td>
        <td class="num">${KDP.fmtInt(au.kenpPages)}</td>
        <td class="num">${KDP.fmtPct(tot.kenpPages > 0 ? au.kenpPages / tot.kenpPages : 0)}</td>
        <td class="num">${KDP.fmtBRL(au.grossBrl)}</td>
        <td class="num" style="color:var(--danger)">${au.usTaxBrl > 0 ? '-' + KDP.fmtBRL(au.usTaxBrl) : '—'}</td>
        <td class="num val-total">${KDP.fmtBRL(au.totalBrl)}</td>
        <td class="num"><strong>${KDP.fmtPct(tot.totalBrl > 0 ? au.totalBrl / tot.totalBrl : 0)}</strong></td>
      </tr>
    `).join('');

    html += `
      <tr class="row-highlight">
        <td>TOTAL</td>
        <td class="num">${KDP.fmtInt(tot.paidNet)}</td>
        <td class="num">${KDP.fmtInt(tot.freeNet)}</td>
        <td class="num">${KDP.fmtInt(tot.totalOrders)}</td>
        <td class="num">${KDP.fmtInt(tot.kenpPages)}</td>
        <td class="num">100,0%</td>
        <td class="num">${KDP.fmtBRL(tot.grossBrl)}</td>
        <td class="num" style="color:var(--danger)">-${KDP.fmtBRL(tot.usTaxBrl)}</td>
        <td class="num val-total">${KDP.fmtBRL(tot.totalBrl)}</td>
        <td class="num">100,0%</td>
      </tr>
    `;
    document.getElementById('authorsTableBody').innerHTML = html;
  }

  function renderBooksAndShopsTab() {
    const a = state.analysis;
    const taxPct = Math.round(a.usTaxRate * 100);

    const authorSel = document.getElementById('bookAuthorFilter');
    const authors = a.authorsMonth.map((x) => x.author);
    const currentVal = state.bookAuthorFilter;
    authorSel.innerHTML = `<option value="ALL">Todos os escritores (${authors.length})</option>` +
      authors.map((au) => `<option value="${escapeHtml(au)}">${escapeHtml(au)}</option>`).join('');
    authorSel.value = authors.includes(currentVal) ? currentVal : 'ALL';

    const q = state.bookSearch.trim().toLowerCase();
    const filtered = a.booksMonth.filter((b) => {
      if (state.bookAuthorFilter !== 'ALL' && b.author !== state.bookAuthorFilter) return false;
      if (q && !b.title.toLowerCase().includes(q) && !b.author.toLowerCase().includes(q)) return false;
      return true;
    });

    filtered.sort((x, y) => (y[state.bookSort] || 0) - (x[state.bookSort] || 0));

    document.getElementById('booksCountBadge').textContent = `${filtered.length} título(s)`;
    document.getElementById('booksTableBody').innerHTML = filtered.map((b, i) => `
      <tr>
        <td class="curr-tags">${i + 1}</td>
        <td><strong>${escapeHtml(b.title)}</strong><div class="curr-tags">${escapeHtml(b.shops.join(', '))}</div></td>
        <td>${escapeHtml(b.author)}</td>
        <td class="num">${KDP.fmtInt(b.paidNet)}</td>
        <td class="num">${KDP.fmtInt(b.freeNet)}</td>
        <td class="num">${KDP.fmtInt(b.kenpPages)}</td>
        <td class="num">${KDP.fmtBRL(b.grossBrl)}</td>
        <td class="num" style="color:var(--danger)">${b.usTaxBrl > 0 ? '-' + KDP.fmtBRL(b.usTaxBrl) : '—'}</td>
        <td class="num val-total">${KDP.fmtBRL(b.totalBrl)}</td>
      </tr>
    `).join('') || `<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:24px">Nenhum título encontrado com os filtros aplicados.</td></tr>`;

    // Marketplaces table — destaca a loja Amazon.com com Bruto, -30% e Líquido!
    document.getElementById('shopsTableBody').innerHTML = a.marketplacesMonth.map((s) => `
      <tr class="${s.isUs ? 'row-subtle' : ''}">
        <td>
          <strong>${escapeHtml(s.meta.label)}</strong> <span class="curr-tags">(${escapeHtml(s.marketplace)})</span>
          ${s.isUs && a.applyUsTax ? `<span class="pill" style="background:var(--danger-soft);color:var(--danger);margin-left:6px">-${taxPct}% EUA</span>` : ''}
        </td>
        <td class="num">${KDP.fmtInt(s.paidNet)}</td>
        <td class="num">${KDP.fmtInt(s.freeNet)}</td>
        <td class="num">${KDP.fmtInt(s.kenpPages)}</td>
        <td class="num curr-tags">${KDP.fmtBRL(s.effectiveKenpRate, 4)}</td>
        <td class="curr-tags">${escapeHtml(formatCurrenciesHtml(s.currencies))}</td>
        <td class="num">${KDP.fmtBRL(s.grossBrl)}</td>
        <td class="num" style="color:var(--danger)">${s.usTaxBrl > 0 ? '-' + KDP.fmtBRL(s.usTaxBrl) : '—'}</td>
        <td class="num val-total">${KDP.fmtBRL(s.totalBrl)}</td>
        <td class="num"><strong>${KDP.fmtPct(s.share)}</strong></td>
      </tr>
    `).join('');
  }

  function openCalibrationDrawer() {
    if (!state.analysis) return;
    const a = state.analysis;
    document.getElementById('calMonthLabel').textContent = a.selectedMonthLabel;
    const curOverride = state.kdpDashboardOverrides[state.selectedMonth];
    document.getElementById('inputKdpTotal').value = curOverride ? String(curOverride).replace('.', ',') : '';

    document.getElementById('chkUsTax').checked = state.applyUsTax;
    document.getElementById('inputUsTaxPct').value = String(Math.round(state.usTaxRate * 100));

    // Dólar de fechamento do último dia útil por mês (editável por mês!)
    document.getElementById('monthlyUsdInputs').innerHTML = state.dataset.months.map((m) => {
      const online = state.fxByMonth[m];
      const manual = state.manualUsdByMonth[m];
      const val = manual || (online ? online.usdBrl : KDP.DEFAULT_FX_TO_BRL.USD);
      const hint = manual
        ? `manual · automático ${online ? KDP.fmtDec(online.usdBrl, 4) : '—'}`
        : (online ? `${KDP.formatDateBR(online.closingDate)} · ${escapeHtml(online.source || '')}` : 'padrão offline');
      return `
        <div class="field">
          <label class="usd-hint-row">${escapeHtml(KDP.formatMonthLabel(m))} <span class="curr-tags">(${hint})</span>
            ${manual ? `<button type="button" class="btn btn-sm btn-ghost" data-usd-auto="${m}" title="Voltar ao dólar automático">auto</button>` : ''}</label>
          <input class="input tabular" type="text" inputmode="decimal" data-month-usd="${m}" value="${KDP.fmtDec(val, 4)}" />
        </div>
      `;
    }).join('');
    document.querySelectorAll('[data-usd-auto]').forEach((b) => b.addEventListener('click', () => {
      const m = b.dataset.usdAuto;
      const inp = document.querySelector(`[data-month-usd="${m}"]`);
      const online = state.fxByMonth[m];
      inp.value = KDP.fmtDec(online ? online.usdBrl : KDP.DEFAULT_FX_TO_BRL.USD, 4);
      b.remove();
    }));

    document.getElementById('selKenpMode').value = state.kenpMode || 'latest';
    const shops = a.marketplacesMonth.length ? a.marketplacesMonth : [];
    document.getElementById('kenpRatesList').innerHTML = `
      <div class="kenp-rate-row curr-tags"><span>Loja · origem</span><span class="num">R$ / página</span><span class="num">Manual (moeda local)</span></div>
      ${shops.map((s) => {
        const info = a.autoCalibration.localRates[s.marketplace] || { currency: s.meta.currency, rate: 0 };
        const manual = state.manualKenpRates[s.marketplace];
        return `
        <div class="kenp-rate-row">
          <span><strong>${escapeHtml(s.meta.label)}</strong> <span class="curr-tags">${escapeHtml(info.currency)} ${KDP.fmtDec(info.rate, 6)} · ${escapeHtml(a.kenpRateMeta[s.marketplace] || 'auto')}</span></span>
          <span class="tabular num"><strong>${KDP.fmtBRL(s.effectiveKenpRate, 4)}</strong></span>
          <input class="input tabular" type="text" inputmode="decimal" data-kenp-manual="${escapeHtml(s.marketplace)}" value="${manual ? KDP.fmtDec(manual, 6) : ''}" placeholder="${KDP.fmtDec(info.rate, 6)}" aria-label="Taxa manual ${escapeHtml(s.meta.label)}" />
        </div>`;
      }).join('') || '<p class="curr-tags">Sem páginas KENP no mês.</p>'}`;

    // Prévia da reconciliação
    const preview = document.getElementById('calPreview');
    const totalInput = document.getElementById('inputKdpTotal');
    const renderPreview = () => {
      const v = KDP.parseLocaleNumber(totalInput.value.trim());
      const cur = a.totals.grossBrl;
      if (!totalInput.value.trim() || !Number.isFinite(v) || v <= 0) {
        preview.innerHTML = `Bruto calculado hoje: <strong>${KDP.fmtBRL(cur)}</strong> (livros ${KDP.fmtBRL(a.paidGrossBrl)} + KENP ${KDP.fmtBRL(cur - a.paidGrossBrl)}) · modo ${escapeHtml({ auto: 'automático', dashboard: 'reconciliado com o painel', closed_summary: 'mês fechado (Resumo)' }[a.reconciliationMode] || a.reconciliationMode)}`;
        return;
      }
      const kenpTarget = v - a.paidGrossBrl;
      const scale = a.rawKenpGrossBrl > 0 ? kenpTarget / a.rawKenpGrossBrl : null;
      const warn = kenpTarget < 0 ? ' <span class="pill pill-danger">menor que só os livros: confira o valor</span>'
        : (scale != null && (scale < 0.7 || scale > 1.3) ? ' <span class="pill pill-danger">ajuste grande: confira se é o bruto do mesmo período</span>' : '');
      preview.innerHTML = `Diferença para o calculado: <strong>${KDP.fmtBRL(v - cur)}</strong> (${KDP.fmtPct(cur > 0 ? (v - cur) / cur : 0)}). O KENP do mês passa a valer <strong>${KDP.fmtBRL(Math.max(0, kenpTarget))}</strong>${scale != null ? ` (fator ${KDP.fmtDec(scale, 3)})` : ''}.${warn}`;
    };
    totalInput.oninput = renderPreview;
    renderPreview();

    // Precisão (teste com os outros meses fechados)
    const acc = a.calibrationCheck ? a.calibrationCheck() : [];
    document.getElementById('calAccuracy').innerHTML = acc.length ? `
      <table class="cal-acc">
        <thead><tr><th>Mês fechado</th><th class="num">Oficial</th><th class="num">Estimado</th><th class="num">Erro</th></tr></thead>
        <tbody>${acc.map((r) => `
          <tr><td>${escapeHtml(KDP.formatMonthLabel(r.month))} <span class="curr-tags">${escapeHtml(r.basis)}</span></td>
          <td class="num tabular">${KDP.fmtBRL(r.officialBrl)}</td><td class="num tabular">${KDP.fmtBRL(r.estimatedBrl)}</td>
          <td class="num tabular ${r.errorPct != null && Math.abs(r.errorPct) > 0.05 ? 'neg' : ''}">${r.errorPct == null ? '—' : (r.errorPct > 0 ? '+' : '') + KDP.fmtDec(r.errorPct * 100, 1) + '%'}</td></tr>`).join('')}
        </tbody>
      </table>
      <p class="curr-tags" style="margin-top:6px">Erro médio: ${KDP.fmtDec(acc.filter((r) => r.errorPct != null).reduce((s, r) => s + Math.abs(r.errorPct), 0) / Math.max(1, acc.filter((r) => r.errorPct != null).length) * 100, 1)}%. Acima de 5%, prefira a média dos meses fechados ou reconcilie com o painel do KDP.</p>`
      : '<p class="curr-tags">Ainda não há mês fechado (aba Resumo com KENP) nos relatórios enviados. Envie o relatório de um mês já pago para calibrar.</p>';

    openDrawer('calibrationDrawer');
  }

  function applyCalibration() {
    const rawTotal = document.getElementById('inputKdpTotal').value.trim();
    if (rawTotal) {
      const val = KDP.parseLocaleNumber(rawTotal);
      if (Number.isFinite(val) && val > 0) state.kdpDashboardOverrides[state.selectedMonth] = val;
    } else {
      delete state.kdpDashboardOverrides[state.selectedMonth];
    }

    state.kenpMode = document.getElementById('selKenpMode').value;
    document.querySelectorAll('[data-kenp-manual]').forEach((inp) => {
      const shop = inp.getAttribute('data-kenp-manual');
      const raw = inp.value.trim();
      const v = KDP.parseLocaleNumber(raw);
      if (raw && Number.isFinite(v) && v > 0) state.manualKenpRates[shop] = v;
      else delete state.manualKenpRates[shop];
    });

    state.applyUsTax = document.getElementById('chkUsTax').checked;
    const taxPct = KDP.parseLocaleNumber(document.getElementById('inputUsTaxPct').value);
    if (Number.isFinite(taxPct) && taxPct >= 0 && taxPct <= 90) {
      state.usTaxRate = taxPct / 100;
    }

    document.querySelectorAll('[data-month-usd]').forEach((inp) => {
      const m = inp.getAttribute('data-month-usd');
      const val = KDP.parseLocaleNumber(inp.value);
      const onlineVal = state.fxByMonth[m] ? state.fxByMonth[m].usdBrl : KDP.DEFAULT_FX_TO_BRL.USD;
      if (Number.isFinite(val) && val > 0) {
        if (Math.abs(val - onlineVal) > 0.00015) state.manualUsdByMonth[m] = val;
        else delete state.manualUsdByMonth[m];
      }
    });

    savePrefs();
    closeDrawer('calibrationDrawer');
    recomputeAndRender();
    showToast('Ajustes aplicados e salvos.');
  }

  function resetCalibration() {
    state.applyUsTax = true;
    state.usTaxRate = 0.30;
    state.manualUsdByMonth = {};
    state.kenpMode = 'latest';
    state.manualKenpRates = {};
    delete state.kdpDashboardOverrides[state.selectedMonth];
    savePrefs();
    closeDrawer('calibrationDrawer');
    recomputeAndRender();
    syncOnlineFx(true);
  }

  // ═══════════ Gavetas (drawers) ═══════════
  let lastFocus = null;
  function openDrawer(id) {
    lastFocus = document.activeElement;
    const el = document.getElementById(id);
    el.classList.remove('hidden');
    document.body.classList.add('no-scroll');
    const focusable = el.querySelector('input, button:not([data-close-drawer])');
    if (focusable) setTimeout(() => focusable.focus({ preventScroll: true }), 30);
  }
  function closeDrawer(id) {
    document.getElementById(id).classList.add('hidden');
    if (!document.querySelector('.drawer-backdrop:not(.hidden)')) document.body.classList.remove('no-scroll');
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  // ═══════════ Dados armazenados ═══════════
  function openStoredDrawer() {
    renderStoredDrawer();
    openDrawer('storedDrawer');
  }

  function renderStoredDrawer() {
    const months = KDP.storeMonthSummary(state.store);
    document.getElementById('storedSub').textContent = state.localMode
      ? 'Modo sem salvar — nada vai para a nuvem'
      : `Na conta ${state.user ? state.user.email || state.user.name : ''}`;
    document.getElementById('storedMonths').innerHTML = months.length ? months.map((m) => `
      <div class="stored-item">
        <div>
          <strong>${escapeHtml(KDP.formatMonthLabel(m.month))}</strong>
          <div class="curr-tags">${m.firstDate ? `${KDP.formatDateBR(m.firstDate)} a ${KDP.formatDateBR(m.lastDate)}` : 'sem registros'} · ${KDP.fmtInt(m.sales)} vendas · ${KDP.fmtInt(m.kenp)} linhas KENP${m.hasSummary ? ' · Resumo ✓' : ''}</div>
        </div>
        <button class="btn btn-sm btn-ghost" data-delete-month="${m.month}" title="Apagar ${escapeHtml(KDP.formatMonthLabel(m.month))}">Apagar</button>
      </div>
    `).join('') : '<div class="empty-note">Nenhum dado guardado ainda.</div>';

    const uploads = state.store.meta.uploads || [];
    document.getElementById('storedUploads').innerHTML = uploads.length ? uploads.slice(0, 15).map((u) => `
      <div class="stored-item">
        <div>
          <strong class="ellipsis">${escapeHtml(u.fileName)}</strong>
          <div class="curr-tags">Enviado em ${new Date(u.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · período ${KDP.formatDateBR(u.minDate)} a ${KDP.formatDateBR(u.maxDate)}</div>
        </div>
        <span class="pill tabular">${KDP.fmtInt(u.sales + u.kenp)} linhas</span>
      </div>
    `).join('') : '<div class="empty-note">Nenhum envio registrado.</div>';
    document.getElementById('btnDeleteAll').disabled = !months.length;
  }

  async function deleteMonth(month) {
    if (!confirm(`Apagar todos os dados de ${KDP.formatMonthLabel(month)} da sua conta?`)) return;
    state.store = KDP.removeMonthFromStore(state.store, month);
    delete state.fxByMonth[month];
    setBusy('Apagando…');
    await persist({ [KDP.docKeyForMonth(month)]: null, [KDP.docKeyForRaw(month)]: null, meta: state.store.meta });
    setBusy(null);
    applyStoreToView();
    renderStoredDrawer();
    showToast(`${KDP.formatMonthLabel(month)} apagado.`);
  }

  async function deleteAllData() {
    if (!confirm('Apagar TODOS os relatórios KDP guardados na sua conta? Esta ação não pode ser desfeita.')) return;
    const changes = { meta: null };
    for (const m of Object.keys(state.store.months)) changes[KDP.docKeyForMonth(m)] = null;
    for (const m of Object.keys(state.store.raw || {})) changes[KDP.docKeyForRaw(m)] = null;
    changes[KDP.docKeyForRaw('misc')] = null;
    state.store = KDP.emptyStore();
    state.fxByMonth = {};
    loadPrefsFromStore();
    setBusy('Apagando…');
    await persist(changes);
    setBusy(null);
    closeDrawer('storedDrawer');
    applyStoreToView();
    showToast('Todos os dados foram apagados.');
  }

  // ═══════════ Conta / login ═══════════
  let authMode = 'login';
  const AUTH_ERRORS = {
    'auth/invalid-email': 'E-mail inválido.',
    'auth/missing-email': 'Informe o e-mail.',
    'auth/user-not-found': 'E-mail ou senha incorretos.',
    'auth/wrong-password': 'E-mail ou senha incorretos.',
    'auth/invalid-credential': 'E-mail ou senha incorretos.',
    'auth/invalid-login-credentials': 'E-mail ou senha incorretos.',
    'auth/email-already-in-use': 'Já existe uma conta com este e-mail. Use “Entrar”.',
    'auth/weak-password': 'A senha precisa ter pelo menos 6 caracteres.',
    'auth/too-many-requests': 'Muitas tentativas. Aguarde alguns minutos.',
    'auth/network-request-failed': 'Sem conexão com a internet.',
    'auth/operation-not-allowed': 'Este tipo de login não está ativado no Firebase.',
    'auth/admin-restricted-operation': 'Novos cadastros estão bloqueados nesta conta do Firebase. Entre com uma conta existente.',
    'auth/popup-closed-by-user': 'Login com Google cancelado.',
    'auth/popup-blocked': 'O navegador bloqueou a janela do Google. Permita pop-ups e tente de novo.',
    'auth/unauthorized-domain': 'Este endereço não está autorizado no Firebase (Authentication → Domínios autorizados).',
  };
  const authErr = (e) => AUTH_ERRORS[e && e.code] || `Não foi possível concluir (${(e && e.code) || e}).`;

  function setAuthView(view) { document.getElementById('authScreen').dataset.view = view; }
  function showAuth(show) {
    document.getElementById('authScreen').classList.toggle('hidden', !show);
    document.body.classList.toggle('no-scroll', show);
  }
  function setAuthMsg(msg, ok) {
    const el = document.getElementById('authMsg');
    el.textContent = msg || '';
    el.classList.toggle('ok', !!ok);
  }
  function setAuthMode(m) {
    authMode = m;
    const box = document.getElementById('authScreen');
    box.dataset.mode = m;
    document.querySelectorAll('#authTabs button').forEach((b) => b.classList.toggle('active', b.dataset.m === m));
    document.getElementById('authSubmit').textContent = { login: 'Entrar', signup: 'Criar conta', reset: 'Enviar link' }[m];
    document.getElementById('authPass').autocomplete = m === 'signup' ? 'new-password' : 'current-password';
    setAuthMsg('');
  }

  function initAuthForm() {
    setAuthMode('login');
    document.querySelectorAll('#authTabs button, .auth-links [data-m]').forEach((b) => {
      b.addEventListener('click', () => setAuthMode(b.dataset.m));
    });
    document.getElementById('authForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const c = cloud();
      if (!c || !c.configured) { setAuthMsg('A nuvem não está disponível.'); return; }
      const email = document.getElementById('authEmail').value.trim();
      const pass = document.getElementById('authPass').value;
      const btn = document.getElementById('authSubmit');
      if (!email) { setAuthMsg('Informe o e-mail.'); return; }
      btn.disabled = true;
      try {
        if (authMode === 'reset') {
          await c.resetPassword(email);
          setAuthMsg(`Enviamos um link para ${email}. Confira também o spam.`, true);
          return;
        }
        if (!pass) { setAuthMsg('Informe a senha.'); return; }
        if (authMode === 'signup') {
          const name = document.getElementById('authName').value.trim();
          if (!name) { setAuthMsg('Informe seu nome.'); return; }
          if (pass.length < 6) { setAuthMsg('A senha precisa ter pelo menos 6 caracteres.'); return; }
          if (pass !== document.getElementById('authPass2').value) { setAuthMsg('As senhas não conferem.'); return; }
          await c.signUp(name, email, pass);
        } else {
          await c.signIn(email, pass);
        }
        document.getElementById('authPass').value = '';
        document.getElementById('authPass2').value = '';
      } catch (err) {
        console.warn(err);
        setAuthMsg(authErr(err));
      } finally {
        btn.disabled = false;
      }
    });
    document.getElementById('btnGoogle').addEventListener('click', async () => {
      try { await cloud().signInGoogle(); } catch (err) { setAuthMsg(authErr(err)); }
    });
    document.getElementById('btnLocalMode').addEventListener('click', () => {
      state.localMode = true;
      setUser({ uid: 'local', name: 'Sem salvar', email: '' });
      showAuth(false);
      applyStoreToView();
    });
    // Se o módulo da nuvem não carregar (navegador antigo / sem internet), oferece o modo sem salvar
    setTimeout(() => { if (!cloud()) setAuthView('local'); }, 6000);
  }

  function initialsOf(name) {
    return String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => (w[0] || '').toUpperCase()).join('') || '?';
  }

  function setUser(u) {
    state.user = u;
    document.getElementById('userAvatar').textContent = u ? initialsOf(u.name) : '?';
    document.getElementById('userName').textContent = u ? String(u.name).split(' ')[0] : '—';
    document.getElementById('userFullName').textContent = u ? u.name : '—';
    document.getElementById('userEmail').textContent = u ? (u.email || (state.localMode ? 'Dados não são salvos' : '')) : '';
  }

  function toggleUserMenu(force) {
    const dd = document.getElementById('userDropdown');
    const open = typeof force === 'boolean' ? force : dd.classList.contains('hidden');
    dd.classList.toggle('hidden', !open);
    document.getElementById('btnUser').setAttribute('aria-expanded', String(open));
  }

  async function doLogout() {
    toggleUserMenu(false);
    if (!confirm('Deseja sair da conta?')) return;
    if (state.localMode) {
      state.localMode = false;
      resetSession();
      setAuthView(cloud() && cloud().configured ? 'form' : 'local');
      showAuth(true);
      return;
    }
    try { await cloud().signOut(); } catch (_) { /* ignore */ }
  }

  function resetSession() {
    state.store = KDP.emptyStore();
    state.fxByMonth = {};
    state.selectedMonth = null;
    state.lastDayFraction = null;
    loadPrefsFromStore();
    setUser(null);
    applyStoreToView();
  }

  // ── Callbacks chamados por cloud.js ──
  global.onKdpCloudReady = function (info) {
    if (!info.configured) { setAuthView('local'); return; }
    if (!cloud().user) setAuthView('form');
  };
  global.onKdpCloudUser = function (u) {
    state.localMode = false;
    setUser(u);
    showAuth(false);
    setBusy('Carregando seus dados…');
  };
  global.onKdpCloudSignedOut = function () {
    if (state.localMode) return;
    resetSession();
    setAuthMode('login');
    setAuthView('form');
    showAuth(true);
  };
  global.onKdpCloudData = function (docs, initial) {
    state.store = KDP.storeFromDocs(docs);
    loadPrefsFromStore();
    if (!state.store.meta.expenses && KDP.defaultExpenses) {
      // primeira vez: cria a lista com a contabilidade (Contajá) e o imposto padrão de 6%
      state.store.meta.expenses = KDP.defaultExpenses();
      persistMetaSoon();
    }
    if (initial) setBusy(null);
    applyStoreToView();
    if (!document.getElementById('storedDrawer').classList.contains('hidden')) renderStoredDrawer();
    if (initial && state.dataset) syncOnlineFx(false);
    else if (!initial) showToast('Dados atualizados de outro aparelho.');
  };
  global.onKdpCloudStatus = function (s) {
    const chip = document.getElementById('syncChip');
    chip.dataset.s = s;
    chip.title = { off: 'Sem nuvem', loading: 'Carregando…', syncing: 'Salvando…', synced: 'Salvo na sua conta', offline: 'Offline — salva quando a conexão voltar', error: 'Erro ao sincronizar' }[s] || '';
    document.getElementById('syncLabel').textContent = { off: 'Local', loading: 'Carregando', syncing: 'Salvando…', synced: 'Na nuvem', offline: 'Offline', error: 'Erro' }[s] || '';
    if (s === 'offline' && state.busy && document.getElementById('busyText').textContent.startsWith('Carregando')) setBusy(null);
  };
  global.onKdpCloudError = function (err) {
    setBusy(null);
    showToast(err && err.code === 'permission-denied'
      ? 'Sem permissão no banco de dados — confira as regras do Firestore.'
      : 'Erro ao acessar a nuvem.', true);
  };

  function initEvents() {
    const fileInput = document.getElementById('fileInput');
    const dropzone = document.getElementById('dropzone');

    fileInput.addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      handleFiles(files);
    });

    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.setAttribute('tabindex', '0');
    dropzone.setAttribute('role', 'button');
    dropzone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });

    // Arrastar e soltar em qualquer lugar da página
    const dropHint = document.getElementById('dropHint');
    let dragDepth = 0;
    const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e) || !state.user) return;
      dragDepth++;
      dropHint.classList.remove('hidden');
    });
    window.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) dropHint.classList.add('hidden');
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      dropHint.classList.add('hidden');
      if (state.user && e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
    });

    document.getElementById('btnImportNew').addEventListener('click', () => fileInput.click());
    document.getElementById('btnSyncFx').addEventListener('click', () => syncOnlineFx(true));
    document.getElementById('monthSelect').addEventListener('change', (e) => {
      state.selectedMonth = e.target.value;
      recomputeAndRender();
    });

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-tab');
        state.activeTab = tab;
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.tab-pane').forEach((pane) => {
          pane.classList.toggle('hidden', pane.id !== `tab-${tab}`);
        });
        if (tab === 'catalog' && state.analysis) renderCatalogTab();
        if (tab === 'sheets') renderSheetsTab();
        if (tab === 'overview' && state.analysis) {
          KDP.renderDailyChart('dailyChart', state.analysis, state.dailyChartMode);
          KDP.renderSourcesDonut('sourcesDonut', state.analysis);
          KDP.renderShopsDonut('shopsDonut', state.analysis);
          KDP.renderMonthlyChart('monthlyChart', state.analysis);
        }
      });
    });

    document.querySelectorAll('[data-chart-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.dailyChartMode = btn.getAttribute('data-chart-mode');
        document.querySelectorAll('[data-chart-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        if (state.analysis) KDP.renderDailyChart('dailyChart', state.analysis, state.dailyChartMode);
      });
    });

    document.querySelectorAll('[data-author-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.authorScope = btn.getAttribute('data-author-scope');
        document.querySelectorAll('[data-author-scope]').forEach((b) => b.classList.toggle('active', b === btn));
        if (state.analysis) renderAuthorsTab();
      });
    });

    document.getElementById('bookSearch').addEventListener('input', (e) => {
      state.bookSearch = e.target.value;
      if (state.analysis) renderBooksAndShopsTab();
    });
    document.getElementById('bookAuthorFilter').addEventListener('change', (e) => {
      state.bookAuthorFilter = e.target.value;
      if (state.analysis) renderBooksAndShopsTab();
    });
    document.getElementById('bookSort').addEventListener('change', (e) => {
      state.bookSort = e.target.value;
      if (state.analysis) renderBooksAndShopsTab();
    });

    document.getElementById('btnOpenCal').addEventListener('click', openCalibrationDrawer);
    document.getElementById('btnOpenCalInline').addEventListener('click', openCalibrationDrawer);
    document.querySelectorAll('.drawer-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd || e.target.closest('[data-close-drawer]')) closeDrawer(bd.id);
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      document.querySelectorAll('.drawer-backdrop:not(.hidden)').forEach((bd) => closeDrawer(bd.id));
      toggleUserMenu(false);
    });
    document.getElementById('btnApplyCal').addEventListener('click', applyCalibration);
    document.getElementById('btnResetCal').addEventListener('click', resetCalibration);

    document.getElementById('btnStored').addEventListener('click', openStoredDrawer);
    document.getElementById('menuStored').addEventListener('click', () => { toggleUserMenu(false); openStoredDrawer(); });
    document.getElementById('btnStoredUpload').addEventListener('click', () => { closeDrawer('storedDrawer'); fileInput.click(); });
    document.getElementById('btnDeleteAll').addEventListener('click', deleteAllData);
    document.getElementById('storedMonths').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-delete-month]');
      if (btn) deleteMonth(btn.getAttribute('data-delete-month'));
    });
    document.getElementById('btnUser').addEventListener('click', (e) => { e.stopPropagation(); toggleUserMenu(); });
    document.addEventListener('click', (e) => { if (!e.target.closest('.user-menu')) toggleUserMenu(false); });
    document.getElementById('menuLogout').addEventListener('click', doLogout);

    initAuthForm();

    document.getElementById('btnExportExcel').addEventListener('click', () => {
      if (!state.analysis) return;
      KDP.exportReportToExcel(state.analysis, state.dataset);
      showToast('Relatório analítico exportado em .xlsx!');
    });

    document.getElementById('btnTheme').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      document.querySelector('meta[name="theme-color"]').setAttribute('content', next === 'light' ? '#f4f7fb' : '#070b14');
      try { localStorage.setItem(THEME_KEY, next); } catch (_) { /* ignore */ }
      if (state.analysis && state.activeTab === 'overview') {
        KDP.renderDailyChart('dailyChart', state.analysis, state.dailyChartMode);
        KDP.renderSourcesDonut('sourcesDonut', state.analysis);
        KDP.renderShopsDonut('shopsDonut', state.analysis);
        KDP.renderMonthlyChart('monthlyChart', state.analysis);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', initEvents);
})(window);
