importScripts('common.js', 'countup.js', 'price.js', 'closet.js', 'review.js');

const ALARM_COUNTUP = 'countup-poll';
const ALARM_PRICE = 'price-poll';
const MAX_HISTORY = 360;      // 카운트업 기록 (30초 간격 약 3시간)
const PRICE_BATCH = 15;       // 가격 확인 1회당 최대 상품 수
const PRICE_GAP_MS = 1500;    // 상품 사이 간격 (무신사 서버 부담 줄이기)

const ALARM_COUNTUP_END = 'countup-end';

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') await restoreFromSync();
  await init();
});
chrome.runtime.onStartup.addListener(init);

async function init() {
  const s = await chrome.storage.local.get(['settings', 'priceSettings']);
  if (!s.settings) await chrome.storage.local.set({ settings: COUNTUP_DEFAULTS });
  if (!s.priceSettings) await chrome.storage.local.set({ priceSettings: PRICE_DEFAULTS });
  chrome.alarms.create(ALARM_PRICE, { delayInMinutes: 1, periodInMinutes: 30 });
  // 행사 종료 시각에 카운트업 자동 정리
  if (Date.now() < EVENT_END) chrome.alarms.create(ALARM_COUNTUP_END, { when: EVENT_END + 1000 });
  await applyCountupMode();
}

// 카운트업 켜짐/꺼짐에 맞춰 30초 확인을 시작하거나 멈춤
async function applyCountupMode() {
  if (await isCountupActive()) {
    chrome.alarms.create(ALARM_COUNTUP, { periodInMinutes: 0.5 });
    await pollCountup();
  } else {
    await chrome.alarms.clear(ALARM_COUNTUP);
    chrome.action.setBadgeText({ text: '' });
    chrome.action.setTitle({ title: '무신사 도우미' });
  }
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_COUNTUP_END) {
    await applyCountupMode();
  } else if (alarm.name === ALARM_COUNTUP) {
    if (!(await isCountupActive())) { await applyCountupMode(); return; }
    const info = await pollCountup();
    // 달성이 3분 안쪽이면 10초 간격으로 추가 확인
    if (info && info.etaMs && info.etaMs - Date.now() < 3 * 60000) {
      for (const delay of [10000, 10000]) {
        await new Promise(r => setTimeout(r, delay));
        await pollCountup();
      }
    }
  } else if (alarm.name === ALARM_PRICE) {
    await checkPrices({ onlyDue: true });
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handlers = {
    'refresh': () => pollCountup(),
    'test-notify': () => notify('test', '알림 테스트', '알림이 정상적으로 표시돼요. 준비 완료!', false),
    'price-add': async () => {
      const added = await addTracked(msg.ids || []);
      if (added.length) checkPrices({ ids: added });
      return { added: added.length };
    },
    'price-remove': () => removeTracked(msg.id),
    'price-target': () => setTarget(msg.id, msg.targetPrice),
    'price-watch': () => setWatch(msg.id, msg.variantIds),
    'price-check-now': () => checkPrices({ onlyDue: false }),
    'closet-import': () => prepareClosetImport(msg.id),
    'sync-backup-now': async () => { await chrome.storage.local.remove('syncBackupSig'); return writeSyncBackup(); },
    'sync-backup-read': () => readSyncBackup(),
    'review-info': () => fetchReviewInfo(msg.id)
  };
  const h = handlers[msg && msg.type];
  if (!h) return;
  Promise.resolve(h()).then(r => sendResponse({ ok: true, result: r }))
    .catch(e => sendResponse({ ok: false, error: String(e) }));
  return true;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.countupMode) applyCountupMode();
  if (changes.tracked) scheduleSyncBackup();
});

chrome.notifications.onClicked.addListener(async (id) => {
  const key = `nurl:${id}`;
  const got = await chrome.storage.session.get(key);
  chrome.tabs.create({ url: got[key] || COUNTUP_PAGE });
  chrome.storage.session.remove(key);
  chrome.notifications.clear(id);
});

/* ---------------- 카운트업 ---------------- */

