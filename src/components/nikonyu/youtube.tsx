import { Image } from 'expo-image';
import { createElement } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { C, fonts } from '@/constants/nikonyu';
import type { Story } from '@/server/story';

const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

// YouTube の公式プレーヤー。決まりにより、プレーヤーの上には何も重ねない
export function YouTubePlayer({ video }: { video: NonNullable<Story['video']> }) {
  return (
    <View style={styles.block}>
      {Platform.OS === 'web' ? (
        <View style={styles.player}>
          {createElement('iframe', {
            src: `https://www.youtube.com/embed/${video.id}?playsinline=1&rel=0&hl=ja`,
            title: video.title,
            loading: 'lazy',
            allow: 'encrypted-media; picture-in-picture; fullscreen',
            allowFullScreen: true,
            referrerPolicy: 'strict-origin-when-cross-origin',
            style: { width: '100%', height: '100%', border: 0 },
          })}
        </View>
      ) : (
        <Pressable accessibilityRole="link" accessibilityLabel={`YouTubeで動画を見る：${video.title}`} onPress={() => Linking.openURL(watchUrl(video.id))} style={styles.player}>
          <Image source={{ uri: `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg` }} style={StyleSheet.absoluteFill} contentFit="cover" />
        </Pressable>
      )}
      <Text accessibilityRole="link" style={styles.credit} onPress={() => Linking.openURL(watchUrl(video.id))}>
        YouTube：{video.title} / {video.channel}
      </Text>
    </View>
  );
}

// 動画に付いたコメント。訳だけでなく原文も載せ、YouTube のコメントに移れるようにする
export function YouTubeComments({ video, comments }: { video: NonNullable<Story['video']>; comments: NonNullable<Story['videoComments']> }) {
  return (
    <View style={styles.comments}>
      <Text accessibilityRole="header" style={styles.heading}>
        動画を見た人の声
      </Text>
      {comments.map((c) => (
        <Pressable key={c.id} accessibilityRole="link" onPress={() => Linking.openURL(`${watchUrl(video.id)}&lc=${c.id}`)} style={styles.comment}>
          <Text style={styles.ja}>{c.ja}</Text>
          {c.ja !== c.text ? <Text style={styles.original}>{c.text}</Text> : null}
          {c.likes > 0 ? <Text style={styles.likes}>高評価 {c.likes.toLocaleString('ja-JP')}</Text> : null}
        </Pressable>
      ))}
      <Text style={styles.note}>YouTubeのコメントです。日本語訳はAIによるものです。押すとYouTubeで開きます。</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { paddingTop: 24 },
  player: { width: '100%', aspectRatio: 16 / 9, minHeight: 200, backgroundColor: '#000000' },
  credit: { fontFamily: fonts.body, fontSize: 12, lineHeight: 19, color: C.sub, paddingHorizontal: 24, paddingTop: 10 },
  comments: { paddingHorizontal: 24, paddingTop: 48, gap: 18 },
  heading: { fontFamily: fonts.body, fontSize: 22, lineHeight: 32, fontWeight: '900', color: C.ink },
  comment: { gap: 6, paddingBottom: 18, borderBottomWidth: 1, borderBottomColor: C.rule },
  ja: { fontFamily: fonts.body, fontSize: 16, lineHeight: 28, fontWeight: '500', color: C.ink },
  original: { fontFamily: fonts.body, fontSize: 13, lineHeight: 21, color: C.sub },
  likes: { fontFamily: fonts.body, fontSize: 12, lineHeight: 18, color: C.sub },
  note: { fontFamily: fonts.body, fontSize: 12, lineHeight: 20, color: C.sub },
});
