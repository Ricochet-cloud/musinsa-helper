// 블로그 리뷰 정보 수집 (백그라운드): 상품 기본정보 + 실측 사이즈 + 소재 + 옵션
async function fetchReviewInfo(id) {
  const [info, size, essential, options] = await Promise.all([
    fetchProduct(id),
    getJson(`${GOODS_API(id)}/actual-size`).catch(() => null),
    getJson(`${GOODS_API(id)}/essential`).catch(() => null),
    getJson(`${GOODS_API(id)}/options`).catch(() => null)
  ]);

  const ess = essential?.data?.essentials || [];
  const pick = (re) => cleanText(ess.find(x => re.test(x.name))?.value || '');
  const material = pick(/소재/);

  // 실측표: 모든 사이즈에서 0(미측정)인 항목은 뺀다
  let sizeTable = null;
  const sizes = size?.data?.sizes || [];
  if (sizes.length) {
    const cols = [];
    for (const s of sizes) for (const it of s.items || []) if (!cols.includes(it.name)) cols.push(it.name);
    const rows = sizes.map(s => ({
      name: s.name,
      values: cols.map(c => (s.items || []).find(it => it.name === c)?.value ?? null)
    }));
    const keep = cols.map((_, i) => rows.some(r => r.values[i]));
    sizeTable = {
      type: size.data.typeName || '',
      note: size.data.description || '',
      cols: cols.filter((_, i) => keep[i]),
      rows: rows
        .filter(r => r.values.some(v => v)) // 측정값이 전부 0인 사이즈(미측정)는 뺀다
        .map(r => ({ name: r.name, values: r.values.filter((_, i) => keep[i]) }))
    };
    if (!sizeTable.cols.length) sizeTable = null;
  }

  const basic = options?.data?.basic || [];
  const colorOpt = basic.find(b => /컬러|색상|color/i.test(b.name));
  const sizeOpt = basic.find(b => b !== colorOpt);
  const optNames = (b) => (b?.optionValues || []).filter(v => !v.isDeleted).map(v => v.name);

  return {
    id: info.id,
    url: info.url,
    imgBig: info.imgBig || info.img || '',
    name: info.name,
    brand: info.brand,
    brandEn: info.brandEn || '',
    price: info.price,
    normalPrice: info.normalPrice,
    discountRate: info.discountRate,
    categoryPath: info.categoryPath,
    categoryDepth2: info.categoryDepth2,
    material,
    colors: optNames(colorOpt),
    // 구매 사이즈 목록은 실제 옵션 기준 (실측이 없는 사이즈도 고를 수 있게)
    sizes: optNames(sizeOpt).length ? optNames(sizeOpt) : (sizeTable ? sizeTable.rows.map(r => r.name) : []),
    sizeTable,
    fetchedAt: Date.now()
  };
}

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-store', credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// "갑피 : 천연가죽(소)<br />\n창 : 고무" → "갑피 : 천연가죽(소) / 창 : 고무"
function cleanText(v) {
  return String(v).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
    .split('\n').map(s => s.trim()).filter(Boolean).join(' / ')
    .replace(/[（]/g, '(').replace(/[）]/g, ')').replace(/\s{2,}/g, ' ');
}
