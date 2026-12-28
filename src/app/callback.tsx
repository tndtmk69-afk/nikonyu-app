import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { Fukumaru } from '@/components/nikonyu/icons';
import { C, fonts } from '@/constants/nikonyu';
import { completeWebLogin } from '@/lib/line-auth';

// LINEから戻ってくるページ。Web版ではここでログインを終えて、元いたページに移る
export default function CallbackScreen() {
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // スマホでは戻りURLでこの画面が開くことがあるので、待っているログイン画面に戻す
    if (Platform.OS !== 'web') {
      if (router.canGoBack()) router.back();
      else router.replace('/');
      return;
    }
    if (started.current) return; // 認可コードは1回しか使えない
    started.current = true;
    completeWebLogin(window.location.search)
      .then((from) => router.replace(from as '/'))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  return (
    <View style={styles.container}>
      <Fukumaru pose={error ? 'oops' : 'basic'} size={96} />
      {error ? (
        <>
          <Text style={styles.title}>ログインできませんでした</Text>
          <Text style={styles.text}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={() => router.replace('/login')} style={styles.button}>
            <Text style={styles.buttonText}>もう一度ログインする</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Text style={styles.text}>ログインしています…</Text>
          <ActivityIndicator color={C.ink} />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 32, backgroundColor: C.bg },
  title: { fontFamily: fonts.body, fontSize: 20, lineHeight: 30, fontWeight: '900', color: C.ink },
  text: { fontFamily: fonts.body, fontSize: 15, lineHeight: 26, color: C.ink, textAlign: 'center', maxWidth: 360 },
  button: { minHeight: 52, paddingHorizontal: 28, borderRadius: 8, backgroundColor: C.ink, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontFamily: fonts.body, fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
});
