import { SITE } from '@/constants/site';
import { getArticleDetail } from '@/server/articles';

// 記事の共有用ページ。LINEやSNSには写真と見出し（OGP）を返し、人が開いたときは記事のページに移す。
// 記事のページはどれも同じHTMLから始まるので、記事ごとのカードはここで返す
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function GET(request: Request, { id }: { id: string }) {
  // 公開先では request.url が版ごとのアドレス（nikonyu--xxxx.expo.app）になるので、本番のアドレスに置き換える
  const url = new URL(request.url);
  const origin = url.hostname.endsWith('.expo.app') ? SITE : url.origin;
  const found = await getArticleDetail(id, null, null).catch(() => null);
  if (!found) return Response.redirect(`${origin}/`, 302);

  const { article } = found;
  const page = `${origin}/article/${encodeURIComponent(article.id)}`;
  // AIで作った画像は「AI生成イメージ」の印を付けられないので、カードには使わない
  const image = article.photo && !article.photo.ai ? article.photo.src : `${origin}/share.png`;
  const tags = {
    'og:type': 'article',
    'og:site_name': 'にこにゅー',
    'og:locale': 'ja_JP',
    'og:title': article.title,
    'og:description': article.lead,
    'og:image': image,
    'og:url': `${origin}/s/${encodeURIComponent(article.id)}`,
  };

  const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(article.title)}｜にこにゅー</title>
<meta name="description" content="${escape(article.lead)}">
${Object.entries(tags)
  .map(([property, content]) => `<meta property="${property}" content="${escape(content)}">`)
  .join('\n')}
<meta name="twitter:card" content="summary_large_image">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0;url=${escape(page)}">
</head>
<body style="font-family: sans-serif; padding: 48px 24px; color: #2A2730;">
<p><a href="${escape(page)}" style="color: inherit;">${escape(article.title)}</a></p>
</body>
</html>`;

  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
}
