(function (global) {
  'use strict';
  const KDP = (global.KDPAnalytics = global.KDPAnalytics || {});

  // ═══════════════════════════════════════════════════
  // Catálogo: livros com capa, agrupados por série, com filtros.
  // Série, volume e idioma são detectados pelo título e podem ser corrigidos
  // (meta.catalog). Capas: só as enviadas pelo usuário (doc "covers"); nada é buscado no site da Amazon.
  // ═══════════════════════════════════════════════════

  const LANGS = { pt: 'Português', en: 'Inglês', es: 'Espanhol', de: 'Alemão', fr: 'Francês', it: 'Italiano', other: 'Outro' };
  const MONTHS_PT = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

  const ui = { year: 'ALL', month: 'ALL', author: 'ALL', type: 'ALL', lang: 'ALL', shop: 'ALL', search: '', sort: 'value' };

  function norm(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function esc(str) {
    return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  const EDITION_RX = /\s*\((english|portuguese|spanish|german|french|italian) edition\)\s*$|\s*\(edi[cç][aã]o (em )?(portugu[eê]s|ingl[eê]s|espanhol)\)\s*$|\s*\(edici[oó]n (espa[nñ]ola|en espa[nñ]ol)\)\s*$/i;
  const SERIES_RX = /\(([^()]*?)\s*[-–—,:;]?\s*(?:livro|book|vol\.?|volume|libro|band|tome|parte|part|#)\s*(\d+)\s*\)\s*$/i;
  const SERIES_RX2 = /^(.*?)\s*[-–—:]\s*(?:livro|book|vol\.?|volume|libro)\s*(\d+)\s*$/i;

  function editionLang(title) {
    const m = String(title).match(EDITION_RX);
    if (!m) return null;
    const t = norm(m[0]);
    if (t.includes('english') || t.includes('ingles')) return 'en';
    if (t.includes('portugu')) return 'pt';
    if (t.includes('spanish') || t.includes('espan')) return 'es';
    if (t.includes('german')) return 'de';
    if (t.includes('french')) return 'fr';
    if (t.includes('italian')) return 'it';
    return null;
  }

  const STOP = {
    pt: ['o', 'a', 'os', 'as', 'de', 'do', 'da', 'dos', 'das', 'que', 'e', 'um', 'uma', 'nao', 'com', 'para', 'no', 'na', 'em', 'seu', 'sua', 'livro', 'serie', 'meu', 'minha', 'entre', 'sem', 'por'],
    en: ['the', 'of', 'and', 'to', 'in', 'my', 'his', 'her', 'a', 'an', 'book', 'series', 'with', 'for', 'from', 'by', 'on', 'your', 'love', 'who', 'that', 'mark', 'edition'],
    es: ['el', 'la', 'los', 'las', 'del', 'y', 'un', 'una', 'con', 'para', 'libro', 'por', 'su', 'en'],
  };
  function guessLang(title) {
    const ed = editionLang(title);
    if (ed) return ed;
    const words = norm(title).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(Boolean);
    const score = {};
    for (const [lang, list] of Object.entries(STOP)) score[lang] = words.filter((w) => list.includes(w)).length;
    if (/[ãõç]/i.test(title)) score.pt = (score.pt || 0) + 2;
    if (/[ñ¿¡]/i.test(title)) score.es = (score.es || 0) + 2;
    const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
    return best && best[1] > 0 ? best[0] : 'other';
  }

  function parseTitle(rawTitle) {
    let title = String(rawTitle || '').trim();
    const lang = editionLang(title);
    title = title.replace(EDITION_RX, '').trim();
    let series = null, vol = null, clean = title;
    let m = title.match(SERIES_RX);
    if (m && m[1].trim()) {
      series = m[1].trim().replace(/^(s[eé]rie|series|saga|trilogia|trilogy)\s+/i, (x) => x).replace(/\s+$/, '');
      vol = Number(m[2]);
      clean = title.slice(0, m.index).trim();
    } else if ((m = title.match(SERIES_RX2))) {
      series = m[1].trim(); vol = Number(m[2]); clean = title;
    }
    clean = clean.replace(/[:\-–—]\s*$/, '').trim();
    return { clean: clean || title, series, vol, lang };
  }

  const isEbookAsin = (a) => /^B0[0-9A-Z]{8}$/i.test(String(a || '').trim());

  /** Junta vendas + KENP em livros (chave = título sem edição + autor) */
  // ── Mapa de séries importado de planilha (meta.seriesMap) ──
  const LANG_CODES = {
    pt: 'pt', portugues: 'pt', portuguese: 'pt', en: 'en', ingles: 'en', english: 'en',
    es: 'es', espanhol: 'es', spanish: 'es', de: 'de', alemao: 'de', german: 'de',
    fr: 'fr', frances: 'fr', french: 'fr', it: 'it', italiano: 'it', italian: 'it',
  };
  const langCode = (v) => LANG_CODES[norm(v).replace(/[^a-z]/g, '')] || null;
  const NO_SERIES = new Set(['', '-', '—', 'nao', 'no', 'n', 'standalone', 'unico', 'livro unico', 'single', 'n/a', 'na', 'nenhuma']);

  /** Lê uma planilha (linhas = arrays) e devolve { byAsin, byTitle, count } */
  function parseSeriesSheet(rows) {
    const H = {
      title: /^(livro|nome do livro|titulo|title|nome)$/,
      asin: /asin/,
      flag: /^serie \(sim\/nao\)$|^e serie|^serie\?$/,
      series: /^(nome da serie|serie|series|series name|nome serie)$/,
      vol: /^(n[ºo°]? ?(na|da)? ?serie|numero|volume|vol\.?|book ?#?|livro n[ºo°]?)$/,
      lang: /^(idioma|language|lingua)$/,
      orig: /^obra original|^original/,
      tipo: /^tipo$|^original ou traducao/,
    };
    let hi = -1, col = {};
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      const c = {};
      (rows[i] || []).forEach((cell, j) => {
        const h = norm(cell);
        for (const [k, rx] of Object.entries(H)) if (c[k] === undefined && rx.test(h)) { c[k] = j; break; }
      });
      if (c.asin !== undefined && (c.series !== undefined || c.flag !== undefined)) { hi = i; col = c; break; }
    }
    if (hi < 0) throw new Error('Não achei as colunas "ASIN" e "Série"/"Nome da Série" na planilha.');
    const byAsin = {}, byTitle = {};
    let count = 0;
    for (const r of rows.slice(hi + 1)) {
      if (!r) continue;
      const get = (k) => (col[k] === undefined ? '' : String(r[col[k]] == null ? '' : r[col[k]]).trim());
      const asin = get('asin').toUpperCase().replace(/[^0-9A-Z]/g, '');
      const title = get('title');
      if (!asin && !title) continue;
      let series = get('series');
      const flag = norm(get('flag'));
      if (NO_SERIES.has(norm(series)) || (col.flag !== undefined && (flag === 'nao' || flag === 'no'))) series = '';
      const volM = get('vol').match(/\d+/);
      const e = { series, vol: volM ? Number(volM[0]) : null };
      const lc = langCode(get('lang'));
      if (lc) e.lang = lc;
      if (title) e.title = title;
      if (get('orig')) e.orig = get('orig');
      if (/^orig/.test(norm(get('tipo')))) e.original = true;
      if (asin) byAsin[asin] = e;
      if (title) byTitle[norm(title)] = e;
      count++;
    }
    if (!count) throw new Error('A planilha não tem linhas de livros.');
    return { byAsin, byTitle, count };
  }
  KDP.parseSeriesSheet = parseSeriesSheet;

  function buildBooks(dataset, catalogMeta, seriesMap) {
    const books = {};
    const keyOf = (title, author) => `${norm(String(title).replace(EDITION_RX, ''))}|${norm(author)}`;
    const touch = (title, author, asin) => {
      const key = keyOf(title, author);
      if (!books[key]) {
        const p = parseTitle(title);
        books[key] = { key, title: String(title).trim(), author: String(author).trim(), asins: new Set(), ebookAsin: null, parsed: p };
      }
      const b = books[key];
      if (asin) {
        b.asins.add(asin);
        if (!b.ebookAsin && isEbookAsin(asin)) b.ebookAsin = asin.toUpperCase();
      }
      return b;
    };
    for (const s of dataset.sales) touch(s.title, s.author, s.asin);
    for (const k of dataset.kenp) touch(k.title, k.author, k.asin);

    const sm = seriesMap && seriesMap.byAsin ? seriesMap : null;
    for (const b of Object.values(books)) {
      const o = (catalogMeta && catalogMeta[b.key]) || {};
      // ordem: correção manual > planilha de séries (ASIN, depois título) > título
      let m = null;
      if (sm) {
        for (const x of b.asins) { const k = String(x).toUpperCase(); if (sm.byAsin[k]) { m = sm.byAsin[k]; break; } }
        if (!m) m = sm.byTitle[norm(b.title)] || sm.byTitle[norm(String(b.title).replace(EDITION_RX, ''))] || null;
      }
      b.mapped = m;
      b.orig = (m && m.orig) || b.parsed.clean || b.title;
      b.isOriginal = m ? !!(m.original || norm(m.orig || '') === norm(b.title) || !m.orig) : true;
      b.auto = m
        ? { series: m.series || null, vol: m.vol || null, lang: m.lang || b.parsed.lang || guessLang(b.title) }
        : { series: b.parsed.series, vol: b.parsed.vol, lang: b.parsed.lang || guessLang(b.title) };
      b.series = o.series !== undefined ? (o.series || null) : b.auto.series;
      b.vol = o.vol !== undefined ? o.vol : b.auto.vol;
      b.lang = o.lang || b.auto.lang;
      b.displayTitle = o.title || b.parsed.clean;
      b.asin = o.asin || b.ebookAsin || [...b.asins][0] || '';
      b.override = o;
    }
    // idioma não detectado: usa o idioma mais comum do mesmo autor
    const byAuthor = {};
    for (const b of Object.values(books)) {
      if (b.lang === 'other' || b.override.lang || b.mapped) continue;
      const m = byAuthor[b.author] || (byAuthor[b.author] = {});
      m[b.lang] = (m[b.lang] || 0) + 1;
    }
    for (const b of Object.values(books)) {
      if (b.lang !== 'other' || b.override.lang || (b.mapped && b.mapped.lang)) continue;
      const m = byAuthor[b.author];
      if (m) b.lang = Object.entries(m).sort((x, y) => y[1] - x[1])[0][0];
    }
    return { books, keyOf };
  }

  function emptyStats() {
    return { paid: 0, free: 0, pages: 0, gross: 0, net: 0 };
  }
  function shopAdd(b, shop) {
    return b.shops[shop] || (b.shops[shop] = emptyStats());
  }
  function addStats(a, b) {
    a.paid += b.paid; a.free += b.free; a.pages += b.pages; a.gross += b.gross; a.net += b.net;
    return a;
  }

  function rowPasses(r) {
    if (ui.year !== 'ALL' && r.month.slice(0, 4) !== ui.year) return false;
    if (ui.month !== 'ALL' && r.month.slice(5, 7) !== ui.month) return false;
    if (ui.shop !== 'ALL' && r.marketplace !== ui.shop) return false;
    return true;
  }

  function coverHtml(b, covers) {
    const custom = covers && covers[b.key];
    // Só capas enviadas por você. Nada é buscado no site da Amazon (Condições de Uso).
    const srcs = custom ? [custom] : [];
    const hue = [...b.key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
    return `
      <div class="cover" style="--h:${hue}">
        <div class="cover-ph"><span>${esc(b.displayTitle)}</span><small>${esc(b.author)}</small></div>
        ${srcs.length ? `<img alt="" loading="lazy" referrerpolicy="no-referrer" data-srcs="${esc(JSON.stringify(srcs))}" src="${esc(srcs[0])}" />` : ''}
      </div>`;
  }

  function statsHtml(st) {
    return `
      <div class="cstats tabular">
        <div class="cst"><small>Pagos</small><strong class="val-ebook">${KDP.fmtInt(st.paid)}</strong></div>
        <div class="cst"><small>Grátis</small><strong class="val-free">${KDP.fmtInt(st.free)}</strong></div>
        <div class="cst"><small>Total</small><strong>${KDP.fmtInt(st.paid + st.free)}</strong></div>
        <div class="cst cst-wide"><small>Páginas lidas</small><strong class="val-kenp">${KDP.fmtInt(st.pages)}</strong></div>
        <div class="cst cst-wide"><small>Valor líquido</small><strong class="val-total">${KDP.fmtBRL(st.net)}</strong></div>
      </div>`;
  }

  /** Série: total de todas as lojas + cada loja com % do valor */
  function shopTable(sg) {
    const rows = Object.entries(sg.shops).filter(([, st]) => st.paid || st.free || st.pages || st.net)
      .sort((x, y) => y[1].net - x[1].net || (y[1].paid + y[1].free) - (x[1].paid + x[1].free));
    if (!rows.length) return '';
    const tot = sg.stats;
    const pct = (v, t) => (t > 0 ? `${((v / t) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%` : '—');
    const line = (label, st, cls, color) => `
      <tr class="${cls || ''}">
        <td>${color ? `<span class="shop-dot" style="background:${color}"></span>` : ''}${label}</td>
        <td class="num">${KDP.fmtInt(st.paid)}</td>
        <td class="num">${KDP.fmtInt(st.free)}</td>
        <td class="num">${KDP.fmtInt(st.paid + st.free)}</td>
        <td class="num">${KDP.fmtInt(st.pages)}</td>
        <td class="num">${KDP.fmtBRL(st.net)}</td>
        <td class="num"><div class="pct-cell"><span class="pct-track"><span class="pct-bar" style="width:${tot.net > 0 ? Math.max(0, Math.min(100, (st.net / tot.net) * 100)) : 0}%;${color ? `background:${color}` : ''}"></span></span><b>${pct(st.net, tot.net)}</b></div></td>
        <td class="num">${pct(st.pages, tot.pages)}</td>
      </tr>`;
    return `
      <div class="table-wrap series-shops">
        <table class="shop-table">
          <thead><tr><th>Loja / país</th><th class="num">Pagos</th><th class="num">Grátis</th><th class="num">Total</th><th class="num">Páginas</th><th class="num">Valor líquido</th><th class="num">% do valor</th><th class="num">% páginas</th></tr></thead>
          <tbody>
            ${line("<strong>Total (todas as lojas)</strong>", tot, "row-highlight")}
            ${rows.map(([shop, st]) => { const m = KDP.getShopMeta(shop); return line(`${esc(shop)} <small>${esc(m.label)}</small>`, st, '', m.color); }).join('')}
          </tbody>
        </table>
      </div>`;
  }

  function bookCard(b, covers) {
    const volTag = (b.series && b.vol ? `<span class="pill pill-primary">Livro ${b.vol}</span>` : '')
      + (b.mapped ? (b.isOriginal ? ' <span class="pill pill-kenp">Original</span>' : ' <span class="pill pill-free">Tradução</span>') : '');
    return `
      <article class="book-card" data-book="${esc(b.key)}">
        ${coverHtml(b, covers)}
        <div class="book-info">
          <h4 title="${esc(b.title)}">${esc(b.displayTitle)}</h4>
          <div class="book-sub">${esc(b.author)} · ${LANGS[b.lang] || b.lang} ${volTag}</div>
          ${statsHtml(b.stats)}
          <button class="btn btn-sm book-edit" data-edit-book="${esc(b.key)}" title="Editar série, idioma e capa">Editar</button>
        </div>
      </article>`;
  }

  /**
   * ctx: { root, dataset, analysis, catalogMeta, covers, onMetaChange(key, patch|null), onCoverChange(key, dataUrl|null) }
   */
  KDP.renderCatalogTab = function (ctx) {
    const root = ctx.root;
    if (!root || !ctx.dataset || !ctx.analysis) return;
    const a = ctx.analysis;
    const { books, keyOf } = buildBooks(ctx.dataset, ctx.catalogMeta, ctx.seriesMap);
    const smInfo = ctx.seriesMap && ctx.seriesMap.byAsin ? ctx.seriesMap : null;
    const allBooks = Object.values(books);

    // opções de filtro
    const years = new Set(), shops = new Set();
    for (const r of ctx.dataset.sales.concat(ctx.dataset.kenp)) { years.add(r.month.slice(0, 4)); shops.add(r.marketplace); }
    const authors = [...new Set(allBooks.map((b) => b.author))].sort((x, y) => x.localeCompare(y));
    const langs = [...new Set(allBooks.map((b) => b.lang))];

    // estatísticas por livro no período/loja filtrados
    for (const b of allBooks) { b.stats = emptyStats(); b.shops = {}; }
    for (const s of ctx.dataset.sales) {
      if (!rowPasses(s)) continue;
      const b = books[keyOf(s.title, s.author)];
      if (!b) continue;
      const v = a.valueSale(s);
      for (const st of [b.stats, shopAdd(b, s.marketplace)]) {
        if (s.isFree) st.free += s.netUnits; else st.paid += s.netUnits;
        st.gross += v.gross; st.net += v.net;
      }
    }
    for (const k of ctx.dataset.kenp) {
      if (!rowPasses(k)) continue;
      const b = books[keyOf(k.title, k.author)];
      if (!b) continue;
      const v = a.valueKenp(k);
      for (const st of [b.stats, shopAdd(b, k.marketplace)]) { st.pages += k.pages; st.gross += v.gross; st.net += v.net; }
    }

    const q = norm(ui.search);
    const visible = allBooks.filter((b) => {
      if (ui.author !== 'ALL' && b.author !== ui.author) return false;
      if (ui.type === 'series' && !b.series) return false;
      if (ui.type === 'single' && b.series) return false;
      if (ui.lang !== 'ALL' && b.lang !== ui.lang) return false;
      if (q && !norm(`${b.title} ${b.series || ''} ${b.author}`).includes(q)) return false;
      const active = b.stats.paid || b.stats.free || b.stats.pages;
      return active || (ui.year === 'ALL' && ui.month === 'ALL' && ui.shop === 'ALL');
    });

    // agrupa séries
    const seriesMap = {};
    const singles = [];
    for (const b of visible) {
      if (b.series) {
        const sk = `${norm(b.series)}|${norm(b.author)}`;
        if (!seriesMap[sk]) seriesMap[sk] = { name: b.series, author: b.author, books: [], stats: emptyStats(), shops: {} };
        const sg = seriesMap[sk];
        sg.books.push(b);
        addStats(sg.stats, b.stats);
        for (const [shop, st] of Object.entries(b.shops)) addStats(sg.shops[shop] || (sg.shops[shop] = emptyStats()), st);
      } else singles.push(b);
    }
    const sortVal = (st) => (ui.sort === 'pages' ? st.pages : ui.sort === 'units' ? st.paid + st.free : st.net);
    const seriesList = Object.values(seriesMap).sort((x, y) => sortVal(y.stats) - sortVal(x.stats));
    seriesList.forEach((s) => s.books.sort((x, y) => (x.vol || 99) - (y.vol || 99) || (y.isOriginal - x.isOriginal) || sortVal(y.stats) - sortVal(x.stats) || x.displayTitle.localeCompare(y.displayTitle)));
    const editionSort = (x, y) => (y.isOriginal - x.isOriginal) || sortVal(y.stats) - sortVal(x.stats) || x.displayTitle.localeCompare(y.displayTitle);
    // livros únicos: agrupados por obra (original + traduções), mais rentável primeiro
    const worksMap = {};
    for (const b of singles) {
      const wk = `${norm(b.orig)}|${norm(b.author)}`;
      const w = worksMap[wk] || (worksMap[wk] = { name: b.orig, author: b.author, books: [], stats: emptyStats(), shops: {} });
      w.books.push(b);
      addStats(w.stats, b.stats);
      for (const [shop, st] of Object.entries(b.shops)) addStats(w.shops[shop] || (w.shops[shop] = emptyStats()), st);
    }
    const works = Object.values(worksMap).sort((x, y) => sortVal(y.stats) - sortVal(x.stats));
    works.forEach((w) => {
      w.books.sort(editionSort);
      const o = w.books.find((b) => b.isOriginal);
      if (o) w.name = o.displayTitle;
    });
    const total = visible.reduce((acc, b) => addStats(acc, b.stats), emptyStats());

    const opt = (v, label, cur) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(label)}</option>`;
    root.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Catálogo</h3>
            <p class="panel-subtitle">${visible.length} livro(s) · ${seriesList.length} série(s) · valores líquidos em R$ (após retenção EUA)</p>
          </div>
          <div class="cat-import">
            <span class="panel-subtitle">${smInfo
              ? `Planilha de séries: <strong>${esc(smInfo.fileName || 'importada')}</strong> · ${KDP.fmtInt(smInfo.count || Object.keys(smInfo.byAsin).length)} livros · ${allBooks.filter((b) => b.mapped).length}/${allBooks.length} encontrados`
              : 'Séries detectadas pelo título. Importe sua planilha para agrupar certo.'}</span>
            <label class="btn btn-sm" title="Várias imagens de uma vez. O nome do arquivo deve ter o ASIN (ex.: B0HMV1JPNC.jpg) ou o título do livro.">Enviar capas<input type="file" id="coverFiles" accept="image/*" multiple hidden /></label>
            <label class="btn btn-sm btn-primary">Importar planilha de séries<input type="file" id="seriesFile" accept=".xlsx,.xls,.csv" hidden /></label>
            ${smInfo ? '<button class="btn btn-sm btn-danger-ghost" id="seriesClear">Remover planilha</button>' : ''}
          </div>
        </div>
        <div class="filters-bar cat-filters">
          <select class="select" data-f="year">${opt('ALL', 'Ano: todos', ui.year)}${[...years].sort().reverse().map((y) => opt(y, y, ui.year)).join('')}</select>
          <select class="select" data-f="month">${opt('ALL', 'Mês: todos', ui.month)}${MONTHS_PT.map((n, i) => opt(String(i + 1).padStart(2, '0'), n, ui.month)).join('')}</select>
          <select class="select" data-f="author">${opt('ALL', 'Autor: todos', ui.author)}${authors.map((x) => opt(x, x, ui.author)).join('')}</select>
          <select class="select" data-f="type">${opt('ALL', 'Tipo: todos', ui.type)}${opt('series', 'Série', ui.type)}${opt('single', 'Único', ui.type)}</select>
          <select class="select" data-f="lang">${opt('ALL', 'Idioma: todos', ui.lang)}${langs.map((l) => opt(l, LANGS[l] || l, ui.lang)).join('')}</select>
          <select class="select" data-f="shop">${opt('ALL', 'Loja: todas', ui.shop)}${[...shops].sort().map((s) => opt(s, `${s} (${KDP.getShopMeta(s).currency})`, ui.shop)).join('')}</select>
          <select class="select" data-f="sort">${opt('value', 'Ordenar: valor', ui.sort)}${opt('units', 'Ordenar: unidades', ui.sort)}${opt('pages', 'Ordenar: páginas', ui.sort)}</select>
          <input type="search" class="input" data-f="search" placeholder="Buscar título, série ou autor…" value="${esc(ui.search)}" />
        </div>
        <div class="cat-total">${statsHtml(total)}</div>
      </div>

      ${seriesList.map((s) => `
        <section class="panel series-block">
          <div class="series-head">
            <div>
              <span class="pill pill-primary">Série · ${s.books.length} livro(s)</span>
              <h3 class="panel-title">${esc(s.name)}</h3>
              <p class="panel-subtitle">${esc(s.author)}</p>
            </div>
            <div class="series-stats">${statsHtml(s.stats)}</div>
          </div>
          ${shopTable(s)}
          <div class="book-grid">${s.books.map((b) => bookCard(b, ctx.covers)).join('')}</div>
        </section>`).join('')}
      ${unmatchedHtml()}

      ${works.length ? `
        <div class="works-title"><h3 class="panel-title">Livros únicos</h3><p class="panel-subtitle">${singles.length} edição(ões) em ${works.length} obra(s) · cada obra com o original e as traduções, da mais rentável para a menos</p></div>
        ${works.map((w, i) => `
        <section class="panel series-block work-block">
          <div class="series-head">
            <div>
              <span class="pill pill-ebook">#${i + 1} · Livro único · ${w.books.length} ${w.books.length === 1 ? 'edição' : 'edições'}</span>
              <h3 class="panel-title">${esc(w.name)}</h3>
              <p class="panel-subtitle">${esc(w.author)} · ${[...new Set(w.books.map((b) => LANGS[b.lang] || b.lang))].join(', ')}</p>
            </div>
            <div class="series-stats">${statsHtml(w.stats)}</div>
          </div>
          ${shopTable(w)}
          <div class="book-grid">${w.books.map((b) => bookCard(b, ctx.covers)).join('')}</div>
        </section>`).join('')}` : ''}

      ${!visible.length ? '<div class="panel"><div class="empty-note">Nenhum livro com esses filtros.</div></div>' : ''}

      <dialog class="book-dialog" id="bookDialog">
        <form method="dialog" id="bookForm">
          <h3>Editar livro</h3>
          <p class="panel-subtitle" id="bookFormTitle"></p>
          <label class="exp-field"><span>Nome no catálogo</span><input class="input" name="title" maxlength="160" /></label>
          <label class="exp-field"><span>Série (deixe vazio se for livro único)</span><input class="input" name="series" maxlength="120" list="seriesNames" /></label>
          <datalist id="seriesNames">${[...new Set(allBooks.map((b) => b.series).filter(Boolean))].map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
          <div class="bf-row">
            <label class="exp-field"><span>Nº na série</span><input class="input" name="vol" type="number" min="1" step="1" /></label>
            <label class="exp-field"><span>Idioma</span><select class="select" name="lang">${Object.entries(LANGS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
          </div>
          <label class="exp-field"><span>ASIN do eBook</span><input class="input" name="asin" maxlength="12" /></label>
          <label class="exp-field"><span>Capa própria (imagem)</span><input class="input" name="cover" type="file" accept="image/*" /></label>
          <div class="bf-actions">
            <button type="button" class="btn btn-sm btn-danger-ghost" id="bookResetCover">Remover capa</button>
            <button type="button" class="btn btn-sm" id="bookResetAuto">Restaurar automático</button>
            <span style="flex:1"></span>
            <button type="button" class="btn btn-sm" id="bookCancel">Cancelar</button>
            <button type="submit" class="btn btn-sm btn-primary">Salvar</button>
          </div>
        </form>
      </dialog>
    `;

    function unmatchedHtml() {
      if (!smInfo) return '';
      const miss = visible.filter((b) => !b.mapped && !b.override.series);
      if (!miss.length) return '';
      return `<details class="panel cat-missing"><summary>${miss.length} livro(s) do relatório não estão na planilha de séries (aparecem como únicos, a não ser que o título indique a série)</summary>
        <ul>${miss.sort((x, y) => x.title.localeCompare(y.title)).map((b) => `<li>${esc(b.title)} <small>· ${esc(b.author)} · ${esc([...b.asins].join(', '))}</small></li>`).join('')}</ul></details>`;
    }

    // capas em lote: casa pelo ASIN no nome do arquivo, senão pelo título
    const coverIn = root.querySelector('#coverFiles');
    if (coverIn) coverIn.addEventListener('change', async () => {
      const files = [...(coverIn.files || [])];
      if (!files.length) return;
      const byAsin = {}, byTitle = {};
      for (const b of allBooks) {
        for (const x of b.asins) byAsin[String(x).toUpperCase()] = b;
        if (b.asin) byAsin[String(b.asin).toUpperCase()] = b;
        byTitle[norm(b.title).replace(/[^a-z0-9]+/g, ' ').trim()] = b;
        byTitle[norm(b.displayTitle).replace(/[^a-z0-9]+/g, ' ').trim()] = b;
      }
      const found = {}, missed = [];
      for (const f of files) {
        const base = f.name.replace(/\.[^.]+$/, '');
        const asinM = base.toUpperCase().match(/\b(B0[0-9A-Z]{8}|97[89]\d{10})\b/);
        const b = (asinM && byAsin[asinM[1]]) || byTitle[norm(base).replace(/[^a-z0-9]+/g, ' ').trim()];
        if (!b) { missed.push(f.name); continue; }
        try { found[b.key] = await resizeImage(f, 300); } catch (e) { missed.push(f.name); }
      }
      ctx.onCoversBulk(found, missed);
    });

    const fileIn = root.querySelector('#seriesFile');
    if (fileIn) fileIn.addEventListener('change', async () => {
      const f = fileIn.files && fileIn.files[0];
      if (!f) return;
      try {
        const buf = await f.arrayBuffer();
        const wb = /\.(csv|txt)$/i.test(f.name)
          ? global.XLSX.read(new TextDecoder('utf-8').decode(buf).replace(/^\uFEFF/, ''), { type: 'string' })
          : global.XLSX.read(buf, { type: 'array' });
        let parsed = null, lastErr = null;
        for (const name of wb.SheetNames) {
          try { parsed = parseSeriesSheet(global.XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' })); break; }
          catch (e) { lastErr = e; }
        }
        if (!parsed) throw lastErr || new Error('Planilha vazia.');
        parsed.fileName = f.name;
        parsed.importedAt = new Date().toISOString();
        ctx.onSeriesMapChange(parsed);
      } catch (err) {
        console.error(err);
        ctx.onSeriesMapChange(undefined, err.message || String(err));
      }
    });
    const clr = root.querySelector('#seriesClear');
    if (clr) clr.addEventListener('click', () => { if (confirm('Remover a planilha de séries? Os livros voltam a ser agrupados pelo título.')) ctx.onSeriesMapChange(null); });

    // capas: tenta as fontes em ordem; imagem 1×1 da Amazon = sem capa
    root.querySelectorAll('.cover img').forEach((img) => {
      const srcs = JSON.parse(img.dataset.srcs || '[]');
      let i = 0;
      const next = () => { i++; if (i < srcs.length) img.src = srcs[i]; else img.remove(); };
      img.addEventListener('error', next);
      img.addEventListener('load', () => {
        if (img.naturalWidth < 20) next(); else img.classList.add('loaded');
      });
    });

    // filtros
    root.querySelectorAll('[data-f]').forEach((el) => {
      const ev = el.tagName === 'INPUT' ? 'input' : 'change';
      el.addEventListener(ev, () => {
        ui[el.dataset.f] = el.value;
        clearTimeout(KDP._catTimer);
        KDP._catTimer = setTimeout(() => {
          KDP.renderCatalogTab(ctx);
          if (el.dataset.f === 'search') {
            const s = root.querySelector('[data-f="search"]');
            if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
          }
        }, el.tagName === 'INPUT' ? 250 : 0);
      });
    });

    // edição
    const dlg = root.querySelector('#bookDialog');
    const form = root.querySelector('#bookForm');
    let editing = null;
    root.querySelectorAll('[data-edit-book]').forEach((btn) => btn.addEventListener('click', () => {
      editing = books[btn.dataset.editBook];
      if (!editing) return;
      form.reset();
      root.querySelector('#bookFormTitle').textContent = `${editing.title} — ${editing.author}`;
      form.title.value = editing.displayTitle;
      form.series.value = editing.series || '';
      form.vol.value = editing.vol || '';
      form.lang.value = LANGS[editing.lang] ? editing.lang : 'other';
      form.asin.value = editing.asin || '';
      root.querySelector('#bookResetCover').disabled = !(ctx.covers && ctx.covers[editing.key]);
      dlg.showModal();
    }));
    root.querySelector('#bookCancel').addEventListener('click', () => dlg.close());
    root.querySelector('#bookResetCover').addEventListener('click', () => { dlg.close(); ctx.onCoverChange(editing.key, null); });
    root.querySelector('#bookResetAuto').addEventListener('click', () => { dlg.close(); ctx.onMetaChange(editing.key, null); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const b = editing;
      const patch = {};
      const t = form.title.value.trim();
      if (t && t !== b.parsed.clean) patch.title = t;
      const series = form.series.value.trim();
      if ((series || null) !== (b.auto.series || null)) patch.series = series;
      const vol = Number(form.vol.value) > 0 ? Math.floor(Number(form.vol.value)) : null;
      if (vol !== (b.auto.vol || null)) patch.vol = vol;
      if (form.lang.value !== b.auto.lang) patch.lang = form.lang.value;
      const asin = form.asin.value.trim().toUpperCase();
      if (asin && asin !== (b.ebookAsin || '')) patch.asin = asin;
      const file = form.cover.files && form.cover.files[0];
      dlg.close();
      ctx.onMetaChange(b.key, Object.keys(patch).length ? patch : null);
      if (file) {
        try { ctx.onCoverChange(b.key, await resizeImage(file, 360)); } catch (err) { console.error(err); }
      }
    });
  };

  function resizeImage(file, maxW) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxW / img.naturalWidth);
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Imagem inválida')); };
      img.src = url;
    });
  }

  KDP._catalogInternals = { parseTitle, guessLang, parseSeriesSheet };
})(window);