async function pollCountup() {
  let sample;
  try {
    sample = await fetchTick();
  } catch (e) {
    await chrome.storage.local.set({ lastError: String(e), lastErrorAt: Date.now() });
    if (!(await isCountupActive())) return null;
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#888888' });
    return null;
  }

  const store = await chrome.storage.local.get(['history', 'settings', 'notified', 'prevTarget']);
  let history = store.history || [];
  const settings = { ...COUNTUP_DEFAULTS, ...(store.settings || {}) };
  const notified = store.notified || {};

  const last = history[history.length - 1];
  if (!last || sample.t > last.t) {
    history.push(sample);
    if (history.length > MAX_HISTORY) history = history.slice(-MAX_HISTORY);
  }

  const info = analyze(history);

  // 직전 목표를 넘겼으면 달성 알림
  if (store.prevTarget && info.amount >= store.prevTarget * EOK && settings.reachAlert) {
    const key = `reach-${store.prevTarget}`;
    if (!notified[key]) {
      const pct = couponRate(store.prevTarget);
      notify(key, `🎉 ${store.prevTarget.toLocaleString()}억 달성!`,
        `${pct ? pct + '% 쿠폰 ' : ''}선착순 오픈! 지금 바로 무신사 앱에서 받으세요.`, true, COUNTUP_PAGE);
      notified[key] = Date.now();
    }
  }

  const tKey = info.targetEok;
  const pctLabel = info.coupon ? `${info.coupon}% 쿠폰` : '다음 구간';
  if (info.etaMs) {
    const leftMs = info.etaMs - Date.now();
    for (const m of settings.leadMinutes || []) {
      const key = `lead-${tKey}-${m}`;
      if (leftMs <= m * 60000 && leftMs > -60000 && !notified[key]) {
        notify(key, `⏰ ${tKey.toLocaleString()}억 약 ${Math.max(1, Math.round(leftMs / 60000))}분 전`,
          `${pctLabel} 오픈 예상 ${fmtTime(info.etaMs)} · 남은 금액 ${fmtEok(info.remain)}. 앱 켜고 대기하세요!`,
          m <= 3, COUNTUP_PAGE);
        notified[key] = Date.now();
      }
    }
  }
  if (settings.remainEokAlert > 0 && info.remain <= settings.remainEokAlert * EOK) {
    const key = `remain-${tKey}-${settings.remainEokAlert}`;
    if (!notified[key]) {
      notify(key, `🔥 ${tKey.toLocaleString()}억까지 ${fmtEok(info.remain, 2)} 남음`,
        `${pctLabel} 곧 오픈! 계속 새로고침하세요.`, true, COUNTUP_PAGE);
      notified[key] = Date.now();
    }
  }

  const dayAgo = Date.now() - 86400000;
  for (const k of Object.keys(notified)) if (notified[k] < dayAgo) delete notified[k];

  await chrome.storage.local.set({ history, notified, prevTarget: tKey, lastError: null });
  updateBadge(info);
  return info;
}

function updateBadge(info) {
  let text = '';
  let color = '#54B7FF';
  if (info.etaMs) {
    const m = Math.round((info.etaMs - Date.now()) / 60000);
    if (m <= 0) text = 'NOW';
    else if (m < 100) text = `${m}m`;
    else text = `${Math.round(m / 60)}h`;
    if (m <= 3) color = '#FF4D4F';
    else if (m <= 10) color = '#FFA940';
  } else {
    text = (info.remain / EOK).toFixed(0) + '억';
  }
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setTitle({
    title: `카운트업 ${fmtEok(info.amount)} → ${info.targetEok}억 (${fmtEok(info.remain)} 남음)` +
      (info.etaMs ? `\n예상 ${fmtTime(info.etaMs)}` : '')
  });
}

/* ---------------- 가격 추적 ---------------- */

let priceRunning = false;

