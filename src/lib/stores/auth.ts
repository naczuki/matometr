import { writable, derived, get } from 'svelte/store';
import { nip19 } from 'nostr-tools';
import type { Subscription } from 'rxjs';
import type { UserProfile } from '$lib/types';
import { fetchProfiles } from '$lib/services/NostrClient';

const NOSTR_LOGIN_CSS = `
  * {
    font-family: var(--font-body), sans-serif !important;
  }

  /* 大きすぎる Tailwind テキストサイズを抑制 */
  [class~='text-lg'],
  [class~='text-xl'] {
    font-size: 1rem !important;
  }

  /* 他のモーダルと同じ位置・余白で表示 */
  [role=dialog] {
    align-items: flex-start !important;
    padding: 24px 16px !important;
  }

  /* ダイアログ外枠の角丸・スクロール・幅（自作モーダルと統一） */
  .nl-bg {
    border-radius: var(--radius-card) !important;
    max-height: 90dvh !important;
    overflow-y: auto !important;
    overflow-x: hidden !important;
    margin: 20px auto !important;
    max-width: 440px !important;
  }

  /* QRコード等の固定幅要素がモバイルでコンテナをはみ出さないように */
  canvas, img {
    max-width: 100% !important;
    height: auto !important;
  }

  .nl-title {
    font-family: var(--font-ui), sans-serif !important;
    font-size: 1.5rem !important;
    margin-bottom: 0.5rem !important;
    color: var(--ink) !important;
  }
  /* nl-title はリスト項目（div）や警告文（p）にも使われるため抑制 */
  div.nl-title {
    font-size: 1rem !important;
  }
  p.nl-title {
    font-size: 1rem !important;
  }
  p.nl-title[class~='text-xs'] {
    font-size: 1rem !important;
  }

  /* 太字テキストのジャギー対策（本サイトと同設定） */
  button,
  h1, h2, h3, h4,
  .nl-title, .nl-button,
  [class~='font-bold'],
  [class~='font-semibold'],
  [class~='font-medium'] {
    transform: rotate(0.04deg);
  }

  .nl-button {
    border-radius: var(--radius-btn) !important;
    border: 1.5px solid var(--accent) !important;
    background-color: var(--accent) !important;
    color: var(--on-accent) !important;
    font-family: var(--font-ui), sans-serif !important;
    font-weight: 700 !important;
    padding-top: 0.75rem !important;
    padding-bottom: 0.75rem !important;
    margin-bottom: 0.5rem !important;
    white-space: normal !important;
    height: auto !important;
    box-shadow: 0 2px 8px rgba(249, 115, 22, 0.22) !important;
    transition: all 0.15s !important;
    transform: translateY(0) !important;
  }
  .nl-button:hover {
    border-color: var(--accent-dark) !important;
    background-color: var(--accent-dark) !important;
    color: var(--on-accent) !important;
    box-shadow: 0 4px 12px rgba(249, 115, 22, 0.3) !important;
    transform: translateY(-1px) !important;
  }

  .nl-button--nsec {
    border: 1.5px solid var(--border2) !important;
    /* #fff 固定だとダークテーマで薄い文字色と重なって読めなくなる。 */
    background-color: var(--surface) !important;
    color: var(--ink2) !important;
    box-shadow: none !important;
    transform: translateY(0) !important;
  }
  .nl-button--nsec:hover {
    border-color: var(--ink2) !important;
    background-color: var(--bg) !important;
    color: var(--ink) !important;
    box-shadow: none !important;
    transform: none !important;
  }

  /* ダークテーマの地の上で薄くなりすぎないようにする */
  .nl-description {
    color: var(--ink2) !important;
  }

  .nl-footer {
    display: none !important;
  }

  .nl-action-button,
  a,
  [class*='text-blue'] {
    color: var(--accent-text) !important;
  }
  .nl-action-button:hover {
    color: var(--accent-text) !important;
    background-color: var(--accent-pale) !important;
  }

  /* Add ボタンなど bg-blue-* をオレンジに */
  [class*='bg-blue'] {
    background-color: var(--accent) !important;
    color: var(--on-accent) !important;
  }
  [class*='bg-blue']:hover {
    background-color: var(--accent-dark) !important;
  }

  rect[fill="#6951FA"] {
    fill: var(--accent) !important;
  }

  /* テキストボックスは本体と同じ作りに揃える（暖色の枠線のみ・シャドウなし）。
     Tailwind の rounded-lg / border-transparent / focus ring を打ち消す。 */
  .nl-input {
    border: 1.5px solid var(--border-warm) !important;
    border-radius: var(--radius-card) !important;
    background-color: var(--surface) !important;
    color: var(--ink) !important;
    box-shadow: none !important;
  }
  .nl-input:focus {
    outline: 2px solid var(--accent) !important;
    outline-offset: 0 !important;
    border-color: var(--border-warm) !important;
    box-shadow: none !important;
    --tw-ring-color: transparent !important;
  }

  /* 戻るボタン：オレンジ枠・影付き */
  .nl-back-to-app {
    display: flex !important;
    align-items: center !important;
    justify-content: center !important;
    flex-shrink: 0 !important;
    width: 1.75rem !important;
    height: 1.75rem !important;
    border-radius: var(--radius-btn) !important;
    border: 1.5px solid var(--accent-mid) !important;
    background: var(--accent-pale) !important;
    color: var(--accent-text) !important;
    font-size: 1rem !important;
    font-weight: 700 !important;
    cursor: pointer !important;
    box-shadow: 0 1px 4px rgba(249, 115, 22, 0.08) !important;
    transition: all 0.15s !important;
  }
  .nl-back-to-app:hover {
    background: var(--accent-mid) !important;
    color: var(--accent-text) !important;
    box-shadow: 0 2px 8px rgba(249, 115, 22, 0.14) !important;
    transform: translateY(-1px) !important;
  }
  button-base[title-btn="User name"] {
    display: none !important;
  }
`;

