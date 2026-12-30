// 海外のいいニュースを取り込むスクリプト。
//   npm run ingest              … 各情報源の新しい記事を判定・要約して保存し、今日の5本を選ぶ
//   npm run ingest -- --limit 6 … AIに送る記事の数を減らす（無料枠の上限対策）
//   npm run ingest -- --dry-run … 保存せずに結果だけ表示する
//   npm run ingest -- --refresh-today … 今日の5本を、新しく取り込んだ記事を優先して選び直す
//   npm run ingest -- --stories … 今日の5本のうち、まだ章立てになっていない記事を書き上げる
//   npm run ingest -- --stories --ids a,b … 指定した記事を章立てで書き直す
//   npm run ingest -- --past … 一覧に出ている過去の記事のうち、まだ章立てになっていないものを書き上げる
//   npm run ingest -- --video … 外国の人が日本をほめている動画を1本、記事にする（YOUTUBE_API_KEY が必要）
//   npm run ingest -- --preview-picks … いま今日の5本を選ぶとどうなるかを表示する（保存しない）
//   npm run ingest -- --photos-only … 記事は取り込まず、画像のない記事に画像を付ける
//   npm run ingest -- --photos-only --redo … 画像のある記事も含めて、画像を付け直す
//   npm run ingest -- --rewrite … 取り込み済みの記事を、元記事を読み直して書き直す（画像も付け直す）
//   npm run ingest -- --rewrite --ids a,b … 指定した記事だけを書き直す（画像はそのまま）
//
// 1. RSS から新しい記事を集める（判定済みのURLは飛ばす）
// 2. 元記事のページを読み、Gemini が掲載基準で「載せる・載せない」とカテゴリを決め、日本語の記事を書く。
//    文章が崩れていないかを調べ、崩れていたら書き直してもらう（scripts/text-quality.mts）
// 3. 画像を付けて Supabase に保存し、今日の5本がまだなければ選ぶ。画像は次の順に試す：
//    元記事の写真 → 記事に出てくる実在の場所・生きものの写真（Wikimedia Commons）→ AIで作った画像
//    → 雰囲気の合う Commons の写真 → 挿絵
// 4. 今日の5本を、上位のAIで章立ての記事に書き上げる（scripts/story.mts）。
//    無料枠が残っていれば、一覧に出ている過去の記事も書き上げる
import { createClient } from '@supabase/supabase-js';
import { XMLParser } from 'fast-xml-parser';

import { GEMINI_MODELS, generateJson, generateWithWriter, isBusy, tokenUsage } from '../src/server/gemini.ts';
import { generateImage, IMAGE_PROMPT_RULE, isAiImageConfigured } from '../src/server/ai-image.ts';
import { findPhotoCandidates, PHOTO_QUERY_RULE, type ArticlePhoto } from '../src/server/photos.ts';
import { findFocus } from './photo-focus.mts';
import type { Story } from '../src/server/story.ts';
import { writeStory } from './story.mts';
import { chooseVideo, findVideos, isYouTubeConfigured, videoImage, videoNames, videoUrl, writeVideoStory } from './videos.mts';
import { brokenReason, normalizeRegion, proofread, type ArticleText } from './text-quality.mts';

// 各情報源の新しい記事から交互に判定する。同じ記事が複数のRSSにあっても、URLで重複を除く
const FEEDS: { name: string; url: string; backup?: boolean }[] = [
  { name: 'Good News Network', url: 'https://www.goodnewsnetwork.org/feed/' },
  { name: 'SoraNews24', url: 'https://soranews24.com/feed/' }, // にっぽん・くすっ
  { name: 'Good News Network', url: 'https://www.goodnewsnetwork.org/tag/japan/feed/' }, // にっぽん（日本の良い話だけ。数か月前のものもある）
  { name: 'Nippon.com', url: 'https://www.nippon.com/en/feed/' }, // にっぽん（文化や季節。政治や社会問題はAIが外す）
  { name: 'Positive News', url: 'https://www.positive.news/feed/' },
  { name: 'Good News Network', url: 'https://www.goodnewsnetwork.org/category/news/animals/feed/' }, // もふもふ
  { name: 'Good News Network', url: 'https://www.goodnewsnetwork.org/category/news/laughs/feed/' }, // くすっ
  { name: 'Sunny Skyz', url: 'https://www.sunnyskyz.com/rss_tebow.php' }, // ほっこり・もふもふ
  { name: 'Upworthy', url: 'https://www.upworthy.com/rss' }, // ほっこり
  { name: 'Good Good Good', url: 'https://www.goodgoodgood.co/articles/rss.xml' }, // すごい・ほっこり
  { name: 'Reasons to be Cheerful', url: 'https://reasonstobecheerful.world/feed/' }, // すごい
  // くすっ・もふもふ。ページの自動での読み取りを止めていて、RSSの短い紹介文しか使えないので、ほかの記事が足りない日だけ使う
  { name: 'UPI Odd News', url: 'https://rss.upi.com/news/odd_news.rss', backup: true },
];

// ニュースではない決まった連載やまとめ記事は、AIに送る前に見出しで外す
const SKIP_TITLES = [/^Good News in History/i, /^What went right this week/i];

const CATEGORIES = ['sugoi', 'hokkori', 'kusu', 'iyashi', 'mofu', 'nippon'] as const;
type Category = (typeof CATEGORIES)[number];

// 画像が見つからなかったときの挿絵（カテゴリごと）
const SCENE: Record<Category, { scene: string; caption: string }> = {
  sugoi: { scene: 'grad', caption: 'イメージ：がんばった人へのお祝い' },
  hokkori: { scene: 'letters', caption: 'イメージ：届いた手紙' },
  kusu: { scene: 'cat', caption: 'イメージ：のんびりしたネコ' },
  iyashi: { scene: 'aurora', caption: 'イメージ：夜空と山' },
  mofu: { scene: 'dog', caption: 'イメージ：子犬' },
  nippon: { scene: 'fuji', caption: 'イメージ：富士山' },
};

