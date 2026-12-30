import type { ArticlePhoto } from './photos';

// 「今日の5本」の章立ての記事（scripts/story.mts で書く）。ほかの記事にはなく、body の段落をそのまま表示する
export type Story = {
  sections: { heading: string; paragraphs: string[] }[];
  quote: { text: string; who: string } | null;
  comment: string; // ふくまるのひとこと
  reactions?: { text: string; where: string }[]; // 元記事の本文で紹介されていた、見た人・読んだ人の声
  video?: { id: string; title: string; channel: string }; // YouTube の動画を紹介する記事（scripts/videos.mts）
  videoComments?: { id: string; text: string; ja: string; likes: number }[]; // 動画のコメント（原文と訳）。YouTube の決まりで30日を超えて持たない
  fetchedAt?: string; // コメントを取った日時
  photo: (ArticlePhoto & { caption: string }) | null; // 本文の途中に入れる資料写真
};
