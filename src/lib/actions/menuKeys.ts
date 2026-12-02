// role="menu" の中を矢印キーで移動できるようにする（WAI-ARIA のメニューの操作）。
// ↓ / ↑：次・前の項目へ（端では反対の端へ回る）。Home / End：最初・最後の項目へ。
// 開閉・Esc・フォーカスを戻す処理は、各メニューの側で行う。

function items(node: HTMLElement): HTMLElement[] {
  return Array.from(node.querySelectorAll<HTMLElement>('[role="menuitem"]')).filter(
    (el) => !el.hasAttribute('disabled') && el.getClientRects().length > 0
  );
}

export function menuKeys(node: HTMLElement): { destroy(): void } {
  function onKeydown(e: KeyboardEvent): void {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const list = items(node);
    if (list.length === 0) return;
    e.preventDefault();
    const current = list.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = list.length - 1;
    else if (e.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % list.length;
    else next = current < 0 ? list.length - 1 : (current - 1 + list.length) % list.length;
    list[next].focus();
  }

  node.addEventListener('keydown', onKeydown);
  return {
    destroy() {
      node.removeEventListener('keydown', onKeydown);
    }
  };
}