const _origAttachShadow = Element.prototype.attachShadow;
let _stylesSetup = false;

function setupNostrLoginStyles(): void {
  if (_stylesSetup) return;
  _stylesSetup = true;

  Object.defineProperty(Element.prototype, 'attachShadow', {
    configurable: true,
    value(this: Element, init: ShadowRootInit): ShadowRoot {
      const root = _origAttachShadow.call(this, init);
      if (this.tagName.startsWith('NL-')) {
        // CSS は shadow 境界を越えないため各 NL-* ルートに注入する
        const style = document.createElement('style');
        style.textContent = NOSTR_LOGIN_CSS;
        root.appendChild(style);

        // 各 NL-* のルートを個別に監視（子コンポーネントの画面も翻訳する）
        observeNostrLogin(root);
      }
      return root;
    }
  });
}

const NOSTR_LOGIN_DICT: Record<string, string> = {
  'Log in': 'ログイン',
  'Sign up': '新規登録',
  Connect: '接続',
  'Read only': '見るだけ(npub)',
  'With extension': 'ブラウザ拡張(NIP-07)',
  'With nsec': '秘密鍵(nsec)',
  // 文末は「テキスト + <a>リンク</a> + .」に分割されるため断片ごとに登録
  "If you don't have a profile please": 'アカウントをお持ちでない方は',
  'If you already have a profile please': 'すでにアカウントをお持ちの方は',
  'sign up': '新規登録',
  'log in': 'ログイン',
  //'Connect to key store': 'キーストア',
  'Select key store:': '選んでください',
  'Other key stores': 'その他',
  offline: 'オフライン',
  // 'Advanced: Relay Settings': '詳細設定：リレー設定',
  // Advanced: '詳細設定',
  'User name': 'ユーザー名',
  'Connection string': 'QRコード',
  'Bunker URL': 'Bunker URL',
  'Log in to read only': '見るだけログイン',
  // 'Please enter the user name or npub of any Nostr user.':
  // 'ユーザーの名かnpubを入れてください。',
  'Login with nsec': '秘密鍵（nsec）でログイン',
  'Enter your private key (nsec) to log in.': 'nsec1から始まる文字列を入れてください',
  'Use at your own risk': 'お知らせ',
  'Entering your private key directly is not recommended. We suggest migrating to a key store service for better security.':
    '秘密鍵のセキュリティのために、ブラウザ拡張かキーストアの使用をおすすめします。',
  //'Connecting...': 'つないでいます…',
  'Establishing connection to your key storage.': '鍵ストアにつないでいます。',
  'Press Cancel to abort': '中止するにはキャンセルを押してください',
  Cancel: 'キャンセル',
  'Signing in...': 'ログインしています…',
  'Nostr profiles are based on cryptographic keys. You can create keys right here, or with a key storage app.':
    'Nostrのプロフィールは暗号鍵に基づいています。ここで鍵を作成するか、鍵管理アプリを使用できます。',
  // 'Create keys': '鍵を作成',
  //  'With key store': '鍵ストアで',
  // 'Create Nostr profile': 'Nostrプロフィールを作成',
  // 'Choose any username, you can always change it later.':
  //   'ユーザー名はあとでいつでも変更できます。',
  // 'Enter username': 'ユーザー名を入力',
  // 'Create profile': 'プロフィールを作成',
  // 'Error: Please enter some nickname': 'エラー：ニックネームを入力してください',
  // 'Create keys with key store': '鍵ストアで鍵を作成',
  // 'Choose some username and a key store service.':
  //  'ユーザー名と鍵ストアサービスを選択してください。',
  //  Name: '名前',
  'Install browser extension!': 'ブラウザ拡張をインストールしてください',
  'Try Alby, nos2x or Nostore': 'nos2x（Chrome）、nos2x-fox（Firefox）、Nostash（iOS）など',
  'Scan or copy the connection string with key store app':
    'サイナーアプリでコードをスキャンまたはURLをコピーしてください',
  // 'Nip46 Relays:': 'NIP-46 リレー：',
  // プロフィール管理
  //'Active profiles': 'アクティブなプロフィール',
  //'Add profile': 'プロフィールを追加',
  //'Recent profiles': '最近のプロフィール',
  //'Switch profile': 'プロフィールを切り替え',
  //'Switch between active profiles or choose a recent one for fast login.':
  //  'アクティブなプロフィールを切り替えるか、最近のプロフィールを選んで素早くログインできます。',
  //'Your profiles': 'あなたのプロフィール',
  // 'Log out': 'ログアウト',
  // 'Logout and delete keys': 'ログアウトして鍵を削除',
  // 'Delete keys?': '鍵を削除しますか？',
  // 鍵バックアップ
  //'Almost ready!': 'もう少しです！',
  //'Back up your keys': '鍵をバックアップ',
  //'Backup keys': '鍵をバックアップ',
  // 'Copy your keys and store them in a safe place, like a password manager.':
  //  '鍵をコピーして、パスワードマネージャーなど安全な場所に保管してください。',
  // 'You should backup your keys.': '鍵をバックアップしてください。',
  // 'Your keys must be kept secret, never share them with anyone.':
  // '鍵は絶対に秘密にし、誰にも教えないでください。',
  // 'You can sign into other Nostr apps by pasting your keys into them.':
  //   '鍵を貼り付けることで、他のNostrアプリにもログインできます。',
  // 'You can also': 'または',
  // 'Export keys': '鍵をエクスポート',
  // 'Key export': '鍵のエクスポート',
  // 'Import keys to storage service': '鍵ストアサービスにインポート',
  // 'Import to key store': '鍵ストアにインポート',
  // 'Start importing': 'インポートを開始',
  // ログインフロー
  Login: 'ログイン',
  // 'Get started': 'はじめる',
  // 'Welcome to Nostr!': 'Nostrへようこそ！',
  // 'Nostr profiles are controlled by cryptographic keys.': 'Nostrのプロフィールは暗号鍵で管理されます。',
  Back: '戻る',
  Close: '閉じる',
  Confirm: '確認',
  'Confirming...': '確認中…',
  Continue: '続ける',
  'Continue to confirm the connection to your key storage.': '接続を確認してください。',
  'Creating...': '作成中…',
  // 拡張機能
  Extension: '拡張機能',
  'No extension': '拡張機能なし',
  'No Nostr extension!': 'ブラウザ拡張が見つかりません！',
  'Open modal': 'モーダルを開く',
  // Bunker / DM ログイン
  'Connect with bunker url': 'Bunker URLで接続',
  //'Log in with DM': 'DMでログイン',
  // 'OTP code': 'ワンタイムコード',
  // 'One-time code': 'ワンタイムコード',
  // 'Enter the code': 'コードを入力',
  // 'Please enter the one-time code we sent to you as a direct message on Nostr.':
  //   'NostrのDMで送信したワンタイムコードを入力してください。',
  // Nostrアドレス
  //  'Nostr address': 'Nostrアドレス',
  //  'Public key or Nostr address': '公開鍵またはNostrアドレス',
  // 鍵ストア・サービス選択
  //  'Choose a service': 'サービスを選択',
  //  'Select service': 'サービスを選択',
  //  'Default provider is a fine choice to start with.':
  //    'デフォルトのプロバイダーから始めるのがおすすめです。',
  //  'Scan QR Code': 'QRコードをスキャン',
  // プロフィール作成補足
  'Display name': '表示名',
  'Please enter your user name.': 'ユーザー名を入力してください。',
  'Please enter your nsec': '秘密鍵（nsec）を入力してください',
  'Please enter some nickname': 'ニックネームを入力してください',
  //  'Please confirm the connection in your key storage app.':
  //    '鍵ストアアプリで接続を確認してください。',
  'Please enter a bunker url provided by key store.': 'キーストアのBunker URLを入力してください。',
  //'Proceed to creating your Nostr profile in a new tab.':
  //  '新しいタブでNostrプロフィールの作成に進みます。',
  //  'Publishing your profile on Nostr.': 'Nostrにプロフィールを公開しています。',
  // エラー
  'Invalid code': '無効なコード',
  'Invalid name': '無効な名前',
  'Invalid nsec format': '無効なnsec形式',
  'Service unavailable': 'サービスが利用できません',
  // リレー設定
  //  'Relay URL': 'リレーURL',
  //  'Remove relay': 'リレーを削除',
  //  'Reset to defaults': 'デフォルトに戻す',
  // その他
  //  'Change theme': 'テーマを変更',
  'Copied!': 'コピーしました！',
  'Copy to clipboard': 'クリップボードにコピー',
  'Secret key (nsec)': '秘密鍵(nsec)'
  // 'Learn more about Nostr': 'Nostrについて詳しく知る'
};

