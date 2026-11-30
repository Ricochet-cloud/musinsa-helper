// 옷장 사이트 안에서 동작: 옷장 등록 화면이 "준비됐다"고 알리면 담아 둔 무신사 상품 정보를 넘겨줌
(() => {
  const DEFAULT_URL = 'https://ricochet-cloud.github.io/Private-Closet/';
  const TTL_MS = 15 * 60000;

  window.addEventListener('message', async (event) => {
    if (event.source !== window || event.data?.type !== 'CLOSET_IMPORT_READY') return;
    const { pendingImport, closetUrl } = await chrome.storage.local.get(['pendingImport', 'closetUrl']);
    // 설정한 옷장 주소에서만 넘겨줌 (다른 github.io 페이지에는 안 보냄)
    const base = (closetUrl || DEFAULT_URL).replace(/#.*$/, '');
    const onCloset = location.href.startsWith(base) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(location.href);
    if (!onCloset || !pendingImport) return;
    if (Date.now() - (pendingImport.createdAt || 0) > TTL_MS) {
      await chrome.storage.local.remove('pendingImport');
      return;
    }
    window.postMessage({ type: 'CLOSET_IMPORT_DATA', payload: pendingImport }, location.origin);
    await chrome.storage.local.remove('pendingImport');
  });
})();
