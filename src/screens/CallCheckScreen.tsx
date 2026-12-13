// Check a phone call: tick what the caller asked for. Money, codes, personal
// details, device access or pressure is a likely scam call; it becomes a check
// in History so the family can see it and the number can be blocked.
import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { T, font } from '../theme';
import { Screen, BackLink, ScreenTitle, Lead, Swap, Pill } from '../ui/base';
import { loopPerson, firstName } from '../ui/pieces';
import { newRecord, addCheck } from '../lib/history';
import * as Family from '../lib/family';
import type { Ctx } from '../App';

// What the caller asked for. Tick any that fit; any of the first five is how
// scam calls work. "Something else" alone means check before acting.
const ASKS: { label: string; tag: string }[] = [
  { label: 'Send money or buy gift cards', tag: 'asked for money or gift cards' },
  { label: 'Share a password or a code sent to me', tag: 'asked for a password or a code' },
  { label: 'Give my bank, card or Social Security number', tag: 'asked for personal details' },
  { label: 'Install something or let them on my computer', tag: 'asked to get onto a device' },
  { label: 'Do it right now, or keep it secret', tag: 'rushed or asked for secrecy' },
  { label: 'Something else', tag: '' },
];
type Result = 'scam' | 'careful' | 'unsure' | 'fine';

