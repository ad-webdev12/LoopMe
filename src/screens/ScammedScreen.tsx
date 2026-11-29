// I think I've been scammed. First "What happened?", then only the steps that
// fit: sent money, shared a code, tapped a link, someone on the computer, or
// not sure. The content swaps in place. Each step's button does the real thing: dial, save the PDF, loop
// in the person who looks out for them.
import React, { useState } from 'react';
import { KeyboardAvoidingView, Linking, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { X, ArrowRight, Phone, FileDown, Volume2, ExternalLink } from 'lucide-react-native';
import { T, font } from '../theme';
import { Screen, Swap, Pill, Avatar } from '../ui/base';
import { loopPerson, firstName } from '../ui/pieces';
import { exportHistoryPdf } from '../lib/pdf';
import { reportRoute } from '../lib/region';
import { newRecord } from '../lib/history';
import * as Family from '../lib/family';
import { readAloud } from '../lib/speech';
import type { Ctx } from '../App';

type What = 'money' | 'code' | 'link' | 'device' | 'unsure';
const CHOICES: { id: What; label: string }[] = [
  { id: 'money', label: 'I sent someone money' },
  { id: 'code', label: 'I shared a password or code' },
  { id: 'link', label: 'I tapped a link' },
  { id: 'device', label: 'Someone got onto my computer' },
  { id: 'unsure', label: 'I’m not sure' },
];

export default function ScammedScreen({ ctx }: { ctx: Ctx }) {
  const { C, settings: s } = ctx;
  const [i, setI] = useState(0);
  // First: what happened. The steps that follow depend on it.
  const [what, setWhat] = useState<What | null>(null);
  const person = loopPerson(s);
  const who = firstName(person?.name);
  const route = reportRoute();
  const S = {
    calm: { t: 'First: you are okay.', b: 'This happens to careful people every day. It isn’t your fault. We’ll go one step at a time.' },
    bankMoney: { t: 'Call your bank now.', b: 'Use the number on the back of your card, not one from a text or email. Tell them you were scammed and ask them to stop or reverse the payment. The sooner you call, the better the chance.', act: 'bank' },
    giftCards: { t: 'Gift cards or crypto?', b: 'Call the number on the back of the gift card, or the app you used to send crypto, and report it as a scam. Keep the cards and receipts.' },
    bankCode: { t: 'If it was a bank code, call your bank.', b: 'Use the number on the back of your card. Ask them to check for payments you didn’t make and to lock the account if needed.', act: 'bank' },
    password: { t: 'Change that password.', b: 'Change the password they got, then any account that uses the same one. Start with your email and your bank. If you can’t get in, ask the company for help on its own website.' },
    linkNoType: { t: 'If you didn’t type anything, you’re probably fine.', b: 'Close the page. Don’t go back to it. Tapping a link on its own rarely does harm.' },
    linkTyped: { t: 'If you typed a password or card number…', b: 'Change that password now. If it was a card number, call your bank on the number on the back of the card and ask them to cancel it.', act: 'bank' },
    deviceOff: { t: 'Disconnect the computer.', b: 'Turn off Wi-Fi or unplug the internet cable, then switch it off. If they’re still on the phone, hang up.' },
    deviceFix: { t: 'Get it checked.', b: 'Ask someone you trust or a real repair shop to check the computer before you use it again. From a different device, change your email and bank passwords.' },
    deviceBank: { t: 'Call your bank.', b: 'If you logged into your bank while they were connected, call the number on the back of your card and tell them.', act: 'bank' },
    general: { t: 'Call your bank.', b: 'Use the number on the back of your card, not one from a text or email. Ask them to freeze the card and stop any payments.', act: 'bank' },
    generalPw: { t: 'Stop them getting back in.', b: 'Change any password you gave them. If someone got onto your computer, switch it off and unplug it from the internet.' },
    report: { t: 'Report it.', b: (route.site ? 'Go to ' + route.siteName + '.' : 'Report it to the police.') + ' If you lost money, tell your local police too. Your Loop Me history shows what happened and when.', act: 'report' },
    tell: { t: 'Tell someone you trust.', b: 'You don’t have to sort this out alone.' + (who ? ' ' + who + ' can help with the calls.' : ''), act: 'tell' },
  } as Record<string, { t: string; b: string; act?: 'bank' | 'report' | 'tell' }>;
  const PLAN: Record<What, string[]> = {
    money: ['calm', 'bankMoney', 'giftCards', 'report', 'tell'],
    code: ['calm', 'password', 'bankCode', 'tell'],
    link: ['linkNoType', 'linkTyped', 'tell'],
    device: ['calm', 'deviceOff', 'deviceFix', 'deviceBank', 'tell'],
    unsure: ['calm', 'general', 'generalPw', 'report', 'tell'],
  };
  const STEPS = what ? PLAN[what].map(k => S[k]) : [];
  const last = i === STEPS.length - 1;
  const step = STEPS[i];

  const [bankOpen, setBankOpen] = useState(false);
  const [bank, setBank] = useState(s.bankPhone || '');
  const callBank = () => { if (s.bankPhone) Linking.openURL('tel:' + s.bankPhone.replace(/[^\d+]/g, '')).catch(() => {}); else setBankOpen(true); };
  const saveBank = () => {
    const d = bank.replace(/[^\d+]/g, '');
    if (d.replace(/\D/g, '').length < 7) { ctx.flash('Type the whole number from the back of your card.'); return; }
    ctx.update({ ...s, bankPhone: d });
    setBankOpen(false);
    Linking.openURL('tel:' + d).catch(() => {});
  };
  const savePdf = async () => {
    const r = await exportHistoryPdf(ctx.hist.filter(h => h.source !== 'family'), s.myName);
    ctx.flash(r === 'failed' ? 'Could not make the PDF just now.' : 'Your history is ready to share.');
  };
  const loopIn = async () => {
    if (!s.familyLinked || s.familyRole !== 'owner') { ctx.go('family'); return; }
    const rec = newRecord({ message: 'I think I may have been caught by a scam. Please call me.', level: 'amber', score: 0, tags: ['help'], reason: 'Asked for help from the recovery steps.', source: 'typed' });
    const ok = await Family.publish(rec, s, true);
    ctx.flash(ok ? 'It is on ' + who + '’s phone now.' : 'It will go when the phone is back online.');
  };
  // No "well done": finishing the list doesn't mean it's sorted.
  const finish = () => {
    ctx.update({ ...s, panicCompletedAt: Date.now() });
    ctx.go('home');
    ctx.flash('You can come back to these steps any time.');
  };
  const read = () => step ? readAloud(step.t + ' ' + step.b) : readAloud('What happened? ' + CHOICES.map(c => c.label).join('. '));
  const back = () => { if (i > 0) setI(i - 1); else setWhat(null); };

  return (
    <Screen C={C} playKey="scammed" scroll>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8, paddingLeft: 14, paddingRight: 16 }}>
        <Pressable onPress={() => ctx.go('home')} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 4 }, pressed && { opacity: 0.6 }]} accessibilityRole="button">
          <X size={20} color={T.green} strokeWidth={2} />
          <Text style={[font(17, '400'), { color: T.green }]} allowFontScaling>Close</Text>
        </Pressable>
        {!!step && <Text style={[font(15, '600'), { color: C.ink2 }]} allowFontScaling>Step {i + 1} of {STEPS.length}</Text>}
      </View>
      {!!step && (
        <View style={{ flexDirection: 'row', gap: 5, paddingTop: 14, paddingHorizontal: 16 }}>
          {STEPS.map((_, k) => <View key={k} style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: k <= i ? T.green : (C.dark ? '#3a3a3c' : '#d1d1d6') }} />)}
        </View>
      )}

      {!step ? (
        <View style={{ paddingTop: 30, paddingHorizontal: 20, paddingBottom: 40 }}>
          <Swap playKey="what">
            <Text style={[font(32, '700', 1.1), { color: C.ink }]} allowFontScaling>What happened?</Text>
            <Text style={[font(18, '400', 1.5), { color: C.ink2, marginTop: 10 }]} allowFontScaling>Pick the closest one. We’ll show you what to do next.</Text>
            <View style={{ marginTop: 20, gap: 10 }}>
              {CHOICES.map(c => (
                <Pressable key={c.id} onPress={() => { setI(0); setWhat(c.id); }} accessibilityRole="button"
                  style={({ pressed }) => [st.choice, { backgroundColor: C.card }, pressed && { opacity: 0.7 }]}>
                  <Text style={[font(18, '600', 1.3), { color: C.ink, flex: 1 }]} allowFontScaling>{c.label}</Text>
                  <ArrowRight size={18} color={C.ink2} strokeWidth={2} />
                </Pressable>
              ))}
            </View>
            <Pill label="Read it to me" height={52} bg={C.card} color={C.ink} style={{ marginTop: 18, alignSelf: 'flex-start', paddingHorizontal: 24 }} icon={<Volume2 size={18} color={C.ink} strokeWidth={2} />} onPress={read} />
          </Swap>
        </View>
      ) : (<>

      <View style={{ flex: 1, paddingTop: 30, paddingHorizontal: 20 }}>
        <Swap playKey={`${what}${i}`}>
          <Text style={[font(32, '700', 1.1), { color: C.ink }]} allowFontScaling>{step.t}</Text>
          <Text style={[font(18, '400', 1.5), { color: C.ink2, marginTop: 12 }]} allowFontScaling>{step.b}</Text>
          {step.act === 'bank' && <Inline C={C} label="Call my bank" icon={<Phone size={18} color={T.green} strokeWidth={2} />} onPress={callBank} />}
          {step.act === 'report' && !!route.site && <Inline C={C} label={route.siteLabel || 'Report it'} icon={<ExternalLink size={18} color={T.green} strokeWidth={2} />} onPress={() => Linking.openURL(route.site!).catch(() => {})} />}
          {step.act === 'report' && <Inline C={C} label="Save my history as a PDF" icon={<FileDown size={18} color={T.green} strokeWidth={2} />} onPress={savePdf} />}
          {step.act === 'tell' && (
            <Pressable onPress={loopIn} style={({ pressed }) => [st.inline, { backgroundColor: C.card, height: 52, paddingLeft: 8, borderRadius: 26 }, pressed && { opacity: 0.7 }]} accessibilityRole="button">
              {person ? <Avatar name={person.name} photo={person.photo} size={38} /> : null}
              <Text style={[font(17, '600'), { color: T.green }]} allowFontScaling>{who ? 'Loop in ' + who : 'Choose someone to loop in'}</Text>
            </Pressable>
          )}
        </Swap>
      </View>

      <View style={{ paddingHorizontal: 16, paddingBottom: 40, gap: 10 }}>
        {last
          ? <Pill label="Finish" onPress={finish} />
          : <Pill label="Next step" onPress={() => setI(i + 1)} trailing={<ArrowRight size={18} color="#fff" strokeWidth={2.2} />} />}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Pill label="Read it to me" height={52} bg={C.card} color={C.ink} style={{ flex: 1 }} icon={<Volume2 size={18} color={C.ink} strokeWidth={2} />} onPress={read} />
          <Pill label="Back" height={52} bg={C.card} color={C.ink} style={{ flex: 1 }} onPress={back} />
        </View>
      </View>
      </>)}
      <Modal visible={bankOpen} transparent animationType="fade" onRequestClose={() => setBankOpen(false)}>
        <Pressable style={st.dim} onPress={() => setBankOpen(false)}>
          <KeyboardAvoidingView behavior="padding">
          <Pressable style={[st.sheet, { backgroundColor: C.card }]} onPress={() => {}}>
            <Text style={[font(20, '700'), { color: C.ink }]} allowFontScaling>Your bank’s number</Text>
            <Text style={[font(15, '400', 1.4), { color: C.ink2, marginTop: 6 }]} allowFontScaling>Turn your card over. The number is printed on the back. Loop Me keeps it so next time is one tap.</Text>
            <TextInput value={bank} onChangeText={setBank} autoFocus keyboardType="phone-pad" placeholder="Number on the back of the card" placeholderTextColor={C.dark ? "#636366" : "#a1a1a6"} returnKeyType="done" onSubmitEditing={saveBank}
              style={[font(22, '600'), { color: C.ink, backgroundColor: C.ground, borderRadius: 12, padding: 14, marginTop: 14 }]} />
            <Pill label="Call now" style={{ marginTop: 14 }} onPress={saveBank} icon={<Phone size={18} color="#fff" strokeWidth={2} />} />
          </Pressable>
          </KeyboardAvoidingView>
        </Pressable>
      </Modal>
    </Screen>
  );
}

function Inline({ C, label, icon, onPress }: { C: Ctx['C']; label: string; icon: React.ReactNode; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [st.inline, { backgroundColor: C.card }, pressed && { opacity: 0.7 }]} accessibilityRole="button">
      {icon}
      <Text style={[font(17, '600'), { color: T.green }]} allowFontScaling>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,.4)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 40 },
  choice: { minHeight: 64, borderRadius: 18, paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  inline: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 18, height: 48, paddingHorizontal: 20, borderRadius: 24 },
});
