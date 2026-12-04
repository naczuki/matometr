<script lang="ts">
  import { menuKeys } from '$lib/actions/menuKeys';
  import { onMount, onDestroy, tick } from 'svelte';
  import { nip19 } from 'nostr-tools';
  import { base } from '$app/paths';
  import { pushState, replaceState } from '$app/navigation';
  import { page } from '$app/stores';
  import type { Note } from '$lib/types';
  import {
    fetchNoteWithHintFallback,
    fetchHasDeletion,
    fetchRepostedNote
  } from '$lib/services/NostrClient';
  import { profiles, requestProfile } from '$lib/stores/profiles';
  import { formatAbsoluteTime } from '$lib/utils/time';
  import {
    parseNostrRefs,
    extractImages,
    resolveTagRefs,
    buildEmojiMap
  } from '$lib/utils/nostrContent';
  import {
    shortNpubFromPubkey,
    resolveRepostTarget,
    isKind1Comment,
    contentWarningReason
  } from '$lib/utils/nostr';
  import { openReactions, type ReactionHandle } from '$lib/services/reactions';
  import { groupReactions } from '$lib/utils/reaction';
  import { openClients } from '$lib/stores/clientSettings';
  import { fillOpenUrl, isNostrUri, type EventIds } from '$lib/utils/clientLinks';
  import QuotedNote from '$lib/components/QuotedNote.svelte';
  import Avatar from '$lib/components/Avatar.svelte';

  export let nevent: string;
  export let num: number = 0;
  export let total: number = 0;
  // まとめ内の親ポスト（NIP-10 で解決済み）。null ならルート扱い。
  export let replyTo: { parentId: string; parentPubkey: string } | null = null;
  // スクロール先アンカー用のイベント id（まとめ詳細から渡す）。
  export let anchorId: string = '';
  // 直上が親または兄弟リプのとき 1 段インデントする（まとめ詳細から渡す）。
  export let indent: boolean = false;
  // ノート取得完了時に親（MatomePage）へ生イベントを通知するコールバック。
  // NIP-10 返信解決に使用するため、リポスト解決前の生イベントを渡す。
  export let noteFetched: ((note: Note) => void) | undefined = undefined;

  let note: Note | null = null;
  let loadError = false;
  // 取得できなかった投稿に、作者本人の削除要求（kind:5）が見つかったか。
  let deleted = false;
  let fetchedFrom = '';
  // 渡された nevent がリポストだったときの、リポストした人の pubkey。
  let repostedBy: string | null = null;

  let menuOpen = false;
  let menuX = 0;
  let menuY = 0;
  let menuEl: HTMLDivElement | null = null;
  let copyToast = false;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let removeDocListener: (() => void) | null = null;

  let repostSub: { unsubscribe(): void } | null = null;
  let deletionSub: { unsubscribe(): void } | null = null;
  let destroyed = false;

  // リアクション/リポスト（タップ展開・lumilumi 式。開くまで購読しない）
  // 購読は対象 id 単位の共有マネージャ（openReactions）に集約する。重複排除・
  // キャッシュ保持はマネージャ側で行うので、ここでは届いた配列を kind で振り分けるだけ。
  let reactionsOpen = false;
  let reactionHandle: ReactionHandle | null = null;
  let reactionEvents: Note[] = [];
  let repostEvents: Note[] = [];
  // 履歴を取り切るまで true（EOSE 完了で false）。「読み込み中…」表示に使う。
  let reactionLoading = false;
  // 一度でも履歴を取り切ったか（EOSE 到達）。取得後は 0 件でもカウントに 0 を出す。
  let reactionComplete = false;

  // 可視性（IntersectionObserver で更新）。タップ展開は可視中に起きるので初期値 true。
  let cardEl: HTMLElement | undefined;
  let cardVisible = true;
  // 開いている間だけ、可視性の変化を共有マネージャへ伝える（取得継続/一時停止の切替）。
  $: reactionHandle?.setVisible(cardVisible);

  $: reactionGroups = groupReactions(reactionEvents);

  // カウント表示: 取得完了後は 0 件でも 0 を出す。未取得・読み込み中は件数があるときだけ。
  $: reactionCountText =
    reactionComplete || reactionEvents.length > 0 ? String(reactionEvents.length) : '';
  $: repostCountText =
    reactionComplete || repostEvents.length > 0 ? String(repostEvents.length) : '';

  // 一覧を開いて中身がまだないときだけ、状態を読み上げる。
  $: reactionStatusText = !reactionsOpen
    ? ''
    : reactionEvents.length > 0 || repostEvents.length > 0
      ? ''
      : reactionLoading
        ? '読み込み中…'
        : 'まだリアクション・リポストはありません';

  // ボタンの見た目は数字だけなので、読み上げ用に何の数かを添える。
  $: reactionTriggerLabel =
    reactionCountText || repostCountText
      ? `リアクション ${reactionCountText || 0}、リポスト ${repostCountText || 0}`
      : 'リアクション・リポスト';

  function startReactions(): void {
    if (reactionHandle || !note) return;
    reactionLoading = true;
    reactionHandle = openReactions(note.id, (events, info) => {
      if (destroyed) return;
      const reacts: Note[] = [];
      const reposts: Note[] = [];
      for (const ev of events) {
        if (ev.kind === 7) reacts.push(ev);
        else reposts.push(ev);
        requestProfile(ev.pubkey);
      }
      reactionEvents = reacts;
      repostEvents = reposts;
      // EOSE で履歴を取り切ったら読み込み表示を畳む（タイムアウト不要）。
      reactionLoading = !info.complete;
      reactionComplete = info.complete;
    });
    reactionHandle.setVisible(cardVisible);
  }

  function stopReactions(): void {
    reactionHandle?.close();
    reactionHandle = null;
  }

  function toggleReactions(): void {
    reactionsOpen = !reactionsOpen;
    if (reactionsOpen) startReactions();
    else stopReactions();
  }

  function handleFetchedNote(n: Note, relay: string): void {
    if (resolveRepostTarget(n)) {
      // リポストは元の投稿を表示し、上に「○○がリポスト」を添える。
      repostedBy = n.pubkey;
      requestProfile(n.pubkey);
      repostSub = fetchRepostedNote(n).subscribe({
        next: ({ note: original, relay: r }) => {
          if (destroyed) return;
          note = original;
          fetchedFrom = r;
          requestProfile(original.pubkey);
        },
        error: () => {
          if (!destroyed) loadError = true;
        },
        complete: () => {
          if (!destroyed && !note) loadError = true;
        }
      });
      return;
    }
    if (n.kind === 1111 && !isKind1Comment(n)) {
      loadError = true;
      return;
    }
    note = n;
    fetchedFrom = relay;
    requestProfile(n.pubkey);
  }

  onMount(() => {
    const str = nevent.replace('nostr:', '');
    let eventId: string;
    let hintRelays: string[] | undefined;
    let author: string | undefined;
    try {
      const decoded = nip19.decode(str);
      if (decoded.type === 'nevent') {
        eventId = decoded.data.id;
        hintRelays = decoded.data.relays;
        author = decoded.data.author;
      } else if (decoded.type === 'note') eventId = decoded.data;
      else {
        loadError = true;
        return;
      }
    } catch {
      loadError = true;
      return;
    }

    // 既定リレー → リレーヒントの順に探す。どこにも無ければ、作者本人の削除要求が
    // あるかで「削除された」か「取得できなかった」かを出し分ける（作者不明なら後者）。
    let found = false;
    const sub = fetchNoteWithHintFallback(eventId, hintRelays).subscribe({
      next: ({ note: n, relay }) => {
        found = true;
        noteFetched?.(n); // 生イベントを親に通知（NIP-10 解決用）
        handleFetchedNote(n, relay);
      },
      error: () => {
        loadError = true;
      },
      complete: () => {
        if (found || destroyed) return;
        if (!author) {
          loadError = true;
          return;
        }
        deletionSub = fetchHasDeletion(eventId, author, hintRelays).subscribe((has) => {
          deleted = has;
          loadError = true;
        });
      }
    });

    // 可視性監視（リアクション欄の画面外停止/復帰のトリガー）
    let io: IntersectionObserver | null = null;
    if (cardEl && typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (obsEntries) => {
          cardVisible = obsEntries[0]?.isIntersecting ?? true;
        },
        { rootMargin: '100px' }
      );
      io.observe(cardEl);
    }

    return () => {
      destroyed = true;
      sub.unsubscribe();
      repostSub?.unsubscribe();
      deletionSub?.unsubscribe();
      stopReactions();
      io?.disconnect();
    };
  });

  $: repostedByProfile = repostedBy ? $profiles.get(repostedBy) : undefined;
  $: repostedByName = repostedBy
    ? (repostedByProfile?.displayName ?? repostedByProfile?.name ?? shortNpubFromPubkey(repostedBy))
    : '';

  $: profile = note ? $profiles.get(note.pubkey) : undefined;
  $: authorName = profile?.displayName ?? profile?.name ?? shortNpubFromPubkey(note?.pubkey ?? '');
  $: picture = profile?.picture ?? null;

  // 返信先（親）の表示名。displayName → name → npub 短縮にフォールバック。
  $: if (replyTo) requestProfile(replyTo.parentPubkey);
  $: replyToName = replyTo
    ? (() => {
        const p = $profiles.get(replyTo.parentPubkey);
        return p?.displayName ?? p?.name ?? shortNpubFromPubkey(replyTo.parentPubkey);
      })()
    : '';

  function scrollToParent(): void {
    if (!replyTo) return;
    const target = document.getElementById('note-' + replyTo.parentId);
    if (!target) return;
    // 「戻る」の着地先となる現在のエントリにジャンプ元の位置を刻んでから、
    // ジャンプ先のエントリを積む。生の history API は SvelteKit のルーター状態を
    // 壊すため、$app/navigation の浅いルーティングを使う。
    replaceState('', { ...$page.state, matomeJump: true, scrollY: window.scrollY });
    pushState('', {});
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function truncateName(name: string, max = 30): string {
    return name.length > max ? name.slice(0, max) + '…' : name;
  }

  $: emojiMap = note ? buildEmojiMap(note.tags) : new Map<string, string>();

  $: parsedContent = note
    ? extractImages(resolveTagRefs(note.content, note.tags))
    : { text: '', urls: [], videoUrls: [] };
  $: segments = parseNostrRefs(parsedContent.text, emojiMap, note?.tags ?? []);

  type ImetaInfo = { poster?: string; w?: number; h?: number; alt?: string };

  $: imetaMap = (() => {
    const map = new Map<string, ImetaInfo>();
    if (!note) return map;
    for (const tag of note.tags) {
      if (tag[0] !== 'imeta') continue;
      let url = '';
      const info: ImetaInfo = {};
      for (let i = 1; i < tag.length; i++) {
        const sp = tag[i].indexOf(' ');
        if (sp === -1) continue;
        const key = tag[i].slice(0, sp);
        const val = tag[i].slice(sp + 1);
        if (key === 'url') url = val;
        if (key === 'image' && val) info.poster = val;
        // NIP-92 の画像の説明（投稿したクライアントが付けていれば）。
        if (key === 'alt' && val.trim()) info.alt = val.trim();
        if (key === 'dim') {
          const [wStr, hStr] = val.split('x');
          const w = parseInt(wStr ?? '', 10);
          const h = parseInt(hStr ?? '', 10);
          if (!isNaN(w) && !isNaN(h) && w > 0 && h > 0) {
            info.w = w;
            info.h = h;
          }
        }
      }
      if (url) map.set(url, info);
    }
    return map;
  })();

  // メンション対象のプロフィールをリクエスト
  $: for (const seg of segments) {
    if (seg.type === 'mention') requestProfile(seg.pubkey);
  }

  $: cwReason = note ? contentWarningReason(note.tags) : null;
  $: hasCw = cwReason !== null;
  let cwRevealed = false;
  let cwShowBtn: HTMLButtonElement | undefined;
  let cwHideBtn: HTMLButtonElement | undefined;

  // 表示／隠すを切り替えたら、押したボタンが消えるので、入れ替わりのボタンへフォーカスを移す。
  async function setCwRevealed(v: boolean): Promise<void> {
    cwRevealed = v;
    await tick();
    (v ? cwHideBtn : cwShowBtn)?.focus();
  }

  let failedImages: Set<string> = new Set();
  let failedVideos: Set<string> = new Set();
  let failedEmojis: Set<string> = new Set();

  function onImgError(url: string): void {
    failedImages = new Set([...failedImages, url]);
  }

  function onVideoError(url: string): void {
    failedVideos = new Set([...failedVideos, url]);
  }

  function onEmojiError(shortcode: string): void {
    failedEmojis = new Set([...failedEmojis, shortcode]);
  }

  function shortenNaddr(naddr: string): string {
    return naddr.slice(0, 12) + '…' + naddr.slice(-4);
  }

  $: menuNevent = (() => {
    if (!note) return '';
    try {
      return nip19.neventEncode({ id: note.id, relays: fetchedFrom ? [fetchedFrom] : [] });
    } catch {
      return '';
    }
  })();

  // 「○○で開く」の URL に埋める ID（設定画面のプレースホルダ {nevent} / {note} / {id}）
  $: menuIds = ((): EventIds | null => {
    if (!note || !menuNevent) return null;
    try {
      return { nevent: menuNevent, note: nip19.noteEncode(note.id), id: note.id };
    } catch {
      return null;
    }
  })();

  let timeBtn: HTMLElement;

  // メニューを閉じる。キーボードで操作していたときは、開いた日時ボタンにフォーカスを戻す。
  function closeMenu(returnFocus: boolean): void {
    if (!menuOpen) return;
    menuOpen = false;
    removeDocListener?.();
    removeDocListener = null;
    if (returnFocus) timeBtn?.focus();
  }

  function openMenu(e: Event, viaKeyboard = false): void {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    // 幅はクライアント名の長さで変わるので、描画後に実際の幅を測ってボタンの右端にそろえる
    const MENU_W = 175;
    menuX = Math.max(8, rect.right - MENU_W);
    menuY = rect.bottom + 6;
    menuOpen = true;
    const handler = (): void => {
      menuOpen = false;
      removeDocListener = null;
    };
    document.addEventListener('click', handler, { once: true });
    removeDocListener = () => document.removeEventListener('click', handler);
    void tick().then(() => {
      if (menuEl) menuX = Math.max(8, rect.right - menuEl.offsetWidth);
      if (viaKeyboard) menuEl?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    });
  }

  async function copyNevent(): Promise<void> {
    if (!menuNevent) return;
    closeMenu(true);
    try {
      await navigator.clipboard.writeText(menuNevent);
      copyToast = true;
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        copyToast = false;
      }, 2000);
    } catch {
      /* clipboard API 利用不可 */
    }
  }

  function seekToThumbnail(e: Event, poster: string | undefined): void {
    if (!poster) (e.currentTarget as HTMLVideoElement).currentTime = 0.1;
  }

  onDestroy(() => {
    removeDocListener?.();
    if (toastTimer) clearTimeout(toastTimer);
  });
