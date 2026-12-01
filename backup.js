const $ = (id) => document.getElementById(id);
const BACKUP_APP = 'musinsa-helper';
// 파일에 담을 설정 (카운트업 기록·알림 기록·옷장 임시 데이터는 제외)
const SETTING_KEYS = ['settings', 'priceSettings', 'reviewPrefs', 'closetUrl', 'countupMode'];

function msg(id, text, isErr) {
  const el = $(id);
  el.textContent = text;
  el.className = 'msg' + (isErr ? ' err' : '');
}

async function refreshInfo() {
  const { tracked = {}, syncBackupInfo } = await chrome.storage.local.get(['tracked', 'syncBackupInfo']);
  $('exportInfo').textContent = `추적 중인 상품 ${Object.keys(tracked).length}개`;
  if (syncBackupInfo?.error) $('syncInfo').textContent = `마지막 자동 백업 실패: ${syncBackupInfo.error}`;
  else if (syncBackupInfo?.savedAt) $('syncInfo').textContent = `마지막 자동 백업: ${fmtTime(syncBackupInfo.savedAt)} · 상품 ${syncBackupInfo.count}개`;
  else $('syncInfo').textContent = '아직 자동 백업 기록이 없어요.';
}

/* ---------- 내보내기 ---------- */
$('export').addEventListener('click', async () => {
  const data = await chrome.storage.local.get(['tracked', ...SETTING_KEYS]);
  const body = {
    app: BACKUP_APP,
    version: chrome.runtime.getManifest().version,
    exportedAt: new Date().toISOString(),
    data
  };
  const blob = new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' });
  const d = new Date();
  const name = `musinsa-helper-backup-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  msg('exportMsg', `${name} 으로 저장했어요 (상품 ${Object.keys(data.tracked || {}).length}개).`);
});

/* ---------- 파일 불러오기 ---------- */
let pending = null;
$('file').addEventListener('change', async () => {
  pending = null;
  $('import').disabled = true;
  $('preview').textContent = '';
  const f = $('file').files?.[0];
  if (!f) return;
  try {
    const body = JSON.parse(await f.text());
    if (body?.app !== BACKUP_APP || typeof body.data?.tracked !== 'object') throw new Error('무신사 도우미 백업 파일이 아니에요.');
    pending = body;
    const n = Object.keys(body.data.tracked || {}).length;
    $('preview').textContent = `${body.exportedAt ? fmtTime(Date.parse(body.exportedAt)) + ' 에 만든 ' : ''}백업 · 상품 ${n}개`;
    $('import').disabled = false;
  } catch (e) {
    $('preview').textContent = '';
    msg('importMsg', `파일을 읽지 못했어요: ${e.message}`, true);
  }
});

$('import').addEventListener('click', async () => {
  if (!pending) return;
  const mode = document.querySelector('input[name=mode]:checked').value;
  const incoming = pending.data.tracked || {};
  const { tracked = {} } = await chrome.storage.local.get('tracked');
  if (mode === 'replace' && !confirm(`지금 추적 중인 상품 ${Object.keys(tracked).length}개를 지우고 백업 파일 내용으로 바꿀까요?`)) return;
  const next = mode === 'replace' ? mergeTracked({}, incoming) : mergeTracked(tracked, incoming);
  const toSet = { tracked: next };
  if ($('withSettings').checked) for (const k of SETTING_KEYS) if (k in pending.data) toSet[k] = pending.data[k];
  await chrome.storage.local.set(toSet);
  msg('importMsg', `불러왔어요. 지금 추적 중인 상품 ${Object.keys(next).length}개.`);
  refreshInfo();
});

/* ---------- 자동 백업 ---------- */
$('syncNow').addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'sync-backup-now' });
  msg('syncMsg', res?.ok ? '자동 백업에 저장했어요.' : `저장 실패: ${res?.error}`, !res?.ok);
  refreshInfo();
});

$('syncRestore').addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'sync-backup-read' });
  const bk = res?.result;
  if (!res?.ok || !bk) { msg('syncMsg', '자동 백업이 없어요.', true); return; }
  const { tracked = {} } = await chrome.storage.local.get('tracked');
  const next = mergeTracked(tracked, bk.tracked);
  await chrome.storage.local.set({ tracked: next });
  msg('syncMsg', `자동 백업(${fmtTime(bk.meta.savedAt)})에서 상품 ${Object.keys(bk.tracked).length}개를 합쳤어요.`);
  refreshInfo();
});

refreshInfo();
