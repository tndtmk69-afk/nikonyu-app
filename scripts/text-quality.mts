import { GEMINI_MODELS, generateJson } from '../src/server/gemini.ts';

// AIが書いた記事に、文字化けや意味の通らない日本語が混ざっていないかを調べる。
// Flash-Lite は、まれに崩れた文章（「海外」が「栰外」になる、ひらがなの羅列になるなど）を返すことがある。
// 取り込みスクリプト（scripts/ingest.mts）から使うので、このファイルでは "@/..." の別名を使わない。

export type ArticleText = { region: string; title: string; lead: string; summary: string[]; body: string[] };

// 日本語でふつうに使う漢字（JIS第一・第二水準）。人名などで使う数文字だけ足しておく
let jisKanji: Set<string> | null = null;
function isJisKanji(ch: string) {
  if (!jisKanji) {
    jisKanji = new Set('髙﨑塡剝頰𠮟德');
    const decoder = new TextDecoder('euc-jp', { fatal: true });
    for (let row = 0xa1; row <= 0xf4; row++) {
      for (let cell = 0xa1; cell <= 0xfe; cell++) {
        try {
          jisKanji.add(decoder.decode(new Uint8Array([row, cell])));
        } catch {
          // 文字が割り当てられていない場所
        }
      }
    }
  }
  return jisKanji.has(ch);
}

// 国名だけの地域は「海外・」を付けてそろえる（「イギリス」→「海外・イギリス」）
export function normalizeRegion(region: string) {
  const r = region.trim();
  if (/^(海外|日本|国内)/.test(r)) return r;
  return /^(韓国|中国|台湾|香港|世界各地|[ァ-ヴー]+)/.test(r) ? `海外・${r.replace(/（海外メディアより）$/, '')}` : r;
}

// 決まったルールで分かる崩れ方。問題があれば理由を、なければ null を返す
export function brokenReason(a: ArticleText): string | null {
  const body = a.body.join('');
  const all = [a.region, a.title, a.lead, ...a.summary, ...a.body].join('\n');
  if (!/^(海外|日本|国内)/.test(a.region)) return `地域がおかしい（${a.region}）`;
  if (body.length < 60) return `本文が短すぎる（${body.length}字）`;
  if (a.title.length < 8 || a.lead.length < 12 || a.summary.some((s) => s.length < 6)) return '見出しや要約が短すぎる';
  if (!/(です|ます|でした|ました|ません)/.test(body)) return '「です・ます」の文になっていない';
  const odd = [...new Set(all)].filter((ch) => /\p{Script=Han}/u.test(ch) && !isJisKanji(ch));
  if (odd.length) return `日本語で使わない漢字がある（${odd.join('')}）`;
  const mixed = all.match(/[ぁ-ん][ァ-ヴ][ぁ-ん]/);
  if (mixed) return `ひらがなとカタカナが不自然に混ざっている（${mixed[0]}）`;
  if (/[\u0400-\u04FF\u0600-\u06FF\u0900-\u0DFF\u0E00-\u0E7F\uAC00-\uD7AF\uFFFD]/.test(all)) return '日本語でない文字が混ざっている';
  return null;
}

const PROOFREAD_SYSTEM = `日本語のニュース記事の校正者です。番号付きの記事を読み、文章が壊れているものだけを探してください。
壊れているとは：文字化け、存在しない言葉、意味の通らないひらがなの羅列、でたらめな漢字、文として成り立たない文があること。
例：「兵十鉅あることから、5万ドルの賢金をゲット」「ばす停で土に座る少女へ、旺いでづきちとしたベンチの贈り物」
次のものは壊れていない：少しかたい・不自然なだけの表現、外国の人名や地名、商品名や作品名、言葉遊び、珍しいが正しい言葉。
壊れている記事ごとに、番号（index）と、壊れている部分をそのまま書き写したもの（quote、30文字以内）を答えてください。なければ空の配列にします。`;

// ルールでは分からない崩れ方を、AIに読んで探してもらう。壊れている記事の番号と、その部分を返す
export async function proofread(articles: ArticleText[]): Promise<Map<number, string>> {
  const { broken } = await generateJson<{ broken: { index: number; quote: string }[] }>({
    model: GEMINI_MODELS.fast,
    system: PROOFREAD_SYSTEM,
    input: articles.map((a, i) => `【${i}】${a.title}\n${a.lead}\n${a.summary.join('\n')}\n${a.body.join('\n')}`).join('\n\n'),
    schema: {
      type: 'object',
      properties: {
        broken: {
          type: 'array',
          maxItems: articles.length,
          items: {
            type: 'object',
            properties: { index: { type: 'integer' }, quote: { type: 'string', maxLength: 40 } },
            required: ['index', 'quote'],
          },
        },
      },
      required: ['broken'],
    },
    maxOutputTokens: 1024,
  });
  return new Map(broken.filter((b) => articles[b.index]).map((b) => [b.index, b.quote]));
}
