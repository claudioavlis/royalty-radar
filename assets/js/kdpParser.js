(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  function normalizeKey(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function toNumber(val) {
    if (val === null || val === undefined || val === '' || val === 'N/A') return 0;
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    return KDP.parseLocaleNumber(val) || 0;
  }

  function parseISODate(val) {
    if (!val) return null;
    if (typeof val === 'number' && val > 20000) {
      // Excel serial date
      const utcDays = Math.floor(val - 25569);
      const d = new Date(utcDays * 86400 * 1000);
      return d.toISOString().slice(0, 10);
    }
    const s = String(val).trim();
    const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    const brMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (brMatch) return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
    return null;
  }

  function parseSummaryMonthKey(val) {
    if (!val) return null;
    const s = normalizeKey(val);
    // e.g. "dezembro 2026" or "december 2026" or "2026-12"
    const iso = s.match(/^(\d{4})-(\d{2})/);
    if (iso) return `${iso[1]}-${iso[2]}`;

    const ptMonths = {
      janeiro: '01', fevereiro: '02', marco: '03', abril: '04', maio: '05', junho: '06',
      julho: '07', agosto: '08', setembro: '09', outubro: '10', novembro: '11', dezembro: '12',
    };
    const enMonths = {
      january: '01', february: '02', march: '03', april: '04', may: '05', june: '06',
      july: '07', august: '08', september: '09', october: '10', november: '11', december: '12',
    };
    const yearMatch = s.match(/(\d{4})/);
    if (!yearMatch) return null;
    const year = yearMatch[1];
    for (const [mName, mNum] of Object.entries(ptMonths)) {
      if (s.includes(mName)) return `${year}-${mNum}`;
    }
    for (const [mName, mNum] of Object.entries(enMonths)) {
      if (s.includes(mName)) return `${year}-${mNum}`;
    }
    return null;
  }

  function findSheet(workbook, candidates) {
    const normNames = workbook.SheetNames.map((n) => ({ raw: n, norm: normalizeKey(n) }));
    for (const cand of candidates) {
      const cNorm = normalizeKey(cand);
      const exact = normNames.find((s) => s.norm === cNorm);
      if (exact) return workbook.Sheets[exact.raw];
    }
    for (const cand of candidates) {
      const cNorm = normalizeKey(cand);
      const partial = normNames.find((s) => s.norm.includes(cNorm));
      if (partial) return workbook.Sheets[partial.raw];
    }
    return null;
  }

  function sheetToNormalizedRows(sheet) {
    if (!sheet) return [];
    const rawRows = global.XLSX.utils.sheet_to_json(sheet, { defval: '', raw: true });
    return rawRows.map((row) => {
      const norm = {};
      for (const [k, v] of Object.entries(row)) {
        norm[normalizeKey(k)] = v;
      }
      return norm;
    });
  }

  function pick(row, keys) {
    for (const k of keys) {
      const nk = normalizeKey(k);
      if (row[nk] !== undefined && row[nk] !== '') return row[nk];
    }
    return '';
  }

  function isFreeTransaction(txType) {
    const n = normalizeKey(txType);
    return n.includes('gratuito') || n.includes('free');
  }


  // ── Captura bruta de TODAS as abas do relatório (cada aba vira uma "tabela" guardada) ──
  const DATE_HEADER_HINTS = ['data dos royalties', 'royalty date', 'data do pedido', 'order date', 'data', 'date', 'mes', 'month', 'periodo', 'period'];

  function cellToPlain(v) {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'number' && !Number.isFinite(v)) return null;
    return v === undefined ? '' : v;
  }

  function extractRawSheets(workbook) {
    const out = [];
    for (const name of workbook.SheetNames) {
      const sheet = workbook.Sheets[name];
      const grid = global.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true, blankrows: false });
      if (!grid.length) continue;
      // cabeçalho = primeira linha com 2+ células preenchidas
      let hIdx = grid.findIndex((r) => r.filter((c) => String(c).trim() !== '').length >= 2);
      if (hIdx < 0) hIdx = 0;
      const headers = grid[hIdx].map((h, i) => String(h).trim() || `Coluna ${i + 1}`);
      const body = grid.slice(hIdx + 1).filter((r) => r.some((c) => String(c).trim() !== ''));

      // coluna de data: a primeira cujo cabeçalho parece data e cujos valores viram data ou mês
      let dateCol = -1, kind = 'none';
      const normH = headers.map(normalizeKey);
      for (const hint of DATE_HEADER_HINTS) {
        const idx = normH.findIndex((h) => h === hint || h.startsWith(hint + ' ') || h.includes(hint));
        if (idx < 0) continue;
        const sample = body.slice(0, 30).map((r) => r[idx]).filter((v) => v !== '');
        if (!sample.length) continue;
        const asDate = sample.filter((v) => parseISODate(v)).length;
        const asMonth = sample.filter((v) => parseSummaryMonthKey(v)).length;
        if (asDate >= sample.length * 0.6) { dateCol = idx; kind = 'date'; break; }
        if (asMonth >= sample.length * 0.6) { dateCol = idx; kind = 'month'; break; }
      }

      const rows = [];
      for (const r of body) {
        const cells = headers.map((_, i) => cellToPlain(r[i]));
        let key = null;
        if (kind === 'date') {
          key = parseISODate(r[dateCol]);
          if (key) cells[dateCol] = key;
        } else if (kind === 'month') {
          key = parseSummaryMonthKey(r[dateCol]);
        }
        rows.push({ key, cells });
      }
      out.push({ name: String(name).trim(), headers, dateCol, kind, rows });
    }
    return out;
  }

  KDP.parseWorkbook = function (arrayBuffer, fileName) {
    if (!global.XLSX) {
      throw new Error('Biblioteca SheetJS (XLSX) não carregada.');
    }
    const workbook = global.XLSX.read(arrayBuffer, { type: 'array' });

    const salesSheet = findSheet(workbook, ['Vendas combinadas', 'Combined Sales', 'Royalties de eBooks', 'eBook Royalty']);
    const kenpSheet = findSheet(workbook, ['KENP', 'KENP Read']);
    const summarySheet = findSheet(workbook, ['Resumo', 'Summary']);

    if (!salesSheet && !kenpSheet) {
      throw new Error(
        'Arquivo inválido: não foram encontradas as abas "Vendas combinadas" ou "KENP". Certifique-se de importar o relatório padrão exportado do Amazon KDP (.xlsx).'
      );
    }

    // 1. Parse Combined Sales (Vendas combinadas)
    const salesRows = sheetToNormalizedRows(salesSheet);
    const sales = [];
    for (const r of salesRows) {
      const date = parseISODate(pick(r, ['Data dos royalties', 'Royalty Date', 'Data', 'Date']));
      if (!date) continue;
      const txType = String(pick(r, ['Tipo de transação', 'Transaction Type']) || 'Padrão').trim();
      const free = isFreeTransaction(txType);
      const unitsSold = toNumber(pick(r, ['Unidades vendidas', 'Units Sold']));
      const unitsRefunded = toNumber(pick(r, ['Unidades reembolsadas', 'Units Refunded']));
      const netRaw = pick(r, ['Número líquido de unidades vendidas', 'Net Units Sold']);
      const netUnits = netRaw !== '' ? toNumber(netRaw) : unitsSold - unitsRefunded;
      const royalty = toNumber(pick(r, ['Royalties', 'Royalty']));
      const currency = String(pick(r, ['Moeda', 'Currency']) || 'USD').trim().toUpperCase();

      sales.push({
        date,
        month: date.slice(0, 7),
        title: String(pick(r, ['Título', 'Title']) || 'Sem título').trim(),
        author: String(pick(r, ['Nome do autor', 'Author Name', 'Autor']) || 'Desconhecido').trim(),
        asin: String(pick(r, ['Código ASIN/ISBN', 'ASIN', 'ISBN']) || '').trim(),
        marketplace: String(pick(r, ['Loja', 'Marketplace']) || 'Amazon.com').trim(),
        royaltyType: String(pick(r, ['Tipo de royalty', 'Royalty Type']) || '').trim(),
        txType,
        isFree: free,
        unitsSold,
        unitsRefunded,
        netUnits,
        royalty,
        currency,
      });
    }

    // 2. Parse KENP
    const kenpRows = sheetToNormalizedRows(kenpSheet);
    const kenp = [];
    for (const r of kenpRows) {
      const date = parseISODate(pick(r, ['Data', 'Date']));
      if (!date) continue;
      const pagesRead = toNumber(pick(r, ['Páginas lidas no Kindle+', 'Kindle Edition Normalized Pages (KENP) Read', 'KENP Read']));
      const pagesAudio = toNumber(pick(r, ['Páginas ouvidas no Kindle+', 'Kindle Edition Normalized Pages (KENP) Listened']));
      const totalRaw = pick(r, ['Total de páginas lidas e ouvidas no Kindle+', 'Total KENP Read and Listened']);
      const pages = totalRaw !== '' ? toNumber(totalRaw) : pagesRead + pagesAudio;

      kenp.push({
        date,
        month: date.slice(0, 7),
        title: String(pick(r, ['Título', 'Title']) || 'Sem título').trim(),
        author: String(pick(r, ['Nome do autor', 'Author Name', 'Autor']) || 'Desconhecido').trim(),
        asin: String(pick(r, ['ASIN do eBook', 'eBook ASIN', 'ASIN']) || '').trim(),
        marketplace: String(pick(r, ['Loja', 'Marketplace']) || 'Amazon.com').trim(),
        pagesRead,
        pagesAudio,
        pages,
      });
    }

    // 3. Parse Summary (Resumo) — detects official closed-month KENP payouts
    const summaryRows = sheetToNormalizedRows(summarySheet);
    const summaryByMonth = {};
    const currencies = ['USD', 'GBP', 'EUR', 'JPY', 'CAD', 'INR', 'PLN', 'SEK', 'BRL', 'MXN', 'AUD'];
    for (const r of summaryRows) {
      const monthKey = parseSummaryMonthKey(pick(r, ['Data', 'Date']));
      if (!monthKey) continue;
      const royaltiesByCurrency = {};
      for (const cur of currencies) {
        const val = toNumber(pick(r, [`Royalties (${cur})`, `Royalty (${cur})`]));
        if (val !== 0) royaltiesByCurrency[cur] = val;
      }
      summaryByMonth[monthKey] = {
        month: monthKey,
        ebookNetUnits: toNumber(pick(r, ['Unidades líquidas vendidas (eBook)', 'Net Units Sold (eBook)'])),
        paperbackNetUnits: toNumber(pick(r, ['Unidades líquidas vendidas (livro com capa comum)', 'Net Units Sold (Paperback)'])),
        hardcoverNetUnits: toNumber(pick(r, ['Número líquido de unidades vendidas (capa dura)', 'Net Units Sold (Hardcover)'])),
        kenpPages: toNumber(pick(r, ['Kindle Edition Normalized Pages (KENP) lidas', 'Kindle Edition Normalized Pages (KENP) Read'])),
        royaltiesByCurrency,
      };
    }

    // Collect distinct months & date range
    const dateSet = new Set();
    const monthSet = new Set();
    for (const s of sales) { dateSet.add(s.date); monthSet.add(s.month); }
    for (const k of kenp) { dateSet.add(k.date); monthSet.add(k.month); }

    const allDates = Array.from(dateSet).sort();
    const months = Array.from(monthSet).sort().reverse(); // newest first

    return {
      fileName: fileName || 'relatorio-kdp.xlsx',
      sheetNames: workbook.SheetNames,
      rawSheets: extractRawSheets(workbook),
      sales,
      kenp,
      summaryByMonth,
      months,
      minDate: allDates[0] || null,
      maxDate: allDates[allDates.length - 1] || null,
      totalRecords: sales.length + kenp.length,
    };
  };
})(window);
