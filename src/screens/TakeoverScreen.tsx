// The verdict, full screen: red (likely a scam), amber (be careful), green
// (no scam signs). What to do and the buttons come first; the message with its
// flagged phrases sits behind "Why was this flagged?".
import { highlights, headline as explainHeadline } from '../engine/explain';
import React, { useEffect, useState } from 'react';
import * as Speech from 'expo-speech';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Phone, Send, ChevronDown, ChevronUp } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { T, font } from '../theme';
import { Takeover, Pill, Avatar } from '../ui/base';
import { MessageCard, loopPerson, firstName, senderLabel, whenLabel } from '../ui/pieces';
import type { Ctx } from '../App';

export default function TakeoverScreen({ ctx }: { ctx: Ctx }) {
  const { C, settings: s } = ctx;
  const v = ctx.verdict;
  const rec = ctx.hist.find(h => h.id === ctx.recordId);
  const level = ctx.screen === 'scam' ? 'red' : ctx.screen === 'amber' ? 'amber' : 'green';
  const color = level === 'red' ? T.red : level === 'amber' ? T.amber : T.green;
  const person = loopPerson(s);
  const who = firstName(person?.name) || '';
  const sender = senderLabel(rec, ctx.howOf(ctx.recordId));
  const digits = (rec?.sender || '').replace(/\D/g, '');
  const canBlock = digits.length >= 7 && !s.blocked.includes(digits);
  // Who to call: the person in the loop first, then anyone saved with a number.
  const trusted = [person, ...s.trusted].find(p => !!p && (p.phone || '').replace(/\D/g, '').length >= 3) || null;

  const block = async () => {
    if (!rec?.sender) return;
    await ctx.blockNumber(rec.sender);
    ctx.back();
  };
  const call = (phone: string) => Linking.openURL('tel:' + phone.replace(/[^\d+]/g, '')).catch(() => {});
  const ask = () => { if (person?.linked) ctx.go('ask'); else { ctx.flash('Send someone the invite first.'); ctx.go('family'); } };

  // The engine's "nothing to check" step names a "Check it" button this app
  // doesn't have; say what to actually do.
  const safeStep = /check it/i.test(v?.safeStep || '') ? 'There were no words to check. Paste or type the message itself, then check it again.' : v?.safeStep;
  // A phone call (from "Check a phone call") has nothing to reply to.
  const isCall = !!rec?.tags?.includes('call');
  // Say what the app can stand behind: "likely", never "this is".
  const headline = level === 'red' ? (isCall ? 'Likely a scam call.\nHang up.' : 'Likely a scam.\nDon’t reply.') : level === 'amber' ? 'Be careful.' : 'No scam signs found.';
  const [why, setWhy] = useState(false);
  // "Looped in" only once the send really went through.
  const shared = !!rec && ctx.sharedIds.includes(rec.id);
  // Read answers aloud (Settings): the verdict is spoken as it appears.
  useEffect(() => {
    if (!s.readAloud) return;
    Speech.speak(headline.replace('\n', ' ') + ' ' + sub, { rate: 0.9 });
    return () => { Speech.stop(); };
  }, [ctx.recordId]); // eslint-disable-line react-hooks/exhaustive-deps
  // One plain line here; the reasons, one by one, live on Show me more.
  const sub = isCall && level === 'red' ? 'If they call again, hang up. Then call the person or company on a number you already have.' : explainHeadline(ctx.msg, level, v?.tags || []);

  return (
    <Takeover color={color} haptic={level === 'red' ? 'error' : level === 'amber' ? 'warning' : null} playKey={ctx.recordId + level}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingTop: 70, paddingHorizontal: 22, paddingBottom: 30 }} showsVerticalScrollIndicator={false}>
        <Text style={[font(50, '800', 1.0, -1), { color: '#fff' }]} allowFontScaling>{headline}</Text>
        <Text style={[font(22, '600', 1.3), { color: '#fff', marginTop: 14 }]} allowFontScaling>{sub}</Text>

        {level !== 'green' && (
          <View style={st.todo}>
            <Text style={[font(15, '700', 1.3), { color: '#fff', opacity: 0.85, letterSpacing: 0.4 }]} allowFontScaling>WHAT TO DO</Text>
            <Text style={[font(19, '500', 1.4), { color: '#fff', marginTop: 6 }]} allowFontScaling>{level === 'red'
              ? (isCall ? 'Hang up and call back on a number you already have.' : safeStep || 'Don’t tap the link or reply. Delete the message.')
              : safeStep || 'Don’t tap or reply yet. Check with them on a number you already have.'}</Text>
          </View>
        )}
        {level === 'green' && (
          <Text style={[font(16, '400', 1.45), { color: '#fff', marginTop: 18 }]} allowFontScaling>
            {/feels off/i.test(safeStep || '') ? safeStep
              : (safeStep && safeStep !== 'Nothing to do.' ? safeStep + ' ' : '') + 'If it still feels off, ' + (who ? 'ask ' + who + '.' : 'ask someone you trust.')}
          </Text>
        )}

        <View style={{ marginTop: 22, gap: 10 }}>
          {level !== 'green' && person?.linked && shared && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 }}>
              <Avatar name={person.name} photo={person.photo} size={30} onPhoto />
              <Text style={[font(15, '600'), { color: '#fff' }]} allowFontScaling>{who} has been sent this.</Text>
            </View>
          )}
          {level === 'red' && (
            <>
              {canBlock && <Pill label="Block Number" bg="#fff" color={T.red} onPress={block} />}
              {!!trusted && <Pill label={'Call ' + firstName(trusted.name)} bg={canBlock ? 'rgba(255,255,255,.2)' : '#fff'} color={canBlock ? '#fff' : T.red} onPress={() => call(trusted.phone)} />}
              <Pill label="Close" bg={canBlock || trusted ? 'rgba(255,255,255,.2)' : '#fff'} color={canBlock || trusted ? '#fff' : T.red} onPress={() => ctx.back()} />
            </>
          )}
          {level === 'amber' && (
            <>
              {!!trusted && <Pill label={'Call ' + firstName(trusted.name)} bg="#fff" color={T.amberInk} onPress={() => call(trusted.phone)} icon={<Phone size={18} color={T.amberInk} strokeWidth={2.2} />} />}
              {person?.linked && <Pill label={'Ask ' + who} bg={trusted ? 'rgba(255,255,255,.22)' : '#fff'} color={trusted ? '#fff' : T.amberInk} onPress={ask} icon={<Send size={18} color={trusted ? '#fff' : T.amberInk} strokeWidth={2.2} />} />}
              <Pill label="Close" bg={!person?.linked && !trusted ? '#fff' : 'rgba(255,255,255,.22)'} color={!person?.linked && !trusted ? T.amberInk : '#fff'} onPress={() => ctx.back()} />
            </>
          )}
          {level === 'green' && (
            <>
              <Pill label="Done" bg="#fff" color={T.greenDeep} onPress={() => { Haptics.selectionAsync().catch(() => {}); ctx.back(); }} />
              <Pill label={who ? 'Ask ' + who + ' anyway' : 'Ask someone anyway'} bg="rgba(255,255,255,.2)" onPress={ask} />
              {!!rec && (
                <Pressable onPress={() => ctx.markScam(rec.id)} accessibilityRole="button" style={{ height: 46, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={[font(16, '600'), { color: '#fff' }]} allowFontScaling>No, this is a scam</Text>
                </Pressable>
              )}
            </>
          )}
        </View>

        <Pressable onPress={() => setWhy(w => !w)} accessibilityRole="button" accessibilityState={{ expanded: why }}
          style={({ pressed }) => [st.why, pressed && { opacity: 0.7 }]}>
          <Text style={[font(17, '600'), { color: '#fff', flex: 1 }]} allowFontScaling>{level === 'green' ? 'What was checked' : 'Why was this flagged?'}</Text>
          {why ? <ChevronUp size={20} color="#fff" /> : <ChevronDown size={20} color="#fff" />}
        </Pressable>
        {why && (
          <>
        <MessageCard C={{ ...C, card: '#fff', ink: '#000', meta: '#000' }} sender={sender} when={whenLabel(rec?.at || Date.now())} text={ctx.msg}
          matches={highlights(ctx.msg, level, v?.tags || [])}
          mark={level === 'amber' ? T.amberInk : T.redInk} underline={level === 'amber' ? T.amber : T.red}
          shadow={level === 'red' ? 'rgba(80,10,0,.25)' : level === 'amber' ? 'rgba(60,30,0,.25)' : undefined}
          style={{ marginTop: 12 }} />

            <Pressable onPress={() => ctx.go('detail')} accessibilityRole="button" style={{ height: 48, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={[font(16, '600'), { color: '#fff', textDecorationLine: 'underline' }]} allowFontScaling>See every reason</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </Takeover>
  );
}

const st = StyleSheet.create({
  why: { marginTop: 18, minHeight: 52, borderRadius: 16, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,.12)' },
  todo: { marginTop: 18, borderRadius: 18, padding: 16, backgroundColor: 'rgba(255,255,255,.16)' },
});
