// 写真を AI に実際に見てもらう。
// findFocus：縦長に切り抜いて大きく見せるとき、主役が切れないように、中心にする横の位置を決める
// isUsablePhoto：記事の途中に入れる資料写真として、見た目に問題がないかを確かめる
import { GEMINI_MODELS, generateJson } from '../src/server/gemini.ts';

const SYSTEM = `ニュースアプリの編集者です。横長の写真を、縦長（幅3：高さ4）に切り抜いて大きく見せます。
切り抜きの中心にする横の位置 x を、0（左端）から100（右端）の整数で答えてください。
- 主役（人や動物の顔、物、建物）が切れずに入る位置にする。
- 2枚以上の写真が左右に並んだ画像のときは、継ぎ目が入らないように、主役がいちばんよく分かる1枚を選び、その1枚の中心を答える。`;

async function load(src: string) {
  const res = await fetch(src, { headers: { 'User-Agent': 'nikonyu-prototype/0.1 (https://nikonyu.expo.app)' }, signal: AbortSignal.timeout(20_000) });
  const mimeType = (res.headers.get('content-type') ?? '').split(';')[0];
  if (!res.ok || !/^image\/(jpeg|png|webp)$/.test(mimeType)) throw new Error(`写真を読めませんでした（${res.status} ${mimeType}）`);
  return { data: Buffer.from(await res.arrayBuffer()).toString('base64'), mimeType };
}

export async function findFocus(src: string, title: string): Promise<number> {
  const { x } = await generateJson<{ x: number }>({
    model: GEMINI_MODELS.fast,
    system: SYSTEM,
    input: `記事の見出し：${title}`,
    image: await load(src),
    schema: { type: 'object', properties: { x: { type: 'integer' } }, required: ['x'] },
    maxOutputTokens: 1024,
  });
  return Math.min(100, Math.max(0, Math.round(x)));
}

const USABLE_SYSTEM = `ニュースアプリの写真担当です。記事の途中に大きく入れる資料写真として、この写真を使ってよいかを判断します。
次のどれかに当てはまれば ok を false にしてください：
- 古い資料のスキャン、白黒写真、余白や枠や書き込みがある、図・地図・絵・書類である
- ぼやけている、暗くて何が写っているか分からない、ほとんどが文字や看板である
- 知らない人の顔が大きく写っている、暗い・怖い・悲しい印象がある
- 説明（caption）と写っているものが違う、記事の内容と関係がない`;

export async function isUsablePhoto(src: string, title: string, caption: string): Promise<boolean> {
  const { ok } = await generateJson<{ ok: boolean }>({
    model: GEMINI_MODELS.fast,
    system: USABLE_SYSTEM,
    input: `記事の見出し：${title}\n説明：${caption}`,
    image: await load(src),
    schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
    maxOutputTokens: 1024,
  });
  return ok;
}
