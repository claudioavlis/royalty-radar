(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  // Taxas base KENP em moeda local por loja (fallback quando não há mês fechado na planilha)
  // Em EUR, diferencia pesos históricos típicos entre DE, ES, FR, IT
  KDP.DEFAULT_KENP_LOCAL_RATES = {
    'Amazon.de':     { currency: 'EUR', rate: 0.003157 },
    'Amazon.es':     { currency: 'EUR', rate: 0.004196 },
    'Amazon.fr':     { currency: 'EUR', rate: 0.003977 },
    'Amazon.it':     { currency: 'EUR', rate: 0.002990 },
    'Amazon.nl':     { currency: 'EUR', rate: 0.003300 },
    'Amazon.com':    { currency: 'USD', rate: 0.005563 },
    'Amazon.co.uk':  { currency: 'GBP', rate: 0.003635 },
    'Amazon.ca':     { currency: 'CAD', rate: 0.004828 },
    'Amazon.com.br': { currency: 'BRL', rate: 0.010740 },
    'Amazon.com.mx': { currency: 'MXN', rate: 0.137290 },
    'Amazon.com.au': { currency: 'AUD', rate: 0.005500 },
    'Amazon.in':     { currency: 'INR', rate: 0.073420 },
    'Amazon.co.jp':  { currency: 'JPY', rate: 0.500000 },
  };

  KDP.MARKETPLACE_META = {
    'Amazon.de':     { label: 'Alemanha',       short: 'DE', currency: 'EUR', color: '#38bdf8' },
    'Amazon.fr':     { label: 'França',         short: 'FR', currency: 'EUR', color: '#fb7185' },
    'Amazon.com':    { label: 'Estados Unidos', short: 'US', currency: 'USD', color: '#a3e635' },
    'Amazon.es':     { label: 'Espanha',        short: 'ES', currency: 'EUR', color: '#fbbf24' },
    'Amazon.it':     { label: 'Itália',         short: 'IT', currency: 'EUR', color: '#c084fc' },
    'Amazon.com.br': { label: 'Brasil',         short: 'BR', currency: 'BRL', color: '#34d399' },
    'Amazon.ca':     { label: 'Canadá',         short: 'CA', currency: 'CAD', color: '#f97316' },
    'Amazon.co.uk':  { label: 'Reino Unido',    short: 'UK', currency: 'GBP', color: '#60a5fa' },
    'Amazon.com.mx': { label: 'México',         short: 'MX', currency: 'MXN', color: '#f472b6' },
    'Amazon.com.au': { label: 'Austrália',      short: 'AU', currency: 'AUD', color: '#2dd4bf' },
    'Amazon.in':     { label: 'Índia',          short: 'IN', currency: 'INR', color: '#94a3b8' },
    'Amazon.co.jp':  { label: 'Japão',          short: 'JP', currency: 'JPY', color: '#e879f9' },
    'Amazon.nl':     { label: 'Países Baixos',  short: 'NL', currency: 'EUR', color: '#fcd34d' },
  };

  KDP.MONTH_NAMES_PT = [
    'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
    'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
  ];

  KDP.MONTH_SHORT_PT = [
    'jan', 'fev', 'mar', 'abr', 'mai', 'jun',
    'jul', 'ago', 'set', 'out', 'nov', 'dez',
  ];

  /**
   * Converte texto numérico em número aceitando formatos BR e US:
   * "5,5680" · "3.520,32" · "3,520.32" · "1234.5" · "R$ 1.234,56"
   */
  KDP.parseLocaleNumber = function (raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
    let s = String(raw ?? '').replace(/[^\d,.\-]/g, '');
    if (!s) return NaN;
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > -1 && lastDot > -1) {
      // o último separador é o decimal
      if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (lastComma > -1) {
      const parts = s.split(',');
      // "1,234,567" (milhar) vs "5,5680" (decimal)
      s = parts.length > 2 ? parts.join('') : s.replace(',', '.');
    } else if (lastDot > -1 && s.split('.').length > 2) {
      s = s.replace(/\./g, '');
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : NaN;
  };

  KDP.fmtBRL = function (value, decimals = 2) {
    const n = Number.isFinite(value) ? value : 0;
    return n.toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  };

  KDP.fmtInt = function (value) {
    const n = Number.isFinite(value) ? Math.round(value) : 0;
    return n.toLocaleString('pt-BR');
  };

  KDP.fmtDec = function (value, decimals = 1) {
    const n = Number.isFinite(value) ? value : 0;
    return n.toLocaleString('pt-BR', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  };

  KDP.fmtPct = function (ratio, decimals = 1) {
    const n = Number.isFinite(ratio) ? ratio * 100 : 0;
    return n.toLocaleString('pt-BR', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }) + '%';
  };

  KDP.formatMonthLabel = function (monthKey) {
    // monthKey: "YYYY-MM"
    const [y, m] = monthKey.split('-').map(Number);
    if (!y || !m) return monthKey;
    const name = KDP.MONTH_NAMES_PT[m - 1] || '';
    return name.charAt(0).toUpperCase() + name.slice(1) + ' ' + y;
  };

  KDP.formatDateBR = function (isoDate) {
    if (!isoDate || isoDate.length < 10) return isoDate || '—';
    const [y, m, d] = isoDate.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  };

  KDP.formatShortDay = function (isoDate) {
    if (!isoDate || isoDate.length < 10) return isoDate || '';
    const [, m, d] = isoDate.slice(0, 10).split('-');
    return `${d} ${KDP.MONTH_SHORT_PT[Number(m) - 1] || m}`;
  };

  KDP.daysInMonth = function (monthKey) {
    const [y, m] = monthKey.split('-').map(Number);
    return new Date(y, m, 0).getDate();
  };

  KDP.getShopMeta = function (shop) {
    return KDP.MARKETPLACE_META[shop] || {
      label: shop || 'Outros',
      short: (shop || 'OUT').replace('Amazon.', '').toUpperCase().slice(0, 4),
      currency: 'USD',
      color: '#94a3b8',
    };
  };
})(window);
