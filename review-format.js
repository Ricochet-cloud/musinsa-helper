// 블로그 리뷰 정보 → 붙여넣기용 텍스트·HTML 만들기 (콘텐츠 스크립트, DOM 없이 동작)
// 형식은 블로그 "Viva la Vida" 구매 리뷰 규칙을 따름: `제품명_컬러` / `SIZE : L` / 스펙 / 리뷰 해시태그 6~8개
var MHReview = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const won = (n) => Number(n).toLocaleString('ko-KR') + '원';
  const num = (v) => (Number.isInteger(v) ? String(v) : String(v));

  // "[기획] 데일리 니트 - 12 COLOR" → "데일리 니트"
  function cleanName(name) {
    return String(name || '')
      .replace(/\[[^\]]*\]|【[^】]*】/g, ' ')
      .replace(/\(\s*[^)]*(추가|기획|단독|재입고|리뉴얼|ver\.?)[^)]*\)/gi, ' ')
      .replace(/[\s_\-/]*\(?\s*\d+\s*(colou?rs?|컬러|col)\s*\)?\s*$/i, '')
      .replace(/\s{2,}/g, ' ').trim();
  }

  // 카테고리 경로 마지막 칸 → 해시태그용 품목 ("트레이닝/조거 팬츠" → "트레이닝팬츠")
  function itemWord(d) {
    // "트레이닝 팬츠" → 트레이닝팬츠, "니트/스웨터" → 니트, "중목/장목 양말" → 양말
    const last = ((d.categoryPath || '').split('>').pop() || d.categoryDepth2 || '').trim();
    let word = last;
    if (last.includes('/')) {
      const parts = last.split('/').map(s => s.trim());
      const tail = parts[parts.length - 1];
      word = tail.includes(' ') ? tail.split(' ').pop() : parts[0];
    }
    return word.replace(/\s+/g, '').replace(/재킷/g, '자켓')
      .replace(/^패션(?=스니커즈)/, '').replace(/스니커즈화$/, '스니커즈');
  }

  function hashtags(d, o) {
    const brand = (d.brand || '').replace(/\s+/g, '');
    const item = itemWord(d);
    const color = (o.color || '').replace(/\s+/g, '');
    const tags = [brand, brand && item && brand + item, brand && brand + '후기', item, item && item + '후기',
      color && item && color + item, d.brandEn && d.brandEn.replace(/\s+/g, '')];
    return [...new Set(tags.filter(Boolean))].slice(0, 8).map(t => '#' + t);
  }

  function priceLine(d) {
    const date = new Date(d.fetchedAt || Date.now());
    const when = `${date.getMonth() + 1}/${date.getDate()} 무신사 판매가`;
    if (d.normalPrice && d.normalPrice > d.price) {
      return `${won(d.normalPrice)} → ${won(d.price)} (${d.discountRate || Math.round((1 - d.price / d.normalPrice) * 100)}% 할인 · ${when})`;
    }
    return `${won(d.price)} (${when})`;
  }

  /**
   * @param d  fetchReviewInfo 결과
   * @param o  { size, color, spec, include: {title, price, material, link, table, onlyMySize, tags} }
   */
  function build(d, o) {
    const inc = o.include || {};
    const name = cleanName(d.name);
    const brandLabel = d.brandEn && d.brandEn.toUpperCase() !== (d.brand || '').toUpperCase()
      ? `${d.brand} (${d.brandEn.toUpperCase()})` : d.brand;

    const head = [];
    if (inc.title) head.push(['제목', `${d.brand} ${name} 구매 리뷰`]);
    const info = [];
    info.push(['브랜드', brandLabel]);
    if (inc.price && d.price) info.push(['가격', priceLine(d)]);
    if (inc.material && d.material) info.push(['소재', d.material]);
    if (inc.link) info.push(['구매처', `무신사 ${d.url}`]);

    const productLine = o.color ? `${name}_${o.color}` : name;
    const t = d.sizeTable;
    let rows = t ? t.rows : [];
    if (t && inc.onlyMySize && o.size) rows = rows.filter(r => r.name === o.size);
    const showTable = inc.table && t && rows.length;
    const tags = inc.tags ? hashtags(d, o) : [];

    // ---- 텍스트 ----
    const L = [];
    head.forEach(([k, v]) => L.push(`${k} : ${v}`));
    if (head.length) L.push('');
    L.push(productLine);
    if (o.size) L.push(`SIZE : ${o.size}`);
    if (o.spec) L.push(`스펙 : ${o.spec}`);
    L.push('');
    info.forEach(([k, v]) => L.push(`${k} : ${v}`));
    if (showTable) {
      L.push('', '실측 사이즈 (cm)');
      L.push(['사이즈', ...t.cols].join(' | '));
      rows.forEach(r => L.push([r.name, ...r.values.map(v => (v ? num(v) : '-'))].join(' | ')));
      if (t.note) L.push(`※ ${t.note}`);
    }
    if (tags.length) L.push('', tags.join(' '));
    const text = L.join('\n');

    // ---- HTML (네이버 스마트에디터 붙여넣기용, 인라인 스타일) ----
    const P = (s, extra = '') => `<p style="margin:0;${extra}">${s}</p>`;
    const H = [];
    head.forEach(([k, v]) => H.push(P(`<b>${esc(k)}</b> : ${esc(v)}`)));
    if (head.length) H.push(P('&nbsp;'));
    H.push(P(`<b>${esc(productLine)}</b>`));
    if (o.size) H.push(P(`SIZE : ${esc(o.size)}`));
    if (o.spec) H.push(P(`스펙 : ${esc(o.spec)}`));
    H.push(P('&nbsp;'));
    info.forEach(([k, v]) => {
      const val = k === '구매처'
        ? `무신사 <a href="${esc(d.url)}">${esc(d.url)}</a>` : esc(v);
      H.push(P(`<b>${esc(k)}</b> : ${val}`));
    });
    if (showTable) {
      const td = 'border:1px solid #cfcfcf;padding:6px 10px;text-align:center;font-size:13px;white-space:nowrap;';
      H.push(P('&nbsp;'), P('<b>실측 사이즈 (cm)</b>'));
      let tbl = `<table style="border-collapse:collapse;margin:6px 0;"><tr>`;
      ['사이즈', ...t.cols].forEach(c => { tbl += `<th style="${td}background:#f2f2f2;">${esc(c)}</th>`; });
      tbl += '</tr>';
      rows.forEach(r => {
        const mine = o.size && r.name === o.size;
        const st = td + (mine ? 'font-weight:bold;background:#eaf6ff;' : '');
        tbl += `<tr><td style="${st}">${esc(r.name)}</td>` + r.values.map(v => `<td style="${st}">${v ? esc(num(v)) : '-'}</td>`).join('') + '</tr>';
      });
      tbl += '</table>';
      H.push(tbl);
      if (t.note) H.push(P(`※ ${esc(t.note)}`, 'font-size:12px;color:#888;'));
    }
    if (tags.length) H.push(P('&nbsp;'), P(esc(tags.join(' '))));
    const html = H.join('\n');

    return { text, html };
  }

  return { build, cleanName, hashtags, itemWord };
})();
