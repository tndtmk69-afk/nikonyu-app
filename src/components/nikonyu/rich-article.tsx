import { Image } from 'expo-image';
import { useId, useState, type ReactNode } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View, type TextStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { ChevronIcon, Fukumaru } from '@/components/nikonyu/icons';
import { ArticleImage } from '@/components/nikonyu/ui';
import { YouTubeComments, YouTubePlayer } from '@/components/nikonyu/youtube';
import { C, CATEGORIES, fonts } from '@/constants/nikonyu';
import type { ApiArticle } from '@/lib/api-types';

// 写真を主役にした記事ページの部品

// Webだけで効く、日本語の見出しの整え方。phraseWeb は文節で改行し、headingWeb はさらに行の長さをそろえる
export const phraseWeb = Platform.select({ web: { wordBreak: 'auto-phrase' } as unknown as TextStyle, default: {} });
export const headingWeb = Platform.select({
  web: { wordBreak: 'auto-phrase', textWrap: 'balance' } as unknown as TextStyle,
  default: {},
});

// 写真の上の文字を読みやすくする影
function PhotoShade() {
  const id = `shade${useId().replace(/\W/g, '')}`; // 1画面に複数あっても、互いの影を参照しないように
  return (
    <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#0E0C10" stopOpacity="0.42" />
          <Stop offset="0.2" stopColor="#0E0C10" stopOpacity="0" />
          <Stop offset="0.3" stopColor="#0E0C10" stopOpacity="0.08" />
          <Stop offset="0.55" stopColor="#0E0C10" stopOpacity="0.6" />
          <Stop offset="0.75" stopColor="#0E0C10" stopOpacity="0.78" />
          <Stop offset="1" stopColor="#0E0C10" stopOpacity="0.9" />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

// 写真の上に見出しを載せた、端まで広がる大きな写真
export function PhotoTitle({ article, label, height, large, children }: { article: ApiArticle; label?: string; height: number; large?: boolean; children?: ReactNode }) {
  return (
    <View style={[styles.photo, { height }]}>
      <View style={StyleSheet.absoluteFill}>
        <ArticleImage article={article} width="100%" height={height} badge="top" />
      </View>
      <PhotoShade />
      <View style={styles.photoText}>
        <Text style={styles.photoMeta}>{label ?? `${CATEGORIES[article.category].label}　${article.region}`}</Text>
        <Text accessibilityRole="header" style={[large ? styles.titleLarge : styles.title, headingWeb]}>
          {article.title}
        </Text>
        {children}
      </View>
    </View>
  );
}

// 動画の記事の先頭。サムネイルには文字が入っていることが多いので、見出しを重ねず、すぐ下に動画を置く
export function VideoTitle({ article, top }: { article: ApiArticle; top: number }) {
  const video = article.story?.video;
  return (
    <View style={{ paddingTop: top }}>
      <View style={styles.videoText}>
        <Text style={[styles.photoMeta, { color: CATEGORIES[article.category].fg }]}>
          {CATEGORIES[article.category].label}　{article.region}
        </Text>
        <Text accessibilityRole="header" style={[styles.titleLarge, { color: C.ink }, headingWeb]}>
          {article.title}
        </Text>
      </View>
      {video ? <YouTubePlayer video={video} /> : null}
    </View>
  );
}

function Credit({ children, url }: { children: ReactNode; url: string }) {
  return (
    <Text accessibilityRole="link" style={styles.credit} onPress={() => Linking.openURL(url)}>
      {children}
    </Text>
  );
}

// 画像の出どころ。元記事の写真は媒体名、Commons の写真はタイトル・撮影者・ライセンスを表記する
function HeroCredit({ article }: { article: ApiArticle }) {
  const { photo } = article;
  if (!photo) return <Text style={styles.credit}>絵はイメージです</Text>;
  if (photo.ai) return <Text style={styles.credit}>画像はAIで作ったイメージです。実際の出来事の写真ではありません。</Text>;
  if (photo.source) return <Credit url={photo.pageUrl}>写真：{photo.creator}（元記事より）</Credit>;
  return (
    <Credit url={photo.pageUrl}>
      写真はイメージです　「{photo.alt}」{photo.creator ? ` ${photo.creator}` : ''} / {photo.license}
    </Credit>
  );
}

function dateLabel(date: string | null) {
  const m = date?.match(/^\d+-(\d+)-(\d+)$/);
  return m ? `${Number(m[1])}月${Number(m[2])}日　` : '';
}

export function ArticleStory({ article }: { article: ApiArticle }) {
  const accent = CATEGORIES[article.category].fg;
  const { story } = article;
  const [open, setOpen] = useState(false);

  return (
    <View>
      <View style={styles.intro}>
        {story?.video ? null : <HeroCredit article={article} />}
        <Text style={styles.lead}>{article.lead}</Text>
        <Text style={styles.byline}>
          {dateLabel(article.featuredDate)}
          {article.minutes}分で読める
        </Text>
      </View>

      {/* 3行要約は、読みたい人だけが開く（最初は閉じておく） */}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((o) => !o)} style={styles.brief}>
        <View style={styles.briefHead}>
          <Text style={styles.briefTitle}>3行でいうと</Text>
          <View style={{ transform: [{ rotate: open ? '-90deg' : '90deg' }] }}>
            <ChevronIcon size={16} color={C.ink} />
          </View>
        </View>
        {open
          ? article.summary.map((s) => (
              <View key={s} style={styles.briefRow}>
                <View style={[styles.briefDot, { backgroundColor: accent }]} />
                <Text style={styles.briefText}>{s}</Text>
              </View>
            ))
          : null}
      </Pressable>

      {story ? (
        story.sections.map((s, i) => (
          <View key={s.heading}>
            <View style={styles.section}>
              <Text accessibilityRole="header" style={[styles.heading, headingWeb]}>
                {s.heading}
              </Text>
              {s.paragraphs.map((p) => (
                <Text key={p} style={styles.paragraph}>
                  {p}
                </Text>
              ))}
            </View>
            {i === 1 && story.photo ? (
              <View style={styles.figure}>
                <Image source={{ uri: story.photo.src }} accessibilityLabel={story.photo.caption} style={styles.figureImage} contentFit="cover" transition={250} />
                <View style={styles.figureText}>
                  <Text style={styles.caption}>{story.photo.caption}</Text>
                  <Credit url={story.photo.pageUrl}>
                    資料写真：{story.photo.creator ?? 'Wikimedia Commons'} / {story.photo.license}
                  </Credit>
                </View>
              </View>
            ) : null}
          </View>
        ))
      ) : (
        <View style={styles.section}>
          {article.body.map((p) => (
            <Text key={p} style={styles.paragraph}>
              {p}
            </Text>
          ))}
        </View>
      )}

      {story?.quote ? (
        <View style={styles.quote}>
          <Text style={[styles.quoteText, headingWeb, { color: accent }]}>「{story.quote.text}」</Text>
          <Text style={styles.quoteWho}>{story.quote.who}</Text>
        </View>
      ) : null}

      {story?.video && story.videoComments?.length ? <YouTubeComments video={story.video} comments={story.videoComments} /> : null}

      {story?.reactions?.length ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.heading, headingWeb]}>
            見た人の声
          </Text>
          {story.reactions.map((r) => (
            <View key={r.text} style={styles.reaction}>
              <Text style={styles.reactionText}>「{r.text}」</Text>
              <Text style={styles.reactionWhere}>{r.where}</Text>
            </View>
          ))}
          <Text style={styles.credit}>元記事で紹介されていた声を、短く訳したものです</Text>
        </View>
      ) : null}

      {story?.comment ? (
        <View style={styles.comment}>
          <Fukumaru size={72} />
          <View style={styles.commentBody}>
            <Text style={styles.commentName}>ふくまるのひとこと</Text>
            <Text style={styles.commentText}>{story.comment}</Text>
          </View>
        </View>
      ) : null}

      <View style={styles.source}>
        {article.sourceUrl ? (
          <Text accessibilityRole="link" style={styles.sourceLink} onPress={() => Linking.openURL(article.sourceUrl!)}>
            {story?.video ? `YouTubeで見る：${story.video.channel}` : `元記事を読む：${article.source}`}
          </Text>
        ) : (
          <Text style={styles.sourceNote}>元記事：{article.source}</Text>
        )}
        <Text style={styles.sourceNote}>{story?.video ? '動画をもとに' : '元記事をもとに'}、AIが書いた記事です</Text>
      </View>
    </View>
  );
}

