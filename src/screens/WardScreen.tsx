// The caretaker's home: the person they look after, the week on that phone
// (counts only, never message text), what needs a word, numbers that keep
// trying, and what is switched on over there.
import React, { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Phone, ChevronRight, Send, Settings } from 'lucide-react-native';
import { T, font } from '../theme';
import { BackLink } from '../ui/base';
import { Screen, LargeTitle, Avatar, Card, SectionHeader, Note, Tag, Pill, PulseDot } from '../ui/base';
import { firstName, whenLabel } from '../ui/pieces';
import { repeatSenders } from '../lib/family';
import type { Ctx } from '../App';

export default function WardScreen({ ctx }: { ctx: Ctx }) {
  const { C, settings: s } = ctx;
  const known = !!firstName(s.watching?.name);
  const name = firstName(s.watching?.name) || 'them';
  // "Anna's phone", or "their phone" while the name is not known yet.
  const phoneOf = known ? name + '’s phone' : 'their phone';
  const linked = !!s.watching?.name && s.watchApproved;
  const waiting = !!s.watching?.name && !s.watchApproved;
  // A phone that protects its own person reaches this page from Family.
  const fromFamily = s.role !== 'caretaker';
  const p = ctx.pulse;
  const events = ctx.hist.filter(h => h.source === 'family');
  const open = events.filter(h => h.level !== 'green' && !(h.notes || []).some(n => n.mine)).slice(0, 5);
  const repeats = repeatSenders(ctx.hist);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  // A heads-up with no particular text attached travels as a 'general' note.
  const sendNote = async () => {
    const t = note.trim();
    if (!t) { ctx.flash('Type a few words first.'); return; }
    setSending(true);
    await ctx.sendNoteTo('general', t, '');
    setSending(false);
    setNote('');
  };
  const tel = () => s.watching?.phone ? Linking.openURL('tel:' + s.watching.phone.replace(/[^\d+]/g, '')).catch(() => {}) : ctx.go('watch');

  // Waiting for their Yes: one calm screen, nothing else to read.
  if (waiting) return (
    <Screen C={C} playKey="ward-wait">
      {fromFamily && <BackLink label="Family" onPress={() => ctx.go('family')} />}
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, paddingBottom: 90 }}>
        <Avatar name={s.watching?.name || '?'} photo={s.watching?.photo} size={96} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 22 }}>
          <PulseDot size={9} color={T.amber} />
          <Text style={[font(15, '600'), { color: C.ink2 }]} allowFontScaling>Waiting</Text>
        </View>
        <Text style={[font(30, '800', 1.1, -0.6), { color: C.ink, marginTop: 10, textAlign: 'center' }]} allowFontScaling>Ask {name} to tap Yes</Text>
        <Text style={[font(17, '400', 1.4), { color: C.ink2, marginTop: 10, textAlign: 'center' }]} allowFontScaling>It's on {known ? 'their' : 'the'} phone now. This page updates by itself.</Text>
        <Pressable onPress={() => ctx.unlinkFamily('watch')} style={({ pressed }) => [{ marginTop: 28, padding: 10 }, pressed && { opacity: 0.6 }]} accessibilityRole="button">
          <Text style={[font(16, '500'), { color: C.ink2 }]} allowFontScaling>Cancel</Text>
        </Pressable>
      </View>
    </Screen>
  );

  return (
    <Screen C={C} playKey="ward">
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 112 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        {fromFamily && <BackLink label="Family" onPress={() => ctx.go('family')} />}
        <LargeTitle C={C} right={fromFamily ? undefined : <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 2 }}>
          <Pressable onPress={() => ctx.go('watch')} accessibilityRole="button"><Text style={[font(17, '400'), { color: C.accent }]} allowFontScaling>Link</Text></Pressable>
          <Pressable onPress={() => ctx.go('settings')} accessibilityRole="button" accessibilityLabel="Settings" style={({ pressed }) => [{ height: 40, paddingHorizontal: 14, borderRadius: 20, flexDirection: 'row', gap: 6, alignItems: 'center', backgroundColor: C.greenTint }, pressed && { opacity: 0.7 }]}>
            <Settings size={19} color={C.accent} strokeWidth={2.2} />
            <Text style={[font(16, '600'), { color: C.accent }]} allowFontScaling>Settings</Text>
          </Pressable>
        </View>}>{known ? name : 'Waiting for the invite'}</LargeTitle>

        <Card C={C} style={{ marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar name={s.watching?.name || '?'} photo={s.watching?.photo} size={56} />
          <View style={{ flex: 1 }}>
            <Text style={[font(20, '700'), { color: C.ink }]} allowFontScaling>{s.watching?.name || 'Not linked yet'}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
              <PulseDot size={8} color={linked ? T.green : T.amber} still={!waiting} />
              <Text style={[font(15, '400'), { color: C.ink2, flex: 1 }]} allowFontScaling>{linked ? 'Linked. You hear the moment something looks wrong.' : waiting ? 'Waiting for ' + name + ' to tap Yes on their phone.' : 'Not linked yet.'}</Text>
            </View>
          </View>
          <Pressable onPress={tel} style={({ pressed }) => [st.call, { backgroundColor: C.greenTint }, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={'Call ' + name}>
            <Phone size={18} color={C.accent} strokeWidth={2} />
          </Pressable>
        </Card>


        {linked && open.length > 0 && (
          <>
            <SectionHeader C={C}>Worth a word</SectionHeader>
            <View style={{ paddingHorizontal: 16, gap: 10 }}>
              {open.map(h => (
                <Pressable key={h.id} onPress={() => ctx.openWard(h.id)} style={({ pressed }) => [st.alert, { backgroundColor: h.level === 'red' ? T.red : T.amber }, pressed && { opacity: 0.85 }]} accessibilityRole="button">
                  <Text style={[font(14, '600'), { color: '#fff' }]} allowFontScaling>{whenLabel(h.at)}</Text>
                  <Text style={[font(20, '800', 1.15), { color: '#fff', marginTop: 4 }]} allowFontScaling>{known ? name : 'They'} got {h.level === 'red' ? 'a scam text.' : 'a text worth a look.'}</Text>
                  <Text style={[font(15, '400', 1.4), { color: '#fff', marginTop: 8 }]} allowFontScaling numberOfLines={3}>“{h.excerpt}”</Text>
                </Pressable>
              ))}
            </View>
          </>
        )}

        {linked && (
          <>
            <SectionHeader C={C}>Send {name} a note</SectionHeader>
            <Card C={C} style={{ marginHorizontal: 16 }} radius={16} pad={12}>
              <TextInput value={note} onChangeText={setNote} multiline maxLength={300} placeholder="It shows up full screen on their phone" placeholderTextColor={C.dark ? "#636366" : "#a1a1a6"}
                style={[font(17, '400', 1.35), { color: C.ink, minHeight: 64, maxHeight: 150, textAlignVertical: 'top' }]} accessibilityLabel={'Note to ' + name} allowFontScaling />
              <Pressable onPress={sendNote} disabled={sending || !note.trim()} style={({ pressed }) => [st.send, { opacity: !note.trim() || sending ? 0.45 : pressed ? 0.75 : 1 }]} accessibilityRole="button" accessibilityLabel={'Send note to ' + name}>
                <Send size={16} color="#fff" strokeWidth={2.2} />
                <Text style={[font(16, '600'), { color: '#fff' }]} allowFontScaling>Send</Text>
              </Pressable>
            </Card>
          </>
        )}

        {linked && (<>
        <SectionHeader C={C}>This week on {phoneOf}</SectionHeader>
        <Card C={C} style={{ marginHorizontal: 16 }} radius={16}>
          {p ? (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 14 }}>
                <Text style={[font(56, '800', 1.0, -2, true), { color: p.stopped7 ? T.red : T.green, marginBottom: -6 }]} allowFontScaling={false}>{p.stopped7}</Text>
                <Text style={[font(17, '600', 1.25), { color: C.ink, flex: 1 }]} allowFontScaling>{p.stopped7 === 1 ? 'suspicious text' : 'suspicious texts'}{'\n'}<Text style={{ fontWeight: '400', color: C.ink2 }}>{p.checked7} {p.checked7 === 1 ? 'text' : 'texts'} checked{p.flagged7 ? ', ' + p.flagged7 + ' worth a look' : ''}</Text></Text>
              </View>
              <Text style={[font(13, '500'), { color: C.meta, marginTop: 12 }]} allowFontScaling>Last seen {whenLabel(p.at).toLowerCase()}</Text>
            </>
          ) : (
            <Text style={[font(16, '400', 1.45), { color: C.ink2 }]} allowFontScaling>The first picture arrives the next time {name} opens Loop Me.</Text>
          )}
        </Card>
        </>)}

        {linked && repeats.length > 0 && (
          <>
            <SectionHeader C={C}>Numbers that keep trying</SectionHeader>
            <Card C={C} style={{ marginHorizontal: 16, paddingVertical: 4 }} radius={16}>
              {repeats.map((r, i) => (
                <View key={r.sender} style={[{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }, i < repeats.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.sep }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[font(17, '600'), { color: C.ink }]} allowFontScaling>{r.sender}</Text>
                    <Text style={[font(15, '400'), { color: C.ink2, marginTop: 2 }]} allowFontScaling>{r.count} times · last {whenLabel(r.last).toLowerCase()}</Text>
                  </View>
                  {r.blocked ? <Tag label="Blocked" bg={C.greenFine} color={T.greenDeep} /> : (
                    <Pressable onPress={() => { const rec = events.find(h => h.sender === r.sender); if (rec) void ctx.sendNoteTo(rec.id, 'I blocked that number for you.', 'block'); ctx.flash('Blocked on ' + phoneOf + '.'); }} accessibilityRole="button">
                      <Text style={[font(15, '600'), { color: C.redText }]} allowFontScaling>Block on {phoneOf}</Text>
                    </Pressable>
                  )}
                </View>
              ))}
            </Card>
          </>
        )}

        {linked && p && (
          <>
            <SectionHeader C={C}>Switched on over there</SectionHeader>
            <Card C={C} style={{ marginHorizontal: 16, paddingVertical: 4 }} radius={16}>
              {[['Scam call blocking', p.callsOn], ['Loop Me alerts', p.notifOn]].map(([label, on], i, arr) => (
                <View key={String(label)} style={[{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }, i < arr.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.sep }]}>
                  <PulseDot size={10} color={on ? T.green : T.amber} still />
                  <Text style={[font(17, '400'), { color: C.ink, flex: 1 }]} allowFontScaling>{label}</Text>
                  <Text style={[font(15, '500'), { color: on ? T.green : C.amberText }]} allowFontScaling>{on ? 'On' : 'Off'}</Text>
                </View>
              ))}
            </Card>
            <Note C={C}>Loop Me {p.version ? p.version + ' ' : ''}on {phoneOf}. As of {whenLabel(p.at).toLowerCase()}. Off means a switch in their iPhone Settings; Settings › Set up for someone else has the exact path.</Note>
          </>
        )}

        {linked && events.length > 0 && (
          <>
            <SectionHeader C={C}>Recent</SectionHeader>
            <Card C={C} style={{ marginHorizontal: 16, paddingVertical: 4 }} radius={16}>
              {events.slice(0, 8).map((h, i, arr) => (
                <Pressable key={h.id} onPress={() => ctx.openWard(h.id)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }, i < arr.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.sep }, pressed && { opacity: 0.6 }]} accessibilityRole="button">
                  {h.level === 'red' ? <Tag label="Scam" bg={T.red} color="#fff" /> : h.level === 'amber' ? <Tag label="Careful" bg={T.amber} color="#fff" /> : <Tag label="Fine" bg={C.greenFine} color={T.greenDeep} />}
                  <Text style={[font(16, '400'), { color: C.ink, flex: 1 }]} allowFontScaling numberOfLines={1}>{h.excerpt}</Text>
                  <ChevronRight size={16} color={C.chevron} strokeWidth={2.2} />
                </Pressable>
              ))}
            </Card>
          </>
        )}
        {!linked && !waiting && (
          <View style={{ paddingHorizontal: 16, paddingTop: 20 }}>
            <Pill label="How the link works" bg={C.card} color={C.accent} onPress={() => ctx.go('watch')} />
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  call: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  alert: { borderRadius: 20, padding: 18 },
  send: { alignSelf: 'flex-end', marginTop: 8, height: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: T.green, flexDirection: 'row', alignItems: 'center', gap: 6 },
});
