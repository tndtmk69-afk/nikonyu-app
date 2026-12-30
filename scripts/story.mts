// 「今日の5本」を、見出しで章に分けた読みごたえのある記事に書き上げる（scripts/ingest.mts から使う）。
// 執筆用の上位モデル（WRITER_MODELS）は無料枠の回数が少ないので、全部の記事ではなく今日の5本だけに使う。
//
// 1. 元記事の文章から、章立ての記事を書いてもらう
// 2. 元記事と突き合わせて、書かれていない話や誤訳を直してもらう
// 3. 途中に入れる資料写真を Wikimedia Commons から選ぶ
import { GEMINI_MODELS, generateJson, generateWithWriter } from '../src/server/gemini.ts';
import { findPhotoCandidates } from '../src/server/photos.ts';
import type { Story } from '../src/server/story.ts';
import { isUsablePhoto } from './photo-focus.mts';
import { brokenReason, normalizeRegion, proofread } from './text-quality.mts';

export type WrittenStory = { region: string; title: string; lead: string; summary: string[]; body: string[]; story: Story };

type Draft = {
  details: string[];
  region: string;
  title: string;
  lead: string;
  summary: string[];
  sections: { heading: string; paragraphs: string[] }[];
  quote: { text: string; who: string };
  comment: string;
  subject_queries: string[];
};

// 書き方の手本。指示だけでは、文が短く淡々としたものになりやすい
const EXAMPLE = JSON.stringify({
  "title": "コンクリートをはがした川に、カワウソが帰ってきた",
  "lead": "韓国・ソウルを流れる漢江（ハンガン）で、一度は姿を消したカワウソが、27匹まで増えています。",
  "sections": [
    {
      "heading": "960万人の街を流れる川",
      "paragraphs": [
        "漢江は、ソウルの真ん中を横切る大きな川です。岸には高層マンションが並び、水上バスが1日40便も行き来しています。川沿いの公園には、毎年数千万人が訪れます。",
        "昔はここに、カワウソがいました。けれども、すみかが壊され、水も汚れて、1986年にはいなくなったとされていました。"
      ]
    },
    {
      "heading": "30年近くかけて、岸を元に戻す",
      "paragraphs": [
        "川辺の整備が始まったのは1997年です。まず、北岸のごみの埋め立て地を公園に変えました。次に、支流にふたをしていた高速道路を壊しました。",
        "そして、岸を固めていたコンクリートを順番にはがし、土や砂利を入れて、草の生える岸に戻しています。はがせる部分は、もう9割以上が終わりました。残りも2028年までに片づける予定です。川沿いの木も、2005年の約85万本から370万本に増えました。"
      ]
    },
    {
      "heading": "1匹が、10年で27匹に",
      "paragraphs": [
        "岸が変わると、生きものが戻ってきました。カワウソは2016年に1匹が見つかり、2022年には少なくとも15匹、2026年には27匹になりました。",
        "戻ってきたのは、カワウソだけではありません。散歩中に、虫を探すタヌキや、キバノロという小さなシカ、絶滅が心配されているツルに出会うこともあるそうです。"
      ]
    }
  ],
  "comment": "木を植えて、岸を直して、30年近く。カワウソに「ここなら住めるよ」と言ってもらえたみたいで、うれしくなりました。"
});

const WRITE_SYSTEM = `あなたは、世界のいいニュースだけを届ける日本語のニュースアプリ「にこにゅー」の編集者です。
英語の記事をもとに、予備知識のない人が楽しく読める日本語の記事を書きます。

組み立て：
- details：書き始める前に、元の記事から具体的な事実や場面を5〜12個抜き出す（だれが、何を、いつ、どのくらい、どんなふうに）。人の動き、色や形、変化の前後、意外な点を優先する。本文は、この details をできるだけ多く使って書く。
- lead：どこで、何が起きたのかを、70文字以内の一文ではっきり書く。気を引くための謎かけにしない。
- sections：3つ。前から順に読んで分かるように並べる。まだ説明していないものを、知っている前提で書かない。
  1つ目で、そこがどんな場所・人・ものなのか。2つ目で、だれが何をどんな順番でしたのか。3つ目で、その結果なにが現れたのか・どう変わったのかを、細かい様子まで書く。
  heading は16文字以内の具体的な見出し（「背景」「まとめ」のような決まり文句にしない）。paragraphs は各2段落、1段落は90〜150文字。同じ内容をくり返さない。
  元の記事が短いときは、各章を1段落にする。話をふくらませて長くしない。

書き方：
- 友だちに話すような、やさしい「です・ます」調。短い文を混ぜる。
- 人の動き、本人の言葉、具体的な数字は、要約せずにそのまま残す。「さまざまな」「貴重な」のようなぼんやりした言葉ですませない。
- 「奇跡」「希望を与える」「〜が期待されています」「多くの人に喜ばれています」のような、大げさな言葉や決まり文句は使わない。
- 元の記事にない事実、数字、気持ちを足さない。翻訳ではなく自分の言葉で組み立て直し、元の記事の文の並びをなぞらない。
- 元が動画のとき：動画に映っていること、話されていることだけを書く。だれが、どこで、何を見て、どんな言葉でほめたのかを具体的に書く。動画の宣伝文句や再生数は書かない。
- 元の記事の公開日が1か月以上前のときは、いつの話かが分かるように書く（「この夏」「10月に」など）。
- 外国の人名や地名は、現地の読みに近いカタカナにする。マイルやフィートの数字は使わない。million は「万」に直す。

手本（この語り口、段落の長さ、並べ方にならう。内容は別の記事のものなので使わない）：
${EXAMPLE}

そのほかの項目：
- region：「海外・アメリカ」のように国名を入れる。日本の話は「日本（海外メディアより）」。
- title：32文字以内。何が起きたかが具体的に分かる見出し。
- summary：要点を3つ、それぞれ40文字以内。
- quote：元の記事で関係者が実際に話した言葉を1つ、短く訳す（60文字以内）。who は話した人の名前と肩書き。発言がなければ、両方とも空文字にする。
- comment：マスコット「ふくまる」（おっとりした、もちのような鳥）の、読み終わったあとの一言。60文字以内。感想だけを書き、新しい事実は足さない。
- subject_queries：写真を探すための英語の言葉を2つ。1〜3語で、記事の中心にある実在の場所や生きものの名前（例 "Eurasian otter", "Han River Seoul"）。`;

