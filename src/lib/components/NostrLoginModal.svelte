<script lang="ts">
  import { dialogFocus } from '$lib/actions/dialogFocus';
  import { createEventDispatcher } from 'svelte';
  import type { StartScreens } from '@konemono/nostr-login/dist/types';
  import { nostrExtension, loginWithExtension } from '$lib/stores/auth';

  export let launching: boolean = false;
  export let leadText: string = '☆をつける&まとめを作るには';

  let busy = false;

  const dispatch = createEventDispatcher<{
    close: undefined;
    launch: { screen: StartScreens };
  }>();

  function handleOverlayClick(e: MouseEvent): void {
    if (e.target === e.currentTarget) dispatch('close');
  }

  async function handleExtension(): Promise<void> {
    if (!$nostrExtension) return;
    busy = true;
    try {
      await loginWithExtension();
      dispatch('close');
    } catch {
      // silent — button will remain enabled for retry
    } finally {
      busy = false;
    }
  }
</script>

<div
  class="overlay"
  role="presentation"
  on:click={handleOverlayClick}
  on:keydown={(e) => e.key === 'Escape' && dispatch('close')}
>
  <div
    class="modal"
    role="dialog"
    use:dialogFocus
    aria-modal="true"
    aria-label="ログイン方法を選択"
  >
    <button class="modal-close" on:click={() => dispatch('close')} aria-label="閉じる">×</button>

    <h2 class="modal-title">まとめたーへようこそ</h2>
    <p class="modal-lead">
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- 静的な内部文字列（☆→★ の装飾置換）のみ -->
      {@html leadText.replace(/☆/g, '<span class="modal-lead-star">★</span>')}<br />
      <b>Nostrアカウント</b>でログインしてください
    </p>

    <!-- ブラウザ拡張機能 -->
    <div class="group">
      <button
        class="method-btn"
        on:click={handleExtension}
        disabled={!$nostrExtension || launching || busy}
      >
        <svg class="btn-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path
            d="M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5A2.5 2.5 0 0 0 10.5 1a2.5 2.5 0 0 0-2.5 2.5V5H4a2 2 0 0 0-2 2v3.8h1.5A2.7 2.7 0 0 1 6.2 13.5 2.7 2.7 0 0 1 3.5 16.2H2V20a2 2 0 0 0 2 2h3.8v-1.5A2.7 2.7 0 0 1 10.5 18a2.7 2.7 0 0 1 2.7 2.5V22H17a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 2.5-2.5 2.5 2.5 0 0 0-2.5-2.5z"
          />
        </svg>
        ブラウザ拡張機能
      </button>
    </div>

    <!-- リモートサイナー + QR/bunker サブ行 -->
    <div class="group">
      <button
        class="method-btn"
        on:click={() => dispatch('launch', { screen: 'connect' })}
        disabled={launching || busy}
      >
        <svg class="btn-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z" />
        </svg>
        リモートサイナー
      </button>
      <div class="sub-row">
        <button
          class="sub-btn"
          on:click={() => dispatch('launch', { screen: 'connection-string' })}
          disabled={launching || busy}
        >
          <svg
            class="btn-icon-sm"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" />
            <rect x="3" y="14" width="7" height="7" /><rect x="18" y="18" width="3" height="3" />
            <rect x="14" y="14" width="3" height="3" />
          </svg>
          QRコード
        </button>
        <button
          class="sub-btn"
          on:click={() => dispatch('launch', { screen: 'login-bunker-url' })}
          disabled={launching || busy}
        >
          <svg
            class="btn-icon-sm"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
          </svg>
          bunker://
        </button>
      </div>
    </div>

    <!-- 秘密鍵 -->
    <div class="group">
      <button
        class="method-btn nsec"
        on:click={() => dispatch('launch', { screen: 'login-nsec' })}
        disabled={launching || busy}
      >
        <svg
          class="btn-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          aria-hidden="true"
        >
          <circle cx="7.5" cy="15.5" r="5.5" />
          <path d="M21 2l-9.6 9.6" /><path d="M15.5 7.5l3 3" /><path d="M18 5l2 2" />
        </svg>
        秘密鍵
      </button>
    </div>
  </div>
</div>

