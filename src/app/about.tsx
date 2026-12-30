import { Linking, StyleSheet, Text, View } from 'react-native';

import { Fukumaru } from '@/components/nikonyu/icons';
import { BackHeader, Page, text } from '@/components/nikonyu/ui';
import { C, fonts } from '@/constants/nikonyu';

// 試作版を試してもらう人向けの説明。正式公開の前に、利用規約とプライバシーポリシーとして整える。
const SECTIONS: { title: string; body: string[]; links?: { label: string; url: string }[] }[] = [
  {
    title: 'にこにゅーについて',
    body: [
      '世界のいいニュースだけを届ける、試作中のニュースアプリです。',
      '記事は、海外のニュースサイトの内容をAIが日本語で要約したものです。各記事に元記事の名前とURLを載せています。',
      '記事の画像は、元記事に載っている写真を、媒体名と元記事へのリンクを付けて表示しています。掲載をやめてほしい場合は、運営までご連絡ください。',
      '元記事に写真がないときは、記事に出てくる場所や生きものの写真（Wikimedia Commons の、商用で使えるライセンスの写真。撮影者とライセンスを表記）か、AI（Cloudflare Workers AI の FLUX）で作ったイメージ画像を使います。AIで作った画像には「AI生成イメージ」と表示しています。',
    ],
  },
  {
    title: 'YouTubeの動画について',
    body: [
      '海外の方が日本の良さを紹介しているYouTubeの動画と、そのコメントをのせることがあります。動画の内容の文章と、コメントの日本語訳はAIによるものです。',
      '動画はYouTubeのプレーヤーで再生され、YouTube API サービスを利用しています。再生すると、Googleに端末や閲覧の情報が送られることがあります。',
    ],
    links: [
      { label: 'YouTube 利用規約', url: 'https://www.youtube.com/t/terms' },
      { label: 'Google プライバシーポリシー', url: 'https://policies.google.com/privacy' },
    ],
  },
  {
    title: '保存する情報',
    body: [
      'LINEでログインしたとき：LINEの表示名、アイコン画像、LINEのユーザーID。',
      'ひとことを書いたとき：書いた内容と日時。',
      'スタンプや「ありがとう」、通報：押した記事やひとことと、端末を区別するためのID（ログインしていない場合）。',
      'これらは、アプリの表示と、コメント欄を見守るためだけに使います。',
    ],
  },
  {
    title: 'AIの使い方',
    body: [
      '記事の選定と要約、ひとことの投稿前の確認に、GoogleのAI（Gemini API の無料枠）を使っています。',
      '無料枠では、送った内容がGoogleのサービス改善に使われることがあります。個人を特定できる情報は書かないでください。',
      '正式公開の前に、内容が学習に使われない有料枠へ切り替える予定です。',
    ],
  },
  {
    title: 'コメント欄のお約束',
    body: [
      'ここは、誰も嫌な気持ちにならない場所です。人を責める言葉、からかう言葉、個人情報は書かないでください。',
      '通報が一定数集まったひとことは、運営が確認するまで表示されなくなります。',
    ],
  },
];

export default function AboutScreen() {
  return (
    <Page>
      <BackHeader title="このアプリについて" />
      <View style={styles.hero}>
        <Fukumaru size={80} />
        <Text style={styles.badge}>試作版</Text>
      </View>
      {SECTIONS.map((s) => (
        <View key={s.title} style={styles.section}>
          <Text style={text.h2}>{s.title}</Text>
          {s.body.map((p) => (
            <Text key={p} style={styles.body}>
              {p}
            </Text>
          ))}
          {s.links?.map((l) => (
            <Text key={l.url} accessibilityRole="link" style={[styles.body, styles.link]} onPress={() => Linking.openURL(l.url)}>
              {l.label}
            </Text>
          ))}
        </View>
      ))}
    </Page>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 8, paddingVertical: 8 },
  badge: { fontFamily: fonts.body, fontSize: 12, fontWeight: '700', color: C.sunInk, backgroundColor: C.sunTint, paddingVertical: 4, paddingHorizontal: 12, borderRadius: 999, overflow: 'hidden' },
  section: { paddingHorizontal: 20, paddingTop: 20, gap: 8 },
  body: { fontFamily: fonts.body, fontSize: 14, lineHeight: 24, color: C.ink },
  link: { fontWeight: '700', textDecorationLine: 'underline' },
});
