const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);
const LEAD_OPTIONS = [30, 10, 5, 3, 1];

/* ---------------- 탭 ---------------- */
async function showTab(name) {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  $('tab-countup').hidden = name !== 'countup';
  $('tab-price').hidden = name !== 'price';
  await chrome.storage.local.set({ lastTab: name });
  if (name === 'price') renderPrices();
}
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));

/* ---------------- 카운트업 ---------------- */
async function renderCountup() {
  const { history = [], lastError } = await chrome.storage.local.get(['history', 'lastError']);
  const info = analyze(history);
  $('err').textContent = lastError ? `불러오기 오류: ${lastError}` : '';
  if (!info) { $('updated').textContent = '데이터를 기다리는 중…'; return; }

  const base = (info.targetEok - 100) * EOK;
  const progress = Math.min(100, Math.max(0, (info.amount - base) / (100 * EOK) * 100));
  $('amount').textContent = info.amount.toLocaleString('ko-KR') + '원';
  $('fill').style.width = progress.toFixed(1) + '%';
  $('remain').textContent = `남은 금액 ${fmtEok(info.remain, 2)}`;
  $('target').textContent = `${info.targetEok.toLocaleString()}억 목표`;
  $('chip').textContent = info.coupon ? `${info.coupon}% 쿠폰` : '마지막 구간 완료';
  $('updated').textContent = `${fmtTime(info.sampledAt)} 기준 · 30초마다 자동 확인`;

  const eta = $('eta');
  eta.className = 'eta';
  if (info.etaMs) {
    const left = info.etaMs - Date.now();
    eta.textContent = fmtTime(info.etaMs);
    if (left <= 3 * 60000) eta.classList.add('hot');
    else if (left <= 10 * 60000) eta.classList.add('warm');
    $('etaSub').textContent = info.afterEnd
      ? `약 ${fmtDuration(left)} 뒤 · 지금 속도면 행사 종료 후라 어려울 수 있어요`
      : `약 ${fmtDuration(left)} 뒤 (최근 ${info.rate.windowMin}분 속도 기준)`;
    $('perMin').textContent = fmtEok(info.rate.perMs * 60000, 2);
    $('perHour').textContent = fmtEok(info.rate.perMs * 3600000, 1);
  } else {
    eta.textContent = '계산 중';
    $('etaSub').textContent = '속도 계산에는 2분 이상의 기록이 필요해요';
    $('perMin').textContent = '-';
    $('perHour').textContent = '-';
  }
  drawSpark(history);
}

function drawSpark(history) {
  const c = $('spark');
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  const now = history.length ? history[history.length - 1].t : Date.now();
  const pts = history.filter(s => s.t >= now - 60 * 60000);
  if (pts.length < 2) return;
  const minA = pts[0].a, maxA = pts[pts.length - 1].a;
  const minT = pts[0].t, maxT = pts[pts.length - 1].t;
  const W = c.width, H = c.height, pad = 6;
  const x = t => pad + (t - minT) / Math.max(1, maxT - minT) * (W - pad * 2);
  const y = a => H - pad - (a - minA) / Math.max(1, maxA - minA) * (H - pad * 2);
  ctx.strokeStyle = '#54B7FF';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach((p, i) => i ? ctx.lineTo(x(p.t), y(p.a)) : ctx.moveTo(x(p.t), y(p.a)));
  ctx.stroke();
  ctx.fillStyle = '#9a9a9a';
  ctx.font = '20px sans-serif';
  ctx.fillText('최근 1시간', pad, 22);
}

async function loadCountupSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  const s = { ...COUNTUP_DEFAULTS, ...(settings || {}) };
  const box = $('leads');
  box.textContent = '';
  for (const m of LEAD_OPTIONS) {
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = m;
    cb.checked = s.leadMinutes.includes(m);
    cb.addEventListener('change', saveCountupSettings);
    label.append(cb, `${m}분 전`);
    box.append(label);
  }
  $('remainSel').value = String(s.remainEokAlert);
  $('reach').checked = s.reachAlert;
}