const SUBJECT_RULE = `subject_query：記事の中心に、実在する特定の場所・建物・生きものの種類・自然現象があれば、その英語の正式名（例："Hikone Castle", "Yellowstone National Park", "Aurora borealis", "Sea otter"）。写真を探すのに使う。人名、商品名、架空のキャラクターは入れない。特にないときは空文字。`;

const WRITING_RULE = `日本語の書き方：
- です・ます調。やさしく、読みやすい文で。誇張しない。
- 元の記事にない事実や数字を足さない。翻訳ではなく、元の記事の事実をもとに自分の言葉で組み立て直す。
- title：40文字以内。lead：60文字以内の一文。summary：記事の要点を3つ、それぞれ40文字以内。
- body：入力の「本文の目安」の字数で書く（目安の8割〜1.2倍）。目安は元の記事の長さから決めてある。
  長く書くときは、背景・経緯・くわしい様子・関係者の言葉・その後や広がりを盛り込む（水増しや繰り返しはしない）。
  元の記事に本当に情報が足りないときだけ、目安より短くしてよい。元の記事の文の並びをなぞらない。
  関係者の言葉は、短く要約して「〜と話しています」のように紹介する（長い引用はしない）。
  1段落は200文字以内。最初の段落で何が起きたかを伝え、そのあとで背景やくわしい様子、最後にその後や広がりを書く。
- region：「海外・アメリカ」「海外・イギリス」のように国名を入れる。日本の話は「日本（海外メディアより）」。`;

const SYSTEM = `あなたは、世界のいいニュースだけを届ける日本語のニュースアプリ「にこにゅー」の編集者です。
英語の記事を読み、掲載するかどうかを判断して、掲載する場合は日本語の記事を書きます。

掲載基準：
- 載せる：読み終わったときに気分が上向きになる話。災害の後の助け合いのように暗い背景があっても、話の中心が「人の温かさ」ならよい。
- 載せない：死亡や重い病気が話の中心のもの。政治や宗教が絡むもの。誰かを悪者にして成り立つ話（「○○に比べて△△は素晴らしい」など）。商品やサービスの宣伝。
- 迷ったら「この記事を読んだ後、誰かに話したくなるか？」で判断する。

カテゴリ（ひとつ選ぶ）：
- sugoi：偉業、挑戦、記録、発明
- hokkori：人の親切、家族、地域のつながり
- kusu：ちょっと笑える珍しい出来事
- iyashi：絶景、自然、静かで心が落ち着く話
- mofu：動物が主役の話
- nippon：海外のメディアが伝える、日本のいいところ（日本の人の行い、研究や技術の成果、文化、暮らし、動物など）。舞台が日本で、日本の人や団体が主役の記事は、ほかの分類にも合っていても nippon にする。日本が少し出てくるだけの記事は入れない。他の国と比べて下げる話は載せない

${WRITING_RULE}
- 載せない場合は accept=false にして、reason に理由を短く書く（ほかの項目は空でよい）。

${SUBJECT_RULE}

${IMAGE_PROMPT_RULE}

${PHOTO_QUERY_RULE}`;

// 文字列には必ず maxLength を付ける（付けないと同じ言葉を繰り返して止まらなくなる）
const IMAGE_PROMPT_SCHEMA = { type: 'string', maxLength: 500 };
const PHOTO_QUERIES_SCHEMA = { type: 'array', items: { type: 'string', maxLength: 40 }, minItems: 1, maxItems: 3 };
const SUBJECT_SCHEMA = { type: 'string', maxLength: 60 };
const SCHEMA = {
  type: 'object',
  properties: {
    accept: { type: 'boolean' },
    reason: { type: 'string', maxLength: 80 },
    category: { type: 'string', enum: [...CATEGORIES] },
    region: { type: 'string', maxLength: 20 },
    title: { type: 'string', maxLength: 40 },
    lead: { type: 'string', maxLength: 60 },
    summary: { type: 'array', items: { type: 'string', maxLength: 40 }, minItems: 3, maxItems: 3 },
    body: { type: 'array', items: { type: 'string', maxLength: 220 }, minItems: 1, maxItems: 6 },
    subject_query: SUBJECT_SCHEMA,
    image_prompt: IMAGE_PROMPT_SCHEMA,
    photo_queries: PHOTO_QUERIES_SCHEMA,
  },
  // 全部を必須にする（載せない記事でも埋めてもらい、こちらで無視する）。必須でないと、載せる記事でも項目が抜けることがある
  required: ['accept', 'reason', 'category', 'region', 'title', 'lead', 'summary', 'body', 'subject_query', 'image_prompt', 'photo_queries'],
};

type Judged = {
  accept: boolean;
  reason: string;
  category?: Category;
  region?: string;
  title?: string;
  lead?: string;
  summary?: string[];
  body?: string[];
  subject_query?: string;
  image_prompt?: string;
  photo_queries?: string[];
};

type ImagePlan = Pick<Judged, 'subject_query' | 'image_prompt' | 'photo_queries'>;