async function checkPrices({ onlyDue = true, ids = null } = {}) {
  if (priceRunning) return { skipped: true };
  priceRunning = true;
  try {
    const store = await chrome.storage.local.get(['tracked', 'priceSettings']);
    const settings = { ...PRICE_DEFAULTS, ...(store.priceSettings || {}) };
    const dueBefore = Date.now() - settings.intervalHours * 3600000;
    let targets = Object.values(store.tracked || {});
    if (ids) targets = targets.filter(t => ids.includes(t.id));
    else if (onlyDue) targets = targets.filter(t => !t.lastCheckedAt || t.lastCheckedAt < dueBefore);
    targets.sort((a, b) => (a.lastCheckedAt || 0) - (b.lastCheckedAt || 0));
    targets = targets.slice(0, PRICE_BATCH);

    let checked = 0;
    for (const t of targets) {
      let info, err, variants = null;
      try { info = await fetchProduct(t.id); } catch (e) { err = String(e); }
      if (info) {
        try { variants = await fetchStock(t.id); } catch (_) { /* 재고 정보는 실패해도 가격 기록은 유지 */ }
      }
      // 매번 최신 상태를 다시 읽어 팝업에서 바꾼 목표가 등을 덮어쓰지 않게 함
      const { tracked = {} } = await chrome.storage.local.get('tracked');
      const item = tracked[t.id];
      if (!item) continue;
      if (info) {
        const wasSoldOut = !!item.soldOut;
        const events = applyResult(item, info, settings);
        if (variants) events.push(...applyStock(item, variants, wasSoldOut, settings));
        for (const ev of events) notify(`price-${ev.kind}-${t.id}`, ev.title, ev.msg, ev.kind !== 'low', PRODUCT_URL(t.id));
        checked++;
      } else {
        item.lastCheckedAt = Date.now();
        item.lastError = err;
      }
      await chrome.storage.local.set({ tracked });
      await new Promise(r => setTimeout(r, PRICE_GAP_MS));
    }
    return { checked, total: targets.length };
  } finally {
    priceRunning = false;
  }
}

/* ---------------- 자동 백업 (크롬 동기화 저장소) ---------------- */

let syncTimer = null;
function scheduleSyncBackup() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(writeSyncBackup, 5000); // 연달아 바뀌면 한 번만 저장
}

async function writeSyncBackup() {
  try {
    const { tracked = {} } = await chrome.storage.local.get('tracked');
    const rows = toLite(tracked);
    // 가격 확인 때마다 tracked 가 바뀌지만, 백업할 내용(목표가·최저가 등)이 같으면 저장 안 함
    const sig = JSON.stringify(rows);
    const { syncBackupSig } = await chrome.storage.local.get('syncBackupSig');
    if (sig === syncBackupSig) return;
    // 키 하나당 8KB 제한 → 약 7KB씩 나눠 담기 (한글은 글자당 3바이트)
    const chunks = {};
    let cur = [], size = 2, idx = 0;
    const enc = new TextEncoder();
    for (const r of rows) {
      const b = enc.encode(JSON.stringify(r)).length + 1;
      if (cur.length && size + b > 7000) { chunks[`bk_${idx++}`] = cur; cur = []; size = 2; }
      cur.push(r); size += b;
    }
    if (cur.length) chunks[`bk_${idx}`] = cur;
    const prev = await chrome.storage.sync.get('bk_meta');
    const n = Object.keys(chunks).length;
    await chrome.storage.sync.set({ ...chunks, bk_meta: { n, count: rows.length, savedAt: Date.now() } });
    // 줄어든 만큼 남은 옛 조각 지우기
    const old = [];
    for (let i = n; i < (prev.bk_meta?.n || 0); i++) old.push(`bk_${i}`);
    if (old.length) await chrome.storage.sync.remove(old);
    await chrome.storage.local.set({ syncBackupSig: sig, syncBackupInfo: { count: rows.length, savedAt: Date.now(), error: null } });
  } catch (e) {
    await chrome.storage.local.set({ syncBackupInfo: { error: String(e), savedAt: Date.now() } });
  }
}

async function readSyncBackup() {
  const { bk_meta } = await chrome.storage.sync.get('bk_meta');
  if (!bk_meta?.n) return null;
  const keys = Array.from({ length: bk_meta.n }, (_, i) => `bk_${i}`);
  const got = await chrome.storage.sync.get(keys);
  return { meta: bk_meta, tracked: fromLite(keys.flatMap(k => got[k] || [])) };
}

// 새로 설치했는데 추적 목록이 비어 있으면 동기화 백업에서 복구
async function restoreFromSync() {
  try {
    const { tracked = {} } = await chrome.storage.local.get('tracked');
    if (Object.keys(tracked).length) return;
    const bk = await readSyncBackup();
    if (!bk || !Object.keys(bk.tracked).length) return;
    await chrome.storage.local.set({ tracked: bk.tracked });
    notify('restore', '추적 목록을 복구했어요', `자동 백업에서 상품 ${Object.keys(bk.tracked).length}개를 불러왔어요. 가격은 곧 다시 확인해요.`, false);
  } catch (_) { /* 복구 실패해도 설치는 계속 */ }
}
