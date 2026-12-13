(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  // ═══════════════════════════════════════════════════
  // Armazenamento: transforma os relatórios importados em documentos compactos
  // (um por mês) e junta vários uploads sem duplicar dados.
  //
  // Regra de junção: um arquivo novo SUBSTITUI todos os registros já guardados
  // nas datas que ele cobre (da primeira à última data do arquivo). Assim dá para
  // reenviar o relatório do mês corrente todo dia sem somar duas vezes.
  // ═══════════════════════════════════════════════════

  const SALES_FIELDS = ['date', 'title', 'author', 'asin', 'marketplace', 'royaltyType', 'txType',
    'unitsSold', 'unitsRefunded', 'netUnits', 'royalty', 'currency'];
  const KENP_FIELDS = ['date', 'title', 'author', 'asin', 'marketplace', 'pagesRead', 'pagesAudio', 'pages'];
  const MAX_UPLOAD_LOG = 40;

  function isFreeTx(txType) {
    const n = String(txType || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    return n.includes('gratuito') || n.includes('free');
  }

  function encodeRow(row, fields) { return fields.map((f) => row[f]); }
  function decodeRow(arr, fields) {
    const o = {};
    fields.forEach((f, i) => { o[f] = arr[i]; });
    o.month = String(o.date).slice(0, 7);
    return o;
  }

  KDP.emptyStore = function () {
    return { meta: { prefs: {}, fx: {}, uploads: [], summary: {} }, months: {}, raw: {}, rawMisc: {}, covers: {} };
  };

  /** Converte os documentos vindos do Firestore em store { meta, months } */
  KDP.storeFromDocs = function (docs) {
    const store = KDP.emptyStore();
    for (const [k, v] of Object.entries(docs || {})) {
      if (k === 'meta') {
        store.meta = Object.assign(store.meta, v || {});
      } else if (k === 'covers') {
        store.covers = v || {};
      } else if (k === 'r_misc') {
        store.rawMisc = v || {};
      } else if (k.startsWith('r_')) {
        store.raw[k.slice(2)] = v || {};
      } else if (k.startsWith('m_')) {
        store.months[k.slice(2)] = { s: (v && v.s) || [], k: (v && v.k) || [] };
      }
    }
    return store;
  };

  KDP.docKeyForMonth = (month) => `m_${month}`;
  KDP.docKeyForRaw = (month) => (month === 'misc' ? 'r_misc' : `r_${month}`);

  /** Reordena linhas antigas para um novo cabeçalho (colunas casadas pelo nome) */
  function remapRows(rows, fromH, toH) {
    if (!fromH || fromH.join('\u0001') === toH.join('\u0001')) return rows;
    const idx = toH.map((h) => fromH.indexOf(h));
    return rows.map((r) => idx.map((i) => (i >= 0 ? r[i] : '')));
  }

  /**
   * Guarda todas as abas do relatório (tabelas brutas).
   * Abas com data: por mês, substituindo as datas que o arquivo cobre.
   * Abas mensais (ex.: Resumo): substitui os meses presentes no arquivo.
   * Abas sem data: guarda a versão mais recente inteira.
   */
  function mergeRawSheets(next, rawSheets, changedRaw) {
    for (const sh of rawSheets || []) {
      if (sh.kind === 'none') {
        next.rawMisc[sh.name] = { h: sh.headers, r: sh.rows.map((x) => x.cells), at: new Date().toISOString() };
        changedRaw.add('misc');
        continue;
      }
      const keyed = sh.rows.filter((x) => x.key);
      if (!keyed.length) continue;
      const keys = keyed.map((x) => x.key).sort();
      const minK = keys[0], maxK = keys[keys.length - 1];
      const monthOf = (k) => k.slice(0, 7);
      const months = sh.kind === 'date' ? monthsBetween(minK, maxK) : Array.from(new Set(keys.map(monthOf)));
      for (const m of months) {
        const doc = Object.assign({}, next.raw[m] || {});
        const prev = doc[sh.name] || { h: sh.headers, r: [] };
        const prevRows = remapRows(prev.r, prev.h, sh.headers);
        const dc = sh.dateCol;
        const keep = sh.kind === 'date'
          ? prevRows.filter((r) => { const d = String(r[dc] || ''); return d < minK || d > maxK; })
          : [];
        const add = keyed.filter((x) => monthOf(x.key) === m).map((x) => x.cells);
        const rows = keep.concat(add);
        if (sh.kind === 'date') rows.sort((a, b) => String(a[dc]).localeCompare(String(b[dc])));
        if (!rows.length && !doc[sh.name]) continue;
        doc[sh.name] = { h: sh.headers, d: dc, r: rows };
        next.raw[m] = doc;
        changedRaw.add(m);
      }
    }
  }

  function monthsBetween(minDate, maxDate) {
    const out = [];
    let [y, m] = minDate.slice(0, 7).split('-').map(Number);
    const [y2, m2] = maxDate.slice(0, 7).split('-').map(Number);
    while (y < y2 || (y === y2 && m <= m2)) {
      out.push(`${y}-${String(m).padStart(2, '0')}`);
      m++; if (m > 12) { m = 1; y++; }
    }
    return out;
  }

  /**
   * Junta um relatório recém-importado ao store.
   * Retorna { store, changedMonths: [...], stats }.
   */
  KDP.mergeParsedIntoStore = function (store, parsed) {
    const next = {
      meta: JSON.parse(JSON.stringify(store.meta)),
      months: Object.assign({}, store.months),
      raw: Object.assign({}, store.raw || {}),
      rawMisc: Object.assign({}, store.rawMisc || {}),
      covers: store.covers || {},
    };
    const changedRaw = new Set();
    mergeRawSheets(next, parsed.rawSheets, changedRaw);
    const minDate = parsed.minDate;
    const maxDate = parsed.maxDate;
    const changedMonths = [];
    let replacedSales = 0, replacedKenp = 0;

    if (minDate && maxDate) {
      for (const m of monthsBetween(minDate, maxDate)) {
        const prev = next.months[m] || { s: [], k: [] };
        const keepS = prev.s.filter((r) => r[0] < minDate || r[0] > maxDate);
        const keepK = prev.k.filter((r) => r[0] < minDate || r[0] > maxDate);
        replacedSales += prev.s.length - keepS.length;
        replacedKenp += prev.k.length - keepK.length;
        const newS = parsed.sales.filter((r) => r.month === m).map((r) => encodeRow(r, SALES_FIELDS));
        const newK = parsed.kenp.filter((r) => r.month === m).map((r) => encodeRow(r, KENP_FIELDS));
        const merged = {
          s: keepS.concat(newS).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
          k: keepK.concat(newK).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
        };
        if (!merged.s.length && !merged.k.length && !next.months[m]) continue;
        next.months[m] = merged;
        changedMonths.push(m);
      }
    }

    // Aba "Resumo": a versão mais recente de cada mês prevalece
    next.meta.summary = Object.assign({}, next.meta.summary || {}, parsed.summaryByMonth || {});

    next.meta.uploads = [{
      fileName: parsed.fileName,
      at: new Date().toISOString(),
      minDate, maxDate,
      sales: parsed.sales.length,
      kenp: parsed.kenp.length,
    }].concat(next.meta.uploads || []).slice(0, MAX_UPLOAD_LOG);

    return {
      store: next,
      changedMonths,
      changedRaw: Array.from(changedRaw),
      stats: { replacedSales, replacedKenp, addedSales: parsed.sales.length, addedKenp: parsed.kenp.length },
    };
  };

  /** Remove um mês do store */
  KDP.removeMonthFromStore = function (store, month) {
    const next = {
      meta: JSON.parse(JSON.stringify(store.meta)),
      months: Object.assign({}, store.months),
      raw: Object.assign({}, store.raw || {}),
      rawMisc: store.rawMisc || {},
      covers: store.covers || {},
    };
    delete next.months[month];
    delete next.raw[month];
    if (next.meta.summary) delete next.meta.summary[month];
    if (next.meta.fx) delete next.meta.fx[month];
    return next;
  };

  /** Monta o dataset no formato que o analyticsEngine espera */
  KDP.datasetFromStore = function (store) {
    const sales = [];
    const kenp = [];
    for (const m of Object.keys(store.months)) {
      for (const arr of store.months[m].s) {
        const r = decodeRow(arr, SALES_FIELDS);
        r.isFree = isFreeTx(r.txType);
        sales.push(r);
      }
      for (const arr of store.months[m].k) kenp.push(decodeRow(arr, KENP_FIELDS));
    }
    const monthSet = new Set();
    let minDate = null, maxDate = null;
    for (const r of sales.concat(kenp)) {
      monthSet.add(r.month);
      if (!minDate || r.date < minDate) minDate = r.date;
      if (!maxDate || r.date > maxDate) maxDate = r.date;
    }
    const uploads = store.meta.uploads || [];
    return {
      fileName: uploads.length ? uploads[0].fileName : 'Dados armazenados',
      sales,
      kenp,
      summaryByMonth: store.meta.summary || {},
      months: Array.from(monthSet).sort().reverse(),
      minDate,
      maxDate,
      totalRecords: sales.length + kenp.length,
    };
  };

  /** Resumo por mês do que está guardado (para a tela "Dados armazenados") */
  KDP.storeMonthSummary = function (store) {
    return Object.keys(store.months).sort().reverse().map((m) => {
      const mo = store.months[m];
      const dates = mo.s.map((r) => r[0]).concat(mo.k.map((r) => r[0])).sort();
      return {
        month: m,
        sales: mo.s.length,
        kenp: mo.k.length,
        firstDate: dates[0] || null,
        lastDate: dates[dates.length - 1] || null,
        hasSummary: !!(store.meta.summary && store.meta.summary[m]),
      };
    });
  };
})(window);