type Candidate = { feed: string; feedUrl: string; url: string; title: string; text: string; published: number };

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const REFRESH_TODAY = args.includes('--refresh-today');
const PHOTOS_ONLY = args.includes('--photos-only');
const REDO_PHOTOS = args.includes('--redo');
const REWRITE = args.includes('--rewrite');
const STORIES = args.includes('--stories');
const PAST = args.includes('--past');
const STARTED = Date.now();
const idsIndex = args.indexOf('--ids');
const IDS = idsIndex >= 0 ? args[idsIndex + 1].split(',') : null;
const limitIndex = args.indexOf('--limit');
const LIMIT = limitIndex >= 0 ? Number(args[limitIndex + 1]) : 18;
const WAIT_MS = 5000; // 無料枠の「1分あたりの回数」を超えないように、1件ごとに少し待つ
const USER_AGENT = 'nikonyu-prototype/0.1';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) fail('SUPABASE_URL と SUPABASE_SECRET_KEY を .env.local に書いてください');
if (!process.env.GEMINI_API_KEY) fail('GEMINI_API_KEY を .env.local に書いてください');
if (!isAiImageConfigured()) console.warn('△ CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN がないので、画像はAIで作りません');
const db = createClient(url!, key!, { auth: { persistSession: false } });

function fail(message: string): never {
  console.error(`✖ ${message}`);
  process.exit(1);
}

const wait = () => new Promise((r) => setTimeout(r, WAIT_MS));