const NOSTR_LOGIN_PLACEHOLDERS: Record<string, string> = {
  //  'npub or name@domain': 'npub または name@domain',
  //  'Enter username': 'ユーザー名を入力',
  //  Name: '名前'
};

// nostr-login モーダルから「ログイン方法選択モーダル」へ戻すための通知ストア
// （注入した戻るボタンが increment し、Header が購読して自作モーダルを再表示する）
const _reopenLogin = writable(0);
export const reopenLoginModal = { subscribe: _reopenLogin.subscribe };

function backToLoginSelect(): void {
  // nostr-login モーダルを閉じる（X ボタンと同じ閉じ処理）
  document.querySelector('nl-auth')?.dispatchEvent(new Event('nlCloseModal'));
  _reopenLogin.update((n) => n + 1);
}

function translateNostrLogin(sr: ShadowRoot): void {
  const walker = document.createTreeWalker(sr, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const text = node.textContent?.trim() ?? '';
    const translated = NOSTR_LOGIN_DICT[text];
    if (translated) node.textContent = translated;
  }
  sr.querySelectorAll('input[placeholder]').forEach((input) => {
    const el = input as HTMLInputElement;
    const translated = NOSTR_LOGIN_PLACEHOLDERS[el.placeholder.trim()];
    if (translated) el.placeholder = translated;
  });
  // nsec 欄は type="password" のため、ブラウザのパスワードマネージャに
  // サイトの認証情報として保存され、以後まとめのタイトル欄などにも
  // 「保存されたユーザー名」として提案されてしまう。保存対象外だと宣言する。
  // （observer は attributes を監視していないので再発火しない）
  sr.querySelectorAll('input').forEach((el) => {
    if (!el.hasAttribute('autocomplete')) el.setAttribute('autocomplete', 'off');
  });
  // <summary> は ▶ 記号が混入するため contains-match で翻訳
  sr.querySelectorAll('summary').forEach((summary) => {
    const text = summary.textContent ?? '';
    for (const [en, ja] of Object.entries(NOSTR_LOGIN_DICT)) {
      if (text.includes(en)) {
        summary.textContent = text.replace(en, ja);
        break;
      }
    }
  });

  sr.querySelectorAll<HTMLElement>('.nl-button').forEach((btn) => {
    const text = btn.textContent ?? '';
    if (text.includes('nsec') || text.includes('秘密鍵')) {
      btn.classList.add('nl-button--nsec');
    } else {
      btn.classList.remove('nl-button--nsec');
    }
  });

  // 「見るだけ」ボタンのアイコンを両目 SVG に差し替え（Heroicons スタイルに統一）
  sr.querySelectorAll<HTMLElement>('.nl-button').forEach((btn) => {
    if (btn.textContent?.includes('見るだけ') || btn.textContent?.includes('Read only')) {
      const svg = btn.querySelector('svg');
      if (svg) {
        svg.setAttribute('viewBox', '0 0 24 24');
        // 縦長の楕円（8×10.5）x=12 で両目をくっつけ、瞳を左寄せでキョロ目に
        const NS = 'http://www.w3.org/2000/svg';
        svg.replaceChildren();
        const path1 = document.createElementNS(NS, 'path');
        path1.setAttribute('stroke-linecap', 'round');
        path1.setAttribute('stroke-linejoin', 'round');
        path1.setAttribute(
          'd',
          'M12 12C12 9.1 10.2 6.75 8 6.75C5.8 6.75 4 9.1 4 12C4 14.9 5.8 17.25 8 17.25C10.2 17.25 12 14.9 12 12Z'
        );
        svg.appendChild(path1);
        const circle1 = document.createElementNS(NS, 'circle');
        circle1.setAttribute('cx', '6.5');
        circle1.setAttribute('cy', '12.5');
        circle1.setAttribute('r', '2');
        circle1.setAttribute('fill', 'currentColor');
        circle1.setAttribute('stroke', 'none');
        svg.appendChild(circle1);
        const path2 = document.createElementNS(NS, 'path');
        path2.setAttribute('stroke-linecap', 'round');
        path2.setAttribute('stroke-linejoin', 'round');
        path2.setAttribute(
          'd',
          'M12 12C12 9.1 13.8 6.75 16 6.75C18.2 6.75 20 9.1 20 12C20 14.9 18.2 17.25 16 17.25C13.8 17.25 12 14.9 12 12Z'
        );
        svg.appendChild(path2);
        const circle2 = document.createElementNS(NS, 'circle');
        circle2.setAttribute('cx', '14.5');
        circle2.setAttribute('cy', '12.5');
        circle2.setAttribute('r', '2');
        circle2.setAttribute('fill', 'currentColor');
        circle2.setAttribute('stroke', 'none');
        svg.appendChild(circle2);
      }
    }
  });

  // Nostore は廃止済み → 後継の Nostash に差し替え＋OS注釈
  sr.querySelectorAll<HTMLAnchorElement>('a[href*="nostore"]').forEach((a) => {
    a.href = 'https://apps.apple.com/jp/app/nostash/id6744309333';
    a.textContent = 'Nostash（iOS）';
  });

  // Alby はアカウント登録が必要なため削除（前後のテキストノードも整理）
  sr.querySelectorAll<HTMLAnchorElement>('a[href*="alby"]').forEach((a) => {
    const next = a.nextSibling;
    if (next?.nodeType === Node.TEXT_NODE) next.textContent = '';
    a.remove();
  });

  // nos2x に Chrome 注釈を追加し、Firefox 版 nos2x-fox を隣に挿入（冪等）
  sr.querySelectorAll<HTMLAnchorElement>('a[href*="nos2x"]:not([href*="nos2x-fox"])').forEach(
    (a) => {
      a.textContent = 'nos2x（Chrome）';
      if (!sr.querySelector('a[href*="nos2x-fox"]')) {
        const sep = document.createTextNode('、');
        const fox = document.createElement('a');
        fox.href = 'https://addons.mozilla.org/ja/firefox/addon/nos2x-fox/';
        fox.target = '_blank';
        fox.rel = 'noopener noreferrer';
        fox.textContent = 'nos2x-fox（Firefox）';
        a.after(sep, fox);
      }
    }
  );

  // ログイン方法選択モーダルへ戻るボタンを注入（画面遷移で消えても再注入される）
  // ヘッダー左側（ロゴの左）に戻るボタンを注入
  const leftHeader = sr.querySelector('[class*="justify-between"] > [class*="gap-2"]');
  if (leftHeader && !leftHeader.querySelector('.nl-back-to-app')) {
    const back = document.createElement('button');
    back.className = 'nl-back-to-app';
    back.type = 'button';
    back.textContent = '←';
    back.title = 'ログイン方法を選ぶ';
    back.setAttribute('aria-label', 'ログイン方法を選ぶ画面へ戻る');
    back.addEventListener('click', backToLoginSelect);
    leftHeader.prepend(back);
  }
}

