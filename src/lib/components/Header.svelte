<script lang="ts">
  import { menuKeys } from '$lib/actions/menuKeys';
  import { base } from '$app/paths';
  import { onMount, tick } from 'svelte';
  import { currentUser, logout, reopenLoginModal, nostrLoginOpened } from '$lib/stores/auth';
  import type { StartScreens } from '@konemono/nostr-login/dist/types';
  import LoginModal from '$lib/components/LoginModal.svelte';
  import NostrLoginModal from '$lib/components/NostrLoginModal.svelte';

  let showLoginModal = false;
  let showNostrModal = false;
  let dropdownOpen = false;
  let dropdownBtn: HTMLButtonElement;
  let dropdownEl: HTMLElement;
  let launching = false;

  // nostr-login モーダル内の「戻る」ボタンが押されたら方法選択モーダルを再表示
  onMount(() =>
    reopenLoginModal.subscribe((n) => {
      if (n > 0) showNostrModal = true;
    })
  );

  function handleLoginClick(): void {
    showLoginModal = true;
  }

  // ログイン成功時に全モーダルを自動クローズ
  $: if ($currentUser) {
    showLoginModal = false;
    showNostrModal = false;
  }

  // nostr-login のモーダルが開いたら自作モーダルを閉じる。
  // 拡張機能ボタンからのログイン中に nostr-login 側が「Your profiles」画面を開くと、
  // 自作モーダルが下に残って下端からはみ出して見えていた。
  $: if ($nostrLoginOpened) {
    showLoginModal = false;
    showNostrModal = false;
  }

  function hideLoginModal(): void {
    showLoginModal = false;
    showNostrModal = false;
  }

  function hideNostrModal(): void {
    showNostrModal = false;
  }

  function openNostrModal(): void {
    showLoginModal = false;
    showNostrModal = true;
  }

  async function launchNostrLogin(screen: StartScreens): Promise<void> {
    launching = true;
    try {
      const { launch } = await import('@konemono/nostr-login');
      hideNostrModal();
      await launch(screen);
    } finally {
      launching = false;
    }
  }

  async function toggleDropdown(e: MouseEvent): Promise<void> {
    dropdownOpen = !dropdownOpen;
    // キーボード（Enter/Space）で開いたときは最初の項目へフォーカスを移す。
    if (dropdownOpen && e.detail === 0) {
      await tick();
      dropdownEl?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }
  }

  function handleWindowKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape' && dropdownOpen) {
      dropdownOpen = false;
      dropdownBtn?.focus();
    }
  }

  function closeDropdown(): void {
    dropdownOpen = false;
  }

  function handleLogout(): void {
    logout();
    closeDropdown();
  }

  function handleWindowClick(e: MouseEvent): void {
    if (!(e.target as Element).closest('.dropdown-wrap')) {
      dropdownOpen = false;
    }
  }
</script>

<svelte:window on:click={handleWindowClick} on:keydown={handleWindowKeydown} />