const stripHtml = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#8217;|&rsquo;/g, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"')
    .replace(/&#\d+;/g, '')
    .replace(/\s+/g, ' ')
    .trim();

async function fetchFeed(feed: (typeof FEEDS)[number]): Promise<Candidate[]> {
  const res = await fetch(feed.url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`${feed.name}: HTTP ${res.status}`);
  const xml = new XMLParser({ ignoreAttributes: true }).parse(await res.text());
  const items = [xml?.rss?.channel?.item ?? []].flat();
  return items.map((item: Record<string, string>) => ({
    feed: feed.name,
    feedUrl: feed.url,
    url: String(item.link),
    title: stripHtml(String(item.title ?? '')),
    text: stripHtml(String(item['content:encoded'] ?? item.description ?? '')).slice(0, 12000),
    published: Date.parse(String(item.pubDate ?? '')) || 0,
  }));
}

const meta = (html: string, name: string) =>
  html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]+content=["']([^"']+)`, 'i'))?.[1] ??
  html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${name}["']`, 'i'))?.[1];

// 元記事のページから、本文の段落と、記事の写真（SNSでリンクを貼ったときに出る og:image）を読み取る
async function fetchArticlePage(pageUrl: string): Promise<{ text: string; image: string | null; publishedAt: string | null }> {
  const nothing = { text: '', image: null, publishedAt: null };
  try {
    const res = await fetch(pageUrl, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return nothing;
    const html = await res.text();
    const description = meta(html, 'og:description') ?? '';
    const paragraphs = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => stripHtml(m[1])).filter((p) => p.length > 40);
    const image = meta(html, 'og:image') ?? meta(html, 'twitter:image') ?? null;
    return { text: stripHtml([description, ...paragraphs].join(' ')).slice(0, 12000), image: image?.replace(/&amp;/g, '&') ?? null, publishedAt: meta(html, 'article:published_time')?.slice(0, 10) ?? null };
  } catch {
    return nothing;
  }
}

function articleId(c: Candidate) {
  let h = 0;
  for (const ch of c.url) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${h.toString(36)}`;
}

// 本文の字数の目安。英語の元記事の4分の1の字数を、300〜1000字の範囲で（翻訳にならない分量）
// 元の文章がとても短いとき（RSSの紹介文だけなど）に長く書かせると、元記事にない話を足してしまうので、短くする
const targetLength = (sourceText: string) =>
  sourceText.length < 800 ? 120 : Math.min(1000, Math.max(300, Math.round(sourceText.length / 4 / 50) * 50));

// 1分で500字読める目安
const readingMinutes = (body: string[]) => Math.max(1, Math.round(body.join('').length / 500));

// 記事を書いてもらい、文章が崩れていないかを確かめる。崩れていたら書き直してもらい、3回とも崩れていたら諦める
async function writeArticle(system: string, input: string): Promise<Judged> {
  let problem = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await wait();
    const judged = await generateJson<Judged>({ model: GEMINI_MODELS.smart, system, input, schema: SCHEMA, maxOutputTokens: 4096 });
    if (!judged.accept || !judged.title || !judged.lead || judged.summary?.length !== 3 || !judged.body?.length) return judged;
    judged.region = normalizeRegion(judged.region || '海外');
    const text = judged as ArticleText;
    const found = brokenReason(text) ?? (await proofread([text])).get(0);
    if (!found) return judged;
    problem = found;
    console.log(`   文章が崩れていたので書き直してもらいます：${problem}`);
  }
  throw new Error(`文章が3回とも崩れていました（${problem}）`);
}

// ---- 画像 ----

// 元記事の写真。ロゴや決まった画像（サイト共通の画像）は使わない。画像として開けるかも確かめる
async function sourcePhoto(image: string | null, article: { title: string; sourceUrl: string; sourceName: string }): Promise<ArticlePhoto | null> {
  if (!image || !/^https:\/\//.test(image) || /logo|icon|favicon|default|placeholder|avatar/i.test(image)) return null;
  try {
    const res = await fetch(image, { method: 'HEAD', headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(15_000) });
    const type = res.headers.get('content-type') ?? '';
    const size = Number(res.headers.get('content-length') ?? '0');
    if (!res.ok || !type.startsWith('image/') || (size > 0 && size < 15_000)) return null;
  } catch {
    return null;
  }
  console.log('   画像：元記事の写真を使います');
  return {
    id: `src:${image}`,
    src: image,
    alt: `元記事の写真：${article.title}`,
    creator: article.sourceName.replace(/（英語）$/, ''),
    license: '元記事より',
    licenseUrl: null,
    pageUrl: article.sourceUrl,
    source: true,
  };
}

// 作った画像を置く Supabase Storage のバケット（だれでも読める）
const IMAGE_BUCKET = 'article-images';
let bucketReady = false;

// AIで画像を作って Storage に置く。作れなかったら null
async function makeAiImage(prompt: string | undefined, article: { id: string; title: string }): Promise<ArticlePhoto | null> {
  if (!isAiImageConfigured() || !prompt) return null;
  if (DRY_RUN) {
    console.log(`   画像の指示文：${prompt}`);
    return null;
  }
  try {
    if (!bucketReady) {
      const { data } = await db.storage.getBucket(IMAGE_BUCKET);
      if (!data) {
        const { error } = await db.storage.createBucket(IMAGE_BUCKET, { public: true });
        if (error) throw new Error(`Storage のバケットを作れませんでした：${error.message}`);
      }
      bucketReady = true;
    }
    const { data, contentType, model } = await generateImage(prompt);
    const path = `${article.id}.${contentType.split('/')[1]}`;
    const { error } = await db.storage.from(IMAGE_BUCKET).upload(path, data, { contentType, upsert: true });
    if (error) throw new Error(`画像を保存できませんでした：${error.message}`);
    const { publicUrl } = db.storage.from(IMAGE_BUCKET).getPublicUrl(path).data;
    console.log(`   画像：AIで作りました（${model}）`);
    return {
      id: `ai:${article.id}`,
      src: `${publicUrl}?v=${Date.now()}`, // 作り直したときに古い画像が表示されないように
      alt: `AIで作ったイメージ画像：${article.title}`,
      creator: null,
      license: 'AI生成',
      licenseUrl: null,
      pageUrl: '',
      ai: true,
    };
  } catch (e) {
    console.warn(`   AIで画像を作れませんでした：${(e as Error).message}`);
    return null;
  }
}

// 写真の候補から、記事に合うものをAIに1枚選んでもらう
const PHOTO_PICK_SYSTEM = `ニュースアプリ「にこにゅー」の記事に添える写真を選びます。
候補の写真のタイトルを見て、記事の内容や雰囲気に一番合うものを1つ選び、その番号を index に入れてください。
選ばないもの：
- 人が主役に見える写真（集合写真、イベントの来場者など）
- 記事と違う国や場所の写真だと誤解されるもの（日本の記事に外国の名所など）
- 記事とほとんど関係のないもの、事故や軍事などの暗い印象のもの
合うものがなければ index を -1 にしてください。`;

// 同じ写真が続かないよう、最近の記事で使った写真は避ける
let usedPhotos: Set<string> | null = null;

async function pickPhoto(queries: string[] | undefined, article: { title: string; lead: string }, label: string): Promise<ArticlePhoto | null> {
  if (!queries?.filter(Boolean).length) return null;
  if (!usedPhotos) {
    const { data } = REDO_PHOTOS || REWRITE
      ? { data: [] }
      : await db.from('articles').select('photo').not('photo', 'is', null).order('created_at', { ascending: false }).limit(200);
    usedPhotos = new Set((data ?? []).map((r) => (r.photo as ArticlePhoto).id));
  }
  try {
    const candidates = await findPhotoCandidates(queries, usedPhotos);
    let photo: ArticlePhoto | null = null;
    if (candidates.length > 0) {
      const { index } = await generateJson<{ index: number }>({
        model: GEMINI_MODELS.fast,
        system: PHOTO_PICK_SYSTEM,
        input: `見出し：${article.title}\nリード：${article.lead}\n\n候補：\n${candidates.map((c, i) => `${i}. ${c.alt}`).join('\n')}`,
        schema: { type: 'object', properties: { index: { type: 'integer' } }, required: ['index'] },
        maxOutputTokens: 64,
      });
      photo = candidates[index] ?? null;
    }
    if (photo) {
      usedPhotos.add(photo.id);
      console.log(`   画像：${label}（${photo.alt}）`);
    }
    return photo;
  } catch (e) {
    console.warn(`   写真を探せませんでした（${label}）：${(e as Error).message}`);
    return null;
  }
}

// 画像を決める（順番はファイルの先頭のとおり）
async function chooseImage(
  plan: ImagePlan,
  article: { id: string; title: string; lead: string; sourceUrl: string | null; sourceName: string; pageImage: string | null }
): Promise<ArticlePhoto | null> {
  return (
    (article.sourceUrl ? await sourcePhoto(article.pageImage, { ...article, sourceUrl: article.sourceUrl }) : null) ??
    (plan.subject_query ? await pickPhoto([plan.subject_query], article, `実在の写真「${plan.subject_query}」`) : null) ??
    (await makeAiImage(plan.image_prompt, article)) ??
    (await pickPhoto(plan.photo_queries, article, '雰囲気の合う写真'))
  );
}

// ---- 既存の記事の画像の付け直し・書き直し ----

type StoredArticle = { id: string; title: string; lead: string; region: string; body: string[]; source_name: string; source_url: string | null };

// 画像のない記事に、あとから画像を付ける
async function addMissingPhotos() {
  let query = db.from('articles').select('id, title, lead, region, body, source_name, source_url');
  if (!REDO_PHOTOS) query = query.is('photo', null);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(LIMIT);
  if (error) fail(`記事を読めませんでした: ${error.message}`);
  console.log(`${REDO_PHOTOS ? '画像を付け直す記事' : '画像のない記事'}：${data.length}件\n`);
  let added = 0;
  for (const [i, a] of (data as StoredArticle[]).entries()) {
    if (i > 0) await wait();
    console.log(`・${a.title}`);
    let plan: ImagePlan;
    try {
      plan = await generateJson<ImagePlan>({
        model: GEMINI_MODELS.fast,
        system: `ニュース記事に添える画像の探し方を考えます。\n${SUBJECT_RULE}\n\n${IMAGE_PROMPT_RULE}\n\n${PHOTO_QUERY_RULE}`,
        input: `見出し：${a.title}\n地域：${a.region}\nリード：${a.lead}\n本文：${a.body.join('\n')}`,
        schema: {
          type: 'object',
          properties: { subject_query: SUBJECT_SCHEMA, image_prompt: IMAGE_PROMPT_SCHEMA, photo_queries: PHOTO_QUERIES_SCHEMA },
          required: ['subject_query', 'image_prompt', 'photo_queries'],
        },
        maxOutputTokens: 512,
      });
    } catch (e) {
      console.warn(`   AIが画像の探し方を考えられませんでした：${(e as Error).message}`);
      continue;
    }
    const pageImage = a.source_url ? (await fetchArticlePage(a.source_url)).image : null;
    const photo = await chooseImage(plan, { ...a, sourceUrl: a.source_url, sourceName: a.source_name, pageImage });
    if (DRY_RUN || (!photo && !REDO_PHOTOS)) continue;
    const { error: updateError } = await db.from('articles').update({ photo }).eq('id', a.id);
    if (updateError) console.warn(`   保存に失敗しました：${updateError.message}`);
    else added++;
  }
  console.log(DRY_RUN ? '\n（--dry-run のため保存していません）' : `\n画像を付けた記事：${added}件`);
}

let rss: Map<string, string> | null = null;

async function rssText(url: string) {
  if (!rss) {
    const feeds = await Promise.all(FEEDS.map((f) => fetchFeed(f).catch(() => [])));
    rss = new Map(feeds.flat().map((c) => [c.url, `${c.title}\n${c.text}`]));
  }
  return rss.get(url) ?? '';
}

// 取り込み済みの記事を、元記事を読み直して書き直す（カテゴリ、今日の5本、スタンプ、ひとことはそのまま）
async function rewriteArticles() {
  let query = db.from('articles').select('id, title, lead, region, body, source_name, source_url').not('source_url', 'is', null);
  if (IDS) query = query.in('id', IDS);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(IDS ? IDS.length : LIMIT);
  if (error) fail(`記事を読めませんでした: ${error.message}`);
  console.log(`書き直す記事：${data.length}件\n`);
  let done = 0;
  for (const [i, a] of (data as StoredArticle[]).entries()) {
    if (i > 0) await wait();
    console.log(`・${a.title}`);
    const page = await fetchArticlePage(a.source_url!);
    // ページの自動での読み取りを止めているサイト（UPI など）は、RSSで配信している文章を使う
    if (page.text.length < 200) page.text = (await rssText(a.source_url!)) || page.text;
    if (page.text.length < 80) {
      console.log('   元記事を読み取れなかったので飛ばします');
      continue;
    }
    let written: Judged;
    try {
      written = await writeArticle(
        `${SYSTEM}\n\nこの記事は掲載が決まっています。accept は true にして、日本語の記事を書いてください。`,
        `情報源：${a.source_name}\n本文の目安：約${targetLength(page.text)}字\n本文：${page.text}`
      );
    } catch (e) {
      console.warn(`   AIが書き直せませんでした：${(e as Error).message}`);
      continue;
    }
    if (!written.accept || !written.title || !written.lead || written.summary?.length !== 3 || !written.body?.length) {
      console.log('   項目がそろわなかったので飛ばします');
      continue;
    }
    console.log(`   → ${written.title}（${written.body.join('').length}字）`);
    const photo = IDS
      ? undefined // 画像はそのまま
      : await chooseImage(written, {
          id: a.id,
          title: written.title,
          lead: written.lead,
          sourceUrl: a.source_url,
          sourceName: a.source_name,
          pageImage: page.image,
        });
    if (DRY_RUN) continue;
    const { error: updateError } = await db
      .from('articles')
      .update({
        title: written.title,
        lead: written.lead,
        summary: written.summary,
        body: written.body,
        region: written.region || a.region,
        minutes: readingMinutes(written.body),
        photo,
      })
      .eq('id', a.id);
    if (updateError) console.warn(`   保存に失敗しました：${updateError.message}`);
    else done++;
  }
  console.log(DRY_RUN ? '\n（--dry-run のため保存していません）' : `\n書き直した記事：${done}件`);
}

// ---- 今日の5本の書き上げ ----

// 写真を大きく見せるとき、主役が切れないように、中心にする位置を決める
async function focusPhoto(a: { id: string; title: string; photo: ArticlePhoto | null }) {
  if (!a.photo || a.photo.focus !== undefined) return;
  try {
    const focus = await findFocus(a.photo.src, a.title);
    if (!DRY_RUN) await db.from('articles').update({ photo: { ...a.photo, focus } }).eq('id', a.id);
    console.log(`   写真の中心：${focus}`);
  } catch (e) {
    console.warn(`   写真の中心を決められませんでした：${(e as Error).message}`);
  }
}

// 元記事の文章がこれより短いと、章立ての記事にするには情報が足りない
const READABLE = 900;

type StoryTarget = { id: string; title: string; source_name: string; source_url: string | null; photo: ArticlePhoto | null; story: unknown };
const STORY_COLUMNS = 'id, title, source_name, source_url, photo, story';

// 章立ての記事に書き上げる。書けなかった記事は、これまでの形のまま残る。
// 無料枠は1分あたりの回数が少ないので、1本ずつ順番に書く。until を過ぎたら新しい記事を始めない
async function writeStories(articles: StoryTarget[], until = Infinity) {
  let done = 0;
  for (const a of articles) {
    if (Date.now() > until) {
      console.log('時間がかかっているので、残りは次回に回します');
      break;
    }
    console.log(`・${a.title}`);
    await focusPhoto(a);
    if (!a.source_url || (a.story && !IDS)) continue;
    try {
      const page = await fetchArticlePage(a.source_url);
      if (page.text.length < READABLE) {
        console.log('   元の文章が短いので、これまでの形のままにします');
        continue;
      }
      const { body, ...written } = await writeStory(page.text, a.source_name, { publishedAt: page.publishedAt });
      if (DRY_RUN) {
        console.log(JSON.stringify(written, null, 1));
        continue;
      }
      const { error } = await db.from('articles').update({ ...written, body, minutes: readingMinutes(body) }).eq('id', a.id);
      if (error) throw new Error(error.message);
      console.log(`   → ${written.title}`);
      done++;
    } catch (e) {
      console.warn(`   書き上げられませんでした：${(e as Error).message}`);
      // 何度も待って頼み直しても断られたので、無料枠の1日の上限か、ひどい混雑。続けても無駄なので止める
      if (isBusy(e)) {
        console.warn('無料枠の上限か混雑のため、残りは次回に回します');
        break;
      }
    }
  }
  console.log(`書き上げた記事：${done}件`);
}

const EDITOR_SYSTEM = `日本語のニュースアプリ「にこにゅー」の編集長です。世界のいいニュースから、今朝届ける5本を選びます。
読者は、ニュースに疲れた20〜30代や主婦です。「読み終わって、だれかに話したくなる」「朝から気分が上向く」ものを選んでください。

picks：今朝の5本の番号を、読んでほしい順に並べる。
- 人や動物の具体的な出来事、意外な発見、思いがけない親切など、物語のあるものを優先する。
- 1本目は、いちばん多くの人の心をつかむ記事にする。
- 日本の良い話（nippon）に見送り以外の記事があれば、1本は入れる。
- カテゴリや国がかたよらないようにする（同じカテゴリは2本まで）。似た話を並べない。

avoid：今朝は選ばないほうがよい記事の番号を、すべて挙げる。
- 新商品、限定メニュー、グッズ、コラボ、店や施設の開店、キャンペーンなど、宣伝になる記事。
- 今日の日付から見て季節外れの記事（過ぎた行事の話など）。
- 暮らしのコツ、人間関係の助言、豆知識のまとめなど、出来事のない記事。
- 読んで気分が重くなる、または意見が割れる話題の記事。`;

// 候補の見出しを読んで、編集長役のAIに選んでもらう。選べなかったときは空を返し、決まったルールだけで選ぶ
async function askEditor(articles: { category: string; region: string; title: string; lead: string }[]) {
  try {
    const list = { type: 'array', items: { type: 'integer' } };
    const { result, model } = await generateWithWriter<{ picks: number[]; avoid: number[] }>({
      system: EDITOR_SYSTEM,
      input: `今日の日付：${todayJst()}\n\n候補：\n${articles.map((a, i) => `${i}. [${a.category}・${a.region}] ${a.title}／${a.lead}`).join('\n')}`,
      schema: {
        type: 'object',
        properties: { picks: { ...list, minItems: 5, maxItems: 8 }, avoid: { ...list, maxItems: articles.length } },
        required: ['picks', 'avoid'],
      },
      maxOutputTokens: 4000,
    });
    console.log(`編集長のAI：${model}（見送り ${result.avoid.length}件）`);
    return result;
  } catch (e) {
    console.warn(`△ AIに選んでもらえなかったので、新しい順に選びます：${(e as Error).message}`);
    return { picks: [], avoid: [] };
  }
}

// 今日の5本を選ぶ。元記事をきちんと読めて、章立ての記事にできるものから、AIに選んでもらう
async function pickToday() {
  const { data: stock } = await db
    .from('articles')
    .select('id, category, region, title, lead, summary, body, source_name, source_url, story')
    .is('featured_date', null)
    .order('created_at', { ascending: false })
    .limit(30);
  const pool = (stock ?? []).filter((a) => !brokenReason({ ...a, region: normalizeRegion(a.region) })); // 念のため、崩れた記事は選ばない
  const lengths = await Promise.all(pool.map(async (a) => (a.story ? READABLE : a.source_url ? (await fetchArticlePage(a.source_url)).text.length : 0)));
  const readable = pool.filter((_, i) => lengths[i] >= READABLE);
  console.log(`\n今日の5本の候補：${pool.length}件（元記事をきちんと読めたもの ${readable.length}件）`);

  const editor = readable.length > 5 ? await askEditor(readable) : { picks: [], avoid: [] };
  const avoid = new Set(editor.avoid.map((n) => readable[n]));
  const good = readable.filter((a) => !avoid.has(a));

  const picks: typeof pool = [];
  const inCategory = (category: string) => picks.filter((a) => a.category === category).length;
  const add = (articles: typeof pool, perCategory: number) => {
    for (const a of articles) if (a && picks.length < 5 && !picks.includes(a) && inCategory(a.category) < perCategory) picks.push(a);
  };
  // AIの選んだ順 → 残りからカテゴリごとに1本ずつ → 新しい順。見送りの記事と薄い記事は、足りないときだけ使う
  add(editor.picks.map((n) => readable[n]).filter((a) => a && !avoid.has(a)), 2);
  add(good, 1);
  add([...good, ...readable, ...pool], 5);
  return picks;
}

// ---- 日本の良さを紹介している動画 ----

// 3日に1本までのペースで、外国の人が日本をほめているYouTube動画を記事にして、今日の5本の候補に加える
async function addVideoArticle() {
  if (!isYouTubeConfigured()) return;
  try {
    const { data } = await db.from('articles').select('source_url, created_at').like('source_url', 'https://www.youtube.com/%').order('created_at', { ascending: false }).limit(300);
    const past = data ?? [];
    if (past[0] && Date.now() - Date.parse(past[0].created_at) < 2.5 * 86_400_000) return;
    const videos = await findVideos(new Set(past.map((a) => a.source_url)), Math.floor(Date.now() / 86_400_000));
    const video = await chooseVideo(videos);
    console.log(`\n動画の候補：${videos.length}本${video ? `\n・${video.title}（${video.channel}）` : '（合うものがありませんでした）'}`);
    if (!video) return;
    const { body, ...written } = await writeVideoStory(video);
    if (DRY_RUN) return console.log(JSON.stringify(written, null, 1));
    const { error } = await db.from('articles').insert({
      ...written,
      id: `${todayJst().replace(/-/g, '')}-yt${video.id.replace(/[^A-Za-z0-9]/g, '').toLowerCase()}`,
      category: 'nippon',
      region: '日本（海外の動画より）',
      minutes: readingMinutes(body),
      body,
      source_name: `YouTube：${video.channel}`,
      source_url: videoUrl(video.id),
      scene: SCENE.nippon.scene,
      scene_caption: SCENE.nippon.caption,
      photo: {
        id: `yt:${video.id}`,
        src: await videoImage(video.id),
        alt: `動画の画像：${video.title}`,
        creator: video.channel,
        license: 'YouTube',
        licenseUrl: null,
        pageUrl: videoUrl(video.id),
        source: true,
      } satisfies ArticlePhoto,
    });
    if (error) throw new Error(error.message);
    console.log(`   → ${written.title}（コメント${written.story.videoComments?.length ?? 0}件）`);
  } catch (e) {
    console.warn(`△ 動画の記事は今日は作れませんでした：${(e as Error).message}`);
  }
}

// YouTube の決まりで、取ってきた情報は30日を超えて持てない。25日たったらコメントを消し、題名とチャンネル名は取り直す。
// 動画が消えたり埋め込めなくなったりしていたら、動画と画像も外す（文章は残す）
async function refreshVideos() {
  const { data } = await db.from('articles').select('id, story, photo').like('source_url', 'https://www.youtube.com/%');
  const old = ((data ?? []) as { id: string; story: Story | null; photo: ArticlePhoto | null }[]).filter(
    (a) => a.story?.video && Date.now() - Date.parse(a.story.fetchedAt ?? '2000-01-01') > 25 * 86_400_000
  );
  if (old.length === 0 || DRY_RUN) return;
  const now = isYouTubeConfigured()
    ? await videoNames(old.map((a) => a.story!.video!.id)).catch((e: Error) => {
        console.warn(`△ 動画の情報を取り直せませんでした：${e.message}`);
        return null;
      })
    : null;
  for (const a of old) {
    const { video, ...story } = a.story!;
    const name = now?.get(video!.id);
    // 取り直せなかった日は、コメントだけ先に消して、題名などは次の日にもう一度試す
    const update = !now
      ? { story: { ...a.story, videoComments: [] } }
      : name
        ? {
            story: { ...story, videoComments: [], video: { id: video!.id, ...name }, fetchedAt: new Date().toISOString() },
            photo: a.photo && { ...a.photo, alt: `動画の画像：${name.title}`, creator: name.channel },
          }
        : { story: { ...story, videoComments: [] }, photo: null };
    const { error } = await db.from('articles').update(update).eq('id', a.id);
    if (error) console.warn(`△ 動画の情報を更新できませんでした（${a.id}）：${error.message}`);
  }
  console.log(`\n25日たった動画の記事を手入れしました：${old.length}件`);
}

async function writeTodayStories() {
  let query = db.from('articles').select(STORY_COLUMNS);
  query = IDS ? query.in('id', IDS) : query.eq('featured_date', todayJst()).order('featured_rank');
  const { data, error } = await query;
  if (error) return console.warn(`△ 章立ての記事は書きません：${error.message}（supabase/schema.sql の story 列を追加しましたか？）`);
  console.log(`\n章立てで書き上げる記事：${data.length}件`);
  await writeStories(data as StoryTarget[]);
}

// サイトの一覧に出ている過去の記事（src/server/articles.ts の listArticles と同じ40件）のうち、
// まだ章立てになっていないものを新しい順に書き上げる。今日の5本のあとに、残った無料枠で進める
async function writePastStories() {
  const { data, error } = await db
    .from('articles')
    .select(STORY_COLUMNS)
    .not('featured_date', 'is', null)
    .order('featured_date', { ascending: false })
    .order('featured_rank', { ascending: true })
    .limit(40);
  if (error) return console.warn(`△ 過去の記事は書きません：${error.message}`);
  const past = (data as StoryTarget[]).filter((a) => !a.story).slice(0, limitIndex >= 0 && PAST ? LIMIT : 40);
  console.log(`\nまだ章立てになっていない過去の記事：${past.length}件`);
  await writeStories(past, STARTED + 75 * 60_000);
}

function printTokens() {
  for (const [model, t] of Object.entries(tokenUsage)) {
    console.log(`トークン（${model}）：${t.calls}回、入力 ${t.input.toLocaleString()}、出力 ${t.output.toLocaleString()}、考える分 ${t.thought.toLocaleString()}`);
  }
}

function todayJst() {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function main() {
  if (PHOTOS_ONLY) return addMissingPhotos();
  if (REWRITE) return rewriteArticles();
  if (STORIES) return writeTodayStories();
  if (PAST) return writePastStories();
  if (args.includes('--video')) return addVideoArticle();
  if (args.includes('--preview-picks')) {
    for (const [i, a] of (await pickToday()).entries()) console.log(`${i + 1}. ${a.title}（${a.category}、${a.source_name}）`);
    return;
  }

  // 1. 集める
  const all: Candidate[] = [];
  const collected = new Set<string>();
  for (const feed of FEEDS) {
    try {
      const items = (await fetchFeed(feed)).filter((c) => !collected.has(c.url));
      for (const c of items) collected.add(c.url);
      console.log(`・${feed.name}（${new URL(feed.url).pathname}）：${items.length}件`);
      all.push(...items);
    } catch (e) {
      console.warn(`△ ${(e as Error).message}（この情報源は飛ばします）`);
    }
  }

  const urls = all.map((c) => c.url);
  const seen = new Set<string>();
  // URLが多いと問い合わせが長くなりすぎるので、100件ずつに分けて調べる
  for (let i = 0; i < urls.length; i += 100) {
    const chunk = urls.slice(i, i + 100);
    for (const table of ['seen_sources', 'articles'] as const) {
      const column = table === 'seen_sources' ? 'url' : 'source_url';
      const { data, error } = await db.from(table).select(column).in(column, chunk);
      if (error) fail(`${table} を読めませんでした: ${error.message}（supabase/schema.sql を実行しましたか？）`);
      for (const row of data as Record<string, string>[]) seen.add(row[column]);
    }
  }

  // 情報源が偏らないよう、各情報源の新しいものから交互に並べる
  const newest = (f: (typeof FEEDS)[number]) =>
    all
      .filter((c) => c.feedUrl === f.url && !seen.has(c.url) && c.title && !SKIP_TITLES.some((re) => re.test(c.title)))
      .sort((a, b) => b.published - a.published);
  const queue: Candidate[] = [];
  for (const lists of [FEEDS.filter((f) => !f.backup).map(newest), FEEDS.filter((f) => f.backup).map(newest)]) {
    for (let i = 0; queue.length < LIMIT && lists.some((list) => list[i]); i++) {
      for (const list of lists) if (list[i] && queue.length < LIMIT) queue.push(list[i]);
    }
  }
  console.log(`\n判定する記事：${queue.length}件（判定済み ${seen.size}件は飛ばしました）\n`);

  // 2. 判定・執筆
  const accepted: { id: string; category: Category }[] = [];
  for (const [i, c] of queue.entries()) {
    if (i > 0) await wait();
    // RSSの本文が途中までのこともあるので、ページの本文と長い方を使う。写真もページから取る
    const page = await fetchArticlePage(c.url);
    if (page.text.length > c.text.length) c.text = page.text;
    if (c.text.length < 80) {
      console.log(`△ [${c.feed}] ${c.title}\n   本文を読み取れなかったので飛ばします`);
      continue;
    }
    let judged: Judged;
    try {
      judged = await writeArticle(
        SYSTEM,
        `情報源：${c.feed}\n見出し：${c.title}\n本文の目安：約${targetLength(c.text)}字\n本文：${c.text}`
      );
    } catch (e) {
      console.warn(`△ [${c.feed}] ${c.title}\n   AIの判定に失敗しました：${(e as Error).message}`);
      continue;
    }

    const complete =
      judged.accept && judged.category && CATEGORIES.includes(judged.category) && judged.title && judged.lead &&
      judged.summary?.length === 3 && (judged.body?.length ?? 0) >= 1;
    if (!judged.accept) {
      console.log(`× [${c.feed}] ${c.title}\n   ${judged.reason || '掲載基準に合わないため'}`);
      if (!DRY_RUN) await db.from('seen_sources').upsert({ url: c.url, accepted: false, reason: judged.reason });
      continue;
    }
    if (!complete) {
      // 載せたい記事だが項目がそろわなかった。判定済みにはせず、次回もう一度試す
      console.log(`△ [${c.feed}] ${c.title}\n   載せる判定でしたが、記事の項目がそろわなかったので次回に回します`);
      continue;
    }

    const category = judged.category!;
    const id = articleId(c);
    const sourceName = `${c.feed}（英語）`;
    console.log(`○ [${c.feed}] ${c.title}\n   → ${judged.title}（${category}、${judged.body!.join('').length}字）`);
    const photo = await chooseImage(judged, {
      id,
      title: judged.title!,
      lead: judged.lead!,
      sourceUrl: c.url,
      sourceName,
      pageImage: page.image,
    });
    if (DRY_RUN) continue;

    const { error } = await db.from('articles').insert({
      id,
      category,
      region: judged.region || '海外',
      minutes: readingMinutes(judged.body!),
      title: judged.title,
      lead: judged.lead,
      summary: judged.summary,
      body: judged.body,
      source_name: sourceName,
      source_url: c.url,
      scene: SCENE[category].scene,
      scene_caption: SCENE[category].caption,
      photo,
    });
    if (error) {
      console.warn(`   保存に失敗しました：${error.message}`);
      continue;
    }
    await db.from('seen_sources').upsert({ url: c.url, accepted: true, reason: judged.reason });
    accepted.push({ id, category });
  }

  await refreshVideos();

  // 3. 今日の5本を選ぶ（まだ選んでいなければ）
  if (DRY_RUN) return console.log('\n（--dry-run のため保存していません）');
  const today = todayJst();
  if (REFRESH_TODAY) {
    await db.from('articles').update({ featured_date: null, featured_rank: null }).eq('featured_date', today);
    console.log(`\n今日（${today}）の5本を選び直します`);
  }
  const { count } = await db.from('articles').select('id', { count: 'exact', head: true }).eq('featured_date', today);
  if ((count ?? 0) > 0) {
    console.log(`\n今日（${today}）の5本はもう選ばれています。新しい記事は次回以降の候補になります。`);
    await writeTodayStories();
    return writePastStories();
  }
  await addVideoArticle();
  const picks = (await pickToday()).map((a) => a.id);
  for (const [rank, id] of picks.entries()) {
    await db.from('articles').update({ featured_date: today, featured_rank: rank + 1 }).eq('id', id);
  }
  console.log(`\n今回載せた記事：${accepted.length}件`);
  console.log(`今日（${today}）の5本：${picks.length}本を選びました`);
  await writeTodayStories();
  await writePastStories();
}

main().then(printTokens).catch((e) => fail((e as Error).message));