</script>

<article
  class="note-card"
  aria-label={total > 0 ? `投稿 ${num} / ${total}` : undefined}
  class:indented={indent}
  id={anchorId ? 'note-' + anchorId : undefined}
  bind:this={cardEl}
>
  {#if total > 0}<span class="note-num" aria-hidden="true">{num} / {total}</span>{/if}

  {#if replyTo}
    <div class="reply-row">
      <button
        type="button"
        class="reply-link"
        title="返信先へ移動"
        aria-label="@{replyToName} への返信（返信先へ移動）"
        on:click|stopPropagation={scrollToParent}
      >
        @{replyToName}
      </button>
    </div>
  {/if}

  {#if repostedBy}
    <div class="repost-row">
      <svg
        class="repost-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <polyline points="17 1 21 5 17 9" />
        <path d="M3 11V9a4 4 0 0 1 4-4h14" />
        <polyline points="7 23 3 19 7 15" />
        <path d="M21 13v2a4 4 0 0 1-4 4H3" />
      </svg>
      <a class="repost-link" href="{base}/{nip19.npubEncode(repostedBy)}"
        >{truncateName(repostedByName)}</a
      ><span class="repost-text">がリポスト</span>
    </div>
  {/if}

  {#if loadError}
    <div class="load-error">
      {deleted ? '削除された投稿です' : 'この投稿は取得できませんでした'}
    </div>
  {:else if !note}
    <div class="load-placeholder">取得中…</div>
  {:else}
    <div class="note-header">
      <a href="{base}/{nip19.npubEncode(note.pubkey)}" class="note-author-link">
        <Avatar pubkey={note.pubkey} {picture} name={authorName} size={36} />
        <div class="note-meta">
          <div class="note-name">{authorName}</div>
          <div class="note-pub">{shortNpubFromPubkey(note.pubkey)}</div>
        </div>
      </a>
      <!-- キーボード（Enter/Space）で開いたとき（detail が 0）は最初の項目へフォーカスを移す。 -->
      <button
        type="button"
        class="note-time"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label="{formatAbsoluteTime(note.createdAt)} の投稿メニュー"
        bind:this={timeBtn}
        on:click={(e) => openMenu(e, e.detail === 0)}
        on:keydown={(e) => {
          if (e.key === 'Escape') closeMenu(true);
        }}
      >
        {formatAbsoluteTime(note.createdAt)}<svg
          class="note-time-chevron"
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg
        >
      </button>
    </div>
    <div class="cw-wrap">
      <!-- 隠している間は、読み上げ・Tab 移動でも中身に届かないようにする（inert）。 -->
      <div class="note-body" class:cw-blurred={hasCw && !cwRevealed} inert={hasCw && !cwRevealed}>
        <div class="note-content">
          {#each segments as segment}
            {#if segment.type === 'text'}
              <span class="text-seg">{segment.content}</span>
            {:else if segment.type === 'mention'}
              {@const mp = $profiles.get(segment.pubkey)}
              <a class="mention-link" href="{base}/{nip19.npubEncode(segment.pubkey)}"
                >@{truncateName(
                  mp?.displayName ?? mp?.name ?? shortNpubFromPubkey(segment.pubkey)
                )}</a
              >
            {:else if segment.type === 'quote'}
              <QuotedNote eventId={segment.eventId} relays={segment.relays} />
            {:else if segment.type === 'naddr'}
              <a class="naddr-link" href="{base}/{segment.naddr}"
                >nostr:{shortenNaddr(segment.naddr)}</a
              >
            {:else if segment.type === 'url'}
              <a class="url-link" href={segment.url} target="_blank" rel="noopener noreferrer"
                >{segment.url}</a
              >
            {:else if segment.type === 'emoji'}
              {#if failedEmojis.has(segment.shortcode)}
                :{segment.shortcode}:
              {:else}
                <img
                  src={segment.url}
                  alt=":{segment.shortcode}:"
                  class="emoji-img"
                  loading="lazy"
                  on:error={() => onEmojiError(segment.shortcode)}
                />
              {/if}
            {/if}
          {/each}
        </div>
        {#if parsedContent.videoUrls.length > 0}
          <div class="note-videos">
            {#each parsedContent.videoUrls as url}
              {#if failedVideos.has(url)}
                <div class="img-error">
                  <span>🎬 動画を読み込めませんでした</span>
                  <a href={url} target="_blank" rel="noopener noreferrer">{url}</a>
                </div>
              {:else}
                {@const imeta = imetaMap.get(url)}
                <div class="media-wrap video-wrap">
                  <!-- svelte-ignore a11y-media-has-caption -->
                  <video
                    src={url}
                    controls
                    preload="metadata"
                    playsinline
                    poster={imeta?.poster}
                    class="note-video"
                    style={imeta?.w && imeta?.h ? `aspect-ratio: ${imeta.w}/${imeta.h}` : ''}
                    on:loadedmetadata={(e) => seekToThumbnail(e, imeta?.poster)}
                    on:error={() => onVideoError(url)}
                  ></video>
                </div>
              {/if}
            {/each}
          </div>
        {/if}
        {#if parsedContent.urls.length > 0}
          <div class="note-images" class:multi={parsedContent.urls.length > 1}>
            {#each parsedContent.urls as url}
              {#if failedImages.has(url)}
                <div class="img-error">
                  <span>🖼 画像を読み込めませんでした</span>
                  <a href={url} target="_blank" rel="noopener noreferrer">{url}</a>
                </div>
              {:else}
                {@const imgAlt = imetaMap.get(url)?.alt}
                <div class="media-wrap">
                  <!-- 画像だけのリンクなので、リンク先（画像を開く）を名前にする。
                       投稿に画像の説明があれば添える。 -->
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="img-link"
                    aria-label={imgAlt ? `画像を開く：${imgAlt}` : '画像を開く'}
                  >
                    <img
                      src={url}
                      alt=""
                      class="note-img"
                      loading="lazy"
                      on:error={() => onImgError(url)}
                    />
                  </a>
                </div>
              {/if}
            {/each}
          </div>
        {/if}
      </div>

      {#if hasCw && !cwRevealed}
        <button
          type="button"
          class="cw-overlay"
          bind:this={cwShowBtn}
          on:click={() => setCwRevealed(true)}
        >
          <span class="cw-pill">
            <span class="cw-pill-text"
              ><span aria-hidden="true">⚠️</span><span class="sr-only">注意：</span>{cwReason
                ? ' ' + cwReason
                : ''}</span
            >
          </span>
          <span class="cw-hint">タップして表示</span>
        </button>
      {/if}
    </div>

    {#if hasCw && cwRevealed}
      <div class="cw-hide-wrap">
        <button class="cw-hide-btn" bind:this={cwHideBtn} on:click={() => setCwRevealed(false)}
          >隠す</button
        >
      </div>
    {/if}

    <!-- 一覧を開いたときの「読み込み中…」「まだ…ありません」を読み上げる。
         枠は常に置き、見た目の同じ文言は読み上げから外して二重にしない。 -->
    <span class="sr-only" role="status">{reactionStatusText}</span>
    <div class="reaction-bar">
      <button
        type="button"
        class="reaction-trigger"
        class:open={reactionsOpen}
        aria-expanded={reactionsOpen}
        aria-label={reactionTriggerLabel}
        title="リアクション・リポストを表示"
        on:click|stopPropagation={toggleReactions}
      >
        <span class="rt-item" title="リアクション">
          <svg
            class="rt-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path
              d="M12 3.5l2.6 5.27 5.82.85-4.21 4.1.99 5.79L12 16.78l-5.2 2.73.99-5.79-4.21-4.1 5.82-.85z"
            />
          </svg>
          <span class="rt-count">{reactionCountText}</span>
        </span>
        <span class="rt-sep" aria-hidden="true"></span>
        <span class="rt-item rt-repost" title="リポスト">
          <svg
            class="rt-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="17 1 21 5 17 9" />
            <path d="M3 11V9a4 4 0 0 1 4-4h14" />
            <polyline points="7 23 3 19 7 15" />
            <path d="M21 13v2a4 4 0 0 1-4 4H3" />
          </svg>
          <span class="rt-count">{repostCountText}</span>
        </span>
        <svg
          class="rt-chevron"
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg
        >
      </button>
    </div>

    {#if reactionsOpen}
      <div class="reaction-panel">
        {#if reactionLoading && reactionEvents.length === 0 && repostEvents.length === 0}
          <div class="reaction-status" aria-hidden="true">読み込み中…</div>
        {:else if reactionEvents.length === 0 && repostEvents.length === 0}
          <div class="reaction-status" aria-hidden="true">
            まだリアクション・リポストはありません
          </div>
        {:else}
          {#each reactionGroups as group (group.key)}
            <div class="reaction-row">
              <span class="reaction-key">
                {#if group.reaction.type === 'star'}⭐
                {:else if group.reaction.type === 'thumbsdown'}👎
                {:else if group.reaction.type === 'emoji'}
                  <img
                    class="reaction-emoji"
                    src={group.reaction.url}
                    alt=":{group.reaction.shortcode}:"
                    loading="lazy"
                  />
                {:else}{group.reaction.text}{/if}
              </span>
              <div class="reactor-avatars">
                {#each group.pubkeys as pk, i (i)}
                  {@const rp = $profiles.get(pk)}
                  <a
                    class="reactor-avatar"
                    href="{base}/{nip19.npubEncode(pk)}"
                    title={rp?.displayName ?? rp?.name ?? shortNpubFromPubkey(pk)}
                  >
                    <Avatar
                      pubkey={pk}
                      picture={rp?.picture ?? null}
                      name={rp?.displayName ?? rp?.name ?? null}
                      size={24}
                    />
                  </a>
                {/each}
              </div>
            </div>
          {/each}
          {#if repostEvents.length > 0}
            <div class="reaction-row" class:divided={reactionGroups.length > 0}>
              <span class="reaction-key reaction-key-repost">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="17 1 21 5 17 9" />
                  <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                  <polyline points="7 23 3 19 7 15" />
                  <path d="M21 13v2a4 4 0 0 1-4 4H3" />
                </svg>
              </span>
              <div class="reactor-avatars">
                {#each repostEvents as ev (ev.id)}
                  {@const rp = $profiles.get(ev.pubkey)}
                  <a
                    class="reactor-avatar"
                    href="{base}/{nip19.npubEncode(ev.pubkey)}"
                    title={rp?.displayName ?? rp?.name ?? shortNpubFromPubkey(ev.pubkey)}
                  >
                    <Avatar
                      pubkey={ev.pubkey}
                      picture={rp?.picture ?? null}
                      name={rp?.displayName ?? rp?.name ?? null}
                      size={24}
                    />
                  </a>
                {/each}
              </div>
            </div>
          {/if}
        {/if}
      </div>
    {/if}
  {/if}
</article>

{#if menuOpen && menuNevent}
  <div
    class="note-menu"
    bind:this={menuEl}
    style="left:{menuX}px;top:{menuY}px"
    role="menu"
    use:menuKeys
    tabindex="-1"
    on:click|stopPropagation
    on:keydown|stopPropagation={(e) => {
      if (e.key === 'Escape') closeMenu(true);
    }}
  >
    {#if menuIds}
      {#each $openClients as client (client.id)}
        {#if isNostrUri(client.url)}
          <!-- nostr: は端末のアプリに渡すので、新しいタブを開かない -->
          <a
            class="note-menu-item"
            role="menuitem"
            href={fillOpenUrl(client.url, menuIds)}
            on:click={() => (menuOpen = false)}>{client.name}で開く</a
          >
        {:else}
          <a
            class="note-menu-item"
            role="menuitem"
            href={fillOpenUrl(client.url, menuIds)}
            target="_blank"
            rel="noopener noreferrer"
            on:click={() => (menuOpen = false)}>{client.name}で開く</a
          >
        {/if}
      {/each}
    {/if}
    <button type="button" class="note-menu-item" role="menuitem" on:click={copyNevent}>
      neventをコピー
    </button>
  </div>
{/if}

{#if copyToast}
  <div class="copy-toast" aria-live="polite">コピーしました</div>
{/if}

<style>
  .note-card {
    position: relative;
    background: var(--surface);
    /* 読むだけの面なので枠線もシャドウも持たせない。 */
    border: none;
    border-radius: var(--radius-card);
    padding: 26px 18px 18px;
    margin-bottom: 12px;
  }

  /* 直上が親/兄弟リプのときだけ 1 段（深さに関わらず固定幅）。 */
  .note-card.indented {
    margin-left: 28px;
  }

  /* ナンバリングは左上の角に控えめに添える（グレー・背景なし）。 */
  .note-num {
    position: absolute;
    top: 9px;
    left: 18px;
    font-size: 11px;
    font-weight: 700;
    color: var(--ink3);
    font-family: var(--font-ui);
  }

  .reply-row {
    margin-bottom: 10px;
  }

  /* 「○○がリポスト」。色だけに頼らないよう、アイコンと文字で示す。
     --repost は白地 5.02:1・ダーク 4.5:1 以上で、文字にも使える。 */
  .repost-row {
    display: flex;
    align-items: center;
    margin-bottom: 10px;
    font-size: 13px;
    font-weight: 600;
    color: var(--repost);
    font-family: var(--font-ui);
    min-width: 0;
  }

  .repost-icon {
    width: 15px;
    height: 15px;
    flex-shrink: 0;
    margin-right: 6px;
  }

  .repost-link {
    color: inherit;
    text-decoration: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .repost-link:hover {
    text-decoration: underline;
  }

  .repost-text {
    flex-shrink: 0;
  }

  /* リプライ先は囲みなしのテキスト表示（@名前）。タップで親へスクロール。 */
  .reply-link {
    display: inline-flex;
    max-width: 100%;
    font-size: 13px;
    font-weight: 600;
    color: var(--accent-text);
    background: none;
    border: none;
    padding: 0;
    font-family: var(--font-ui);
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .reply-link:hover {
    text-decoration: underline;
  }

  .note-header {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 11px;
  }

  .note-author-link {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1;
    text-decoration: none;
    color: inherit;
    border-radius: 8px;
    padding: 2px 4px;
    margin: -2px -4px;
    transition: background 0.12s;
  }

  .note-author-link:hover {
    background: var(--accent-pale);
  }

  .note-meta {
    min-width: 0;
    flex: 1;
  }

  .note-name {
    font-weight: 700;
    font-size: 15px;
    color: var(--ink);
    font-family: var(--font-ui);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .note-pub {
    font-size: 12px;
    color: var(--ink3);
    font-family: monospace;
  }

  .note-time {
    border: 0;
    background: none;
    font-family: inherit;
    line-height: inherit;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 13px;
    color: var(--ink3);
    flex-shrink: 0;
    margin-left: auto;
    cursor: pointer;
    border-radius: var(--radius-btn);
    padding: 3px 4px;
    margin-right: -4px;
    transition: background 0.1s;
  }

  .note-time:hover {
    background: var(--accent-pale);
  }

  .note-time-chevron {
    width: 11px;
    height: 11px;
    flex-shrink: 0;
    color: var(--note-chevron);
  }

  .note-menu {
    position: fixed;
    z-index: 200;
    background: var(--surface);
    border: 1.5px solid var(--border);
    border-radius: 10px;
    box-shadow: var(--shadow-popover);
    overflow: hidden;
    min-width: 160px;
    max-width: min(280px, calc(100vw - 16px));
  }

  .note-menu-item {
    display: block;
    width: 100%;
    border: 0;
    background: none;
    text-align: left;
    padding: 10px 14px;
    font-size: 13px;
    color: var(--ink);
    font-family: var(--font-ui);
    cursor: pointer;
    text-decoration: none;
    transition: background 0.1s;
    user-select: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .note-menu-item + .note-menu-item {
    border-top: 1px solid var(--border);
  }

  .note-menu-item:hover {
    background: var(--bg);
  }

  .copy-toast {
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%);
    background: var(--ink);
    color: var(--surface);
    font-size: 13px;
    font-family: var(--font-ui);
    padding: 8px 18px;
    border-radius: 20px;
    z-index: 300;
    pointer-events: none;
    white-space: nowrap;
  }

  .note-content {
    font-size: 16px;
    line-height: 1.85;
    color: var(--ink);
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .text-seg {
    white-space: pre-wrap;
  }

  .mention-link {
    color: var(--accent-text);
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
    font-weight: 600;
  }

  .naddr-link {
    color: var(--accent-text);
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
    font-size: 14px;
    word-break: break-all;
  }

  .note-videos {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 10px;
  }

  .note-images {
    display: grid;
    grid-template-columns: 1fr;
    gap: 6px;
    margin-top: 10px;
  }

  .note-images.multi {
    grid-template-columns: 1fr 1fr;
    align-items: start;
  }

  .media-wrap {
    position: relative;
    display: block;
    max-width: 85%;
    margin: 0 auto;
    border-radius: 8px;
    overflow: hidden;
  }

  .note-images.multi .media-wrap {
    max-width: 100%;
  }

  .video-wrap {
    background: #000;
  }

  .img-link {
    display: block;
    line-height: 0;
  }

  .note-img {
    max-height: 400px;
    width: auto;
    height: auto;
    max-width: 100%;
    display: block;
    margin: 0 auto;
  }

  .note-video {
    max-width: 100%;
    max-height: 400px;
    width: auto;
    height: auto;
    object-fit: contain;
    display: block;
    margin: 0 auto;
  }

  .url-link {
    color: var(--accent-text);
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
    word-break: break-all;
    font-size: 14px;
  }

  .emoji-img {
    max-height: 1.85em;
    max-width: 100%;
    vertical-align: top;
    display: inline;
  }

  /* NIP-36 content-warning */
  .cw-wrap {
    position: relative;
  }

  .note-body .note-content,
  .note-body .note-images,
  .note-body .note-videos {
    transition: filter 0.2s;
  }

  .note-body.cw-blurred {
    /* 本文が 1 行でも、上に重ねる注意書き（ピル＋案内）が収まる高さを確保する。 */
    min-height: 80px;
    pointer-events: none;
    user-select: none;
  }

  .note-body.cw-blurred .note-content {
    filter: blur(4px);
  }

  .note-body.cw-blurred .note-images,
  .note-body.cw-blurred .note-videos {
    filter: blur(30px);
  }

  .note-body.cw-blurred .note-img,
  .note-body.cw-blurred .note-video {
    transform: scale(1.08);
  }

  .cw-overlay {
    position: absolute;
    inset: 0;
    width: 100%;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: inherit;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    cursor: pointer;
    z-index: 1;
  }

  .cw-pill {
    display: block;
    /* 下が白っぽくても白い文字が 4.5:1 以上になる濃さ。 */
    background: rgba(0, 0, 0, 0.65);
    padding: 6px 18px;
    border-radius: 9999px;
    max-width: 90%;
    overflow: hidden;
  }

  .cw-pill-text {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    max-height: calc(1.5em * 3);
    color: #fff;
    font-size: 13px;
    line-height: 1.5;
    font-family: var(--font-ui);
    font-weight: 600;
    text-align: center;
    word-break: break-word;
  }

  .cw-hint {
    display: block;
    font-size: 11px;
    /* 下はぼかした本文（カードの地色）なので、白ではなく地色に対して読める色にする。 */
    color: var(--ink2);
    font-family: var(--font-ui);
    font-weight: 700;
  }

  .cw-hide-wrap {
    display: flex;
    justify-content: center;
    margin-top: 12px;
  }

  .cw-hide-btn {
    background: var(--bg);
    border: 1.5px solid var(--border2);
    border-radius: var(--radius-btn);
    padding: 9px 28px;
    font-size: 14px;
    font-family: var(--font-ui);
    font-weight: 600;
    color: var(--ink2);
    cursor: pointer;
    transition: background 0.12s;
  }

  .cw-hide-btn:hover {
    background: var(--accent-pale);
  }

  .img-error {
    width: 100%;
    background: var(--bg);
    border: 1.5px solid var(--border);
    border-radius: 10px;
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 13px;
    color: var(--ink3);
  }

  .img-error a {
    color: var(--accent-text);
    font-size: 11px;
    word-break: break-all;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
  }

  .load-placeholder {
    font-size: 13px;
    color: var(--ink3);
    padding: 8px 0;
    font-family: var(--font-ui);
  }

  .load-error {
    font-size: 13px;
    color: var(--ink3);
    padding: 8px 0;
    font-style: italic;
  }

  /* リアクション/リポスト */
  .reaction-bar {
    margin-top: 14px;
  }

  /* ピル型ではなく、上に薄い水平線を引いて区切る全幅のタップ範囲。
     全幅なので件数が出ても表示部分の幅は変わらない（右端のシェブロンは固定）。 */
  .reaction-trigger {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    width: 100%;
    font-size: 12px;
    font-weight: 700;
    font-family: var(--font-ui);
    color: var(--ink3);
    background: none;
    border: none;
    border-top: 1px solid var(--border);
    border-radius: 0;
    padding: 10px 2px 0;
    cursor: pointer;
    transition: color 0.12s;
  }

  .reaction-trigger:hover {
    color: var(--accent-text);
  }

  .reaction-trigger.open {
    color: var(--accent-text);
  }

  /* 星のアイコンはメインのオレンジ。件数の文字は読める濃さの --accent-text。 */
  .reaction-trigger:hover .rt-item:not(.rt-repost) .rt-icon,
  .reaction-trigger.open .rt-item:not(.rt-repost) .rt-icon {
    color: var(--accent);
  }

  /* ハイライト時（ホバー/展開）、星はアクセント色のままだがリポストは緑にする */
  .reaction-trigger:hover .rt-repost,
  .reaction-trigger.open .rt-repost {
    color: var(--repost);
  }

  .rt-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .rt-icon {
    width: 15px;
    height: 15px;
    flex-shrink: 0;
  }

  .rt-count {
    /* 件数が出ても/増えてもアイコン位置がずれないよう枠を常に確保する */
    min-width: 1.4em;
    text-align: left;
    font-size: 12px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--ink2);
  }

  .rt-sep {
    width: 1px;
    align-self: stretch;
    background: var(--border);
  }

  .rt-chevron {
    width: 12px;
    height: 12px;
    flex-shrink: 0;
    color: var(--note-chevron);
    transition: transform 0.15s;
  }

  .reaction-trigger.open .rt-chevron {
    transform: rotate(180deg);
  }

  .reaction-panel {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .reaction-status {
    font-size: 13px;
    color: var(--ink3);
    font-family: var(--font-ui);
    padding: 4px 0;
  }

  .reaction-row {
    display: flex;
    align-items: flex-start;
    gap: 10px;
  }

  .reaction-key {
    flex-shrink: 0;
    min-width: 28px;
    font-size: 15px;
    line-height: 24px;
    color: var(--ink);
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .reaction-emoji {
    height: 20px;
    max-width: 100px;
    vertical-align: middle;
  }

  /* リポストは開いた一覧でのみ緑（リアクションと区別）。初期表示は星と同じグレー。 */
  .reaction-key-repost {
    display: inline-flex;
    align-items: center;
    color: var(--repost);
  }

  .reaction-key-repost svg {
    width: 18px;
    height: 18px;
  }

  /* リアクションとリポストが両方あるときの区切り線 */
  .reaction-row.divided {
    border-top: 1px solid var(--border);
    padding-top: 8px;
  }

  .reactor-avatars {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    min-width: 0;
  }

  .reactor-avatar {
    display: block;
    line-height: 0;
    border-radius: 50%;
  }
</style>
