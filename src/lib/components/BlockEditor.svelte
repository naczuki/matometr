<script lang="ts">
  import { menuKeys } from '$lib/actions/menuKeys';
  import { tick } from 'svelte';
  import { sortableAction } from '$lib/actions/sortable';
  import { fetchNotesByIds, fetchNoteWithRelayListFallback } from '$lib/services/NostrClient';
  import { currentUser } from '$lib/stores/auth';
  import {
    parseNostrInput,
    eventIdFromNevent,
    relaysFromNevent,
    authorFromNevent,
    resolveReplyParentId,
    isEmbeddableRepost,
    isEmbeddableNote,
    shortNpubFromPubkey,
    neventFor
  } from '$lib/utils/nostr';
  import { profiles, requestProfile } from '$lib/stores/profiles';
  import { renderInlineMarkdown } from '$lib/utils/markdown';
  import type { EditorBlock, NoteEditorBlock, Note } from '$lib/types';
  import QuotedNote from '$lib/components/QuotedNote.svelte';
  import AddNoteModal from '$lib/components/AddNoteModal.svelte';
  import GapInserter, { type InsertType } from '$lib/components/GapInserter.svelte';

  export let blocks: EditorBlock[] = [];

  let showAddModal = false;
  let sortLoading = false;
  let sortError = '';
  let sortMenuOpen = false;
  let sortBtn: HTMLButtonElement;
  let sortMenuEl: HTMLElement;

  // キーボード（Enter/Space）で開いたときは最初の項目へフォーカスを移す。
  async function toggleSortMenu(e: MouseEvent): Promise<void> {
    sortMenuOpen = !sortMenuOpen;
    if (sortMenuOpen && e.detail === 0) {
      await tick();
      sortMenuEl?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }
  }

  // メニューを閉じたら、開いたボタンへフォーカスを戻す（項目が消えて迷子にならないように）。
  function closeSortMenu(): void {
    if (!sortMenuOpen) return;
    sortMenuOpen = false;
    sortBtn?.focus();
  }

  function chooseSort(mode: 'simple' | 'reply'): void {
    closeSortMenu();
    void sortByTime(mode);
  }
  let notesCache = new Map<string, Note>();
  let pendingInsertIndex: number | null = null;
  let openGapId: string | null = null;
  let editingComments = new Set<string>();

  function startEditingComment(id: string): void {
    editingComments.add(id);
    editingComments = editingComments;
    focusBlockInput(id, 'comment');
  }

  function stopEditingComment(id: string): void {
    editingComments.delete(id);
    editingComments = editingComments;
  }

  $: noteCount = blocks.filter((b) => b.type === 'nevent' && b.nevent).length;

  // まとめ内ポストのメタ情報を取得し、返信バッジ／インデント表示に使う。
  $: neventIds = blocks
    .filter((b): b is NoteEditorBlock => b.type === 'nevent' && !!b.nevent)
    .map((b) => eventIdFromNevent(b.nevent))
    .filter((id): id is string => id !== null);

  // まとめ内ポストの nevent に付いたリレーヒント。既定リレーに無い投稿も取れるよう、
  // メタ情報の取得では既定リレーと併せて問い合わせる。
  function hintRelaysOfBlocks(): string[] {
    const relays = new Set<string>();
    for (const b of blocks) {
      if (b.type !== 'nevent' || !b.nevent) continue;
      for (const r of relaysFromNevent(b.nevent)) relays.add(r);
    }
    return [...relays];
  }

  // 問い合わせた id と時刻。fetchMeta は blocks が変わるたび（コメントの 1 文字ごと）に
  // 呼ばれるので、取得中・見つからなかった投稿を毎回問い合わせ直さないようにする。
  // 一定時間たてば、次に blocks が変わったときにもう一度だけ試す。
  const META_RETRY_MS = 30_000;
  const metaRequestedAt = new Map<string, number>();

  function fetchMeta(ids: string[]): void {
    const now = Date.now();
    const uncached = ids.filter((id) => {
      if (notesCache.has(id)) return false;
      const requestedAt = metaRequestedAt.get(id);
      return requestedAt === undefined || now - requestedAt >= META_RETRY_MS;
    });
    if (uncached.length === 0) return;
    for (const id of uncached) metaRequestedAt.set(id, now);
    fetchNotesByIds(uncached, { relays: hintRelaysOfBlocks() }).subscribe({
      next: (n) => notesCache.set(n.id, n),
      complete: () => {
        notesCache = new Map(notesCache);
      }
    });
  }

  $: if (typeof window !== 'undefined') fetchMeta(neventIds);

  $: inMatomeIds = new Set(neventIds);

  // block.id -> まとめ内の親（NIP-10）。
  $: replyParentByBlockId = (() => {
    const map = new Map<string, { parentId: string; parentPubkey: string }>();
    for (const b of blocks) {
      if (b.type !== 'nevent' || !b.nevent) continue;
      const id = eventIdFromNevent(b.nevent);
      if (!id) continue;
      const note = notesCache.get(id);
      if (!note) continue;
      const parentId = resolveReplyParentId(note);
      if (!parentId || !inMatomeIds.has(parentId)) continue;
      const parent = notesCache.get(parentId);
      if (!parent) continue;
      map.set(b.id, { parentId, parentPubkey: parent.pubkey });
    }
    return map;
  })();
  $: for (const info of replyParentByBlockId.values()) requestProfile(info.parentPubkey);

  // まとめ内ポストの id -> pubkey（追加モーダルの候補に返信先バッジを出すため）。
  $: matomePostPubkeys = (() => {
    const m = new Map<string, string>();
    for (const id of neventIds) {
      const n = notesCache.get(id);
      if (n) m.set(id, n.pubkey);
    }
    return m;
  })();

  // 詳細ページと同条件：直上が親本人または同じ親への兄弟リプのとき 1 段インデント。
  // 投稿の取得後（notesCache の更新）にも再計算されるよう、参照するものを引数で受け取る。
  function buildIndentFlags(
    list: EditorBlock[],
    cache: Map<string, Note>,
    idsInMatome: Set<string>
  ): boolean[] {
    const replyToId = (b: EditorBlock | undefined): string | null => {
      if (!b || b.type !== 'nevent' || !b.nevent) return null;
      const id = eventIdFromNevent(b.nevent);
      if (!id) return null;
      const note = cache.get(id);
      if (!note) return null;
      const parentId = resolveReplyParentId(note);
      return parentId && idsInMatome.has(parentId) ? parentId : null;
    };
    return list.map((b, i) => {
      const parentId = replyToId(b);
      if (!parentId) return false;
      const prev = list[i - 1];
      if (!prev || prev.type !== 'nevent' || !prev.nevent) return false;
      return eventIdFromNevent(prev.nevent) === parentId || replyToId(prev) === parentId;
    });
  }
  $: indentFlags = buildIndentFlags(blocks, notesCache, inMatomeIds);

  function setOpenGapId(id: string | null): void {
    openGapId = id;
  }

  async function focusBlockInput(blockId: string, type: 'comment' | 'heading'): Promise<void> {
    await tick();
    const sel =
      type === 'comment'
        ? `textarea[data-block-id="${blockId}"]`
        : `input[data-block-id="${blockId}"]`;
    const el = document.querySelector(sel) as HTMLElement | null;
    el?.focus();
  }

  function insertInlineBlock(afterIndex: number, type: 'comment' | 'heading'): void {
    const newBlock: EditorBlock =
      type === 'comment'
        ? { id: crypto.randomUUID(), type: 'comment', text: '' }
        : { id: crypto.randomUUID(), type: 'heading', text: '' };
    const insertPos = afterIndex + 1;
    blocks = [...blocks.slice(0, insertPos), newBlock, ...blocks.slice(insertPos)];
    if (type === 'comment') {
      editingComments.add(newBlock.id);
      editingComments = editingComments;
    }
    focusBlockInput(newBlock.id, type);
  }

  function openAddModalAt(afterIndex: number): void {
    pendingInsertIndex = afterIndex;
    showAddModal = true;
  }

  function handleGapInsert(afterIndex: number, type: InsertType): void {
    if (type === 'post') openAddModalAt(afterIndex);
    else insertInlineBlock(afterIndex, type);
  }

  function handleModalAdd(e: CustomEvent<{ nevents: string[] }>): void {
    const newBlocks: EditorBlock[] = e.detail.nevents.map((nevent) => ({
      id: crypto.randomUUID(),
      type: 'nevent',
      nevent
    }));
    const base = pendingInsertIndex ?? blocks.length - 1;
    const insertPos = base + 1;
    blocks = [...blocks.slice(0, insertPos), ...newBlocks, ...blocks.slice(insertPos)];
    pendingInsertIndex = null;
    showAddModal = false;
  }

  function handleModalClose(): void {
    pendingInsertIndex = null;
    showAddModal = false;
  }

  function addPostFromBottom(): void {
    openAddModalAt(blocks.length - 1);
  }

  function addCommentFromBottom(): void {
    insertInlineBlock(blocks.length - 1, 'comment');
  }

  function addHeadingFromBottom(): void {
    insertInlineBlock(blocks.length - 1, 'heading');
  }

  function deleteBlock(id: string): void {
    blocks = blocks.filter((b) => b.id !== id);
  }

  function handleSort(oldIndex: number, newIndex: number): void {
    const updated = [...blocks];
    const [moved] = updated.splice(oldIndex, 1);
    updated.splice(newIndex, 0, moved);
    blocks = updated;
  }

  // ドラッグできない人向けに、ボタンでも 1 つずつ並べ替えられるようにする（WCAG 2.5.7）。
  let moveAnnouncement = '';

  async function moveBlock(index: number, delta: -1 | 1): Promise<void> {
    const to = index + delta;
    if (to < 0 || to >= blocks.length) return;
    const id = blocks[index].id;
    handleSort(index, to);
    moveAnnouncement = `${to + 1}番目に移動しました`;
    await tick();
    // 移動先でも同じ向きのボタンにフォーカスを残す（端に着いたら反対側のボタンへ）。
    const dir = to + delta < 0 || to + delta >= blocks.length ? -delta : delta;
    document.querySelector<HTMLElement>(`[data-move-id="${id}"][data-move-dir="${dir}"]`)?.focus();
  }

  function blockLabel(block: EditorBlock, i: number): string {
    const kind =
      block.type === 'heading' ? '見出し' : block.type === 'comment' ? 'コメント' : '投稿';
    return `${i + 1}番目の${kind}`;
  }

  function createdAtOf(id: string | null): number {
    return id ? (notesCache.get(id)?.createdAt ?? 0) : 0;
  }

  async function sortByTime(mode: 'simple' | 'reply'): Promise<void> {
    sortMenuOpen = false;
    if (sortLoading) return;

    const hasNonNevent = blocks.some((b) => b.type === 'comment' || b.type === 'heading');
    if (hasNonNevent) {
      const ok = window.confirm('コメントや見出しの位置がリセットされます。続けますか？');
      if (!ok) return;
    }

    const sortableBlocks = blocks.filter(
      (b): b is NoteEditorBlock => b.type === 'nevent' && !!b.nevent
    );
    const otherBlocks = blocks.filter((b) => b.type !== 'nevent' || !b.nevent);

    const allIds = sortableBlocks
      .map((b) => eventIdFromNevent(b.nevent))
      .filter((id): id is string => id !== null);

    if (allIds.length === 0) return;

    const uncachedIds = allIds.filter((id) => !notesCache.has(id));
    if (uncachedIds.length > 0) {
      sortLoading = true;
      sortError = '';
      await new Promise<void>((resolve) => {
        fetchNotesByIds(uncachedIds, { relays: hintRelaysOfBlocks() }).subscribe({
          next: (n) => notesCache.set(n.id, n),
          complete: resolve,
          error: () => {
            sortError = '一部の投稿の日時を取得できませんでした。';
            resolve();
          }
        });
        setTimeout(resolve, 10_000);
      });
      sortLoading = false;
    }

    const sorted = mode === 'reply' ? sortRepliesAware(sortableBlocks) : sortSimple(sortableBlocks);

    blocks = [...sorted, ...otherBlocks];
  }

  // 全ポストをフラットに時刻昇順。
  function sortSimple(items: NoteEditorBlock[]): NoteEditorBlock[] {
    return [...items].sort(
      (a, b) => createdAtOf(eventIdFromNevent(a.nevent)) - createdAtOf(eventIdFromNevent(b.nevent))
    );
  }

  // ルートを時刻昇順に並べ、各ルートの直下に（孫以降も含め）返信を時刻順でぶら下げる。
  function sortRepliesAware(items: NoteEditorBlock[]): NoteEditorBlock[] {
    const idOf = new Map<NoteEditorBlock, string | null>();
    for (const b of items) idOf.set(b, eventIdFromNevent(b.nevent));
    const inSet = new Set([...idOf.values()].filter((id): id is string => id !== null));

    // 親が inSet 内である限り上りつめ、所属ルート id を求める。
    function rootOf(id: string | null): string | null {
      let cur = id;
      const seen = new Set<string>();
      while (cur && inSet.has(cur)) {
        const note = notesCache.get(cur);
        const parent = note ? resolveReplyParentId(note) : null;
        if (!parent || !inSet.has(parent) || seen.has(parent)) break;
        seen.add(cur);
        cur = parent;
      }
      return cur;
    }

    // ルートごとにグループ化。
    const groups = new Map<string, NoteEditorBlock[]>();
    const rootless: NoteEditorBlock[] = [];
    for (const b of items) {
      const root = rootOf(idOf.get(b) ?? null);
      if (root === null) {
        rootless.push(b);
        continue;
      }
      const g = groups.get(root);
      if (g) g.push(b);
      else groups.set(root, [b]);
    }

    const byTime = (a: NoteEditorBlock, b: NoteEditorBlock): number =>
      createdAtOf(idOf.get(a) ?? null) - createdAtOf(idOf.get(b) ?? null);

    // ルートを時刻昇順に並べ、各グループ内も時刻昇順（ルートが最古で先頭になる）。
    const orderedRoots = [...groups.keys()].sort((a, b) => createdAtOf(a) - createdAtOf(b));
    const result: NoteEditorBlock[] = [];
    for (const root of orderedRoots) {
      result.push(...(groups.get(root) ?? []).sort(byTime));
    }
    // id 解決不能なブロックは末尾へ（時刻順）。
    result.push(...rootless.sort(byTime));
    return result;
  }

  // 貼り付け欄（「別の投稿に変更」）のブロックごとのエラー表示。
  let pasteErrors = new Map<string, string>();

  function setPasteError(id: string, message: string): void {
    if ((pasteErrors.get(id) ?? '') === message) return;
    pasteErrors = new Map(pasteErrors);
    if (message) pasteErrors.set(id, message);
    else pasteErrors.delete(id);
  }

  function handleNoteInput(id: string, raw: string): void {
    setPasteError(id, '');
    const parsed = parseNostrInput(raw);
    if (parsed) {
      blocks = blocks.map((b) => (b.id === id ? { ...b, nevent: parsed } : b));
      replaceHintWithFetchedRelay(id, parsed);
    }
  }

  // 貼り付けた nevent のリレーヒントを、実際に投稿を受け取ったリレーに置き換える。
  // 既定リレー＋ヒントに無ければ、投稿の作者の write リレー → まとめ作成者の read リレーも探す。
  // 取得できなければ貼り付けたままにする。
  // 取得できた投稿がまとめに収録できない種類なら、追加モーダルと同じく受け付けずに貼り付け欄へ戻す
  // （リポストは表示時に元の投稿へ解決されるので、そのまま残す）。
  function replaceHintWithFetchedRelay(id: string, nevent: string): void {
    const eventId = eventIdFromNevent(nevent);
    if (!eventId) return;
    fetchNoteWithRelayListFallback(eventId, {
      hintRelays: relaysFromNevent(nevent),
      author: authorFromNevent(nevent),
      reader: $currentUser?.pubkey
    }).subscribe(({ note, relay }) => {
      const stillPasted = (b: EditorBlock): boolean =>
        b.id === id && b.type === 'nevent' && b.nevent === nevent;
      if (!blocks.some(stillPasted)) return;
      if (!isEmbeddableNote(note) && !isEmbeddableRepost(note)) {
        blocks = blocks.map((b) => (stillPasted(b) ? { ...b, nevent: '' } : b));
        setPasteError(id, 'この種類のイベントはまとめに追加できません');
        return;
      }
      blocks = blocks.map((b) => (stillPasted(b) ? { ...b, nevent: neventFor(note, [relay]) } : b));
    });
  }

  function clearNote(id: string): void {
    blocks = blocks.map((b) => (b.id === id ? { ...b, nevent: '' } : b));
  }

  function updateText(id: string, text: string): void {
    blocks = blocks.map((b) =>
      b.id === id && (b.type === 'comment' || b.type === 'heading') ? { ...b, text } : b
    );
  }
