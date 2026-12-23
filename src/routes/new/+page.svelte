<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/stores';
  import { base } from '$app/paths';
  import { goto, beforeNavigate } from '$app/navigation';
  import { nip19 } from 'nostr-tools';
  import type { AddressPointer } from 'nostr-tools/nip19';
  import { authReady, currentUser } from '$lib/stores/auth';
  import { publishMatome, newMatomeDTag, fetchMatomeByAddress } from '$lib/services/NostrClient';
  import { markMatomeListStale } from '$lib/stores/matomeListFreshness';
  import BlockEditor from '$lib/components/BlockEditor.svelte';
  import AnnounceModal from '$lib/components/AnnounceModal.svelte';
  import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
  import { matomeBlocksToEditorBlocks } from '$lib/utils/editorBlocks';
  import type { EditorBlock } from '$lib/types';

  let title = '';
  let summary = '';
  let blocks: EditorBlock[] = [];
  let importing = false;

  let initialSnapshot = '';

  function computeSnapshot(): string {
    return JSON.stringify({ title, summary, blocks });
  }

  function checkDirty(): boolean {
    if (initialSnapshot === '') return false;
    return computeSnapshot() !== initialSnapshot;
  }

  let allowNavigate = false;
  let pendingNavUrl: URL | null = null;
  let showLeaveConfirm = false;

  $: noteCount = blocks.filter((b) => b.type === 'nevent' && b.nevent).length;
  $: canPublish = title.trim().length > 0 && noteCount > 0;

  let publishing = false;
  let publishError = '';
  let pendingNaddr = '';
  let showAnnounceModal = false;

  onMount(() => {
    const from = $page.url.searchParams.get('from');
    if (!from) {
      initialSnapshot = computeSnapshot();
      return;
    }

    try {
      const decoded = nip19.decode(from);
      if (decoded.type !== 'naddr') {
        initialSnapshot = computeSnapshot();
        return;
      }
      const pointer = decoded.data as AddressPointer;
      importing = true;
      const sub = fetchMatomeByAddress(pointer).subscribe({
        next: (m) => {
          // より新しい版があとから届くことがある。読み込んだ内容をすでに書き換えていたら、
          // 入力中の内容を置き換えない。
          if (checkDirty()) return;
          title = m.title;
          summary = m.summary ?? '';
          blocks = matomeBlocksToEditorBlocks(m.blocks);
          initialSnapshot = computeSnapshot();
        },
        complete: () => {
          importing = false;
        },
        error: () => {
          importing = false;
        }
      });
      return () => sub.unsubscribe();
    } catch {
      initialSnapshot = computeSnapshot();
    }
  });

  function handleBeforeUnload(e: BeforeUnloadEvent): string | void {
    if (checkDirty() && !publishing) {
      e.preventDefault();
      e.returnValue = '変更が失われます';
      return '変更が失われます';
    }
  }

  beforeNavigate(({ to, cancel }) => {
    if (allowNavigate || publishing) return;
    if (!checkDirty()) return;
    if (!to) return;
    cancel();
    pendingNavUrl = to.url;
    showLeaveConfirm = true;
  });

  function handleLeaveConfirm(): void {
    showLeaveConfirm = false;
    allowNavigate = true;
    if (pendingNavUrl) {
      const target = pendingNavUrl.pathname + pendingNavUrl.search + pendingNavUrl.hash;
      pendingNavUrl = null;
      goto(target);
    }
  }

  function handleLeaveCancel(): void {
    showLeaveConfirm = false;
    pendingNavUrl = null;
  }

  function handleCancelClick(e: MouseEvent): void {
    e.preventDefault();
    const target = `${base}/`;
    if (checkDirty() && !publishing) {
      pendingNavUrl = new URL(target, window.location.origin);
      showLeaveConfirm = true;
    } else {
      allowNavigate = true;
      goto(target);
    }
  }

  // 公開がタイムアウトなどで失敗したあとにやり直しても別のまとめにならないよう、
  // d タグと公開時刻は最初に公開を押したときに決めて、やり直しでも同じものを使う。
  let draftDTag = '';
  let draftPublishedAt = 0;

  async function handlePublish(): Promise<void> {
    if (!canPublish || publishing) return;
    publishing = true;
    publishError = '';
    if (!draftDTag) {
      draftDTag = newMatomeDTag();
      draftPublishedAt = Math.floor(Date.now() / 1000);
    }
    try {
      const naddr = await publishMatome({
        title: title.trim(),
        summary: summary.trim(),
        blocks,
        dTag: draftDTag,
        publishedAt: draftPublishedAt
      });
      markMatomeListStale();
      pendingNaddr = naddr;
      showAnnounceModal = true;
    } catch (e) {
      publishError = e instanceof Error ? e.message : '公開に失敗しました';
      publishing = false;
    }
  }

  async function onAnnounceDone(): Promise<void> {
    showAnnounceModal = false;
    allowNavigate = true;
    await goto(`${base}/${pendingNaddr}`);
  }
</script>

<svelte:window on:beforeunload={handleBeforeUnload} />

<svelte:head>
  <title>まとめを作成 | まとめたー</title>
</svelte:head>

