// 가격 추적 로직
const PRODUCT_URL = (id) => `https://www.musinsa.com/products/${id}`;
const IMG_BASE = 'https://image.msscdn.net';
const GOODS_API = (id) => `https://goods-detail.musinsa.com/api2/goods/${id}`;
const PRICE_DEFAULTS = {
  intervalHours: 3,      // 몇 시간마다 가격 확인
  notifyNewLow: true,    // 역대 최저가 갱신 시 알림
  notifyTarget: true,    // 목표가 이하 시 알림
  notifyRestock: true    // 재입고 시 알림
};
const MAX_POINTS = 300;  // 상품별 가격 기록 최대 개수

// 상품 페이지 HTML 안의 __NEXT_DATA__ 에서 가격 정보 추출
async function fetchProduct(id) {
  const res = await fetch(PRODUCT_URL(id), { cache: 'no-store', credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('상품 데이터를 찾지 못함');
  const pageProps = JSON.parse(m[1])?.props?.pageProps;
  const d = pageProps?.meta?.data;
  if (!d || !d.goodsPrice) throw new Error('가격 정보 없음');
  // 카테고리는 meta 에 없고 상세 쿼리(dehydratedState)에 들어 있음
  const detail = (pageProps.dehydratedState?.queries || [])
    .find(q => q.queryKey?.[0] === 'Detail' && String(q.queryKey?.[1]) === String(id))?.state?.data?.data;
  return parseProduct(id, d, detail);
}

function parseProduct(id, d, detail = null) {
  const p = d.goodsPrice;
  const price = p.finalPrice ?? p.couponPrice ?? p.salePrice;
  let img = d.thumbnailImageUrl || '';
  if (img && img.startsWith('/')) img = IMG_BASE + img;
  const cat = detail?.category || {};
  return {
    url: PRODUCT_URL(id),
    imgBig: img.replace(/_500\.(jpe?g|png|webp)$/i, '_big.$1'),
    categoryDepth1: cat.categoryDepth1Name || '',
    categoryDepth2: cat.categoryDepth2Name || '',
    categoryPath: detail?.baseCategoryFullPath || '',
    id: String(id),
    name: d.goodsNm || `상품 ${id}`,
    brand: d.brandInfo?.brandName || '',
    brandEn: d.brandInfo?.brandEnglishName || '',
    img,
    price,
    normalPrice: p.normalPrice ?? null,
    salePrice: p.salePrice ?? null,
    discountRate: p.finalDiscount ?? p.discountRate ?? null,
    soldOut: d.goodsSaleType && d.goodsSaleType !== 'SALE'
  };
}

// 옵션(사이즈·컬러 조합)별 품절 여부
async function fetchStock(id) {
  const opt = await (await fetch(`${GOODS_API(id)}/options`, { cache: 'no-store', credentials: 'omit' })).json();
  const data = opt?.data;
  if (!data?.optionItems?.length) return [];
  const valueNos = (data.basic || []).flatMap(b => (b.optionValues || []).filter(v => !v.isDeleted).map(v => v.no));
  const inv = await (await fetch(`${GOODS_API(id)}/options/v2/prioritized-inventories`, {
    method: 'POST', cache: 'no-store', credentials: 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ optionValueNos: valueNos })
  })).json();
  const outMap = new Map((inv?.data || []).map(x => [x.productVariantId, !!x.outOfStock]));
  return data.optionItems
    .filter(it => !it.isDeleted && it.activated !== false)
    .map(it => ({
      id: it.no,
      label: (it.optionValues || []).map(v => v.name).join(' / ') || it.managedCode || String(it.no),
      out: outMap.has(it.no) ? outMap.get(it.no) : false
    }));
}

// 재고 기록 갱신 + 재입고 알림 판단
function applyStock(item, variants, wasSoldOut, settings) {
  const events = [];
  const prevOut = new Set((item.variants || []).filter(v => v.out).map(v => v.id));
  const watch = new Set(item.watchVariants || []);
  const label = `${item.brand} ${item.name}`;

  if (settings.notifyRestock) {
    // 1) 관심 옵션이 품절 → 입고
    const back = variants.filter(v => !v.out && prevOut.has(v.id) && watch.has(v.id));
    if (back.length) {
      events.push({ kind: 'restock', title: `🔔 재입고: ${back.map(v => v.label).slice(0, 3).join(', ')}`,
        msg: `${label}\n지금 ${fmtWon(item.price)} · 빨리 확인하세요!` });
    }
    // 2) 상품 전체가 품절이었다가 판매 재개 (관심 옵션을 따로 안 골랐을 때)
    if (!back.length && wasSoldOut && !item.soldOut && !watch.size) {
      events.push({ kind: 'restock', title: '🔔 판매 재개',
        msg: `${label}\n품절이었던 상품이 다시 판매 중이에요 (${fmtWon(item.price)}).` });
    }
  }
  // 품절→입고로 바뀌는 순간에만 알림 (다시 품절됐다가 또 입고되면 또 알림)
  item.variants = variants;
  return events;
}

// 추적 목록에 상품 추가 (이미 있으면 정보만 갱신)
async function addTracked(ids) {
  const { tracked = {} } = await chrome.storage.local.get('tracked');
  const added = [];
  for (const id of ids.map(String)) {
    if (!/^\d+$/.test(id)) continue;
    if (!tracked[id]) {
      tracked[id] = { id, name: `상품 ${id}`, brand: '', img: '', targetPrice: null, points: [], lowest: null, addedAt: Date.now() };
      added.push(id);
    }
  }
  await chrome.storage.local.set({ tracked });
  return added;
}

