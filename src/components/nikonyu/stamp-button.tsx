import { useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text } from 'react-native';

import { StampFace } from '@/components/nikonyu/icons';
import { C, fonts, type StampKind } from '@/constants/nikonyu';

type Props = { kind: StampKind; label: string; on: boolean; count: number; onPress: () => void };

// 記事の下のスタンプ。押すと色が付いて、ぽんと弾む
export function StampButton({ kind, label, on, count, onPress }: Props) {
  const [scale] = useState(() => new Animated.Value(1));
  const press = () => {
    if (!on) {
      scale.setValue(0.7);
      Animated.spring(scale, { toValue: 1, friction: 3.5, tension: 160, useNativeDriver: Platform.OS !== 'web' }).start();
    }
    onPress();
  };
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${label} ${count}`} onPress={press} style={styles.button}>
      <Animated.View style={{ transform: [{ scale }] }}>
        <StampFace kind={kind} size={56} on={on} />
      </Animated.View>
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.count, on && styles.countOn]}>{count.toLocaleString('ja-JP')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { alignItems: 'center', minWidth: 72 },
  label: { fontFamily: fonts.body, fontSize: 13, lineHeight: 20, fontWeight: '700', color: C.ink, marginTop: 8 },
  count: { fontFamily: fonts.body, fontSize: 13, lineHeight: 20, color: C.sub },
  countOn: { fontWeight: '700', color: C.ink },
});
