<script lang="ts">
  import { base } from '$app/paths';
  import MatomeList from '$lib/components/MatomeList.svelte';
  import { currentUser } from '$lib/stores/auth';
</script>

<svelte:head>
  <title>まとめたー - matometr</title>
  <meta
    name="description"
    content="Nostrの投稿を集めて、コメントを添えて公開できるキュレーションサイト"
  />
</svelte:head>

<div class="tab-bar">
  <div class="tab-label">
    <span class="label-text">新着順</span>
    <span class="label-line" aria-hidden="true"></span>
  </div>
  <a
    href="{base}/new"
    class="btn-create"
    class:invisible={!$currentUser}
    aria-hidden={!$currentUser || undefined}
    tabindex={$currentUser ? 0 : -1}>＋ まとめを作る</a
  >
</div>

<MatomeList tab="recent" />

<style>
  .tab-bar {
    max-width: var(--col);
    margin: 0 auto;
    padding: 24px 20px 0;
    display: flex;
    align-items: center;
    gap: 12px;
  }

  /* 「まとめを作る」が出る・出ないで一覧の位置が動かないよう、ボタンの高さを確保しておく。 */
  .tab-label {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 1;
    min-width: 0;
    min-height: 38px;
  }

  .label-text {
    font-size: 14px;
    font-weight: 700;
    color: var(--ink2);
    white-space: nowrap;
    line-height: 1;
    font-family: var(--font-ui);
  }

  .label-line {
    flex: 1;
    height: 1px;
    background: var(--border2);
  }

  .btn-create {
    background: var(--accent);
    color: #fff;
    border: none;
    border-radius: var(--radius-btn);
    padding: 8px 18px;
    font-family: var(--font-ui);
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
    text-decoration: none;
    box-shadow: var(--shadow-btn);
    transition:
      background 0.12s,
      box-shadow 0.12s;
    white-space: nowrap;
  }

  .btn-create:hover {
    background: var(--accent-dark);
    box-shadow: var(--shadow-btn-hover);
  }

  .btn-create.invisible {
    display: none;
  }
</style>
