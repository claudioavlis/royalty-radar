(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  function formatCurrenciesMap(map) {
    return Object.entries(map || {})
      .filter(([, v]) => Math.abs(v) > 0.001)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([c, v]) => `${c} ${v.toFixed(2).replace('.', ',')}`)
      .join(' | ');
  }

  KDP.exportReportToExcel = function (analysis, dataset) {
    if (!global.XLSX) {
      alert('Biblioteca XLSX indisponível para exportação.');
      return;
    }
    const XLSX = global.XLSX;
    const wb = XLSX.utils.book_new();
    const r2 = (n) => Math.round((n || 0) * 100) / 100;

    const p = analysis.projection;
    const t = analysis.totals;
    const taxPctLabel = `${Math.round(analysis.usTaxRate * 100)}%`;

    // 1. Aba Resumo & Projeção
    const summaryRows = [
      ['Royalty Radar — Relatório Executivo'],
      ['Arquivo Fonte', dataset.fileName],
      ['Mês Analisado', analysis.selectedMonthLabel],
      ['Período do Arquivo', `${KDP.formatDateBR(dataset.minDate)} a ${KDP.formatDateBR(dataset.maxDate)}`],
      ['Dólar de Fechamento (USD/BRL)', Number(analysis.fxInfo.usdBrl.toFixed(4)), analysis.fxInfo.closingDate ? `Ref. ${KDP.formatDateBR(analysis.fxInfo.closingDate)} (${analysis.fxInfo.source})` : analysis.fxInfo.source],
      ['Retenção EUA (Amazon.com)', analysis.applyUsTax ? `${taxPctLabel} aplicada` : 'Desativada'],
      [],
      ['INDICADORES DO MÊS SELECIONADO', 'Valor'],
      ['Faturamento Bruto (BRL est.)', r2(t.grossBrl)],
      [`Retenção EUA -${taxPctLabel} Amazon.com (BRL)`, r2(-t.usTaxBrl)],
      ['Faturamento Líquido a Receber (BRL est.)', r2(t.totalBrl)],
      ['— Livros Pagos Líquido (BRL est.)', r2(t.paidBrl)],
      ['— Páginas KENP Líquido (BRL est.)', r2(t.kenpBrl)],
      ['Amazon.com Bruto (BRL)', r2(analysis.usStoreSummary.grossBrl)],
      [`Amazon.com Líquido após -${taxPctLabel} (BRL)`, r2(analysis.usStoreSummary.totalBrl)],
      ['Pedidos Pagos (líquidos)', t.paidNet],
      ['Pedidos Pagos (brutos)', t.paidSold],
      ['Reembolsos (pagos)', t.paidRefunds],
      ['Pedidos Grátis (promoção)', t.freeNet],
      ['Total de Pedidos Processados', t.totalOrders],
      ['Páginas KENP Lidas', Math.round(t.kenpPages)],
      [],
      ['PROJEÇÃO DE FATURAMENTO LÍQUIDO DO MÊS', 'Líquido (BRL)', 'Média Diária (BRL)', 'Premissa'],
      ['Cenário Conservador', r2(p.conservative), r2(p.avgClosed.totalBrl), `Média dos ${p.closedCount} dias fechados × ${p.totalDaysInMonth} dias`],
      ['Cenário Base / Realista', r2(p.base), r2(p.baseAvgDay), `Ritmo atual (${p.elapsedEffectiveDays.toFixed(2)} dias) × ${p.totalDaysInMonth} dias`],
      ['Cenário Otimista (Tendência Recente)', r2(p.optimistic), r2(p.optimistic / p.totalDaysInMonth), `Acumulado + dias restantes no ritmo recente`],
    ];
    const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSummary['!cols'] = [{ wch: 42 }, { wch: 20 }, { wch: 24 }, { wch: 48 }];
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumo e Projeção');

    // 2. Aba Diário (Livros Pagos + KENP + Retenção EUA + Líquido)
    const dailyRows = analysis.daily.map((d) => ({
      Data: KDP.formatDateBR(d.date),
      'Pedidos Pagos (Líq.)': d.paidNet,
      'Pedidos Grátis': d.freeNet,
      'Total Pedidos': d.totalOrders,
      'Páginas KENP': Math.round(d.kenpPages),
      'Moedas Originais (Pagos)': formatCurrenciesMap(d.currencies),
      'Livros Pagos Bruto (BRL)': r2(d.paidGrossBrl),
      'KENP Bruto (BRL)': r2(d.kenpGrossBrl),
      'Total Bruto (BRL)': r2(d.grossBrl),
      [`Retenção EUA -${taxPctLabel} (BRL)`]: r2(-d.usTaxBrl),
      'Total Líquido (BRL)': r2(d.totalBrl),
    }));
    dailyRows.push({
      Data: 'TOTAL DO MÊS',
      'Pedidos Pagos (Líq.)': t.paidNet,
      'Pedidos Grátis': t.freeNet,
      'Total Pedidos': t.totalOrders,
      'Páginas KENP': Math.round(t.kenpPages),
      'Moedas Originais (Pagos)': formatCurrenciesMap(analysis.paidCurrenciesTotal),
      'Livros Pagos Bruto (BRL)': r2(t.paidGrossBrl),
      'KENP Bruto (BRL)': r2(t.kenpGrossBrl),
      'Total Bruto (BRL)': r2(t.grossBrl),
      [`Retenção EUA -${taxPctLabel} (BRL)`]: r2(-t.usTaxBrl),
      'Total Líquido (BRL)': r2(t.totalBrl),
    });
    const wsDaily = XLSX.utils.json_to_sheet(dailyRows);
    wsDaily['!cols'] = [{ wch: 15 }, { wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 34 }, { wch: 22 }, { wch: 18 }, { wch: 18 }, { wch: 22 }, { wch: 20 }];
    XLSX.utils.book_append_sheet(wb, wsDaily, 'Relatório Diário');

    // 3. Aba Por Escritor
    const authorRows = analysis.authorsMonth.map((a) => ({
      Escritor: a.author,
      'Pedidos Pagos (Líq.)': a.paidNet,
      'Vendas Brutas': a.paidSold,
      'Reembolsos': a.paidRefunds,
      'Pedidos Grátis': a.freeNet,
      'Total Pedidos': a.totalOrders,
      'Páginas KENP': Math.round(a.kenpPages),
      '% KENP': t.kenpPages > 0 ? Number(((a.kenpPages / t.kenpPages) * 100).toFixed(2)) : 0,
      'Bruto (BRL)': r2(a.grossBrl),
      [`Retenção EUA -${taxPctLabel} (BRL)`]: r2(-a.usTaxBrl),
      'Líquido (BRL)': r2(a.totalBrl),
      '% Receita Líq.': t.totalBrl > 0 ? Number(((a.totalBrl / t.totalBrl) * 100).toFixed(2)) : 0,
    }));
    authorRows.push({
      Escritor: 'TOTAL',
      'Pedidos Pagos (Líq.)': t.paidNet,
      'Vendas Brutas': t.paidSold,
      'Reembolsos': t.paidRefunds,
      'Pedidos Grátis': t.freeNet,
      'Total Pedidos': t.totalOrders,
      'Páginas KENP': Math.round(t.kenpPages),
      '% KENP': 100,
      'Bruto (BRL)': r2(t.grossBrl),
      [`Retenção EUA -${taxPctLabel} (BRL)`]: r2(-t.usTaxBrl),
      'Líquido (BRL)': r2(t.totalBrl),
      '% Receita Líq.': 100,
    });
    const wsAuthors = XLSX.utils.json_to_sheet(authorRows);
    wsAuthors['!cols'] = [{ wch: 24 }, { wch: 18 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 16 }, { wch: 22 }, { wch: 18 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, wsAuthors, 'Por Escritor');

    // 4. Aba Por Livro
    const bookRows = analysis.booksMonth.map((b) => ({
      Título: b.title,
      Escritor: b.author,
      'Pedidos Pagos': b.paidNet,
      'Pedidos Grátis': b.freeNet,
      'Páginas KENP': Math.round(b.kenpPages),
      'Bruto (BRL)': r2(b.grossBrl),
      [`Retenção EUA -${taxPctLabel} (BRL)`]: r2(-b.usTaxBrl),
      'Líquido (BRL)': r2(b.totalBrl),
    }));
    const wsBooks = XLSX.utils.json_to_sheet(bookRows);
    wsBooks['!cols'] = [{ wch: 44 }, { wch: 20 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 22 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, wsBooks, 'Por Livro');

    // 5. Aba Por Loja (destacando -30% Amazon.com)
    const shopRows = analysis.marketplacesMonth.map((s) => ({
      Loja: s.marketplace,
      País: s.meta.label,
      'Pedidos Pagos': s.paidNet,
      'Pedidos Grátis': s.freeNet,
      'Páginas KENP': Math.round(s.kenpPages),
      'Taxa KENP (BRL/pág.)': Number(s.effectiveKenpRate.toFixed(5)),
      'Royalties Originais': formatCurrenciesMap(s.currencies),
      'Bruto (BRL)': r2(s.grossBrl),
      [`Retenção EUA -${taxPctLabel} (BRL)`]: r2(-s.usTaxBrl),
      'Líquido (BRL)': r2(s.totalBrl),
      '% Líquido': Number((s.share * 100).toFixed(2)),
    }));
    const wsShops = XLSX.utils.json_to_sheet(shopRows);
    wsShops['!cols'] = [{ wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 18 }, { wch: 22 }, { wch: 16 }, { wch: 22 }, { wch: 18 }, { wch: 12 }];
    XLSX.utils.book_append_sheet(wb, wsShops, 'Por Loja');

    // 6. Aba Histórico Mensal (com USD de fechamento de cada mês)
    const histRows = analysis.monthlyHistory.map((m) => ({
      Mês: m.label,
      'USD Fechamento': Number(m.usdBrl.toFixed(4)),
      'Data Câmbio': m.usdClosingDate ? KDP.formatDateBR(m.usdClosingDate) : '—',
      'Ped. Pagos': m.paidNet,
      'Ped. Grátis': m.freeNet,
      'Páginas KENP': Math.round(m.kenpPages),
      'Bruto (BRL)': r2(m.grossBrl),
      [`Retenção EUA -${taxPctLabel} (BRL)`]: r2(-m.usTaxBrl),
      'Líquido (BRL)': r2(m.totalBrl),
      'Média Líq./Dia': r2(m.avgPerDay),
      Base: m.statusLabel,
    }));
    const wsHist = XLSX.utils.json_to_sheet(histRows);
    wsHist['!cols'] = [{ wch: 18 }, { wch: 16 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 16 }, { wch: 22 }, { wch: 16 }, { wch: 16 }, { wch: 26 }];
    XLSX.utils.book_append_sheet(wb, wsHist, 'Histórico Mensal');

    const safeMonth = analysis.selectedMonth.replace(/[^0-9-]/g, '');
    XLSX.writeFile(wb, `Royalty_Radar_${safeMonth}.xlsx`);
  };
})(window);