export default function CallCheckScreen({ ctx }: { ctx: Ctx }) {
  const { C, settings: s } = ctx;
  const [picked, setPicked] = useState<number[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [shared, setShared] = useState(false);
  const [asking, setAsking] = useState(false);
  const [num, setNum] = useState('');
  const who = firstName(loopPerson(s)?.name);
  const toggle = (k: number) => setPicked(p => p.includes(k) ? p.filter(x => x !== k) : [...p, k]);

  const finish = async (r: Result) => {
    setResult(r);
    if (r !== 'scam') return;
    const what = ASKS.filter((x, k) => picked.includes(k) && x.tag).map(x => x.tag);
    const rec = newRecord({ message: 'A phone call. The caller ' + what.join(', ') + '.', level: 'red', score: 60, tags: ['call'], reason: 'Scam calls often ask for this.', source: 'typed' });
    rec.sender = 'A phone call';
    await addCheck(rec);
    ctx.refreshHist();
    if (s.familyLinked && s.familyRole === 'owner') setShared(await Family.publish(rec, s, false));
  };
  const check = () => {
    if (!picked.length) { ctx.flash('Tick what they asked for, or tap I’m not sure.'); return; }
    finish(picked.some(k => ASKS[k].tag) ? 'scam' : 'careful');
  };
  const blockEntered = async () => {
    const d = num.replace(/\D/g, '');
    if (d.length < 7) { ctx.flash('Type the whole number, with the area code.'); return; }
    setAsking(false);
    await ctx.blockNumber(num);
    ctx.go('home');
  };

  return (
    <Screen C={C} playKey="callcheck" scroll>
      <BackLink onPress={() => ctx.go('home')} />
      <ScreenTitle C={C} top={8}>Check a phone call</ScreenTitle>

      {!result ? (
        <>
          <Lead C={C}>What did the caller ask you to do? Tick any that fit.</Lead>
          <View style={[st.card, { backgroundColor: C.card, paddingVertical: 6 }]}>
            {ASKS.map((x, k) => {
              const on = picked.includes(k);
              return (
                <Pressable key={k} onPress={() => toggle(k)} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                  style={({ pressed }) => [st.row, k < ASKS.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.sep2 }, pressed && { opacity: 0.6 }]}>
                  <View style={[st.box, { borderColor: on ? C.accent : C.ink2, backgroundColor: on ? C.accent : 'transparent' }]}>
                    {on && <Check size={18} color="#fff" strokeWidth={3} />}
                  </View>
                  <Text style={[font(18, '500', 1.3), { color: C.ink, flex: 1 }]} allowFontScaling>{x.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={{ paddingHorizontal: 16, marginTop: 18, gap: 10 }}>
            <Pill label="Check this call" bg={C.accent} onPress={check} />
            <Pill label="They didn’t ask for anything" bg={C.card} color={C.ink} onPress={() => finish('fine')} />
            <Pressable onPress={() => finish('unsure')} accessibilityRole="button" style={{ height: 52, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={[font(17, '600'), { color: C.accent }]} allowFontScaling>I’m not sure what they wanted</Text>
            </Pressable>
          </View>
        </>
      ) : result === 'scam' ? (
        <Swap playKey="scam" style={[st.card, { backgroundColor: T.red, paddingVertical: 22, paddingHorizontal: 20 }]}>
          <Text style={[font(28, '800', 1.1), { color: '#fff' }]} allowFontScaling>That sounds like a scam call.</Text>
          <Text style={[font(18, '500', 1.4), { color: '#fff', marginTop: 10 }]} allowFontScaling>Don’t do what they asked. If they call again, hang up. Then call the person or company on a number you already have.</Text>
          <Pill label="Block the number" bg="#fff" color={T.red} height={56} style={{ marginTop: 18 }} onPress={() => setAsking(true)} />
          {shared && who
            ? <Text style={[font(16, '600'), { color: '#fff', marginTop: 14, textAlign: 'center' }]} allowFontScaling>{who} has been looped in.</Text>
            : <Pill label={who ? 'Ask ' + who : 'Ask someone you trust'} bg="rgba(255,255,255,.2)" height={56} style={{ marginTop: 10 }} onPress={() => ctx.go('family')} />}
          <Pill label="Done" bg="rgba(255,255,255,.2)" height={56} style={{ marginTop: 10 }} onPress={() => ctx.go('home')} />
        </Swap>
      ) : result === 'fine' ? (
        <Swap playKey="fine" style={[st.card, { backgroundColor: T.green, paddingVertical: 22, paddingHorizontal: 20 }]}>
          <Text style={[font(28, '800', 1.1), { color: '#fff' }]} allowFontScaling>No common warning signs.</Text>
          <Text style={[font(18, '500', 1.4), { color: '#fff', marginTop: 10 }]} allowFontScaling>If they call back asking for money, a code or your details, treat it as a scam. If anything feels off, {who ? 'ask ' + who : 'ask someone you trust'}.</Text>
          <Pill label="Done" bg="#fff" color={T.greenDeep} height={56} style={{ marginTop: 18 }} onPress={() => ctx.go('home')} />
        </Swap>
      ) : (
        <Swap playKey={result} style={[st.card, { backgroundColor: T.amber, paddingVertical: 22, paddingHorizontal: 20 }]}>
          <Text style={[font(28, '800', 1.1), { color: '#fff' }]} allowFontScaling>{result === 'unsure' ? 'That’s okay. Be careful.' : 'Be careful.'}</Text>
          <Text style={[font(18, '500', 1.4), { color: '#fff', marginTop: 10 }]} allowFontScaling>Don’t do anything they asked yet. Hang up and call the person or company on a number you already have.</Text>
          <Pill label={who ? 'Ask ' + who : 'Ask someone you trust'} bg="#fff" color={T.amberInk} height={56} style={{ marginTop: 18 }} onPress={() => ctx.go('family')} />
          <Pill label="Done" bg="rgba(255,255,255,.22)" height={56} style={{ marginTop: 10 }} onPress={() => ctx.go('home')} />
        </Swap>
      )}

      <Modal visible={asking} transparent animationType="fade" onRequestClose={() => setAsking(false)}>
        <Pressable style={st.dim} onPress={() => setAsking(false)}>
          <KeyboardAvoidingView behavior="padding">
          <Pressable style={[st.sheet, { backgroundColor: C.card }]} onPress={() => {}}>
            <Text style={[font(20, '700'), { color: C.ink }]} allowFontScaling>The number that called</Text>
            <TextInput value={num} onChangeText={setNum} keyboardType="phone-pad" autoFocus placeholder="Type the number" placeholderTextColor={C.dark ? "#636366" : "#a1a1a6"}
              style={[font(22, '500'), { color: C.ink, backgroundColor: C.ground, borderRadius: 12, padding: 14, marginTop: 14 }]} />
            <Pill label="Block it" bg={T.red} style={{ marginTop: 14 }} onPress={blockEntered} />
          </Pressable>
          </KeyboardAvoidingView>
        </Pressable>
      </Modal>
    </Screen>
  );
}

const st = StyleSheet.create({
  card: { marginHorizontal: 16, marginTop: 24, borderRadius: 20, paddingVertical: 20, paddingHorizontal: 18 },
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 },
  box: { width: 28, height: 28, borderRadius: 8, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,.4)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 40 },
});
