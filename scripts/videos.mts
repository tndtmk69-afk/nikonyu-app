// 外国の人が日本の良さを紹介しているYouTube動画を探し、記事にする（scripts/ingest.mts から使う）。
// YouTube Data API を使う。キー（YOUTUBE_API_KEY）がなければ何もしない。無料枠は検索が1日100回、ほかは1日1万回まで。
//
// YouTube の決まり（https://developers.google.com/youtube/terms/developer-policies）で守ること：
// - 動画は公式のプレーヤーで埋め込む。プレーヤーの上に何も重ねない（src/components/nikonyu/youtube.tsx）
// - コメントは全文を見せる。訳だけにせず原文も載せ、YouTube のものだと分かるようにする
// - 取ってきた情報は30日を超えて持たない（ingest.mts の refreshVideos で、コメントは消し、題名などは取り直す）
import { GEMINI_MODELS, generateJson } from '../src/server/gemini.ts';
import type { Story } from '../src/server/story.ts';
import { writeStory, type WrittenStory } from './story.mts';

export type Video = { id: string; title: string; channel: string; description: string; publishedAt: string; views: number; seconds: number };

const QUERIES = [
  'first time in Japan impressed',
  'why I love Japan foreigner',
  'Japan kindness stranger helped me',
  'lost and found Japan returned wallet',
  'Japanese craftsman amazing reaction',
  'Japanese countryside village vlog foreigner',
  'Japan train experience amazed',
  'Japanese school lunch reaction',
  'Japanese food first time reaction Japan trip',
  'living in Japan what surprised me',
];

export const isYouTubeConfigured = () => Boolean(process.env.YOUTUBE_API_KEY);
export const videoUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

