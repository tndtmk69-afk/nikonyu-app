import { Platform, Share } from 'react-native';

const SITE = 'https://nikonyu.expo.app';

// 記事を人に送るときのアドレス（src/app/s/[id]+api.ts）。LINEなどに写真と見出しのカードが出て、開くと記事に移る
export function shareUrl(id: string) {
  const origin = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : SITE;
  return `${origin}/s/${id}`;
}

export const lineShareUrl = (id: string) => `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(shareUrl(id))}`;

// スマホでは共有メニューを開き、使えないときはアドレスをコピーする
export async function shareArticle(id: string, title: string): Promise<'shared' | 'copied' | 'failed'> {
  const url = shareUrl(id);
  try {
    if (Platform.OS !== 'web') {
      await Share.share({ message: `${title}\n${url}` });
      return 'shared';
    }
    if (navigator.share) {
      await navigator.share({ title, url });
      return 'shared';
    }
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch (e) {
    return (e as Error).name === 'AbortError' ? 'shared' : 'failed'; // AbortError は、本人が共有メニューを閉じただけ
  }
}
