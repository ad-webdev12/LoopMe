// Floating tab bar: Check, Family, History. Every tab always shows its icon
// and its name; the active one sits in a dark-green capsule that slides
// between them. Settings lives inside Family, so its screens keep Family lit.
//
import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import * as Haptics from 'expo-haptics';
import { ScanText, Clock, Users, LucideIcon } from 'lucide-react-native';
import { T, font, Palette } from '../theme';
import { motionOff } from './base';

export type TabId = 'home' | 'history' | 'family' | 'settings' | 'ward';

const SETTINGS_SCREENS = ['settings', 'learn', 'setup', 'caregiver', 'blocked', 'safe', 'drawerInfo', 'numbers', 'howto', 'advanced', 'privacy', 'name'];
const PAD = 8;

export default function TabBar({ C, screen, go, careMode, watchName }: { C: Palette; screen: string; go: (t: TabId) => void; careMode: boolean; watchName: string }) {
  const { width } = useWindowDimensions();
  const tabs: { t: TabId; label: string; Icon: LucideIcon; on: boolean }[] = careMode
    ? [
        { t: 'ward', label: watchName || 'Family', Icon: Users, on: ['ward', 'wardItem', 'maria', ...SETTINGS_SCREENS].includes(screen) },
        { t: 'home', label: 'Check', Icon: ScanText, on: ['home', 'checking'].includes(screen) },
        { t: 'history', label: 'History', Icon: Clock, on: screen === 'history' },
      ]
    : [
        { t: 'home', label: 'Check', Icon: ScanText, on: ['home', 'checking', 'callcheck'].includes(screen) },
        { t: 'family', label: 'Family', Icon: Users, on: ['family', 'ask', 'maria', 'watchedBy', 'watch', 'ward', 'wardItem', ...SETTINGS_SCREENS].includes(screen) },
        { t: 'history', label: 'History', Icon: Clock, on: screen === 'history' },
      ];
  const SIDE = 20;
  // Settings and its sub-screens have no tab of their own on this phone, so
  // nothing is highlighted there.
  const found = tabs.findIndex(t => t.on);
  const none = found < 0;
  const active = none ? 0 : found;
  const cell = (width - SIDE * 2 - PAD * 2) / tabs.length;
  const x = useRef(new Animated.Value(active * cell)).current;
  const prev = useRef(active);

  useEffect(() => {
    const target = active * cell;
    if (prev.current !== active) {
      prev.current = active;
      Animated.timing(x, { toValue: target, duration: motionOff() ? 0 : 200, useNativeDriver: true }).start();
      Haptics.selectionAsync().catch(() => {});
    } else {
      x.setValue(target);
    }
  }, [active, cell, none]); // eslint-disable-line react-hooks/exhaustive-deps

  const idle = C.dark ? '#aeaeb2' : '#5c5c60';
  return (
    <View style={[st.bar, { left: SIDE, right: SIDE, backgroundColor: C.card, shadowColor: '#000' }]} pointerEvents="box-none">
      <Animated.View style={[st.pill, { width: cell, transform: [{ translateX: x }] }, none && { opacity: 0 }]} pointerEvents="none" />
      {tabs.map((t, i) => {
        const on = !none && i === active;
        return (
          <Pressable key={t.t} onPress={() => go(t.t)} accessibilityRole="tab" accessibilityLabel={t.label} accessibilityState={{ selected: on }}
            style={({ pressed }) => [{ width: cell, height: 56, alignItems: 'center', justifyContent: 'center', gap: 3 }, pressed && { opacity: 0.6 }]}>
            <t.Icon size={23} color={on ? '#fff' : idle} strokeWidth={on ? 2.3 : 1.9} />
            <Text style={[font(13, '600'), { color: on ? '#fff' : idle }]} numberOfLines={1} allowFontScaling={false}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const st = StyleSheet.create({
  bar: {
    position: 'absolute', bottom: 28, height: 72, borderRadius: 36,
    paddingHorizontal: PAD, flexDirection: 'row', alignItems: 'center',
    shadowOpacity: 0.12, shadowRadius: 30, shadowOffset: { width: 0, height: 10 }, zIndex: 6,
  },
  pill: { position: 'absolute', left: PAD, top: 8, height: 56, borderRadius: 28, backgroundColor: T.greenDeep },
});
