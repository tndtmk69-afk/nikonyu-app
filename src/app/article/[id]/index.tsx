import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CommentRow } from '@/components/nikonyu/comment';
import { BackIcon, ChatIcon, Fukumaru, StampFace } from '@/components/nikonyu/icons';
import { ArticleStory, PhotoTitle } from '@/components/nikonyu/rich-article';
import { BackHeader, LoadState, Page, text } from '@/components/nikonyu/ui';
import { C, CATEGORIES, fonts, STAMPS, type StampKind } from '@/constants/nikonyu';
import { api, useApi } from '@/lib/api';
import type { ArticleDetailResponse, ArticleListResponse } from '@/lib/api-types';
import { markRead, useRead } from '@/state/nikonyu-store';

export default function ArticleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const detail = useApi<ArticleDetailResponse>(`/api/articles/${id}`);
  const list = useApi<ArticleListResponse>('/api/articles');
  const read = useRead();
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (detail.data) markRead(detail.data.article.id);
  }, [detail.data]);

  if (!detail.data) {
    return (
      <Page>
        <BackHeader />
        <LoadState error={detail.error} onRetry={detail.reload} />
      </Page>
    );
  }

  const { article, comments } = detail.data;
  const today = list.data?.today ?? [];
  const todayIndex = today.findIndex((a) => a.id === article.id);
  const next = today.find((a, i) => i > todayIndex && !read[a.id]) ?? today.find((a) => !read[a.id] && a.id !== article.id);

  const toggleStamp = (kind: StampKind) => {
    const flip = (d: ArticleDetailResponse): ArticleDetailResponse => {
      const on = d.article.myStamps.includes(kind);
      return {
        ...d,
        article: {
          ...d.article,
          myStamps: on ? d.article.myStamps.filter((k) => k !== kind) : [...d.article.myStamps, kind],
          stamps: { ...d.article.stamps, [kind]: d.article.stamps[kind] + (on ? -1 : 1) },
        },
      };
    };
    detail.mutate(flip);
    setNotice(null);
    api('/api/stamps', { method: 'POST', body: { articleId: article.id, kind } }).catch((e: Error) => {
      detail.mutate(flip); // 保存できなかったので元に戻す
      setNotice(e.message);
    });
  };

  return (
    <Page bleed>
      <PhotoTitle article={article} height={500} large />
      <ArticleStory key={article.id} article={article} />

      <View style={styles.block}>
        <Text style={text.h2}>この記事、どうでした？</Text>
        <View style={styles.stampRow}>
          {STAMPS.map((s) => {
            const on = article.myStamps.includes(s.kind);
            return (
              <Pressable key={s.kind} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => toggleStamp(s.kind)} style={styles.stamp}>
                <View style={[styles.stampFace, on && { backgroundColor: s.tint, borderColor: s.ring }]}>
                  <StampFace kind={s.kind} size={44} />
                </View>
                <Text style={styles.stampLabel}>{s.label}</Text>
                <Text style={[styles.stampCount, on && styles.stampCountOn]}>{article.stamps[s.kind].toLocaleString('ja-JP')}</Text>
              </Pressable>
            );
          })}
        </View>
        {notice ? <Text style={styles.notice}>{notice}</Text> : null}
      </View>

      <View style={styles.block}>
        <Text style={text.h2}>みんなのひとこと</Text>
        {comments.length > 0 ? (
          <View>
            {comments.slice(0, 2).map((c) => (
              <CommentRow key={c.id} item={c} compact />
            ))}
          </View>
        ) : null}
        <Pressable
          accessibilityRole="link"
          onPress={() => router.push({ pathname: '/article/[id]/comments', params: { id: article.id } })}
          style={styles.commentsButton}>
          <ChatIcon size={18} />
          <Text style={styles.commentsButtonText}>{comments.length > 0 ? `${comments.length}件のひとことを見る・書く` : '最初のひとことを書く'}</Text>
        </Pressable>
      </View>

      {next ? (
        <Pressable accessibilityRole="link" onPress={() => router.replace({ pathname: '/article/[id]', params: { id: next.id } })} style={styles.next}>
          <PhotoTitle article={next} height={300} label={`つぎの記事　${CATEGORIES[next.category].label}`} />
        </Pressable>
      ) : today.length > 0 ? (
        <View style={styles.done}>
          <Fukumaru pose="jin" size={72} />
          <View style={styles.doneText}>
            <Text style={styles.doneTitle}>今日のにこにゅーは、これで全部です</Text>
            <Text style={styles.doneSub}>今日もいい日になりますように</Text>
          </View>
        </View>
      ) : null}

      {/* 写真の上に置く。本文に重ならないよう、いっしょにスクロールする */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="戻る"
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        style={[styles.back, { top: insets.top + 16 }]}>
        <BackIcon size={22} />
      </Pressable>
    </Page>
  );
}

const styles = StyleSheet.create({
  back: { position: 'absolute', left: 16, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.94)' },
  block: { paddingHorizontal: 24, paddingTop: 56, gap: 20 },
  stampRow: { flexDirection: 'row', justifyContent: 'space-between' },
  stamp: { alignItems: 'center', gap: 4, minWidth: 68 },
  stampFace: { width: 68, height: 68, borderRadius: 34, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  stampLabel: { fontFamily: fonts.body, fontSize: 13, fontWeight: '700', color: C.ink },
  stampCount: { fontFamily: fonts.body, fontSize: 13, color: C.sub },
  stampCountOn: { fontWeight: '700', color: C.ink },
  notice: { fontFamily: fonts.body, fontSize: 13, lineHeight: 20, color: C.danger },
  commentsButton: { minHeight: 52, borderRadius: 8, backgroundColor: C.ink, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  commentsButtonText: { fontFamily: fonts.body, fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
  next: { marginTop: 64, marginBottom: -32 },
  done: { marginTop: 64, marginBottom: -32, paddingVertical: 32, paddingHorizontal: 24, backgroundColor: C.sun, flexDirection: 'row', alignItems: 'center', gap: 16 },
  doneText: { flex: 1, gap: 4 },
  doneTitle: { fontFamily: fonts.body, fontSize: 16, lineHeight: 25, fontWeight: '900', color: C.ink },
  doneSub: { fontFamily: fonts.body, fontSize: 14, lineHeight: 22, color: C.ink },
});
