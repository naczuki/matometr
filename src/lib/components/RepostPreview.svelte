<script lang="ts">
  import { onMount } from 'svelte';
  import type { Note } from '$lib/types';
  import { fetchRepostedNote } from '$lib/services/NostrClient';
  import { isEmbeddableNote } from '$lib/utils/nostr';
  import NotePreview from '$lib/components/NotePreview.svelte';

  /**
   * タイムラインのリポスト（kind:6 / kind:16）1 件。元の投稿を解決して、
   * 「○○がリポスト」を添えた候補として出す。選ぶと元の投稿がまとめに入る。
   * 元の投稿が取得できない・まとめに収録できない種類なら何も出さない。
   */
  export let repost: Note;
  export let selectedIds: Set<string>;
  export let onSelect: (original: Note, relay: string) => void;
  export let matomePostPubkeys: Map<string, string> = new Map();

  let original: Note | null = null;
  let relay = '';

  onMount(() => {
    const sub = fetchRepostedNote(repost).subscribe(({ note, relay: r }) => {
      if (!isEmbeddableNote(note)) return;
      original = note;
      relay = r;
    });
    return () => sub.unsubscribe();
  });
</script>

{#if original}
  <NotePreview
    note={original}
    repostedBy={repost.pubkey}
    selected={selectedIds.has(original.id)}
    onClick={(n) => onSelect(n, relay)}
    {matomePostPubkeys}
  />
{/if}
