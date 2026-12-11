(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  const FX_CACHE_KEY = 'kdp_studio_monthly_fx_cache_v1';

  // Taxas de câmbio base (fallback offline caso não haja internet)
  KDP.DEFAULT_FX_TO_BRL = {
    BRL: 1.0,
    USD: 5.5680,
    EUR: 6.0650,
    GBP: 7.2650,
    CAD: 3.9000,
    MXN: 0.2830,
    AUD: 3.6800,
    INR: 0.0660,
    JPY: 0.0365,
    PLN: 1.4100,
    SEK: 0.5200,
  };

  // Paridades base vs USD (usadas se Frankfurter estiver offline)
  const FALLBACK_PER_USD = {
    BRL: 1.0,
    USD: 1.0,
    EUR: 0.9179,
    GBP: 0.7664,
    CAD: 1.4278,
    MXN: 19.6989,
    AUD: 1.5127,
    INR: 84.50,
    JPY: 151.50,
    PLN: 4.05,
    SEK: 10.85,
  };

  function loadCache() {
    try {
      return JSON.parse(localStorage.getItem(FX_CACHE_KEY) || '{}');
    } catch (_) {
      return {};
    }
  }

  function saveCache(cache) {
    try {
      localStorage.setItem(FX_CACHE_KEY, JSON.stringify(cache));
    } catch (_) { /* ignore */ }
  }

  function formatYYYYMMDD(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}${m}${d}`;
  }

  function formatISO(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function formatMMDDYYYY(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${m}-${d}-${y}`;
  }

  /**
   * Calcula janela de busca para o último dia útil do mês (ou até hoje, se o mês ainda está em andamento).
   */
  function getMonthEndSearchWindow(monthKey) {
    const [y, m] = monthKey.split('-').map(Number);
    const lastDayOfMonth = new Date(y, m, 0); // último dia do mês
    const today = new Date();
    today.setHours(23, 59, 59, 999);

    const isOngoing = lastDayOfMonth > today;
    const endDate = isOngoing ? new Date(today.getFullYear(), today.getMonth(), today.getDate()) : lastDayOfMonth;
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 10);

    return { startDate, endDate, isOngoing };
  }

  async function fetchJsonWithTimeout(url, timeoutMs = 8000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { signal: ctrl.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Busca fechamento do Dólar (USD-BRL) no último dia útil do mês via AwesomeAPI (com fallback BCB PTAX).
   */
  async function fetchUsdClosingForMonth(monthKey) {
    const { startDate, endDate, isOngoing } = getMonthEndSearchWindow(monthKey);

    // 1. AwesomeAPI (fechamento do dólar comercial — ex.: 30/11 -> 5,5685)
    try {
      const sStr = formatYYYYMMDD(startDate);
      const eStr = formatYYYYMMDD(endDate);
      const url = `https://economia.awesomeapi.com.br/json/daily/USD-BRL/10?start_date=${sStr}&end_date=${eStr}`;
      const data = await fetchJsonWithTimeout(url);
      if (Array.isArray(data) && data.length > 0) {
        // AwesomeAPI ordena do mais recente para o mais antigo
        const latest = data[0];
        const bid = parseFloat(latest.bid);
        if (Number.isFinite(bid) && bid > 0) {
          const tsDate = latest.timestamp
            ? formatISO(new Date(Number(latest.timestamp) * 1000))
            : formatISO(endDate);
          return {
            usdBrl: bid,
            closingDate: tsDate,
            source: isOngoing ? 'AwesomeAPI (último fechamento)' : 'AwesomeAPI (últ. dia útil)',
            isOngoing,
          };
        }
      }
    } catch (_) { /* fallback below */ }

    // 2. Fallback: Banco Central do Brasil (PTAX oficial)
    try {
      const di = formatMMDDYYYY(startDate);
      const df = formatMMDDYYYY(endDate);
      const url = `https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@di,dataFinalCotacao=@df)?@di='${di}'&@df='${df}'&$orderby=dataHoraCotacao%20desc&$top=1&$format=json`;
      const data = await fetchJsonWithTimeout(url);
      if (data && Array.isArray(data.value) && data.value.length > 0) {
        const row = data.value[0];
        const venda = Number(row.cotacaoVenda);
        if (Number.isFinite(venda) && venda > 0) {
          return {
            usdBrl: venda,
            closingDate: String(row.dataHoraCotacao || '').slice(0, 10) || formatISO(endDate),
            source: isOngoing ? 'BCB PTAX (mais recente)' : 'BCB PTAX (últ. dia útil)',
            isOngoing,
          };
        }
      }
    } catch (_) { /* fallback below */ }

    // 3. Fallback: Frankfurter (ECB)
    try {
      const dateStr = isOngoing ? 'latest' : formatISO(endDate);
      const url = `https://api.frankfurter.dev/v1/${dateStr}?base=USD&symbols=BRL`;
      const data = await fetchJsonWithTimeout(url);
      if (data && data.rates && data.rates.BRL) {
        return {
          usdBrl: Number(data.rates.BRL),
          closingDate: data.date || formatISO(endDate),
          source: 'Frankfurter ECB',
          isOngoing,
        };
      }
    } catch (_) { /* ignore */ }

    return null;
  }

  /**
   * Busca paridades das demais moedas vs USD na data de fechamento para converter tudo baseado no dólar daquele mês.
   */
  async function fetchCrossRatesPerUsd(closingDate, isOngoing) {
    try {
      const datePath = isOngoing ? 'latest' : closingDate;
      const url = `https://api.frankfurter.dev/v1/${datePath}?base=USD&symbols=EUR,GBP,CAD,MXN,AUD,INR,JPY,PLN,SEK`;
      const data = await fetchJsonWithTimeout(url);
      if (data && data.rates) {
        return Object.assign({}, FALLBACK_PER_USD, data.rates);
      }
    } catch (_) { /* fallback */ }
    return Object.assign({}, FALLBACK_PER_USD);
  }

  /**
   * Constrói tabela de câmbio (moeda -> BRL) ancorada no USD/BRL do último dia útil do mês.
   */
  KDP.buildFxFromUsd = function (usdBrl, perUsdRates) {
    const perUsd = Object.assign({}, FALLBACK_PER_USD, perUsdRates || {});
    const fx = { BRL: 1.0, USD: usdBrl };
    for (const [cur, unitsPerUsd] of Object.entries(perUsd)) {
      if (cur === 'BRL' || cur === 'USD') continue;
      if (unitsPerUsd > 0) {
        // Ex.: se 1 USD = 0.9179 EUR e 1 USD = 5.5685 BRL -> 1 EUR = 5.5685 / 0.9179 = 6.0665 BRL
        fx[cur] = usdBrl / unitsPerUsd;
      }
    }
    return fx;
  };

  /** Coloca no cache local cotações já salvas na nuvem (evita buscar de novo) */
  KDP.seedFxCache = function (entries) {
    if (!entries) return;
    const cache = loadCache();
    for (const [m, e] of Object.entries(entries)) {
      if (e && e.usdBrl > 0 && (!cache[m] || (cache[m].fetchedDay || '') < (e.fetchedDay || ''))) cache[m] = e;
    }
    saveCache(cache);
  };

  /**
   * Busca e armazena em cache o câmbio de fechamento do último dia útil para todos os meses informados.
   */
  KDP.fetchMonthlyFxRates = async function (monthKeys, forceRefresh = false) {
    const cache = loadCache();
    const results = {};
    const todayIso = formatISO(new Date());

    await Promise.all(
      monthKeys.map(async (monthKey) => {
        const cached = cache[monthKey];
        const { isOngoing } = getMonthEndSearchWindow(monthKey);

        // Meses já encerrados ficam em cache permanente; mês em andamento atualiza 1x por dia
        const cacheValid = !forceRefresh && cached && cached.usdBrl > 0 && (
          !isOngoing || cached.fetchedDay === todayIso
        );

        if (cacheValid) {
          results[monthKey] = cached;
          return;
        }

        const usdInfo = await fetchUsdClosingForMonth(monthKey);
        if (usdInfo && usdInfo.usdBrl > 0) {
          const perUsd = await fetchCrossRatesPerUsd(usdInfo.closingDate, usdInfo.isOngoing);
          const fx = KDP.buildFxFromUsd(usdInfo.usdBrl, perUsd);
          const entry = {
            month: monthKey,
            usdBrl: usdInfo.usdBrl,
            closingDate: usdInfo.closingDate,
            source: usdInfo.source,
            isOngoing: usdInfo.isOngoing,
            perUsd,
            fx,
            fetchedDay: todayIso,
          };
          cache[monthKey] = entry;
          results[monthKey] = entry;
        } else if (cached) {
          results[monthKey] = cached;
        }
      })
    );

    saveCache(cache);
    return results;
  };
})(window);
