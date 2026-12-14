(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  // ═══════════════════════════════════════════════════
  // Simples Nacional: Fator R, DAS estimado e pró-labore sugerido.
  //
  // Regras usadas (LC 123/2006 e Resolução CGSN 140/2018):
  //  • Base do Simples = RECEITA BRUTA (o faturado), não o lucro e não o valor
  //    depois da retenção de 30% dos EUA. A retenção é um custo, não reduz a receita.
  //  • RBT12 = receita bruta dos 12 meses ANTERIORES ao mês de apuração.
  //    Início de atividade: 1º mês = receita do mês × 12; do 2º ao 12º mês =
  //    média dos meses anteriores × 12.
  //  • Fator R = folha dos 12 meses anteriores (pró-labore + salários + encargos)
  //    ÷ RBT12, com a mesma proporcionalização no início. ≥ 28% → Anexo III;
  //    abaixo → Anexo V.
  //  • Alíquota efetiva = (RBT12 × alíquota nominal − parcela a deduzir) ÷ RBT12.
  //  • Exportação (receita do exterior) não paga PIS, COFINS nem ISS: tira essas
  //    fatias da alíquota (só se a contabilidade confirmar que é o seu caso).
  //  • INSS do pró-labore: 11% retido do sócio, até o teto do INSS. A parte da
  //    empresa (CPP) já está dentro do DAS nos Anexos III e V.
  //  • IRRF 2026 (Lei 15.270/2025): isento até R$ 5.000 por mês; redução parcial
  //    até R$ 7.350. Estimativa — confira com a contabilidade.
  // Tudo aqui é estimativa para planejamento. Quem fecha o DAS é a contabilidade.
  // ═══════════════════════════════════════════════════

  // [limite RBT12, alíquota nominal, parcela a deduzir, repartição {pis, cofins, iss} em % do DAS]
  const ANNEX = {
    III: [
      [180000, 0.06, 0, { cofins: 12.82, pis: 2.78, iss: 33.5 }],
      [360000, 0.112, 9360, { cofins: 14.05, pis: 3.05, iss: 32 }],
      [720000, 0.135, 17640, { cofins: 13.64, pis: 2.96, iss: 32.5 }],
      [1800000, 0.16, 35640, { cofins: 13.64, pis: 2.96, iss: 32.5 }],
      [3600000, 0.21, 125640, { cofins: 12.82, pis: 2.78, iss: 33.5 }],
      [4800000, 0.33, 648000, { cofins: 16.03, pis: 3.47, iss: 0 }],
    ],
    V: [
      [180000, 0.155, 0, { cofins: 14.1, pis: 3.05, iss: 14 }],
      [360000, 0.18, 4500, { cofins: 14.1, pis: 3.05, iss: 17 }],
      [720000, 0.195, 9900, { cofins: 14.92, pis: 3.23, iss: 19 }],
      [1800000, 0.205, 17100, { cofins: 15.74, pis: 3.41, iss: 21 }],
      [3600000, 0.23, 62100, { cofins: 14.1, pis: 3.05, iss: 23.5 }],
      [4800000, 0.305, 540000, { cofins: 16.44, pis: 3.56, iss: 0 }],
    ],
  };
  KDP.SIMPLES_ANNEX = ANNEX;

  const IRRF_TABLE = [ // base mensal (2026), alíquota, dedução
    [2428.8, 0, 0],
    [2826.65, 0.075, 182.16],
    [3751.05, 0.15, 394.16],
    [4664.68, 0.225, 675.49],
    [Infinity, 0.275, 908.73],
  ];
  const IRRF_SIMPLIFIED = 607.2;

  KDP.defaultFiscal = function () {
    return {
      enabled: true,
      startMonth: '2026-12',
      mode: 'fatorR',          // fatorR | III | V
      regime: 'competencia',   // competencia | caixa (receita entra 2 meses depois)
      target: 0.30,            // folga sobre os 28%
      exportShare: 0,          // fração da receita tratada como exportação (0–1)
      minWage: 1621,
      inssCeiling: 8475.55,
      inssRate: 0.11,
      paid: {},                // pró-labore efetivamente pago por mês (sobrepõe a sugestão)
    };
  };

  KDP.normalizeFiscal = function (raw) {
    const d = KDP.defaultFiscal();
    const r = raw && typeof raw === 'object' ? raw : {};
    const num = (v, def, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? v : def);
    const paid = {};
    if (r.paid && typeof r.paid === 'object') {
      for (const [k, v] of Object.entries(r.paid)) if (/^\d{4}-\d{2}$/.test(k) && Number.isFinite(v) && v >= 0) paid[k] = v;
    }
    return {
      enabled: r.enabled !== false,
      startMonth: /^\d{4}-\d{2}$/.test(r.startMonth) ? r.startMonth : d.startMonth,
      mode: ['fatorR', 'III', 'V'].includes(r.mode) ? r.mode : d.mode,
      regime: r.regime === 'caixa' ? 'caixa' : 'competencia',
      target: num(r.target, d.target, 0.28, 0.6),
      exportShare: num(r.exportShare, d.exportShare, 0, 1),
      minWage: num(r.minWage, d.minWage, 0, 100000),
      inssCeiling: num(r.inssCeiling, d.inssCeiling, 0, 1000000),
      inssRate: num(r.inssRate, d.inssRate, 0, 0.5),
      paid,
    };
  };

  function monthIndex(ym) {
    const [y, m] = String(ym).split('-').map(Number);
    return y * 12 + (m - 1);
  }
  function monthFromIndex(i) {
    return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
  }

  /** Alíquota efetiva do Simples para um anexo e RBT12. */
  KDP.simplesRate = function (annex, rbt12, exportShare) {
    const table = ANNEX[annex];
    const base = Math.max(rbt12, 0);
    const idx = Math.max(0, table.findIndex((b) => base <= b[0]));
    const band = table[idx === -1 ? table.length - 1 : idx];
    const [, nominal, deduct, split] = band;
    const eff = base > 0 ? Math.max(0, (base * nominal - deduct) / base) : nominal;
    const exportCut = (split.pis + split.cofins + split.iss) / 100;
    const share = Math.min(Math.max(exportShare || 0, 0), 1);
    return { band: table.indexOf(band) + 1, nominal, eff: eff * (1 - share * exportCut), effFull: eff };
  };

  /** IRRF mensal estimado sobre o pró-labore (tabela 2026 + redução da Lei 15.270/2025). */
  KDP.irrfProlabore = function (gross, inss) {
    if (!(gross > 0)) return 0;
    const base = Math.max(0, gross - Math.max(inss || 0, IRRF_SIMPLIFIED));
    const row = IRRF_TABLE.find((r) => base <= r[0]);
    let tax = Math.max(0, base * row[1] - row[2]);
    if (gross <= 5000) tax = 0;
    else if (gross <= 7350) tax = Math.max(0, tax - Math.max(0, 978.62 - 0.133145 * gross));
    return Math.round(tax * 100) / 100;
  };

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
      out[h.month] = { gross: v, projected, net: h.totalBrl || 0 };
    }
    return out;
  }

  /**
   * Calcula mês a mês: RBT12, Fator R, anexo, DAS, pró-labore sugerido, INSS e IRRF,
   * e o comparativo com o Anexo V (pró-labore mínimo).
   */
  KDP.computeFiscal = function (analysis, rawCfg) {
    const cfg = KDP.normalizeFiscal(rawCfg);
    const g = grossByMonth(analysis);
    const shift = cfg.regime === 'caixa' ? 2 : 0;
    const startIdx = monthIndex(cfg.startMonth);
    const dataIdx = Object.keys(g).map(monthIndex);
    if (!dataIdx.length) return { cfg, rows: [] };
    const lastIdx = Math.max(...dataIdx) + shift;
    if (lastIdx < startIdx) return { cfg, rows: [] };

    const revenueAt = (i) => {
      const src = i - shift;
      if (src < startIdx) return { gross: 0, projected: false, missing: false };
      const x = g[monthFromIndex(src)];
      return x ? { gross: x.gross, projected: x.projected, missing: false } : { gross: 0, projected: false, missing: true };
    };

    const rows = [];
    const R = []; const P = [];
    for (let i = startIdx; i <= lastIdx; i++) {
      const k = i - startIdx; // meses desde o início da empresa
      const month = monthFromIndex(i);
      const rev = revenueAt(i);
      const Rm = rev.gross;

      // Pró-labore sugerido: mantém a folha dos últimos 12 meses (incluindo este)
      // em pelo menos `target` da receita do mesmo período → o Fator R dos
      // próximos meses fica acima de 28% com folga.
      const from = Math.max(0, k - 11);
      const winR = R.slice(from).reduce((s, v) => s + v, 0) + Rm;
      const winP = P.slice(from).reduce((s, v) => s + v, 0);
      let suggested = cfg.minWage;
      if (cfg.mode === 'fatorR') suggested = Math.max(cfg.minWage, Math.ceil((cfg.target * winR - winP) / 10) * 10);
      const paidSet = Object.prototype.hasOwnProperty.call(cfg.paid, month);
      const prolabore = paidSet ? cfg.paid[month] : suggested;

      // RBT12 e folha de 12 meses (com proporcionalização do início de atividade)
      let rbt12, ratio;
      if (k === 0) {
        rbt12 = Rm * 12;
        ratio = Rm > 0 ? prolabore / Rm : null;
      } else if (k < 12) {
        const sR = R.reduce((s, v) => s + v, 0);
        const sP = P.reduce((s, v) => s + v, 0);
        rbt12 = (sR / k) * 12;
        ratio = sR > 0 ? sP / sR : null;
      } else {
        const sR = R.slice(k - 12).reduce((s, v) => s + v, 0);
        const sP = P.slice(k - 12).reduce((s, v) => s + v, 0);
        rbt12 = sR;
        ratio = sR > 0 ? sP / sR : null;
      }

      let annex = cfg.mode === 'V' ? 'V' : 'III';
      if (cfg.mode === 'fatorR') annex = ratio == null || ratio >= 0.28 ? 'III' : 'V';
      const rate = KDP.simplesRate(annex, rbt12, cfg.exportShare);
      const das = Rm * rate.eff;
      const inss = Math.min(prolabore, cfg.inssCeiling) * cfg.inssRate;
      const irrf = KDP.irrfProlabore(prolabore, inss);
      const burden = das + inss + irrf;

      // Cenário alternativo: Anexo V com pró-labore mínimo
      const rateV = KDP.simplesRate('V', rbt12, cfg.exportShare);
      const minP = cfg.minWage;
      const inssV = Math.min(minP, cfg.inssCeiling) * cfg.inssRate;
      const burdenV = Rm * rateV.eff + inssV + KDP.irrfProlabore(minP, inssV);

      rows.push({
        month, k, revenue: Rm, projected: rev.projected, missing: rev.missing,
        rbt12, fatorR: ratio, annex, band: rate.band, rate: rate.eff,
        das, suggested, prolabore, paidSet, inss, irrf, burden,
        burdenPct: Rm > 0 ? burden / Rm : 0,
        burdenV, savings: burdenV - burden,
      });
      R.push(Rm); P.push(prolabore);
    }
    return { cfg, rows };
  };

  // ───────────────────────── UI ─────────────────────────

  function esc(str) {
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const money = (v) => KDP.fmtBRL(v);
  const pct = (v, d = 1) => (v == null || !Number.isFinite(v) ? '—' : `${KDP.fmtDec(v * 100, d)}%`);
  const dec = (v) => KDP.fmtDec(v, 2);

  KDP.renderFiscalPanel = function (ctx) {
    const root = ctx.root;
    if (!root) return;
    const fiscal = KDP.computeFiscal(ctx.analysis, ctx.fiscal);
    const cfg = fiscal.cfg;
    const rows = fiscal.rows;
    const sel = rows.find((r) => r.month === ctx.selectedMonth) || rows[rows.length - 1] || null;
    const modeLabel = { fatorR: 'Fator R automático (CNAE 9002-7/01)', III: 'Sempre Anexo III (ex.: CNAE 5811-5/00)', V: 'Sempre Anexo V' }[cfg.mode];

    const cards = sel ? `
      <div class="mini-stats fiscal-stats">
        <div class="mini-stat"><small>Receita bruta (base do Simples)${sel.projected ? ' · projeção' : ''}</small><strong class="tabular">${money(sel.revenue)}</strong>
          <div class="curr-tags">${cfg.regime === 'caixa' ? 'royalties de ' + esc(KDP.formatMonthLabel(monthFromIndex(monthIndex(sel.month) - 2))) + ', recebidos neste mês' : 'royalties gerados no mês'}</div></div>
        <div class="mini-stat"><small>Fator R</small><strong class="tabular ${sel.fatorR != null && sel.fatorR < 0.28 ? 'neg' : ''}">${pct(sel.fatorR)}</strong>
          <div class="curr-tags">Anexo ${sel.annex} · faixa ${sel.band} · alíquota ${pct(sel.rate, 2)}</div></div>
        <div class="mini-stat"><small>Pró-labore ${sel.paidSet ? 'lançado' : 'sugerido'}</small><strong class="tabular">${money(sel.prolabore)}</strong>
          <div class="curr-tags">INSS 11%: ${money(sel.inss)} · IRRF: ${sel.irrf > 0 ? money(sel.irrf) : 'isento'}</div></div>
        <div class="mini-stat"><small>DAS estimado</small><strong class="tabular" style="color:var(--danger)">-${money(sel.das)}</strong>
          <div class="curr-tags">RBT12 ${money(sel.rbt12)}</div></div>
        <div class="mini-stat"><small>Carga total (DAS + INSS + IRRF)</small><strong class="tabular">${pct(sel.burdenPct, 2)}</strong>
          <div class="curr-tags ${sel.burdenPct < 0.155 ? '' : 'neg'}">${sel.revenue > 0 ? (sel.burdenPct < 0.155 ? `abaixo dos 15,5% do Anexo V · economia de ${money(sel.savings)} no mês` : 'acima dos 15,5% do Anexo V — revise') : 'sem receita no mês'}</div></div>
      </div>` : '<p class="exp-hint">Sem meses a partir do início da empresa com royalties guardados.</p>';

    root.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Fator R e pró-labore — ${esc(KDP.formatMonthLabel(sel ? sel.month : ctx.selectedMonth))}</h3>
            <p class="panel-subtitle">Simples Nacional · ${esc(modeLabel)} · ${cfg.regime === 'caixa' ? 'regime de caixa' : 'regime de competência'} · meta de folha ${pct(cfg.target, 0)}</p>
          </div>
        </div>
        ${cards}

        <div class="fiscal-note">
          <strong>Base: faturado (receita bruta), não o líquido.</strong>
          O Simples incide sobre a receita bruta: os royalties inteiros convertidos em reais, <em>antes</em> dos 30% retidos nos EUA.
          A retenção americana é um custo da empresa e não reduz a base. O Fator R também usa a receita bruta dos 12 meses anteriores (RBT12).
          Lucro não entra em nenhuma das duas contas.
        </div>

        <div class="fiscal-config">
          <label class="exp-field"><span>Royalties da empresa desde</span><input type="month" class="input" id="fsStart" value="${esc(cfg.startMonth)}" /></label>
          <label class="exp-field"><span>Enquadramento</span>
            <select class="select" id="fsMode">
              <option value="fatorR" ${cfg.mode === 'fatorR' ? 'selected' : ''}>Fator R automático (III ou V)</option>
              <option value="III" ${cfg.mode === 'III' ? 'selected' : ''}>Sempre Anexo III</option>
              <option value="V" ${cfg.mode === 'V' ? 'selected' : ''}>Sempre Anexo V</option>
            </select></label>
          <label class="exp-field"><span>Regime</span>
            <select class="select" id="fsRegime">
              <option value="competencia" ${cfg.regime === 'competencia' ? 'selected' : ''}>Competência (mês da venda)</option>
              <option value="caixa" ${cfg.regime === 'caixa' ? 'selected' : ''}>Caixa (mês do pagamento, +2)</option>
            </select></label>
          <label class="exp-field"><span>Meta da folha (%)</span><input class="input tabular" id="fsTarget" inputmode="decimal" value="${dec(cfg.target * 100)}" /></label>
          <label class="exp-field"><span>Exportação (% da receita)</span><input class="input tabular" id="fsExport" inputmode="decimal" value="${dec(cfg.exportShare * 100)}" /></label>
          <label class="exp-field"><span>Salário mínimo (R$)</span><input class="input tabular" id="fsMinWage" inputmode="decimal" value="${dec(cfg.minWage)}" /></label>
          <label class="exp-field"><span>Teto do INSS (R$)</span><input class="input tabular" id="fsCeiling" inputmode="decimal" value="${dec(cfg.inssCeiling)}" /></label>
        </div>

        <div class="table-wrap">
          <table class="fiscal-table">
            <thead><tr>
              <th>Mês</th><th class="num">Receita bruta</th><th class="num">RBT12</th><th class="num">Fator R</th><th>Anexo</th>
              <th class="num">Alíquota</th><th class="num">DAS</th><th class="num">Pró-labore sugerido</th><th class="num">Pró-labore pago</th>
              <th class="num">INSS</th><th class="num">IRRF</th><th class="num">Carga total</th><th class="num">Economia vs Anexo V</th>
            </tr></thead>
            <tbody>
              ${rows.slice().reverse().map((r) => `
                <tr${sel && r.month === sel.month ? ' class="row-current"' : ''}>
                  <td><strong>${esc(KDP.formatMonthLabel(r.month))}</strong>${r.projected ? ' <span class="curr-tags">projeção</span>' : ''}${r.missing ? ' <span class="curr-tags">sem dados</span>' : ''}${r.k < 12 ? ' <span class="curr-tags">início de atividade</span>' : ''}</td>
                  <td class="num tabular">${money(r.revenue)}</td>
                  <td class="num tabular">${money(r.rbt12)}</td>
                  <td class="num tabular ${r.fatorR != null && r.fatorR < 0.28 ? 'neg' : ''}">${pct(r.fatorR)}</td>
                  <td><span class="pill ${r.annex === 'III' ? 'pill-kenp' : 'pill-danger'}">${r.annex}</span></td>
                  <td class="num tabular">${pct(r.rate, 2)}</td>
                  <td class="num tabular">${money(r.das)}</td>
                  <td class="num tabular">${money(r.suggested)}</td>
                  <td class="num"><input class="input input-sm tabular fs-paid" data-fs-paid="${r.month}" inputmode="decimal" value="${r.paidSet ? dec(r.prolabore) : ''}" placeholder="${dec(r.suggested)}" aria-label="Pró-labore pago em ${esc(KDP.formatMonthLabel(r.month))}" /></td>
                  <td class="num tabular">${money(r.inss)}</td>
                  <td class="num tabular">${r.irrf > 0 ? money(r.irrf) : '—'}</td>
                  <td class="num tabular">${money(r.burden)} <span class="curr-tags">${pct(r.burdenPct, 1)}</span></td>
                  <td class="num tabular ${r.savings < 0 ? 'neg' : ''}">${money(r.savings)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <p class="exp-hint block">“Pró-labore pago”: deixe vazio para usar o sugerido. Lance o valor real quando pagar; os meses seguintes se ajustam a ele.
          A sugestão mantém a folha dos últimos 12 meses em ${pct(cfg.target, 0)} da receita bruta (folga sobre os 28%), nunca abaixo do salário mínimo e arredondada para cima em múltiplos de R$ 10.</p>

        <details class="fiscal-details">
          <summary>Como a conta é feita e o que confirmar com a Contajá</summary>
          <ul>
            <li><strong>Fator R</strong> = folha dos 12 meses anteriores (pró-labore + salários + FGTS) ÷ RBT12. Com 28% ou mais, a atividade de escritor (CNAE 9002-7/01) vai para o Anexo III (começa em 6%). Abaixo disso, Anexo V (começa em 15,5%).</li>
            <li><strong>Início de atividade</strong>: no 1º mês, a receita e a folha do próprio mês contam ×12. Do 2º ao 12º mês, conta a média dos meses anteriores ×12. Por isso a folha de dezembro já decide o anexo dos primeiros meses.</li>
            <li><strong>INSS</strong>: 11% do pró-labore, retido de você e recolhido pela empresa, até o teto (${money(cfg.inssCeiling)}). A parte patronal (CPP) já está dentro do DAS no Anexo III.</li>
            <li><strong>IRRF</strong>: pró-labore até R$ 5.000 fica isento em 2026. A sugestão fica abaixo disso enquanto a receita permitir.</li>
            <li><strong>Lucro</strong>: o que sobra depois do DAS, do pró-labore e das despesas pode ser distribuído como lucro, isento de IR para você, com escrituração em dia.</li>
            <li><strong>Pergunte à Contajá</strong>: (1) Em qual CNAE os royalties do KDP serão faturados? Se for 5811-5/00 (Edição de livros), vai direto ao Anexo III sem Fator R: escolha “Sempre Anexo III”. (2) Royalties pagos pela Amazon do exterior entram como exportação (sem PIS, COFINS e ISS)? Se sim, informe aqui o percentual da receita que vem de fora. Com 100%, a alíquota inicial cai de 6% para cerca de 3,05%. (3) Regime de caixa ou competência? A Amazon paga cerca de 60 dias depois do mês. (4) Confirme o salário mínimo, o teto do INSS e a tabela do IRRF de 2026.</li>
          </ul>
          <p class="exp-hint block">Valores estimados para planejamento. O cálculo oficial do DAS e da folha é da contabilidade.</p>
        </details>
      </div>
    `;

    const commit = (patch) => ctx.onChange(KDP.normalizeFiscal(Object.assign(JSON.parse(JSON.stringify(cfg)), patch)));
    const numInput = (id, key, scale, min, max) => {
      const el = root.querySelector(id);
      el.addEventListener('change', () => {
        const v = KDP.parseLocaleNumber(el.value);
        if (!Number.isFinite(v) || v < min || v > max) { el.value = dec(cfg[key] * scale); return; }
        commit({ [key]: v / scale });
      });
    };
    root.querySelector('#fsStart').addEventListener('change', (e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) commit({ startMonth: e.target.value }); });
    root.querySelector('#fsMode').addEventListener('change', (e) => commit({ mode: e.target.value }));
    root.querySelector('#fsRegime').addEventListener('change', (e) => commit({ regime: e.target.value }));
    numInput('#fsTarget', 'target', 100, 28, 60);
    numInput('#fsExport', 'exportShare', 100, 0, 100);
    numInput('#fsMinWage', 'minWage', 1, 0, 100000);
    numInput('#fsCeiling', 'inssCeiling', 1, 0, 1000000);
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