<header>
  <div class="inner">
    <a href="{base}/" class="logo">
      <div class="logo-stack">
        <div class="logo-text">まとめたー</div>
        <span class="logo-sub">matometr</span>
      </div>
    </a>

    <div class="header-right">
      {#if $currentUser}
        <div class="dropdown-wrap">
          <button
            class="user-avatar-btn"
            bind:this={dropdownBtn}
            aria-haspopup="menu"
            aria-expanded={dropdownOpen}
            on:click={toggleDropdown}
          >
            <div class="user-avatar">
              {#if $currentUser.picture}
                <img src={$currentUser.picture} alt={$currentUser.name ?? ''} />
              {:else}
                {($currentUser.name ?? $currentUser.pubkey)[0].toUpperCase()}
              {/if}
            </div>
            <span class="user-name">
              {$currentUser.displayName ??
                $currentUser.name ??
                $currentUser.npub.slice(0, 10) + '…'}
            </span>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
              class="chevron"
              aria-hidden="true"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>

          {#if dropdownOpen}
            <div class="dropdown" role="menu" use:menuKeys bind:this={dropdownEl}>
              <a class="dropdown-item" role="menuitem" href="{base}/new" on:click={closeDropdown}>
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                </svg>
                ＋ まとめを作る
              </a>
              <div class="dropdown-divider" role="separator" />
              <a
                class="dropdown-item"
                role="menuitem"
                href="{base}/{$currentUser.npub}"
                on:click={closeDropdown}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                </svg>
                マイまとめ
              </a>
              <div class="dropdown-divider" role="separator" />
              <a
                class="dropdown-item"
                role="menuitem"
                href="{base}/settings"
                on:click={closeDropdown}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <circle cx="12" cy="12" r="3" />
                  <path
                    d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"
                  />
                </svg>
                設定
              </a>
              <div class="dropdown-divider" role="separator" />
              <button class="dropdown-item danger" role="menuitem" on:click={handleLogout}>
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
                ログアウト
              </button>
            </div>
          {/if}
        </div>
      {:else}
        <button class="btn-login" on:click={handleLoginClick}>ログイン</button>
      {/if}
    </div>
  </div>
</header>

{#if showLoginModal}
  <LoginModal {launching} on:close={hideLoginModal} on:open-nostr={openNostrModal} />
{/if}

{#if showNostrModal}
  <NostrLoginModal
    {launching}
    on:close={hideNostrModal}
    on:launch={(e) => launchNostrLogin(e.detail.screen)}
  />
{/if}

<style>
  header {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    position: sticky;
    top: 0;
    z-index: 100;
    box-shadow: var(--shadow-header);
  }

  .inner {
    max-width: 960px;
    margin: 0 auto;
    padding: 0 20px;
    height: 56px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }

  .logo {
    display: flex;
    align-items: center;
    gap: 10px;
    text-decoration: none;
  }

  .logo-stack {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
  }

  .logo-text {
    font-family: var(--font-ui);
    font-weight: 800;
    font-size: 22px;
    color: var(--accent);
    letter-spacing: -0.02em;
    line-height: 1;
  }

  .logo-sub {
    font-family: 'Josefin Sans', sans-serif;
    font-weight: 600;
    font-size: 11px;
    color: var(--ink3);
    letter-spacing: 0.12em;
    align-self: flex-end;
    line-height: 1.2;
  }

  .header-right {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .btn-login {
    background: var(--accent);
    color: var(--on-accent);
    border: none;
    border-radius: var(--radius-btn);
    padding: 8px 20px;
    font-family: var(--font-ui);
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
    transition: background 0.12s;
  }

  .btn-login:hover {
    background: var(--accent-dark);
  }

  .user-avatar-btn {
    display: flex;
    align-items: center;
    gap: 8px;
    background: var(--surface);
    border: 1.5px solid var(--border2);
    border-radius: var(--radius-btn);
    padding: 4px 12px 4px 4px;
    cursor: pointer;
    transition: all 0.12s;
    font-family: var(--font-ui);
  }

  .user-avatar-btn:hover {
    border-color: var(--accent-mid);
    background: var(--accent-pale);
  }

  .user-avatar {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--accent-mid);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    font-weight: 700;
    color: var(--accent-text);
    flex-shrink: 0;
    overflow: hidden;
  }

  .user-avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    border-radius: 50%;
  }

  .user-name {
    font-size: 13px;
    font-weight: 700;
    color: var(--ink);
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chevron {
    color: var(--ink3);
  }

  /* Dropdown */
  .dropdown-wrap {
    position: relative;
  }

  .dropdown {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    background: var(--surface);
    border: 1.5px solid var(--border);
    border-radius: 14px;
    box-shadow: var(--shadow-popover);
    padding: 6px;
    min-width: 180px;
    z-index: 200;
  }

  .dropdown-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 12px;
    border-radius: 10px;
    font-size: 13px;
    font-weight: 500;
    color: var(--ink2);
    cursor: pointer;
    transition: background 0.1s;
    font-family: var(--font-ui);
    text-decoration: none;
    border: none;
    background: transparent;
    width: 100%;
    text-align: left;
  }

  .dropdown-item:hover {
    background: var(--bg);
  }

  .dropdown-item.danger {
    color: var(--danger);
  }

  .dropdown-item.danger:hover {
    background: var(--danger-pale);
  }

  .dropdown-divider {
    height: 1px;
    background: var(--border);
    margin: 4px 0;
  }

  @media (max-width: 640px) {
    .user-name {
      display: none;
    }
  }
</style>
