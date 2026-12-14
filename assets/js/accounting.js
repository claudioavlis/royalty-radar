(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  function esc(str) {
    return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  const CUR_DEC = { JPY: 0, INR: 2 };
  function fmtCur(v, cur) {
    const d = CUR_DEC[cur] ?? 2;
    return `${cur} ${KDP.fmtDec(v, d)}`;
  }
  function downloadText(name, text, mime) {
    const blob = new Blob(['﻿' + text], { type: mime || 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function csvCell(v) {
    const s = String(v ?? '');
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  const num = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '');

  // ═══════════════ Royalties por moeda (para invoice) ═══════════════

  KDP.computeInvoiceData = function (dataset, analysis, month) {
    const byShop = {};
    const shopRow = (shop) => {
      if (!byShop[shop]) {
        byShop[shop] = { shop, currency: KDP.getShopMeta(shop).currency, paid: 0, free: 0, royalty: 0, pages: 0, kenpLocal: 0 };
      }
      return byShop[shop];
    };
    for (const s of dataset.sales) {
      if (s.month !== month) continue;
      const r = shopRow(s.marketplace);
      if (s.currency && s.currency !== r.currency) r.currency = s.currency;
      if (s.isFree) r.free += s.netUnits; else r.paid += s.netUnits;
      r.royalty += s.royalty;
    }
    for (const k of dataset.kenp) {
      if (k.month !== month) continue;
      const r = shopRow(k.marketplace);
      r.pages += k.pages;
      r.kenpLocal += analysis.kenpInLocalCurrency(k).amount;
    }
    const shops = Object.values(byShop).sort((a, b) => a.currency.localeCompare(b.currency) || a.shop.localeCompare(b.shop));

    const byCur = {};
    for (const r of shops) {
      const c = byCur[r.currency] || (byCur[r.currency] = { currency: r.currency, shops: [], paid: 0, free: 0, royalty: 0, pages: 0, kenpLocal: 0 });
      c.shops.push(r.shop);
      c.paid += r.paid; c.free += r.free; c.royalty += r.royalty; c.pages += r.pages; c.kenpLocal += r.kenpLocal;
    }
    // A aba Resumo só é o valor final quando o mês está fechado (já inclui o KENP).
    // Em mês aberto ela traz só os royalties de vendas — usar ela cortava o KENP.
    const summary = dataset.summaryByMonth && dataset.summaryByMonth[month];
    const cal = analysis.autoCalibration;
    const isClosed = !!(summary && cal && cal.closedMonthKeys && cal.closedMonthKeys.has(month));
    const official = isClosed ? summary.royaltiesByCurrency || {} : null;
    const partialSummary = !!summary && !isClosed;
    if (official) for (const cur of Object.keys(official)) if (!byCur[cur]) byCur[cur] = { currency: cur, shops: [], paid: 0, free: 0, royalty: 0, pages: 0, kenpLocal: 0 };

    const fx = analysis.monthFx(month);
    const usTaxRate = analysis.applyUsTax ? analysis.usTaxRate : 0;
    const currencies = Object.values(byCur).map((c) => {
      const estimate = c.royalty + c.kenpLocal;
      const off = official && Number.isFinite(official[c.currency]) ? official[c.currency] : null;
      const value = off != null ? off : estimate;
      const withheld = c.currency === 'USD' ? (c.shops.includes('Amazon.com') || !c.shops.length ? value * usTaxRate : 0) : 0;
      return Object.assign(c, { estimate, official: off, value, withheld, net: value - withheld, fx: fx[c.currency] || 1, brl: (value - withheld) * (fx[c.currency] || 1) });
    }).sort((a, b) => b.brl - a.brl);

    return { month, shops, currencies, hasOfficial: !!official, partialSummary, usTaxRate };
  };

  KDP.renderInvoicePanel = function (ctx) {
    const root = ctx.root;
    if (!root) return;
    if (!ctx.dataset || !ctx.analysis) { root.innerHTML = ''; return; }
    const month = ctx.selectedMonth;
    const d = KDP.computeInvoiceData(ctx.dataset, ctx.analysis, month);
    const label = KDP.formatMonthLabel(month);
    const taxPct = Math.round(d.usTaxRate * 100);
    const totalBrl = d.currencies.reduce((s, c) => s + c.brl, 0);
    const hist = (ctx.analysis.monthlyHistory || []).find((h) => h.month === month);
    const monthNet = hist && Number.isFinite(hist.totalBrl) ? hist.totalBrl : null;

    root.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Royalties por moeda — ${esc(label)} (para invoice)</h3>
            <p class="panel-subtitle">${d.hasOfficial
              ? 'Mês fechado: <strong>valor oficial</strong> da aba Resumo do KDP em cada moeda.'
              : 'Mês aberto: livros (valor exato) + KENP <strong>estimado</strong> na moeda de cada loja. O valor final sai na aba Resumo quando o mês fechar.'}${d.partialSummary ? ' A aba Resumo deste mês ainda é parcial (só vendas, sem KENP), por isso não é usada.' : ''}</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm" id="invCopy">Copiar tabela</button>
            <button class="btn btn-sm" id="invCsv">Baixar CSV</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="inv-table">
            <thead><tr>
              <th>Moeda</th><th>Lojas</th><th class="num">Livros pagos</th><th class="num">Grátis</th>
              <th class="num">Royalties livros</th><th class="num">Páginas KENP</th><th class="num">KENP (estim.)</th>
              <th class="num">${d.hasOfficial ? 'Oficial (Resumo)' : 'Total estimado'}</th>
              <th class="num">Retenção EUA</th><th class="num">Câmbio</th><th class="num">Líquido em R$</th>
            </tr></thead>
            <tbody>
              ${d.currencies.map((c) => `
                <tr>
                  <td><strong>${esc(c.currency)}</strong></td>
                  <td>${esc(c.shops.join(', ') || '—')}</td>
                  <td class="num tabular">${KDP.fmtInt(c.paid)}</td>
                  <td class="num tabular">${KDP.fmtInt(c.free)}</td>
                  <td class="num tabular">${fmtCur(c.royalty, c.currency)}</td>
                  <td class="num tabular">${KDP.fmtInt(c.pages)}</td>
                  <td class="num tabular">${fmtCur(c.kenpLocal, c.currency)}</td>
                  <td class="num tabular val-total">${fmtCur(c.value, c.currency)}</td>
                  <td class="num tabular" style="color:var(--danger)">${c.withheld ? '-' + fmtCur(c.withheld, c.currency) : '—'}</td>
                  <td class="num tabular">${KDP.fmtDec(c.fx, 4)}</td>
                  <td class="num tabular val-total">${KDP.fmtBRL(c.brl)}</td>
                </tr>`).join('')}
            </tbody>
            <tfoot><tr class="summary-row">
              <td colspan="10"><strong>Total em reais</strong> <span class="curr-tags">${taxPct ? `retenção EUA de ${taxPct}% aplicada sobre USD da Amazon.com` : ''}</span></td>
              <td class="num tabular val-total">${KDP.fmtBRL(totalBrl)}</td>
            </tr>
            ${monthNet != null ? `<tr class="row-subtle"><td colspan="10">Faturamento líquido do mês no painel ${Math.abs(totalBrl - monthNet) <= Math.max(1, monthNet * 0.01) ? '<span class="pill pill-kenp">✓ confere</span>' : '<span class="pill pill-danger">diferença — confira câmbio/calibração</span>'}</td><td class="num tabular">${KDP.fmtBRL(monthNet)}</td></tr>` : ''}
            </tfoot>
          </table>
        </div>

        <details class="inv-details">
          <summary>Detalhe por loja (Amazon paga cada loja separadamente)</summary>
          <div class="table-wrap" style="margin-top:10px">
            <table class="inv-table">
              <thead><tr><th>Loja</th><th>Moeda</th><th class="num">Pagos</th><th class="num">Grátis</th><th class="num">Royalties livros</th><th class="num">Páginas KENP</th><th class="num">KENP (estim.)</th><th class="num">Total</th></tr></thead>
              <tbody>
                ${d.shops.map((r) => `
                  <tr>
                    <td>${esc(r.shop)}</td><td>${esc(r.currency)}</td>
                    <td class="num tabular">${KDP.fmtInt(r.paid)}</td><td class="num tabular">${KDP.fmtInt(r.free)}</td>
                    <td class="num tabular">${fmtCur(r.royalty, r.currency)}</td><td class="num tabular">${KDP.fmtInt(r.pages)}</td>
                    <td class="num tabular">${fmtCur(r.kenpLocal, r.currency)}</td>
                    <td class="num tabular val-total">${fmtCur(r.royalty + r.kenpLocal, r.currency)}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    `;

    const header = ['Moeda', 'Lojas', 'Livros pagos', 'Grátis', 'Royalties livros', 'Páginas KENP', 'KENP estimado',
      d.hasOfficial ? 'Oficial (Resumo)' : 'Total estimado', 'Retenção EUA', 'Câmbio BRL', 'Líquido BRL'];
    const rows = d.currencies.map((c) => [c.currency, c.shops.join(', '), c.paid, c.free, num(c.royalty), c.pages, num(c.kenpLocal),
      num(c.value), num(c.withheld), num(c.fx, 4), num(c.brl)]);
    root.querySelector('#invCsv').addEventListener('click', () => {
      const shopHeader = ['Loja', 'Moeda', 'Pagos', 'Grátis', 'Royalties livros', 'Páginas KENP', 'KENP estimado', 'Total'];
      const shopRows = d.shops.map((r) => [r.shop, r.currency, r.paid, r.free, num(r.royalty), r.pages, num(r.kenpLocal), num(r.royalty + r.kenpLocal)]);
      const csv = [header, ...rows, [], shopHeader, ...shopRows].map((r) => r.map(csvCell).join(';')).join('\n');
      downloadText(`Royalties_por_moeda_${month}.csv`, csv);
    });
    root.querySelector('#invCopy').addEventListener('click', async () => {
      const tsv = [header, ...rows].map((r) => r.join('\t')).join('\n');
      try { await navigator.clipboard.writeText(tsv); ctx.toast && ctx.toast('Tabela copiada — cole na planilha ou no e-mail.'); }
      catch (e) { ctx.toast && ctx.toast('Não foi possível copiar.', true); }
    });
  };

  // ═══════════════ Planilhas KDP (todas as abas guardadas) ═══════════════

  const sheetUi = { sheet: null, month: 'ALL', search: '' };
  const MAX_SHOW = 500;

  KDP.renderSheetsTab = function (ctx) {
    const root = ctx.root;
    if (!root) return;
    const raw = ctx.store.raw || {};
    const misc = ctx.store.rawMisc || {};
    const sheetNames = new Set(Object.keys(misc));
    for (const doc of Object.values(raw)) for (const n of Object.keys(doc || {})) sheetNames.add(n);
    const names = [...sheetNames].sort((a, b) => a.localeCompare(b));

    if (!names.length) {
      root.innerHTML = `<div class="panel"><div class="empty-note">
        Nenhuma aba guardada ainda. A partir de agora, cada relatório enviado guarda <strong>todas as abas</strong> do Excel do KDP.
        Reenvie seus relatórios (botão <em>Enviar relatório</em>) para preencher o histórico.</div></div>`;
      return;
    }
    if (!sheetUi.sheet || !sheetNames.has(sheetUi.sheet)) sheetUi.sheet = names[0];

    const isMisc = !!misc[sheetUi.sheet] && !Object.values(raw).some((d) => d && d[sheetUi.sheet]);
    const monthsWith = Object.keys(raw).filter((m) => raw[m] && raw[m][sheetUi.sheet]).sort().reverse();
    if (sheetUi.month !== 'ALL' && !monthsWith.includes(sheetUi.month)) sheetUi.month = 'ALL';

    let headers = [], rows = [];
    if (isMisc) {
      headers = misc[sheetUi.sheet].h; rows = misc[sheetUi.sheet].r;
    } else {
      const ms = sheetUi.month === 'ALL' ? monthsWith.slice().reverse() : [sheetUi.month];
      for (const m of ms) {
        const t = raw[m][sheetUi.sheet];
        if (!headers.length) headers = t.h;
        const idx = headers.map((h) => t.h.indexOf(h));
        for (const r of t.r) rows.push(idx.map((i) => (i >= 0 ? r[i] : '')));
      }
    }
    const q = String(sheetUi.search || '').toLowerCase().trim();
    const filtered = q ? rows.filter((r) => r.some((c) => String(c).toLowerCase().includes(q))) : rows;
    const isNum = headers.map((_, i) => filtered.slice(0, 50).every((r) => r[i] === '' || typeof r[i] === 'number'));
    const fmtCell = (v, i) => (typeof v === 'number' ? (Number.isInteger(v) ? KDP.fmtInt(v) : KDP.fmtDec(v, 2)) : esc(v));

    root.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Planilhas do KDP</h3>
            <p class="panel-subtitle">Todas as abas dos relatórios enviados, guardadas como tabelas na sua conta (${names.length} aba(s)).</p>
          </div>
          <button class="btn btn-sm" id="shCsv">Baixar CSV</button>
        </div>
        <div class="filters-bar">
          <select class="select" id="shSheet">${names.map((n) => `<option value="${esc(n)}" ${n === sheetUi.sheet ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
          ${isMisc ? `<span class="pill">Sem coluna de data · versão de ${KDP.formatDateBR(String(misc[sheetUi.sheet].at || '').slice(0, 10))}</span>` : `
          <select class="select" id="shMonth"><option value="ALL">Mês: todos</option>${monthsWith.map((m) => `<option value="${m}" ${m === sheetUi.month ? 'selected' : ''}>${esc(KDP.formatMonthLabel(m))}</option>`).join('')}</select>`}
          <input type="search" class="input" id="shSearch" placeholder="Filtrar linhas…" value="${esc(sheetUi.search)}" />
          <span class="pill pill-primary tabular">${KDP.fmtInt(filtered.length)} linha(s)</span>
        </div>
        <div class="table-wrap sheet-wrap">
          <table class="sheet-table">
            <thead><tr>${headers.map((h, i) => `<th class="${isNum[i] ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead>
            <tbody>${filtered.slice(0, MAX_SHOW).map((r) => `<tr>${r.map((c, i) => `<td class="${isNum[i] ? 'num tabular' : ''}">${fmtCell(c, i)}</td>`).join('')}</tr>`).join('')}</tbody>
          </table>
        </div>
        ${filtered.length > MAX_SHOW ? `<p class="panel-subtitle" style="margin-top:8px">Mostrando ${MAX_SHOW} de ${KDP.fmtInt(filtered.length)} linhas. Use o filtro ou baixe o CSV para ver tudo.</p>` : ''}
      </div>`;

    const rerender = () => KDP.renderSheetsTab(ctx);
    root.querySelector('#shSheet').addEventListener('change', (e) => { sheetUi.sheet = e.target.value; sheetUi.month = 'ALL'; rerender(); });
    const mSel = root.querySelector('#shMonth');
    if (mSel) mSel.addEventListener('change', (e) => { sheetUi.month = e.target.value; rerender(); });
    const s = root.querySelector('#shSearch');
    s.addEventListener('input', () => {
      clearTimeout(KDP._shTimer);
      KDP._shTimer = setTimeout(() => {
        sheetUi.search = s.value; rerender();
        const ns = root.querySelector('#shSearch'); ns.focus(); ns.setSelectionRange(ns.value.length, ns.value.length);
      }, 250);
    });
    root.querySelector('#shCsv').addEventListener('click', () => {
      const csv = [headers, ...filtered].map((r) => r.map((c) => csvCell(typeof c === 'number' ? String(c).replace('.', ',') : c)).join(';')).join('\n');
      const safe = sheetUi.sheet.replace(/[^\w\-]+/g, '_');
      downloadText(`KDP_${safe}_${sheetUi.month === 'ALL' ? 'todos' : sheetUi.month}.csv`, csv);
    });
  };
})(window);
