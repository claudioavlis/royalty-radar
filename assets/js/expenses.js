(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  // ═══════════════════════════════════════════════════
  // Despesas da empresa: custos (contabilidade, taxas, etc.) + imposto sobre a
  // receita. Fica guardado em meta.expenses na conta do usuário.
  //
  // Tipos de despesa:
  //   once     → valor único no mês de início
  //   monthly  → valor todo mês a partir do início (count = nº de parcelas; vazio = sem fim)
  //   annual   → valor no mês de início e a cada 12 meses
  //   percent  → percentual do faturamento bruto do mês (ex.: anúncios, comissão)
  // Categoria: 'fixa' (entra na reserva mínima) ou 'variavel' (acompanha o faturamento).
  // ═══════════════════════════════════════════════════

  const KIND_LABEL = { once: 'Única', monthly: 'Mensal / parcela', annual: 'Anual', percent: '% do faturamento' };
  const CAT_LABEL = { fixa: 'Fixa', variavel: 'Variável' };
  KDP.EXPENSE_KIND_LABEL = KIND_LABEL;

  KDP.defaultExpenses = function () {
    return {
      taxRate: 0.06,
      taxBase: 'net',
      taxMode: 'simples',
      fiscal: KDP.defaultFiscal ? KDP.defaultFiscal() : null,
      items: [
        {
          id: 'contaja-plano',
          name: 'Contajá — abertura + contabilidade (1º ano)',
          kind: 'monthly',
          amount: 200,
          count: 12,
          start: '2026-12',
          active: true,
          note: 'Contrato assinado em 10/12/2026 (vigência 12 meses). O valor exato da parcela não aparece nos e-mails — confira no app da Contajá/fatura do cartão e ajuste aqui.',
        },
        {
          id: 'contaja-endereco',
          name: 'Contajá — taxa anual do endereço fiscal',
          kind: 'annual',
          amount: 200,
          count: null,
          start: '2026-12',
          active: false,
          note: 'R$ 200/ano só se usar o endereço fiscal da Contajá (cláusula 5.7 do contrato). Ative se for o seu caso.',
        },
      ],
    };
  };

  KDP.normalizeExpenses = function (raw) {
    const base = raw && typeof raw === 'object' ? raw : KDP.defaultExpenses();
    const taxRate = Number.isFinite(base.taxRate) ? Math.min(Math.max(base.taxRate, 0), 1) : 0.06;
    return {
      taxRate,
      taxBase: base.taxBase === 'gross' ? 'gross' : 'net',
      // 'simples': DAS estimado pelo painel Fator R; 'flat': percentual fixo
      taxMode: base.taxMode === 'flat' ? 'flat' : 'simples',
      fiscal: KDP.normalizeFiscal ? KDP.normalizeFiscal(base.fiscal) : (base.fiscal || null),
      items: Array.isArray(base.items) ? base.items.filter((i) => i && i.id).map((i) => Object.assign({}, i, {
        kind: ['once', 'monthly', 'annual', 'percent'].includes(i.kind) ? i.kind : 'monthly',
        category: i.category === 'variavel' || i.category === 'fixa' ? i.category : (i.kind === 'percent' ? 'variavel' : 'fixa'),
      })) : [],
    };
  };

  function monthIndex(ym) {
    const [y, m] = String(ym).split('-').map(Number);
    return y * 12 + (m - 1);
  }
  function monthFromIndex(i) {
    const y = Math.floor(i / 12);
    const m = (i % 12) + 1;
    return `${y}-${String(m).padStart(2, '0')}`;
  }

  /** Valor de um item em determinado mês (YYYY-MM). gross = faturamento bruto do mês (para % do faturamento). */
  KDP.expenseAmountInMonth = function (item, month, gross) {
    if (!item || item.active === false || !item.start || !(item.amount > 0)) return 0;
    const diff = monthIndex(month) - monthIndex(item.start);
    if (diff < 0) return 0;
    if (item.kind === 'percent') {
      const count = Number(item.count) > 0 ? Number(item.count) : Infinity;
      return diff < count ? Math.max(0, gross || 0) * (item.amount / 100) : 0;
    }
    if (item.kind === 'once') return diff === 0 ? item.amount : 0;
    if (item.kind === 'annual') return diff % 12 === 0 ? item.amount : 0;
    // monthly
    const count = Number(item.count) > 0 ? Number(item.count) : Infinity;
    return diff < count ? item.amount : 0;
  };

  /** Total contratado de um item (null quando não tem fim). */
  KDP.expenseContractTotal = function (item) {
    if (!item || !(item.amount > 0)) return 0;
    if (item.kind === 'percent') return null;
    if (item.kind === 'once') return item.amount;
    if (item.kind === 'monthly') return Number(item.count) > 0 ? item.amount * Number(item.count) : null;
    return null;
  };

  /**
   * Custo fixo mensal médio a partir de um mês: mensais ativos + anuais ÷ 12.
   * Despesas "Única" não entram (não se repetem).
   */
  KDP.fixedMonthlyCost = function (expenses, month) {
    const exp = KDP.normalizeExpenses(expenses);
    let total = 0; const items = [];
    for (const it of exp.items) {
      if (it.active === false || it.category !== 'fixa' || it.kind === 'percent' || it.kind === 'once') continue;
      let v = 0;
      if (it.kind === 'monthly') v = KDP.expenseAmountInMonth(it, month);
      else if (it.kind === 'annual' && monthIndex(month) >= monthIndex(it.start)) v = it.amount / 12;
      if (v > 0) { total += v; items.push({ item: it, value: v }); }
    }
    return { total, items };
  };

  /**
   * Monta a DRE simplificada por mês.
   * history: analysis.monthlyHistory ({ month, grossBrl, usTaxBrl, totalBrl })
   */
  KDP.computeCompanyPnl = function (history, expenses, fiscalRows) {
    const exp = KDP.normalizeExpenses(expenses);
    const useSimples = exp.taxMode === 'simples' && Array.isArray(fiscalRows);
    const fiscalByMonth = {};
    if (useSimples) for (const f of fiscalRows) fiscalByMonth[f.month] = f;
    const revenueByMonth = {};
    for (const h of history || []) revenueByMonth[h.month] = h;

    const monthSet = new Set(Object.keys(revenueByMonth));
    for (const m of Object.keys(fiscalByMonth)) monthSet.add(m);
    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    // inclui meses com despesa até o mês atual (ou até o último mês com dados)
    const lastIdx = Math.max(monthIndex(currentMonth), ...[...monthSet].map(monthIndex));
    for (const it of exp.items) {
      if (it.active === false || !it.start) continue;
      for (let i = monthIndex(it.start); i <= lastIdx; i++) {
        if (KDP.expenseAmountInMonth(it, monthFromIndex(i)) > 0) monthSet.add(monthFromIndex(i));
      }
    }

    // Com o Simples, a DRE começa no mês em que os royalties passam a ser da empresa
    const fromIdx = useSimples && exp.fiscal && exp.fiscal.startMonth ? monthIndex(exp.fiscal.startMonth) : -Infinity;
    const rows = [...monthSet].filter((m) => monthIndex(m) >= fromIdx).sort().map((month) => {
      const f = fiscalByMonth[month];
      // Regime de caixa: a receita do mês é o pagamento da Amazon que caiu na conta (royalties de 2 meses antes).
      const cash = useSimples && exp.fiscal && exp.fiscal.regime === 'caixa';
      const h = cash ? (f && !f.missing ? { totalBrl: f.netRev, grossBrl: f.grossRev, usTaxBrl: Math.max(0, f.grossRev - f.netRev) } : null) : revenueByMonth[month];
      const revenue = h ? h.totalBrl : 0;
      const gross = h ? h.grossBrl : 0;
      const usTax = h ? h.usTaxBrl : 0;
      const taxBaseValue = exp.taxBase === 'gross' ? gross : revenue;
      // Competência com mês em aberto: o painel do Simples usa a projeção do mês inteiro; aqui a receita
      // é só a já realizada, então o DAS acompanha a mesma proporção.
      const dasScale = !cash && f && f.projected && f.revenue > 0 && h ? Math.min(1, (exp.fiscal.revenueBase === 'received' ? revenue : gross) / f.revenue) : 1;
      const tax = useSimples ? (f ? f.das * dasScale : 0) : taxBaseValue * exp.taxRate;
      // Pró-labore bruto é despesa da empresa (INSS e IRRF saem dele, retidos de você).
      // CPP de 20% só existe com receita no Anexo IV.
      const prolabore = useSimples && f ? f.prolabore : 0;
      const cpp = useSimples && f ? f.cpp : 0;
      const payroll = prolabore + cpp;
      const items = exp.items
        .map((it) => ({ item: it, value: KDP.expenseAmountInMonth(it, month, gross) }))
        .filter((x) => x.value > 0);
      const costs = items.reduce((s, x) => s + x.value, 0);
      const fixedCosts = items.filter((x) => x.item.category === 'fixa').reduce((s, x) => s + x.value, 0);
      return {
        month, hasData: !!h, future: !!(f && f.future), srcMonth: f ? f.srcMonth : null, received: !!(f && f.receivedSet), gross, usTax, revenue, tax, payroll, prolabore, cpp,
        prolaboreWithheld: useSimples && f ? f.inss + f.irrf : 0, prolaboreNet: useSimples && f ? f.prolaboreNet : 0,
        irpjInDas: useSimples && f ? f.irpjInDas * dasScale : 0,
        costs, fixedCosts, variableCosts: costs - fixedCosts, items, profit: revenue - tax - payroll - costs,
      };
    });

    const totals = rows.reduce((acc, r) => {
      acc.revenue += r.revenue; acc.tax += r.tax; acc.payroll += r.payroll; acc.costs += r.costs; acc.profit += r.profit; acc.gross += r.gross;
      return acc;
    }, { revenue: 0, tax: 0, payroll: 0, costs: 0, profit: 0, gross: 0 });

    return { expenses: exp, rows, totals, simples: useSimples };
  };

  // ───────────────────────── UI ─────────────────────────

  function esc(str) {
    return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  const money = (v) => KDP.fmtBRL(v);
  const signed = (v) => `<span style="color:${v < 0 ? 'var(--danger)' : 'var(--kenp)'}">${KDP.fmtBRL(v)}</span>`;

  function itemSchedule(it) {
    const start = it.start ? KDP.formatMonthLabel(it.start) : '—';
    if (it.kind === 'once') return `Em ${start}`;
    if (it.kind === 'annual') return `Todo ano desde ${start}`;
    if (it.kind === 'percent') return Number(it.count) > 0 ? `${it.count} mês(es) desde ${start}` : `Todo mês desde ${start}`;
    return Number(it.count) > 0 ? `${it.count}× desde ${start}` : `Todo mês desde ${start}`;
  }

  /**
   * ctx: { root, analysis, selectedMonth, expenses, onChange(newExpenses) }
   */
  KDP.renderExpensesTab = function (ctx) {
    const root = ctx.root;
    if (!root) return;
    const history = (ctx.analysis && ctx.analysis.monthlyHistory) || [];
    const exp0 = KDP.normalizeExpenses(ctx.expenses);
    const fiscalRows = KDP.computeFiscal && exp0.taxMode === 'simples' ? KDP.computeFiscal(ctx.analysis, exp0.fiscal).rows : null;
    const pnl = KDP.computeCompanyPnl(history, ctx.expenses, fiscalRows);
    const exp = pnl.expenses;
    const simples = pnl.simples;
    const sel = pnl.rows.find((r) => r.month === ctx.selectedMonth) ||
      { month: ctx.selectedMonth, revenue: 0, tax: 0, payroll: 0, costs: 0, profit: 0, items: [] };
    const taxPct = String(Math.round(exp.taxRate * 10000) / 100).replace('.', ',');
    const baseLabel = exp.taxBase === 'gross' ? 'receita bruta' : 'receita líquida (após retenção EUA)';
    const taxLabel = simples ? 'DAS (Simples)' : `Imposto (${taxPct}%)`;
    const contracted = exp.items
      .filter((i) => i.active !== false)
      .reduce((s, i) => s + (KDP.expenseContractTotal(i) || 0), 0);

    root.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Resultado da empresa — ${esc(KDP.formatMonthLabel(sel.month))}</h3>
            <p class="panel-subtitle">${simples
              ? `${exp.fiscal && exp.fiscal.regime === 'caixa' ? 'Pagamento da Amazon que caiu na conta no mês (royalties de 2 meses antes)' : 'Royalties líquidos do mês (após a retenção dos EUA)'} − DAS − pró-labore bruto − despesas = lucro que pode virar distribuição.`
              : `Royalties do mês − imposto (${taxPct}% sobre a ${baseLabel}) − despesas da empresa`}</p>
          </div>
        </div>
        <div class="mini-stats ${simples ? 'fiscal-stats' : ''}">
          <div class="mini-stat"><small>${exp.fiscal && exp.fiscal.regime === 'caixa' ? 'Recebido da Amazon' + (sel.srcMonth ? ' (royalties de ' + esc(KDP.formatMonthLabel(sel.srcMonth)) + ')' : '') : 'Receita líquida KDP'}</small><strong class="tabular">${money(sel.revenue)}</strong></div>
          <div class="mini-stat"><small>${taxLabel}</small><strong class="tabular" style="color:var(--danger)">-${money(sel.tax)}</strong></div>
          ${simples ? `<div class="mini-stat"><small>Pró-labore bruto${sel.cpp ? ' + CPP' : ''}</small><strong class="tabular" style="color:var(--danger)">-${money(sel.payroll)}</strong>
            <div class="curr-tags">você recebe ${money(sel.prolaboreNet || 0)} · INSS/IRRF retidos ${money(sel.prolaboreWithheld || 0)}</div></div>` : ''}
          <div class="mini-stat"><small>Despesas do mês</small><strong class="tabular" style="color:var(--danger)">-${money(sel.costs)}</strong>
            <div class="curr-tags">fixas ${money(sel.fixedCosts || 0)} · variáveis ${money(sel.variableCosts || 0)}</div></div>
          <div class="mini-stat"><small>Lucro do mês</small><strong class="tabular">${signed(sel.profit)}</strong></div>
        </div>

        <div class="exp-tax-row">
          <label class="exp-field">
            <span>Imposto na DRE</span>
            <select id="expTaxMode" class="select">
              <option value="simples" ${simples ? 'selected' : ''}>Simples Nacional (DAS do painel Fator R)</option>
              <option value="flat" ${simples ? '' : 'selected'}>Percentual fixo</option>
            </select>
          </label>
          ${simples ? '<p class="exp-hint">O DAS e o pró-labore vêm do painel “Simples Nacional e pró-labore”, calculados sobre a receita bruta com a alíquota de cada CNAE. Só entram os meses desde o início da empresa.</p>' : `
          <label class="exp-field">
            <span>Imposto sobre a receita (%)</span>
            <input type="text" inputmode="decimal" id="expTaxRate" class="input tabular" value="${taxPct}" placeholder="6" />
          </label>
          <label class="exp-field">
            <span>Calcular sobre</span>
            <select id="expTaxBase" class="select">
              <option value="net" ${exp.taxBase === 'net' ? 'selected' : ''}>Receita líquida (após retenção EUA)</option>
              <option value="gross" ${exp.taxBase === 'gross' ? 'selected' : ''}>Receita bruta (faturado — base do Simples)</option>
            </select>
          </label>
          <p class="exp-hint">Percentual único sobre todos os meses. Para o cálculo com Fator R, use “Simples Nacional”.</p>`}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Despesas da empresa</h3>
            <p class="panel-subtitle">Total contratado (itens ativos com fim definido): <strong>${money(contracted)}</strong></p>
          </div>
          <button class="btn btn-sm btn-primary" id="expAddBtn">+ Nova despesa</button>
        </div>

        <form id="expForm" class="exp-form hidden" autocomplete="off">
          <input type="hidden" name="id" />
          <label class="exp-field exp-grow"><span>Descrição</span><input class="input" name="name" required maxlength="80" placeholder="Ex.: Mensalidade contabilidade" /></label>
          <label class="exp-field"><span>Tipo</span>
            <select class="select" name="kind">
              <option value="monthly">Mensal / parcela</option>
              <option value="once">Única</option>
              <option value="annual">Anual</option>
              <option value="percent">% do faturamento</option>
            </select></label>
          <label class="exp-field"><span class="exp-amount-label">Valor (R$)</span><input class="input tabular" name="amount" required inputmode="decimal" placeholder="0,00" /></label>
          <label class="exp-field"><span>Categoria</span>
            <select class="select" name="category">
              <option value="fixa">Fixa (entra na reserva)</option>
              <option value="variavel">Variável</option>
            </select></label>
          <label class="exp-field exp-count"><span>Nº de meses</span><input class="input tabular" name="count" type="number" min="1" step="1" placeholder="sem fim" /></label>
          <label class="exp-field"><span>Início</span><input class="input" name="start" type="month" required /></label>
          <label class="exp-field exp-grow"><span>Observação</span><input class="input" name="note" maxlength="240" placeholder="opcional" /></label>
          <div class="exp-form-actions">
            <button type="button" class="btn btn-sm" id="expCancel">Cancelar</button>
            <button type="submit" class="btn btn-sm btn-primary">Salvar</button>
          </div>
        </form>

        <div class="table-wrap">
          <table class="exp-table">
            <thead><tr>
              <th>Ativa</th><th>Despesa</th><th>Tipo</th><th>Categoria</th><th>Quando</th>
              <th class="num">Valor</th><th class="num">Neste mês</th><th class="num">Total</th><th></th>
            </tr></thead>
            <tbody>
              ${exp.items.length ? exp.items.map((it) => {
                const total = KDP.expenseContractTotal(it);
                return `
                <tr class="${it.active === false ? 'exp-off' : ''}">
                  <td><input type="checkbox" data-exp-toggle="${esc(it.id)}" ${it.active === false ? '' : 'checked'} aria-label="Ativa" /></td>
                  <td><strong>${esc(it.name)}</strong>${it.note ? `<div class="curr-tags exp-note">${esc(it.note)}</div>` : ''}</td>
                  <td>${KIND_LABEL[it.kind] || it.kind}</td>
                  <td><span class="pill ${it.category === 'fixa' ? 'pill-primary' : 'pill-ebook'}">${CAT_LABEL[it.category] || it.category}</span></td>
                  <td>${esc(itemSchedule(it))}</td>
                  <td class="num tabular">${it.kind === 'percent' ? KDP.fmtDec(it.amount, 2) + '%' : money(it.amount)}</td>
                  <td class="num tabular">${(() => { const v = KDP.expenseAmountInMonth(it, sel.month, sel.gross || 0); return v > 0 ? money(v) : '—'; })()}</td>
                  <td class="num tabular">${total == null ? '—' : money(total)}</td>
                  <td class="num" style="white-space:nowrap">
                    <button class="btn btn-sm" data-exp-edit="${esc(it.id)}">Editar</button>
                    <button class="btn btn-sm btn-danger-ghost" data-exp-del="${esc(it.id)}">Excluir</button>
                  </td>
                </tr>`;
              }).join('') : '<tr><td colspan="9" style="text-align:center;color:var(--text-muted)">Nenhuma despesa cadastrada.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Resultado mês a mês</h3>
            <p class="panel-subtitle">Meses com royalties guardados ou com despesas lançadas</p>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr>
              <th>Mês</th><th class="num">Receita líquida</th><th class="num">${taxLabel}</th>
              ${simples ? '<th class="num">Pró-labore bruto</th>' : ''}<th class="num">Despesas</th><th class="num">Lucro</th>
            </tr></thead>
            <tbody>
              ${pnl.rows.slice().reverse().map((r) => `
                <tr${r.month === sel.month ? ' class="row-current"' : ''}>
                  <td><strong>${esc(KDP.formatMonthLabel(r.month))}</strong>${r.future ? ' <span class="curr-tags">a receber</span>' : ''}${r.hasData ? '' : ' <span class="curr-tags">sem royalties guardados</span>'}${r.srcMonth && exp.fiscal && exp.fiscal.regime === 'caixa' ? `<div class="curr-tags">pagamento dos royalties de ${esc(KDP.formatMonthLabel(r.srcMonth))}${r.received ? ' (valor real)' : ''}</div>` : ''}</td>
                  <td class="num tabular">${money(r.revenue)}</td>
                  <td class="num tabular" style="color:var(--danger)">${r.tax > 0 ? '-' + money(r.tax) : '—'}</td>
                  ${simples ? `<td class="num tabular" style="color:var(--danger)">${r.payroll > 0 ? '-' + money(r.payroll) : '—'}</td>` : ''}
                  <td class="num tabular" style="color:var(--danger)">${r.costs > 0 ? '-' + money(r.costs) : '—'}</td>
                  <td class="num tabular val-total">${signed(r.profit)}</td>
                </tr>`).join('')}
            </tbody>
            <tfoot>
              <tr class="summary-row">
                <td><strong>Total</strong></td>
                <td class="num tabular">${money(pnl.totals.revenue)}</td>
                <td class="num tabular" style="color:var(--danger)">-${money(pnl.totals.tax)}</td>
                ${simples ? `<td class="num tabular" style="color:var(--danger)">-${money(pnl.totals.payroll)}</td>` : ''}
                <td class="num tabular" style="color:var(--danger)">-${money(pnl.totals.costs)}</td>
                <td class="num tabular val-total">${signed(pnl.totals.profit)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    `;

    // ── eventos ──
    const commit = (next) => ctx.onChange(KDP.normalizeExpenses(next));
    const clone = () => JSON.parse(JSON.stringify(exp));

    root.querySelector('#expTaxMode').addEventListener('change', (e) => {
      const next = clone(); next.taxMode = e.target.value; commit(next);
    });
    const taxInput = root.querySelector('#expTaxRate');
    if (taxInput) taxInput.addEventListener('change', () => {
      const v = KDP.parseLocaleNumber(taxInput.value);
      if (!Number.isFinite(v) || v < 0 || v > 100) { taxInput.value = taxPct; return; }
      const next = clone(); next.taxRate = v / 100; commit(next);
    });
    const taxBaseSel = root.querySelector('#expTaxBase');
    if (taxBaseSel) taxBaseSel.addEventListener('change', (e) => {
      const next = clone(); next.taxBase = e.target.value; commit(next);
    });

    const form = root.querySelector('#expForm');
    const countField = form.querySelector('.exp-count');
    const amountLabel = form.querySelector('.exp-amount-label');
    const syncKind = () => {
      const k = form.kind.value;
      countField.classList.toggle('hidden', k !== 'monthly' && k !== 'percent');
      amountLabel.textContent = k === 'percent' ? 'Percentual (%)' : 'Valor (R$)';
      form.amount.placeholder = k === 'percent' ? '10' : '0,00';
    };
    form.kind.addEventListener('change', () => { if (form.kind.value === 'percent') form.category.value = 'variavel'; });
    form.kind.addEventListener('change', syncKind);

    const openForm = (it) => {
      form.reset();
      form.id.value = it ? it.id : '';
      form.name.value = it ? it.name : '';
      form.amount.value = it ? KDP.fmtDec(it.amount, 2) : '';
      form.kind.value = it ? it.kind : 'monthly';
      form.category.value = it ? (it.category || 'fixa') : 'fixa';
      form.count.value = it && it.count ? it.count : '';
      form.start.value = it ? it.start : (ctx.selectedMonth || '');
      form.note.value = it && it.note ? it.note : '';
      syncKind();
      form.classList.remove('hidden');
      form.name.focus();
    };
    root.querySelector('#expAddBtn').addEventListener('click', () => openForm(null));
    root.querySelector('#expCancel').addEventListener('click', () => form.classList.add('hidden'));

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const amount = KDP.parseLocaleNumber(form.amount.value);
      if (!Number.isFinite(amount) || amount <= 0 || (form.kind.value === 'percent' && amount > 100)) { form.amount.focus(); return; }
      if (!/^\d{4}-\d{2}$/.test(form.start.value)) { form.start.focus(); return; }
      const next = clone();
      const id = form.id.value || `exp_${Date.now().toString(36)}`;
      const prev = next.items.find((i) => i.id === id);
      const item = {
        id,
        name: form.name.value.trim(),
        amount: Math.round(amount * 100) / 100,
        kind: form.kind.value,
        count: (form.kind.value === 'monthly' || form.kind.value === 'percent') && Number(form.count.value) > 0 ? Math.floor(Number(form.count.value)) : null,
        category: form.category.value === 'variavel' ? 'variavel' : 'fixa',
        start: form.start.value,
        active: prev ? prev.active !== false : true,
        note: form.note.value.trim(),
      };
      if (prev) Object.assign(prev, item); else next.items.push(item);
      commit(next);
    });

    root.querySelectorAll('[data-exp-edit]').forEach((b) => b.addEventListener('click', () => {
      openForm(exp.items.find((i) => i.id === b.dataset.expEdit));
    }));
    root.querySelectorAll('[data-exp-del]').forEach((b) => b.addEventListener('click', () => {
      const it = exp.items.find((i) => i.id === b.dataset.expDel);
      if (!it || !confirm(`Excluir a despesa "${it.name}"?`)) return;
      const next = clone(); next.items = next.items.filter((i) => i.id !== it.id); commit(next);
    }));
    root.querySelectorAll('[data-exp-toggle]').forEach((c) => c.addEventListener('change', () => {
      const next = clone();
      const it = next.items.find((i) => i.id === c.dataset.expToggle);
      if (it) { it.active = c.checked; commit(next); }
    }));
  };
})(window);
