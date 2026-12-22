<script lang="ts">
  import { dialogFocus } from '$lib/actions/dialogFocus';
  import { createEventDispatcher, tick } from 'svelte';
  import { nip19 } from 'nostr-tools';
  import {
    parseNostrInput,
    eventIdFromNevent,
    resolveRepostTarget,
    isEmbeddableNote,
    isEmbeddableRepost,
    embeddedRepostedNote,
    neventFor,
    relaysFromNevent
  } from '$lib/utils/nostr';
  import { isImeComposing, runOnEnter } from '$lib/utils/keyboard';
  import type { Note } from '$lib/types';
  import { fetchNoteWithRelayListFallback } from '$lib/services/NostrClient';
  import { currentUser } from '$lib/stores/auth';
  import FollowingFeedTab from '$lib/components/FollowingFeedTab.svelte';
  import FavoritesFeedTab from '$lib/components/FavoritesFeedTab.svelte';
  import SearchFeedTab from '$lib/components/SearchFeedTab.svelte';
  import QuotedNote from '$lib/components/QuotedNote.svelte';
  import { resetCwRevealed } from '$lib/components/NotePreview.svelte';

  export let open = false;
  // まとめ内ポストの id -> pubkey（候補の返信先バッジ用）。
  export let matomePostPubkeys: Map<string, string> = new Map();

  type Tab = 'paste' | 'following' | 'favorites' | 'search';
  let activeTab: Tab = 'paste';
  const TABS: { id: Tab; label: string }[] = [
    { id: 'paste', label: 'ID' },
    { id: 'following', label: 'フォロー' },
    { id: 'favorites', label: 'お気に入り' },
    { id: 'search', label: '検索' }
  ];

  // タブは左右キーで切り替える（WAI-ARIA のタブパターン）。
  async function handleTabKeydown(e: KeyboardEvent): Promise<void> {
    const i = TABS.findIndex((t) => t.id === activeTab);
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    activeTab = TABS[next].id;
    await tick();
    document.getElementById(`add-note-tab-${activeTab}`)?.focus();
  }

  type Pending = { eventId: string; nevent: string };
  let pending: Pending[] = [];
  let pasteLoading = false;

  $: selectedIds = new Set(pending.map((p) => p.eventId));

  let pasteInput = '';
  let pasteError = '';

  const dispatch = createEventDispatcher<{ add: { nevents: string[] }; close: void }>();

  function close(): void {
    pending = [];
    pasteInput = '';
    pasteError = '';
    activeTab = 'paste';
    resetCwRevealed();
    dispatch('close');
  }

  function handleOverlay(e: MouseEvent): void {
    if (e.target === e.currentTarget) close();
  }

  function handleKeydown(e: KeyboardEvent): void {
    // 変換を取り消す Esc では閉じない（閉じると選択中の投稿も消える）
    if (e.key === 'Escape' && !isImeComposing(e)) close();
  }

  function toggleSelection(eventId: string, nevent: string): void {
    const idx = pending.findIndex((p) => p.eventId === eventId);
    if (idx >= 0) pending = pending.filter((_, i) => i !== idx);
    else pending = [...pending, { eventId, nevent }];
  }

  function parsePasteInput(
    raw: string
  ): { eventId: string; relays: string[] | undefined; author: string | undefined } | null {
    const nevent = parseNostrInput(raw);
    if (!nevent) return null;
    const eventId = eventIdFromNevent(nevent);
    if (!eventId) return null;
    let relays: string[] | undefined;
    let author: string | undefined;
    try {
      const decoded = nip19.decode(nevent.replace('nostr:', ''));
      if (decoded.type === 'nevent') {
        relays = decoded.data.relays;
        author = decoded.data.author;
      }
    } catch {
      /* eventIdFromNevent で検証済み */
    }
    return { eventId, relays, author };
  }

  // 既定リレー＋リレーヒント → 投稿の作者の write リレー → まとめ作成者の read リレー の順に
  // 探して 1 件取得する。見つからなければ null。受け取ったリレーは、追加する nevent の
  // リレーヒントに使う。各段に上限時間があるので必ず完了する。
  function fetchNoteOnce(
    eventId: string,
    relays: string[] | undefined,
    author: string | undefined
  ): Promise<{ note: Note; relay: string } | null> {
    return new Promise((resolve) => {
      let got: { note: Note; relay: string } | null = null;
      fetchNoteWithRelayListFallback(eventId, {
        hintRelays: relays,
        author,
        reader: $currentUser?.pubkey
      }).subscribe({
        next: (g) => (got = g),
        error: () => resolve(null),
        complete: () => resolve(got)
      });
    });
  }

  async function addPaste(): Promise<void> {
    // 確認中にもう一度 Enter を押しても二重に追加しない（ボタンは disabled になっている）
    if (pasteLoading) return;
    pasteError = '';
    const parsed = parsePasteInput(pasteInput);
    if (!parsed) {
      pasteError = 'nevent1 / note1 / URL を入力してください';
      return;
    }
    if (selectedIds.has(parsed.eventId)) {
      pasteError = '同じ投稿は既に追加されています';
      return;
    }

    pasteLoading = true;
    try {
      // 種別を確認できない投稿は収録条件を満たすか分からないため追加しない。
      const fetched = await fetchNoteOnce(parsed.eventId, parsed.relays, parsed.author);
      if (!fetched) {
        pasteError = '投稿を取得できませんでした';
        return;
      }
      const note = fetched.note;
      const entry: Pending = { eventId: parsed.eventId, nevent: neventFor(note, [fetched.relay]) };

      // リポストはリポストのまま入れる（まとめでは「○○がリポスト」付きで表示される）。
      // 元の投稿がまとめに収録できる種類かだけ確かめる。content の署名付き JSON を優先し、
      // 無ければ e タグの id で取得する。
      const repost = resolveRepostTarget(note);
      if (repost) {
        if (!isEmbeddableRepost(note)) {
          pasteError = 'この種類のイベントはまとめに追加できません';
          return;
        }
        const original =
          embeddedRepostedNote(note) ??
          (
            await fetchNoteOnce(
              repost.eventId,
              repost.relay ? [repost.relay] : undefined,
              repost.author
            )
          )?.note;
        if (!original) {
          pasteError = 'リポスト元の投稿を取得できませんでした';
          return;
        }
        if (!isEmbeddableNote(original)) {
          pasteError = 'この種類のイベントはまとめに追加できません';
          return;
        }
      } else if (!isEmbeddableNote(note)) {
        pasteError = 'この種類のイベントはまとめに追加できません';
        return;
      }

      pending = [...pending, entry];
      pasteInput = '';
    } finally {
      pasteLoading = false;
    }
  }

  function removePending(eventId: string): void {
    pending = pending.filter((p) => p.eventId !== eventId);
  }

  function commit(): void {
    if (pending.length === 0) return;
    dispatch('add', { nevents: pending.map((p) => p.nevent) });
    pending = [];
    pasteInput = '';
    pasteError = '';
    activeTab = 'paste';
    resetCwRevealed();
  }
