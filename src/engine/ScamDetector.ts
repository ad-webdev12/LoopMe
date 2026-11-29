// ScamDetector v3: deterministic, on-device, offline, <50ms.
// THE COMPETITIVE MOAT IS NOT THE MODEL. It is speed + commitment + a human on the other end.
// (Norton: 29.8s + restart per check. Scamio: never commits. McAfee: no screenshots. We: instant, committed, looped-in.)
//
// v3 over v2: unicode de-obfuscation (homoglyphs, zero-width), full link forensics
// (blocklist, levenshtein look-alikes, brand-subdomain disguises), 9 new scam
// families (advance-fee, overpayment, sextortion, charity, callback, QR-bait,
// crypto-wallet, tech-support, pet/rental deposit), and safety-disclaimer
// negative signals so real bank warnings stop looking like threats.

import { normalizeText } from './normalize';
import { analyzeLinks } from './linkForensics';

export type Level = 'red' | 'amber' | 'green';
export type Confidence = 'very' | 'fairly' | 'unsure';

export interface Verdict {
  level: Level;
  reason: string;          // one plain sentence, committed. Never hedged
  safeStep: string;        // exactly one action
  signals: string[];       // plain-language reasons for "Show me why"
  matches: string[];       // exact phrases from the message, for highlighting
  tags: string[];          // machine tags (also feeds two-stage detection)
  confidence: Confidence;
  codeWordMoment: boolean; // surface the family code word banner
  score: number;
  disguised: boolean;      // message used hidden/look-alike characters to dodge filters
}

export interface DetectorOptions {
  allowlist?: string[];
  sender?: string;
  recentTags?: string[];   // tags from the previous check. Enables two-stage detection
  postPanic?: boolean;     // person completed the Panic flow in the last 90 days
}

interface Rule { re: RegExp; w: number; tag: string; plain: string; }