async function saveCountupSettings() {
  const leadMinutes = [...document.querySelectorAll('#leads input:checked')].map(i => Number(i.value));
  await chrome.storage.local.set({
    settings: { leadMinutes, remainEokAlert: Number($('remainSel').value), reachAlert: $('reach').checked }
  });
}

$('remainSel').addEventListener('change', saveCountupSettings);
$('reach').addEventListener('change', saveCountupSettings);
$('refresh').addEventListener('click', async () => {
  $('refresh').textContent = '확인 중…';
  await send({ type: 'refresh' });
  $('refresh').textContent = '새로고침';
  renderCountup();
});
$('open').addEventListener('click', () => chrome.tabs.create({ url: COUNTUP_PAGE }));
$('test').addEventListener('click', () => send({ type: 'test-notify' }));

/* ---------------- 가격 추적 ---------------- */
let editing = false; // 목표가 입력 중에는 목록을 다시 그리지 않음

async function renderPrices() {
  if (editing) return;
  const { tracked = {} } = await chrome.storage.local.get('tracked');
  const items = Object.values(tracked);
  $('trackCount').textContent = items.length ? `(${items.length})` : '';
  $('empty').hidden = items.length > 0;

  // 최근에 가격이 바뀐 상품이 위로
  const lastChange = (it) => (it.points?.length ? it.points[it.points.length - 1].t : 0);
  items.sort((a, b) => lastChange(b) - lastChange(a) || (b.addedAt || 0) - (a.addedAt || 0));

  const list = $('list');
  list.textContent = '';
  for (const it of items) list.append(itemRow(it));
}

function itemRow(it) {
  const url = PRODUCT_URL(it.id);
  const row = document.createElement('div');
  row.className = 'item';

  const img = document.createElement('img');
  if (it.img) img.src = it.img;
  img.alt = '';
  img.addEventListener('click', () => chrome.tabs.create({ url }));

  const info = document.createElement('div');
  info.className = 'info';
  const brand = document.createElement('div');
  brand.className = 'brand';
  brand.textContent = it.brand || ' ';
  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = it.name;
  name.title = it.name;
  name.addEventListener('click', () => chrome.tabs.create({ url }));

  const prices = document.createElement('div');
  prices.className = 'prices';
  const now = document.createElement('span');
  now.className = 'now';
  const trend = priceTrend(it);
  if (it.price == null) {
    now.textContent = it.lastError ? '불러오기 실패' : '확인 중…';
  } else {
    now.textContent = fmtWon(it.price) + (trend < 0 ? ' ▼' : trend > 0 ? ' ▲' : '');
    if (trend < 0) now.classList.add('down');
    if (trend > 0) now.classList.add('up');
  }
  prices.append(now);
  if (it.discountRate) {
    const dr = document.createElement('span');
    dr.className = 'muted';
    dr.textContent = `${it.discountRate}%`;
    prices.append(dr);
  }
  if (it.soldOut) prices.append(badge('품절', 'sold'));
  else if (it.price != null && it.lowest != null && it.price <= it.lowest && (it.points?.length || 0) > 1) prices.append(badge('최저가'));
  if (it.targetPrice && it.price != null && it.price <= it.targetPrice) prices.append(badge('목표 도달', 'goal'));

  const meta = document.createElement('div');
  meta.className = 'meta';
  const low = document.createElement('span');
  low.className = 'muted';
  low.textContent = it.lowest != null ? `최저 ${fmtWon(it.lowest)}` : '';
  const target = document.createElement('input');
  target.type = 'number';
  target.min = '0';
  target.step = '1000';
  target.placeholder = '목표가 (원)';
  target.value = it.targetPrice || '';
  target.addEventListener('focus', () => { editing = true; });
  target.addEventListener('blur', async () => {
    editing = false;
    await send({ type: 'price-target', id: it.id, targetPrice: Number(target.value) || 0 });
  });
  target.addEventListener('keydown', (e) => { if (e.key === 'Enter') target.blur(); });
  meta.append(target, low);

  info.append(brand, name, prices, meta);
  const stock = stockSection(it);
  if (stock) info.append(stock);

  const del = document.createElement('button');
  del.className = 'del';
  del.textContent = '×';
  del.title = '추적 해제';
  del.addEventListener('click', () => send({ type: 'price-remove', id: it.id }));

  row.append(img, info, del);
  return row;
}

