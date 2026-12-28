import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { CheckCircleIcon, Fukumaru } from '@/components/nikonyu/icons';
import { phraseWeb, PhotoTitle } from '@/components/nikonyu/rich-article';
import { ArticleImage, LoadState, Page, text } from '@/components/nikonyu/ui';
import { C, CATEGORIES, CATEGORY_ORDER, fonts, type CategoryId } from '@/constants/nikonyu';
import { useApi } from '@/lib/api';
import type { ApiArticle, ArticleListResponse } from '@/lib/api-types';
import { useRead, useSession } from '@/state/nikonyu-store';

function todayLabel() {
  const d = new Date();
  return `${d.getMonth() + 1}月${d.getDate()}日（${'日月火水木金土'.charAt(d.getDay())}）`;
}

// 「2026-12-27」→ 12月27日・日曜日。前の日は「きのう」と添える
function dayLabel(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return { date: `${m}月${d}日`, week: `${'日月火水木金土'.charAt(day.getDay())}曜日${day.toDateString() === yesterday.toDateString() ? '・きのう' : ''}` };
}

// 届いた日ごとにまとめる（記事は新しい日から順に並んでいる）
function groupByDay(articles: ApiArticle[]) {
  const days: { date: string; articles: ApiArticle[] }[] = [];
  for (const a of articles) {
    const date = a.featuredDate ?? '';
    if (days.at(-1)?.date === date) days.at(-1)!.articles.push(a);
    else days.push({ date, articles: [a] });
  }
  return days;
}

function openArticle(id: string) {
  router.push({ pathname: '/article/[id]', params: { id } });
}