// nl-auth のルートを監視して画面遷移のたびに翻訳する。
// 書き換え中は observer を止め、自身の変更で再発火しないようにする。
function observeNostrLogin(root: ShadowRoot): void {
  const options: MutationObserverInit = {
    childList: true,
    subtree: true,
    characterData: true
  };
  const observer = new MutationObserver(() => {
    observer.disconnect();
    translateNostrLogin(root);
    observer.observe(root, options);
  });
  translateNostrLogin(root);
  observer.observe(root, options);
}

// ログイン中の pubkey（null = 未ログイン）
const _pubkey = writable<string | null>(null);

// 取得済みプロフィール
const _profile = writable<UserProfile | null>(null);

// ログイン状態の現在ユーザー（既存コードとの互換性を保つ）
export const currentUser = derived([_pubkey, _profile], ([$pubkey, $profile]) => {
  if (!$pubkey) return null;
  if ($profile?.pubkey === $pubkey) return $profile;
  try {
    return { pubkey: $pubkey, npub: nip19.npubEncode($pubkey) } as UserProfile;
  } catch {
    return null;
  }
});

let _profileSub: Subscription | null = null;

function handleLogin(npub: string): void {
  try {
    const decoded = nip19.decode(npub);
    if (decoded.type !== 'npub') return;
    const pk = decoded.data;
    _profileSub?.unsubscribe();
    _pubkey.set(pk);
    _profile.set(null);
    _profileSub = fetchProfiles([pk]).subscribe((profile) => {
      // 複数リレーから kind:0 が届いた場合、created_at が最も新しいものを採用する
      _profile.update((existing) =>
        !existing || (profile.createdAt ?? 0) >= (existing.createdAt ?? 0) ? profile : existing
      );
    });
  } catch {
    // 無効な npub
  }
}