const PAD = 24;

const styles = StyleSheet.create({
  photo: { width: '100%', justifyContent: 'flex-end', backgroundColor: '#1B181E', overflow: 'hidden' },
  photoText: { paddingHorizontal: PAD, paddingBottom: 26, gap: 10 },
  videoText: { paddingHorizontal: PAD, gap: 10 },
  photoMeta: { fontFamily: fonts.body, fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  title: { fontFamily: fonts.body, fontSize: 22, lineHeight: 32, fontWeight: '900', color: '#FFFFFF' },
  titleLarge: { fontFamily: fonts.body, fontSize: 27, lineHeight: 38, fontWeight: '900', color: '#FFFFFF' },
  credit: { fontFamily: fonts.body, fontSize: 11, lineHeight: 17, color: C.sub },
  intro: { paddingHorizontal: PAD, paddingTop: 12 },
  lead: { fontFamily: fonts.body, fontSize: 18, lineHeight: 31, fontWeight: '500', color: C.ink, marginTop: 20 },
  byline: { fontFamily: fonts.body, fontSize: 13, color: C.sub, marginTop: 16 },
  brief: { marginHorizontal: PAD, marginTop: 28, borderTopWidth: 1, borderBottomWidth: 1, borderColor: C.rule },
  briefHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52 },
  briefTitle: { fontFamily: fonts.body, fontSize: 15, fontWeight: '700', color: C.ink },
  briefRow: { flexDirection: 'row', gap: 12, paddingBottom: 14 },
  briefDot: { width: 6, height: 6, borderRadius: 3, marginTop: 10 },
  briefText: { flex: 1, fontFamily: fonts.body, fontSize: 15, lineHeight: 26, color: C.ink },
  section: { paddingHorizontal: PAD, paddingTop: 44, gap: 16 },
  heading: { fontFamily: fonts.body, fontSize: 22, lineHeight: 32, fontWeight: '900', color: C.ink },
  paragraph: { fontFamily: fonts.body, fontSize: 16, lineHeight: 29, color: C.ink },
  figure: { marginTop: 48 },
  figureImage: { width: '100%', aspectRatio: 4 / 3, backgroundColor: C.line },
  figureText: { paddingHorizontal: PAD, paddingTop: 12, gap: 2 },
  caption: { fontFamily: fonts.body, fontSize: 13, lineHeight: 22, color: C.ink },
  quote: { paddingHorizontal: PAD, paddingTop: 56, gap: 14 },
  quoteText: { fontFamily: fonts.body, fontSize: 23, lineHeight: 36, fontWeight: '700' },
  quoteWho: { fontFamily: fonts.body, fontSize: 13, color: C.sub },
  reaction: { gap: 4, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: C.rule },
  reactionText: { fontFamily: fonts.body, fontSize: 16, lineHeight: 28, fontWeight: '500', color: C.ink },
  reactionWhere: { fontFamily: fonts.body, fontSize: 12, lineHeight: 19, color: C.sub },
  comment: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: PAD, marginTop: 48 },
  commentBody: { flex: 1, gap: 6 },
  commentName: { fontFamily: fonts.body, fontSize: 13, fontWeight: '700', color: C.sunInk },
  commentText: { fontFamily: fonts.body, fontSize: 16, lineHeight: 28, fontWeight: '500', color: C.ink },
  source: { marginHorizontal: PAD, marginTop: 48, gap: 6 },
  sourceLink: { fontFamily: fonts.body, fontSize: 14, lineHeight: 24, fontWeight: '700', color: C.ink, textDecorationLine: 'underline' },
  sourceNote: { fontFamily: fonts.body, fontSize: 12, lineHeight: 20, color: C.sub },
});