</script>

{#if open}
  <div class="overlay" role="presentation" on:click={handleOverlay} on:keydown={handleKeydown}>
    <div class="modal" role="dialog" use:dialogFocus aria-modal="true" aria-label="投稿を追加">
      <header class="head">
        <h2 class="title">投稿を追加</h2>
        <button class="close" on:click={close} aria-label="閉じる" type="button">×</button>
      </header>

      <div
        class="tabs"
        role="tablist"
        aria-label="投稿の探し方"
        tabindex="-1"
        on:keydown={handleTabKeydown}
      >
        {#each TABS as tab (tab.id)}
          <button
            class="tab"
            class:active={activeTab === tab.id}
            id="add-note-tab-{tab.id}"
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls="add-note-tabpanel"
            tabindex={activeTab === tab.id ? 0 : -1}
            on:click={() => (activeTab = tab.id)}
            type="button">{tab.label}</button
          >
        {/each}
      </div>

      <div
        class="body"
        id="add-note-tabpanel"
        role="tabpanel"
        aria-labelledby="add-note-tab-{activeTab}"
      >
        {#if activeTab === 'paste'}
          <div class="paste-area">
            <label class="paste-label" for="paste-input"
              >投稿の URL / nevent1 / note1 を貼り付け</label
            >
            <div class="paste-row">
              <input
                id="paste-input"
                class="paste-input"
                type="text"
                bind:value={pasteInput}
                on:keydown={(e) => runOnEnter(e, addPaste)}
                placeholder="nostr:nevent1… または note1…"
              />
              <button
                class="add-paste-btn"
                type="button"
                disabled={pasteLoading}
                on:click={addPaste}>{pasteLoading ? '確認中…' : '追加'}</button
              >
            </div>
            {#if pasteError}
              <p class="paste-error" role="alert">{pasteError}</p>
            {/if}
          </div>
        {:else if activeTab === 'following'}
          <FollowingFeedTab {selectedIds} onToggle={toggleSelection} {matomePostPubkeys} />
        {:else if activeTab === 'favorites'}
          <FavoritesFeedTab {selectedIds} onToggle={toggleSelection} {matomePostPubkeys} />
        {:else}
          <SearchFeedTab {selectedIds} onToggle={toggleSelection} {matomePostPubkeys} />
        {/if}
      </div>

      {#if pending.length > 0}
        <div class="pending">
          <div class="pending-label">選択中（{pending.length}件）</div>
          <div class="pending-list">
            {#each pending as item, i (item.eventId)}
              <div class="pending-card">
                <QuotedNote
                  eventId={item.eventId}
                  relays={relaysFromNevent(item.nevent)}
                  bare={true}
                />
                <button
                  class="pending-remove"
                  on:click={() => removePending(item.eventId)}
                  type="button"
                  aria-label="選択中の投稿 {i + 1} を外す">×</button
                >
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <footer class="foot">
        <button class="cancel-btn" on:click={close} type="button">キャンセル</button>
        <button class="commit-btn" on:click={commit} disabled={pending.length === 0} type="button">
          まとめに追加{pending.length > 0 ? ` (${pending.length}件)` : ''}
        </button>
      </footer>
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.5);
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .modal {
    background: var(--surface);
    border-radius: 18px;
    width: 100%;
    max-width: 640px;
    max-height: calc(100vh - 32px);
    max-height: calc(100svh - 32px);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: var(--shadow-dialog-sm);
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 18px 0;
    flex-shrink: 0;
  }

  .title {
    font-family: var(--font-ui);
    font-size: 16px;
    font-weight: 800;
    color: var(--ink);
    margin: 0;
  }

  .close {
    width: 30px;
    height: 30px;
    border-radius: var(--radius-btn);
    border: none;
    background: transparent;
    color: var(--ink3);
    font-size: 22px;
    line-height: 1;
    cursor: pointer;
  }

  .close:hover {
    background: var(--bg);
    color: var(--ink);
  }

  .tabs {
    display: flex;
    gap: 2px;
    padding: 8px 18px 0;
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .tab {
    background: transparent;
    border: none;
    padding: 10px 12px;
    font-family: var(--font-ui);
    font-size: 13px;
    font-weight: 700;
    color: var(--ink3);
    cursor: pointer;
    border-bottom: 3px solid transparent;
    margin-bottom: -1px;
    transition:
      color 0.12s,
      border-color 0.12s;
    white-space: nowrap;
  }

  .tab:hover {
    color: var(--ink);
  }

  .tab.active {
    color: var(--accent-text);
    border-bottom-color: var(--accent);
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 16px 18px 0;
  }

  .paste-area {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-bottom: 16px;
  }

  .paste-label {
    font-size: 12px;
    font-weight: 700;
    color: var(--ink3);
    font-family: var(--font-ui);
  }

  .paste-row {
    display: flex;
    gap: 6px;
  }

  .paste-input {
    flex: 1;
    min-width: 0;
    padding: 10px 12px;
    /* テキストボックスはシャドウを持たず、暖色の枠線だけで示す。 */
    border: 1.5px solid var(--border-warm);
    border-radius: var(--radius-card);
    font-size: 14px;
    color: var(--ink);
    background: var(--surface);
    font-family: var(--font-body);
    box-sizing: border-box;
  }

  .paste-input:focus {
    outline: 2px solid var(--accent-text);
    outline-offset: 0;
  }

  .add-paste-btn {
    padding: 0 16px;
    background: var(--surface);
    border: 1.5px solid var(--accent-mid);
    border-radius: var(--radius-btn);
    color: var(--accent-text);
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 13px;
    cursor: pointer;
    flex-shrink: 0;
  }

  .add-paste-btn:hover {
    background: var(--accent-pale);
    border-color: var(--accent);
  }

  .paste-error {
    margin: 4px 0 0;
    font-size: 12px;
    color: var(--danger);
  }

  .pending {
    border-top: 1px solid var(--border);
    padding: 10px 18px;
    background: var(--bg);
    max-height: 30vh;
    overflow-y: auto;
    flex-shrink: 0;
  }

  .pending-label {
    font-size: 11px;
    font-weight: 700;
    color: var(--ink3);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-bottom: 6px;
    font-family: var(--font-ui);
  }

  .pending-list {
    display: flex;
    flex-direction: column;
    /* QuotedNote の margin をカード側の gap に移すので、候補リストと同じ 8px。 */
    gap: 8px;
  }

  /* カードとして描くが、面自体は押せない（押せるのは × だけ）ので
     シャドウは付けない。地がピーチなので面の色だけで分離する。
     中の QuotedNote は bare にして囲みが二重にならないようにする。 */
  .pending-card {
    position: relative;
    background: var(--surface);
    border-radius: var(--radius-card);
    padding: 10px 14px;
  }

  .pending-remove {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 22px;
    height: 22px;
    border-radius: var(--radius-btn);
    border: 1px solid var(--border2);
    background: var(--surface);
    color: var(--ink3);
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }

  .pending-remove:hover {
    border-color: var(--danger);
    color: var(--danger);
  }

  .foot {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 18px;
    border-top: 1px solid var(--border);
    background: var(--surface);
    flex-shrink: 0;
  }

  .cancel-btn {
    padding: 9px 18px;
    background: var(--surface);
    border: 1.5px solid var(--border2);
    border-radius: var(--radius-btn);
    color: var(--ink2);
    font-family: var(--font-ui);
    font-weight: 600;
    font-size: 13px;
    cursor: pointer;
  }

  .cancel-btn:hover {
    background: var(--bg);
  }

  .commit-btn {
    padding: 9px 20px;
    border: none;
    border-radius: var(--radius-btn);
    background: var(--accent);
    color: var(--on-accent);
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 13px;
    cursor: pointer;
  }

  .commit-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .commit-btn:not(:disabled):hover {
    background: var(--accent-dark);
  }
</style>