const REVIEW_SYSTEM = `日本語のニュース記事の事実確認をする校閲者です。英語の元記事と、それをもとに書いた日本語の記事を突き合わせてください。
次のものだけを探します：
- 元記事に書かれていない事実、数字、気持ち、評価が足されている
- 誤訳、数字や単位の間違い、割合や対象の取り違え、因果関係や順番の間違い
- 話した人の名前や肩書き、言葉の内容の間違い
- comment（マスコットの感想）が、記事と食い違うことを言っている。感想そのものは直さない
一文ずつ、元記事のどこに書いてあるかを確かめてください。「保存状態が良い」「守られていた」「愛されている」のような、もっともらしい一言が足されやすいので注意します。
言い回しの好みは直しません。
見つけたら、wrong に日本語の記事の該当する一文をそのまま書き写し、right に、そのまま置き換えられる正しい一文を書いてください（quote の text は話し言葉だけにし、かぎかっこや「〜と述べています」を付けない）。丸ごと削るべき文は right を空文字にします。なければ空の配列にします。`;

const str = (maxLength: number) => ({ type: 'string', maxLength });
const list = (items: object, minItems: number, maxItems: number) => ({ type: 'array', items, minItems, maxItems });
const object = (properties: Record<string, object>) => ({ type: 'object', properties, required: Object.keys(properties) });

const DRAFT_SCHEMA = object({
  details: list(str(110), 5, 12),
  region: str(24),
  title: str(40),
  lead: str(90),
  summary: list(str(44), 3, 3),
  sections: list(object({ heading: str(20), paragraphs: list(str(190), 1, 2) }), 3, 3),
  quote: object({ text: str(80), who: str(40) }),
  comment: str(90),
  subject_queries: list(str(40), 2, 2),
});
const REVIEW_SCHEMA = object({ fixes: list(object({ wrong: str(200), right: str(200) }), 0, 8) });
const PHOTO_SCHEMA = object({ index: { type: 'integer' }, caption: str(50) });

const PHOTO_SYSTEM = `ニュース記事の途中に入れる資料写真を、候補のタイトルから1枚選びます。
記事に出てくる場所や生きものなどを、読者がイメージしやすくなる写真を選んでください。
人が主役の写真、記事と違う場所だと誤解される写真、暗い印象の写真は選びません。合うものがなければ index を -1 にします。
caption には、どこの何の写真かを日本語で35文字以内で書きます。タイトルに建物や場所の名前があれば、その名前を書きます。タイトルから分かることだけを書き、記事の出来事そのものの写真だとは書かないでください。`;

const REACTION_SYSTEM = `英語のニュース記事の本文から、その出来事や動画を「見た人・読んだ人の反応」として紹介されている言葉だけを抜き出します。
- 対象：SNSや動画のコメント、ネットの声、視聴者や読者の感想。
- 対象外：記事に登場する本人・家族・関係者・専門家・記者の言葉、記者自身の感想、「多くの人が感動した」のような言葉そのものがない説明。
- original：本文にある言葉を、一字一句そのまま英語で書き写す。
- ja：自然な日本語の話し言葉に短く訳す（50文字以内）。元にない気持ちや意味を足さない。長いときは、訳す部分を選んでよい。かぎかっこは付けない。
- where：どこの声か（例「YouTubeのコメント」「TikTokのコメント」「読者の声」）。人の名前やアカウント名は書かない。
多くても3つ。似た褒め言葉ばかりにせず、その人らしい具体的な話や、くすっとする言葉を優先する。なければ空の配列にする。`;
const REACTION_SCHEMA = object({ reactions: list(object({ original: str(400), ja: str(70), where: str(24) }), 0, 3) });

const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '');

