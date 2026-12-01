// 카운트업 로직
const TICK_URL = 'https://rcb.musinsa.com/rcb-tick.json';
const COUNTUP_PAGE = 'https://www.musinsa.com/campaign/mujinjangsale/benefit#countup';
const STEP = 100 * EOK; // 100억 단위 구간
const EVENT_END = new Date('2026-12-03T00:00:00+09:00').getTime(); // 12.02(수) 24:00

// 구간별 쿠폰 할인율 (페이지에서 확인한 값)
function couponRate(targetEok) {
  if (targetEok > 4200) return null;
  if (targetEok >= 4000) return 50;
  if (targetEok >= 3600) return 40;
  if (targetEok >= 3100) return 35;
  if (targetEok >= 2100) return 30;
  if (targetEok >= 1100) return 25;
  return 20;
}

const COUNTUP_DEFAULTS = {
  leadMinutes: [10, 3],   // 예상 달성 N분 전 알림
  remainEokAlert: 1,      // 남은 금액 N억 이하 알림 (0이면 끔)
  reachAlert: true        // 달성 즉시 알림
};

async function fetchTick() {
  const res = await fetch(`${TICK_URL}?timestamp=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = await res.json();
  if (typeof j.pay_amount !== 'number') throw new Error('pay_amount 없음');
  return { t: (j.timestamp || Math.floor(Date.now() / 1000)) * 1000, a: j.pay_amount, qty: j.total_order_qty };
}

// 최근 샘플로 속도(원/ms) 계산: 최근 15분, 데이터가 부족하면 최대 60분까지 확장
function calcRate(history) {
  if (!history || history.length < 2) return null;
  const last = history[history.length - 1];
  for (const win of [15, 30, 60]) {
    const from = last.t - win * 60000;
    const first = history.find(s => s.t >= from);
    if (first && last.t - first.t >= 2 * 60000 && last.a > first.a) {
      return { perMs: (last.a - first.a) / (last.t - first.t), windowMin: Math.round((last.t - first.t) / 60000) };
    }
  }
  const first = history[0];
  if (last.t - first.t >= 30000 && last.a > first.a) {
    return { perMs: (last.a - first.a) / (last.t - first.t), windowMin: Math.max(1, Math.round((last.t - first.t) / 60000)) };
  }
  return null;
}

function analyze(history) {
  if (!history || !history.length) return null;
  const last = history[history.length - 1];
  const targetEok = Math.floor(last.a / STEP) * 100 + 100;
  const target = targetEok * EOK;
  const remain = target - last.a;
  const rate = calcRate(history);
  let etaMs = null;
  if (rate && rate.perMs > 0) etaMs = last.t + remain / rate.perMs;
  return {
    amount: last.a,
    sampledAt: last.t,
    targetEok,
    coupon: couponRate(targetEok),
    remain,
    rate,
    etaMs,
    afterEnd: etaMs ? (Date.now() < EVENT_END && etaMs > EVENT_END) : false
  };
}

// 카운트업 탭/확인 켜짐 여부: auto = 행사 기간에만, on = 항상, off = 끔
function countupActive(mode, now = Date.now()) {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return now < EVENT_END;
}

async function isCountupActive() {
  const { countupMode = 'auto' } = await chrome.storage.local.get('countupMode');
  return countupActive(countupMode);
}