// 품절 옵션 목록 + 재입고 알림 받을 옵션 선택
const openStock = new Set();
function stockSection(it) {
  const outs = (it.variants || []).filter(v => v.out);
  if (!outs.length) return null;
  const watch = new Set(it.watchVariants || []);
  const wrap = document.createElement('div');
  wrap.className = 'stock';

  const toggle = document.createElement('div');
  toggle.className = 'stock-toggle';
  const watching = outs.filter(v => watch.has(v.id)).length;
  toggle.textContent = `품절 옵션 ${outs.length}개` + (watching ? ` · 🔔 ${watching}개 재입고 대기` : ' · 재입고 알림 설정') +
    (openStock.has(it.id) ? ' ▴' : ' ▾');
  toggle.addEventListener('click', () => {
    openStock.has(it.id) ? openStock.delete(it.id) : openStock.add(it.id);
    renderPrices();
  });
  wrap.append(toggle);

  if (openStock.has(it.id)) {
    const box = document.createElement('div');
    box.className = 'stock-box';
    for (const v of outs) {
      const label = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = watch.has(v.id);
      cb.addEventListener('change', () => {
        cb.checked ? watch.add(v.id) : watch.delete(v.id);
        send({ type: 'price-watch', id: it.id, variantIds: [...watch] });
      });
      label.append(cb, v.label);
      box.append(label);
    }
    wrap.append(box);
  }
  return wrap;
}

function badge(text, cls) {
  const b = document.createElement('span');
  b.className = 'badge' + (cls ? ' ' + cls : '');
  b.textContent = text;
  return b;
}

// 현재 탭(좋아요 페이지 등)에 보이는 상품을 모두 추적 목록에 추가
$('importTab').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https:\/\/www\.musinsa\.com\//.test(tab.url || '')) {
    $('priceStatus').textContent = '무신사 페이지(좋아요 목록 등)를 연 상태에서 눌러주세요.';
    return;
  }
  const [{ result: ids = [] } = {}] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const set = new Set();
      document.querySelectorAll('a[href*="/products/"]').forEach(a => {
        const m = a.href.match(/\/products\/(\d+)/);
        if (m) set.add(m[1]);
      });
      // 일부 목록은 링크 대신 data 속성에 상품번호를 넣어둠
      document.querySelectorAll('[data-item-id],[data-goods-no]').forEach(el => {
        const v = el.getAttribute('data-item-id') || el.getAttribute('data-goods-no');
        if (/^\d{5,}$/.test(v || '')) set.add(v);
      });
      return [...set];
    }
  });
  if (!ids.length) {
    $('priceStatus').textContent = '이 페이지에서 상품을 찾지 못했어요. 스크롤해서 상품을 불러온 뒤 다시 눌러주세요.';
    return;
  }
  const res = await send({ type: 'price-add', ids });
  const added = res?.result?.added ?? 0;
  $('priceStatus').textContent = `${ids.length}개 중 새로 ${added}개 추가했어요. 가격은 순서대로 확인해요(1회 최대 15개).`;
  renderPrices();
});

$('checkNow').addEventListener('click', async () => {
  const btn = $('checkNow');
  btn.disabled = true;
  btn.textContent = '확인 중…';
  const res = await send({ type: 'price-check-now' });
  btn.disabled = false;
  btn.textContent = '지금 가격 확인';
  const r = res?.result || {};
  $('priceStatus').textContent = r.skipped ? '이미 확인 중이에요. 잠시 후 다시 봐주세요.'
    : `${r.checked ?? 0}개 상품 가격을 확인했어요 (${fmtTime(Date.now())}).`;
  renderPrices();
});