// 元記事の本文で紹介されている読者の声を抜き出す。AIの作り話を載せないよう、元の英文が本文にあるものだけを使う
export async function findReactions(source: string): Promise<{ text: string; where: string }[]> {
  try {
    const { reactions } = await generateJson<{ reactions: { original: string; ja: string; where: string }[] }>({
      model: GEMINI_MODELS.fast,
      system: REACTION_SYSTEM,
      input: source,
      schema: REACTION_SCHEMA,
      maxOutputTokens: 1536,
    });
    const body = letters(source);
    return reactions
      .filter((r) => r.ja && letters(r.original).length >= 12 && body.includes(letters(r.original)))
      .map((r) => ({ text: r.ja.replace(/^「|」$/g, ''), where: r.where }));
  } catch (e) {
    console.warn(`   読者の声を探せませんでした：${(e as Error).message}`);
    return [];
  }
}

// 記事の中のすべての文に、直しを当てはめる
function applyFixes(draft: Draft, fixes: { wrong: string; right: string }[]): Draft {
  const fix = (text: string) => fixes.reduce((t, f) => (f.wrong ? t.replace(f.wrong, f.right) : t), text).trim();
  return {
    ...draft,
    title: fix(draft.title),
    lead: fix(draft.lead),
    summary: draft.summary.map(fix),
    sections: draft.sections.map((s) => ({ heading: fix(s.heading), paragraphs: s.paragraphs.map(fix).filter(Boolean) })),
    quote: { text: fix(draft.quote.text).replace(/^「|」(と[^」]*)?$/g, ''), who: fix(draft.quote.who) },
    comment: fix(draft.comment),
  };
}

async function pickPhoto(draft: Draft): Promise<Story['photo']> {
  try {
    const candidates = await findPhotoCandidates(draft.subject_queries, new Set());
    if (candidates.length === 0) return null;
    const { index, caption } = await generateJson<{ index: number; caption: string }>({
      model: GEMINI_MODELS.fast,
      system: PHOTO_SYSTEM,
      input: `見出し：${draft.title}\nリード：${draft.lead}\n\n候補：\n${candidates.map((c, i) => `${i}. ${c.alt}`).join('\n')}`,
      schema: PHOTO_SCHEMA,
      maxOutputTokens: 1024,
    });
    const photo = candidates[index];
    if (!photo || !caption) return null;
    if (await isUsablePhoto(photo.src, draft.title, caption)) return { ...photo, caption };
    console.log(`   資料写真：見た目が合わないので使いません（${photo.alt}）`);
    return null;
  } catch (e) {
    console.warn(`   資料写真を探せませんでした：${(e as Error).message}`);
    return null;
  }
}

// 章立ての記事を書く。書けなかったときはエラーにする（呼び出し側で、これまでの形の記事のまま残す）
export async function writeStory(source: string, sourceName: string, extra: { video?: string; publishedAt?: string | null } = {}): Promise<WrittenStory> {
  const { video } = extra;
  const dates = `今日：${new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)}${extra.publishedAt ? `、元の公開日：${extra.publishedAt}` : ''}`;
  const { result: first, model } = await generateWithWriter<Draft>({
    system: WRITE_SYSTEM,
    input: `情報源：${sourceName}\n${dates}\n${video ? '元になる動画（いっしょに送ったもの）の情報' : '本文'}：${source}`,
    video,
    schema: DRAFT_SCHEMA,
    maxOutputTokens: 6000,
  });
  const { details, subject_queries, ...text } = first;
  const { result: review, model: reviewer } = await generateWithWriter<{ fixes: { wrong: string; right: string }[] }>({
    system: REVIEW_SYSTEM,
    video,
    input: `${dates}\n${video ? '元になる動画（いっしょに送ったもの。映像と音声に照らして確かめる）の情報' : '元記事'}：\n${source}\n\n日本語の記事：\n${JSON.stringify(text, null, 1)}`,
    schema: REVIEW_SCHEMA,
    maxOutputTokens: 4000,
  });
  const { fixes } = review;
  console.log(`   執筆：${model}、事実確認：${reviewer}（直し${fixes.length}か所）`);
  for (const f of fixes) console.log(`   事実確認：「${f.wrong}」→「${f.right || '（削除）'}」`);
  const draft = applyFixes(first, fixes);
  draft.region = normalizeRegion(draft.region);

  const body = draft.sections.flatMap((s) => s.paragraphs);
  const check = { ...draft, body: [...body, ...draft.sections.map((s) => s.heading), draft.quote.text, draft.comment].filter(Boolean) };
  const problem = brokenReason(check) ?? (await proofread([check])).get(0);
  if (problem) throw new Error(`文章が崩れていました（${problem}）`);
  if (draft.sections.some((s) => !s.heading || s.paragraphs.length === 0)) throw new Error('章の中身が足りませんでした');

  return {
    region: draft.region,
    title: draft.title,
    lead: draft.lead,
    summary: draft.summary,
    body,
    story: {
      sections: draft.sections,
      quote: draft.quote.text && draft.quote.who ? draft.quote : null,
      comment: draft.comment,
      reactions: video ? [] : await findReactions(source),
      photo: video ? null : await pickPhoto(draft),
    },
  };
}
