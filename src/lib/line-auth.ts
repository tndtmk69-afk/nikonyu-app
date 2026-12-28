import type { LoginResponse } from '@/lib/api-types';
import { setSession } from '@/state/nikonyu-store';

// LINEのチャネルIDは公開されても問題ない値なので、EXPO_PUBLIC_ でクライアントに渡す。
// チャネルシークレットはサーバー側（src/app/api/line/login+api.ts）だけで読む。
export const LINE_CHANNEL_ID = process.env.EXPO_PUBLIC_LINE_CHANNEL_ID ?? '';

export const lineDiscovery = {
  authorizationEndpoint: 'https://access.line.me/oauth2/v2.1/authorize',
};

export type LineProfile = {
  userId: string;
  name: string;
  picture?: string;
};

// LINEから受け取った認可コードをサーバーに渡して、ログインを終える
export async function finishLogin(body: { code: string; redirectUri: string; codeVerifier: string; nonce: string }) {
  const res = await fetch('/api/line/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as LoginResponse & { error?: string };
  if (!res.ok) throw new Error(data.error);
  setSession({ token: data.token, profile: { userId: data.userId, name: data.name, picture: data.picture } });
}

// ---- Web版：同じ画面のままLINEに移り、/callback に戻ってくる ----
// 別ウィンドウで開くと、スマホで「LINEアプリでログイン」を使ったときに新しいタブで戻ってきて、元の画面に結果を渡せない。
// そこで、確認に使う値をブラウザに保存しておき、どのタブで戻ってきても続きができるようにする。

type PendingLogin = { state: string; codeVerifier: string; nonce: string; redirectUri: string; from: string; at: number };
const PENDING_KEY = 'nikonyu.login';
const PENDING_MS = 15 * 60_000;

// 戻り先は、このサイトの中のページだけにする
export const safeFrom = (from: unknown) => (typeof from === 'string' && /^\/(?![/\\])/.test(from) ? from : '/');

export function startWebLogin(url: string, pending: Omit<PendingLogin, 'at'>, withoutApp: boolean) {
  window.localStorage.setItem(PENDING_KEY, JSON.stringify({ ...pending, at: Date.now() } satisfies PendingLogin));
  // disable_auto_login：LINEアプリに切り替えず、メールアドレスやQRコードでログインする
  window.location.assign(withoutApp ? `${url}&disable_auto_login=true` : url);
}

// /callback で続きを行い、元いたページのパスを返す
export async function completeWebLogin(search: string): Promise<string> {
  const params = new URLSearchParams(search);
  const saved = window.localStorage.getItem(PENDING_KEY);
  window.localStorage.removeItem(PENDING_KEY); // 認可コードも控えも1回しか使わない
  const pending = saved ? (JSON.parse(saved) as PendingLogin) : null;

  if (params.get('error')) throw new Error(params.get('error') === 'access_denied' ? 'ログインがキャンセルされました' : 'LINEでログインできませんでした');
  const code = params.get('code');
  if (!code) throw new Error('LINEから必要な情報が届きませんでした');
  if (!pending || Date.now() - pending.at > PENDING_MS) {
    throw new Error('ログインを始めたときと別のブラウザに戻ってきたか、時間がたちすぎたため、続けられませんでした');
  }
  if (params.get('state') !== pending.state) throw new Error('ログインの確認に失敗しました');

  await finishLogin({ code, redirectUri: pending.redirectUri, codeVerifier: pending.codeVerifier, nonce: pending.nonce });
  return safeFrom(pending.from);
}
