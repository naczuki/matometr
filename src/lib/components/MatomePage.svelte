<script lang="ts">
  import { menuKeys } from '$lib/actions/menuKeys';
  import { dialogFocus } from '$lib/actions/dialogFocus';
  import { onDestroy, tick } from 'svelte';
  import { page } from '$app/stores';
  import { base } from '$app/paths';
  import { goto } from '$app/navigation';
  import { browser } from '$app/environment';
  import { nip19 } from 'nostr-tools';
  import type { AddressPointer } from 'nostr-tools/nip19';
  import type { Subscription } from 'rxjs';
  import { Matome } from '$lib/entities/Matome';
  import type { MatomeBlock } from '$lib/entities/Matome';
  import {
    fetchMatomeByAddress,
    deleteMatome,
    fetchReactionsForMatome,
    publishReaction
  } from '$lib/services/NostrClient';
  import type { Note } from '$lib/types';
  import { copyText } from '$lib/utils/clipboard';
  import { profiles, requestProfile } from '$lib/stores/profiles';
  import { currentUser } from '$lib/stores/auth';
  import { markDeleted } from '$lib/stores/deletedMatomes';
  import { markFaved } from '$lib/stores/favs';
  import { avatarStyle } from '$lib/utils/avatar';
  import {
    shortNpubFromPubkey,
    shortNpub as shortNpubStr,
    eventIdFromNevent,
    resolveReplyParentId
  } from '$lib/utils/nostr';
  import { NOSLI_BASE_URL } from '$lib/utils/constants';
  import NoteCard from '$lib/components/NoteCard.svelte';
  import NaddrCard from '$lib/components/NaddrCard.svelte';
  import Spinner from '$lib/components/Spinner.svelte';
  import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
  import ShareDialog from '$lib/components/ShareDialog.svelte';
  import LoginModal from '$lib/components/LoginModal.svelte';
  import NostrLoginModal from '$lib/components/NostrLoginModal.svelte';
  import type { StartScreens } from '@konemono/nostr-login/dist/types';
  import { parseMarkdownContent, renderInlineMarkdown } from '$lib/utils/markdown';
  import type { ContentSegment } from '$lib/utils/markdown';

  export let naddr: string;

  // リプライジャンプで積んだエントリから「戻る」で戻ったとき、
  // NoteCard が刻んだスクロール位置を復元する（$page.state は履歴エントリごとの浅い状態）。
  let _restoredJumpState: object | null = null;
  $: if (browser && $page.state !== _restoredJumpState) {
    _restoredJumpState = $page.state;
    if ($page.state.matomeJump === true) {
      window.scrollTo({ top: $page.state.scrollY ?? 0, behavior: 'smooth' });
    }
  }

  let matome: Matome | null = null;
  let loading = true;
  let error = '';
  let sub: Subscription | null = null;

  // naddr 変更時の張り替え（initForNaddr）だけでなく、ページ離脱時にも REQ を閉じる。
  onDestroy(() => {
    sub?.unsubscribe();
    favSub?.unsubscribe();
  });
  // NoteCard の個別フェッチ結果を受け取り NIP-10 返信解決に使用する。
  let notesById: Map<string, Note> = new Map();

  // naddr が変わるたびに状態をリセットして再取得。
  // onMount は SvelteKit が同一コンポーネントを再利用する場合に再実行されないため、
  // $: で naddr プロップを監視する（user/[npub] と同じパターン）。
  let _initedNaddr: string | null = null;
  function initForNaddr(addr: string): void {
    if (!browser) return;
    if (addr === _initedNaddr) return;
    _initedNaddr = addr;

    sub?.unsubscribe();
    sub = null;
    favSub?.unsubscribe();
    favSub = null;
    notesById = new Map();
    matome = null;
    error = '';
    loading = true;
    menuOpen = false;
    editMenuOpen = false;
    kindTipOpen = false;
    showDeleteConfirm = false;
    showJson = false;
    faved = false;
    favedHere = false;
    favCount = 0;
    favSending = false;
    _favFetchedPk = null;

    if (!addr) {
      error = '無効なアドレスです';
      loading = false;
      return;
    }
    try {
      const decoded = nip19.decode(addr) as { type: string; data: unknown };
      if (decoded.type !== 'naddr') {
        error = '無効なアドレスです';
        loading = false;
        return;
      }
      const pointer = decoded.data as AddressPointer;
      requestProfile(pointer.pubkey);

      sub = fetchMatomeByAddress(pointer).subscribe({
        next: (m) => {
          // 最初の応答で即表示し、より新しい版が届けば差し替わる
          matome = m;
          loading = false;
        },
        complete: () => {
          loading = false;
        },
        error: () => {
          error = '取得に失敗しました';
          loading = false;
        }
      });
    } catch {
      error = '無効なアドレスです';
      loading = false;
    }
  }

  $: initForNaddr(naddr);

  $: shareUrl = matome && browser ? `${$page.url.origin}${base}/${matome.naddr}` : '';

  $: isMine = !!$currentUser && matome?.pubkey === $currentUser.pubkey;

  $: profile = $profiles.get(matome?.pubkey ?? '');
  $: authorName =
    profile?.displayName ?? profile?.name ?? shortNpubFromPubkey(matome?.pubkey ?? '');
  $: authorPicture = profile?.picture ?? null;
  $: authorStyle = matome
    ? avatarStyle(matome.pubkey, authorName)
    : { bg: '#000000', fg: '#ffffff', initial: '' };
  $: authorNpub = matome
    ? (() => {
        try {
          return nip19.npubEncode(matome!.pubkey);
        } catch {
          return null;
        }
      })()
    : null;

  let authorImgFailed = false;
  $: (authorPicture, (authorImgFailed = false));

  type RenderBlock =
    | { type: 'note'; nevent: string; num: number; eventId: string | null }
    | { type: 'naddr'; naddr: string }
    | { type: 'mention'; pubkey: string; npub: string }
    | { type: 'heading'; content: string }
    | { type: 'paragraph'; content: string }
    | { type: 'comment'; content: string; html: string };

  function buildRenderPlan(blocks: MatomeBlock[], hasLayout: boolean): RenderBlock[] {
    const plan: RenderBlock[] = [];
    let noteNum = 0;
    for (const b of blocks) {
      if (b.type === 'nevent') {
        noteNum++;
        plan.push({
          type: 'note',
          nevent: b.content,
          num: noteNum,
          eventId: eventIdFromNevent(b.content)
        });
      } else if (b.type === 'naddr') {
        const encoded = b.content.replace(/^nostr:/, '');
        plan.push({ type: 'naddr', naddr: encoded });
      } else if (b.type === 'mention') {
        try {
          const npub = nip19.npubEncode(b.pubkey);
          plan.push({ type: 'mention', pubkey: b.pubkey, npub });
        } catch {
          /* skip invalid */
        }
      } else if (b.type === 'comment') {
        const html = hasLayout ? renderInlineMarkdown(b.content) : '';
        plan.push({ type: 'comment', content: b.content, html });
      } else {
        plan.push({ type: b.type, content: b.content } as RenderBlock);
      }
    }
    return plan;
  }

  $: hasLayoutTag = matome ? matome.rawEvent.tags.some(([k]) => k === 'matome_layout') : false;
  $: renderPlan = matome ? buildRenderPlan(matome.blocks, hasLayoutTag) : [];
  $: for (const block of renderPlan) {
    if (block.type === 'mention') requestProfile(block.pubkey);
  }

  // NIP-10 返信解決用。NoteCard が個別フェッチしたノートをコールバックで受け取る。
  function handleNoteFetched(note: Note): void {
    if (notesById.has(note.id)) return; // 重複スキップ
    const updated = new Map(notesById);
    updated.set(note.id, note);
    notesById = updated;
  }

  // まとめ内ポストの NIP-10 返信関係を解決する（notesById が更新されるたびに再計算）。
  $: noteEventIds = renderPlan
    .filter((b): b is Extract<RenderBlock, { type: 'note' }> => b.type === 'note')
    .map((b) => b.eventId)
    .filter((id): id is string => id !== null);

  // eventId -> 親（まとめ内に存在する場合のみ）
  $: inMatomeIds = new Set(noteEventIds);
  $: replyByEventId = (() => {
    const map = new Map<string, { parentId: string; parentPubkey: string }>();
    for (const id of noteEventIds) {
      const note = notesById.get(id);
      if (!note) continue;
      const parentId = resolveReplyParentId(note);
      if (!parentId || !inMatomeIds.has(parentId)) continue;
      const parent = notesById.get(parentId);
      if (!parent) continue;
      map.set(id, { parentId, parentPubkey: parent.pubkey });
    }
    return map;
  })();
  $: for (const info of replyByEventId.values()) requestProfile(info.parentPubkey);

  // 直上のカードが親本人、または同じ親への兄弟リプのときだけ 1 段インデント。
  // replyByEventId を引数で受け取ることで、ノート取得後の更新でも再計算させる。
  function buildIndentFlags(
    plan: RenderBlock[],
    replies: Map<string, { parentId: string; parentPubkey: string }>
  ): boolean[] {
    const replyToIdAt = (i: number): string | null => {
      const b = plan[i];
      if (!b || b.type !== 'note' || !b.eventId) return null;
      return replies.get(b.eventId)?.parentId ?? null;
    };
    return plan.map((b, i) => {
      if (b.type !== 'note') return false;
      const replyToId = replyToIdAt(i);
      if (!replyToId) return false;
      const prev = plan[i - 1];
      if (!prev || prev.type !== 'note') return false;
      return prev.eventId === replyToId || replyToIdAt(i - 1) === replyToId;
    });
  }
  $: indentFlags = buildIndentFlags(renderPlan, replyByEventId);

  // まとめたー・nosli のまとめと判定できないものは長文記事（Markdown）として描画する
  $: isLongForm = !!matome && !matome.isMatometr && !matome.isNosli;

  let mdSegments: ContentSegment[] = [];
  $: if (matome && isLongForm) {
    mdSegments = parseMarkdownContent(matome.content);
  }

  function formatDate(unixSeconds: number): string {
    const d = new Date(unixSeconds * 1000);
    if (isNaN(d.getTime())) return '日時不明';
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  }

  // fav (kind:7 リアクション)
  let faved = false;
  // この画面でふぁぼを送ったか（リレーからの取得結果にまだ含まれていないことがある）
  let favedHere = false;
  let favCount = 0;
  let favSending = false;
  let favSub: Subscription | null = null;
  let showFavLoginModal = false;
  let showFavNostrModal = false;
  let favLoginLaunching = false;

  $: if ($currentUser) {
    showFavLoginModal = false;
    showFavNostrModal = false;
  }

  let _favFetchedPk: string | null = null;

  function fetchFavState(m: Matome, myPk: string | null): void {
    if (_favFetchedPk === myPk && favSub) return;
    _favFetchedPk = myPk;
    favedHere = false;
    favSub?.unsubscribe();
    favSub = fetchReactionsForMatome(m.pubkey, m.dTag, myPk).subscribe({
      next(result) {
        // 取得が終わる前にこの画面でふぁぼした場合、まだ反映されていない結果で
        // 「ふぁぼしていない」に戻さない（戻すともう一度ふぁぼできてしまう）。
        const pending = favedHere && !result.myFaved;
        favCount = result.count + (pending ? 1 : 0);
        faved = result.myFaved || favedHere;
      }
    });
  }

  $: if (matome) fetchFavState(matome, $currentUser?.pubkey ?? null);

  async function launchFavLogin(screen: StartScreens): Promise<void> {
    favLoginLaunching = true;
    try {
      const { launch } = await import('@konemono/nostr-login');
      showFavLoginModal = false;
      showFavNostrModal = false;
      await launch(screen);
    } finally {
      favLoginLaunching = false;
    }
  }

  async function sendFav(): Promise<void> {
    if (!matome || faved || favSending) return;
    if (!$currentUser) {
      showFavLoginModal = true;
      return;
    }
    favSending = true;
    try {
      await publishReaction({
        eventId: matome.id,
        eventPubkey: matome.pubkey,
        kind: 30023,
        dTag: matome.dTag
      });
      faved = true;
      favedHere = true;
      favCount += 1;
      markFaved(matome.pubkey, matome.dTag);
    } catch (e) {
      console.error('[sendFav]', e);
    } finally {
      favSending = false;
    }
  }

  // share actions
  // コピーの結果は見た目ではアイコンや項目名の変化で示す。読み上げ用に文字でも知らせる。
  let copyStatus = '';
  const COPY_FAILED = 'コピーできませんでした';
  async function copyWithStatus(text: string): Promise<boolean> {
    const ok = await copyText(text);
    copyStatus = ok ? 'コピーしました' : COPY_FAILED;
    setTimeout(() => (copyStatus = ''), 1500);
    return ok;
  }

  let copiedUrl = false;
  async function copyUrl(): Promise<void> {
    if (!matome) return;
    copiedUrl = await copyWithStatus(`${matome.title} #まとめたー #nostr\n${shareUrl}`);
    setTimeout(() => {
      copiedUrl = false;
    }, 1500);
  }

  function shareX(): void {
    if (!matome) return;
    const text = encodeURIComponent(`${matome.title} #まとめたー #nostr\n${shareUrl}`);
    window.open(`https://x.com/intent/tweet?text=${text}`, '_blank', 'noopener');
  }

  $: shareText = matome ? `${matome.title} #まとめたー\n${shareUrl}\nnostr:${matome.naddr}` : '';
  // Nos ボタンのシェア先選択（一覧は設定画面で編集できる）
  let showShareDialog = false;

  // ⋮ menu
  let menuOpen = false;
  let copyNaddrLabel = '';
  let editMenuOpen = false;

  let menuBtn: HTMLButtonElement;
  let menuEl: HTMLElement;
  let editMenuBtn: HTMLButtonElement;
  let editMenuEl: HTMLElement;

  // キーボード（Enter / Space）で開いたときは、最初の項目にフォーカスを移す。
  // マウスのクリックは detail が 1 以上、キーボード操作のクリックは 0 になる。
  async function focusFirstItem(
    e: MouseEvent,
    getMenu: () => HTMLElement | undefined
  ): Promise<void> {
    if (e.detail !== 0) return;
    await tick();
    getMenu()?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }

  function handleMenuToggle(e: MouseEvent): void {
    e.stopPropagation();
    menuOpen = !menuOpen;
    if (menuOpen) void focusFirstItem(e, () => menuEl);
  }

  function handleEditMenuToggle(e: MouseEvent): void {
    e.stopPropagation();
    editMenuOpen = !editMenuOpen;
    if (editMenuOpen) void focusFirstItem(e, () => editMenuEl);
  }

  // Esc で開いているメニュー・チップスを閉じ、フォーカスを開いたボタンに戻す
  function handleWindowKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    if (menuOpen) {
      menuOpen = false;
      menuBtn?.focus();
    }
    if (editMenuOpen) {
      editMenuOpen = false;
      editMenuBtn?.focus();
    }
    kindTipOpen = false;
  }

  // 長文記事ラベルの「?」チップス。マウスオーバーは CSS、タップはこのフラグで開く
  let kindTipOpen = false;

  function handleKindTipToggle(e: MouseEvent): void {
    e.stopPropagation();
    kindTipOpen = !kindTipOpen;
  }

  function handleDocClick(): void {
    menuOpen = false;
    editMenuOpen = false;
    kindTipOpen = false;
  }

  async function copyNaddr(): Promise<void> {
    if (!matome) return;
    const ok = await copyWithStatus(matome.naddr);
    copyNaddrLabel = ok ? 'コピーしました' : COPY_FAILED;
    setTimeout(() => {
      copyNaddrLabel = '';
      // メニューごと消えるので、中にあったフォーカスは開いたボタンに戻す
      const hadFocus = menuEl?.contains(document.activeElement);
      menuOpen = false;
      if (hadFocus) menuBtn?.focus();
    }, 1500);
  }

  // nosli インポート確認
  let showNosliImportConfirm = false;

  function openNosliImportConfirm(e: MouseEvent): void {
    e.preventDefault();
    e.stopPropagation();
    editMenuOpen = false;
    showNosliImportConfirm = true;
  }

  function handleNosliImportConfirm(): void {
    if (!matome) return;
    showNosliImportConfirm = false;
    goto(`${base}/new?from=${matome.naddr}`);
  }

  function handleNosliImportCancel(): void {
    showNosliImportConfirm = false;
  }

  // 削除
  let showDeleteConfirm = false;
  let deleting = false;
  let deleteError = '';

  async function handleDelete(): Promise<void> {
    if (!matome || deleting) return;
    deleting = true;
    deleteError = '';
    try {
      await deleteMatome({ eventId: matome.id, pubkey: matome.pubkey, dTag: matome.dTag });
      markDeleted(matome.id);
      await goto(`${base}/`);
    } catch (e) {
      deleteError = e instanceof Error ? e.message : '削除に失敗しました';
      deleting = false;
    }
  }

  // JSON modal
  let showJson = false;
  let copiedJson = false;
  $: jsonText = matome ? JSON.stringify(matome.rawEvent, null, 2) : '';

  async function copyJson(): Promise<void> {
    copiedJson = await copyWithStatus(jsonText);
    setTimeout(() => {
      copiedJson = false;
    }, 1500);
  }
