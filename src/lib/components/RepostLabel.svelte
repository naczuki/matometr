<script lang="ts">
  import { nip19 } from 'nostr-tools';
  import { base } from '$app/paths';
  import { profiles, requestProfile } from '$lib/stores/profiles';
  import { shortNpubFromPubkey } from '$lib/utils/nostr';
  import { formatAbsoluteTime } from '$lib/utils/time';
  import Avatar from '$lib/components/Avatar.svelte';

  /**
   * 「🔁（アイコン）○○がリポスト · 時刻」の帯。リポストの上に置く。
   * 色（--repost）だけに頼らず、リポストのマークとアイコン・文字で示す。
   */
  export let pubkey: string;
  /** true なら名前をユーザーページへのリンクにする（候補ボタンの中では false）。 */
  export let link = false;
  export let size: 'sm' | 'md' = 'sm';
  /** リポストした時刻（UNIX 秒）。あれば「がリポスト」の後ろに添える。 */
  export let createdAt: number | null = null;

  $: requestProfile(pubkey);
  $: profile = $profiles.get(pubkey);
  $: name = profile?.displayName ?? profile?.name ?? shortNpubFromPubkey(pubkey);
  $: picture = profile?.picture ?? null;
</script>

<div class="repost-label" class:md={size === 'md'}>
  <svg
    class="mark"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <polyline points="17 1 21 5 17 9" />
    <path d="M3 11V9a4 4 0 0 1 4-4h14" />
    <polyline points="7 23 3 19 7 15" />
    <path d="M21 13v2a4 4 0 0 1-4 4H3" />
  </svg>
  <Avatar {pubkey} {picture} {name} size={size === 'md' ? 20 : 18} />
  {#if link}
    <a class="name" href="{base}/{nip19.npubEncode(pubkey)}">{name}</a>
  {:else}
    <span class="name">{name}</span>
  {/if}
  <span class="text">がリポスト</span>
  {#if createdAt}
    <!-- 入りきらないときは名前を削らず、時刻だけ次の行へ回す -->
    <span class="when"
      ><time datetime={new Date(createdAt * 1000).toISOString()}
        >{formatAbsoluteTime(createdAt)}</time
      ></span
    >
  {/if}
</div>

<style>
  /* 緑の帯。文字は --repost（帯の上でライト 4.79:1・ダーク 8.84:1）。 */
  .repost-label {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 5px;
    max-width: 100%;
    min-width: 0;
    padding: 2px 10px 2px 7px;
    border-radius: 12px;
    background: var(--repost-pale);
    color: var(--repost);
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 700;
    line-height: 1.4;
  }

  .repost-label.md {
    font-size: 13px;
    padding: 3px 12px 3px 8px;
  }

  .mark {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
  }

  .md .mark {
    width: 16px;
    height: 16px;
  }

  .repost-label :global(.avatar) {
    flex-shrink: 0;
  }

  .name {
    color: inherit;
    text-decoration: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  a.name:hover {
    text-decoration: underline;
  }

  .text {
    flex-shrink: 0;
    margin-left: -5px;
  }

  .when {
    display: inline-flex;
    margin-left: 3px;
    flex-shrink: 0;
    white-space: nowrap;
    font-weight: 600;
  }
</style>
