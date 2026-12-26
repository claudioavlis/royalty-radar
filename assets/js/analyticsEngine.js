(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  // Alíquota padrão de retenção na fonte dos EUA (Amazon.com)
  KDP.DEFAULT_US_TAX_RATE = 0.30;

  /**
   * Resolve a tabela de câmbio (BRL) para um mês específico:
   * 1) Se houver câmbio manual informado pelo usuário para o mês selecionado, usa-o (recalculando moedas pelo USD se desejado);
   * 2) Senão, usa a cotação online do último dia útil daquele mês (fxByMonth[month]);
   * 3) Fallback: DEFAULT_FX_TO_BRL.
   */
  function resolveMonthFx(monthKey, options) {
    const onlineEntry = options.fxByMonth && options.fxByMonth[monthKey];
    const baseFx = onlineEntry && onlineEntry.fx
      ? Object.assign({}, KDP.DEFAULT_FX_TO_BRL, onlineEntry.fx)
      : Object.assign({}, KDP.DEFAULT_FX_TO_BRL);

    // Override manual por mês (ex.: usuário digitou 5,5680 para Novembro)
    const manualMonthUsd = options.manualUsdByMonth && options.manualUsdByMonth[monthKey];
    if (Number.isFinite(manualMonthUsd) && manualMonthUsd > 0) {
      const perUsd = onlineEntry && onlineEntry.perUsd ? onlineEntry.perUsd : null;
      const rebuilt = KDP.buildFxFromUsd ? KDP.buildFxFromUsd(manualMonthUsd, perUsd) : Object.assign({}, baseFx, { USD: manualMonthUsd });
      return {
        fx: Object.assign({}, baseFx, rebuilt),
        usdBrl: manualMonthUsd,
        closingDate: onlineEntry ? onlineEntry.closingDate : null,
        source: 'USD manual',
      };
    }

    // Override manual de moedas específicas apenas no mês selecionado
    if (monthKey === options.selectedMonth && options.customFxOverrides) {
      const merged = Object.assign({}, baseFx, options.customFxOverrides);
      return {
        fx: merged,
        usdBrl: merged.USD,
        closingDate: onlineEntry ? onlineEntry.closingDate : null,
        source: onlineEntry ? `${onlineEntry.source} (ajustado)` : 'Manual',
      };
    }

    return {
      fx: baseFx,
      usdBrl: baseFx.USD,
      closingDate: onlineEntry ? onlineEntry.closingDate : null,
      source: onlineEntry ? onlineEntry.source : 'Padrão offline',
    };
  }

  const SINGLE_STORE_CURRENCIES = {
    USD: 'Amazon.com', BRL: 'Amazon.com.br', GBP: 'Amazon.co.uk', CAD: 'Amazon.ca',
    MXN: 'Amazon.com.mx', INR: 'Amazon.in', AUD: 'Amazon.com.au', JPY: 'Amazon.co.jp',
  };
  const EUR_SHOPS = ['Amazon.de', 'Amazon.es', 'Amazon.fr', 'Amazon.it', 'Amazon.nl'];

  /** Meses fechados: aba Resumo com KENP já somado (Resumo > vendas em 2+ moedas). */
  function findClosedMonths(dataset) {
    const closed = [];
    for (const month of dataset.months) {
      const sum = dataset.summaryByMonth[month];
      if (!sum) continue;
      const salesByCur = {};
      for (const s of dataset.sales) {
        if (s.month !== month) continue;
        salesByCur[s.currency] = (salesByCur[s.currency] || 0) + s.royalty;
      }
      const kenpByShop = {};
      const kenpByCur = {};
      for (const k of dataset.kenp) {
        if (k.month !== month) continue;
        kenpByShop[k.marketplace] = (kenpByShop[k.marketplace] || 0) + k.pages;
        const meta = KDP.getShopMeta(k.marketplace);
        kenpByCur[meta.currency] = (kenpByCur[meta.currency] || 0) + k.pages;
      }
      let count = 0;
      const kenpPayoutByCur = {};
      for (const [cur, resVal] of Object.entries(sum.royaltiesByCurrency)) {
        const diff = resVal - (salesByCur[cur] || 0);
        if (diff > 0.5 && (kenpByCur[cur] || 0) > 50) { count++; kenpPayoutByCur[cur] = diff; }
      }
      if (count >= 2) closed.push({ month, kenpPayoutByCur, kenpByCur, kenpByShop, salesByCur, official: sum.royaltiesByCurrency });
    }
    return closed; // mais recente primeiro (dataset.months vem do mais novo para o mais antigo)
  }

  /** Taxas KENP em moeda local a partir de um conjunto de meses fechados (soma ponderada pelas páginas). */
  function deriveRates(closedSubset, label) {
    const rates = {};
    for (const [shop, info] of Object.entries(KDP.DEFAULT_KENP_LOCAL_RATES)) {
      rates[shop] = { currency: info.currency, rate: info.rate, source: 'padrão' };
    }
    if (!closedSubset.length) return rates;
    for (const [cur, shop] of Object.entries(SINGLE_STORE_CURRENCIES)) {
      let pay = 0, pages = 0;
      for (const c of closedSubset) {
        if (c.kenpPayoutByCur[cur] && c.kenpByShop[shop] > 0) { pay += c.kenpPayoutByCur[cur]; pages += c.kenpByShop[shop]; }
      }
      if (pages > 0) rates[shop] = { currency: cur, rate: pay / pages, source: label };
    }
    let payEur = 0, expEur = 0;
    for (const c of closedSubset) {
      if (!c.kenpPayoutByCur.EUR || !(c.kenpByCur.EUR > 0)) continue;
      let expected = 0;
      for (const sh of EUR_SHOPS) expected += (c.kenpByShop[sh] || 0) * (KDP.DEFAULT_KENP_LOCAL_RATES[sh]?.rate || 0.0033);
      if (expected > 0) { payEur += c.kenpPayoutByCur.EUR; expEur += expected; }
    }
    if (expEur > 0) {
      const f = payEur / expEur;
      for (const sh of EUR_SHOPS) {
        const base = KDP.DEFAULT_KENP_LOCAL_RATES[sh]?.rate || 0.0033;
        rates[sh] = { currency: 'EUR', rate: base * f, source: `${label} (EUR)` };
      }
    }
    return rates;
  }

  /**
   * Descobre as taxas KENP reais em moeda local a partir dos meses fechados.
   * options.kenpMode: 'latest' (mês fechado mais recente) | 'avg3' (até 3 últimos) | 'avg' (todos)
   * options.manualKenpRates: { loja: taxa por página em moeda local } — sobrepõe tudo.
   */
  KDP.autoCalibrateKenpFromClosedMonths = function (dataset, options) {
    const opts = options || {};
    const mode = ['latest', 'avg3', 'avg'].includes(opts.kenpMode) ? opts.kenpMode : 'latest';
    const closedMonths = findClosedMonths(dataset);
    const used = mode === 'latest' ? closedMonths.slice(0, 1) : mode === 'avg3' ? closedMonths.slice(0, 3) : closedMonths;
    const label = !used.length ? 'padrão'
      : used.length === 1 ? `oficial ${KDP.formatMonthLabel(used[0].month)}`
        : `média de ${used.length} meses fechados`;
    const localRates = deriveRates(used, label);
    const manual = opts.manualKenpRates || {};
    for (const [shop, rate] of Object.entries(manual)) {
      if (!(Number.isFinite(rate) && rate > 0)) continue;
      const cur = (localRates[shop] && localRates[shop].currency) || KDP.getShopMeta(shop).currency;
      localRates[shop] = { currency: cur, rate, source: 'manual' };
    }
    return {
      mode,
      closedMonths,
      closedMonthKeys: new Set(closedMonths.map((c) => c.month)),
      usedMonths: used.map((c) => c.month),
      referenceMonth: used[0] ? used[0].month : null,
      localRates,
    };
  };

  /**
   * Teste da calibração: para cada mês fechado, estima o total só com vendas + páginas ×
   * taxas tiradas dos OUTROS meses fechados e compara com a aba Resumo (valor oficial).
   * Mostra quanto o mês aberto pode errar com a calibração atual.
   */
  KDP.calibrationBacktest = function (dataset, autoCal, fxForMonth) {
    const closed = autoCal.closedMonths || [];
    return closed.map((c) => {
      const others = closed.filter((o) => o.month !== c.month);
      const rates = deriveRates(others, 'teste');
      const fx = fxForMonth(c.month) || {};
      let officialBrl = 0, estimatedBrl = 0;
      const byCur = {};
      const curs = new Set([...Object.keys(c.official), ...Object.keys(c.salesByCur)]);
      for (const cur of curs) {
        let kenp = 0;
        for (const [shop, pages] of Object.entries(c.kenpByShop)) {
          const info = rates[shop] || { currency: KDP.getShopMeta(shop).currency, rate: 0.0035 };
          if (info.currency === cur) kenp += pages * info.rate;
        }
        const est = (c.salesByCur[cur] || 0) + kenp;
        const off = c.official[cur] || 0;
        byCur[cur] = { official: off, estimated: est };
        officialBrl += off * (fx[cur] || 1);
        estimatedBrl += est * (fx[cur] || 1);
      }
      return { month: c.month, officialBrl, estimatedBrl, diffBrl: estimatedBrl - officialBrl, errorPct: officialBrl > 0 ? estimatedBrl / officialBrl - 1 : null, byCur, basis: others.length ? `${others.length} outro(s) mês(es)` : 'taxas padrão' };
    });
  };

  /**
   * Calcula todas as análises para o dataset e o mês selecionado,
   * incluindo retenção de 30% sobre Amazon.com (EUA) e câmbio do último dia útil de cada mês.
   */
  KDP.computeAnalytics = function (dataset, options) {
    const selectedMonth = options.selectedMonth || dataset.months[0];
    const applyUsTax = options.applyUsTax !== false; // ativo por padrão
    const usTaxRate = applyUsTax
      ? Math.min(0.9, Math.max(0, Number(options.usTaxRate ?? KDP.DEFAULT_US_TAX_RATE)))
      : 0;

    const isUsStore = (marketplace) => String(marketplace || '').trim().toLowerCase() === 'amazon.com';
    const taxFactor = (marketplace) => (isUsStore(marketplace) ? usTaxRate : 0);

    const autoCal = KDP.autoCalibrateKenpFromClosedMonths(dataset, { kenpMode: options.kenpMode, manualKenpRates: options.manualKenpRates });
    const fxInfo = resolveMonthFx(selectedMonth, options);
    const fx = fxInfo.fx;

    // Taxas KENP em BRL para um determinado mês (usando o câmbio daquele mês)
    function buildKenpRatesForMonth(monthFx) {
      const rates = {};
      const meta = {};
      const allShops = new Set(Object.keys(KDP.DEFAULT_KENP_LOCAL_RATES));
      for (const k of dataset.kenp) allShops.add(k.marketplace);
      for (const s of dataset.sales) allShops.add(s.marketplace);

      for (const sh of allShops) {
        const info = autoCal.localRates[sh] || {
          currency: KDP.getShopMeta(sh).currency,
          rate: 0.0035,
          source: 'padrão',
        };
        rates[sh] = info.rate * (monthFx[info.currency] || 1);
        meta[sh] = info.source;
      }
      return { rates, meta };
    }

    const { rates: kenpRateBRL, meta: kenpRateMeta } = buildKenpRatesForMonth(fx);

    const salesMonth = dataset.sales.filter((s) => s.month === selectedMonth);
    const kenpMonth = dataset.kenp.filter((k) => k.month === selectedMonth);

    // Passo 1: totais brutos (antes de retenção EUA) para reconciliação com painel KDP (o painel KDP sempre mostra bruto!)
    let paidGrossBrl = 0;
    let rawKenpGrossBrl = 0;
    const paidCurrenciesTotal = {};

    for (const s of salesMonth) {
      const brl = s.royalty * (fx[s.currency] || 1);
      paidGrossBrl += brl;
      if (s.royalty !== 0) {
        paidCurrenciesTotal[s.currency] = (paidCurrenciesTotal[s.currency] || 0) + s.royalty;
      }
    }
    for (const k of kenpMonth) {
      rawKenpGrossBrl += k.pages * (kenpRateBRL[k.marketplace] || 0.021);
    }

    // Passo 2: fator de reconciliação (com painel KDP bruto ou com Resumo fechado)
    let kenpScale = 1.0;
    let reconciliationMode = 'auto';

    const kdpOverride = Number(options.kdpDashboardTotalBrl);
    if (Number.isFinite(kdpOverride) && kdpOverride > 0 && rawKenpGrossBrl > 0) {
      const targetKenp = Math.max(0, kdpOverride - paidGrossBrl);
      kenpScale = targetKenp / rawKenpGrossBrl;
      reconciliationMode = 'dashboard';
    } else if (autoCal.closedMonthKeys.has(selectedMonth) && dataset.summaryByMonth[selectedMonth]) {
      let officialTotalBrl = 0;
      for (const [cur, val] of Object.entries(dataset.summaryByMonth[selectedMonth].royaltiesByCurrency)) {
        officialTotalBrl += val * (fx[cur] || 1);
      }
      if (officialTotalBrl > paidGrossBrl && rawKenpGrossBrl > 0) {
        kenpScale = (officialTotalBrl - paidGrossBrl) / rawKenpGrossBrl;
        reconciliationMode = 'closed_summary';
      }
    }

    const effectiveKenpRate = (shop) => (kenpRateBRL[shop] || 0.021) * kenpScale;

    // Passo 3: Agregação Diária (com Bruto, Retenção EUA -30% e Líquido)
    const dateSet = new Set();
    for (const s of salesMonth) dateSet.add(s.date);
    for (const k of kenpMonth) dateSet.add(k.date);
    const monthDates = Array.from(dateSet).sort();

    const lastDateInMonth = monthDates[monthDates.length - 1] || `${selectedMonth}-01`;
    const totalDaysInMonth = KDP.daysInMonth(selectedMonth);
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const currentMonthKey = todayIso.slice(0, 7);
    // Mês que já terminou é tratado como completo (dias sem venda entram com zero);
    // só o mês corrente (ou futuro) recebe projeção.
    const monthEnded = selectedMonth < currentMonthKey;
    const lastDayNum = monthEnded ? totalDaysInMonth : (Number(lastDateInMonth.slice(8, 10)) || 1);
    const continuousDates = [];
    for (let d = 1; d <= lastDayNum; d++) {
      continuousDates.push(`${selectedMonth}-${String(d).padStart(2, '0')}`);
    }

    const dailyMap = {};
    for (const d of continuousDates) {
      dailyMap[d] = {
        date: d,
        paidSold: 0, paidRefunds: 0, paidNet: 0,
        freeSold: 0, freeRefunds: 0, freeNet: 0,
        totalOrders: 0, kenpPages: 0,
        paidGrossBrl: 0, kenpGrossBrl: 0, grossBrl: 0,
        usTaxBrl: 0,
        paidBrl: 0, kenpBrl: 0, totalBrl: 0, // valores líquidos (após retenção EUA)
        currencies: {},
      };
    }

    for (const s of salesMonth) {
      const row = dailyMap[s.date];
      if (!row) continue;
      if (s.isFree) {
        row.freeSold += s.unitsSold;
        row.freeRefunds += s.unitsRefunded;
        row.freeNet += s.netUnits;
      } else {
        row.paidSold += s.unitsSold;
        row.paidRefunds += s.unitsRefunded;
        row.paidNet += s.netUnits;
      }
      row.totalOrders += s.netUnits;
      const gross = s.royalty * (fx[s.currency] || 1);
      const tax = gross * taxFactor(s.marketplace);
      row.paidGrossBrl += gross;
      row.usTaxBrl += tax;
      row.paidBrl += gross - tax;
      if (s.royalty !== 0) {
        row.currencies[s.currency] = (row.currencies[s.currency] || 0) + s.royalty;
      }
    }

    for (const k of kenpMonth) {
      const row = dailyMap[k.date];
      if (!row) continue;
      row.kenpPages += k.pages;
      const gross = k.pages * effectiveKenpRate(k.marketplace);
      const tax = gross * taxFactor(k.marketplace);
      row.kenpGrossBrl += gross;
      row.usTaxBrl += tax;
      row.kenpBrl += gross - tax;
    }

    const daily = continuousDates.map((d) => {
      const r = dailyMap[d];
      r.grossBrl = r.paidGrossBrl + r.kenpGrossBrl;
      r.totalBrl = r.paidBrl + r.kenpBrl;
      return r;
    });

    const totals = daily.reduce(
      (acc, r) => {
        acc.paidSold += r.paidSold;
        acc.paidRefunds += r.paidRefunds;
        acc.paidNet += r.paidNet;
        acc.freeSold += r.freeSold;
        acc.freeRefunds += r.freeRefunds;
        acc.freeNet += r.freeNet;
        acc.totalOrders += r.totalOrders;
        acc.kenpPages += r.kenpPages;
        acc.paidGrossBrl += r.paidGrossBrl;
        acc.kenpGrossBrl += r.kenpGrossBrl;
        acc.grossBrl += r.grossBrl;
        acc.usTaxBrl += r.usTaxBrl;
        acc.paidBrl += r.paidBrl;
        acc.kenpBrl += r.kenpBrl;
        acc.totalBrl += r.totalBrl;
        return acc;
      },
      {
        paidSold: 0, paidRefunds: 0, paidNet: 0,
        freeSold: 0, freeRefunds: 0, freeNet: 0,
        totalOrders: 0, kenpPages: 0,
        paidGrossBrl: 0, kenpGrossBrl: 0, grossBrl: 0,
        usTaxBrl: 0,
        paidBrl: 0, kenpBrl: 0, totalBrl: 0,
      }
    );

    // Passo 4: Projeção para o mês selecionado (Líquida e Bruta)
    const isCurrentPartialMonth = lastDayNum < totalDaysInMonth;
    // Progresso do último dia: automático (dia anterior a hoje = fechado; hoje = hora atual)
    let autoFraction = 1.0;
    if (lastDateInMonth >= todayIso) {
      autoFraction = (now.getHours() * 60 + now.getMinutes()) / 1440;
    }
    const wantedFraction = Number.isFinite(options.lastDayFraction) ? options.lastDayFraction : autoFraction;
    const lastDayFraction = isCurrentPartialMonth
      ? Math.min(1, Math.max(0.1, wantedFraction))
      : 1.0;

    const closedDays = isCurrentPartialMonth && lastDayFraction < 0.999
      ? daily.slice(0, Math.max(1, daily.length - 1))
      : daily;
    const partialLastDay = isCurrentPartialMonth && lastDayFraction < 0.999
      ? daily[daily.length - 1]
      : null;

    const closedSummary = closedDays.reduce(
      (acc, r) => {
        acc.paidNet += r.paidNet;
        acc.freeNet += r.freeNet;
        acc.totalOrders += r.totalOrders;
        acc.kenpPages += r.kenpPages;
        acc.grossBrl += r.grossBrl;
        acc.usTaxBrl += r.usTaxBrl;
        acc.paidBrl += r.paidBrl;
        acc.kenpBrl += r.kenpBrl;
        acc.totalBrl += r.totalBrl;
        return acc;
      },
      { paidNet: 0, freeNet: 0, totalOrders: 0, kenpPages: 0, grossBrl: 0, usTaxBrl: 0, paidBrl: 0, kenpBrl: 0, totalBrl: 0 }
    );

    const closedCount = closedDays.length;
    const avgClosed = {
      paidNet: closedSummary.paidNet / closedCount,
      freeNet: closedSummary.freeNet / closedCount,
      totalOrders: closedSummary.totalOrders / closedCount,
      kenpPages: closedSummary.kenpPages / closedCount,
      grossBrl: closedSummary.grossBrl / closedCount,
      usTaxBrl: closedSummary.usTaxBrl / closedCount,
      paidBrl: closedSummary.paidBrl / closedCount,
      kenpBrl: closedSummary.kenpBrl / closedCount,
      totalBrl: closedSummary.totalBrl / closedCount,
    };

    const elapsedEffectiveDays = partialLastDay ? closedCount + lastDayFraction : daily.length;
    const remainingDays = Math.max(0, totalDaysInMonth - elapsedEffectiveDays);

    const recentSlice = closedDays.slice(-Math.min(4, closedDays.length));
    const avgRecentClosed = recentSlice.reduce((s, r) => s + r.totalBrl, 0) / Math.max(1, recentSlice.length);

    let projection;
    if (!isCurrentPartialMonth) {
      projection = {
        isPartial: false,
        totalDaysInMonth,
        elapsedEffectiveDays: totalDaysInMonth,
        remainingDays: 0,
        closedCount: daily.length,
        closedSummary,
        avgClosed,
        partialLastDay: null,
        conservative: totals.totalBrl,
        base: totals.totalBrl,
        optimistic: totals.totalBrl,
        baseGross: totals.grossBrl,
        baseUsTax: totals.usTaxBrl,
        baseAvgDay: totals.totalBrl / totalDaysInMonth,
        basePaidBrl: totals.paidBrl,
        baseKenpBrl: totals.kenpBrl,
        projectedPaidOrders: totals.paidNet,
        projectedKenpPages: totals.kenpPages,
      };
    } else {
      const conservative = avgClosed.totalBrl * totalDaysInMonth;
      const baseAvgDay = totals.totalBrl / elapsedEffectiveDays;
      const base = baseAvgDay * totalDaysInMonth;
      const baseGross = (totals.grossBrl / elapsedEffectiveDays) * totalDaysInMonth;
      const baseUsTax = (totals.usTaxBrl / elapsedEffectiveDays) * totalDaysInMonth;
      const recentPace = Math.max(avgRecentClosed, baseAvgDay * 1.05);
      const optimistic = totals.totalBrl + remainingDays * recentPace;
      const paidShare = totals.totalBrl > 0 ? totals.paidBrl / totals.totalBrl : 0.5;

      projection = {
        isPartial: true,
        lastDayFractionIsAuto: !Number.isFinite(options.lastDayFraction),
        totalDaysInMonth,
        elapsedEffectiveDays,
        remainingDays,
        lastDayFraction,
        closedCount,
        closedSummary,
        avgClosed,
        avgRecentClosed,
        recentDaysCount: recentSlice.length,
        partialLastDay,
        conservative,
        base,
        optimistic,
        baseGross,
        baseUsTax,
        baseAvgDay,
        basePaidBrl: base * paidShare,
        baseKenpBrl: base * (1 - paidShare),
        projectedPaidOrders: Math.round((totals.paidNet / elapsedEffectiveDays) * totalDaysInMonth),
        projectedKenpPages: Math.round((totals.kenpPages / elapsedEffectiveDays) * totalDaysInMonth),
      };
    }

    // Passo 5: Abertura por Escritor (usando câmbio do respectivo mês quando em "Todo o Período")
    function aggregateAuthors(salesArr, kenpArr, isSelectedMonthOnly) {
      const map = {};
      const monthFxCache = {};
      const getMFx = (m) => {
        if (!monthFxCache[m]) {
          const info = resolveMonthFx(m, options);
          monthFxCache[m] = { fx: info.fx, kenpRates: buildKenpRatesForMonth(info.fx).rates };
        }
        return monthFxCache[m];
      };

      const ensure = (name) => {
        if (!map[name]) {
          map[name] = {
            author: name,
            paidSold: 0, paidRefunds: 0, paidNet: 0,
            freeSold: 0, freeRefunds: 0, freeNet: 0,
            totalOrders: 0, kenpPages: 0,
            grossBrl: 0, usTaxBrl: 0,
            paidBrl: 0, kenpBrl: 0, totalBrl: 0,
            currencies: {},
          };
        }
        return map[name];
      };

      for (const s of salesArr) {
        const a = ensure(s.author);
        if (s.isFree) {
          a.freeSold += s.unitsSold; a.freeRefunds += s.unitsRefunded; a.freeNet += s.netUnits;
        } else {
          a.paidSold += s.unitsSold; a.paidRefunds += s.unitsRefunded; a.paidNet += s.netUnits;
        }
        a.totalOrders += s.netUnits;
        const mFx = isSelectedMonthOnly ? fx : getMFx(s.month).fx;
        const gross = s.royalty * (mFx[s.currency] || 1);
        const tax = gross * taxFactor(s.marketplace);
        a.grossBrl += gross;
        a.usTaxBrl += tax;
        a.paidBrl += gross - tax;
        if (s.royalty !== 0) a.currencies[s.currency] = (a.currencies[s.currency] || 0) + s.royalty;
      }

      for (const k of kenpArr) {
        const a = ensure(k.author);
        a.kenpPages += k.pages;
        const rate = isSelectedMonthOnly
          ? effectiveKenpRate(k.marketplace)
          : (getMFx(k.month).kenpRates[k.marketplace] || 0.021);
        const gross = k.pages * rate;
        const tax = gross * taxFactor(k.marketplace);
        a.grossBrl += gross;
        a.usTaxBrl += tax;
        a.kenpBrl += gross - tax;
      }

      const list = Object.values(map).map((a) => {
        a.totalBrl = a.paidBrl + a.kenpBrl;
        return a;
      });
      list.sort((a, b) => b.totalBrl - a.totalBrl || b.kenpPages - a.kenpPages);
      return list;
    }

    const authorsMonth = aggregateAuthors(salesMonth, kenpMonth, true);
    const authorsAll = aggregateAuthors(dataset.sales, dataset.kenp, false);

    // Passo 6: Ranking por Livro (Mês Selecionado)
    const bookMap = {};
    const ensureBook = (title, author) => {
      const key = `${title}|||${author}`;
      if (!bookMap[key]) {
        bookMap[key] = {
          title, author,
          paidNet: 0, freeNet: 0, kenpPages: 0,
          grossBrl: 0, usTaxBrl: 0,
          paidBrl: 0, kenpBrl: 0, totalBrl: 0,
          shops: new Set(),
        };
      }
      return bookMap[key];
    };
    for (const s of salesMonth) {
      const b = ensureBook(s.title, s.author);
      if (s.isFree) b.freeNet += s.netUnits; else b.paidNet += s.netUnits;
      const gross = s.royalty * (fx[s.currency] || 1);
      const tax = gross * taxFactor(s.marketplace);
      b.grossBrl += gross; b.usTaxBrl += tax; b.paidBrl += gross - tax;
      b.shops.add(s.marketplace);
    }
    for (const k of kenpMonth) {
      const b = ensureBook(k.title, k.author);
      b.kenpPages += k.pages;
      const gross = k.pages * effectiveKenpRate(k.marketplace);
      const tax = gross * taxFactor(k.marketplace);
      b.grossBrl += gross; b.usTaxBrl += tax; b.kenpBrl += gross - tax;
      b.shops.add(k.marketplace);
    }
    const booksMonth = Object.values(bookMap)
      .map((b) => ({ ...b, totalBrl: b.paidBrl + b.kenpBrl, shops: Array.from(b.shops) }))
      .sort((a, b) => b.totalBrl - a.totalBrl);

    // Passo 7: Desempenho por Loja (Mês Selecionado — destaca Bruto, Retenção EUA -30% e Líquido!)
    const shopMap = {};
    const ensureShop = (sh) => {
      if (!shopMap[sh]) {
        shopMap[sh] = {
          marketplace: sh,
          meta: KDP.getShopMeta(sh),
          isUs: isUsStore(sh),
          paidNet: 0, freeNet: 0, kenpPages: 0,
          paidGrossBrl: 0, kenpGrossBrl: 0, grossBrl: 0,
          usTaxBrl: 0,
          paidBrl: 0, kenpBrl: 0, totalBrl: 0,
          effectiveKenpRate: effectiveKenpRate(sh),
          currencies: {},
        };
      }
      return shopMap[sh];
    };
    for (const s of salesMonth) {
      const sh = ensureShop(s.marketplace);
      if (s.isFree) sh.freeNet += s.netUnits; else sh.paidNet += s.netUnits;
      const gross = s.royalty * (fx[s.currency] || 1);
      const tax = gross * taxFactor(s.marketplace);
      sh.paidGrossBrl += gross; sh.usTaxBrl += tax; sh.paidBrl += gross - tax;
      if (s.royalty !== 0) sh.currencies[s.currency] = (sh.currencies[s.currency] || 0) + s.royalty;
    }
    for (const k of kenpMonth) {
      const sh = ensureShop(k.marketplace);
      sh.kenpPages += k.pages;
      const gross = k.pages * effectiveKenpRate(k.marketplace);
      const tax = gross * taxFactor(k.marketplace);
      sh.kenpGrossBrl += gross; sh.usTaxBrl += tax; sh.kenpBrl += gross - tax;
    }
    const marketplacesMonth = Object.values(shopMap)
      .map((sh) => {
        sh.grossBrl = sh.paidGrossBrl + sh.kenpGrossBrl;
        sh.totalBrl = sh.paidBrl + sh.kenpBrl;
        sh.share = totals.totalBrl > 0 ? sh.totalBrl / totals.totalBrl : 0;
        return sh;
      })
      .sort((a, b) => b.totalBrl - a.totalBrl);

    const usStoreSummary = marketplacesMonth.find((s) => s.isUs) || {
      grossBrl: 0, usTaxBrl: 0, totalBrl: 0, paidNet: 0, kenpPages: 0,
    };

    // Passo 8: Histórico Mensal Comparativo — CADA MÊS usa o fechamento do dólar do seu próprio último dia útil!
    const monthlyHistory = [...dataset.months].reverse().map((m) => {
      const mFxInfo = resolveMonthFx(m, options);
      const mFx = mFxInfo.fx;
      const mKenpRates = buildKenpRatesForMonth(mFx).rates;

      const sM = dataset.sales.filter((x) => x.month === m);
      const kM = dataset.kenp.filter((x) => x.month === m);
      const dSet = new Set();
      let pNet = 0, fNet = 0, pGross = 0, kPg = 0, kGross = 0;
      let usGross = 0;

      for (const s of sM) {
        dSet.add(s.date);
        if (s.isFree) fNet += s.netUnits; else pNet += s.netUnits;
        const g = s.royalty * (mFx[s.currency] || 1);
        pGross += g;
        if (isUsStore(s.marketplace)) usGross += g;
      }
      for (const k of kM) {
        dSet.add(k.date);
        kPg += k.pages;
        const rate = m === selectedMonth ? effectiveKenpRate(k.marketplace) : (mKenpRates[k.marketplace] || 0.021);
        const g = k.pages * rate;
        kGross += g;
        if (isUsStore(k.marketplace)) usGross += g;
      }

      const isClosed = autoCal.closedMonthKeys.has(m);
      let grossTotal = pGross + kGross;
      let statusLabel = 'Estimado (fundo aberto)';

      if (isClosed && dataset.summaryByMonth[m]) {
        let sumBrl = 0;
        for (const [cur, val] of Object.entries(dataset.summaryByMonth[m].royaltiesByCurrency)) {
          sumBrl += val * (mFx[cur] || 1);
        }
        grossTotal = sumBrl;
        // Em mês fechado, USD oficial na aba Resumo já é o bruto da Amazon.com
        const resUsd = dataset.summaryByMonth[m].royaltiesByCurrency.USD || 0;
        if (resUsd > 0) usGross = resUsd * (mFx.USD || 1);
        statusLabel = 'Oficial (Resumo KDP)';
      } else if (m === selectedMonth && reconciliationMode === 'dashboard') {
        grossTotal = totals.grossBrl;
        usGross = usStoreSummary.grossBrl;
        statusLabel = 'Reconciliado c/ Painel KDP';
      }

      const usTax = usGross * usTaxRate;
      const netTotal = grossTotal - usTax;

      const datesArr = Array.from(dSet).sort();
      const totalDaysM = KDP.daysInMonth(m);
      const maxD = datesArr.length ? Number(datesArr[datesArr.length - 1].slice(8, 10)) : 0;
      const minD = datesArr.length ? Number(datesArr[0].slice(8, 10)) : 1;
      const monthOver = m < currentMonthKey;
      const activeSpanDays = monthOver ? totalDaysM : (datesArr.length ? (maxD - minD + 1) : 1);
      const effectiveSpan = (m === selectedMonth && projection.isPartial)
        ? projection.elapsedEffectiveDays
        : activeSpanDays;

      return {
        month: m,
        label: KDP.formatMonthLabel(m),
        usdBrl: mFxInfo.usdBrl,
        usdClosingDate: mFxInfo.closingDate,
        usdSource: mFxInfo.source,
        activeDays: activeSpanDays,
        totalDaysInMonth: totalDaysM,
        isPartial: (!monthOver && maxD < totalDaysM) || minD > 1,
        isClosed,
        statusLabel,
        paidNet: pNet,
        freeNet: fNet,
        totalOrders: pNet + fNet,
        kenpPages: kPg,
        grossBrl: grossTotal,
        usGrossBrl: usGross,
        usTaxBrl: usTax,
        totalBrl: netTotal,
        avgPerDay: netTotal / Math.max(1, effectiveSpan),
      };
    });

    // Valoração de qualquer linha (venda ou KENP) em qualquer mês — usada no Catálogo e na Contabilidade
    const monthValCache = {};
    function monthVal(m) {
      if (!monthValCache[m]) {
        const mFx = resolveMonthFx(m, options).fx;
        monthValCache[m] = { fx: mFx, kenpBrl: buildKenpRatesForMonth(mFx).rates };
      }
      return monthValCache[m];
    }
    function kenpLocal(shop) {
      return autoCal.localRates[shop] || { currency: KDP.getShopMeta(shop).currency, rate: 0.0035 };
    }
    const valueSale = (s) => {
      const gross = s.royalty * (monthVal(s.month).fx[s.currency] || 1);
      return { gross, net: gross * (1 - taxFactor(s.marketplace)) };
    };
    const valueKenp = (k) => {
      const rate = k.month === selectedMonth ? effectiveKenpRate(k.marketplace) : (monthVal(k.month).kenpBrl[k.marketplace] || 0.021);
      const gross = k.pages * rate;
      return { gross, net: gross * (1 - taxFactor(k.marketplace)) };
    };
    /** KENP em moeda local: { currency, amount } */
    const kenpInLocalCurrency = (k) => {
      const info = kenpLocal(k.marketplace);
      const scale = k.month === selectedMonth ? kenpScale : 1;
      return { currency: info.currency, amount: k.pages * info.rate * scale };
    };

    const currIdx = monthlyHistory.findIndex((x) => x.month === selectedMonth);
    const prevMonth = currIdx > 0 ? monthlyHistory[currIdx - 1] : null;

    let calibrationCheck = null;
    const calibrationCheckFn = () => {
      if (!calibrationCheck) calibrationCheck = KDP.calibrationBacktest(dataset, autoCal, (m) => monthVal(m).fx);
      return calibrationCheck;
    };

    return {
      calibrationCheck: calibrationCheckFn,
      rawKenpGrossBrl,
      paidGrossBrl,
      selectedMonth,
      selectedMonthLabel: KDP.formatMonthLabel(selectedMonth),
      reconciliationMode,
      kenpScale,
      autoCalibration: autoCal,
      applyUsTax,
      usTaxRate,
      usStoreSummary,
      fx,
      fxInfo,
      kenpRateBRL,
      kenpRateMeta,
      effectiveKenpRate,
      paidCurrenciesTotal,
      daily,
      totals,
      projection,
      authorsMonth,
      authorsAll,
      booksMonth,
      marketplacesMonth,
      monthlyHistory,
      prevMonth,
      valueSale,
      valueKenp,
      kenpInLocalCurrency,
      monthFx: (m) => monthVal(m).fx,
      isUsStore,
    };
  };
})(window);