</script>

<svelte:window
  on:click={() => (sortMenuOpen = false)}
  on:keydown={(e) => {
    if (e.key === 'Escape' && sortMenuOpen) closeSortMenu();
  }}
/>

<section class="blocks-section">
  <div class="blocks-header">
    <h2 class="blocks-label">まとめの中身</h2>
    {#if noteCount > 0}
      <span class="blocks-badge">{noteCount}件の投稿</span>
    {/if}
    {#if noteCount >= 1}
      <div class="sort-wrap">
        <button
          class="btn-sort-time"
          type="button"
          disabled={sortLoading}
          aria-haspopup="menu"
          aria-expanded={sortMenuOpen}
          bind:this={sortBtn}
          on:click|stopPropagation={toggleSortMenu}
        >
          {sortLoading ? '取得中…' : '時系列に並べる'}
          <svg
            class="sort-chevron"
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
        {#if sortMenuOpen}
          <div class="sort-dropdown" role="menu" use:menuKeys bind:this={sortMenuEl}>
            <button
              class="sort-dropdown-item"
              type="button"
              role="menuitem"
              on:click={() => chooseSort('simple')}
            >
              <span class="sort-item-title">時刻順（単純）</span>
              <span class="sort-item-desc">全ポストを時刻昇順に並べます</span>
            </button>
            <button
              class="sort-dropdown-item"
              type="button"
              role="menuitem"
              on:click={() => chooseSort('reply')}
            >
              <span class="sort-item-title">リプライ考慮</span>
              <span class="sort-item-desc">返信を元の投稿の下にまとめます</span>
            </button>
          </div>
        {/if}
      </div>
    {/if}
  </div>
  {#if sortError}
    <p class="sort-error" role="alert">{sortError}</p>
  {/if}

  {#if blocks.length === 0}
    <div class="empty-state">下のボタンで投稿・コメント・見出しを追加できます</div>
  {:else}
    <div class="block-list" use:sortableAction={{ onSort: handleSort }}>
      {#each blocks as block, i (block.id)}
        <div class="block-wrapper">
          <GapInserter
            afterIndex={i - 1}
            openId={openGapId}
            setOpenId={setOpenGapId}
            onInsert={handleGapInsert}
          />
          <div
            class="block-card"
            class:is-heading={block.type === 'heading'}
            class:is-comment={block.type === 'comment'}
            class:indented={indentFlags[i] ?? false}
          >
            <div class="drag-handle" aria-hidden="true">⋮⋮</div>

            <div class="block-body">
              {#if block.type === 'nevent'}
                {#if block.nevent}
                  {@const eventId = eventIdFromNevent(block.nevent)}
                  {#if eventId}
                    {@const rp = replyParentByBlockId.get(block.id)}
                    {#if rp}
                      {@const rpProfile = $profiles.get(rp.parentPubkey)}
                      <div class="reply-tag in-matome">
                        @{rpProfile?.displayName ??
                          rpProfile?.name ??
                          shortNpubFromPubkey(rp.parentPubkey)}
                      </div>
                    {/if}
                    <QuotedNote
                      {eventId}
                      relays={relaysFromNevent(block.nevent)}
                      showDate={true}
                      bare={true}
                    />
                  {:else}
                    <p class="parse-error">この投稿は表示できません</p>
                  {/if}
                  <button class="change-btn" on:click={() => clearNote(block.id)}>
                    別の投稿に変更
                  </button>
                {:else}
                  <p class="paste-label">投稿の URL を貼り付け</p>
                  <input
                    class="paste-input"
                    type="text"
                    aria-label="{blockLabel(block, i)}の URL"
                    aria-invalid={pasteErrors.get(block.id) ? 'true' : undefined}
                    aria-describedby={pasteErrors.get(block.id)
                      ? `paste-error-${block.id}`
                      : undefined}
                    placeholder="投稿の URL / nevent1 / note1 を貼り付け"
                    on:input={(e) => handleNoteInput(block.id, e.currentTarget.value)}
                  />
                  {#if pasteErrors.get(block.id)}
                    <p class="parse-error" id="paste-error-{block.id}" role="alert">
                      {pasteErrors.get(block.id)}
                    </p>
                  {/if}
                {/if}
              {:else if block.type === 'comment'}
                <span class="block-type-label">コメント</span>
                {#if editingComments.has(block.id) || !block.text.trim()}
                  <textarea
                    class="comment-textarea"
                    aria-label="{blockLabel(block, i)}の本文"
                    data-block-id={block.id}
                    placeholder="コメントを入力…"
                    value={block.text}
                    on:input={(e) => updateText(block.id, e.currentTarget.value)}
                    on:blur={() => stopEditingComment(block.id)}
                    rows={3}
                  ></textarea>
                {:else}
                  <div
                    class="comment-preview"
                    on:click={() => startEditingComment(block.id)}
                    on:keydown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        // Space でページがスクロールしないようにする。
                        e.preventDefault();
                        startEditingComment(block.id);
                      }
                    }}
                    role="button"
                    tabindex="0"
                    aria-label="{blockLabel(block, i)}を編集"
                    title="クリックで編集"
                  >
                    <!-- 全体が「編集する」ボタンなので、中のリンクは押せないようにする
                         （inert。押すと編集中の画面を離れてしまい、読み上げでもボタンの中に
                         リンクが入れ子になる）。 -->
                    <div class="comment-preview-body block-comment-md" inert>
                      <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized via DOMPurify in renderInlineMarkdown -->
                      {@html renderInlineMarkdown(block.text)}
                    </div>
                    <span class="comment-preview-hint">クリックで編集</span>
                  </div>
                {/if}
              {:else if block.type === 'heading'}
                <span class="block-type-label">見出し</span>
                <input
                  class="heading-input"
                  aria-label="{blockLabel(block, i)}の文字"
                  data-block-id={block.id}
                  type="text"
                  placeholder="見出しを入力…"
                  value={block.text}
                  on:input={(e) => updateText(block.id, e.currentTarget.value)}
                />
              {/if}
            </div>

            <div class="block-actions">
              <button
                type="button"
                class="delete-btn"
                on:click={() => deleteBlock(block.id)}
                aria-label="{blockLabel(block, i)}を削除">×</button
              >
              <button
                type="button"
                class="move-btn"
                data-move-id={block.id}
                data-move-dir="-1"
                disabled={i === 0}
                on:click={() => moveBlock(i, -1)}
                aria-label="{blockLabel(block, i)}を上へ移動"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"><polyline points="18 15 12 9 6 15" /></svg
                >
              </button>
              <button
                type="button"
                class="move-btn"
                data-move-id={block.id}
                data-move-dir="1"
                disabled={i === blocks.length - 1}
                on:click={() => moveBlock(i, 1)}
                aria-label="{blockLabel(block, i)}を下へ移動"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg
                >
              </button>
            </div>
          </div>
        </div>
      {/each}
    </div>
  {/if}

  <div class="sr-only" aria-live="polite">{moveAnnouncement}</div>

  <div class="add-buttons">
    <button class="add-btn" on:click={addPostFromBottom}>＋ 投稿を追加</button>
    <button class="add-btn" on:click={addCommentFromBottom}>＋ コメントを追加</button>
    <button class="add-btn" on:click={addHeadingFromBottom}>＋ 見出しを追加</button>
  </div>
</section>

<AddNoteModal
  open={showAddModal}
  {matomePostPubkeys}
  on:add={handleModalAdd}
  on:close={handleModalClose}
/>

<style>
  .blocks-section {
    margin-bottom: 20px;
  }

  .blocks-header {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
  }

  .blocks-label {
    margin: 0;
    font-family: var(--font-ui);
    font-size: 14px;
    font-weight: 700;
    color: var(--ink2);
  }

  .blocks-badge {
    font-size: 12px;
    font-weight: 700;
    background: var(--accent-mid);
    color: var(--accent-text);
    border-radius: 999px;
    padding: 2px 10px;
  }

  .sort-wrap {
    margin-left: auto;
    flex-shrink: 0;
    position: relative;
  }

  .btn-sort-time {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    font-weight: 700;
    font-family: var(--font-ui);
    color: var(--accent-text);
    background: var(--accent-pale);
    border: 1.5px solid var(--accent-mid);
    border-radius: var(--radius-btn);
    padding: 3px 12px;
    cursor: pointer;
    white-space: nowrap;
    transition: all 0.12s;
  }

  .sort-chevron {
    flex-shrink: 0;
  }

  .sort-dropdown {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 50;
    background: var(--surface);
    border: 1.5px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow-popover);
    padding: 4px;
    min-width: 220px;
  }

  .sort-dropdown-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    text-align: left;
    padding: 8px 12px;
    border: none;
    background: transparent;
    border-radius: 8px;
    cursor: pointer;
    font-family: var(--font-ui);
    transition: background 0.1s;
  }

  .sort-dropdown-item:hover {
    background: var(--accent-pale);
  }

  .sort-item-title {
    font-size: 13px;
    font-weight: 700;
    color: var(--ink);
  }

  .sort-item-desc {
    font-size: 11px;
    color: var(--ink3);
  }

  .btn-sort-time:hover:not(:disabled) {
    background: var(--accent-mid);
    border-color: var(--accent);
  }

  .btn-sort-time:disabled {
    opacity: 0.5;
    cursor: wait;
  }

  .sort-error {
    font-size: 12px;
    color: var(--danger);
    margin: 0 0 8px;
    font-family: var(--font-ui);
  }

  .empty-state {
    border: 2px dashed var(--border2);
    border-radius: 14px;
    padding: 32px 20px;
    text-align: center;
    color: var(--ink3);
    font-size: 14px;
    margin-bottom: 12px;
  }

  .block-list {
    display: flex;
    flex-direction: column;
    margin-bottom: 12px;
  }

  .block-wrapper {
    display: flex;
    flex-direction: column;
  }

  /* 編集画面は閲覧画面のプレビューとして扱うため、ブロック種別ごとに見た目を分ける。 */

  /* ノートブロック：閲覧画面のカードと同じくタップできる面。 */
  .block-card {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    background: var(--surface);
    border: none;
    border-radius: var(--radius-card);
    padding: 10px 10px 10px 8px;
    box-shadow: var(--shadow-tappable);
  }

  /* 見出しブロック：閲覧画面では面を持たず下線だけなのでカードにしない。
     掴める範囲を示すため破線で囲む（シャドウ＝タップ面ルールの意図的な例外。
     編集できることはドラッグハンドルと種別ラベルが示す）。 */
  .block-card.is-heading {
    background: none;
    border: 1.5px dashed var(--border-warm);
    border-radius: var(--radius-card);
    box-shadow: none;
  }

  /* コメントブロック：閲覧画面の .block-comment と同じ面色・同じシャドウ。 */
  .block-card.is-comment {
    background: var(--accent-mid);
    border: none;
    border-radius: var(--radius-card);
    box-shadow: var(--shadow-comment);
  }

  /* 詳細ページと同じ条件で 1 段インデント（深さに関わらず固定）。 */
  .block-card.indented {
    margin-left: 28px;
  }

  /* リプライ先は囲みなしのテキスト表示。まとめ内はアクセント色で強調。 */
  .reply-tag {
    display: inline-flex;
    max-width: 100%;
    margin-bottom: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink3);
    font-family: var(--font-ui);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .reply-tag.in-matome {
    color: var(--accent-text);
  }

  .drag-handle {
    flex-shrink: 0;
    padding: 4px 2px;
    color: var(--ink3);
    font-size: 14px;
    line-height: 1;
    user-select: none;
    letter-spacing: -2px;
  }

  :global(.sortable-ghost) {
    opacity: 0.4;
    background: var(--accent-pale);
    border-color: var(--accent-mid) !important;
  }

  :global(.sortable-chosen) {
    box-shadow: var(--shadow-dialog-sm);
  }

  .block-body {
    flex: 1;
    min-width: 0;
  }

  .block-type-label {
    display: block;
    font-size: 10px;
    font-weight: 700;
    /* コメントの面（--accent-mid）の上でも 4.5:1 以上にするため --ink2。 */
    color: var(--ink2);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-bottom: 5px;
  }

  .paste-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--ink3);
    margin: 0 0 6px;
  }

  .paste-input {
    width: 100%;
    /* テキストボックスはシャドウを持たず、暖色の枠線だけで示す。 */
    border: 1.5px solid var(--border-warm);
    border-radius: var(--radius-card);
    padding: 8px 10px;
    font-size: 13px;
    color: var(--ink);
    background: var(--surface);
    font-family: var(--font-body);
    box-sizing: border-box;
  }

  .paste-input:focus {
    outline: 2px solid var(--accent-text);
    outline-offset: 0;
  }

  .change-btn {
    font-size: 11px;
    color: var(--ink3);
    background: none;
    border: none;
    /* 押せる範囲を高さ 24px 以上にする（WCAG 2.5.8）。 */
    min-height: 24px;
    padding: 4px 0;
    cursor: pointer;
    text-decoration: underline;
    display: block;
  }

  .parse-error {
    font-size: 13px;
    color: var(--ink3);
    margin: 0 0 4px;
  }

  .comment-textarea {
    width: 100%;
    /* テキストボックスはシャドウを持たず、暖色の枠線だけで示す。 */
    border: 1.5px solid var(--border-warm);
    border-radius: var(--radius-card);
    padding: 8px 10px;
    font-size: 14px;
    color: var(--ink);
    background: var(--surface);
    font-family: var(--font-body);
    resize: vertical;
    box-sizing: border-box;
  }

  .comment-textarea:focus {
    outline: 2px solid var(--accent-text);
    outline-offset: 0;
  }

  /* 入力欄と入れ替わるので、同じ枠・同じ地にして切り替わっても見た目が動かない。 */
  .comment-preview {
    position: relative;
    border: 1.5px solid var(--border-warm);
    border-radius: var(--radius-card);
    padding: 8px 10px;
    background: var(--surface);
    cursor: text;
  }

  .comment-preview:focus-visible {
    outline: 2px solid var(--accent-text);
    outline-offset: 0;
  }

  .comment-preview-body {
    font-size: 14px;
    color: var(--ink2);
    line-height: 1.75;
    word-break: break-word;
  }

  :global(.comment-preview-body p) {
    margin: 0.3em 0;
  }

  :global(.comment-preview-body p:first-child) {
    margin-top: 0;
  }

  :global(.comment-preview-body p:last-child) {
    margin-bottom: 0;
  }

  :global(.comment-preview-body strong) {
    font-weight: 700;
    color: var(--ink);
  }

  :global(.comment-preview-body em) {
    font-style: italic;
  }

  :global(.comment-preview-body a) {
    color: var(--accent-text);
    text-decoration: underline;
    word-break: break-all;
  }

  :global(.comment-preview-body code) {
    font-family: monospace;
    font-size: 0.9em;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 1px 5px;
  }

  :global(.comment-preview-body ul),
  :global(.comment-preview-body ol) {
    padding-left: 1.5em;
    margin: 0.3em 0;
  }

  :global(.comment-preview-body h1),
  :global(.comment-preview-body h2),
  :global(.comment-preview-body h3),
  :global(.comment-preview-body h4) {
    font-family: var(--font-ui);
    line-height: 1.4;
    margin: 0.5em 0 0.3em;
  }

  :global(.comment-preview-body h1) {
    font-size: 16px;
    font-weight: 800;
    color: var(--ink);
  }
  :global(.comment-preview-body h2) {
    font-size: 14px;
    font-weight: 800;
    color: var(--ink);
  }
  :global(.comment-preview-body h3) {
    font-size: 14px;
    font-weight: 700;
    color: var(--ink);
  }
  :global(.comment-preview-body h4) {
    font-size: 14px;
    font-weight: 700;
    color: var(--ink2);
  }

  :global(.comment-preview-body blockquote) {
    margin: 6px 0;
    padding: 6px 12px;
    border-left: 3px solid var(--accent);
    background: var(--bg);
    border-radius: 4px;
    color: var(--ink3);
    font-size: 13px;
  }

  :global(.comment-preview-body pre) {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px 10px;
    overflow-x: auto;
    font-size: 12px;
    line-height: 1.5;
    margin: 6px 0;
  }

  :global(.comment-preview-body pre code) {
    background: none;
    border: none;
    padding: 0;
  }

  .comment-preview-hint {
    display: block;
    text-align: right;
    font-size: 10px;
    color: var(--ink3);
    margin-top: 4px;
    opacity: 0;
    transition: opacity 0.12s;
  }

  .comment-preview:hover .comment-preview-hint {
    opacity: 1;
  }

  /* 下線は閲覧画面の .block-heading と同じ太さ・同じ色にする。 */
  .heading-input {
    width: 100%;
    border: none;
    border-bottom: 3px solid var(--accent);
    padding: 4px 0 8px;
    font-size: 17px;
    font-weight: 800;
    color: var(--ink);
    background: transparent;
    font-family: var(--font-ui);
    box-sizing: border-box;
  }

  /* 下線が常時アクセント色になったので、フォーカスは outline で示す。 */
  .heading-input:focus {
    outline: 2px solid var(--accent-text);
    outline-offset: 2px;
  }

  .delete-btn {
    width: 26px;
    height: 26px;
    border-radius: var(--radius-btn);
    border: 1px solid var(--border2);
    background: var(--bg);
    color: var(--ink3);
    font-size: 15px;
    cursor: pointer;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    line-height: 1;
    transition: all 0.1s;
  }

  .block-actions {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex-shrink: 0;
  }

  .move-btn {
    width: 26px;
    height: 26px;
    border-radius: var(--radius-btn);
    border: 1px solid var(--border2);
    background: var(--bg);
    color: var(--ink2);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }

  .move-btn:hover:not(:disabled) {
    border-color: var(--accent);
    background: var(--accent-pale);
    color: var(--ink);
  }

  /* 端のブロックで押せない方向は消さずに薄くする（ボタンの位置がずれないように）。 */
  .move-btn:disabled {
    cursor: default;
    color: var(--border2);
  }

  .delete-btn:hover {
    border-color: var(--danger);
    color: var(--danger);
    background: var(--danger-pale);
  }

  .add-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .add-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 8px 16px;
    border: 2px dashed var(--accent-mid);
    border-radius: var(--radius-btn);
    background: transparent;
    color: var(--accent-text);
    font-size: 13px;
    font-weight: 700;
    font-family: var(--font-ui);
    cursor: pointer;
    transition: all 0.12s;
  }

  .add-btn:hover {
    border-color: var(--accent);
    background: var(--accent-pale);
  }
</style>
