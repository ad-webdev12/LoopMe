// Checking a message. One calm screen: the app icon inside a ring that fills
// once, one line that never changes, and the message being checked. No
// sweeping, pulsing or claims about steps that may not be running.
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { T, font } from '../theme';
import { APP_ICON, Screen, motionOff } from '../ui/base';
import { Bubble, Highlighted, senderLabel, whenLabel } from '../ui/pieces';
import type { Ctx } from '../App';

const ACirc = Animated.createAnimatedComponent(Circle);
const R = 66, RING = 2 * Math.PI * R, SIZE = 160;

export default function CheckingScreen({ ctx }: { ctx: Ctx }) {
  const { C } = ctx;
  const rec = ctx.hist.find(h => h.id === ctx.recordId);
  const prog = useRef(new Animated.Value(motionOff() ? 0.9 : 0)).current;

  useEffect(() => {
    if (motionOff()) return;
    // Fills over the ~3 s the app holds this screen and stops short of full,
    // so it never looks finished before the answer is in.
    Animated.timing(prog, { toValue: 0.9, duration: 3000, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const track = C.dark ? 'rgba(13,107,87,.28)' : '#e3eeea';

  return (
    <Screen C={C} playKey="checking" scroll style={{ paddingHorizontal: 16 }}>
      <View style={{ alignItems: 'center', paddingTop: 48 }}>
        <View style={{ width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' }}>
          <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
            <Circle cx={SIZE / 2} cy={SIZE / 2} r={R} stroke={track} strokeWidth={7} fill="none" />
            <ACirc cx={SIZE / 2} cy={SIZE / 2} r={R} stroke={T.green} strokeWidth={7} strokeLinecap="round" fill="none"
              strokeDasharray={RING} strokeDashoffset={prog.interpolate({ inputRange: [0, 1], outputRange: [RING, 0] })}
              transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`} />
          </Svg>
          <Image source={APP_ICON} style={st.icon} />
        </View>
        <Text accessibilityLiveRegion="polite" allowFontScaling
          style={[font(26, '700', 1.25, -0.5), { color: C.ink, marginTop: 22, textAlign: 'center' }]}>Checking for signs of a scam…</Text>
      </View>

      <View style={[st.card, { backgroundColor: C.card }]}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={[font(15, '400'), { color: C.meta }]} allowFontScaling numberOfLines={1}>{senderLabel(rec, ctx.howOf(ctx.recordId))}</Text>
          <Text style={[font(15, '400'), { color: C.meta }]} allowFontScaling>{whenLabel(rec?.at || Date.now())}</Text>
        </View>
        <Bubble C={C} style={{ marginTop: 8, alignSelf: 'flex-start' }}>
          <Highlighted text={ctx.msg} matches={[]} color={C.ink} size={17} lh={1.4} numberOfLines={6} />
        </Bubble>
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  icon: { width: 84, height: 84, borderRadius: 20 },
  card: { marginTop: 32, borderRadius: 20, paddingTop: 14, paddingHorizontal: 16, paddingBottom: 16, marginBottom: 40 },
});
