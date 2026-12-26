(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  // ═══════════════════════════════════════════════════
  // Simples Nacional: empresa, CNAEs, Fator R, DAS estimado e pró-labore.
  //
  // Regras usadas (LC 123/2006, Resolução CGSN 140/2018 e CGSN 190/2026):
  //  • Base do Simples = RECEITA BRUTA (o faturado), não o lucro e não o valor
  //    depois da retenção de 30% dos EUA. A retenção é um custo, não reduz a receita.
  //  • Cada CNAE tem a sua regra: anexo fixo (III, I, IV) ou Fator R (III se a
  //    folha de 12 meses ≥ 28% da receita de 12 meses; V se abaixo). A faixa é
  //    sempre achada pelo RBT12 TOTAL da empresa.
  //  • Até a competência 12/2026: RBT12 e folha = 12 meses anteriores ao mês.
  //    Início de atividade: 1º mês = mês × 12; do 2º ao 12º = média × 12.
  //  • A partir de 01/2027 (CGSN 190/2026): janela de M−13 a M−2 (o mês anterior
  //    fica de fora). Empresa nova: no 1º e 2º mês, 1ª faixa e Fator R = 28%;
  //    do 3º ao 14º mês, média dos meses disponíveis × 12.
  //  • Alíquota efetiva = (RBT12 × alíquota nominal − parcela a deduzir) ÷ RBT12.
  //  • Exportação de serviço não paga PIS, COFINS nem ISS: tira essas fatias.
  //  • Pró-labore: INSS de 11% retido do sócio, até o teto. A parte patronal (CPP)
  //    está dentro do DAS nos Anexos I, II, III e V; no Anexo IV é paga à parte (20%).
  //  • IRRF 2026 (Lei 15.270/2025): isento até R$ 5.000; redução parcial até R$ 7.350.
  // Tudo aqui é estimativa para planejamento. Quem fecha o DAS é a contabilidade.
  // ═══════════════════════════════════════════════════

  // [limite RBT12, alíquota nominal, parcela a deduzir, repartição em % do DAS]
  const ANNEX = {
    I: [
      [180000, 0.04, 0, { irpj: 5.5, cofins: 12.74, pis: 2.76, iss: 34 }],
      [360000, 0.073, 5940, { irpj: 5.5, cofins: 12.74, pis: 2.76, iss: 34 }],
      [720000, 0.095, 13860, { irpj: 5.5, cofins: 12.74, pis: 2.76, iss: 33.5 }],
      [1800000, 0.107, 22500, { irpj: 5.5, cofins: 12.74, pis: 2.76, iss: 33.5 }],
      [3600000, 0.143, 87300, { irpj: 5.5, cofins: 12.74, pis: 2.76, iss: 33.5 }],
      [4800000, 0.19, 378000, { irpj: 13.5, cofins: 28.27, pis: 6.13, iss: 0 }],
    ],
    III: [
      [180000, 0.06, 0, { irpj: 4, cofins: 12.82, pis: 2.78, iss: 33.5 }],
      [360000, 0.112, 9360, { irpj: 4, cofins: 14.05, pis: 3.05, iss: 32 }],
      [720000, 0.135, 17640, { irpj: 4, cofins: 13.64, pis: 2.96, iss: 32.5 }],
      [1800000, 0.16, 35640, { irpj: 4, cofins: 13.64, pis: 2.96, iss: 32.5 }],
      [3600000, 0.21, 125640, { irpj: 4, cofins: 12.82, pis: 2.78, iss: 33.5 }],
      [4800000, 0.33, 648000, { irpj: 35, cofins: 16.03, pis: 3.47, iss: 0 }],
    ],
    IV: [
      [180000, 0.045, 0, { irpj: 18.8, cofins: 17.67, pis: 3.83, iss: 44.5 }],
      [360000, 0.09, 8100, { irpj: 19.8, cofins: 20.55, pis: 4.45, iss: 40 }],
      [720000, 0.102, 12420, { irpj: 20.8, cofins: 19.73, pis: 4.27, iss: 40 }],
      [1800000, 0.14, 39780, { irpj: 17.8, cofins: 18.9, pis: 4.1, iss: 40 }],
      [3600000, 0.22, 183780, { irpj: 18.8, cofins: 18.08, pis: 3.92, iss: 40 }],
      [4800000, 0.33, 828000, { irpj: 53.5, cofins: 20.55, pis: 4.45, iss: 0 }],
    ],
    V: [
      [180000, 0.155, 0, { irpj: 25, cofins: 14.1, pis: 3.05, iss: 14 }],
      [360000, 0.18, 4500, { irpj: 23, cofins: 14.1, pis: 3.05, iss: 17 }],
      [720000, 0.195, 9900, { irpj: 24, cofins: 14.92, pis: 3.23, iss: 19 }],
      [1800000, 0.205, 17100, { irpj: 21, cofins: 15.74, pis: 3.41, iss: 21 }],
      [3600000, 0.23, 62100, { irpj: 23, cofins: 14.1, pis: 3.05, iss: 23.5 }],
      [4800000, 0.305, 540000, { irpj: 35, cofins: 16.44, pis: 3.56, iss: 0 }],
    ],
  };
  KDP.SIMPLES_ANNEX = ANNEX;

  // Regras: 'fatorR' (III ou V), ou anexo fixo.
  const RULE_LABEL = {
    fatorR: 'Fator R (III ou V)',
    III: 'Anexo III fixo',
    I: 'Anexo I (comércio)',
    IV: 'Anexo IV (CPP fora do DAS)',
    V: 'Anexo V fixo',
  };
  KDP.CNAE_RULE_LABEL = RULE_LABEL;

  /**
   * CNAEs mais comuns para quem escreve, publica e produz conteúdo.
   * Fonte: consultas de enquadramento (Res. CGSN 140/2018, Anexo VI) feitas em 12/2026.
   * Sempre confirme o enquadramento com a contabilidade.
   */
  KDP.CNAE_CATALOG = {
    '9002-7/01': { desc: 'Atividades de artistas plásticos, jornalistas independentes e escritores', rule: 'fatorR', note: 'Atividade intelectual: Anexo III só com Fator R ≥ 28%; abaixo disso, Anexo V (15,5%).' },
    '7319-0/02': { desc: 'Promoção de vendas', rule: 'III', note: 'Anexo III direto, sem Fator R.' },
    '5811-5/00': { desc: 'Edição de livros', rule: 'fatorR', note: 'Consultas indicam Fator R (III ou V). Venda de livro físico pode ir para o Anexo I. Confirme.' },
    '5911-1/99': { desc: 'Produção cinematográfica, de vídeos e de programas de televisão n.e.a.', rule: 'III', note: 'Anexo III direto, sem Fator R.' },
    '7319-0/99': { desc: 'Outras atividades de publicidade não especificadas anteriormente', rule: 'III', note: 'Anexo III direto, sem Fator R. É o CNAE indicado pela contabilidade (6%).' },
    '7490-1/04': { desc: 'Intermediação e agenciamento de serviços e negócios em geral, exceto imobiliários', rule: 'fatorR', note: 'Fator R (III ou V). Usado para comissões de afiliado.' },
    '7311-4/00': { desc: 'Agências de publicidade', rule: 'fatorR', note: 'Publicidade: Fator R (III ou V).' },
    '7319-0/03': { desc: 'Marketing direto', rule: 'fatorR', note: 'Confirme com a contabilidade.' },
    '6319-4/00': { desc: 'Portais, provedores de conteúdo e outros serviços de informação na internet', rule: 'fatorR', note: 'Fator R (III ou V).' },
    '8599-6/04': { desc: 'Treinamento em desenvolvimento profissional e gerencial', rule: 'III', note: 'Anexo III direto.' },
    '8599-6/99': { desc: 'Outras atividades de ensino não especificadas anteriormente', rule: 'III', note: 'Anexo III direto.' },
    '7410-2/03': { desc: 'Design de produto', rule: 'fatorR', note: 'Design: Fator R (III ou V).' },
    '4761-0/01': { desc: 'Comércio varejista de livros', rule: 'I', note: 'Revenda de mercadoria: Anexo I.' },
  };

  /** Dados da empresa (cartão CNPJ e termo de opção pelo Simples, ambos de 17/12/2026). */
  KDP.defaultCompany = function () {
    return {
      name: 'VITULA CONTEUDO CRIATIVO LTDA',
      fantasia: 'VITULA',
      cnpj: '70.720.792/0001-54',
      opened: '2026-12-17',
      simplesSince: '2026-12-17',
      porte: 'ME',
      natureza: '206-2 · Sociedade Empresária Limitada',
      city: 'Porto Alegre',
      uf: 'RS',
      accountant: 'Contajá',
    };
  };

  /** CNAEs do cartão CNPJ. Receita padrão no 7319-0/99, como orientou a contabilidade. */
  KDP.defaultCnaes = function () {
    const mk = (code, main, share) => {
      const c = KDP.CNAE_CATALOG[code];
      return { code, desc: c.desc, rule: c.rule, main: !!main, share };
    };
    return [
      mk('9002-7/01', true, 0),
      mk('7319-0/02', false, 0),
      mk('5811-5/00', false, 0),
      mk('5911-1/99', false, 0),
      mk('7319-0/99', false, 1),
      mk('7490-1/04', false, 0),
    ];
  };

  const IRRF_TABLE = [ // base mensal (2026), alíquota, dedução
    [2428.8, 0, 0],
    [2826.65, 0.075, 182.16],
    [3751.05, 0.15, 394.16],
    [4664.68, 0.225, 675.49],
    [Infinity, 0.275, 908.73],
  ];
  const IRRF_SIMPLIFIED = 607.2;
  const IRRF_DEPENDENT = 189.59;

  KDP.defaultReserve = function () {
    return {
      months: 3,          // meses de custo fixo (despesas fixas + pró-labore) guardados
      revenuePct: 0.10,   // colchão sobre a receita líquida do mês
      profitBase: 'presuncao', // 'presuncao' (sem escrituração completa) | 'contabil'
      cashBalance: null,  // saldo atual das contas PJ (opcional)
      cashDate: null,
    };
  };

  KDP.defaultFiscal = function () {
    return {
      enabled: true,
      startMonth: '2026-12',
      mode: 'fatorR',          // legado (antes dos CNAEs)
      v: 2,
      regime: 'caixa',         // caixa: o que a Amazon paga no fim do mês M (royalties de M−2) conta em M | competencia
      revenueBase: 'gross',    // base do Simples: 'gross' (royalties antes da retenção dos EUA) | 'received' (valor que caiu na conta)
      received: {},            // valor recebido de fato na conta PJ por mês (sobrepõe a estimativa)
      target: 0.30,            // folga sobre os 28%
      exportShare: 0,          // fração da receita tratada como exportação (0–1)
      minWage: 1621,
      inssCeiling: 8475.55,
      inssRate: 0.11,
      dependents: 0,
      prolaboreMode: 'auto',   // auto | minWage | fatorR | fixed
      prolaboreFixed: 1621,
      rules2027: true,
      paid: {},                // pró-labore efetivamente pago por mês (sobrepõe a sugestão)
      distributed: {},         // lucro distribuído por mês
      company: KDP.defaultCompany(),
      cnaes: KDP.defaultCnaes(),
      reserve: KDP.defaultReserve(),
    };
  };

  const RULES = ['fatorR', 'III', 'I', 'IV', 'V'];
  function cleanMonthMap(obj) {
    const out = {};
    if (obj && typeof obj === 'object') {
      for (const [k, v] of Object.entries(obj)) if (/^\d{4}-\d{2}$/.test(k) && Number.isFinite(v) && v >= 0) out[k] = v;
    }
    return out;
  }

  KDP.normalizeFiscal = function (raw) {
    const d = KDP.defaultFiscal();
    const r = raw && typeof raw === 'object' ? raw : {};
    const num = (v, def, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? v : def);

    const company = Object.assign({}, d.company);
    if (r.company && typeof r.company === 'object') {
      for (const k of Object.keys(company)) if (typeof r.company[k] === 'string') company[k] = r.company[k].slice(0, 160);
    }

    let cnaes = d.cnaes;
    if (Array.isArray(r.cnaes) && r.cnaes.length) {
      cnaes = r.cnaes
        .filter((c) => c && /^\d{4}-\d\/\d{2}$/.test(String(c.code || '')))
        .map((c) => ({
          code: c.code,
          desc: String(c.desc || (KDP.CNAE_CATALOG[c.code] || {}).desc || '').slice(0, 160),
          rule: RULES.includes(c.rule) ? c.rule : ((KDP.CNAE_CATALOG[c.code] || {}).rule || 'fatorR'),
          main: !!c.main,
          share: num(c.share, 0, 0, 1),
        }));
      if (!cnaes.length) cnaes = d.cnaes;
    }

    const res = Object.assign({}, d.reserve);
    if (r.reserve && typeof r.reserve === 'object') {
      res.months = num(r.reserve.months, res.months, 0, 24);
      res.revenuePct = num(r.reserve.revenuePct, res.revenuePct, 0, 1);
      res.profitBase = r.reserve.profitBase === 'contabil' ? 'contabil' : 'presuncao';
      res.cashBalance = Number.isFinite(r.reserve.cashBalance) ? r.reserve.cashBalance : null;
      res.cashDate = typeof r.reserve.cashDate === 'string' ? r.reserve.cashDate.slice(0, 10) : null;
    }

    return {
      enabled: r.enabled !== false,
      startMonth: /^\d{4}-\d{2}$/.test(r.startMonth) ? r.startMonth : d.startMonth,
      mode: ['fatorR', 'III', 'V'].includes(r.mode) ? r.mode : d.mode,
      v: 2,
      // v2: a contabilidade conta o recebido no mês do recebimento → caixa passa a ser o padrão
      regime: r.v === 2 ? (r.regime === 'competencia' ? 'competencia' : 'caixa') : 'caixa',
      revenueBase: r.revenueBase === 'received' ? 'received' : 'gross',
      received: cleanMonthMap(r.received),
      target: num(r.target, d.target, 0.28, 0.6),
      exportShare: num(r.exportShare, d.exportShare, 0, 1),
      minWage: num(r.minWage, d.minWage, 0, 100000),
      inssCeiling: num(r.inssCeiling, d.inssCeiling, 0, 1000000),
      inssRate: num(r.inssRate, d.inssRate, 0, 0.5),
      dependents: num(r.dependents, 0, 0, 20),
      prolaboreMode: ['auto', 'minWage', 'fatorR', 'fixed'].includes(r.prolaboreMode) ? r.prolaboreMode : d.prolaboreMode,
      prolaboreFixed: num(r.prolaboreFixed, d.prolaboreFixed, 0, 1000000),
      rules2027: r.rules2027 !== false,
      paid: cleanMonthMap(r.paid),
      distributed: cleanMonthMap(r.distributed),
      company,
      cnaes,
      reserve: res,
    };
  };

  function todayMonth() {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`;
  }
  function monthIndex(ym) {
    const [y, m] = String(ym).split('-').map(Number);
    return y * 12 + (m - 1);
  }
  function monthFromIndex(i) {
    return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
  }
  KDP.monthIndex = monthIndex;
  KDP.monthFromIndex = monthFromIndex;

  /** Alíquota efetiva do Simples para um anexo e RBT12 (null = 1ª faixa). */
  KDP.simplesRate = function (annex, rbt12, exportShare) {
    const table = ANNEX[annex] || ANNEX.III;
    const firstBand = rbt12 == null;
    const base = firstBand ? 0 : Math.max(rbt12, 0);
    let idx = table.findIndex((b) => base <= b[0]);
    if (idx === -1) idx = table.length - 1;
    const [, nominal, deduct, split] = table[idx];
    const eff = base > 0 ? Math.max(0, (base * nominal - deduct) / base) : nominal;
    const exportCut = (split.pis + split.cofins + split.iss) / 100;
    const share = Math.min(Math.max(exportShare || 0, 0), 1);
    const effFinal = eff * (1 - share * exportCut);
    // IRPJ dentro do DAS (para o limite de lucro isento sem escrituração)
    const irpjShare = (split.irpj / 100) / Math.max(1e-9, 1 - share * exportCut);
    return { band: idx + 1, nominal, deduct, eff: effFinal, effFull: eff, irpjShare, nextLimit: table[idx][0] };
  };

  /** IRRF mensal estimado sobre o pró-labore (tabela 2026 + redução da Lei 15.270/2025). */
  KDP.irrfProlabore = function (gross, inss, dependents) {
    if (!(gross > 0)) return 0;
    const legal = (inss || 0) + (dependents || 0) * IRRF_DEPENDENT;
    const base = Math.max(0, gross - Math.max(legal, IRRF_SIMPLIFIED));
    const row = IRRF_TABLE.find((r) => base <= r[0]);
    let tax = Math.max(0, base * row[1] - row[2]);
    if (gross <= 5000) tax = 0;
    else if (gross <= 7350) tax = Math.max(0, tax - Math.max(0, 978.62 - 0.133145 * gross));
    return Math.round(tax * 100) / 100;
  };

  /** Custo completo de um pró-labore. cppRate = 0,20 só quando há receita no Anexo IV. */
  KDP.prolaboreCosts = function (gross, cfg, cppRate) {
    const c = KDP.normalizeFiscal(cfg);
    const g = Math.max(0, gross || 0);
    const inss = Math.round(Math.min(g, c.inssCeiling) * c.inssRate * 100) / 100;
    const irrf = KDP.irrfProlabore(g, inss, c.dependents);
    const cpp = g * (cppRate || 0);
    return { gross: g, inss, irrf, cpp, net: g - inss - irrf, companyCost: g + cpp, govTotal: inss + irrf + cpp };
  };

  /** CNAEs com receita (participação normalizada para somar 100%). */
  KDP.activeCnaes = function (cfg) {
    const list = (cfg.cnaes || []).filter((c) => c.share > 0);
    const total = list.reduce((s, c) => s + c.share, 0);
    if (!list.length || total <= 0) {
      const main = (cfg.cnaes || []).find((c) => c.main) || (cfg.cnaes || [])[0];
      return main ? [Object.assign({}, main, { weight: 1 })] : [{ code: '—', desc: '', rule: cfg.mode === 'fatorR' ? 'fatorR' : cfg.mode, weight: 1 }];
    }
    return list.map((c) => Object.assign({}, c, { weight: c.share / total }));
  };

  /** DAS de um mês para uma divisão de CNAEs. */
  function dasForMonth(cnaes, revenue, rbt12, ratio, exportShare, forceFatorRAnnex) {
    const parts = cnaes.map((c) => {
      let annex = c.rule;
      if (c.rule === 'fatorR') annex = forceFatorRAnnex || (ratio == null || ratio >= 0.28 ? 'III' : 'V');
      const rate = KDP.simplesRate(annex, rbt12, exportShare);
      const rev = revenue * c.weight;
      const das = rev * rate.eff;
      return { code: c.code, rule: c.rule, annex, weight: c.weight, revenue: rev, rate: rate.eff, band: rate.band, das, irpj: das * rate.irpjShare };
    });
    const das = parts.reduce((s, p) => s + p.das, 0);
    const irpj = parts.reduce((s, p) => s + p.irpj, 0);
    const annexes = [...new Set(parts.map((p) => p.annex))];
    const hasIV = parts.some((p) => p.annex === 'IV');
    return { parts, das, irpj, annexes, hasIV, rate: revenue > 0 ? das / revenue : (parts[0] ? parts[0].rate : 0), band: parts[0] ? parts[0].band : 1 };
  }

  /**
   * Receita bruta (base do Simples) por mês de apuração.
   * Mês em aberto: projeta o mês inteiro pelo ritmo atual.
   */
  function grossByMonth(analysis) {
    const out = {};
    const hist = (analysis && analysis.monthlyHistory) || [];
    const proj = analysis && analysis.projection;
    const sel = analysis && analysis.selectedMonth;
    for (const h of hist) {
      let v = h.grossBrl || 0;
      let projected = false;
      if (h.isPartial && !h.isClosed) {
        if (h.month === sel && proj && proj.isPartial && Number.isFinite(proj.baseGross)) {
          v = proj.baseGross; projected = true;
        } else if (h.activeDays > 0 && h.activeDays < h.totalDaysInMonth) {
          v = (v / h.activeDays) * h.totalDaysInMonth; projected = true;
        }
      }
      out[h.month] = { gross: v, projected, net: h.totalBrl || 0, grossRealized: h.grossBrl || 0 };
    }
    return out;
  }

  /**
   * Calcula mês a mês: RBT12, Fator R, anexo de cada CNAE, DAS, pró-labore sugerido,
   * INSS, IRRF e custo total, e o comparativo com o pró-labore mínimo.
   */
  KDP.computeFiscal = function (analysis, rawCfg) {
    const cfg = KDP.normalizeFiscal(rawCfg);
    const cnaes = KDP.activeCnaes(cfg);
    const needsFatorR = cnaes.some((c) => c.rule === 'fatorR');
    const g = grossByMonth(analysis);
    const shift = cfg.regime === 'caixa' ? 2 : 0;
    const startIdx = monthIndex(cfg.startMonth);
    const dataIdx = Object.keys(g).map(monthIndex);
    if (!dataIdx.length) return { cfg, cnaes, needsFatorR, rows: [] };
    const lastIdx = Math.max(...dataIdx) + shift;
    if (lastIdx < startIdx) return { cfg, cnaes, needsFatorR, rows: [] };

    // Receita do mês i. Em caixa, é o pagamento da Amazon no fim do mês i (royalties de i−2):
    // o que cai na conta PJ a partir da abertura conta para a empresa, mesmo que a venda seja anterior.
    const revenueAt = (i) => {
      const src = i - shift;
      const srcMonth = monthFromIndex(src);
      if (!shift && src < startIdx) return { gross: 0, net: 0, base: 0, projected: false, missing: false, srcMonth, receivedSet: false };
      const x = g[srcMonth];
      const recMonth = monthFromIndex(i);
      const receivedSet = Object.prototype.hasOwnProperty.call(cfg.received, recMonth);
      let gross = x ? x.gross : 0;
      let net = x ? x.net : 0;
      if (x && x.projected && x.grossRealized > 0) net = x.net * (x.gross / x.grossRealized);
      if (receivedSet) {
        const ratio = x && net > 0 ? gross / net : 1; // bruto ÷ líquido do mês de origem (retenção EUA)
        net = cfg.received[recMonth];
        gross = net * ratio;
      }
      const base = cfg.revenueBase === 'received' ? net : gross;
      return { gross, net, base, projected: !!(x && x.projected) && !receivedSet, missing: !x && !receivedSet, srcMonth, receivedSet };
    };

    const usesFatorRTarget = cfg.prolaboreMode === 'fatorR' || (cfg.prolaboreMode === 'auto' && needsFatorR);
    const rows = [];
    const R = []; const P = [];
    const sum = (arr, a, b) => { let s = 0; for (let j = Math.max(0, a); j <= b && j < arr.length; j++) s += arr[j]; return s; };

    for (let i = startIdx; i <= lastIdx; i++) {
      const k = i - startIdx; // meses desde o início da empresa
      const month = monthFromIndex(i);
      const rev = revenueAt(i);
      const Rm = rev.base;

      // Pró-labore que mantém a folha dos últimos 12 meses (incluindo este) em `x` da receita
      const winR = sum(R, k - 11, k - 1) + Rm;
      const winP = sum(P, k - 11, k - 1);
      const forRatio = (x) => Math.max(cfg.minWage, Math.ceil((x * winR - winP) / 10) * 10);
      const minForFatorR = forRatio(0.28);
      let suggested = cfg.minWage;
      if (cfg.prolaboreMode === 'fixed') suggested = Math.max(cfg.minWage, cfg.prolaboreFixed);
      else if (usesFatorRTarget) suggested = forRatio(cfg.target);
      const paidSet = Object.prototype.hasOwnProperty.call(cfg.paid, month);
      const prolabore = paidSet ? cfg.paid[month] : suggested;

      // RBT12 e folha de 12 meses
      const use2027 = cfg.rules2027 && month >= '2027-01';
      let rbt12, ratio, window, ruleNote;
      if (!use2027) {
        if (k === 0) {
          rbt12 = Rm * 12; ratio = Rm > 0 ? prolabore / Rm : null;
          window = [month]; ruleNote = '1º mês: receita do mês × 12';
        } else if (k < 12) {
          const sR = sum(R, 0, k - 1); const sP = sum(P, 0, k - 1);
          rbt12 = (sR / k) * 12; ratio = sR > 0 ? sP / sR : null;
          window = [monthFromIndex(startIdx), monthFromIndex(i - 1)]; ruleNote = `início: média de ${k} mês(es) × 12`;
        } else {
          const sR = sum(R, k - 12, k - 1); const sP = sum(P, k - 12, k - 1);
          rbt12 = sR; ratio = sR > 0 ? sP / sR : null;
          window = [monthFromIndex(i - 12), monthFromIndex(i - 1)]; ruleNote = '12 meses anteriores';
        }
      } else {
        const a = k - 13; const b = k - 2; // janela M−13 a M−2 (índices desde o início)
        if (k <= 1) {
          rbt12 = null; ratio = 0.28;
          window = []; ruleNote = `${k + 1}º mês de atividade: 1ª faixa e Fator R de 28% (regra 2027)`;
        } else {
          const from = Math.max(0, a); const n = b - from + 1;
          const sR = sum(R, from, b); const sP = sum(P, from, b);
          rbt12 = k < 14 ? (sR / n) * 12 : sR;
          ratio = sR > 0 ? sP / sR : null;
          window = [monthFromIndex(startIdx + from), monthFromIndex(startIdx + b)];
          ruleNote = k < 14 ? `regra 2027: média de ${n} mês(es) (M−13 a M−2) × 12` : 'regra 2027: M−13 a M−2';
        }
      }

      const d = dasForMonth(cnaes, Rm, rbt12, needsFatorR ? ratio : null, cfg.exportShare);
      const costs = KDP.prolaboreCosts(prolabore, cfg, d.hasIV ? 0.2 : 0);
      const burden = d.das + costs.inss + costs.irrf + costs.cpp;

      // Comparativo: pró-labore mínimo (com Fator R ruim, os CNAEs de Fator R vão para o V)
      const alt = dasForMonth(cnaes, Rm, rbt12, null, cfg.exportShare, needsFatorR ? 'V' : null);
      const altCosts = KDP.prolaboreCosts(cfg.minWage, cfg, alt.hasIV ? 0.2 : 0);
      const burdenMin = alt.das + altCosts.inss + altCosts.irrf + altCosts.cpp;

      const rate0 = KDP.simplesRate('III', rbt12, 0);
      rows.push({
        month, k, revenue: Rm, grossRev: rev.gross, netRev: rev.net, srcMonth: rev.srcMonth, receivedSet: rev.receivedSet,
        future: i > monthIndex(todayMonth()), projected: rev.projected, missing: rev.missing,
        rbt12, fatorR: ratio, needsFatorR, use2027, window, ruleNote,
        parts: d.parts, annexes: d.annexes, annex: d.annexes.join(' + '), band: d.band, rate: d.rate,
        das: d.das, irpjInDas: d.irpj,
        suggested, minForFatorR, prolabore, paidSet,
        inss: costs.inss, irrf: costs.irrf, cpp: costs.cpp, prolaboreNet: costs.net, prolaboreCost: costs.companyCost,
        burden, burdenPct: Rm > 0 ? burden / Rm : 0,
        burdenMin, savings: burdenMin - burden,
        nextBandAt: rbt12 != null ? rate0.nextLimit : null,
        distributed: cfg.distributed[month] || 0,
      });
      R.push(Rm); P.push(prolabore);
    }
    return { cfg, cnaes, needsFatorR, rows };
  };

  /** Cenários de pró-labore para o mês (em regime: mantido por 12 meses). */
  KDP.prolaboreScenarios = function (row, fiscal) {
    if (!row) return [];
    const cfg = fiscal.cfg;
    const list = [
      { key: 'min', label: 'Salário mínimo', value: cfg.minWage },
    ];
    if (fiscal.needsFatorR && row.revenue > 0) {
      list.push({ key: 'fr28', label: 'Mínimo para Fator R (28%)', value: Math.max(cfg.minWage, Math.ceil((0.28 * row.revenue) / 10) * 10) });
      list.push({ key: 'target', label: `Meta da folha (${KDP.fmtDec(cfg.target * 100, 0)}%)`, value: Math.max(cfg.minWage, Math.ceil((cfg.target * row.revenue) / 10) * 10) });
    }
    list.push({ key: 'irfree', label: 'Teto da isenção do IR', value: 5000 });
    list.push({ key: 'current', label: row.paidSet ? 'Lançado no mês' : 'Sugerido no mês', value: row.prolabore });
    const seen = new Set();
    return list.filter((s) => { const k = Math.round(s.value); if (seen.has(k) && s.key !== 'current') return false; seen.add(k); return true; })
      .map((s) => {
        const ratio = row.revenue > 0 ? s.value / row.revenue : null;
        const d = dasForMonth(fiscal.cnaes, row.revenue, row.rbt12, fiscal.needsFatorR ? ratio : null, cfg.exportShare);
        const c = KDP.prolaboreCosts(s.value, cfg, d.hasIV ? 0.2 : 0);
        const total = d.das + c.inss + c.irrf + c.cpp;
        return Object.assign({}, s, c, { ratio, annex: d.annexes.join(' + '), das: d.das, total, totalPct: row.revenue > 0 ? total / row.revenue : 0 });
      });
  };

  // ───────────────────────── UI ─────────────────────────

  function esc(str) {
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const money = (v) => KDP.fmtBRL(v);
  const pct = (v, d = 1) => (v == null || !Number.isFinite(v) ? '—' : `${KDP.fmtDec(v * 100, d)}%`);
  const dec = (v) => KDP.fmtDec(v, 2);
  const annexPill = (a) => `<span class="pill ${a === 'V' || a === 'IV' ? 'pill-danger' : 'pill-kenp'}">${esc(a)}</span>`;

  KDP.renderFiscalPanel = function (ctx) {
    const root = ctx.root;
    if (!root) return;
    const fiscal = KDP.computeFiscal(ctx.analysis, ctx.fiscal);
    const cfg = fiscal.cfg;
    const rows = fiscal.rows;
    const sel = rows.find((r) => r.month === ctx.selectedMonth) || rows[rows.length - 1] || null;
    const scen = KDP.prolaboreScenarios(sel, fiscal);
    const modeText = {
      auto: fiscal.needsFatorR ? 'automático: meta do Fator R (há receita em CNAE com Fator R)' : 'automático: salário mínimo (nenhum CNAE com receita exige Fator R)',
      minWage: 'sempre o salário mínimo', fatorR: 'sempre a meta do Fator R', fixed: `valor fixo de ${money(Math.max(cfg.minWage, cfg.prolaboreFixed))}`,
    }[cfg.prolaboreMode];

    const frCard = sel ? (fiscal.needsFatorR
      ? `<div class="mini-stat"><small>Fator R</small><strong class="tabular ${sel.fatorR != null && sel.fatorR < 0.28 ? 'neg' : ''}">${pct(sel.fatorR)}</strong>
          <div class="curr-tags">${esc(sel.ruleNote)}</div></div>`
      : `<div class="mini-stat"><small>Fator R</small><strong>Não exigido</strong>
          <div class="curr-tags">Os CNAEs com receita são de anexo fixo</div></div>`) : '';

    const cards = sel ? `
      <div class="mini-stats fiscal-stats">
        <div class="mini-stat"><small>${cfg.revenueBase === 'received' ? 'Valor recebido' : 'Receita bruta'} (base do Simples)${sel.projected ? ' · projeção' : ''}</small><strong class="tabular">${money(sel.revenue)}</strong>
          <div class="curr-tags">${cfg.regime === 'caixa'
            ? `royalties de ${esc(KDP.formatMonthLabel(sel.srcMonth))}, ${sel.receivedSet ? 'recebidos' : sel.future ? 'a receber' : 'pagos'} no fim do mês${sel.receivedSet ? ` · ${money(sel.netRev)} na conta` : ` · ~${money(sel.netRev)} na conta`}`
            : 'royalties gerados no mês'}</div></div>
        <div class="mini-stat"><small>Alíquota efetiva · Anexo ${esc(sel.annex)}</small><strong class="tabular">${pct(sel.rate, 2)}</strong>
          <div class="curr-tags">faixa ${sel.band} · RBT12 ${sel.rbt12 == null ? '1ª faixa' : money(sel.rbt12)}</div></div>
        <div class="mini-stat"><small>DAS estimado</small><strong class="tabular" style="color:var(--danger)">-${money(sel.das)}</strong>
          <div class="curr-tags">vence no dia 20 de ${esc(KDP.formatMonthLabel(monthFromIndex(monthIndex(sel.month) + 1)))}</div></div>
        ${frCard}
        <div class="mini-stat"><small>Pró-labore ${sel.paidSet ? 'lançado' : 'sugerido'}</small><strong class="tabular">${money(sel.prolabore)}</strong>
          <div class="curr-tags">INSS ${money(sel.inss)} · IRRF ${sel.irrf > 0 ? money(sel.irrf) : 'isento'}${sel.cpp ? ' · CPP ' + money(sel.cpp) : ''} · líquido ${money(sel.prolaboreNet)}</div></div>
      </div>` : '<p class="exp-hint">Sem meses a partir do início da empresa com royalties guardados.</p>';

    const scenTable = scen.length ? `
      <h4 class="sub-title">Pró-labore: quanto custa cada opção em ${esc(KDP.formatMonthLabel(sel.month))}</h4>
      <div class="table-wrap">
        <table class="fiscal-table fiscal-scen">
          <thead><tr>
            <th>Opção</th><th class="num">Pró-labore</th><th class="num">INSS 11% (sócio)</th><th class="num">IRRF</th>
            ${scen.some((s) => s.cpp) ? '<th class="num">CPP 20%</th>' : ''}<th class="num">Líquido para você</th><th class="num">Custo p/ empresa</th>
            ${fiscal.needsFatorR ? '<th class="num">Fator R</th>' : ''}<th>Anexo</th><th class="num">DAS</th><th class="num">Impostos + encargos</th>
          </tr></thead>
          <tbody>${scen.map((s) => `
            <tr${s.key === 'current' ? ' class="row-current"' : ''}>
              <td><strong>${esc(s.label)}</strong></td>
              <td class="num tabular">${money(s.gross)}</td>
              <td class="num tabular">${money(s.inss)}</td>
              <td class="num tabular">${s.irrf > 0 ? money(s.irrf) : 'isento'}</td>
              ${scen.some((x) => x.cpp) ? `<td class="num tabular">${money(s.cpp)}</td>` : ''}
              <td class="num tabular val-total">${money(s.net)}</td>
              <td class="num tabular">${money(s.companyCost)}</td>
              ${fiscal.needsFatorR ? `<td class="num tabular ${s.ratio != null && s.ratio < 0.28 ? 'neg' : ''}">${pct(s.ratio)}</td>` : ''}
              <td>${s.annex.split(' + ').map(annexPill).join(' ')}</td>
              <td class="num tabular">${money(s.das)}</td>
              <td class="num tabular">${money(s.total)} <span class="curr-tags">${pct(s.totalPct, 1)}</span></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <p class="exp-hint block">“Impostos + encargos” = DAS + INSS + IRRF${scen.some((s) => s.cpp) ? ' + CPP' : ''}, como se o valor fosse mantido por 12 meses.
        ${fiscal.needsFatorR ? 'Com Fator R, o pró-labore maior pode sair mais barato porque tira os CNAEs do Anexo V.' : 'Como nenhum CNAE com receita depende do Fator R, pró-labore maior só aumenta INSS e IR: o salário mínimo é o mais barato.'}</p>` : '';

    root.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Simples Nacional e pró-labore — ${esc(KDP.formatMonthLabel(sel ? sel.month : ctx.selectedMonth))}</h3>
            <p class="panel-subtitle">Pró-labore ${esc(modeText)} · ${cfg.regime === 'caixa' ? 'regime de caixa' : 'regime de competência'}${cfg.rules2027 ? ' · janelas de 2027 (CGSN 190/2026)' : ''}</p>
          </div>
        </div>
        ${cards}
        ${scenTable}

        <div class="fiscal-config">
          <label class="exp-field"><span>Pró-labore</span>
            <select class="select" id="fsPlMode">
              <option value="auto" ${cfg.prolaboreMode === 'auto' ? 'selected' : ''}>Automático (pelos CNAEs)</option>
              <option value="minWage" ${cfg.prolaboreMode === 'minWage' ? 'selected' : ''}>Sempre salário mínimo</option>
              <option value="fatorR" ${cfg.prolaboreMode === 'fatorR' ? 'selected' : ''}>Sempre meta do Fator R</option>
              <option value="fixed" ${cfg.prolaboreMode === 'fixed' ? 'selected' : ''}>Valor fixo</option>
            </select></label>
          ${cfg.prolaboreMode === 'fixed' ? `<label class="exp-field"><span>Valor fixo (R$)</span><input class="input tabular" id="fsPlFixed" inputmode="decimal" value="${dec(cfg.prolaboreFixed)}" /></label>` : ''}
          ${cfg.prolaboreMode === 'fatorR' || (cfg.prolaboreMode === 'auto' && fiscal.needsFatorR) ? `<label class="exp-field"><span>Meta da folha (%)</span><input class="input tabular" id="fsTarget" inputmode="decimal" value="${dec(cfg.target * 100)}" /></label>` : ''}
          <label class="exp-field"><span>Dependentes no IR</span><input class="input tabular" id="fsDeps" inputmode="numeric" value="${cfg.dependents}" /></label>
          <label class="exp-field"><span>Empresa desde (1º mês de DAS)</span><input type="month" class="input" id="fsStart" value="${esc(cfg.startMonth)}" /></label>
          <label class="exp-field"><span>Regime</span>
            <select class="select" id="fsRegime">
              <option value="caixa" ${cfg.regime === 'caixa' ? 'selected' : ''}>Caixa: conta no mês em que a Amazon paga</option>
              <option value="competencia" ${cfg.regime === 'competencia' ? 'selected' : ''}>Competência (mês da venda)</option>
            </select></label>
          <label class="exp-field"><span>Base do Simples</span>
            <select class="select" id="fsBase">
              <option value="gross" ${cfg.revenueBase === 'gross' ? 'selected' : ''}>Royalties brutos (antes dos 30% dos EUA)</option>
              <option value="received" ${cfg.revenueBase === 'received' ? 'selected' : ''}>Valor que caiu na conta</option>
            </select></label>
          <label class="exp-field"><span>Exportação (% da receita)</span><input class="input tabular" id="fsExport" inputmode="decimal" value="${dec(cfg.exportShare * 100)}" /></label>
          <label class="exp-field"><span>Salário mínimo (R$)</span><input class="input tabular" id="fsMinWage" inputmode="decimal" value="${dec(cfg.minWage)}" /></label>
          <label class="exp-field"><span>Teto do INSS (R$)</span><input class="input tabular" id="fsCeiling" inputmode="decimal" value="${dec(cfg.inssCeiling)}" /></label>
          <label class="exp-field exp-check"><span>Janelas de 2027</span><span><input type="checkbox" id="fsRules2027" ${cfg.rules2027 ? 'checked' : ''} /> M−13 a M−2</span></label>
        </div>

        <div class="table-wrap">
          <table class="fiscal-table">
            <thead><tr>
              <th>Mês</th>${cfg.regime === 'caixa' ? '<th class="num">Recebido na conta</th>' : ''}<th class="num">${cfg.revenueBase === 'received' ? 'Base (recebido)' : 'Receita bruta'}</th><th class="num">RBT12</th>${fiscal.needsFatorR ? '<th class="num">Fator R</th>' : ''}<th>Anexo</th>
              <th class="num">Alíquota</th><th class="num">DAS</th><th class="num">Pró-labore sugerido</th><th class="num">Pró-labore pago</th>
              <th class="num">INSS</th><th class="num">IRRF</th><th class="num">Líquido p/ você</th><th class="num">Carga total</th>${fiscal.needsFatorR ? '<th class="num">Economia vs mínimo</th>' : ''}
            </tr></thead>
            <tbody>
              ${rows.slice().reverse().map((r) => `
                <tr${sel && r.month === sel.month ? ' class="row-current"' : ''}>
                  <td><strong>${esc(KDP.formatMonthLabel(r.month))}</strong>${r.future ? ' <span class="curr-tags">a receber</span>' : ''}${r.projected ? ' <span class="curr-tags">projeção</span>' : ''}${r.missing ? ' <span class="curr-tags">sem dados</span>' : ''}${cfg.regime === 'caixa' ? `<div class="curr-tags rule-note">royalties de ${esc(KDP.formatMonthLabel(r.srcMonth))}</div>` : ''}<div class="curr-tags rule-note">${esc(r.ruleNote)}</div></td>
                  ${cfg.regime === 'caixa' ? `<td class="num"><input class="input input-sm tabular fs-paid" data-fs-rec="${r.month}" inputmode="decimal" value="${r.receivedSet ? dec(r.netRev) : ''}" placeholder="${dec(r.netRev)}" aria-label="Valor recebido em ${esc(KDP.formatMonthLabel(r.month))}" /></td>` : ''}
                  <td class="num tabular">${money(r.revenue)}</td>
                  <td class="num tabular">${r.rbt12 == null ? '1ª faixa' : money(r.rbt12)}</td>
                  ${fiscal.needsFatorR ? `<td class="num tabular ${r.fatorR != null && r.fatorR < 0.28 ? 'neg' : ''}">${pct(r.fatorR)}</td>` : ''}
                  <td>${r.annexes.map(annexPill).join(' ')}</td>
                  <td class="num tabular">${pct(r.rate, 2)}</td>
                  <td class="num tabular">${money(r.das)}</td>
                  <td class="num tabular">${money(r.suggested)}</td>
                  <td class="num"><input class="input input-sm tabular fs-paid" data-fs-paid="${r.month}" inputmode="decimal" value="${r.paidSet ? dec(r.prolabore) : ''}" placeholder="${dec(r.suggested)}" aria-label="Pró-labore pago em ${esc(KDP.formatMonthLabel(r.month))}" /></td>
                  <td class="num tabular">${money(r.inss)}</td>
                  <td class="num tabular">${r.irrf > 0 ? money(r.irrf) : '—'}</td>
                  <td class="num tabular">${money(r.prolaboreNet)}</td>
                  <td class="num tabular">${money(r.burden)} <span class="curr-tags">${pct(r.burdenPct, 1)}</span></td>
                  ${fiscal.needsFatorR ? `<td class="num tabular ${r.savings < 0 ? 'neg' : ''}">${money(r.savings)}</td>` : ''}
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <p class="exp-hint block">${cfg.regime === 'caixa' ? '“Recebido na conta”: lance o valor que a Amazon depositou na Cora no fim do mês (o campo mostra a estimativa líquida, depois da retenção dos EUA). O mês do depósito é o mês do imposto. ' : ''}“Pró-labore pago”: deixe vazio para usar o sugerido. Lance o valor real quando pagar; os meses seguintes se ajustam a ele.
          ${fiscal.needsFatorR ? `A sugestão mantém a folha dos últimos 12 meses em ${pct(cfg.target, 0)} da receita bruta (folga sobre os 28%), nunca abaixo do salário mínimo.` : 'Sem CNAE de Fator R com receita, a sugestão é o salário mínimo (o pró-labore não muda o anexo).'}
          ${cfg.rules2027 ? 'Pela regra de 2027, o pró-labore de um mês só entra no Fator R dois meses depois.' : ''}</p>

        <details class="fiscal-details">
          <summary>Como a conta é feita e o que confirmar com a ${esc(cfg.company.accountant || 'contabilidade')}</summary>
          <ul>
            <li><strong>Regime de caixa.</strong> A Amazon paga no fim de cada mês os royalties de dois meses antes (ex.: outubro cai em 29/12). Pela contabilidade, o que cai na conta conta para o mês do depósito: o DAS de dezembro é sobre o pagamento de outubro e vence em 20/01.</li>
            <li><strong>Bruto ou recebido?</strong> O depósito já vem sem os 30% retidos nos EUA. A lei manda tributar a receita bruta (os royalties inteiros); a retenção é imposto pago lá fora. Por padrão o app usa o bruto (estimado a partir do depósito). Se a contabilidade declarar só o valor que caiu na conta, mude “Base do Simples” para “Valor que caiu na conta”.</li>
            <li><strong>CNAE decide o anexo.</strong> CNAEs de anexo fixo (ex.: 7319-0/99, 7319-0/02, 5911-1/99) pagam a tabela do Anexo III direto, sem Fator R. CNAEs intelectuais (ex.: 9002-7/01, 5811-5/00, 7490-1/04) dependem do Fator R: folha de 12 meses ÷ receita de 12 meses ≥ 28% → Anexo III; abaixo → Anexo V (começa em 15,5%). A faixa sai sempre do RBT12 total da empresa.</li>
            <li><strong>Janelas</strong>: até 12/2026, 12 meses anteriores (1º mês: mês × 12). A partir de 01/2027, de M−13 a M−2; nos 2 primeiros meses de atividade, 1ª faixa e Fator R de 28%.</li>
            <li><strong>INSS</strong>: 11% do pró-labore, retido de você e recolhido pela empresa, até o teto (${money(cfg.inssCeiling)}). A parte patronal (CPP) já está dentro do DAS nos Anexos III e V; só no Anexo IV ela é paga à parte (20%).</li>
            <li><strong>IRRF</strong>: pró-labore até R$ 5.000 fica isento em 2026 (Lei 15.270/2025). O IR final sai na sua declaração anual, somando outras rendas.</li>
            <li><strong>Pergunte à contabilidade</strong>: (1) Em qual CNAE os royalties do KDP são faturados? Ajuste a coluna “% da receita” em <em>Empresa e CNAEs</em>. (2) Royalties pagos do exterior entram como exportação (sem PIS, COFINS e ISS)? Se sim, informe o percentual. (3) Regime de caixa ou competência? A Amazon paga cerca de 60 dias depois do mês. (4) Confirme salário mínimo, teto do INSS e tabela do IRRF.</li>
          </ul>
          <p class="exp-hint block">Material de apoio para conversar com a contabilidade. Não é orientação tributária: o DAS oficial sai do PGDAS-D. Tabelas conferidas em 12/2026.</p>
        </details>
      </div>
    `;

    const commit = (patch) => ctx.onChange(KDP.normalizeFiscal(Object.assign(JSON.parse(JSON.stringify(cfg)), patch)));
    const numInput = (id, key, scale, min, max) => {
      const el = root.querySelector(id);
      if (!el) return;
      el.addEventListener('change', () => {
        const v = KDP.parseLocaleNumber(el.value);
        if (!Number.isFinite(v) || v < min || v > max) { el.value = dec(cfg[key] * scale); return; }
        commit({ [key]: v / scale });
      });
    };
    root.querySelector('#fsStart').addEventListener('change', (e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) commit({ startMonth: e.target.value }); });
    root.querySelector('#fsPlMode').addEventListener('change', (e) => commit({ prolaboreMode: e.target.value }));
    root.querySelector('#fsRegime').addEventListener('change', (e) => commit({ regime: e.target.value }));
    root.querySelector('#fsBase').addEventListener('change', (e) => commit({ revenueBase: e.target.value }));
    root.querySelectorAll('[data-fs-rec]').forEach((el) => el.addEventListener('change', () => {
      const received = Object.assign({}, cfg.received);
      const raw = el.value.trim();
      if (!raw) delete received[el.dataset.fsRec];
      else {
        const v = KDP.parseLocaleNumber(raw);
        if (!Number.isFinite(v) || v < 0) { el.value = ''; return; }
        received[el.dataset.fsRec] = Math.round(v * 100) / 100;
      }
      commit({ received });
    }));
    root.querySelector('#fsRules2027').addEventListener('change', (e) => commit({ rules2027: e.target.checked }));
    numInput('#fsTarget', 'target', 100, 28, 60);
    numInput('#fsPlFixed', 'prolaboreFixed', 1, 0, 1000000);
    numInput('#fsExport', 'exportShare', 100, 0, 100);
    numInput('#fsMinWage', 'minWage', 1, 0, 100000);
    numInput('#fsCeiling', 'inssCeiling', 1, 0, 1000000);
    const deps = root.querySelector('#fsDeps');
    deps.addEventListener('change', () => {
      const v = Math.floor(Number(deps.value));
      if (!Number.isFinite(v) || v < 0 || v > 20) { deps.value = cfg.dependents; return; }
      commit({ dependents: v });
    });
    root.querySelectorAll('[data-fs-paid]').forEach((el) => el.addEventListener('change', () => {
      const paid = Object.assign({}, cfg.paid);
      const raw = el.value.trim();
      if (!raw) delete paid[el.dataset.fsPaid];
      else {
        const v = KDP.parseLocaleNumber(raw);
        if (!Number.isFinite(v) || v < 0) { el.value = ''; return; }
        paid[el.dataset.fsPaid] = Math.round(v * 100) / 100;
      }
      commit({ paid });
    }));
  };
})(window);
