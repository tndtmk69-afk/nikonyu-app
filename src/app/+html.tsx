import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import { type PropsWithChildren } from 'react';

// Web版のHTMLの外枠。日本語の丸ゴシック（M PLUS Rounded 1c）と本文用フォントを読み込む。
export default function Root({ children }: PropsWithChildren) {
  const { headNodes, bodyNodes, htmlAttributes, bodyAttributes } = useServerDocumentContext();

  return (
    <html lang="ja" {...htmlAttributes}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <title>にこにゅー</title>
        {/* トップなどを共有したときのカード。記事ごとのカードは src/app/s/[id]+api.ts */}
        <meta name="description" content="世界のいいニュースだけを、毎朝5本お届けします" />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="にこにゅー" />
        <meta property="og:title" content="にこにゅー" />
        <meta property="og:description" content="世界のいいニュースだけを、毎朝5本お届けします" />
        <meta property="og:image" content="https://nikonyu.expo.app/share.png" />
        <meta name="twitter:card" content="summary_large_image" />
        <ScrollViewStyleReset />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=M+PLUS+Rounded+1c:wght@500;700;800&family=Noto+Sans+JP:wght@400;500;700;900&display=swap"
          rel="stylesheet"
        />
        {headNodes}
      </head>
      <body {...bodyAttributes}>
        {children}
        {bodyNodes}
      </body>
    </html>
  );
}
