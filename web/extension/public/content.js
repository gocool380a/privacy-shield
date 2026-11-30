// Privacy Shield content script: reads the user's selection and inserts redacted text on request.
// It never sends page content anywhere except to the extension's own side panel.
(() => {
  let lastEditable = null;

  const isEditable = (el) =>
    el &&
    (el.isContentEditable ||
      el.tagName === 'TEXTAREA' ||
      (el.tagName === 'INPUT' && /^(text|search|email|url)$/i.test(el.type || 'text')));

  document.addEventListener(
    'focusin',
    (e) => {
      const el = e.composedPath ? e.composedPath()[0] : e.target;
      if (isEditable(el)) lastEditable = el;
    },
    true,
  );

  function selectionText() {
    const el = document.activeElement;
    if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')) {
      const s = el.value.substring(el.selectionStart || 0, el.selectionEnd || 0);
      if (s) return s;
    }
    const sel = window.getSelection()?.toString() || '';
    if (sel) return sel;
    // Fall back to the whole content of the last-focused field.
    if (lastEditable) return lastEditable.isContentEditable ? lastEditable.innerText : lastEditable.value;
    return '';
  }

  function insert(text) {
    const el = isEditable(document.activeElement) ? document.activeElement : lastEditable;
    if (!el || !el.isConnected) return false;
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const hasSel = (el.selectionEnd || 0) > (el.selectionStart || 0);
      if (!hasSel) el.select();
      // execCommand keeps undo history and fires input events frameworks listen to.
      if (!document.execCommand('insertText', false, text)) {
        el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end');
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return true;
    }
    // contenteditable (ChatGPT, Gemini, Claude, Gmail compose…)
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !el.contains(sel.anchorNode)) {
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return document.execCommand('insertText', false, text);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'ps:getSelection') sendResponse({ text: selectionText() });
    else if (msg?.type === 'ps:insert') sendResponse({ ok: insert(String(msg.text || '')) });
    return false;
  });
})();
