// 옷장 담기: 상품 정보를 모아 두고 내 옷장(Private-Closet) 새 옷 등록 화면을 연다
const CLOSET_DEFAULT_URL = 'https://ricochet-cloud.github.io/Private-Closet/';
const IMPORT_TTL_MS = 15 * 60000; // 15분 안에 옷장에서 열어야 채워짐
const IMPORT_MAX_PX = 1200;       // 옷장 상세 사진 크기와 같게

async function getClosetUrl() {
  const { closetUrl } = await chrome.storage.local.get('closetUrl');
  return closetUrl || CLOSET_DEFAULT_URL;
}

async function prepareClosetImport(id) {
  const info = await fetchProduct(id);
  let imageDataUrl = null;
  for (const src of [info.imgBig, info.img].filter(Boolean)) {
    try { imageDataUrl = await imageToDataUrl(src, IMPORT_MAX_PX); break; } catch (_) { /* 다음 후보 */ }
  }
  const payload = {
    source: 'musinsa',
    goodsNo: info.id,
    url: info.url,
    name: info.name,
    brand: info.brand,
    price: info.price,
    categoryDepth1: info.categoryDepth1,
    categoryDepth2: info.categoryDepth2,
    categoryPath: info.categoryPath,
    imageDataUrl,
    createdAt: Date.now()
  };
  await chrome.storage.local.set({ pendingImport: payload });
  const base = await getClosetUrl();
  await chrome.tabs.create({ url: base.replace(/#.*$/, '') + '#/cloth/new?import=musinsa' });
  return { name: info.name, hasImage: !!imageDataUrl };
}

// 큰 원본(1MB 이상)을 긴 변 1200px JPEG로 줄여서 넘김 (옷장에서 다시 WebP로 압축함)
async function imageToDataUrl(src, maxPx) {
  const res = await fetch(src, { credentials: 'omit' });
  if (!res.ok) throw new Error(`이미지 HTTP ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob());
  const scale = Math.min(1, maxPx / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:image/jpeg;base64,${btoa(bin)}`;
}