async function loadPriceSettings() {
  const { priceSettings } = await chrome.storage.local.get('priceSettings');
  const s = { ...PRICE_DEFAULTS, ...(priceSettings || {}) };
  $('intervalSel').value = String(s.intervalHours);
  $('newLow').checked = s.notifyNewLow;
  $('targetOn').checked = s.notifyTarget;
  $('restockOn').checked = s.notifyRestock;
}
async function savePriceSettings() {
  await chrome.storage.local.set({ priceSettings: {
    intervalHours: Number($('intervalSel').value),
    notifyNewLow: $('newLow').checked,
    notifyTarget: $('targetOn').checked,
    notifyRestock: $('restockOn').checked
  } });
}
// 옷장 주소 (비우면 기본 주소)
(async () => {
  const { closetUrl } = await chrome.storage.local.get('closetUrl');
  $('closetUrl').value = closetUrl || '';
})();
$('closetUrl').addEventListener('change', async () => {
  const v = $('closetUrl').value.trim();
  if (v && !/^https?:\/\//.test(v)) { $('closetUrl').value = ''; return; }
  if (v) await chrome.storage.local.set({ closetUrl: v.endsWith('/') ? v : v + '/' });
  else await chrome.storage.local.remove('closetUrl');
});

['intervalSel', 'newLow', 'targetOn', 'restockOn'].forEach(id => $(id).addEventListener('change', savePriceSettings));

/* ---------------- 시작 ---------------- */
chrome.storage.onChanged.addListener((c) => {
  if (c.history || c.lastError) renderCountup();
  if (c.tracked) renderPrices();
});

/* ---------------- 카운트업 켜기/끄기 · 백업 ---------------- */
let countupTimer = null;

// 카운트업이 꺼져 있으면(행사 끝·직접 끔) 탭을 숨기고 가격 추적만 보여줌
async function applyLayout() {
  const { countupMode = 'auto', lastTab = 'countup' } = await chrome.storage.local.get(['countupMode', 'lastTab']);
  const active = countupActive(countupMode);
  document.querySelector('.tabs').hidden = !active;
  $('countupMode').value = countupMode;
  $('countupModeHint').textContent = countupMode === 'auto'
    ? (active ? '지금은 행사 기간이라 켜져 있어요. 12/3 00:00 에 자동으로 꺼져요.' : '행사가 끝나서 꺼져 있어요. 다음 무진장 때 "항상 켜기"로 다시 켜세요.')
    : (countupMode === 'on' ? '행사 기간과 상관없이 계속 켜져 있어요.' : '꺼져 있어요. 다음 무진장 때 "항상 켜기"로 바꾸면 다시 나타나요.');
  clearInterval(countupTimer);
  if (active) {
    await showTab(lastTab);
    renderCountup();
    send({ type: 'refresh' }).then(renderCountup).catch(() => {});
    countupTimer = setInterval(renderCountup, 15000);
  } else {
    $('tab-countup').hidden = true;
    $('tab-price').hidden = false;
    renderPrices();
  }
}

$('countupMode').addEventListener('change', async () => {
  await chrome.storage.local.set({ countupMode: $('countupMode').value });
  applyLayout();
});
$('countupOff').addEventListener('click', async () => {
  await chrome.storage.local.set({ countupMode: 'off', lastTab: 'price' });
  applyLayout();
});
$('openBackup').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('backup.html') }));
$('openWishlist').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('wishlist.html') }));

async function renderBackupInfo() {
  const { syncBackupInfo } = await chrome.storage.local.get('syncBackupInfo');
  $('backupInfo').textContent = syncBackupInfo?.savedAt && !syncBackupInfo.error
    ? `자동 백업: ${fmtTime(syncBackupInfo.savedAt)} · 상품 ${syncBackupInfo.count}개`
    : '자동 백업: 추적 목록이 바뀌면 크롬 동기화에 저장돼요';
}

(async () => {
  loadCountupSettings();
  loadPriceSettings();
  renderBackupInfo();
  await applyLayout();
  renderPrices();
})();
