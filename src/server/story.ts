import type { ArticlePhoto } from './photos';

// 「今日の5本」の章立ての記事（scripts/story.mts で書く）。ほかの記事にはなく、body の段落をそのまま表示する
export type Story = {
  sections: { heading: string; paragraphs: string[] }[];
  quote: { text: string; who: string } | null;
  comment: string; // ふくまるのひとこと
  photo: (ArticlePhoto & { caption: string }) | null; // 本文の途中に入れる資料写真
};
