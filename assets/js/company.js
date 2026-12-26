(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  // ═══════════════════════════════════════════════════
  // Empresa e CNAEs + reserva mínima no caixa e lucro distribuível.
  // Tudo fica em meta.expenses.fiscal (company, cnaes, reserve, distributed).
  // ═══════════════════════════════════════════════════

  function esc(str) {
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const money = (v) => KDP.fmtBRL(v);
  const pct = (v, d = 1) => (v == null || !Number.isFinite(v) ? '—' : `${KDP.fmtDec(v * 100, d)}%`);
  const dec = (v) => KDP.fmtDec(v, 2);
  const fmtDate = (iso) => (iso ? KDP.formatDateBR(iso) : '—');
  const annexPill = (a) => `<span class="pill ${a === 'V' || a === 'IV' ? 'pill-danger' : 'pill-kenp'}">${esc(a)}</span>`;
  const clone = (o) => JSON.parse(JSON.stringify(o));

  function ruleRange(rule) {
    if (rule === 'fatorR') return '6% (III) ou 15,5% (V)';
    const t = KDP.SIMPLES_ANNEX[rule];
    return t ? `${KDP.fmtDec(t[0][1] * 100, 2)}%` : '—';
  }

  // ───────────────────── Empresa e CNAEs ─────────────────────

  KDP.renderCompanyPanel = function (ctx) {
    const root = ctx.root;
    if (!root) return;
    const fiscal = KDP.computeFiscal(ctx.analysis, ctx.fiscal);
    const cfg = fiscal.cfg;
    const co = cfg.company;
    const row = fiscal.rows.find((r) => r.month === ctx.selectedMonth) || fiscal.rows[fiscal.rows.length - 1] || null;
    const shareSum = cfg.cnaes.reduce((s, c) => s + c.share, 0);
    const active = fiscal.cnaes;
    const partByCode = {};
    if (row) for (const p of row.parts) partByCode[p.code] = p;

    // alíquota de cada CNAE no mês (mesmo os que estão sem receita)
    const rateFor = (c) => {
      if (!row) return null;
      let annex = c.rule;
      if (c.rule === 'fatorR') annex = row.fatorR == null || row.fatorR >= 0.28 ? 'III' : 'V';
      return { annex, rate: KDP.simplesRate(annex, row.rbt12, cfg.exportShare).eff };
    };

    const summary = (() => {
      const parts = active.map((c) => `${pct(c.weight, 0)} em <strong>${esc(c.code)}</strong>`).join(', ');
      const needs = fiscal.needsFatorR;
      return `Receita faturada: ${parts}. ${needs
        ? 'Há CNAE com <strong>Fator R</strong> recebendo receita: o pró-labore precisa manter a folha em 28% ou mais do faturamento para ficar no Anexo III.'
        : '<strong>Nenhum CNAE com receita exige Fator R</strong>: a tabela é a do Anexo III direto e o pró-labore pode ficar no salário mínimo.'}`;
    })();

    const catalogOptions = Object.entries(KDP.CNAE_CATALOG)
      .filter(([code]) => !cfg.cnaes.some((c) => c.code === code))
      .map(([code, c]) => `<option value="${esc(code)}">${esc(code)} — ${esc(c.desc)}</option>`).join('');

    root.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Empresa e CNAEs</h3>
            <p class="panel-subtitle">${esc(co.name)} · CNPJ ${esc(co.cnpj)} · Simples Nacional desde ${fmtDate(co.simplesSince)}</p>
          </div>
        </div>

        <div class="company-grid">
          <div><small>Razão social</small><strong>${esc(co.name)}</strong></div>
          <div><small>Nome fantasia</small><strong>${esc(co.fantasia || '—')}</strong></div>
          <div><small>CNPJ</small><strong class="tabular">${esc(co.cnpj)}</strong></div>
          <div><small>Abertura</small><strong>${fmtDate(co.opened)}</strong></div>
          <div><small>Opção pelo Simples</small><strong>${fmtDate(co.simplesSince)}</strong></div>
          <div><small>Porte · natureza</small><strong>${esc(co.porte)} · ${esc(co.natureza)}</strong></div>
          <div><small>Município (ISS)</small><strong>${esc(co.city)}/${esc(co.uf)}</strong></div>
          <div><small>Contabilidade</small><strong>${esc(co.accountant || '—')}</strong></div>
        </div>

        <details class="fiscal-details company-edit">
          <summary>Editar dados da empresa</summary>
          <form id="coForm" class="exp-form" autocomplete="off">
            <label class="exp-field exp-grow"><span>Razão social</span><input class="input" name="name" value="${esc(co.name)}" maxlength="160" /></label>
            <label class="exp-field"><span>Nome fantasia</span><input class="input" name="fantasia" value="${esc(co.fantasia)}" maxlength="80" /></label>
            <label class="exp-field"><span>CNPJ</span><input class="input tabular" name="cnpj" value="${esc(co.cnpj)}" maxlength="18" /></label>
            <label class="exp-field"><span>Abertura</span><input class="input" type="date" name="opened" value="${esc(co.opened)}" /></label>
            <label class="exp-field"><span>Simples desde</span><input class="input" type="date" name="simplesSince" value="${esc(co.simplesSince)}" /></label>
            <label class="exp-field"><span>Porte</span><input class="input" name="porte" value="${esc(co.porte)}" maxlength="10" /></label>
            <label class="exp-field"><span>Município</span><input class="input" name="city" value="${esc(co.city)}" maxlength="60" /></label>
            <label class="exp-field"><span>UF</span><input class="input" name="uf" value="${esc(co.uf)}" maxlength="2" /></label>
            <label class="exp-field"><span>Contabilidade</span><input class="input" name="accountant" value="${esc(co.accountant)}" maxlength="60" /></label>
            <div class="exp-form-actions"><button type="submit" class="btn btn-sm btn-primary">Salvar dados</button></div>
          </form>
        </details>

        <div class="fiscal-note">${summary}</div>

        <div class="table-wrap">
          <table class="cnae-table">
            <thead><tr>
              <th>Principal</th><th>CNAE</th><th>Atividade</th><th>Regra no Simples</th><th>Fator R?</th>
              <th class="num">Alíquota inicial</th><th class="num">Alíquota em ${row ? esc(KDP.formatMonthLabel(row.month)) : '—'}</th>
              <th class="num">% da receita</th><th></th>
            </tr></thead>
            <tbody>
              ${cfg.cnaes.map((c, idx) => {
                const r = rateFor(c);
                const cat = KDP.CNAE_CATALOG[c.code];
                const p = partByCode[c.code];
                return `
                <tr class="${c.share > 0 ? 'row-current' : ''}">
                  <td><input type="radio" name="cnaeMain" data-cnae-main="${idx}" ${c.main ? 'checked' : ''} aria-label="CNAE principal" /></td>
                  <td class="tabular"><strong>${esc(c.code)}</strong>${c.main ? ' <span class="pill pill-primary">principal</span>' : ''}</td>
                  <td>${esc(c.desc)}${cat && cat.note ? `<div class="curr-tags exp-note">${esc(cat.note)}</div>` : ''}</td>
                  <td><select class="select input-sm" data-cnae-rule="${idx}">
                    ${Object.entries(KDP.CNAE_RULE_LABEL).map(([k, l]) => `<option value="${k}" ${c.rule === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}
                  </select></td>
                  <td>${c.rule === 'fatorR' ? '<span class="pill pill-danger">Sim</span>' : '<span class="pill pill-kenp">Não</span>'}</td>
                  <td class="num tabular">${ruleRange(c.rule)}</td>
                  <td class="num tabular">${r ? `${annexPill(r.annex)} ${pct(r.rate, 2)}` : '—'}${p ? `<div class="curr-tags">DAS ${money(p.das)}</div>` : ''}</td>
                  <td class="num"><input class="input input-sm tabular cnae-share" data-cnae-share="${idx}" inputmode="decimal" value="${c.share > 0 ? dec(c.share * 100) : ''}" placeholder="0" aria-label="Percentual da receita em ${esc(c.code)}" /></td>
                  <td class="num"><button class="btn btn-sm btn-danger-ghost" data-cnae-del="${idx}" title="Remover CNAE">✕</button></td>
                </tr>`;
              }).join('')}
            </tbody>
            <tfoot><tr class="summary-row">
              <td colspan="7"><strong>Total da receita distribuída</strong> ${Math.abs(shareSum - 1) > 0.0001 && shareSum > 0 ? '<span class="pill pill-danger">não soma 100% — o app reparte na proporção</span>' : ''}${shareSum === 0 ? '<span class="pill pill-danger">nenhum CNAE com receita — usando o principal</span>' : ''}</td>
              <td class="num tabular val-total">${pct(shareSum, 0)}</td><td></td>
            </tr></tfoot>
          </table>
        </div>

        <div class="cnae-add">
          <label class="exp-field exp-grow"><span>Adicionar CNAE da lista</span>
            <select class="select" id="cnaeCatalog"><option value="">Escolha…</option>${catalogOptions}</select></label>
          <span class="exp-hint">ou</span>
          <label class="exp-field"><span>Código</span><input class="input tabular" id="cnaeCode" placeholder="0000-0/00" maxlength="9" /></label>
          <label class="exp-field exp-grow"><span>Descrição</span><input class="input" id="cnaeDesc" maxlength="160" placeholder="Atividade" /></label>
          <label class="exp-field"><span>Regra</span><select class="select" id="cnaeRule">${Object.entries(KDP.CNAE_RULE_LABEL).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
          <button class="btn btn-sm btn-primary" id="cnaeAdd">Adicionar</button>
        </div>
        <p class="exp-hint block">Dados do cartão CNPJ e do termo de opção pelo Simples de 17/12/2026. A regra de cada CNAE vem de consultas ao Anexo VI da Resolução CGSN 140/2018: confirme com a contabilidade em qual CNAE cada receita é faturada e ajuste “% da receita”. Se um CNAE de Fator R receber receita, o painel abaixo passa a sugerir o pró-labore que mantém a folha em 28%.</p>
      </div>
    `;

    const commit = (patch) => ctx.onChange(KDP.normalizeFiscal(Object.assign(clone(cfg), patch)));
    root.querySelector('#coForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      const company = Object.assign({}, co);
      for (const k of ['name', 'fantasia', 'cnpj', 'opened', 'simplesSince', 'porte', 'city', 'uf', 'accountant']) company[k] = String(f[k].value || '').trim();
      company.uf = company.uf.toUpperCase();
      commit({ company });
    });
    root.querySelectorAll('[data-cnae-main]').forEach((el) => el.addEventListener('change', () => {
      const cnaes = clone(cfg.cnaes).map((c, i) => Object.assign(c, { main: i === Number(el.dataset.cnaeMain) }));
      commit({ cnaes });
    }));
    root.querySelectorAll('[data-cnae-rule]').forEach((el) => el.addEventListener('change', () => {
      const cnaes = clone(cfg.cnaes); cnaes[Number(el.dataset.cnaeRule)].rule = el.value; commit({ cnaes });
    }));
    root.querySelectorAll('[data-cnae-share]').forEach((el) => el.addEventListener('change', () => {
      const raw = el.value.trim();
      const v = raw ? KDP.parseLocaleNumber(raw) : 0;
      if (!Number.isFinite(v) || v < 0 || v > 100) { el.value = ''; return; }
      const cnaes = clone(cfg.cnaes); cnaes[Number(el.dataset.cnaeShare)].share = v / 100; commit({ cnaes });
    }));
    root.querySelectorAll('[data-cnae-del]').forEach((el) => el.addEventListener('click', () => {
      const c = cfg.cnaes[Number(el.dataset.cnaeDel)];
      if (!c || !confirm(`Remover o CNAE ${c.code} da lista?`)) return;
      const cnaes = clone(cfg.cnaes).filter((_, i) => i !== Number(el.dataset.cnaeDel));
      if (cnaes.length && !cnaes.some((x) => x.main)) cnaes[0].main = true;
      commit({ cnaes });
    }));
    const codeEl = root.querySelector('#cnaeCode');
    const descEl = root.querySelector('#cnaeDesc');
    const ruleEl = root.querySelector('#cnaeRule');
    root.querySelector('#cnaeCatalog').addEventListener('change', (e) => {
      const c = KDP.CNAE_CATALOG[e.target.value];
      if (!c) return;
      codeEl.value = e.target.value; descEl.value = c.desc; ruleEl.value = c.rule;
    });
    codeEl.addEventListener('input', () => {
      const d = codeEl.value.replace(/\D/g, '').slice(0, 7);
      codeEl.value = d.length > 5 ? `${d.slice(0, 4)}-${d.slice(4, 5)}/${d.slice(5)}` : d.length > 4 ? `${d.slice(0, 4)}-${d.slice(4)}` : d;
      const c = KDP.CNAE_CATALOG[codeEl.value];
      if (c) { descEl.value = c.desc; ruleEl.value = c.rule; }
    });
    root.querySelector('#cnaeAdd').addEventListener('click', () => {
      const code = codeEl.value.trim();
      if (!/^\d{4}-\d\/\d{2}$/.test(code)) { codeEl.focus(); ctx.toast && ctx.toast('Código no formato 0000-0/00.', true); return; }
      if (cfg.cnaes.some((c) => c.code === code)) { ctx.toast && ctx.toast('Esse CNAE já está na lista.', true); return; }
      const cnaes = clone(cfg.cnaes);
      cnaes.push({ code, desc: descEl.value.trim() || (KDP.CNAE_CATALOG[code] || {}).desc || '', rule: ruleEl.value, main: !cnaes.length, share: 0 });
      commit({ cnaes });
    });
  };

  // ───────────────────── Reserva mínima e distribuição ─────────────────────

  /**
   * Para cada mês: quanto deixar na conta PJ e quanto do lucro pode ser distribuído.
   *  Reserva = obrigações que vencem no mês seguinte (DAS, INSS/IRRF retidos,
   *            pró-labore líquido, despesas do mês seguinte)
   *          + colchão de N meses de custo fixo (despesas fixas + pró-labore + CPP)
   *          + % da receita líquida do mês (absorve queda de royalties).
   *  Lucro distribuível isento sem escrituração completa: 32% da receita bruta − IRPJ do DAS.
   */
  KDP.computeReserve = function (analysis, expenses) {
    const exp = KDP.normalizeExpenses(expenses);
    const fiscal = KDP.computeFiscal(analysis, exp.fiscal);
    const cfg = fiscal.cfg;
    const res = cfg.reserve;
    const pnl = KDP.computeCompanyPnl((analysis && analysis.monthlyHistory) || [], exp, fiscal.rows);
    const fByMonth = {};
    for (const f of fiscal.rows) fByMonth[f.month] = f;
    const startIdx = KDP.monthIndex(cfg.startMonth);

    let accAvailable = 0; let accDistributed = 0;
    const rows = pnl.rows.filter((r) => KDP.monthIndex(r.month) >= startIdx).map((r) => {
      const f = fByMonth[r.month];
      const next = KDP.monthFromIndex(KDP.monthIndex(r.month) + 1);
      const nextItems = exp.items
        .map((it) => ({ item: it, value: KDP.expenseAmountInMonth(it, next, r.gross) }))
        .filter((x) => x.value > 0);
      const nextExpenses = nextItems.reduce((s, x) => s + x.value, 0);
      const fixed = KDP.fixedMonthlyCost(exp, next);
      const prolabore = f ? f.prolabore : 0;
      const cpp = f ? f.cpp : 0;
      const obligations = {
        das: r.tax,
        withheld: r.prolaboreWithheld || 0,
        prolaboreNet: r.prolaboreNet || 0,
        cpp,
        expenses: nextExpenses,
      };
      const obligationsTotal = obligations.das + obligations.withheld + obligations.prolaboreNet + obligations.cpp + obligations.expenses;
      const fixedBurn = fixed.total + prolabore + cpp;
      const cushion = res.months * fixedBurn;
      const buffer = res.revenuePct * Math.max(0, r.revenue);
      const reserve = obligationsTotal + cushion + buffer;
      const limit = res.profitBase === 'presuncao' ? Math.max(0, 0.32 * r.gross - (r.irpjInDas || 0)) : null;
      const profit = r.profit;
      const distributable = Math.max(0, limit == null ? profit : Math.min(profit, limit));
      const distributed = cfg.distributed[r.month] || 0;
      accAvailable += distributable; accDistributed += distributed;
      return {
        month: r.month, hasData: r.hasData, future: r.future, gross: r.gross, revenue: r.revenue, tax: r.tax, payroll: r.payroll, costs: r.costs,
        obligations, obligationsTotal, fixedMonthly: fixed.total, fixedItems: fixed.items, fixedBurn, cushion, buffer, reserve,
        reservePct: r.revenue > 0 ? reserve / r.revenue : null,
        profit, limit, distributable, distributed,
        accAvailable: accAvailable - accDistributed,
      };
    });
    return { cfg, res, fiscal, pnl, rows };
  };

  KDP.renderReservePanel = function (ctx) {
    const root = ctx.root;
    if (!root) return;
    const data = KDP.computeReserve(ctx.analysis, ctx.expenses);
    const { cfg, res, rows } = data;
    const sel = rows.find((r) => r.month === ctx.selectedMonth) || rows[rows.length - 1] || null;
    if (!sel) {
      root.innerHTML = '<div class="panel"><p class="exp-hint">Sem meses a partir do início da empresa para calcular a reserva.</p></div>';
      return;
    }
    const hasCash = Number.isFinite(res.cashBalance);
    const freeCash = hasCash ? res.cashBalance - sel.reserve : null;
    const canDistribute = Math.max(0, hasCash ? Math.min(freeCash, sel.accAvailable) : sel.accAvailable);
    const over50k = canDistribute > 50000;
    const nextLabel = KDP.formatMonthLabel(KDP.monthFromIndex(KDP.monthIndex(sel.month) + 1));

    const line = (label, v, hint) => `<tr><td>${label}${hint ? `<div class="curr-tags">${hint}</div>` : ''}</td><td class="num tabular">${money(v)}</td></tr>`;

    root.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Reserva mínima no caixa e distribuição de lucro — ${esc(KDP.formatMonthLabel(sel.month))}</h3>
            <p class="panel-subtitle">Calculada a cada mês pelo faturamento: obrigações do mês seguinte + ${KDP.fmtDec(res.months, 0)} mês(es) de custo fixo + ${pct(res.revenuePct, 0)} da receita líquida</p>
          </div>
        </div>

        <div class="mini-stats reserve-stats">
          <div class="mini-stat reserve-main"><small>Deixe na conta PJ pelo menos</small><strong class="tabular">${money(sel.reserve)}</strong>
            <div class="curr-tags">${sel.reservePct != null ? pct(sel.reservePct, 0) + ' da receita líquida do mês' : ''}</div></div>
          <div class="mini-stat"><small>Lucro do mês (DRE)</small><strong class="tabular ${sel.profit < 0 ? 'neg' : ''}">${money(sel.profit)}</strong>
            <div class="curr-tags">${sel.limit != null ? `limite isento sem escrituração: ${money(sel.limit)}` : 'com contabilidade completa: lucro contábil'}</div></div>
          <div class="mini-stat"><small>Lucro acumulado ainda não distribuído</small><strong class="tabular">${money(sel.accAvailable)}</strong>
            <div class="curr-tags">distribuível acumulado − já distribuído</div></div>
          <div class="mini-stat"><small>${hasCash ? 'Pode distribuir agora' : 'Pode distribuir (estimativa)'}</small><strong class="tabular" style="color:var(--kenp)">${money(canDistribute)}</strong>
            <div class="curr-tags">${hasCash ? `saldo ${money(res.cashBalance)} − reserva ${money(sel.reserve)}` : 'informe o saldo da conta PJ para conferir com o caixa'}</div></div>
        </div>
        ${over50k ? '<div class="fiscal-note warn"><strong>Atenção:</strong> distribuir mais de R$ 50.000 no mês para o mesmo sócio gera retenção de 10% de IR sobre o total (Lei 15.270/2025). Converse com a contabilidade antes, ou divida em meses.</div>' : ''}

        <div class="reserve-grid">
          <div>
            <h4 class="sub-title">Composição da reserva</h4>
            <table class="reserve-break">
              <tbody>
                <tr class="row-subtle"><td colspan="2"><strong>1. Contas que vencem em ${esc(nextLabel)}</strong></td></tr>
                ${line('DAS do mês', sel.obligations.das, 'vence no dia 20')}
                ${line('INSS e IRRF retidos do pró-labore', sel.obligations.withheld, 'DCTFWeb, vence no dia 20')}
                ${line('Pró-labore líquido', sel.obligations.prolaboreNet, 'pago até o 5º dia útil')}
                ${sel.obligations.cpp ? line('CPP do Anexo IV', sel.obligations.cpp) : ''}
                ${line('Despesas do mês seguinte', sel.obligations.expenses, 'fixas + variáveis estimadas pelo faturamento atual')}
                <tr class="row-subtle"><td colspan="2"><strong>2. Colchão de ${KDP.fmtDec(res.months, 0)} mês(es) de custo fixo</strong></td></tr>
                ${line(`${KDP.fmtDec(res.months, 0)} × ${money(sel.fixedBurn)}`, sel.cushion, `despesas fixas ${money(sel.fixedMonthly)} (anuais ÷ 12) + pró-labore ${money(sel.fixedBurn - sel.fixedMonthly)}`)}
                <tr class="row-subtle"><td colspan="2"><strong>3. Proteção contra queda de royalties</strong></td></tr>
                ${line(`${pct(res.revenuePct, 0)} da receita líquida`, sel.buffer)}
              </tbody>
              <tfoot><tr class="summary-row"><td><strong>Reserva mínima</strong></td><td class="num tabular val-total">${money(sel.reserve)}</td></tr></tfoot>
            </table>
          </div>
          <div>
            <h4 class="sub-title">Ajustes</h4>
            <div class="fiscal-config reserve-config">
              <label class="exp-field"><span>Meses de custo fixo</span><input class="input tabular" id="rsMonths" inputmode="numeric" value="${KDP.fmtDec(res.months, 0)}" /></label>
              <label class="exp-field"><span>% da receita líquida</span><input class="input tabular" id="rsPct" inputmode="decimal" value="${dec(res.revenuePct * 100)}" /></label>
              <label class="exp-field"><span>Lucro distribuível</span>
                <select class="select" id="rsBase">
                  <option value="presuncao" ${res.profitBase === 'presuncao' ? 'selected' : ''}>Sem escrituração completa (32% − IRPJ)</option>
                  <option value="contabil" ${res.profitBase === 'contabil' ? 'selected' : ''}>Com contabilidade completa (lucro da DRE)</option>
                </select></label>
              <label class="exp-field"><span>Saldo atual Cora + Wise (R$)</span><input class="input tabular" id="rsCash" inputmode="decimal" value="${hasCash ? dec(res.cashBalance) : ''}" placeholder="opcional" /></label>
            </div>
            <p class="exp-hint block">${cfg.regime === 'caixa'
              ? `O pagamento da Amazon cai no fim do mês (dia 29/30). O DAS e o INSS desse dinheiro vencem no dia 20 do mês seguinte e o pró-labore no 5º dia útil: tudo isso precisa ficar parado na conta até lá, antes de qualquer distribuição.`
              : 'Em regime de competência, o DAS de um mês vence antes de a Amazon pagar os royalties dele (cerca de 60 dias depois). Por isso a reserva guarda o DAS e o pró-labore do mês seguinte.'}
              Distribua lucro só depois de pagar DAS, pró-labore e despesas, e registre cada distribuição na coluna “Distribuído” para o acumulado ficar certo.</p>
          </div>
        </div>

        <div class="table-wrap">
          <table class="fiscal-table reserve-table">
            <thead><tr>
              <th>Mês</th><th class="num">Faturamento bruto</th><th class="num">Receita líquida</th><th class="num">Contas do mês seguinte</th>
              <th class="num">Colchão</th><th class="num">% receita</th><th class="num">Reserva mínima</th>
              <th class="num">Lucro</th>${res.profitBase === 'presuncao' ? '<th class="num">Limite isento</th>' : ''}<th class="num">Distribuível</th><th class="num">Distribuído</th><th class="num">Saldo a distribuir</th>
            </tr></thead>
            <tbody>
              ${rows.slice().reverse().map((r) => `
                <tr${r.month === sel.month ? ' class="row-current"' : ''}>
                  <td><strong>${esc(KDP.formatMonthLabel(r.month))}</strong>${r.future ? ' <span class="curr-tags">a receber</span>' : ''}${r.hasData ? '' : ' <span class="curr-tags">sem royalties</span>'}</td>
                  <td class="num tabular">${money(r.gross)}</td>
                  <td class="num tabular">${money(r.revenue)}</td>
                  <td class="num tabular">${money(r.obligationsTotal)}</td>
                  <td class="num tabular">${money(r.cushion)}</td>
                  <td class="num tabular">${money(r.buffer)}</td>
                  <td class="num tabular val-total">${money(r.reserve)}</td>
                  <td class="num tabular ${r.profit < 0 ? 'neg' : ''}">${money(r.profit)}</td>
                  ${res.profitBase === 'presuncao' ? `<td class="num tabular">${money(r.limit)}</td>` : ''}
                  <td class="num tabular">${money(r.distributable)}</td>
                  <td class="num"><input class="input input-sm tabular fs-paid" data-rs-dist="${r.month}" inputmode="decimal" value="${r.distributed ? dec(r.distributed) : ''}" placeholder="0,00" aria-label="Lucro distribuído em ${esc(KDP.formatMonthLabel(r.month))}" /></td>
                  <td class="num tabular ${r.accAvailable < 0 ? 'neg' : ''}">${money(r.accAvailable)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <p class="exp-hint block">Lucro distribuído ao sócio é isento de IR (até R$ 50 mil por mês da mesma empresa) quando cabe no lucro apurado. Sem escrituração completa, o limite seguro é 32% do faturamento bruto menos o IRPJ que está dentro do DAS; acima disso pode ser tratado como remuneração tributável. Material de apoio: confirme com a contabilidade.</p>
      </div>
    `;

    const commitFiscal = (patch) => {
      const next = KDP.normalizeFiscal(Object.assign(clone(cfg), patch));
      ctx.onChange(next);
    };
    const resPatch = (p) => commitFiscal({ reserve: Object.assign({}, res, p) });
    const numIn = (id, fn, cur) => {
      const el = root.querySelector(id);
      el.addEventListener('change', () => {
        const raw = el.value.trim();
        const v = KDP.parseLocaleNumber(raw);
        if (!fn(raw, v)) el.value = cur;
      });
    };
    numIn('#rsMonths', (raw, v) => { if (!Number.isFinite(v) || v < 0 || v > 24) return false; resPatch({ months: Math.round(v) }); return true; }, KDP.fmtDec(res.months, 0));
    numIn('#rsPct', (raw, v) => { if (!Number.isFinite(v) || v < 0 || v > 100) return false; resPatch({ revenuePct: v / 100 }); return true; }, dec(res.revenuePct * 100));
    numIn('#rsCash', (raw, v) => {
      if (!raw) { resPatch({ cashBalance: null, cashDate: null }); return true; }
      if (!Number.isFinite(v)) return false;
      const now = new Date();
      resPatch({ cashBalance: Math.round(v * 100) / 100, cashDate: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}` });
      return true;
    }, hasCash ? dec(res.cashBalance) : '');
    root.querySelector('#rsBase').addEventListener('change', (e) => resPatch({ profitBase: e.target.value }));
    root.querySelectorAll('[data-rs-dist]').forEach((el) => el.addEventListener('change', () => {
      const distributed = Object.assign({}, cfg.distributed);
      const raw = el.value.trim();
      if (!raw) delete distributed[el.dataset.rsDist];
      else {
        const v = KDP.parseLocaleNumber(raw);
        if (!Number.isFinite(v) || v < 0) { el.value = ''; return; }
        distributed[el.dataset.rsDist] = Math.round(v * 100) / 100;
      }
      commitFiscal({ distributed });
    }));
  };
})(window);