{#if !$currentUser && !$authReady}
  <div class="gate">
    <h1 class="sr-only">まとめを作る</h1>
    <p class="gate-msg">ログイン状態を確認しています…</p>
  </div>
{:else if !$currentUser}
  <div class="gate">
    <h1 class="sr-only">まとめを作る</h1>
    <p class="gate-msg">まとめを作成するにはログインが必要です。</p>
    <a href="{base}/" class="btn-back">トップへ戻る</a>
  </div>
{:else}
  <div class="page">
    <h1 class="page-title">{importing ? 'nosliからインポート' : 'まとめを作る'}</h1>

    <!-- 読み込みの開始・終了を読み上げるため、枠（role="status"）は常に置いておく -->
    <div role="status">
      {#if importing}
        <div class="import-banner">nosliまとめを読み込み中…</div>
      {/if}
    </div>

    <section class="card">
      <div class="field">
        <label class="field-label" for="matome-title">タイトル</label>
        <!-- id="title" はブラウザの自動入力に敬称（honorific-prefix）や
             ユーザー名の欄と誤判定されるため、まとめ固有の名前にして
             autocomplete も切る。 -->
        <input
          id="matome-title"
          aria-required="true"
          name="matome-title"
          class="field-input"
          type="text"
          autocomplete="off"
          placeholder="まとめのタイトルを入力"
          bind:value={title}
          maxlength={120}
        />
      </div>
      <div class="field">
        <label class="field-label" for="matome-summary">説明（省略可）</label>
        <textarea
          id="matome-summary"
          name="matome-summary"
          class="field-textarea"
          autocomplete="off"
          placeholder="このまとめについて簡単に説明してください"
          bind:value={summary}
          rows={3}
        ></textarea>
      </div>
    </section>

    <BlockEditor bind:blocks />

    {#if publishError}
      <p class="publish-error" role="alert">{publishError}</p>
    {/if}
    <div class="action-bar">
      <a href="{base}/" class="btn-cancel" on:click={handleCancelClick}>キャンセル</a>
      <button class="btn-publish" disabled={!canPublish || publishing} on:click={handlePublish}>
        {publishing ? '公開中…' : '公開する'}
      </button>
    </div>
  </div>
{/if}

{#if showAnnounceModal}
  <AnnounceModal naddr={pendingNaddr} {title} isUpdate={false} on:done={onAnnounceDone} />
{/if}

<ConfirmDialog
  open={showLeaveConfirm}
  title="離れると変更が失われます。いいですか？"
  confirmText="はい"
  cancelText="いいえ"
  on:confirm={handleLeaveConfirm}
  on:cancel={handleLeaveCancel}
/>

<style>
  .gate {
    text-align: center;
    padding: 60px 20px;
  }

  .gate-msg {
    color: var(--ink2);
    margin-bottom: 16px;
  }

  .btn-back {
    color: var(--accent-text);
    font-weight: 700;
    text-decoration: none;
  }

  .page {
    max-width: 720px;
    margin: 0 auto;
    padding: 24px 16px 80px;
  }

  .page-title {
    font-family: var(--font-ui);
    font-size: 20px;
    font-weight: 800;
    color: var(--ink);
    margin: 0 0 20px;
  }

  .import-banner {
    font-size: 13px;
    color: var(--accent-text);
    background: var(--accent-pale);
    border: 1.5px solid var(--accent-mid);
    border-radius: 10px;
    padding: 10px 14px;
    margin-bottom: 16px;
    font-family: var(--font-ui);
  }

  /* 中の入力欄が浮くので、外枠は枠線もシャドウも持たせず沈める。 */
  .card {
    background: var(--surface);
    border: none;
    border-radius: var(--radius-card);
    padding: 18px;
    margin-bottom: 20px;
  }

  .field + .field {
    margin-top: 14px;
  }

  .field-label {
    display: block;
    font-size: 11px;
    font-weight: 700;
    color: var(--ink3);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-bottom: 6px;
  }

  .field-input,
  .field-textarea {
    width: 100%;
    /* テキストボックスはシャドウを持たず、暖色の枠線だけで示す。 */
    border: 1.5px solid var(--border-warm);
    border-radius: var(--radius-card);
    padding: 10px 12px;
    font-size: 15px;
    color: var(--ink);
    /* 地はまとめ画面の読む面と同じ白。 */
    background: var(--surface);
    font-family: var(--font-body);
    box-sizing: border-box;
    resize: vertical;
  }

  /* 枠線を外したぶん、フォーカス位置は outline で示す。 */
  .field-input:focus,
  .field-textarea:focus {
    outline: 2px solid var(--accent-text);
    outline-offset: 0;
  }

  .publish-error {
    font-size: 13px;
    color: var(--danger);
    background: var(--danger-pale);
    border: 1px solid var(--danger-border);
    border-radius: 10px;
    padding: 10px 14px;
    margin-bottom: 12px;
  }

  .action-bar {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 10px;
    padding-top: 16px;
    border-top: 1px solid var(--border);
  }

  .btn-cancel {
    padding: 10px 20px;
    border: 1.5px solid var(--border2);
    border-radius: var(--radius-btn);
    background: var(--surface);
    color: var(--ink2);
    font-size: 14px;
    font-weight: 600;
    font-family: var(--font-ui);
    cursor: pointer;
    text-decoration: none;
    transition: all 0.12s;
  }

  .btn-cancel:hover {
    border-color: var(--ink2);
    background: var(--bg);
  }

  .btn-publish {
    padding: 10px 24px;
    border: none;
    border-radius: var(--radius-btn);
    background: var(--accent);
    color: var(--on-accent);
    font-size: 14px;
    font-weight: 700;
    font-family: var(--font-ui);
    cursor: pointer;
    transition: background 0.12s;
  }

  .btn-publish:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .btn-publish:not(:disabled):hover {
    background: var(--accent-dark);
  }
</style>
