// 무신사 상품 페이지에 [가격 추적] 버튼 추가
(() => {
  const BTN_ID = 'mh-track-btn';
  let currentId = null;

  function productId() {
    const m = location.pathname.match(/^\/products\/(\d+)/);
    return m ? m[1] : null;
  }

  async function isTracked(id) {
    const { tracked = {} } = await chrome.storage.local.get('tracked');
    return !!tracked[id];
  }

  function style(btn, on) {
    Object.assign(btn.style, {
      position: 'fixed', right: '20px', bottom: '96px', zIndex: 2147483647,
      padding: '11px 16px', borderRadius: '999px', border: '0', cursor: 'pointer',
      fontSize: '13px', fontWeight: '800', letterSpacing: '-0.2px',
      fontFamily: '-apple-system, "Pretendard", "Malgun Gothic", sans-serif',
      boxShadow: '0 4px 14px rgba(0,0,0,.25)',
      background: on ? '#111' : '#54B7FF', color: on ? '#54B7FF' : '#000'
    });
    btn.textContent = on ? '✓ 가격 추적 중' : '📉 가격 추적';
    btn.title = on ? '클릭하면 추적을 해제해요' : '이 상품의 가격 변화를 추적해요';
  }

  async function render() {
    const id = productId();
    let btn = document.getElementById(BTN_ID);
    if (!id) { btn?.remove(); currentId = null; return; }
    if (id === currentId && btn) return;
    currentId = id;
    if (!btn) {
      btn = document.createElement('button');
      btn.id = BTN_ID;
      btn.addEventListener('click', onClick);
      document.body.appendChild(btn);
    }
    style(btn, await isTracked(id));
  }

  async function onClick() {
    const id = productId();
    const btn = document.getElementById(BTN_ID);
    if (!id || !btn) return;
    btn.disabled = true;
    if (await isTracked(id)) {
      await chrome.runtime.sendMessage({ type: 'price-remove', id });
      style(btn, false);
    } else {
      await chrome.runtime.sendMessage({ type: 'price-add', ids: [id] });
      style(btn, true);
    }
    btn.disabled = false;
  }

  chrome.storage.onChanged.addListener((c) => {
    if (c.tracked && currentId) {
      const btn = document.getElementById(BTN_ID);
      if (btn) isTracked(currentId).then(on => style(btn, on));
    }
  });

  // 무신사는 페이지 전환 없이 주소만 바뀌는 경우가 있어서 주기적으로 확인
  let lastPath = '';
  setInterval(() => {
    if (location.pathname !== lastPath) { lastPath = location.pathname; currentId = null; render(); }
  }, 800);
})();
