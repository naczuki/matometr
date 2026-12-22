import { createRxNostr, nip07Signer } from 'rx-nostr';
import type { RxNostr } from 'rx-nostr';
import { verifyOnce } from './verifyOnce';
import { DEFAULT_RELAYS } from '$lib/stores/relays';
import type { Note } from '$lib/types';

export function toNote(event: {
  id: string;
  pubkey: string;
  content: string;
  created_at: number;
  tags: string[][];
  kind: number;
}): Note {
  return {
    id: event.id,
    pubkey: event.pubkey,
    content: event.content,
    createdAt: event.created_at,
    tags: event.tags,
    kind: event.kind
  };
}

export function withRelays(
  relays?: string[]
): { on: { relays: string[]; defaultReadRelays: boolean } } | undefined {
  return relays && relays.length > 0 ? { on: { relays, defaultReadRelays: true } } : undefined;
}

let _client: RxNostr | null = null;

export function getClient(): RxNostr {
  if (_client) return _client;
  _client = createRxNostr({
    verifier: async (event) => verifyOnce(event),
    eoseTimeout: 4000
  });
  _client.setDefaultRelays(DEFAULT_RELAYS);
  return _client;
}

/**
 * イベントに署名して既定リレーへ送る。relays を渡すと、既定リレーに加えてそこにも送る。
 * どれか 1 つのリレーが OK を返した時点で解決する。
 */
export async function sendToRelays(
  eventParams: {
    kind: number;
    created_at: number;
    tags: string[][];
    content: string;
  },
  relays: string[] = []
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (localStorage.getItem('debug:dryrun') === '1') {
      console.warn(
        '[sendToRelays] dry-run mode — イベントは送信されませんでした',
        JSON.stringify(eventParams, null, 2)
      );
      resolve();
      return;
    }
    let published = false;
    const timer = setTimeout(() => {
      if (published) return;
      sub.unsubscribe();
      reject(new Error('タイムアウト：リレーに接続できませんでした'));
    }, 20_000);
    const sub = getClient()
      .send(eventParams, {
        signer: nip07Signer(),
        ...(relays.length > 0 ? { on: { relays, defaultWriteRelays: true } } : {})
      })
      .subscribe({
        next(p) {
          if (p.ok && !published) {
            published = true;
            clearTimeout(timer);
            sub.unsubscribe();
            resolve();
          }
        },
        error(err) {
          clearTimeout(timer);
          reject(err);
        },
        complete() {
          clearTimeout(timer);
          if (!published) reject(new Error('リレーに公開できませんでした'));
        }
      });
  });
}