const RULES: Rule[] = [
  //: sECRECY: the single highest-weight signal. Every real institution is fine with you calling your daughter.
  { re: /(?:don'?t|do not|advise you not to|asked (?:that|me) .{0,20}not (?:to|be)|rather you did ?n'?t|without) (?:tell|telling|contact|contacting|call|calling|inform|informing|discuss|discussing|say|saying|mention|mentioning|alarm|alarming)[^.]{0,40}(?:anyone|anybody|your (?:family|wife|husband|son|daughter|kids|children|lawyer|attorney|bank|parents)|mom|mum|dad|his (?:parents|mother|father)|her (?:parents|mother|father)|the police|the (?:bank|staff|branch|cashier)|them)/i, w: 55, tag: 'secrecy', plain: 'It asks you to keep it secret from the people around you.' },
  { re: /keep (?:this|it) (?:a )?(?:secret|between us|confidential|private|quiet)/i, w: 55, tag: 'secrecy', plain: 'It asks you to keep it secret from the people around you.' },
  //: digital arrest / government threats
  { re: /(?:arrest warrant|warrant (?:for|has been issued)|court order|legal action|federal (?:agent|officer|case)|you (?:will|may) be arrested|under investigation)/i, w: 45, tag: 'digital-arrest', plain: 'It threatens arrest or legal action.' },
  { re: /\b(?:irs|social security(?: administration)?|ssa|medicare|dea|fbi|homeland security)\b[\s\S]{0,90}(?:suspend|arrest|owe|fine|immediately|final|blocked|frozen)/i, w: 45, tag: 'gov-impersonation', plain: 'It says it’s the government and threatens you.' },
  //: bank impersonation (stage 1 of the two-stage con)
  { re: /(?:did you (?:authorize|approve|make)|unauthorized|suspicious) (?:a |an |this )?(?:\$[\d,.]+ )?(?:charge|payment|transaction|transfer|purchase|zelle)/i, w: 30, tag: 'bank-alert', plain: 'It looks like a bank fraud alert and wants a reply.' },
  // "Did you just spend $89.40 at …? Reply Y or N": the fraud-alert shape with an amount and a reply or tap.
  { re: /did you (?:just )?(?:spend|send|pay|use your card|buy|purchase|make a purchase)\b[^.?!]{0,30}?\$[\d,.]+[\s\S]{0,80}?(?:reply|tap|click|press|text back|respond)/i, w: 30, tag: 'bank-alert', plain: 'It looks like a bank fraud alert and wants a reply.' },
  { re: /reply (?:no|yes|stop|1|y|n) (?:to|if)/i, w: 12, tag: 'bank-alert', plain: 'It asks you to reply.' },
  //: stage 2: the "safe account" move. Firing this is the app's highest duty.
  { re: /(?:move|transfer) (?:your |the )?(?:money|funds|balance)[\s\S]{0,50}(?:safe|secure|protected|new) account/i, w: 90, tag: 'safe-account', plain: 'It wants you to move money to a “safe account.”' },
  { re: /fraud (?:department|team|agent|specialist)[\s\S]{0,80}(?:verify|secure|move|transfer|protect)/i, w: 45, tag: 'safe-account', plain: 'A “fraud department” is asking you to move money or act now.' },
  //: family emergency / voice-clone territory
  { re: /(?:grandm[ao]|grandpa|grandson|granddaughter|your (?:son|daughter|child|grandchild|nephew|niece))[\s\S]{0,100}(?:trouble|jail|arrest|accident|incident|bail|hospital|hurt|injured|money|help|solicitor|lawyer|represent)|(?:trouble|jail|arrest|accident|incident|bail|hospital|hurt|injured)[^.]{0,60}(?:involving |with |to )?(?:your |his |her )?(?:son|daughter|child|grandchild|grandson|granddaughter|nephew|niece)\b/i, w: 50, tag: 'family-emergency', plain: 'It pretends a family member is in trouble and needs money fast.' },
  { re: /(?:it'?s me|this is your grandson|this is your granddaughter)[\s\S]{0,80}(?:jail|accident|bail|trouble|hospital|money)/i, w: 50, tag: 'family-emergency', plain: 'It says a family member is in an emergency and needs money.' },
  //: gift cards, crypto, payments
  { re: /gift\s*card|itunes\s*card|google\s*play\s*card|steam\s*card|vanilla\s*card/i, w: 50, tag: 'giftcard', plain: 'It asks you to buy gift cards.' },
  { re: /bitcoin|crypto(?:currency)?|\bbtc\b|\busdt\b|coinbase|binance|crypto ?atm/i, w: 15, tag: 'crypto', plain: 'It wants payment in cryptocurrency.' },
  { re: /(?:western union|moneygram)|wire (?:transfer|\$?\d)/i, w: 35, tag: 'payment', plain: 'It asks for a wire transfer, which can’t be reversed once sent.' },
  { re: /\b(?:gimme|give me|send me|i need|i want|hand over)\b[\s\S]{0,30}\b(?:all |some |some of )?(?:ur|your|yr|the) (?:money|cash|savings|card (?:details|number)|bank (?:details|login|info)|login|password|pin)\b/i, w: 45, tag: 'money-ask', plain: 'It asks for money or your bank details.' },
  { re: /(?:zelle|cash ?app|venmo|apple ?pay)[\s\S]{0,60}(?:send|pay|transfer|owe)|(?:send|pay|transfer)[\s\S]{0,50}(?:by |via |through )?(?:zelle|cash ?app|venmo)/i, w: 28, tag: 'payment', plain: 'It asks you to send money by wire or app, which cannot be reversed.' },
  { re: /(?:this is your (?:son|daughter|grandson|granddaughter|mom|dad))[\s\S]{0,90}(?:money|send|broke|broken|new number)|(?:phone(?:'?s)? (?:is |got |has )?(?:broke|broken|smashed|died|playing up|in for repair)|lost my phone|new (?:phone )?number|different (?:phone|number)|using this one)[\s\S]{0,90}(?:send|money|zelle|venmo|cash|pay|bill|transfer|help)/i, w: 45, tag: 'family-emergency', plain: 'Someone says their phone broke, this is the new number, and asks for money.' },
  // The bare "Hi Mum" opener: no name, a new number, and a reason the old one
  // is gone. A real child texting this will not mind you ringing to check.
  { re: /\b(?:hi|hello|hey)[, ]+(?:mum|mom|mummy|mommy|dad|daddy|grandma|grandpa|nan|nana|papa)\b[\s\S]{0,140}(?:new (?:phone )?number|different number|phone (?:is |got |has )?(?:broke|broken|smashed|died)|lost my phone|this is my new)/i, w: 30, tag: 'family-emergency', plain: 'Someone is messaging as family from a number you don’t know.' },
  //: account/verify pressure
  { re: /account (?:has been |is |was |will be )?(?:locked|suspended|closed|compromised|on hold|restricted|deactivat|frozen)/i, w: 30, tag: 'account-locked', plain: 'It says your account is locked and gives a link.' },
  { re: /(?:verify|confirm|update|validate) your (?:account|identity|information|payment|card|billing|details)/i, w: 26, tag: 'verify', plain: 'It wants you to “verify” something through a link.' },
  { re: /(?:unusual|suspicious) (?:sign[- ]?in|login|activity|attempt)/i, w: 25, tag: 'unusual-signin', plain: 'It reports a suspicious sign-in and wants you to click.' },
  //: oTP theft
  { re: /(?:send|share|read|give|tell|forward|confirm|enter|provide|re-?enter)(?: me| us)? (?:the |that |your )?(?:one[- ]?time |verification |security |6[- ]digit |four[- ]digit )?(?:code|otp|passcode|pin|password|log ?in details|sign[- ]?in details)\b/i, w: 55, tag: 'otp-request', plain: 'It asks you for a security code.' },
  //: crypto wallet / seed phrase theft
  { re: /(?:seed phrase|recovery phrase|secret phrase|private key|wallet (?:key|password))/i, w: 50, tag: 'wallet-phrase', plain: 'It asks for your wallet’s secret phrase.' },
  //: delivery / toll / subscription workhorses
  { re: /(?:re-?deliver|redelivery|package|parcel|shipment)[\s\S]{0,70}(?:fee|charge|surcharge|held|pending|customs|unable|address (?:issue|problem|incomplete))/i, w: 35, tag: 'package-fee', plain: 'It says a package needs a fee or a new address, a very common trick.' },
  { re: /(?:toll|e-?z ?pass|fastrak|sunpass)[\s\S]{0,70}(?:unpaid|due|fee|balance|violation|invoice)/i, w: 40, tag: 'toll', plain: 'It says you owe a toll and gives a link to pay.' },
  { re: /(?:netflix|apple|amazon prime|hulu|spotify|disney)[\s\S]{0,70}(?:payment (?:failed|declined|problem)|suspend|expired|renew|update your payment)/i, w: 32, tag: 'subscription', plain: 'It says a streaming payment failed and gives a link.' },
  //: prizes, refunds, jobs
  { re: /(?:you(?:'ve| have)? (?:won|been selected)|winner|prize|lottery|sweepstake|claim your (?:reward|prize)|congratulations[\s\S]{0,40}(?:won|selected))/i, w: 42, tag: 'prize', plain: 'It says you won a prize you never entered for.' },
  { re: /(?:tax refund|stimulus|rebate|reimbursement)[\s\S]{0,60}(?:claim|click|pending|verify)/i, w: 32, tag: 'refund', plain: 'It offers a tax refund you have to claim through a link.' },
  { re: /(?:work from home|easy money|earn \$\d+|make \$\d+ (?:a |per )?(?:day|week)|part[- ]time job[\s\S]{0,50}(?:no experience|apply now|telegram|whatsapp))/i, w: 34, tag: 'job-scam', plain: 'A job offer that asks for nothing from you yet.' },
  //: advance-fee / inheritance
  { re: /(?:inheritance|unclaimed (?:funds|estate)|beneficiary|next of kin|barrister|late client|(?:i am|i'?m) a (?:widow|widower|orphan)|late (?:husband|wife|father)|dying of|terminally ill)[\s\S]{0,90}(?:fee|claim|transfer|million|\$)/i, w: 45, tag: 'advance-fee', plain: 'It promises a large sum once you pay a fee first.' },
  //: overpayment / fake check
  { re: /(?:overpaid|paid (?:you )?too much|sent (?:you )?too much)[\s\S]{0,80}(?:send|return|refund|difference)|deposit (?:the|this) check[\s\S]{0,60}(?:send|wire|return)/i, w: 48, tag: 'overpayment', plain: 'It pays you too much and asks you to send the difference back.' },
  //: sextortion
  { re: /(?:i (?:have|recorded|made) (?:a )?(?:video|videos|photos|footage) of you|your (?:webcam|camera) was (?:hacked|accessed)|intimate (?:video|photo))/i, w: 55, tag: 'sextortion', plain: 'It claims to have a video of you and demands payment.' },
  //: charity pressure
  { re: /(?:donate|donation|disaster relief|hurricane|earthquake)[\s\S]{0,70}(?:gift card|wire|bitcoin|crypto|zelle|cash ?app|western union|moneygram)/i, w: 42, tag: 'charity', plain: 'It asks for a charity gift in gift cards, wire or crypto.' },
  //: tech support
  { re: /(?:your (?:computer|pc|iphone|phone|device) (?:has been|is|was) (?:infected|hacked|compromised)|virus(?:es)? (?:was |were |has been )?(?:detected|found|sent))/i, w: 40, tag: 'tech-support', plain: 'It says your device is infected and wants you to call or install something.' },
  //: callback bait
  { re: /call (?:us|now|back|this number|immediately|\+?1?[-.\s(]*\d{3})[\s\S]{0,60}(?:suspend|arrest|frozen|blocked|final|expire|avoid|cancel)|(?:suspend|arrest|frozen|blocked|final notice|expire)[\s\S]{0,60}call (?:us|now|back|this number|immediately|\+?1?[-.\s(]*\d{3})/i, w: 30, tag: 'callback', plain: 'It wants you to call a number it gives you.' },
  { re: /if (?:this|that) was(?:n'?t| not) you[\s\S]{0,60}(?:call|phone|contact us|dial)[\s\S]{0,30}(?:\+?1?[-.\s(]*\d{3}|us|now|immediately|this number)/i, w: 35, tag: 'callback', plain: 'It tells you to ring a number in the message.' },
  // Keeping someone on the line is how a phone con is run: it stops them
  // ringing their bank, or their daughter, to check.
  { re: /(?:do not|don'?t|please don'?t)\s+(?:hang up|put the phone down|end the call)|stay on the line/i, w: 45, tag: 'stay-on-line', plain: 'It tells you not to hang up.' },
  // Manufactured debt with a vague threat and no detail of what is owed.
  { re: /(?:outstanding|unpaid|overdue|monies|money|sums?)\s+(?:balance|amount|invoice|debt|sum|owed|owing)[\s\S]{0,90}(?:further action|legal|court|recovery|enforcement|bailiff|today|immediately|failure to|contact us)|failure to (?:respond|pay|act)[\s\S]{0,60}(?:further action|legal|court|enforcement|consequences)|(?:debt recovery|enforcement) (?:team|agent|department)|(?:must be |to be )?(?:repaid|paid back|settled)[^.]{0,50}(?:this week|today|immediately|or it will)|passed to (?:enforcement|bailiffs|debt recovery|our legal)/i, w: 38, tag: 'fake-debt', plain: 'It says you owe money but never says what for.' },
  // "I'm on someone else's phone". The same con as the broken-phone opener.
  { re: /(?:on|using|borrowing)\s+(?:a|my)?\s*(?:mate'?s|friend'?s|colleague'?s|someone else'?s|a different)\s+phone|dropped my phone[\s\S]{0,40}(?:toilet|water|down|broke)/i, w: 30, tag: 'family-emergency', plain: 'Someone is messaging from a phone that isn’t theirs.' },
  // Extended-warranty and similar cold-call bait.
  { re: /(?:warranty|cover(?:age)?|policy|protection plan)[^.]{0,50}(?:expir|laps|about to end|running out)[^.]{0,60}(?:press \d|call|renew|transfer)|press (?:\d|one|two) (?:now |immediately )?to (?:speak|be (?:connected|transferred))/i, w: 32, tag: 'warranty', plain: 'It says a warranty is expiring and gives a number to press.' },
  { re: /(?:delivery attempted|attempted delivery|reschedul\w+ required|item (?:held|detained|retained))[^.]{0,80}(?:fee|charge|amount|payment|duty|outstanding|settle)|(?:handling|storage|release|import|customs) (?:fee|charge|amount|duty)[^.]{0,40}(?:outstanding|due|required|settle|before)/i, w: 38, tag: 'package-fee', plain: 'It says a delivery is waiting on a small payment.' },
  // Harvesting the answers to the questions a bank asks to identify you.
  { re: /(?:confirm|provide|verify|read me|give me|need|last)[^.]{0,50}(?:date of birth|national insurance|sort code|account number|card number|three digits|(?:last )?four digits|long number on your card|security number|mother'?s maiden|bank details|banking details)/i, w: 45, tag: 'detail-harvest', plain: 'It asks for the details your bank uses to check it’s you.' },
  // "Don't hang up", in the other languages the detector already covers.
  { re: /no cuelgue|nao desligue|ne raccrochez pas|permanezca en la l[i\u00ed]nea/i, w: 45, tag: 'stay-on-line', plain: 'It tells you not to hang up.' },
  // Borrow-and-repay: an unsolicited request for money, softened by a promise to
  // return it. A real friend asking is harmless and the advice still fits. Ring
  // them on the number you already have. So this sits at amber weight.
  { re: /(?:i'?m|i am|bit) (?:a bit )?(?:short|stuck|strapped)(?: (?:this|for) \w+)?|tide me over|(?:until|till) (?:friday|payday|monday|next week)|(?:could|can) you (?:lend|spot)\b|send (?:me )?something/i, w: 25, tag: 'borrow-ask', plain: 'It asks you for money.' },
  { re: /(?:i'?(?:ll|d)|will) (?:pay|drop|give|get) (?:you|it) (?:back|straight back)|(?:pay you back|give it (?:back|you back))/i, w: 22, tag: 'borrow-repay', plain: 'It asks for money and promises to pay you back.' },
  { re: /press (?:\d|one|two|#) (?:now |immediately )?to (?:lock|secure|protect|verify|report|cancel|stop)/i, w: 35, tag: 'callback', plain: 'A recorded voice tells you to press a button.' },
  // Dormant/closure pressure that funnels you to a supplied link.
  { re: /(?:dormant|inactiv\w+|unused)[^.]{0,60}(?:account|savings)[^.]{0,80}(?:link|sign in|log ?in|portal|verify)|(?:account|savings)[^.]{0,40}(?:will be |permanent )?clos\w+[^.]{0,60}(?:link provided|sign in via|log ?in via|portal|unless you)/i, w: 38, tag: 'account-locked', plain: 'It threatens to close your account unless you use its link.' },
  // Courier overpayment: the extra is added, then passed to the "agent".
  { re: /(?:add|include|send)[^.]{0,40}(?:his|her|their|the (?:courier|agent|shipper)'?s?) (?:fee|charge|cost)|(?:pass|forward|send) (?:that|the extra|the difference|it) (?:part )?(?:on )?to (?:him|her|them|the (?:courier|agent|shipper))|(?:my|the) (?:shipping |collection )?(?:agent|courier) will collect/i, w: 45, tag: 'overpayment', plain: 'A buyer pays too much and asks you to send the extra on. The first payment will bounce.' },
  // Someone messaging from an unfamiliar phone, before any money is mentioned.
  { re: /(?:it'?s me|hi(?:ya)?[, ]+it'?s me)[^.]{0,60}(?:different|new|another|not my|someone else'?s|borrowed) phone|(?:different|new|another) phone[^.]{0,40}(?:mine|my (?:one|phone))[^.]{0,30}(?:in for repair|broken|broke|being fixed|playing up)/i, w: 30, tag: 'family-emergency', plain: 'Someone says it’s them, from a number you don’t recognize.' },
  { re: /(?:without|forgot|left)[^.]{0,20}my (?:purse|wallet|card|bank card)|(?:any chance|is there any way) (?:you )?could (?:you )?help/i, w: 25, tag: 'borrow-ask', plain: 'It works round to asking you for money.' },
  //: german. The detector already covers Spanish, French and Portuguese; a
  //   German-speaking user was getting no multilingual cover at all.
  { re: /(?:ihr|dein) konto (?:wird|ist|wurde)[^.]{0,30}(?:gesperrt|geschlossen|eingeschr[a\u00e4]nkt)|best[a\u00e4]tigen sie[^.]{0,40}(?:ihre daten|ihr konto|sofort)|klicken sie hier/i, w: 40, tag: 'bank-alert', plain: 'It says an account will be blocked unless you act (in German).' },
  { re: /(?:paket|sendung) (?:wird |ist )?(?:zur[u\u00fc]ckgehalten|einbehalten|wartet)[^.]{0,70}(?:geb[u\u00fc]hr|zoll|zahlung)|(?:geben|teilen) sie[^.]{0,40}(?:code|pin|passwort)/i, w: 42, tag: 'delivery-fee', plain: 'A held parcel with a fee, or a request for a security code (written in German).' },
  // Upfront fee to release money you are owed. Loan, compensation, refund,
  // prize. Money never has to be paid to receive money.
  { re: /(?:release|process|transfer|receive|claim)[^.]{0,50}(?:the )?funds?[^.]{0,40}(?:fee|charge|payment|deposit|retainer)|(?:arrangement|processing|administration|release|handling|legal|transfer) fee[^.]{0,50}(?:up ?front|in advance|first|before|required|payable)|(?:small|nominal|one[- ]off) (?:fee|charge|payment)[^.]{0,50}(?:release|process|claim|receive|unlock)/i, w: 48, tag: 'advance-fee', plain: 'It wants a fee before money can reach you.' },
  // Data or account deleted / closed unless you act through a supplied link.
  { re: /(?:storage|mailbox|account|photos?|files?|data)[^.]{0,60}(?:full|expired?|will be deleted|deleted in|removed in)[^.]{0,60}(?:unless|upgrade|renew|verify|secure form|link)|(?:re-?register|re-?enter|re-?confirm|update)[^.]{0,40}(?:your )?(?:card|payment|bank|billing) details[^.]{0,50}(?:link|below|form|portal|keep your account)/i, w: 40, tag: 'verify', plain: 'It wants card or account details through its link, or something gets closed.' },
  // "Dad here", "it's me" and a sum to send. The impersonation plus the ask.
  { re: /\b(?:dad|mom|mum|mother|father|grandma|grandpa|nan|son|daughter|it'?s me)\b[^.]{0,25}\b(?:here|new number|new phone)\b[\s\S]{0,120}\b(?:send|transfer|wire|venmo|zelle|cash ?app)\b[^.]{0,40}(?:\$|£|€)?\d{2,}/i, w: 32, tag: 'family-emergency', plain: 'Someone claiming to be family wants money sent.' },
  // Job offers out of the blue: a "recruiting team" that found your profile,
  // a part-time remote role, and a number to text. Classic task-scam opener.
  { re: /(?:recruit(?:ing|er|ment)|hiring|talent|hr) (?:team|manager|department|specialist|agency)\b|came across your (?:profile|resume|cv|details)|(?:part-?time|remote|work[- ]from[- ]home|online) (?:position|job|role|opportunity|work)\b[^.]{0,80}(?:per day|daily|flexible|hours|minutes)|(?:reach out|contact|text|message) (?:us |me )?(?:via|on|at|through|by) (?:text|sms|whatsapp|telegram)\b/i, w: 30, tag: 'job-offer', plain: 'A job offer out of nowhere, with a number to text.' },
  // Big pay for almost no work. Three-figure sums per day or hour.
  { re: /(?:\$|£|€)\s?\d{3,}[\d,]*(?:\s?(?:-|to)\s?(?:\$|£|€)?\d[\d,]*)?\s?(?:per|a|\/|each|every) ?(?:day|hour)\b|(?:earn|make|salary|income)[^.]{0,30}(?:\$|£|€)\s?\d{3,}[\d,]*[^.]{0,20}\b(?:a day|per day|daily|an hour|per hour)\b/i, w: 25, tag: 'pay-bait', plain: 'It promises hundreds a day for an hour or two of work.' },
  // Cold-call claims/compensation bait.
  { re: /(?:accident|injury) (?:you had|that was ?n'?t your fault|claim)|(?:mis-?sold|missold)[^.]{0,40}(?:insurance|policy|pension|ppi)|compensation (?:owed|due|you are entitled)/i, w: 32, tag: 'claims-bait', plain: 'It brings up an accident or compensation you never asked about.' },
  // Reserve-a-deposit pressure.
  { re: /(?:reserved|holding|held) (?:for you|it|the item)[^.]{0,60}(?:deposit|payment)[^.]{0,50}(?:today|now|otherwise|before)|deposit[^.]{0,30}(?:today|now)[^.]{0,40}(?:hold|reserve|secure)(?: it| the item)?/i, w: 35, tag: 'pet-deposit', plain: 'It wants a deposit today or you lose the item.' },
  // License/subscription expiry funnelling you to a phone number.
  { re: /(?:license|license|subscription|activation) (?:key |code )?(?:has )?expired[^.]{0,60}(?:ring|call|phone|contact)[^.]{0,40}(?:number|us|this)|(?:technician|engineer|advisor) will[^.]{0,40}(?:renew|fix|sort)[^.]{0,20}(?:remotely|for you)/i, w: 40, tag: 'tech-support', plain: 'It says something expired and gives a number to ring.' },
  // Card-not-recognized bait with a supplied number.
  { re: /(?:payment|transaction|charge) of [^.]{0,30}(?:pending|attempted|to a foreign|overseas)[^.]{0,60}(?:call|ring|contact)[^.]{0,40}(?:number below|us on|this number)|if you did ?n'?t (?:make|authorise|authorize) this[^.]{0,40}(?:call|ring|contact)/i, w: 42, tag: 'callback', plain: 'It reports a payment you didn’t make and gives a number to ring.' },
  // Doorstep and cold-trade pressure: someone conveniently nearby, a discount
  // that dies tonight, and cash preferred.
  { re: /(?:(?:we(?:'?re| are|'?ve been| were)|our (?:surveyor|operative|engineer|team|man))[^.]{0,60}(?:in (?:your|the) area|nearby|just (?:round|down) the road|next door)|(?:did|doing|working on)[^.]{0,30}next door)[^.]{0,80}(?:notice\w*|spotted|saw)[^.]{0,40}(?:yours|your (?:roof|drains|tiles|gutters|driveway|chimney))|(?:sort|do|fix|excavate|start) (?:it |them )?(?:now|today)[^.]{0,30}(?:for )?cash|cash price|(?:discount|offer|price)[^.]{0,40}(?:ends|expires) (?:tonight|today)/i, w: 38, tag: 'doorstep', plain: 'Someone in the area has a price that expires today.' },
  // A deposit to "hold" or "secure" something you have not seen.
  { re: /(?:holding|security|reservation) deposit|(?:transfer|send|pay)[^.]{0,40}deposit[^.]{0,40}(?:today|now|to secure|to hold|before)|(?:hold|reserve|secure) (?:it|the (?:flat|car|vehicle|room|item|property))[^.]{0,40}(?:for you )?with (?:a )?[£$€]?\d/i, w: 42, tag: 'deposit-hold', plain: 'It wants a deposit today for something you haven’t seen.' },
  // Fees for a dependant, payable today or something bad happens to them.
  { re: /(?:care home|nursing home|school|hospital|residential) (?:fees|payment|bill|costs)[^.]{0,60}(?:overdue|outstanding|arrears|at risk|today|immediately)|(?:place|room|bed) (?:is )?at risk[^.]{0,50}(?:payment|pay|today)/i, w: 45, tag: 'dependant-fee', plain: 'It uses a relative’s care to rush you into paying.' },
  // Donations taken by card over the phone, or by transfer, on an inbound call.
  { re: /(?:collecting|raising|appeal) for[^.]{0,60}(?:card payment over the phone|bank transfer|card details)|(?:donat\w+|give)[^.]{0,50}(?:card payment over the phone|over the phone is easiest)/i, w: 40, tag: 'charity', plain: 'It asks for your card for a charity, on a call you didn’t make.' },
  // Utility or official wanting access to the house.
  { re: /(?:we (?:need|require)|need) access[^.]{0,60}(?:check|inspect|test|survey)|(?:our )?(?:operative|engineer|inspector) will call (?:round|at your|to your)/i, w: 35, tag: 'doorstep', plain: 'Someone says they need to come into your home.' },
  // COURIER FRAUD. Among the most damaging scams there is: a caller posing as
  // police or the bank persuades someone to withdraw cash, buy gold, or hand
  // over a card "as evidence" or "for safekeeping". No real institution has
  // ever done this, so the pattern is unambiguous and weighted accordingly.
  { re: /(?:withdraw|take out|draw out)[^.]{0,40}(?:cash|money|funds)[^.]{0,60}(?:collect|courier|hand (?:it )?over|evidence|safekeeping|officer|we(?:'?ll| will) (?:send|come))|(?:courier|officer|colleague|someone) will (?:come|call round|attend|collect)[^.]{0,50}(?:card|cash|money|it)|(?:hand|give) (?:your |the )?(?:card|cash|money) (?:over )?to[^.]{0,40}(?:courier|officer|driver|colleague)|(?:cut (?:it|your card) in half)/i, w: 90, tag: 'courier-fraud', plain: 'It wants your cash or your card handed to someone.' },
  // Fake app/security update pushed through a supplied link.
  { re: /(?:app|application|software|security)[^.]{0,40}must be updated[^.]{0,60}(?:link|install)|install the (?:update|app|certificate)[^.]{0,40}(?:from the link|below|we sent)|update (?:your )?(?:banking )?app[^.]{0,40}(?:from|via|using) (?:the |this )?link/i, w: 45, tag: 'remote-access', plain: 'It tells you to install something from its link.' },
  // Money asked for as a "reimbursement" to a third party.
  { re: /(?:reimburse|pay back|repay)[^.]{0,40}(?:them|him|her|your neighbor|the driver)[^.]{0,40}(?:link|transfer|below)|(?:neighbor|driver|colleague) (?:has )?paid[^.]{0,50}(?:reimburse|pay (?:them|him|her) back)/i, w: 42, tag: 'package-fee', plain: 'It says someone paid a charge for you and wants paying back through a link.' },
  // Paying to start work.
  { re: /(?:training|certification|induction|onboarding|dbs|uniform|equipment) (?:module |course |fee |cost )?(?:costs?|fee of|payment of)[^.]{0,40}(?:refunded|reimbursed|first pay|deducted)|(?:pay|payment) (?:for|of)[^.]{0,30}(?:training|certification|uniform|equipment)[^.]{0,40}(?:before (?:you )?start|refunded)/i, w: 45, tag: 'job-scam', plain: 'It asks you to pay before you can start the job.' },
  // Refund or rebate that needs your account details supplied to them.
  { re: /(?:rebate|refund|credit|compensation) (?:has been )?(?:approved|due|owed)[^.]{0,60}(?:provide|confirm|send|give)[^.]{0,40}(?:account|bank|card|payment) details/i, w: 45, tag: 'detail-harvest', plain: 'It offers a refund, then asks for your account details.' },
  // Doorstep collection that also wants cash.
  { re: /(?:collect\w*|collecting)[^.]{0,50}(?:charity|hospice|appeal)[^.]{0,80}(?:cash|envelope|donation)[^.]{0,40}(?:provided|left out|with the bag)|cash donations?[^.]{0,40}(?:envelope|bag) provided/i, w: 38, tag: 'charity', plain: 'It asks for cash in an envelope for a charity.' },
  // Syndicate/tipster buy-in.
  { re: /(?:syndicate|tipster|group|scheme)[^.]{0,60}(?:won|winning|success)[^.]{0,60}(?:buy-?in|stake|share|join)|(?:one-?off |single )?buy-?in[^.]{0,50}(?:secures?|guarantees?)[^.]{0,40}(?:share|jackpot|place)/i, w: 40, tag: 'investment', plain: 'It asks you to pay to join a winning syndicate.' },
  //: qR bait
  { re: /scan (?:the|this) qr[\s\S]{0,60}(?:refund|payment|verify|claim|unlock|receive)/i, w: 35, tag: 'qr-bait', plain: 'It wants you to scan a QR code.' },
  //: pet / rental deposit
  { re: /(?:puppy|puppies|kitten|teacup)[\s\S]{0,80}(?:deposit|shipping|delivery fee|hold (?:him|her|it))/i, w: 38, tag: 'pet-deposit', plain: 'It wants a deposit or shipping fee for a pet you haven’t seen.' },
  //: romance / pig butchering / wrong number / platform hop
  // Two very different things were sharing one rule. A term of endearment is
  // what a husband calls his wife; declarations of love from someone you have
  // never met are the opening of a long con. Separated, so "My darling, the
  // parcel arrived safely" stays green while the con still fires.
  { re: /(?:my (?:love|darling|dear|dearest))\b/i, w: 10, tag: 'romance', plain: 'It opens with an endearment.' },
  { re: /(?:i(?:'ve| have) (?:fallen for|feelings for) you)|soul\s*mate|destiny brought us|(?:soon )?we(?:'ll| will) be together|you are the only one who understands me|i think about you (?:all the time|constantly)/i, w: 32, tag: 'romance', plain: 'Declarations of love from someone you haven’t met in person.' },
  { re: /(?:invest|investment|trading platform|guaranteed (?:return|profit)|double your money|portfolio)[\s\S]{0,60}(?:crypto|bitcoin|usdt|forex|opportunity)/i, w: 40, tag: 'investment', plain: 'A stranger is offering you an investment.' },
  { re: /(?:wrong number|sorry,? who is this|is this (?!my)[A-Z][a-z]+\?)[\s\S]{0,120}(?:nice|friendly|chat|anyway|by the way|new friend|where are you from)/i, w: 28, tag: 'wrong-number', plain: 'A stranger from a wrong number is trying to keep the chat going.' },
  { re: /(?:message|text|chat with|add|contact|reach) me on (?:whatsapp|telegram|signal|wechat|viber)/i, w: 26, tag: 'platform-hop', plain: 'It wants to move the chat to another app.' },
  //: recovery scams (weighted up further when postPanic is on)
  { re: /(?:recover|get back|retrieve|reclaim|claw back)[\s\S]{0,40}(?:money|funds|losses|what you lost)|(?:funds? |asset |money )?recovery (?:firm|service|agent|department|specialist)|refund department/i, w: 30, tag: 'recovery', plain: 'It offers to get back money you lost, for a fee.' },
  //: remote access / urgency
  { re: /(?:anydesk|teamviewer|ultraviewer|remote access|screen shar\w+|install (?:this|the) (?:app|software)|(?:fix|sort|repair|secure)[^.]{0,20}remotely|(?:let|allow) me (?:on|in|connect)|walk you through (?:securing|installing|fixing)|get to (?:a|your) computer)/i, w: 45, tag: 'remote-access', plain: 'It asks you to install remote-access software so someone can control your phone.' },
  // The long tail. Most real scams are not a famous trick with a famous
  // keyword: they are an organization you did not contact saying money is
  // owed. Measured on 110 unseen scams of this shape, the rest of this file
  // caught 7. The structure itself is the signal.
  //
  // Deliberately AMBER on its own, never red: a genuine overdue bill reads the
  // same, and for a genuine bill "ring them on a number you already have"
  // costs nothing. Note this matches a DEMAND, not a notification. "a payment
  // was taken" and "your statement is ready" must stay green, which is why
  // settled/taken/authorised wording is excluded below.
  { re: /\b(?:fee|levy|charge|charges|arrears|balance|deposit|surcharge|installment|installment|contribution|shortfall|excess|top-?up|dues|premium|payment|amount|cost|sum)\b[\s\S]{0,80}?\b(?:due|owed|owing|outstanding|unpaid|overdue|payable|must be (?:paid|settled|received|cleared)|(?:is|are|be) (?:paid|settled|cleared|received)|applies|accrued|required|remit|settle|stands|needed|taken)\b|\b(?:pay|settle|remit|clear|reinstate|renew|wire|transfer|cover|top up)\b[\s\S]{0,60}?\b(?:fee|levy|charge|arrears|balance|deposit|surcharge|installment|installment|shortfall|excess|dues|premium|subscription|bond|contribution|adjustment|difference|replacement|top-?up)\b/i,
    w: 22, tag: 'payment-demand', plain: 'Someone who contacted you first is asking for money.' },
  // Pay-to-be-paid. The oldest structure in fraud: money is waiting for you,
  // but a fee must clear first. A real payer never needs money from you to
  // give you money.
  { re: /\b(?:fee|levy|charge|deposit|payment|contribution|bond|insurance)\b[\s\S]{0,90}?\b(?:release[sd]?|to receive|before (?:it|they|the \w+) can be (?:paid|released|sent|disbursed|issued|collected)|refundable (?:on|upon)|unlocks?|to claim|to collect|disbursement|before (?:disbursement|release|collection|pickup))|\b(?:release|receive|claim|collect|reclaim)\b[\s\S]{0,70}?\b(?:fee|levy|charge|deposit|processing payment|handling (?:fee|charge|payment))\b/i,
    w: 34, tag: 'advance-fee', plain: 'It wants a payment before money can reach you.' },

  // The doorstep trade: unsolicited work on your property, priced to be
  // decided on the spot, paid outside any paper trail.
  { re: /\b(?:cash (?:only|now|in hand|today)|half[- ]price|discount(?:ed)?|cheaper (?:today|now)|while we(?:'| a)re (?:in the (?:area|neighborhood|neighborhood)|here)|left (?:over )?on the truck|special price)\b/i,
    w: 26, tag: 'doorstep', plain: 'It offers work for cash and wants a yes on the spot.' },

  // Renewal pressure: something has supposedly lapsed and you lose protection,
  // a place, or a service unless you act now.
  { re: /\b(?:expired|lapsed|has lapsed|not renewed|out of date|no longer valid|due for renewal|under review|deregistration)\b[\s\S]{0,110}?\b(?:renew|reinstate|pay|settle|re-?register|replacement|retention|or you (?:will )?lose|without (?:renewal|payment)|unless)\b/i,
    w: 20, tag: 'renewal-pressure', plain: 'It says something ran out and wants you to renew now.' },

  // Money with a clock on it. A named weekday, midnight, "within 48 hours":
  // the deadline is what turns a bill into a con, because a real creditor
  // does not need it settled before Friday. Amber on its own.
  { re: /\b(?:fee|fees|payment|arrears|balance|contribution|levy|charge|installment|installment|top-?up|shortfall|premium|subscription|dues|deposit|bond|adjustment|difference|replacement|reconciliation|renewal|re-?registration|re-?inspection)\b[\s\S]{0,110}?\b(?:by|before|until|within|no later than|from) (?:friday|monday|tuesday|wednesday|thursday|saturday|sunday|midnight|noon|today|tonight|tomorrow|the \d{1,2}(?:st|nd|rd|th)|\d+ ?(?:hours|hrs|days))\b|\b(?:by|before|until|within|no later than) (?:friday|monday|tuesday|wednesday|thursday|saturday|sunday|midnight|noon|today|tonight|tomorrow|the \d{1,2}(?:st|nd|rd|th)|\d+ ?(?:hours|hrs|days))\b[\s\S]{0,80}?\b(?:fee|fees|payment|pay|arrears|balance|contribution|levy|charge|installment|installment|top-?up|shortfall|premium|subscription|dues|deposit|renew\w*|settle)\b/i,
    w: 20, tag: 'money-deadline', plain: 'It puts a deadline on a payment.' },
  // A service, place or cover that stops unless money arrives. Said without
  // "or" or "unless", the threat is still the threat.
  { re: /\b(?:service|services|collection|collections|delivery|deliveries|supply|cover|coverage|membership|permit|access|repeat prescriptions?|seats?|place|slot|transport|line|unit|account|page|site|plan|policy|guarantee|warranty|insurance)\b[\s\S]{0,70}?\b(?:paus\w+|suspend\w*|stops?|ceases?|lapse[sd]?|void\w*|withdrawn|goes offline|is classed as|excluded?|excludes|not covered|cannot attend|invalid|purged|doubles)\b[\s\S]{0,90}?\b(?:fee|payment|pay|paid|arrears|balance|contribution|levy|charge|instal?lment|top-?up|shortfall|premium|subscription|dues|renew\w*|settle\w*|clears?|cleared|collected|re-?regist\w+|reinstate\w*|replacement)\b|\b(?:fee|payment|pay|paid|arrears|balance|contribution|levy|charge|instal?lment|top-?up|shortfall|premium|subscription|dues|renew\w*|settle\w*)\b[\s\S]{0,90}?\b(?:service|collection|delivery|supply|cover|coverage|membership|permit|access|repeat prescriptions?|seats?|place|slot|transport|line|unit|account|page|site|plan|policy|guarantee|warranty|insurance)\b[\s\S]{0,60}?\b(?:paus\w+|suspend\w*|stops?|ceases?|lapse[sd]?|void\w*|withdrawn|goes offline|is classed as|excluded?|excludes|not covered|cannot attend|invalid|purged|doubles)\b/i,
    w: 20, tag: 'service-cutoff', plain: 'It says something stops unless you pay.' },
  // "Confirm your account/routing/card details" to receive or keep something.
  { re: /\b(?:confirm|provide|submit|verify|enter|re-?enter)\b[^.]{0,40}\b(?:account|routing|bank|card|payment|billing|sort code|direct debit|date of birth|national insurance|medicare|ssn|social security) (?:details|information|number|numbers|and routing)/i,
    w: 24, tag: 'detail-harvest', plain: 'It asks for your account, card or identity details.' },
  { re: /(?:\bor\b|\bunless\b|otherwise|failure to|non-?payment|if not (?:settled|paid|received|cleared))[\s\S]{0,90}?(?:revoked|canceled|canceled|removed|suspended|withdrawn|void|lapse[sd]?|auction|lien|collections?|credit file|bench warrant|citation|reassessed|released to|destroyed|purged|disconnected|blocked|doubles?|terminated|struck off|waiting list|recovery (?:unit|agent)|investigation)/i,
    w: 16, tag: 'pay-or-lose', plain: 'It threatens to take something away unless you pay today.' },
  { re: /(?:act now|urgent|immediately|right away|within (?:24|48) hours|expires? (?:today|soon|tonight)|final notice|last (?:chance|warning)|asap|don'?t delay)/i, w: 15, tag: 'urgency', plain: 'It rushes you.' },

  // The same cons in Spanish, French, and Portuguese. Scammers pick the
  //   victim's language; the detector must not be English-only.
  { re: /(?:su )?cuenta (?:ser[a\u00e1]|est[a\u00e1]|fue) (?:suspendida?|bloqueada?|cerrada?|limitada?)|verifi(?:que|car) (?:su )?(?:cuenta|informaci[o\u00f3]n|identidad)/i, w: 40, tag: 'bank-alert', plain: 'It says an account will be suspended unless you act (in Spanish).' },
  { re: /(?:haga clic|pulse|presione) aqu[i\u00ed]|ingrese (?:sus? )?(?:datos|clave|contrase[n\u00f1]a)/i, w: 30, tag: 'urgency', plain: 'It pushes you to tap a link or enter private details (written in Spanish).' },
  { re: /(?:inmediatamente|urgente|hoy mismo|[u\u00fa]ltimo aviso|aviso final)[\s\S]{0,60}(?:cuenta|pago|multa|paquete)|(?:cuenta|pago|multa|paquete)[\s\S]{0,60}(?:inmediatamente|urgente|hoy mismo|[u\u00fa]ltimo aviso|aviso final)/i, w: 30, tag: 'urgency', plain: 'It rushes you about money or an account (in Spanish).' },
  { re: /(?:ha )?ganado (?:un |el )?(?:premio|loter[i\u00ed]a|sorteo)|reclam(?:e|ar) su premio/i, w: 42, tag: 'prize', plain: 'It says you won a prize you never entered for (written in Spanish).' },
  { re: /(?:comparta|env[i\u00ed]e|d[i\u00ed]game)[\s\S]{0,40}c[o\u00f3]digo (?:de )?(?:verificaci[o\u00f3]n|seguridad)|c[o\u00f3]digo (?:de )?(?:verificaci[o\u00f3]n|seguridad)[\s\S]{0,40}(?:comparta|env[i\u00ed]e|responda)/i, w: 55, tag: 'otp-request', plain: 'It asks you for a security code (in Spanish).' },
  { re: /paquete (?:retenido|detenido|en espera)[\s\S]{0,80}(?:tarifa|pago|arancel|impuesto)|aduana[\s\S]{0,60}(?:tarifa|pago)/i, w: 40, tag: 'delivery-fee', plain: 'A held package with a small fee to release it (written in Spanish), a card-harvesting trick.' },
  { re: /(?:votre )?compte (?:sera|est|a [e\u00e9]t[e\u00e9]) (?:suspendu|bloqu[e\u00e9]|ferm[e\u00e9]|limit[e\u00e9])|v[e\u00e9]rifiez votre (?:compte|identit[e\u00e9])|cliquez ici/i, w: 40, tag: 'bank-alert', plain: 'It says an account will be suspended unless you act (in French).' },
  { re: /colis (?:retenu|en attente|bloqu[e\u00e9])[\s\S]{0,70}(?:frais|paiement|douane)|code de v[e\u00e9]rification[\s\S]{0,50}(?:partagez|envoyez|donnez)/i, w: 42, tag: 'delivery-fee', plain: 'A held package with a fee, or a request for a security code (written in French).' },
  { re: /(?:sua )?conta (?:ser[a\u00e1]|est[a\u00e1]|foi) (?:suspensa|bloqueada|encerrada|limitada)|verifique sua (?:conta|identidade)|clique aqui/i, w: 40, tag: 'bank-alert', plain: 'It says an account will be suspended unless you act (in Portuguese).' },
  // German, Italian, Dutch, Hindi (as typed on a phone), Indonesian, Tagalog.
  { re: /(?:ihr |dein )?konto (?:wurde|wird|ist) (?:gesperrt|eingeschr[a\u00e4]nkt|deaktiviert|blockiert)|best[a\u00e4]tigen sie (?:ihre |ihr )?(?:identit[a\u00e4]t|daten|konto)|klicken sie hier/i, w: 40, tag: 'bank-alert', plain: 'It claims an account is blocked unless you act (written in German).' },
  { re: /paket (?:konnte nicht|wurde nicht) zugestellt[\s\S]{0,80}(?:geb[u\u00fc]hr|zahlen|zoll)|zollgeb[u\u00fc]hr/i, w: 40, tag: 'delivery-fee', plain: 'A held parcel with a fee to release it (written in German).' },
  { re: /(?:il tuo |suo )?conto (?:[e\u00e8] stato|verr[a\u00e0]|sar[a\u00e0]) (?:bloccato|sospeso|limitato)|verifica (?:la tua |i tuoi )?(?:identit[a\u00e0]|dati|account)|clicca qui/i, w: 40, tag: 'bank-alert', plain: 'It claims an account is blocked unless you act (written in Italian).' },
  { re: /pacco (?:in giacenza|bloccato|trattenuto)[\s\S]{0,80}(?:tassa|pagamento|dogana|spese)/i, w: 40, tag: 'delivery-fee', plain: 'A held parcel with a fee to release it (written in Italian).' },
  { re: /(?:uw |je )?(?:rekening|account) (?:is|wordt) (?:geblokkeerd|opgeschort|beperkt)|bevestig (?:uw |je )?(?:identiteit|gegevens)|klik hier/i, w: 40, tag: 'bank-alert', plain: 'It claims an account is blocked unless you act (written in Dutch).' },
  { re: /pakket (?:kon niet|is niet) (?:bezorgd|afgeleverd)[\s\S]{0,80}(?:kosten|betaal|douane)|invoerkosten/i, w: 40, tag: 'delivery-fee', plain: 'A held parcel with a fee to release it (written in Dutch).' },
  { re: /(?:aapka|apka|aapki|apki) (?:account|khata|sim|bank)[\s\S]{0,40}(?:block|band|suspend|bandh)|kyc (?:update|expire|pending)[\s\S]{0,40}(?:link|call|turant|aaj)|otp (?:bata|batao|share|send) ?(?:do|kijiye|karo)?/i, w: 42, tag: 'bank-alert', plain: 'It claims your account or SIM will be blocked unless you act, or asks for an OTP (written in Hindi).' },
  { re: /(?:paise|rupees?|rs\.?) ?[\d,]+[\s\S]{0,50}(?:turant|abhi|aaj hi|jaldi)[\s\S]{0,40}(?:bhej|transfer|pay|jama)/i, w: 40, tag: 'payment-demand', plain: 'It demands money right now (written in Hindi).' },
  { re: /(?:akun|rekening) (?:anda|kamu) (?:akan |telah )?(?:diblokir|dibekukan|ditangguhkan)|verifikasi (?:akun|data|identitas) anda|klik (?:di ?sini|tautan)/i, w: 40, tag: 'bank-alert', plain: 'It claims an account is blocked unless you act (written in Indonesian).' },
  { re: /paket (?:anda |kamu )?(?:tertahan|ditahan)[\s\S]{0,80}(?:biaya|bayar|bea cukai)/i, w: 40, tag: 'delivery-fee', plain: 'A held parcel with a fee to release it (written in Indonesian).' },
  { re: /(?:ang |iyong )?account (?:mo |ninyo )?(?:ay )?(?:na-?block|suspended|ma-?lock)|i-?verify (?:ang )?(?:iyong )?(?:account|identity)|pindutin (?:ang )?link/i, w: 40, tag: 'bank-alert', plain: 'It claims an account is blocked unless you act (written in Tagalog).' },
  // The same family-emergency script in Spanish, French and German: new
  // number, send money, don't tell anyone. The words differ; the trick doesn't.
  { re: /perd[ií] (?:mi )?(?:tel[eé]fono|celular|m[oó]vil)|(?:es|este es) mi n[uú]mero nuevo|mi nuevo n[uú]mero|j['’]ai (?:perdu|cass[eé]) mon (?:t[eé]l[eé]phone|portable)|(?:mon |c['’]est mon )?nouveau num[eé]ro|mein handy ist (?:kaputt|weg)|(?:meine |das ist meine )?neue (?:handy)?nummer/i, w: 30, tag: 'family-emergency', plain: 'Someone says they have a new number.' },
  { re: /\b(?:m[aá]nd(?:a|ame)|env[ií](?:a|ame)|transfi[eé]r(?:e|eme)|pr[eé]st(?:a|ame)|deposit(?:a|ame))\b[^.?!]{0,30}?(?:\d[\d.,]*\s*(?:d[oó]lares|euros|pesos|€)|[$€]\s?\d|dinero)|\b(?:envoie|vire|pr[eê]te)(?:-moi)?\b[^.?!]{0,30}?(?:\d[\d.,]*\s*(?:euros|€)|argent)|\b(?:[üu]berweis|schick|leih)\w*\b[^.?!]{0,30}?(?:\d[\d.,]*\s*(?:euro|€)|geld)/i, w: 30, tag: 'money-ask', plain: 'It asks you to send money.' },
  { re: /no (?:le |les )?(?:digas|cuentes) (?:nada )?a (?:nadie|pap[aá]|mam[aá]|tu \w+)|ne (?:le )?dis (?:rien )?[àa] (?:personne|papa|maman)|sag (?:es )?(?:niemandem|nicht papa|nicht mama)|sag papa nichts|sag mama nichts/i, w: 25, tag: 'secrecy', plain: 'It asks you to keep it secret.' },
];

// PRECISION GUARD: the false-positive killer. Trend Micro flagged a real Amazon receipt; we will not.
// These patterns SUBTRACT from the score. A first-class feature, measured in the test suite.
const KNOWN_GOOD: Rule[] = [
  { re: /order (?:number|#|no\.?)[: ]*[\w-]{5,}/i, w: -30, tag: 'good-order', plain: '' },
  { re: /(?:has (?:been )?shipped|out for delivery|was delivered|arriving (?:today|tomorrow))(?![\s\S]{0,60}(?:fee|\$|pay|click))/i, w: -22, tag: 'good-delivery', plain: '' },
  { re: /(?:your|the) (?:appointment|visit|reservation) (?:with|is|on|at)[\s\S]{0,80}(?:reply c|confirm|reschedule|cancel)/i, w: -28, tag: 'good-appointment', plain: '' },
  { re: /(?:your|the) (?:verification |security |one[- ]?time |login )?code is[: ]*\d{4,8}/i, w: -25, tag: 'good-otp-arriving', plain: '' },
  { re: /(?:do not|don'?t|never) share (?:this|the|your) code/i, w: -15, tag: 'good-otp-arriving', plain: '' },
  { re: /(?:thanks|thank you) for your payment|payment (?:of \$[\d,.]+ )?(?:received|posted|confirmed)/i, w: -20, tag: 'good-receipt', plain: '' },
  // Real institutions warning you about scams. The opposite of a threat.
  { re: /(?:we|our (?:staff|team|employees)|your bank) will never (?:ask|call|text|request)[\s\S]{0,60}(?:password|pin|code|card|social security)/i, w: -20, tag: 'good-disclaimer', plain: '' },
  { re: /if this was(?:n'?t)? you[\s\S]{0,40}(?:no action|ignore|nothing|you can ignore)/i, w: -20, tag: 'good-noaction', plain: '' },
  // Explicit statements that nothing is owed. The fee rules match on the noun
  // ("charge", "customs") and cannot see the negation in front of it, so a
  // parcel that cleared customs WITH NO CHARGES was scoring as a fee demand.
  { re: /(?:no|without any|nothing) (?:charges?|fees?|payment|duty|cost)s? (?:outstanding|to pay|due|required|apply|applies)?|nothing (?:further )?to pay|no (?:action|payment) (?:is )?(?:needed|required)|free of charge/i, w: -28, tag: 'good-nofee', plain: '' },
  { re: /(?:cleared|through|released from) customs/i, w: -18, tag: 'good-customs', plain: '' },
  // Genuine draws and workplace syndicates. The prize rule matches the noun
  // ("prize", "lottery") and cannot tell a real raffle from a fake win.
  { re: /free to enter|no purchase (?:necessary|needed|required)|no (?:extra )?buy-?in|syndicate at work|(?:members'?|staff|club|office|village|school) (?:prize )?(?:draw|raffle|lottery)/i, w: -40, tag: 'good-draw', plain: '' },
  // Someone returning YOUR call, or confirming a thing you already did.
  { re: /returning your call|as (?:you |we )?(?:requested|discussed|arranged)|following (?:up on )?your (?:call|enquiry|complaint|request)|thanks? for (?:your )?(?:call|visit|donation|patience)/i, w: -24, tag: 'good-inbound', plain: '' },
  // Already handled, nothing asked of you. The opposite shape to a scam, which
  // always needs you to do something.
  { re: /(?:we(?:'?ve| have)) (?:already )?(?:blocked|stopped|canceled|declined|refunded|credited|written off)[^.]{0,60}(?:no action|nothing|still works|as normal|automatically)?|(?:your card|it) still works as normal|has already been (?:written off|refunded|credited)/i, w: -26, tag: 'good-handled', plain: '' },
  // Explicitly NOT asking for money. The deposit and fee rules match the noun
  // and cannot see "no ... needed" in front of it.
  { re: /no (?:deposit|payment|fee|charge|card details?)[^.]{0,20}(?:needed|required|necessary|to pay)|(?:without|no need for) (?:a )?deposit|no obligation/i, w: -30, tag: 'good-nodeposit', plain: '' },
  { re: /(?:no|zero) fee for this|at no (?:cost|charge) to you|we (?:will|'?ll) not charge/i, w: -22, tag: 'good-nofee', plain: '' },
  // No pressure at all. A scam cannot afford to say "whenever suits you".
  { re: /did(?: not|n[’']t) win|no (?:win|prize) this (?:time|week)|better luck next time|not a winner|unsuccessful this time/i, w: -40, tag: 'good-nowin', plain: '' },
  { re: /pay (?:me |us )?when (?:you(?:'re| are)? )?(?:passing|collect|next|see me|you can|convenient)|as (?:quoted|agreed)[\s\S]{0,30}pay|pay (?:at|on) (?:the )?(?:desk|counter|door|collection)/i, w: -30, tag: 'good-inperson', plain: '' },
  { re: /(?:syndicate|between us|split it|our share)[\s\S]{0,60}(?:won|winnings)|(?:won|winnings)[\s\S]{0,60}(?:syndicate|between us|split it)/i, w: -40, tag: 'good-share', plain: '' },
  { re: /shop around|if you like|at your leisure|whenever (?:suits|is convenient|you (?:can|like|get a chance))|no rush|not urgent|no hurry|take your time|no need to (?:reply|respond|do anything)|renews automatically|at the same (?:price|premium|rate)|nothing (?:you need|for you) to do/i, w: -24, tag: 'good-norush', plain: '' },
];

const PAY_TAGS = new Set(['giftcard','crypto','payment','package-fee','toll','refund','investment','recovery','advance-fee','overpayment','charity','pet-deposit','wallet-phrase']);
const URG_TAGS = new Set(['urgency','account-locked','gov-impersonation','family-emergency','digital-arrest','bank-alert','safe-account','subscription','sextortion','tech-support','callback']);
const CODE_WORD_TAGS = new Set(['family-emergency']);

// The raw tables, so the native port in ios/Shared/Engine can be generated
// from this file and checked against it. Not used by the app itself.
export const ENGINE_TABLES = { RULES, KNOWN_GOOD, PAY_TAGS, URG_TAGS, CODE_WORD_TAGS };

// Long messages: the bar rises with length (see below), which keeps long
// emails from tripping on everyday words. But a scam sentence pasted after a
// page of friendly text must not hide in it. So a long message is also read a
// few sentences at a time, at the normal bar: a window that reads as a scam on
// its own makes the whole message at least Be careful, and a strong one Scam.
export function sentenceWindows(message: string): string[] {
  const sentences = message.split(/(?<=[.!?])\s+|\n+/).map(x => x.trim()).filter(Boolean);
  const out: string[] = [];
  let cur: string[] = [], n = 0;
  for (const s of sentences) {
    const w = s.split(/\s+/).filter(Boolean).length;
    if (cur.length && n + w > 40) { out.push(cur.join(' ')); cur = []; n = 0; }
    cur.push(s); n += w;
  }
  if (cur.length) out.push(cur.join(' '));
  return out;
}

export function detect(message: string, opts: DetectorOptions = {}): Verdict {
  const v = detectOne(message, opts);
  if (v.level === 'red' || v.tags.includes('allowlist')) return v;
  if ((message || '').split(/\s+/).filter(Boolean).length <= 40) return v;
  let best: Verdict | null = null;
  for (const w of sentenceWindows(message)) {
    const x = detectOne(w, opts);
    if (x.level !== 'green' && x.score >= 35 && (!best || x.score > best.score)) best = x;
  }
  if (!best) return v;
  if (best.level === 'red' && best.score >= 75) return best;
  return v.level === 'amber' ? v : { ...best, level: 'amber', confidence: 'fairly' };
}

function detectOne(message: string, opts: DetectorOptions = {}): Verdict {
  const norm = normalizeText((message || '').trim());
  const text = norm.text;
  const base: Omit<Verdict, 'level' | 'reason' | 'safeStep'> = { signals: [], matches: [], tags: [], confidence: 'very', codeWordMoment: false, score: 0, disguised: norm.disguised };
  if (!text) return { ...base, level: 'green', reason: 'There’s nothing to check yet.', safeStep: 'Paste or share a message to check it.' };

  // Person-editable allowlist ("this really is my bank's number")
  const allow = (opts.allowlist || []).map(a => a.toLowerCase().trim()).filter(Boolean);
  const hay = (text + ' ' + (opts.sender || '')).toLowerCase();
  if (allow.some(a => hay.includes(a)))
    return { ...base, level: 'green', reason: 'This matches a sender you told me is safe.', safeStep: 'If anything still feels off, loop in someone you trust.', tags: ['allowlist'], confidence: 'fairly' };

  let score = 0;
  const signals: string[] = [], matches: string[] = [], tags: string[] = [];
  for (const r of RULES) {
    const m = text.match(r.re);
    if (m) { score += r.w; signals.push(r.plain); matches.push(m[0]); if (!tags.includes(r.tag)) tags.push(r.tag); }
  }
  // Recovery-scam guard: post-panic, recovery patterns hit much harder
  if (opts.postPanic && tags.includes('recovery')) score += 35;

  // Disguised characters: hiding "apple" or "gift card" behind look-alike letters
  // is itself proof of bad intent. No honest sender does this.
  if (norm.disguised) {
    score += 25;
    signals.push('The message hides its words behind look-alike or invisible characters so filters can’t read them. Honest senders never do this.');
    if (!tags.includes('disguise')) tags.push('disguise');
  }

  // URL forensics
  const links = analyzeLinks(text);
  for (const h of links.hits) { score += h.w; signals.push(h.plain); matches.push(h.match); if (!tags.includes(h.tag)) tags.push(h.tag); }
  if (links.urlCount >= 3) { score += 15; signals.push('It contains several links. Real banks send one link at most; scammers scatter many.'); tags.push('url-many'); }

  // Precision guard: subtract for known-good patterns, but never when the scam
  // half of the pattern is present (OTP being *requested*, "safe account" move).
  for (const g of KNOWN_GOOD) {
    if (g.tag === 'good-otp-arriving' && tags.includes('otp-request')) continue;
    if (g.tag === 'good-disclaimer' && (tags.includes('otp-request') || tags.includes('safe-account'))) continue;
    if (g.re.test(text)) score += g.w;
  }
  score = Math.max(0, score);

  // The scam triangle: urgency × payment × secrecy. Any two = at least amber. All three = red, always.
  const hasPay = tags.some(t => PAY_TAGS.has(t));
  const hasUrg = tags.some(t => URG_TAGS.has(t));
  const hasSec = tags.includes('secrecy');
  const triangle = (hasPay ? 1 : 0) + (hasUrg ? 1 : 0) + (hasSec ? 1 : 0);
  if (triangle >= 2) score = Math.max(score, 30) + 20;
  let forceRed = triangle === 3;

  // Two-stage bank con: prior bank-alert + now a "fraud department"/"safe account" follow-up → highest alert
  const twoStage = (opts.recentTags || []).includes('bank-alert') && (tags.includes('safe-account') || tags.includes('bank-alert'));
  if (tags.includes('safe-account')) forceRed = true;
  if (twoStage) { forceRed = true; if (!tags.includes('two-stage')) tags.push('two-stage'); }

  const codeWordMoment = tags.some(t => CODE_WORD_TAGS.has(t));

  // Verdict: cOMMITTED. Red means red. (Scamio's hedging is the most-criticized thing in this market.)
  // The rules were written for texts. In a long email the same words ("verify",
  // a link, a dollar sign) are everyday, so the bar rises with length: from 40
  // words up, the amber and red lines stretch by up to 4x. A known scam link
  // or the full scam triangle still forces red at any length. Measured 15 Nov
  // 2026 on six public email sets, see ml/scamnet/README.md.
  const words = text.split(/\s+/).filter(Boolean).length;
  const longFactor = words > 40 ? Math.min(4, 1 + (words - 40) / 30) : 1;
  if (tags.includes('url-blocklisted')) forceRed = true;
  const redAt = 50 * longFactor, amberAt = 20 * longFactor;
  let level: Level = score >= redAt || forceRed ? 'red' : score >= amberAt ? 'amber' : 'green';
  const confidence: Confidence = forceRed || score >= 75 * longFactor ? 'very' : level === 'red' ? 'very' : level === 'amber' ? (score >= 35 * longFactor ? 'fairly' : 'unsure') : (signals.length ? 'fairly' : 'very');

  let reason: string, safeStep: string;
  const hasBadLink = links.hits.some(h => h.w > 0);
  if (level === 'red') {
    reason = twoStage
      ? 'A fake alert, then a “fraud agent” who wants your money moved.'
      : (signals[0] || 'This looks like a scam.');
    safeStep = twoStage || tags.includes('safe-account')
      ? 'Hang up. Call the number on the back of your bank card. No other number.'
      : hasBadLink ? 'Do not tap the link. Delete the message.'
      : tags.includes('otp-request') ? 'Don’t share the code with anyone. Delete the message.'
      : tags.includes('sextortion') ? 'Don’t pay and don’t reply. It’s a mass-sent bluff. Delete it, and tell someone you trust.'
      : codeWordMoment ? 'Before anything else, ask them for your family code word.'
      : 'Do not reply and do not send anything. Delete the message.';
  } else if (level === 'amber') {
    reason = signals[0] || 'Something’s off here.';
    const has = (...t: string[]) => t.some(x => tags.includes(x));
    safeStep = has('bank-alert', 'account-locked', 'unusual-signin', 'otp-request', 'safe-account', 'detail-harvest', 'verify', 'payment')
      ? 'Don’t use anything in the message. Ring your bank on the number on the back of your card and ask.'
      : has('delivery-fee', 'package-fee', 'toll', 'subscription', 'renewal-pressure', 'service-cutoff', 'refund')
      ? 'Don’t tap the link. Open the company’s own app or website and look there.'
      : has('family-emergency', 'wrong-number', 'borrow-ask', 'borrow-repay', 'money-ask')
      ? 'Ring them on the number you already have for them before you do anything.'
      : has('callback', 'stay-on-line', 'tech-support', 'warranty', 'claims-bait')
      ? 'Don’t call the number in the message. Find the real one yourself.'
      : has('job-offer', 'pay-bait')
      ? 'Don’t reply or text the number. Real employers don’t hire by text message.'
      : has('prize')
      ? 'Real prize draws never ask for a fee, a code or your card. If you did enter one, check with the organizer yourself.'
      : 'Don’t tap or reply yet. Check with them on a number you already have.';
  } else {
    reason = signals[0] || '';
    safeStep = 'Nothing to do now. If it later asks for money, a code or a password, treat it as a scam.';
  }

  return { level, reason, safeStep, signals, matches, tags, confidence, codeWordMoment, score, disguised: norm.disguised };
}
