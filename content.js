// 무신사 상품 페이지에 [리뷰 정보] [옷장에 담기] [가격 추적] 버튼 추가
(() => {
  const BOX_ID = 'mh-actions';
  let currentId = null;

  function productId() {
    const m = location.pathname.match(/^\/products\/(\d+)/);
    return m ? m[1] : null;
  }

  async function isTracked(id) {
    const { tracked = {} } = await chrome.storage.local.get('tracked');
    return !!tracked[id];
  }

  function baseStyle(btn) {
    Object.assign(btn.style, {
      padding: '11px 16px', borderRadius: '999px', border: '0', cursor: 'pointer',
      fontSize: '13px', fontWeight: '800', letterSpacing: '-0.2px', whiteSpace: 'nowrap',
      fontFamily: '-apple-system, "Pretendard", "Malgun Gothic", sans-serif',
      boxShadow: '0 4px 14px rgba(0,0,0,.25)'
    });
  }

  function styleTrack(btn, on) {
    Object.assign(btn.style, { background: on ? '#111' : '#54B7FF', color: on ? '#54B7FF' : '#000' });
    btn.textContent = on ? '✓ 가격 추적 중' : '📉 가격 추적';
    btn.title = on ? '클릭하면 추적을 해제해요' : '이 상품의 가격·재입고를 추적해요';
  }

  function build() {
    const box = document.createElement('div');
    box.id = BOX_ID;
    Object.assign(box.style, {
      position: 'fixed', right: '20px', bottom: '96px', zIndex: 2147483647,
      display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '8px'
    });

    const closet = document.createElement('button');
    closet.dataset.role = 'closet';
    baseStyle(closet);
    Object.assign(closet.style, { background: '#fff', color: '#111' });
    closet.textContent = '👕 옷장에 담기';
    closet.title = '상품 정보와 사진을 채운 채로 내 옷장 등록 화면을 열어요';
    closet.addEventListener('click', onCloset);

    const track = document.createElement('button');
    track.dataset.role = 'track';
    baseStyle(track);
    track.addEventListener('click', onTrack);

    const review = document.createElement('button');
    review.dataset.role = 'review';
    baseStyle(review);
    Object.assign(review.style, { background: '#fff', color: '#111' });
    review.textContent = '📋 리뷰 정보';
    review.title = '브랜드·가격·소재·실측표를 블로그용으로 복사해요';
    review.addEventListener('click', () => { const id = productId(); if (id) MHReviewPanel.open(id); });

    box.append(review, closet, track);
    document.body.appendChild(box);
    return box;
  }

  async function render() {
    const id = productId();
    let box = document.getElementById(BOX_ID);
    if (!id) { box?.remove(); MHReviewPanel.close(); currentId = null; return; }
    if (id !== currentId) MHReviewPanel.close();
    if (id === currentId && box) return;
    currentId = id;
    if (!box) box = build();
    styleTrack(box.querySelector('[data-role="track"]'), await isTracked(id));
  }

  async function onTrack(e) {
    const id = productId();
    const btn = e.currentTarget;
    if (!id) return;
    btn.disabled = true;
    if (await isTracked(id)) {
      await chrome.runtime.sendMessage({ type: 'price-remove', id });
      styleTrack(btn, false);
    } else {
      await chrome.runtime.sendMessage({ type: 'price-add', ids: [id] });
      styleTrack(btn, true);
    }
    btn.disabled = false;
  }

  async function onCloset(e) {
    const id = productId();
    const btn = e.currentTarget;
    if (!id) return;
    btn.disabled = true;
    btn.textContent = '사진 준비 중…';
    const res = await chrome.runtime.sendMessage({ type: 'closet-import', id });
    if (res?.ok) {
      btn.textContent = res.result?.hasImage ? '✓ 옷장 탭을 열었어요' : '✓ 열었어요 (사진은 직접)';
    } else {
      btn.textContent = '⚠ 실패 — 다시 시도';
      console.warn('[무신사 도우미] 옷장 담기 실패:', res?.error);
    }
    setTimeout(() => { btn.textContent = '👕 옷장에 담기'; btn.disabled = false; }, 2500);
  }

  chrome.storage.onChanged.addListener((c) => {
    if (c.tracked && currentId) {
      const btn = document.querySelector(`#${BOX_ID} [data-role="track"]`);
      if (btn) isTracked(currentId).then(on => styleTrack(btn, on));
    }
  });

  // 무신사는 페이지 전환 없이 주소만 바뀌는 경우가 있어서 주기적으로 확인
  let lastPath = '';
  setInterval(() => {
    if (location.pathname !== lastPath) { lastPath = location.pathname; currentId = null; render(); }
  }, 800);
})();
