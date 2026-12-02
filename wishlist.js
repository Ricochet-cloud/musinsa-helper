// 위시리스트 글 재료: 가격 추적 중인 찜 상품을 골라
// ① 번호 붙은 사진을 받고 ② Claude에게 줄 글 재료 텍스트를 복사한다.
const $ = (id) => document.getElementById(id);
const DRAFT_KEY = 'wishlistDraft';

let items = [];                 // 추적 목록
let draft = { selected: [], memos: {}, title: '', titleMonth: '' };
const thisMonth = () => folderName().slice(-7); // YYYY-MM

const monthLabel = () => `${new Date().getMonth() + 1}월 쇼핑 위시리스트`;
const folderName = () => {
  const d = new Date();
  return `위시리스트_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const pad2 = (n) => String(n).padStart(2, '0');

// 파일 이름에 못 쓰는 문자 정리 + 길이 제한
function safeName(s, max = 30) {
  return String(s || '')
    .replace(/[\\/:*?"<>|#%&{}$!'`=@+^~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim()
    .replace(/\s/g, '_')
    .replace(/[_.]+$/, '') || '상품';
}

async function saveDraft() {
  await chrome.storage.local.set({ [DRAFT_KEY]: draft });
}

/* ---------------- 화면 ---------------- */

function sortedItems() {
  const by = $('sort').value;
  const list = [...items];
  if (by === 'brand') list.sort((a, b) => (a.brand || '').localeCompare(b.brand || '') || (a.name || '').localeCompare(b.name || ''));
  else if (by === 'price') list.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
  else list.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  return list;
}

function render() {
  const grid = $('grid');
  grid.textContent = '';
  $('empty').hidden = items.length > 0;

  for (const it of sortedItems()) {
    const idx = draft.selected.indexOf(it.id);
    const card = document.createElement('div');
    card.className = 'card' + (idx >= 0 ? ' on' : '');

    const img = document.createElement('img');
    if (it.img) img.src = it.img;
    img.alt = '';
    const no = document.createElement('div');
    no.className = 'no';
    no.textContent = idx >= 0 ? pad2(idx + 1) : '+';

    const body = document.createElement('div');
    body.className = 'body';
    const brand = document.createElement('div');
    brand.className = 'brand';
    brand.textContent = it.brand || ' ';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = it.name;
    name.title = it.name;
    const price = document.createElement('div');
    price.className = 'price';
    price.textContent = (it.price != null ? fmtWon(it.price) : '-') + (it.soldOut ? ' · 품절' : '');
    if (it.lowest != null && it.price != null && it.lowest < it.price) {
      const low = document.createElement('span');
      low.className = 'low';
      low.textContent = `최저 ${fmtWon(it.lowest)}`;
      price.append(low);
    }

    const memo = document.createElement('input');
    memo.className = 'memo';
    memo.placeholder = '한 줄 메모 (선택)';
    memo.value = draft.memos[it.id] || '';
    memo.disabled = idx < 0;
    memo.addEventListener('click', (e) => e.stopPropagation());
    memo.addEventListener('input', () => {
      draft.memos[it.id] = memo.value;
      saveDraft();
    });

    body.append(brand, name, price, memo);
    card.append(img, no, body);
    card.addEventListener('click', () => toggle(it.id));
    grid.append(card);
  }

  const n = draft.selected.length;
  $('count').textContent = `${n}개 선택`;
  $('photos').disabled = n === 0;
  $('copy').disabled = n === 0;
}

function toggle(id) {
  const i = draft.selected.indexOf(id);
  if (i >= 0) draft.selected.splice(i, 1);
  else draft.selected.push(id);
  saveDraft();
  render();
}

function setMsg(text, err) {
  $('msg').textContent = text;
  $('msg').className = 'msg' + (err ? ' err' : '');
}

/* ---------------- 상세 정보 ---------------- */

// 고른 상품의 최신 정보(가격·소재·카테고리·큰 사진)를 불러온다. 실패하면 저장된 정보로 대신한다.
async function loadDetails(onProgress) {
  const byId = new Map(items.map((it) => [it.id, it]));
  const out = [];
  for (let i = 0; i < draft.selected.length; i++) {
    const id = draft.selected[i];
    const saved = byId.get(id) || { id, name: `상품 ${id}` };
    onProgress?.(`상품 정보 불러오는 중… ${i + 1}/${draft.selected.length}`);
    let fresh = null;
    try {
      fresh = await fetchReviewInfo(id);
    } catch (_) {
      fresh = null;
    }
    out.push({
      no: i + 1,
      id,
      url: PRODUCT_URL(id),
      brand: fresh?.brand || saved.brand || '',
      brandEn: fresh?.brandEn || '',
      name: fresh?.name || saved.name,
      price: fresh?.price ?? saved.price ?? null,
      normalPrice: fresh?.normalPrice ?? saved.normalPrice ?? null,
      discountRate: fresh?.discountRate ?? saved.discountRate ?? null,
      lowest: saved.lowest ?? null,
      soldOut: !!saved.soldOut,
      category: fresh?.categoryPath || '',
      material: fresh?.material || '',
      colors: fresh?.colors || [],
      // 저장된 사진은 목록용 작은 크기(_500)라서 큰 사진(_big) 주소로 바꿔 쓴다
      img: fresh?.imgBig || (saved.img || '').replace(/_500\.(jpe?g|png|webp)$/i, '_big.$1'),
      memo: (draft.memos[id] || '').trim(),
      stale: !fresh
    });
  }
  return out;
}