export default function TodayScreen() {
  const session = useSession();
  const read = useRead();
  const { data, error, reload } = useApi<ArticleListResponse>('/api/articles');
  const [cat, setCat] = useState<CategoryId | 'all'>('all');

  const header = (
    <View style={styles.header}>
      <Text style={styles.brandText}>にこにゅー</Text>
      <Pressable accessibilityRole="button" onPress={() => router.push('/login')} style={styles.account}>
        {session?.profile.picture ? (
          <Image source={session.profile.picture} style={styles.accountImage} contentFit="cover" />
        ) : (
          <Text style={styles.accountText}>{session ? session.profile.name : 'ログイン'}</Text>
        )}
      </Pressable>
    </View>
  );

  if (!data) {
    return (
      <Page>
        {header}
        <LoadState error={error} onRetry={reload} />
      </Page>
    );
  }

  const today = data.today;
  const readCount = today.filter((a) => read[a.id]).length;
  // まだ読んでいない最初の記事を大きく出す。全部読んだら1本目
  const top = today.find((a) => !read[a.id]) ?? today[0];
  const others = today.filter((a) => a.id !== top?.id);
  const remaining = today.length - readCount;
  const archive = cat === 'all' ? data.archive : [...today, ...data.archive].filter((a) => a.category === cat);

  return (
    <Page>
      {header}

      {data.sample ? (
        <Text style={styles.sampleNote}>データベースが未設定のため、サンプル記事を表示しています（スタンプとひとことは保存されません）</Text>
      ) : null}

      <View style={styles.greeting}>
        <View style={styles.greetingText}>
          <Text style={styles.greetingDate}>{todayLabel()}</Text>
          <Text style={text.h1}>今日のいいニュース</Text>
        </View>
        <Fukumaru size={76} />
      </View>
      <View style={styles.progressRow}>
        <View style={styles.progressBars}>
          {today.map((a) => (
            <View key={a.id} style={[styles.progressBar, read[a.id] && styles.progressBarOn]} />
          ))}
        </View>
        <Text style={styles.progressText}>
          {readCount} / {today.length} 読んだ
        </Text>
      </View>

      {top ? (
        <Pressable accessibilityRole="link" onPress={() => openArticle(top.id)}>
          <PhotoTitle article={top} height={440} large>
            <Text numberOfLines={2} style={styles.topLead}>
              {top.lead}
            </Text>
          </PhotoTitle>
        </Pressable>
      ) : null}

      <View style={styles.list}>
        {others.map((a, i) => (
          <Pressable key={a.id} accessibilityRole="link" onPress={() => openArticle(a.id)} style={[styles.row, i > 0 && styles.rowLine]}>
            <View style={styles.rowText}>
              <Text style={[styles.rowMeta, { color: CATEGORIES[a.category].fg }]}>
                {CATEGORIES[a.category].label}　<Text style={styles.rowRegion}>{a.region}</Text>
              </Text>
              <Text style={[styles.rowTitle, phraseWeb, read[a.id] && styles.rowTitleRead]}>{a.title}</Text>
              {read[a.id] ? (
                <View style={styles.stat}>
                  <CheckCircleIcon />
                  <Text style={styles.readText}>読んだ</Text>
                </View>
              ) : null}
            </View>
            <View style={styles.rowImage}>
              <ArticleImage article={a} width={116} height={116} />
            </View>
          </Pressable>
        ))}
      </View>

      <View style={styles.finish}>
        <Fukumaru pose={remaining === 0 ? 'jin' : 'basic'} size={64} />
        <View style={styles.finishText}>
          <Text style={styles.finishTitle}>{remaining === 0 ? '今日の分は、全部読みました' : `あと${remaining}本で読み終わり`}</Text>
          <Text style={styles.finishSub}>{remaining === 0 ? '今日もいい日になりますように' : '全部読むと、ふくまるが喜びます'}</Text>
        </View>
      </View>

      <Text style={[text.h2, styles.moreTitle]}>もっと読む</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
        {(['all', ...CATEGORY_ORDER] as const).map((id) => {
          const on = id === cat;
          return (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => setCat(id)}
              style={[styles.tab, on && { borderBottomColor: id === 'all' ? C.ink : CATEGORIES[id].fg }]}>
              <Text style={[styles.tabText, on && { color: id === 'all' ? C.ink : CATEGORIES[id].fg }]}>{id === 'all' ? 'すべて' : CATEGORIES[id].label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {archive.length === 0 ? <Text style={styles.empty}>まだ記事がありません</Text> : null}
      {groupByDay(archive).map((day) => (
        <View key={day.date} style={styles.day}>
          {/^\d{4}-\d\d-\d\d$/.test(day.date) ? (
            <View style={styles.dayHead}>
              <Text accessibilityRole="header" style={styles.dayDate}>
                {dayLabel(day.date).date}
              </Text>
              <Text style={styles.dayWeek}>{dayLabel(day.date).week}</Text>
            </View>
          ) : null}
          <View style={styles.grid}>
            {day.articles.map((a, i) => {
              const wide = i === 0 && day.articles.length % 2 === 1; // 奇数のときは1本目を横幅いっぱいにして、すき間を作らない
              return (
                <Pressable key={a.id} accessibilityRole="link" onPress={() => openArticle(a.id)} style={wide ? styles.tileWide : styles.tile}>
                  <View style={styles.tileImage}>
                    <ArticleImage article={a} width="100%" height={wide ? 200 : 130} />
                  </View>
                  <Text style={[styles.rowMeta, { color: CATEGORIES[a.category].fg }]}>{CATEGORIES[a.category].label}</Text>
                  <Text style={[wide ? styles.rowTitle : styles.tileTitle, phraseWeb, read[a.id] && styles.rowTitleRead]}>{a.title}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}

      <Text style={[text.small, styles.note]}>
        {data.sample ? '試作版です。記事とひとことは、すべて架空のサンプルです。' : '試作版です。記事は、海外メディアの内容をもとにAIが書いています。'}
      </Text>
      <Pressable accessibilityRole="link" onPress={() => router.push('/about')} style={styles.aboutLink}>
        <Text style={styles.aboutLinkText}>このアプリについて</Text>
      </Pressable>
    </Page>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 24, paddingRight: 18, paddingTop: 8 },
  brandText: { fontFamily: fonts.rounded, fontWeight: '800', fontSize: 22, color: C.ink },
  account: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  accountImage: { width: 32, height: 32, borderRadius: 16 },
  accountText: { fontFamily: fonts.body, fontSize: 14, fontWeight: '700', color: C.ink },
  sampleNote: { marginHorizontal: 24, marginTop: 4, fontFamily: fonts.body, fontSize: 12, lineHeight: 19, color: C.sub },
  greeting: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingHorizontal: 24, paddingTop: 12 },
  greetingText: { flex: 1, gap: 2, paddingBottom: 4 },
  greetingDate: { fontFamily: fonts.body, fontSize: 14, fontWeight: '500', color: C.sub },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 24, paddingTop: 12, paddingBottom: 22 },
  progressBars: { flex: 1, flexDirection: 'row', gap: 5 },
  progressBar: { flex: 1, height: 5, borderRadius: 3, backgroundColor: '#ECE7DE' },
  progressBarOn: { backgroundColor: C.sunDeep },
  progressText: { fontFamily: fonts.body, fontSize: 13, fontWeight: '700', color: C.ink },
  topLead: { fontFamily: fonts.body, fontSize: 14, lineHeight: 24, color: '#FFFFFF' },
  list: { paddingHorizontal: 24, paddingTop: 8 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 18, paddingVertical: 22 },
  rowLine: { borderTopWidth: 1, borderTopColor: C.rule },
  rowText: { flex: 1, gap: 6 },
  rowMeta: { fontFamily: fonts.body, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  rowRegion: { fontWeight: '400', color: C.sub },
  rowTitle: { fontFamily: fonts.body, fontSize: 17, lineHeight: 26, fontWeight: '700', color: C.ink },
  rowTitleRead: { color: C.sub },
  rowImage: { width: 116, height: 116, borderRadius: 8, overflow: 'hidden' },
  stat: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  readText: { fontFamily: fonts.body, fontSize: 12, fontWeight: '700', color: C.good },
  finish: { marginTop: 16, paddingVertical: 28, paddingHorizontal: 24, backgroundColor: C.sun, flexDirection: 'row', alignItems: 'center', gap: 16 },
  finishText: { flex: 1, gap: 4 },
  finishTitle: { fontFamily: fonts.body, fontSize: 17, lineHeight: 26, fontWeight: '900', color: C.ink },
  finishSub: { fontFamily: fonts.body, fontSize: 13, lineHeight: 21, color: C.ink },
  moreTitle: { paddingHorizontal: 24, paddingTop: 48 },
  tabs: { paddingHorizontal: 24, gap: 22, paddingTop: 8 },
  tab: { minHeight: 48, justifyContent: 'center', borderBottomWidth: 3, borderBottomColor: 'transparent' },
  tabText: { fontFamily: fonts.body, fontSize: 15, fontWeight: '700', color: C.sub },
  empty: { fontFamily: fonts.body, fontSize: 14, color: C.sub, paddingHorizontal: 24, paddingTop: 24 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingHorizontal: 24, paddingTop: 16, rowGap: 28 },
  day: { paddingTop: 36 },
  dayHead: { flexDirection: 'row', alignItems: 'baseline', gap: 10, paddingHorizontal: 24 },
  dayDate: { fontFamily: fonts.body, fontSize: 22, lineHeight: 32, fontWeight: '900', color: C.ink },
  dayWeek: { fontFamily: fonts.body, fontSize: 13, fontWeight: '500', color: C.sub },
  tile: { width: '47.5%', gap: 6 },
  tileWide: { width: '100%', gap: 6 },
  tileImage: { borderRadius: 8, overflow: 'hidden', marginBottom: 4 },
  tileTitle: { fontFamily: fonts.body, fontSize: 14, lineHeight: 22, fontWeight: '700', color: C.ink },
  note: { textAlign: 'center', marginTop: 48, paddingHorizontal: 24 },
  aboutLink: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  aboutLinkText: { fontFamily: fonts.body, fontSize: 13, fontWeight: '700', color: C.ink, textDecorationLine: 'underline' },
});