let _nlLogout: (() => Promise<void>) | null = null;

// 本物のブラウザ拡張機能への参照（Svelte ストアで公開してモーダルのボタンを reactive に制御）
type NostrProvider = { getPublicKey: () => Promise<string> };
function winNostr(): NostrProvider | null {
  return (window as Window & { nostr?: NostrProvider }).nostr ?? null;
}
const _extStore = writable<NostrProvider | null>(null);
export const nostrExtension = { subscribe: _extStore.subscribe };
export const getNostrExtension = () => get(_extStore);

// ブラウザ拡張（NIP-07）でログインする。
//
// nos2x などの拡張は、自身が注入した window.nostr 上に保留リクエスト表
// （nos2x の場合 window.nostr._requests）を持ち、getPublicKey() 等の応答が
// postMessage で届いたときに window.nostr.<内部状態>[id] を参照して解決する。
// 一方 nostr-login は init() 時に window.nostr を自前プロキシへ差し替えるため、
// その状態のまま拡張の getPublicKey() を直接呼ぶと、応答到着時に拡張側の
// リスナーがプロキシ（_requests を持たない）を参照して
//   TypeError: Cannot read properties of undefined (reading '<id>')
// で落ち、Promise が解決されずログインモーダルが固まる。
//
// そこで拡張のメソッドを呼ぶ直前に window.nostr を本物の拡張へ戻しておく。
// その後 setAuth({ method: 'extension' }) 内の setExtensionReadPubkey も
// window.nostr を拡張へ向けてから読み直すため、ログインが正しく完了する。
export async function loginWithExtension(): Promise<void> {
  const ext = get(_extStore);
  if (!ext) throw new Error('ブラウザ拡張機能が見つかりません');

  (window as unknown as { nostr?: NostrProvider }).nostr = ext;
  const pubkey = await ext.getPublicKey();
  if (!pubkey) throw new Error('公開鍵を取得できませんでした');

  const { setAuth } = await import('@konemono/nostr-login');
  await setAuth({ type: 'login', method: 'extension', pubkey });
}

