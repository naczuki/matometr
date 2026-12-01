// モーダルダイアログのフォーカス管理（WCAG 2.4.3 フォーカス順序）。
// - 開いたとき：中にフォーカスがなければ、最初の操作できる要素へ移す。
// - 開いている間：Tab / Shift+Tab をダイアログの中で循環させる。
// - 閉じたとき：開く前にフォーカスがあった要素（開いたボタンなど）へ戻す。
//   ただし別のダイアログへ切り替わった場合など、フォーカスがすでに
//   ほかの場所へ移っているときは奪わない。

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(',');

function focusables(node: HTMLElement): HTMLElement[] {
  return Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0
  );
}

export function dialogFocus(node: HTMLElement): { destroy(): void } {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  // 各ダイアログ側の初期フォーカス（tick 後）を優先し、その後に確認する。
  const timer = setTimeout(() => {
    if (node.contains(document.activeElement)) return;
    const first = focusables(node)[0];
    if (first) first.focus();
    else {
      if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1');
      node.focus();
    }
  }, 0);

  function onKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Tab') return;
    const items = focusables(node);
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !node.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !node.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  }

  node.addEventListener('keydown', onKeydown);

  return {
    destroy() {
      clearTimeout(timer);
      node.removeEventListener('keydown', onKeydown);
      const active = document.activeElement;
      const focusLost = !active || active === document.body || node.contains(active);
      if (focusLost && opener && opener.isConnected) {
        // 閉じる処理の DOM 更新が済んでから戻す。
        setTimeout(() => {
          const now = document.activeElement;
          if (!now || now === document.body) opener.focus();
        }, 0);
      }
    }
  };
}
