(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  const instances = {};

  function destroyChart(id) {
    if (instances[id]) {
      instances[id].destroy();
      delete instances[id];
    }
  }

  function getThemeColors() {
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    return {
      text: isLight ? '#334155' : '#94a3b8',
      textStrong: isLight ? '#0f172a' : '#f1f5f9',
      grid: isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.12)',
      tooltipBg: isLight ? '#0f172a' : '#0b1120',
      tooltipBorder: isLight ? '#334155' : '#334155',
    };
  }

  KDP.renderDailyChart = function (canvasId, analysis, mode) {
    destroyChart(canvasId);
    const canvas = document.getElementById(canvasId);
    if (!canvas || !global.Chart) return;
    const t = getThemeColors();
    const labels = analysis.daily.map((d) => KDP.formatShortDay(d.date));

    let datasets = [];
    let isStacked = true;
    let yFormatter = (v) => KDP.fmtBRL(v, 0);
    let tooltipFormatter = (ctx) => `${ctx.dataset.label}: ${KDP.fmtBRL(ctx.parsed.y)}`;

    if (mode === 'kenp') {
      isStacked = false;
      yFormatter = (v) => KDP.fmtInt(v);
      tooltipFormatter = (ctx) => `${ctx.dataset.label}: ${KDP.fmtInt(ctx.parsed.y)} págs.`;
      datasets = [
        {
          label: 'Páginas KENP',
          data: analysis.daily.map((d) => Math.round(d.kenpPages)),
          backgroundColor: 'rgba(16, 185, 129, 0.82)',
          hoverBackgroundColor: '#10b981',
          borderRadius: 6,
          maxBarThickness: 38,
        },
      ];
    } else if (mode === 'orders') {
      isStacked = true;
      yFormatter = (v) => KDP.fmtInt(v);
      tooltipFormatter = (ctx) => `${ctx.dataset.label}: ${KDP.fmtInt(ctx.parsed.y)}`;
      datasets = [
        {
          label: 'Pedidos Pagos (líq.)',
          data: analysis.daily.map((d) => d.paidNet),
          backgroundColor: '#f59e0b',
          borderRadius: 4,
          maxBarThickness: 38,
        },
        {
          label: 'Pedidos Grátis',
          data: analysis.daily.map((d) => d.freeNet),
          backgroundColor: 'rgba(168, 85, 247, 0.78)',
          borderRadius: 6,
          maxBarThickness: 38,
        },
      ];
    } else {
      // revenue stacked
      datasets = [
        {
          label: 'Livros Pagos (eBook)',
          data: analysis.daily.map((d) => Number(d.paidBrl.toFixed(2))),
          backgroundColor: '#f59e0b',
          hoverBackgroundColor: '#fbbf24',
          borderRadius: 4,
          maxBarThickness: 38,
        },
        {
          label: 'Páginas Lidas (KENP)',
          data: analysis.daily.map((d) => Number(d.kenpBrl.toFixed(2))),
          backgroundColor: '#10b981',
          hoverBackgroundColor: '#34d399',
          borderRadius: 6,
          maxBarThickness: 38,
        },
      ];
    }

    instances[canvasId] = new global.Chart(canvas, {
      type: 'bar',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'end',
            labels: { color: t.text, usePointStyle: true, boxWidth: 8, padding: 14, font: { size: 12 } },
          },
          tooltip: {
            backgroundColor: t.tooltipBg,
            borderColor: t.tooltipBorder,
            borderWidth: 1,
            padding: 12,
            titleColor: '#f8fafc',
            bodyColor: '#e2e8f0',
            callbacks: {
              label: tooltipFormatter,
              footer: (items) => {
                if (mode === 'revenue' && items.length > 1) {
                  const sum = items.reduce((acc, i) => acc + i.parsed.y, 0);
                  return `Total do dia: ${KDP.fmtBRL(sum)}`;
                }
                if (mode === 'orders' && items.length > 1) {
                  const sum = items.reduce((acc, i) => acc + i.parsed.y, 0);
                  return `Total de pedidos: ${KDP.fmtInt(sum)}`;
                }
                return '';
              },
            },
          },
        },
        scales: {
          x: {
            stacked: isStacked,
            grid: { display: false },
            ticks: { color: t.text, font: { size: 11 } },
          },
          y: {
            stacked: isStacked,
            beginAtZero: true,
            grid: { color: t.grid },
            ticks: { color: t.text, font: { size: 11 }, callback: yFormatter },
          },
        },
      },
    });
  };

  KDP.renderSourcesDonut = function (canvasId, analysis) {
    destroyChart(canvasId);
    const canvas = document.getElementById(canvasId);
    if (!canvas || !global.Chart) return;
    const t = getThemeColors();
    const total = analysis.totals.totalBrl || 1;
    const kenpVal = Number(analysis.totals.kenpBrl.toFixed(2));
    const paidVal = Number(analysis.totals.paidBrl.toFixed(2));

    instances[canvasId] = new global.Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: ['Kindle+ (KENP)', 'Livros Pagos (eBook)'],
        datasets: [
          {
            data: [kenpVal, paidVal],
            backgroundColor: ['#10b981', '#f59e0b'],
            borderWidth: 0,
            hoverOffset: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: { color: t.text, usePointStyle: true, padding: 14, font: { size: 12 } },
          },
          tooltip: {
            backgroundColor: t.tooltipBg,
            padding: 10,
            callbacks: {
              label: (ctx) => `${ctx.label}: ${KDP.fmtBRL(ctx.parsed)} (${KDP.fmtPct(ctx.parsed / total)})`,
            },
          },
        },
      },
    });
  };

  KDP.renderShopsDonut = function (canvasId, analysis) {
    destroyChart(canvasId);
    const canvas = document.getElementById(canvasId);
    if (!canvas || !global.Chart) return;
    const t = getThemeColors();
    const total = analysis.totals.totalBrl || 1;

    const top = analysis.marketplacesMonth.slice(0, 5);
    const rest = analysis.marketplacesMonth.slice(5);
    const labels = top.map((s) => s.meta.label);
    const data = top.map((s) => Number(s.totalBrl.toFixed(2)));
    const colors = top.map((s) => s.meta.color);

    if (rest.length > 0) {
      const restSum = rest.reduce((acc, s) => acc + s.totalBrl, 0);
      if (restSum > 0.01) {
        labels.push('Outras lojas');
        data.push(Number(restSum.toFixed(2)));
        colors.push('#64748b');
      }
    }

    instances[canvasId] = new global.Chart(canvas, {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{ data, backgroundColor: colors, borderWidth: 0, hoverOffset: 6 }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: { color: t.text, usePointStyle: true, padding: 12, font: { size: 11 } },
          },
          tooltip: {
            backgroundColor: t.tooltipBg,
            padding: 10,
            callbacks: {
              label: (ctx) => `${ctx.label}: ${KDP.fmtBRL(ctx.parsed)} (${KDP.fmtPct(ctx.parsed / total)})`,
            },
          },
        },
      },
    });
  };

  KDP.renderMonthlyChart = function (canvasId, analysis) {
    destroyChart(canvasId);
    const canvas = document.getElementById(canvasId);
    if (!canvas || !global.Chart) return;
    const t = getThemeColors();

    const labels = analysis.monthlyHistory.map((m) => m.label);
    const realized = analysis.monthlyHistory.map((m) => Number(m.totalBrl.toFixed(2)));
    const projectedExtra = analysis.monthlyHistory.map((m) => {
      if (m.month === analysis.selectedMonth && analysis.projection.isPartial) {
        return Number(Math.max(0, analysis.projection.base - m.totalBrl).toFixed(2));
      }
      return 0;
    });

    instances[canvasId] = new global.Chart(canvas, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Realizado / Acumulado',
            data: realized,
            backgroundColor: '#6366f1',
            hoverBackgroundColor: '#818cf8',
            borderRadius: 6,
            maxBarThickness: 56,
          },
          {
            label: 'Projeção Restante (Base)',
            data: projectedExtra,
            backgroundColor: 'rgba(99, 102, 241, 0.28)',
            borderColor: '#818cf8',
            borderWidth: 1.5,
            borderRadius: 6,
            maxBarThickness: 56,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'end',
            labels: { color: t.text, usePointStyle: true, boxWidth: 8, font: { size: 12 } },
          },
          tooltip: {
            backgroundColor: t.tooltipBg,
            padding: 12,
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${KDP.fmtBRL(ctx.parsed.y)}`,
              footer: (items) => {
                const sum = items.reduce((a, b) => a + b.parsed.y, 0);
                return items.some((i) => i.datasetIndex === 1 && i.parsed.y > 0)
                  ? `Total Projetado: ${KDP.fmtBRL(sum)}`
                  : '';
              },
            },
          },
        },
        scales: {
          x: { stacked: true, grid: { display: false }, ticks: { color: t.text } },
          y: {
            stacked: true,
            beginAtZero: true,
            grid: { color: t.grid },
            ticks: { color: t.text, callback: (v) => KDP.fmtBRL(v, 0) },
          },
        },
      },
    });
  };
})(window);