export function logout(): void {
  _profileSub?.unsubscribe();
  _profileSub = null;
  _pubkey.set(null);
  _profile.set(null);
  _nlLogout?.();
}

// ログイン状態の確認（nostr-login の初期化）が済んだか。済むまでは「未ログイン」と決めつけない
// （ログイン中の人にも、開いた直後に「ログインが必要です」と出てしまう）。
const _authReady = writable(false);
export const authReady = { subscribe: _authReady.subscribe };

// ページ読み込み時に一度だけ呼ぶ（+layout.svelte の onMount から）
export async function initAuth(): Promise<void> {
  try {
    await initNostrLogin();
  } catch (e) {
    console.error('[initAuth]', e);
  } finally {
    _authReady.set(true);
  }
}

async function initNostrLogin(): Promise<void> {
  setupNostrLoginStyles();

  // init() 実行前に存在するなら捕捉
  const earlyExt = winNostr();
  if (earlyExt) _extStore.set(earlyExt);

  const { init, logout: nlLogout } = await import('@konemono/nostr-login');
  _nlLogout = nlLogout;

  // モジュール読み込み中に拡張が注入された場合も捕捉
  const lateExt = winNostr();
  if (lateExt && !get(_extStore)) _extStore.set(lateExt);

  await init({
    noBanner: true,
    // 30078 + nip44_* は設定の同期（NIP-78 / 自分宛ての NIP-44 暗号化）用
    perms:
      'sign_event:30023,sign_event:5,sign_event:1,sign_event:7,sign_event:30078,nip44_encrypt,nip44_decrypt',
    methods: ['connect', 'extension', 'nsec'],
    theme: 'default',
    title: 'まとめたーにログイン',
    description: '無料・メールアドレス不要でアカウントを作れます',
    darkMode: window.matchMedia('(prefers-color-scheme: dark)').matches,
    onAuth: (npub, options) => {
      if (options.type === 'login' || options.type === 'signup') {
        handleLogin(npub);
      } else if (options.type === 'logout') {
        _pubkey.set(null);
        _profile.set(null);
      }
    }
  });

  // init() 後 window.nostr はプロキシ。プロキシを誤って保存していたら消す
  const nlProxy = winNostr();
  if (get(_extStore) === nlProxy) _extStore.set(null);

  // init() 後に遅延注入される拡張機能を監視する
  // nostr-login の startCheckingExtension が拡張を検出して win.nostr を切り替える瞬間を捉える
  try {
    let _winNostr: NostrProvider | null = nlProxy;
    Object.defineProperty(window, 'nostr', {
      configurable: true,
      enumerable: true,
      get: () => _winNostr,
      set: (v: NostrProvider | null) => {
        _winNostr = v;
        if (v && v !== nlProxy) {
          // プロキシ以外がセットされた = 本物の拡張機能
          _extStore.set(v);
        }
      }
    });
  } catch {
    // defineProperty が使えない環境ではポーリングにフォールバック
    let polls = 0;
    const id = setInterval(() => {
      const cur = winNostr();
      if (cur && cur !== nlProxy) _extStore.set(cur);
      if (++polls >= 50) clearInterval(id); // 10秒で打ち切り
    }, 200);
  }
}