async function youtube<T>(path: string, params: Record<string, string>): Promise<T> {
  const query = new URLSearchParams({ ...params, key: process.env.YOUTUBE_API_KEY! });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${query}`, { signal: AbortSignal.timeout(20_000) });
  const json = (await res.json()) as T & { error?: { message: string } };
  if (!res.ok) throw new Error(`YouTube（${path}）：${json.error?.message ?? res.status}`);
  return json;
}

const toSeconds = (iso: string) => {
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/) ?? [];
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
};

type VideoItem = {
  id: string;
  snippet: { title: string; channelTitle: string; description: string; publishedAt: string; defaultAudioLanguage?: string; liveBroadcastContent?: string };
  contentDetails: { duration: string };
  statistics: { viewCount?: string; commentCount?: string };
  status: { embeddable: boolean; madeForKids?: boolean };
};

// 最近2か月の動画を探し、埋め込めて、長すぎず、よく見られていて、コメントのあるものに絞る
export async function findVideos(skip: Set<string>, day: number): Promise<Video[]> {
  const publishedAfter = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const queries = [0, 1, 2].map((n) => QUERIES[(day * 3 + n) % QUERIES.length]);
  const found = await Promise.all(
    queries.map((q) =>
      youtube<{ items: { id: { videoId: string } }[] }>('search', {
        part: 'id', type: 'video', q, publishedAfter, maxResults: '25', order: 'relevance', videoEmbeddable: 'true', safeSearch: 'strict', relevanceLanguage: 'en',
      })
    )
  );
  const ids = [...new Set(found.flatMap((f) => f.items.map((i) => i.id.videoId)))].filter((id) => !skip.has(videoUrl(id))).slice(0, 50);
  if (ids.length === 0) return [];
  const { items } = await youtube<{ items: VideoItem[] }>('videos', { part: 'snippet,contentDetails,statistics,status', id: ids.join(',') });
  return items
    .filter((v) => {
      const seconds = toSeconds(v.contentDetails.duration);
      return (
        v.status.embeddable && !v.status.madeForKids && v.snippet.liveBroadcastContent !== 'live' && !/^ja/.test(v.snippet.defaultAudioLanguage ?? '') &&
        seconds >= 90 && seconds <= 15 * 60 && Number(v.statistics.viewCount ?? 0) >= 20_000 && Number(v.statistics.commentCount ?? 0) >= 30
      );
    })
    .map((v) => ({
      id: v.id,
      title: v.snippet.title,
      channel: v.snippet.channelTitle,
      description: v.snippet.description.slice(0, 600),
      publishedAt: v.snippet.publishedAt.slice(0, 10),
      views: Number(v.statistics.viewCount),
      seconds: toSeconds(v.contentDetails.duration),
    }));
}

// 一覧に使う画像。サムネイルは文字が入っていることが多いので、動画の途中の場面があればそちらを使う
export async function videoImage(id: string) {
  const at = (name: string) => `https://i.ytimg.com/vi/${id}/${name}.jpg`;
  for (const name of ['maxres2', 'maxresdefault']) {
    const ok = await fetch(at(name), { method: 'HEAD', signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
    if (ok) return at(name);
  }
  return at('hqdefault');
}

// 今の題名とチャンネル名。消えた動画と、埋め込めなくなった動画は含まれない
export async function videoNames(ids: string[]) {
  const names = new Map<string, { title: string; channel: string }>();
  for (let i = 0; i < ids.length; i += 50) {
    const { items } = await youtube<{ items: VideoItem[] }>('videos', { part: 'snippet,status', id: ids.slice(i, i + 50).join(',') });
    for (const v of items) if (v.status.embeddable) names.set(v.id, { title: v.snippet.title, channel: v.snippet.channelTitle });
  }
  return names;
}

const CHOOSE_SYSTEM = `日本語のニュースアプリ「にこにゅー」の編集者です。外国の人が日本の良さを紹介しているYouTube動画から、記事にする1本を選びます。
選ぶもの：外国の人が、日本で体験したこと（人の親切、職人の技、暮らし、食べもの、自然、鉄道など）に具体的に驚いたり感動したりしている動画。
選ばないもの：商品やお店の宣伝、企業の案件、順位やまとめだけの動画、政治や社会問題、ほかの国を下げて日本をほめる動画、日本を笑いものにする動画、危険や迷惑な行為、性的なもの、再生数ねらいの大げさなもの。
いちばん良い1本の番号を index に入れます。どれも合わなければ -1 にします。`;

export async function chooseVideo(videos: Video[]): Promise<Video | null> {
  if (videos.length === 0) return null;
  const { index } = await generateJson<{ index: number }>({
    model: GEMINI_MODELS.fast,
    system: CHOOSE_SYSTEM,
    input: videos.map((v, i) => `${i}. ${v.title}／${v.channel}／${v.views}回再生／${v.description.replace(/\s+/g, ' ').slice(0, 250)}`).join('\n'),
    schema: { type: 'object', properties: { index: { type: 'integer' } }, required: ['index'] },
    maxOutputTokens: 1024,
  });
  return videos[index] ?? null;
}

const COMMENT_SYSTEM = `YouTube動画のコメントから、日本語のニュースアプリの記事に載せる代表的なものを3〜5個選び、日本語に訳します。
- 選ぶもの：動画の内容にふれた具体的な感想、自分の体験、くすっとする言葉。いろいろな見方が伝わるように選ぶ。
- 選ばないもの：悪口、特定の国や人を下げる言葉、政治や宗教、宣伝やリンク、個人情報、下品な言葉、作者への内輪の話。
- ja：自然な日本語の話し言葉に訳す。意味を足したり、省いたりしない。
載せられるものがなければ空の配列にします。`;

type Thread = { id: string; snippet: { topLevelComment: { snippet: { textOriginal?: string; textDisplay: string; likeCount: number } } } };

// 代表的なコメントを選ぶ。原文は YouTube から取ったものをそのまま使い、AIには番号と訳だけを答えさせる
export async function pickComments(videoId: string): Promise<NonNullable<Story['videoComments']>> {
  const { items } = await youtube<{ items: Thread[] }>('commentThreads', { part: 'snippet', videoId, order: 'relevance', maxResults: '60', textFormat: 'plainText' });
  const comments = items
    .map((t) => ({ id: t.id, text: (t.snippet.topLevelComment.snippet.textOriginal ?? t.snippet.topLevelComment.snippet.textDisplay).trim(), likes: t.snippet.topLevelComment.snippet.likeCount }))
    .filter((c) => c.text.length >= 15 && c.text.length <= 280 && !/https?:|www\.|@\w/.test(c.text));
  if (comments.length === 0) return [];
  const { picks } = await generateJson<{ picks: { index: number; ja: string }[] }>({
    model: GEMINI_MODELS.fast,
    system: COMMENT_SYSTEM,
    input: comments.map((c, i) => `${i}. ${c.text.replace(/\s+/g, ' ')}（高評価${c.likes}）`).join('\n'),
    schema: {
      type: 'object',
      properties: {
        picks: { type: 'array', maxItems: 5, items: { type: 'object', properties: { index: { type: 'integer' }, ja: { type: 'string', maxLength: 300 } }, required: ['index', 'ja'] } },
      },
      required: ['picks'],
    },
    maxOutputTokens: 2048,
  });
  return picks.filter((p) => comments[p.index] && p.ja).map((p) => ({ ...comments[p.index], ja: p.ja }));
}

// 動画をAIに見てもらって記事を書き、動画とコメントを付ける
export async function writeVideoStory(video: Video): Promise<WrittenStory> {
  const written = await writeStory(`動画のタイトル：${video.title}\nチャンネル：${video.channel}\n動画の説明：${video.description}`, `YouTube：${video.channel}`, {
    video: videoUrl(video.id),
    publishedAt: video.publishedAt,
  });
  const videoComments = isYouTubeConfigured()
    ? await pickComments(video.id).catch((e: Error) => {
        console.warn(`   コメントを取れませんでした：${e.message}`);
        return [];
      })
    : [];
  return {
    ...written,
    story: { ...written.story, photo: null, reactions: [], video: { id: video.id, title: video.title, channel: video.channel }, videoComments, fetchedAt: new Date().toISOString() },
  };
}