<style>
  /* nostr-login のモーダル（body 直下の <dialog> 内の nl-auth）が開いている間は隠す。
     拡張機能ログインの待ち中に nostr-login が「Your profiles」などの短い画面を開くと、
     このモーダルが下に残って下端からはみ出して見えるため。JS は使わず CSS だけで隠す。 */
  :global(body:has(> dialog[open] > nl-auth)) .overlay {
    display: none;
  }

  .overlay {
    position: fixed;
    inset: 0;
    background: rgba(28, 25, 23, 0.6);
    z-index: 10000;
    overflow-y: auto;
    padding: 24px 16px;
    -webkit-overflow-scrolling: touch;
  }

  .modal {
    background: var(--surface);
    /* nostr-login 側の .nl-bg と同じ角丸に揃える。 */
    border-radius: var(--radius-card);
    max-width: 440px;
    width: 100%;
    margin: 20px auto;
    padding: 24px 22px 24px;
    box-shadow: var(--shadow-modal);
    position: relative;
  }

  .modal-close {
    position: absolute;
    top: 12px;
    right: 12px;
    width: 32px;
    height: 32px;
    border-radius: var(--radius-btn);
    background: var(--bg);
    border: none;
    font-size: 18px;
    color: var(--ink2);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    line-height: 1;
  }

  .modal-close:hover {
    background: var(--accent-mid);
    color: var(--accent-text);
  }

  .modal-title {
    font-family: var(--font-ui);
    font-size: 19px;
    font-weight: 800;
    color: var(--ink);
    text-align: center;
    margin: 28px 0 14px;
    line-height: 1.4;
  }

  .modal-lead {
    font-size: 13px;
    color: var(--ink2);
    text-align: center;
    line-height: 1.7;
    margin: 0 0 20px;
  }

  .modal-lead b {
    color: var(--accent-text);
    font-weight: 700;
  }

  :global(.modal-lead-star) {
    color: var(--accent);
  }

  .group {
    margin-bottom: 24px;
    max-width: 280px;
    margin-left: auto;
    margin-right: auto;
  }

  .group:first-of-type {
    margin-bottom: 12px;
  }

  .group:last-child {
    margin-bottom: 0;
  }

  .method-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    width: 100%;
    padding: 12px 20px;
    border: 1.5px solid transparent;
    border-radius: var(--radius-btn);
    background: var(--accent);
    color: var(--on-accent);
    font-size: 14px;
    font-weight: 700;
    font-family: var(--font-ui);
    cursor: pointer;
    box-shadow: var(--shadow-btn);
    transition: all 0.15s;
    line-height: 1;
  }

  .method-btn:hover:not(:disabled) {
    background: var(--accent-dark);
    box-shadow: var(--shadow-btn-hover);
    transform: translateY(-1px);
  }

  .method-btn:disabled {
    opacity: 0.55;
    cursor: default;
    box-shadow: var(--shadow-btn-disabled);
    transform: none;
  }

  .method-btn.nsec {
    background: transparent;
    color: var(--ink2);
    border: 1.5px solid var(--border2);
    box-shadow: none;
  }

  .method-btn.nsec:hover:not(:disabled) {
    background: var(--bg);
    color: var(--ink);
    border-color: var(--ink3);
    box-shadow: none;
    transform: none;
  }

  .sub-row {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }

  .sub-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex: 1;
    padding: 9px 12px;
    border: 1.5px solid var(--accent-mid);
    border-radius: var(--radius-btn);
    background: var(--surface);
    color: var(--accent-text);
    font-size: 13px;
    font-weight: 700;
    font-family: var(--font-ui);
    cursor: pointer;
    box-shadow: 0 1px 4px rgba(249, 115, 22, 0.08);
    transition: all 0.15s;
    white-space: nowrap;
  }

  .sub-btn:hover:not(:disabled) {
    background: var(--accent-pale);
    box-shadow: 0 2px 8px rgba(249, 115, 22, 0.14);
    transform: translateY(-1px);
  }

  .sub-btn:disabled {
    opacity: 0.55;
    cursor: default;
    box-shadow: none;
    transform: none;
  }

  .btn-icon {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
  }

  .btn-icon-sm {
    width: 15px;
    height: 15px;
    flex-shrink: 0;
  }
</style>
