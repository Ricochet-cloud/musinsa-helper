// 공통 유틸 (백그라운드 · 팝업 · 공용)
const EOK = 100000000; // 1억

function fmtEok(won, digits = 1) {
  return (won / EOK).toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + '억';
}

function fmtWon(won) {
  return (won == null ? '-' : Number(won).toLocaleString('ko-KR') + '원');
}

function fmtTime(ms) {
  const d = new Date(ms);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? `${hh}:${mm}` : `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

function fmtDuration(ms) {
  if (ms <= 0) return '곧';
  const m = Math.round(ms / 60000);
  if (m < 1) return '1분 이내';
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  return `${h}시간 ${m % 60}분`;
}

function notify(id, title, message, requireInteraction, url) {
  const nid = `${id}-${Date.now()}`;
  if (url) chrome.storage.session?.set({ [`nurl:${nid}`]: url });
  chrome.notifications.create(nid, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title,
    message,
    priority: 2,
    requireInteraction: !!requireInteraction
  });
}