</script>

<svelte:window on:click={handleDocClick} on:keydown={handleWindowKeydown} />

<svelte:head>
  <title>{matome?.title ?? 'まとめ詳細'} | まとめたー</title>
  {#if matome?.summary}
    <meta name="description" content={matome.summary} />
  {/if}
</svelte:head>

<span class="sr-only" role="status">{copyStatus}</span>

<div class="wrap">
  <div class="nav-row">
    <a href="{base}/" class="back-btn">← まとめ一覧にもどる</a>
    {#if matome && isMine && matome.isMatometrEditable}
      <div class="mgmt-btns">
        <a href="{base}/edit/{matome.naddr}" class="mgmt-btn mgmt-btn-edit">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
          </svg>
          編集
        </a>
        <button class="mgmt-btn mgmt-btn-delete" on:click={() => (showDeleteConfirm = true)}>
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            <path d="M10 11v6" /><path d="M14 11v6" />
            <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
          </svg>
          削除
        </button>
      </div>
    {:else if matome && isMine && matome.isNosli}
      <div class="mgmt-btns">
        <div class="edit-menu-wrap">
          <button
            class="mgmt-btn mgmt-btn-nosli-edit"
            bind:this={editMenuBtn}
            aria-haspopup="menu"
            aria-expanded={editMenuOpen}
            on:click={handleEditMenuToggle}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
            </svg>
            編集
            <svg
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
          {#if editMenuOpen}
            <div class="edit-dropdown" role="menu" use:menuKeys bind:this={editMenuEl}>
              <button
                class="edit-dropdown-item"
                role="menuitem"
                type="button"
                on:click={openNosliImportConfirm}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                インポートして編集
              </button>
              <a
                class="edit-dropdown-item"
                role="menuitem"
                href="{NOSLI_BASE_URL}/li/{matome.naddr}"
                target="_blank"
                rel="noopener noreferrer"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                  <polyline points="15 3 21 3 21 9" />
                  <line x1="10" y1="14" x2="21" y2="3" />
                </svg>
                nosliで編集
              </a>
            </div>
          {/if}
        </div>
      </div>
    {/if}
  </div>

  {#if loading}
    <div class="state">
      <Spinner />
      <div class="state-text">読み込み中…</div>
    </div>
  {:else if error}
    <div class="state">
      <div class="state-icon">⚠️</div>
      <div class="state-text">{error}</div>
    </div>
  {:else if !matome}
    <div class="state">
      <div class="state-icon">🔍</div>
      <div class="state-text">まとめが見つかりませんでした</div>
    </div>
  {:else}
    <div class="detail-header">
      <h1 class="detail-title">
        {matome.title}
        {#if isLongForm}
          <span class="kind-label">
            長文記事
            <span class="kind-help" class:is-open={kindTipOpen}>
              <button
                type="button"
                class="kind-help-btn"
                aria-label="長文記事として表示している理由"
                aria-expanded={kindTipOpen}
                aria-describedby="kind-tip"
                on:click={handleKindTipToggle}>?</button
              >
              <span id="kind-tip" class="kind-tip" role="tooltip">
                <span class="kind-tip-lead"
                  >まとめとして認識できないため、長文記事として表示しています。</span
                >
                <span class="kind-tip-item"
                  >まとめと判定する t タグ（matometr / nosli）がありません</span
                >
                {#if !matome.dTag.startsWith('matometr-')}
                  <span class="kind-tip-item"
                    >d タグがまとめたーの形式（matometr-）ではありません</span
                  >
                {/if}
              </span>
            </span>
          </span>
        {/if}
      </h1>

      <div class="detail-count" title="ノート{matome.postCount}件">
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
        </svg>
        <b>{matome.postCount}</b>件
      </div>

      {#if matome.summary}
        <div class="detail-desc">{matome.summary}</div>
      {/if}

      <div class="detail-meta">
        <a
          href={authorNpub ? `${base}/${authorNpub}` : undefined}
          class="detail-author-link"
          aria-label="{authorName} {shortNpubFromPubkey(matome.pubkey)} のユーザーページ"
        >
          <div class="detail-avatar" style="background:{authorStyle.bg};color:{authorStyle.fg};">
            {#if authorPicture && !authorImgFailed}
              <img src={authorPicture} alt="" on:error={() => (authorImgFailed = true)} />
            {:else}
              {authorStyle.initial}
            {/if}
          </div>
          <div class="detail-author-text">
            <div class="detail-author-name">{authorName}</div>
            <div class="detail-author-pub">{shortNpubFromPubkey(matome.pubkey)}</div>
          </div>
        </a>
        <div class="detail-dates">
          <div class="detail-date-row">
            <span class="detail-date-label">作成</span>
            <span>{formatDate(matome.publishedAt)}</span>
          </div>
          {#if matome.createdAt !== matome.publishedAt}
            <div class="detail-date-row">
              <span class="detail-date-label">更新</span>
              <span>{formatDate(matome.createdAt)}</span>
            </div>
          {/if}
        </div>
      </div>

      <div class="detail-stats">
        <button
          class="fav-btn"
          class:is-faved={faved}
          title={faved ? 'ふぁぼ済み' : 'ふぁぼ'}
          aria-label="{faved ? 'ふぁぼ済み' : 'ふぁぼ'}、{favCount}件"
          aria-pressed={faved}
          disabled={faved || favSending}
          on:click={sendFav}
        >
          <svg
            class="fav-star"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            stroke-width="2"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path
              d="M12 17.75l-6.172 3.245 1.179-6.873-4.993-4.867 6.9-1.002L12 2.5l3.086 6.253 6.9 1.002-4.993 4.867 1.179 6.873z"
            />
          </svg>
          <span class="fav-count">{favCount}</span>
        </button>

        <div class="stat-share-row">
          <!-- Nos: シェア先クライアントを選ぶダイアログを開く -->
          <button
            class="nos-btn"
            title="Nostrクライアントでシェア"
            aria-label="Nos：Nostrクライアントでシェア"
            aria-haspopup="dialog"
            on:click={() => (showShareDialog = true)}
          >
            <span class="nos-label">Nos</span>
          </button>

          <!-- X -->
          <button class="share-btn" title="Xでシェア" aria-label="Xでシェア" on:click={shareX}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path
                d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.742l7.73-8.835L1.254 2.25H8.08l4.253 5.622zm-1.161 17.52h1.833L7.084 4.126H5.117z"
              />
            </svg>
          </button>

          <!-- コピー: title + URL -->
          <button
            class="share-btn"
            title="タイトルとURLをコピー"
            aria-label="タイトルとURLをコピー"
            on:click={copyUrl}
          >
            {#if copiedUrl}
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="3"
                aria-hidden="true"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
            {:else}
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
              >
                <rect x="9" y="9" width="13" height="13" rx="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
            {/if}
          </button>

          <!-- ⋮ メニュー -->
          <div class="menu-wrap">
            <button
              class="share-btn"
              title="その他"
              aria-label="その他のオプション"
              bind:this={menuBtn}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              on:click={handleMenuToggle}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <circle cx="12" cy="5" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="12" cy="19" r="2" />
              </svg>
            </button>
            {#if menuOpen}
              <div class="menu-dropdown" role="menu" use:menuKeys bind:this={menuEl}>
                <!-- 結果を項目名で見せるので、クリックですぐにはメニューを閉じない -->
                <button class="menu-item" role="menuitem" on:click|stopPropagation={copyNaddr}>
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    aria-hidden="true"
                  >
                    <rect x="9" y="9" width="13" height="13" rx="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                  {copyNaddrLabel || 'naddr1 をコピー'}
                </button>
                <div class="menu-divider"></div>
                <button
                  class="menu-item"
                  role="menuitem"
                  on:click={() => {
                    showJson = true;
                    menuOpen = false;
                  }}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    aria-hidden="true"
                  >
                    <polyline points="16 18 22 12 16 6" />
                    <polyline points="8 6 2 12 8 18" />
                  </svg>
                  JSON を表示
                </button>
              </div>
            {/if}
          </div>
        </div>
      </div>
    </div>

    {#if !isLongForm}
      {#each renderPlan as block, i}
        {#if block.type === 'heading'}
          <h2 class="block-heading">{block.content}</h2>
        {:else if block.type === 'note'}
          <!-- NoteCard は nevent を onMount でしか読まないため、新しい版のまとめが届いて
               nevent（リレーヒント等）が変わったら作り直して取得し直す。 -->
          {#key block.nevent}
            <NoteCard
              nevent={block.nevent}
              num={block.num}
              total={matome.postCount}
              anchorId={block.eventId ?? ''}
              replyTo={block.eventId ? (replyByEventId.get(block.eventId) ?? null) : null}
              indent={indentFlags[i] ?? false}
              noteFetched={handleNoteFetched}
            />
          {/key}
        {:else if block.type === 'naddr'}
          <NaddrCard ref={'nostr:' + block.naddr} />
        {:else if block.type === 'mention'}
          {@const mp = $profiles.get(block.pubkey)}
          <a class="block-mention" href="{base}/{block.npub}">
            @{mp?.displayName ?? mp?.name ?? shortNpubStr(block.npub)}
          </a>
        {:else if block.type === 'comment'}
          {#if block.html}
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized via DOMPurify in renderInlineMarkdown -->
            <div class="block-comment block-comment-md">{@html block.html}</div>
          {:else}
            <div class="block-comment">{block.content}</div>
          {/if}
        {:else if block.type === 'paragraph'}
          <p class="block-paragraph">{block.content}</p>
        {/if}
      {/each}
    {:else}
      <div class="md-body">
        {#each mdSegments as seg}
          {#if seg.type === 'html'}
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized via DOMPurify in parseMarkdownContent -->
            {@html seg.html}
          {:else if seg.type === 'nevent'}
            {#key seg.ref}
              <NoteCard nevent={seg.ref} />
            {/key}
          {:else if seg.type === 'naddr'}
            <NaddrCard ref={seg.ref} />
          {/if}
        {/each}
      </div>
    {/if}
  {/if}
</div>

<ShareDialog open={showShareDialog} text={shareText} on:close={() => (showShareDialog = false)} />

{#if showFavLoginModal}
  <LoginModal
    launching={favLoginLaunching}
    leadText="☆をつけるには"
    on:close={() => (showFavLoginModal = false)}
    on:open-nostr={() => (showFavNostrModal = true)}
  />
{/if}

{#if showFavNostrModal}
  <NostrLoginModal
    launching={favLoginLaunching}
    leadText="☆をつけるには"
    on:close={() => (showFavNostrModal = false)}
    on:launch={(e) => launchFavLogin(e.detail.screen)}
  />
{/if}

<!-- nosli インポート確認ダイアログ -->
<ConfirmDialog
  open={showNosliImportConfirm}
  title="まとめたーでの編集はnosliには反映されません"
  note="インポート後の編集はnosliには同期されず、まとめたー上の別まとめとして公開されます。"
  confirmText="OK"
  cancelText="キャンセル"
  on:confirm={handleNosliImportConfirm}
  on:cancel={handleNosliImportCancel}
/>

<!-- 削除確認ダイアログ -->
{#if showDeleteConfirm}
  <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
  <div
    class="dialog-overlay"
    role="dialog"
    use:dialogFocus
    aria-modal="true"
    aria-label="削除の確認"
    on:click|self={() => {
      if (!deleting) showDeleteConfirm = false;
    }}
    on:keydown={(e) => {
      if (e.key === 'Escape' && !deleting) showDeleteConfirm = false;
    }}
  >
    <div class="dialog-box">
      <p class="dialog-title">このまとめを削除しますか？</p>
      <p class="dialog-note">リレーによっては削除後も残る場合があります。</p>
      {#if deleteError}
        <p class="dialog-error" role="alert">{deleteError}</p>
      {/if}
      <div class="dialog-actions">
        <button
          class="dialog-btn-cancel"
          disabled={deleting}
          on:click={() => (showDeleteConfirm = false)}>キャンセル</button
        >
        <button class="dialog-btn-delete" disabled={deleting} on:click={handleDelete}
          >{deleting ? '削除中…' : '削除する'}</button
        >
      </div>
    </div>
  </div>
{/if}

<!-- JSON モーダル -->
{#if showJson}
  <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
  <div
    class="json-overlay"
    role="dialog"
    use:dialogFocus
    aria-modal="true"
    aria-label="Raw Event JSON"
    on:click|self={() => (showJson = false)}
    on:keydown={(e) => e.key === 'Escape' && (showJson = false)}
  >
    <div class="json-modal">
      <!-- モーダルの外の読み上げは止まるので、コピーの結果はこの中でも知らせる -->
      <span class="sr-only" role="status">{copyStatus}</span>
      <div class="json-header">
        <span>Raw Event JSON</span>
        <div class="json-header-actions">
          <button class="json-copy" on:click={copyJson} aria-label="JSONをコピー">
            {#if copiedJson}
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="3"
                aria-hidden="true"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
              コピーしました
            {:else}
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
              >
                <rect x="9" y="9" width="13" height="13" rx="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
              コピー
            {/if}
          </button>
          <button class="json-close" on:click={() => (showJson = false)} aria-label="閉じる"
            >×</button
          >
        </div>
      </div>
      <!-- 長い JSON をキーボードでもスクロールできるよう、フォーカスを受けられるようにする -->
      <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
      <pre class="json-body" tabindex="0">{jsonText}</pre>
    </div>
  </div>
{/if}

<style>
  .wrap {
    max-width: 720px;
    margin: 0 auto;
    padding: 20px 20px 64px;
  }

  .nav-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 16px;
    flex-wrap: wrap;
  }

  .back-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 700;
    color: var(--accent-text);
    background: var(--surface);
    border: 1.5px solid var(--accent-mid);
    border-radius: var(--radius-btn);
    padding: 8px 16px;
    cursor: pointer;
    font-family: var(--font-ui);
    text-decoration: none;
    transition: background 0.12s;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .back-btn:hover {
    background: var(--accent-pale);
  }

  .mgmt-btns {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .mgmt-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 8px 14px;
    border-radius: var(--radius-btn);
    font-size: 13px;
    font-weight: 700;
    font-family: var(--font-ui);
    white-space: nowrap;
    text-decoration: none;
    cursor: pointer;
    transition:
      background 0.12s,
      border-color 0.12s;
  }

  .mgmt-btn-edit {
    background: var(--accent);
    color: var(--on-accent);
    border: 1.5px solid transparent;
  }

  .mgmt-btn-edit:hover {
    background: var(--accent-dark);
  }

  .mgmt-btn-delete {
    background: var(--surface);
    color: var(--danger);
    border: 1.5px solid var(--danger-border);
  }

  .mgmt-btn-delete:hover {
    background: var(--danger-pale);
    border-color: var(--danger);
  }

  .edit-menu-wrap {
    position: relative;
  }

  .mgmt-btn-nosli-edit {
    background: var(--accent);
    color: var(--on-accent);
    border: 1.5px solid transparent;
  }

  .mgmt-btn-nosli-edit:hover {
    background: var(--accent-dark);
  }

  .edit-dropdown {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    background: var(--surface);
    border: 1.5px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow-popover);
    min-width: 160px;
    z-index: 100;
    overflow: hidden;
    padding: 4px;
  }

  .edit-dropdown-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 9px 12px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink);
    font-family: var(--font-ui);
    border-radius: 8px;
    text-decoration: none;
    transition: background 0.1s;
    white-space: nowrap;
    background: transparent;
    border: none;
    width: 100%;
    text-align: left;
    cursor: pointer;
  }

  .edit-dropdown-item:hover {
    background: var(--accent-pale);
    color: var(--accent-text);
  }

  .state {
    text-align: center;
    padding: 48px 0;
  }

  .state-icon {
    font-size: 40px;
    margin-bottom: 12px;
  }

  .state-text {
    font-size: 14px;
    color: var(--ink3);
    font-family: var(--font-ui);
  }

  /* ===== 詳細ヘッダー ===== */
  .detail-header {
    background: var(--surface);
    /* 読むだけの面。フラットにする。 */
    border: none;
    border-radius: var(--radius-card);
    padding: 22px 24px;
    margin-bottom: 20px;
  }

  /* app.css の太字対策 transform で .detail-title と後続の作者名がそれぞれ重なりの層を作るため、
     z-index で一段上げて長文記事のチップスが作者名の下に潜らないようにする。 */
  .detail-title {
    position: relative;
    z-index: 1;
    font-family: var(--font-ui);
    font-size: 20px;
    font-weight: 800;
    color: var(--ink);
    line-height: 1.4;
    margin: 0 0 7px;
  }

  /* 長文記事ラベル。チップスは .detail-title 基準で配置し、狭い画面でもはみ出さない。 */
  .kind-label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: 6px;
    vertical-align: baseline;
    font-size: 12px;
    font-weight: 700;
    color: var(--ink3);
    white-space: nowrap;
  }

  .kind-help-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    padding: 0;
    border: 1.5px solid var(--ink3);
    border-radius: var(--radius-btn);
    background: none;
    color: var(--ink3);
    font-family: var(--font-ui);
    font-size: 10px;
    font-weight: 800;
    line-height: 1;
    cursor: help;
  }

  .kind-tip {
    display: none;
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 50;
    max-width: min(340px, 100%);
    padding: 10px 12px;
    background: var(--surface);
    border: 1.5px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow-popover);
    font-family: var(--font-body);
    font-size: 12px;
    font-weight: 400;
    line-height: 1.7;
    color: var(--ink2);
    white-space: normal;
  }

  .kind-help:hover .kind-tip,
  .kind-help.is-open .kind-tip,
  .kind-help-btn:focus-visible + .kind-tip {
    display: block;
  }

  .kind-tip-lead,
  .kind-tip-item {
    display: block;
  }

  .kind-tip-item {
    padding-left: 1em;
    text-indent: -1em;
  }

  .kind-tip-item::before {
    content: '・';
  }

  .detail-count {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    font-weight: 700;
    color: var(--ink3);
    font-family: var(--font-ui);
    margin-bottom: 16px;
  }

  .detail-count svg {
    flex-shrink: 0;
  }

  .detail-count b {
    font-size: 14px;
    margin-right: 1px;
  }

  /* 説明はまとめの地の文なので、囲みを外してテキストだけにする。 */
  .detail-desc {
    font-size: 16px;
    color: var(--ink2);
    line-height: 1.85;
    margin-bottom: 18px;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .detail-meta {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .detail-author-link {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    overflow: hidden;
    text-decoration: none;
    border-radius: 8px;
    padding: 2px 4px;
    margin: -2px -4px;
    transition: background 0.12s;
  }

  .detail-author-link:hover {
    background: var(--accent-pale);
  }

  .detail-avatar {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: var(--font-ui);
    font-size: 14px;
    font-weight: 700;
    flex-shrink: 0;
    overflow: hidden;
  }

  .detail-avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    border-radius: 50%;
  }

  .detail-author-text {
    min-width: 0;
    overflow: hidden;
  }

  .detail-author-name {
    font-size: 13px;
    font-weight: 700;
    color: var(--ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .detail-author-pub {
    font-size: 11px;
    color: var(--ink3);
    font-family: monospace;
  }

  .detail-dates {
    margin-left: auto;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 3px;
  }

  .detail-date-row {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--ink3);
  }

  .detail-date-label {
    font-size: 11px;
    font-weight: 400;
    color: var(--ink3);
  }

  .detail-stats {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-top: 14px;
    padding-top: 14px;
    border-top: 1px solid var(--border);
    flex-wrap: wrap;
  }

  .fav-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 34px;
    padding: 0 12px;
    border-radius: var(--radius-btn);
    cursor: pointer;
    background: var(--accent-pale);
    border: 1.5px solid var(--accent);
    color: var(--accent-text);
    font-family: var(--font-ui);
    font-size: 14px;
    font-weight: 700;
    flex-shrink: 0;
    transition:
      background 0.12s,
      transform 0.12s;
  }

  .fav-btn:disabled {
    cursor: default;
  }

  .fav-btn:not(:disabled):hover {
    background: var(--accent-mid);
    transform: translateY(-1px);
  }

  .fav-star {
    stroke: var(--accent);
    fill: none;
    transition: fill 0.12s;
  }

  .fav-btn.is-faved .fav-star {
    fill: var(--accent);
  }

  .stat-share-row {
    display: flex;
    gap: 6px;
    align-items: center;
    margin-left: auto;
  }

  /* 削除確認ダイアログ */
  .dialog-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 200;
    padding: 16px;
  }

  .dialog-box {
    background: var(--surface);
    border-radius: 18px;
    padding: 28px 24px 20px;
    max-width: 360px;
    width: 100%;
    box-shadow: var(--shadow-dialog-sm);
  }

  .dialog-title {
    font-family: var(--font-ui);
    font-size: 17px;
    font-weight: 800;
    color: var(--ink);
    margin: 0 0 8px;
  }

  .dialog-note {
    font-size: 13px;
    color: var(--ink3);
    margin: 0 0 16px;
  }

  .dialog-error {
    font-size: 13px;
    color: var(--danger);
    background: var(--danger-pale);
    border: 1px solid var(--danger-border);
    border-radius: 8px;
    padding: 8px 12px;
    margin-bottom: 12px;
  }

  .dialog-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .dialog-btn-cancel {
    padding: 9px 18px;
    border: 1.5px solid var(--border2);
    border-radius: var(--radius-btn);
    background: var(--surface);
    color: var(--ink2);
    font-size: 14px;
    font-weight: 600;
    font-family: var(--font-ui);
    cursor: pointer;
    transition: border-color 0.12s;
  }

  .dialog-btn-cancel:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .dialog-btn-cancel:not(:disabled):hover {
    border-color: var(--ink2);
  }

  .dialog-btn-delete {
    padding: 9px 18px;
    border: none;
    border-radius: var(--radius-btn);
    background: #dc2626;
    color: #fff;
    font-size: 14px;
    font-weight: 700;
    font-family: var(--font-ui);
    cursor: pointer;
    transition: background 0.12s;
  }

  .dialog-btn-delete:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .dialog-btn-delete:not(:disabled):hover {
    background: #b91c1c;
  }

  /* Nos ボタン: Mochiy Pop One・横長・オレンジ */
  .nos-btn {
    background: var(--accent);
    color: var(--on-accent);
    border: none;
    border-radius: var(--radius-btn);
    height: 34px;
    padding: 0 14px;
    cursor: pointer;
    transition:
      background 0.12s,
      transform 0.12s,
      box-shadow 0.12s;
    display: inline-flex;
    align-items: center;
  }

  .nos-btn:hover {
    background: var(--accent-dark);
    transform: translateY(-1px);
    box-shadow: var(--shadow-btn);
  }

  .nos-label {
    font-family: 'Mochiy Pop One', sans-serif;
    font-size: 13px;
  }

  /* 共通シェアボタン */
  .share-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    border-radius: var(--radius-btn);
    cursor: pointer;
    border: none;
    background: var(--accent);
    color: var(--on-accent);
    transition:
      background 0.12s,
      transform 0.12s,
      box-shadow 0.12s;
    flex-shrink: 0;
  }

  .share-btn:hover {
    background: var(--accent-dark);
    transform: translateY(-1px);
    box-shadow: var(--shadow-btn);
  }

  /* ⋮ ドロップダウン */
  .menu-wrap {
    position: relative;
  }

  .menu-dropdown {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    background: var(--surface);
    border: 1.5px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow-popover);
    padding: 4px;
    min-width: 172px;
    z-index: 50;
  }

  .menu-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 12px;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 500;
    color: var(--ink2);
    cursor: pointer;
    background: none;
    border: none;
    font-family: var(--font-ui);
    text-align: left;
    transition: background 0.1s;
    white-space: nowrap;
  }

  .menu-item:hover {
    background: var(--bg);
  }

  .menu-divider {
    height: 1px;
    background: var(--border);
    margin: 4px 0;
  }

  /* ===== マークダウン記事 ===== */
  .md-body {
    font-size: 16px;
    line-height: 1.85;
    color: var(--ink2);
    word-break: break-word;
  }

  :global(.md-body h1),
  :global(.md-body h2),
  :global(.md-body h3),
  :global(.md-body h4) {
    font-family: var(--font-ui);
    font-weight: 800;
    color: var(--ink);
    margin: 1.4em 0 0.5em;
    line-height: 1.4;
  }

  :global(.md-body h1) {
    font-size: 22px;
  }
  :global(.md-body h2) {
    font-size: 19px;
    border-left: 4px solid var(--accent);
    padding-left: 12px;
  }
  :global(.md-body h3) {
    font-size: 17px;
  }

  :global(.md-body p) {
    margin: 0.8em 0;
  }

  :global(.md-body strong) {
    font-weight: 700;
    color: var(--ink);
  }

  :global(.md-body em) {
    font-style: italic;
  }

  :global(.md-body a) {
    color: var(--accent-text);
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
    word-break: break-all;
  }

  :global(.md-body blockquote) {
    margin: 12px 0;
    padding: 10px 16px;
    background: var(--accent-pale);
    border-left: 3px solid var(--accent);
    border-radius: 4px;
    color: var(--ink2);
    font-size: 14px;
  }

  :global(.md-body pre) {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 14px 16px;
    overflow-x: auto;
    font-size: 13px;
    line-height: 1.6;
    margin: 12px 0;
  }

  :global(.md-body code) {
    font-family: monospace;
    font-size: 0.9em;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 1px 5px;
  }

  :global(.md-body pre code) {
    background: none;
    border: none;
    padding: 0;
    font-size: inherit;
  }

  :global(.md-body ul),
  :global(.md-body ol) {
    padding-left: 1.5em;
    margin: 0.6em 0;
  }

  :global(.md-body li) {
    margin: 0.25em 0;
  }

  :global(.md-body hr) {
    border: none;
    border-top: 1px solid var(--border);
    margin: 24px 0;
  }

  :global(.md-body img) {
    max-width: 100%;
    border-radius: 8px;
    margin: 8px 0;
  }

  /* ===== ブロック ===== */
  .block-heading {
    font-family: var(--font-ui);
    font-size: 19px;
    font-weight: 800;
    color: var(--ink);
    line-height: 1.4;
    margin: 24px 0 14px;
    padding: 6px 0 10px;
    border-bottom: 3px solid var(--accent);
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .block-heading::before {
    content: '';
    width: 10px;
    height: 10px;
    background: var(--accent);
    border-radius: 50%;
    flex-shrink: 0;
  }

  .block-comment {
    padding: 12px 16px;
    background: var(--accent-mid);
    font-size: 16px;
    color: var(--ink2);
    line-height: 1.85;
    margin: 16px 4px 14px 4px;
    white-space: pre-wrap;
    word-break: break-word;
    box-shadow: var(--shadow-comment);
  }

  .block-comment-md {
    white-space: normal;
  }

  :global(.block-comment-md p) {
    margin: 0.4em 0;
  }

  :global(.block-comment-md p:first-child) {
    margin-top: 0;
  }

  :global(.block-comment-md p:last-child) {
    margin-bottom: 0;
  }

  :global(.block-comment-md strong) {
    font-weight: 700;
    color: var(--ink);
  }

  :global(.block-comment-md em) {
    font-style: italic;
  }

  :global(.block-comment-md a) {
    color: var(--accent-text);
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
    word-break: break-all;
  }

  :global(.block-comment-md code) {
    font-family: monospace;
    font-size: 0.9em;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 1px 5px;
  }

  :global(.block-comment-md ul),
  :global(.block-comment-md ol) {
    padding-left: 1.5em;
    margin: 0.4em 0;
  }

  :global(.block-comment-md h1),
  :global(.block-comment-md h2),
  :global(.block-comment-md h3),
  :global(.block-comment-md h4) {
    font-family: var(--font-ui);
    line-height: 1.4;
    margin: 0.6em 0 0.3em;
  }

  :global(.block-comment-md h1) {
    font-size: 17px;
    font-weight: 800;
    color: var(--ink);
  }
  :global(.block-comment-md h2) {
    font-size: 16px;
    font-weight: 800;
    color: var(--ink);
  }
  :global(.block-comment-md h3) {
    font-size: 16px;
    font-weight: 700;
    color: var(--ink);
  }
  :global(.block-comment-md h4) {
    font-size: 16px;
    font-weight: 700;
    color: var(--ink2);
  }

  .block-mention {
    display: block;
    padding: 10px 16px;
    background: var(--surface);
    border: 1.5px solid var(--border);
    border-radius: 10px;
    font-size: 16px;
    font-weight: 600;
    color: var(--accent-text);
    text-decoration: none;
    margin-bottom: 12px;
    transition: background 0.12s;
  }

  .block-mention:hover {
    background: var(--accent-pale);
    text-decoration: underline;
  }

  .block-paragraph {
    font-size: 16px;
    color: var(--ink2);
    line-height: 1.85;
    margin-bottom: 12px;
    white-space: pre-wrap;
    word-break: break-word;
  }

  /* ===== JSON モーダル ===== */
  .json-overlay {
    position: fixed;
    inset: 0;
    background: rgba(28, 25, 23, 0.6);
    z-index: 9999;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px 16px;
  }

  .json-modal {
    background: var(--surface);
    border-radius: 16px;
    width: 100%;
    max-width: 640px;
    max-height: 80vh;
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-modal);
  }

  .json-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 18px;
    border-bottom: 1px solid var(--border);
    font-family: var(--font-ui);
    font-size: 13px;
    font-weight: 700;
    color: var(--ink);
    flex-shrink: 0;
  }

  .json-header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .json-copy {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    border-radius: var(--radius-btn);
    border: 1.5px solid var(--border2);
    background: var(--surface);
    color: var(--ink2);
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition:
      background 0.1s,
      border-color 0.1s;
    white-space: nowrap;
  }

  .json-copy:hover {
    background: var(--accent-pale);
    border-color: var(--accent);
    color: var(--accent-text);
  }

  .json-close {
    width: 28px;
    height: 28px;
    border-radius: var(--radius-btn);
    border: none;
    background: var(--bg);
    color: var(--ink2);
    font-size: 16px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    line-height: 1;
    transition: background 0.1s;
  }

  .json-close:hover {
    background: var(--accent-mid);
    color: var(--accent-text);
  }

  .json-body {
    font-family: monospace;
    font-size: 12px;
    line-height: 1.6;
    color: var(--ink2);
    padding: 16px 18px;
    overflow-y: auto;
    white-space: pre;
    word-break: break-all;
  }
</style>