async function setWatch(id, variantIds) {
  const { tracked = {} } = await chrome.storage.local.get('tracked');
  if (!tracked[id]) return;
  tracked[id].watchVariants = (variantIds || []).map(Number);
  await chrome.storage.local.set({ tracked });
}

async function removeTracked(id) {
  const { tracked = {} } = await chrome.storage.local.get('tracked');
  delete tracked[id];
  await chrome.storage.local.set({ tracked });
}

async function setTarget(id, targetPrice) {
  const { tracked = {} } = await chrome.storage.local.get('tracked');
  if (!tracked[id]) return;
  tracked[id].targetPrice = targetPrice > 0 ? targetPrice : null;
  tracked[id].targetNotifiedAt = null;
  await chrome.storage.local.set({ tracked });
}

// 한 상품 가격 확인 후 기록 + 알림 판단
function applyResult(item, info, settings) {
  const events = [];
  Object.assign(item, {
    name: info.name, brand: info.brand, img: info.img || item.img,
    normalPrice: info.normalPrice, discountRate: info.discountRate, soldOut: info.soldOut,
    lastCheckedAt: Date.now(), lastError: null
  });
  const prev = item.points[item.points.length - 1];
  const isFirst = !prev;
  if (!prev || prev.p !== info.price) {
    item.points.push({ t: Date.now(), p: info.price });
    if (item.points.length > MAX_POINTS) item.points = item.points.slice(-MAX_POINTS);
  } else {
    prev.seen = Date.now(); // 같은 가격 유지 중
  }
  item.price = info.price;

  if (!info.soldOut) {
    if (item.lowest == null || info.price < item.lowest) {
      if (!isFirst && item.lowest != null && settings.notifyNewLow) {
        events.push({ kind: 'low', title: `📉 최저가 갱신 ${fmtWon(info.price)}`,
          msg: `${item.brand} ${item.name}\n이전 최저 ${fmtWon(item.lowest)} → ${fmtWon(info.price)}` });
      }
      item.lowest = info.price;
      item.lowestAt = Date.now();
    }
    if (item.targetPrice && info.price <= item.targetPrice && settings.notifyTarget) {
      // 같은 목표가 알림은 가격이 다시 올랐다 내려오기 전까지 한 번만
      if (!item.targetNotifiedAt) {
        events.push({ kind: 'target', title: `🎯 목표가 도달 ${fmtWon(info.price)}`,
          msg: `${item.brand} ${item.name}\n목표 ${fmtWon(item.targetPrice)} 이하가 됐어요!` });
        item.targetNotifiedAt = Date.now();
      }
    } else if (item.targetPrice && info.price > item.targetPrice) {
      item.targetNotifiedAt = null;
    }
  }
  return events;
}

// 가격이 이전 기록 대비 어떻게 변했는지
function priceTrend(item) {
  const pts = item.points || [];
  if (pts.length < 2) return 0;
  return Math.sign(pts[pts.length - 1].p - pts[pts.length - 2].p);
}

/* ---------------- 백업 ---------------- */

// 파일·동기화 백업 불러올 때 기존 목록과 합치기 (같은 상품이면 기록을 합치고 최저가는 더 낮은 값)
function mergeTracked(local = {}, incoming = {}) {
  const out = { ...local };
  for (const [id, inc] of Object.entries(incoming)) {
    if (!/^\d+$/.test(id) || !inc) continue;
    const cur = out[id];
    if (!cur) { out[id] = { points: [], lowest: null, targetPrice: null, ...inc, id }; continue; }
    const seen = new Set();
    const points = [...(cur.points || []), ...(inc.points || [])]
      .filter(p => p && !seen.has(p.t) && seen.add(p.t))
      .sort((a, b) => a.t - b.t)
      .slice(-MAX_POINTS);
    const lows = [cur.lowest, inc.lowest].filter(v => v != null);
    out[id] = {
      ...cur,
      points,
      lowest: lows.length ? Math.min(...lows) : null,
      targetPrice: cur.targetPrice || inc.targetPrice || null,
      watchVariants: [...new Set([...(cur.watchVariants || []), ...(inc.watchVariants || [])])],
      addedAt: Math.min(cur.addedAt || Infinity, inc.addedAt || Infinity) === Infinity ? Date.now()
        : Math.min(cur.addedAt || Infinity, inc.addedAt || Infinity)
    };
  }
  return out;
}

// 크롬 동기화 저장소용 축약본: [상품번호, 목표가, 최저가, 관심옵션, 이름(짧게), 추가일]
function toLite(tracked) {
  return Object.values(tracked).map(t => [t.id, t.targetPrice || 0, t.lowest || 0, t.watchVariants || [],
    (t.brand ? t.brand + ' ' : '') + String(t.name || '').slice(0, 24), t.addedAt || 0]);
}
function fromLite(rows) {
  const out = {};
  for (const [id, target, lowest, watch, name, addedAt] of rows || []) {
    out[id] = { id: String(id), name: name || `상품 ${id}`, brand: '', img: '', targetPrice: target || null,
      lowest: lowest || null, watchVariants: watch || [], points: [], addedAt: addedAt || Date.now() };
  }
  return out;
}
