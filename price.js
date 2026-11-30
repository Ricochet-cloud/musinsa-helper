// 가격 추적 로직
const PRODUCT_URL = (id) => `https://www.musinsa.com/products/${id}`;
const IMG_BASE = 'https://image.msscdn.net';
const PRICE_DEFAULTS = {
  intervalHours: 3,      // 몇 시간마다 가격 확인
  notifyNewLow: true,    // 역대 최저가 갱신 시 알림
  notifyTarget: true     // 목표가 이하 시 알림
};
const MAX_POINTS = 300;  // 상품별 가격 기록 최대 개수

// 상품 페이지 HTML 안의 __NEXT_DATA__ 에서 가격 정보 추출
async function fetchProduct(id) {
  const res = await fetch(PRODUCT_URL(id), { cache: 'no-store', credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('상품 데이터를 찾지 못함');
  const d = JSON.parse(m[1])?.props?.pageProps?.meta?.data;
  if (!d || !d.goodsPrice) throw new Error('가격 정보 없음');
  return parseProduct(id, d);
}

function parseProduct(id, d) {
  const p = d.goodsPrice;
  const price = p.finalPrice ?? p.couponPrice ?? p.salePrice;
  let img = d.thumbnailImageUrl || '';
  if (img && img.startsWith('/')) img = IMG_BASE + img;
  return {
    id: String(id),
    name: d.goodsNm || `상품 ${id}`,
    brand: d.brandInfo?.brandName || '',
    img,
    price,
    normalPrice: p.normalPrice ?? null,
    salePrice: p.salePrice ?? null,
    discountRate: p.finalDiscount ?? p.discountRate ?? null,
    soldOut: d.goodsSaleType && d.goodsSaleType !== 'SALE'
  };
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
