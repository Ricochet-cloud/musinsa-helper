// 상품 페이지 위에 뜨는 "리뷰 정보" 패널 (콘텐츠 스크립트)
// 사이즈·컬러·스펙을 고르고 [복사하기]를 누르면 표 서식(HTML)과 일반 텍스트가 함께 복사된다.
var MHReviewPanel = (() => {
  const HOST_ID = 'mh-review-panel';
  const DEFAULT_INCLUDE = { title: true, price: true, material: true, link: true, table: true, onlyMySize: false, tags: true };

  async function open(id) {
    close();
    const host = document.createElement('div');
    host.id = HOST_ID;
    Object.assign(host.style, { position: 'fixed', right: '20px', bottom: '20px', zIndex: 2147483647 });
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style><div class="panel"><div class="loading">상품 정보 불러오는 중…</div></div>`;
    document.body.appendChild(host);

    const res = await chrome.runtime.sendMessage({ type: 'review-info', id });
    const panel = root.querySelector('.panel');
    if (!res?.ok) {
      panel.innerHTML = `<div class="loading">불러오기 실패: ${String(res?.error || '알 수 없음').replace(/</g, '&lt;')}</div>
        <div class="btns"><button class="ghost" data-act="close">닫기</button></div>`;
      panel.querySelector('[data-act=close]').onclick = close;
      return;
    }
    const d = res.result;
    const saved = (await chrome.storage.local.get('reviewPrefs')).reviewPrefs || {};
    const state = {
      size: d.sizes.includes(saved.lastSize) ? saved.lastSize : '',
      color: '',
      spec: saved.spec || '',
      include: { ...DEFAULT_INCLUDE, ...(saved.include || {}) }
    };
    // 신발처럼 사이즈가 많으면 기본은 "구매 사이즈만"
    if (saved.include?.onlyMySize === undefined && (d.sizeTable?.rows.length || 0) > 8) state.include.onlyMySize = true;

    panel.innerHTML = `
      <div class="top"><b>📋 리뷰 정보</b><button class="x" data-act="close" title="닫기">×</button></div>
      <div class="form">
        <label>구매 사이즈<select data-k="size"><option value="">선택 안 함</option>${opts(d.sizes)}</select></label>
        <label>컬러<select data-k="color"><option value="">선택 안 함</option>${opts(d.colors)}</select></label>
        <label class="wide">스펙<input data-k="spec" placeholder="예: 175/65kg" value="${attr(state.spec)}"></label>
      </div>
      <div class="checks">
        ${chk('title', '제목')}${chk('price', '가격')}${chk('material', '소재')}${chk('link', '구매처')}
        ${d.sizeTable ? chk('table', '실측표') + chk('onlyMySize', '구매 사이즈만') : ''}${chk('tags', '해시태그')}
      </div>
      <div class="preview"></div>
      <div class="btns">
        <button class="ghost" data-act="text">텍스트만 복사</button>
        <button class="primary" data-act="copy">복사하기</button>
      </div>
      <div class="msg"></div>`;

    function chk(k, label) {
      return `<label class="c"><input type="checkbox" data-inc="${k}" ${state.include[k] ? 'checked' : ''}>${label}</label>`;
    }
    const $ = (s) => panel.querySelector(s);
    $('[data-k=size]').value = state.size;

    const render = () => { $('.preview').innerHTML = MHReview.build(d, state).html; };
    const persist = () => chrome.storage.local.set({ reviewPrefs: { spec: state.spec, lastSize: state.size, include: state.include } });

    panel.querySelectorAll('[data-k]').forEach(el => el.addEventListener('input', () => {
      state[el.dataset.k] = el.value.trim();
      render(); persist();
    }));
    panel.querySelectorAll('[data-inc]').forEach(el => el.addEventListener('change', () => {
      state.include[el.dataset.inc] = el.checked;
      render(); persist();
    }));
    $('[data-act=close]').onclick = close;
    $('[data-act=copy]').onclick = () => copy(true);
    $('[data-act=text]').onclick = () => copy(false);

    async function copy(rich) {
      const { html, text } = MHReview.build(d, state);
      try {
        if (rich) {
          await navigator.clipboard.write([new ClipboardItem({
            'text/html': new Blob([html], { type: 'text/html' }),
            'text/plain': new Blob([text], { type: 'text/plain' })
          })]);
        } else {
          await navigator.clipboard.writeText(text);
        }
        flash(rich ? '복사했어요! 블로그 에디터에 붙여넣으세요 (표 포함)' : '텍스트로 복사했어요');
      } catch (e) {
        // 클립보드 권한이 막힌 경우: 미리보기를 선택해서 복사
        const range = document.createRange();
        range.selectNodeContents($('.preview'));
        const sel = root.getSelection ? root.getSelection() : window.getSelection();
        sel.removeAllRanges(); sel.addRange(range);
        const ok = document.execCommand('copy');
        sel.removeAllRanges();
        flash(ok ? '복사했어요!' : '복사에 실패했어요. 미리보기를 직접 드래그해서 복사해주세요.');
      }
    }
    function flash(t) { const m = $('.msg'); m.textContent = t; setTimeout(() => { m.textContent = ''; }, 3000); }

    render();
  }

  function close() { document.getElementById(HOST_ID)?.remove(); }
  function opts(list) { return (list || []).map(v => `<option value="${attr(v)}">${attr(v)}</option>`).join(''); }
  function attr(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: -apple-system, "Pretendard", "Malgun Gothic", sans-serif; }
    .panel { width: 420px; max-height: 78vh; overflow: auto; background: #fff; color: #111; border-radius: 14px;
             box-shadow: 0 10px 40px rgba(0,0,0,.3); padding: 14px 16px; font-size: 13px; }
    .loading { padding: 20px 4px; color: #666; }
    .top { display: flex; justify-content: space-between; align-items: center; font-size: 15px; margin-bottom: 10px; }
    .x { flex: none; width: auto; padding: 0 4px; border: 0; background: none; font-size: 20px; cursor: pointer; color: #888; }
    .form { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .form label { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: #666; }
    .form .wide { grid-column: span 2; }
    select, input:not([type]) { border: 1px solid #ddd; border-radius: 8px; padding: 7px 8px; font-size: 13px; color: #111; background: #fff; }
    .checks { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 10px 0; font-size: 12px; }
    .c { display: flex; align-items: center; gap: 4px; cursor: pointer; }
    .preview { border: 1px solid #eee; border-radius: 10px; padding: 12px; background: #fafafa; max-height: 300px; overflow: auto; line-height: 1.6; }
    .preview table { font-size: 12px; }
    .btns { display: flex; gap: 6px; margin-top: 10px; }
    button { flex: 1; border: 0; border-radius: 10px; padding: 10px 0; font-weight: 800; font-size: 13px; cursor: pointer; }
    .primary { background: #111; color: #fff; }
    .ghost { background: #eee; color: #111; }
    .msg { min-height: 16px; margin-top: 6px; font-size: 12px; color: #0a7d3b; text-align: center; }
  `;

  return { open, close };
})();