function photoFileName(d) {
  const ext = (d.img.match(/\.(jpe?g|png|webp|gif)(?:\?|$)/i)?.[1] || 'jpg').toLowerCase();
  return `${pad2(d.no)}_${safeName(d.brandEn || d.brand, 16)}_${safeName(d.name, 28)}.${ext}`;
}

/* ---------------- 글 재료 텍스트 ---------------- */

function priceLine(d) {
  if (d.price == null) return '가격: [가격 확인]';
  const parts = [];
  if (d.normalPrice && d.normalPrice > d.price) parts.push(`정가 ${fmtWon(d.normalPrice)}`);
  parts.push(`지금 ${fmtWon(d.price)}${d.discountRate ? ` (${d.discountRate}% 할인)` : ''}`);
  if (d.lowest != null && d.lowest < d.price) parts.push(`추적 중 최저 ${fmtWon(d.lowest)}`);
  return '가격: ' + parts.join(' / ') + (d.soldOut ? ' · 현재 품절' : '');
}

function buildMaterial(details) {
  const title = $('title').value.trim() || monthLabel();
  const lines = [
    `[위시리스트 재료] ${title}`,
    `상품 ${details.length}개 · 사진 폴더: 다운로드/${folderName()} (파일 앞 번호 = 상품 번호)`,
    '사진은 상품마다 대표 사진 1장이에요. 리뷰 사진 등을 더 넣으면 [이미지 N] 번호를 다시 맞춰주세요.',
    ''
  ];
  for (const d of details) {
    lines.push(`[${pad2(d.no)}] ${d.brand}${d.brandEn && d.brandEn !== d.brand ? ` (${d.brandEn})` : ''} — ${d.name}`);
    lines.push(priceLine(d));
    if (d.category) lines.push(`카테고리: ${d.category}`);
    if (d.material) lines.push(`소재: ${d.material}`);
    if (d.colors.length > 1) lines.push(`컬러: ${d.colors.slice(0, 8).join(', ')}`);
    lines.push(`링크: ${d.url}`);
    lines.push(`사진: ${photoFileName(d)}`);
    lines.push(`메모: ${d.memo || '(없음)'}`);
    if (d.stale) lines.push('(최신 정보를 못 불러와서 저장된 정보로 적었어요)');
    lines.push('');
  }
  lines.push('위 재료로 Viva la Vida 위시리스트 글 초안을 [이미지 N] 블록 형식으로 써주세요.');
  return lines.join('\n');
}

/* ---------------- 버튼 ---------------- */

$('copy').addEventListener('click', async () => {
  const btn = $('copy');
  btn.disabled = true;
  try {
    const details = await loadDetails((m) => setMsg(m));
    const text = buildMaterial(details);
    await navigator.clipboard.writeText(text);
    const stale = details.filter((d) => d.stale).length;
    setMsg(`✓ 글 재료를 복사했어요 (${details.length}개). Claude한테 붙여넣어 주세요.` +
      (stale ? `\n⚠ ${stale}개는 최신 정보를 못 불러와 저장된 정보로 적었어요.` : ''));
  } catch (e) {
    setMsg('복사하지 못했어요: ' + e.message, true);
  } finally {
    btn.disabled = draft.selected.length === 0;
  }
});

$('photos').addEventListener('click', async () => {
  const btn = $('photos');
  btn.disabled = true;
  try {
    const details = await loadDetails((m) => setMsg(m));
    const folder = folderName();
    let ok = 0;
    const failed = [];
    for (const d of details) {
      if (!d.img) {
        failed.push(pad2(d.no));
        continue;
      }
      setMsg(`사진 받는 중… ${d.no}/${details.length}`);
      try {
        await chrome.downloads.download({
          url: d.img,
          filename: `${folder}/${photoFileName(d)}`,
          conflictAction: 'overwrite',
          saveAs: false
        });
        ok++;
      } catch (_) {
        failed.push(pad2(d.no));
      }
    }
    setMsg(`✓ 사진 ${ok}장을 다운로드/${folder} 폴더에 저장했어요.` +
      (failed.length ? `\n⚠ ${failed.join(', ')}번은 사진을 못 받았어요.` : '') +
      '\n붙여넣기 도우미의 사진 모음에 끌어다 놓으면 번호순으로 정렬돼요.');
  } catch (e) {
    setMsg('사진을 받지 못했어요: ' + e.message, true);
  } finally {
    btn.disabled = draft.selected.length === 0;
  }
});

$('clearSel').addEventListener('click', () => {
  draft.selected = [];
  saveDraft();
  render();
  setMsg('');
});

$('sort').addEventListener('change', render);
$('title').addEventListener('input', () => {
  draft.title = $('title').value;
  draft.titleMonth = thisMonth();
  saveDraft();
});

/* ---------------- 시작 ---------------- */

(async () => {
  const { tracked = {}, [DRAFT_KEY]: saved } = await chrome.storage.local.get(['tracked', DRAFT_KEY]);
  items = Object.values(tracked);
  if (saved) draft = { selected: [], memos: {}, title: '', ...saved };
  // 추적 해제된 상품은 선택에서 뺀다
  draft.selected = draft.selected.filter((id) => tracked[id]);
  // 지난달에 적은 제목이면 이번 달 기본 제목으로
  $('title').value = draft.title && draft.titleMonth === thisMonth() ? draft.title : monthLabel();
  render();
})();
