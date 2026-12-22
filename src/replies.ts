/** Every sentence the agent can say. Fixed text means it cannot promise something we do not offer. */
import type { Lang } from './config.ts';
import { daysAhead, weekday, type DayProblem, type Slot } from './time.ts';

type L = Record<Lang, string>;
const pick = (l: Lang, m: L) => m[l];

const DAYS: L[] = [
  { en: 'Sunday', hi: 'रविवार', hinglish: 'Sunday', ta: 'ஞாயிறு' }, { en: 'Monday', hi: 'सोमवार', hinglish: 'Monday', ta: 'திங்கள்' },
  { en: 'Tuesday', hi: 'मंगलवार', hinglish: 'Tuesday', ta: 'செவ்வாய்' }, { en: 'Wednesday', hi: 'बुधवार', hinglish: 'Wednesday', ta: 'புதன்' },
  { en: 'Thursday', hi: 'गुरुवार', hinglish: 'Thursday', ta: 'வியாழன்' }, { en: 'Friday', hi: 'शुक्रवार', hinglish: 'Friday', ta: 'வெள்ளி' },
  { en: 'Saturday', hi: 'शनिवार', hinglish: 'Saturday', ta: 'சனி' },
];
const REL: L[] = [
  { en: 'today', hi: 'आज', hinglish: 'aaj', ta: 'இன்று' }, { en: 'tomorrow', hi: 'कल', hinglish: 'kal', ta: 'நாளை' },
  { en: 'day after tomorrow', hi: 'परसों', hinglish: 'parso', ta: 'நாளை மறுநாள்' },
];
const SLOTS: Record<Slot, L> = {
  morning: { en: 'morning', hi: 'सुबह', hinglish: 'subah', ta: 'காலை' },
  afternoon: { en: 'afternoon', hi: 'दोपहर', hinglish: 'dopahar', ta: 'மதியம்' },
  evening: { en: 'evening', hi: 'शाम', hinglish: 'shaam', ta: 'மாலை' },
};
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Always names the weekday and date, so "kal" is never misread on either side. */
export function dayText(l: Lang, day: string): string {
  const date = `${DAYS[weekday(day)]![l]} ${Number(day.slice(8))} ${MON[Number(day.slice(5, 7)) - 1]}`;
  const rel = REL[daysAhead(day)];
  return rel ? `${rel[l]} (${date})` : date;
}
const when = (l: Lang, day: string, slot: Slot) => `${dayText(l, day)}, ${SLOTS[slot][l]}`;

export const say = {
  opening(l: Lang, reason: string, v: { name: string; brand: string; item: string; amount: number; formal: boolean }) {
    const first = v.name.split(' ')[0]!;
    const hi = pick(l, {
      en: `${v.formal ? 'Hello' : 'Hi'} ${first}, this is Dellivery's automated assistant, about your ${v.brand} order (${v.item}, ₹${v.amount} cash on delivery).`,
      hi: `नमस्ते ${first} जी, मैं डेलिवरी (Dellivery) का ऑटोमेटेड असिस्टेंट हूँ। यह आपके ${v.brand} ऑर्डर (${v.item}, ₹${v.amount} कैश ऑन डिलीवरी) के बारे में है।`,
      hinglish: `${v.formal ? 'Namaste' : 'Hi'} ${first} ji, main Dellivery ka automated assistant hoon. Yeh aapke ${v.brand} order (${v.item}, ₹${v.amount} cash on delivery) ke baare mein hai.`,
      ta: `வணக்கம் ${first}, நான் டெல்லிவரி (Dellivery) தானியங்கி உதவியாளர். இது உங்கள் ${v.brand} ஆர்டர் (${v.item}, ₹${v.amount} கேஷ் ஆன் டெலிவரி) பற்றியது.`,
    });
    const stop = pick(l, { en: 'Reply STOP to opt out.', hi: 'मैसेज बंद करने के लिए STOP लिखें।', hinglish: 'Messages band karne ke liye STOP likhein.', ta: 'செய்திகளை நிறுத்த STOP என அனுப்பவும்.' });
    return `${hi} ${say.question(l, reason)}\n\n${stop}`;
  },
  /** The first question for each failure reason; also used to steer back to the delivery. */
  question(l: Lang, reason: string): string {
    switch (reason) {
      case 'ADDRESS_ISSUE': case 'WRONG_ADDRESS': return pick(l, {
        en: 'Our courier could not find your address. Please send the full address with house number, a nearby landmark and the 6-digit pincode.',
        hi: 'हमारे कूरियर को आपका पता नहीं मिला। कृपया मकान नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड सहित पूरा पता भेजें।',
        hinglish: 'Hamare courier ko aapka address nahi mila. Please ghar ka number, paas ka landmark aur 6 digit pincode ke saath poora address bhejein.',
        ta: 'எங்கள் கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. வீட்டு எண், அருகிலுள்ள அடையாளம், 6 இலக்க பின்கோடு உடன் முழு முகவரியை அனுப்பவும்.' });
      case 'COD_NOT_READY': return pick(l, {
        en: 'The cash was not ready at delivery. Would you like to pay online instead, or have us come again on another day? If so, which day and time?',
        hi: 'डिलीवरी के समय कैश तैयार नहीं था। क्या आप ऑनलाइन भुगतान करना चाहेंगे, या हम किसी और दिन आएँ? अगर हाँ, तो किस दिन और समय?',
        hinglish: 'Delivery ke time cash ready nahi tha. Kya aap online pay karna chahenge, ya hum kisi aur din aayein? Agar haan, toh kis din aur time?',
        ta: 'டெலிவரி நேரத்தில் பணம் தயாராக இல்லை. ஆன்லைனில் செலுத்த விரும்புகிறீர்களா, அல்லது வேறொரு நாள் வரட்டுமா? அப்படியானால் எந்த நாள், எந்த நேரம்?' });
      case 'CUSTOMER_REFUSED': return pick(l, {
        en: 'The courier told us the parcel was not accepted. Do you still want it? If yes, tell us a day and time. If not, we will send it back.',
        hi: 'कूरियर ने बताया कि पार्सल नहीं लिया गया। क्या आपको यह अब भी चाहिए? अगर हाँ, तो दिन और समय बताएँ। अगर नहीं, तो हम इसे वापस भेज देंगे।',
        hinglish: 'Courier ne bataya ki parcel nahi liya gaya. Kya aapko yeh ab bhi chahiye? Agar haan, toh din aur time bataiye. Agar nahi, toh hum ise wapas bhej denge.',
        ta: 'பார்சல் ஏற்கப்படவில்லை என்று கூரியர் தெரிவித்தார். உங்களுக்கு இது இன்னும் வேண்டுமா? வேண்டும் என்றால் நாளும் நேரமும் சொல்லுங்கள். வேண்டாம் என்றால் திருப்பி அனுப்புவோம்.' });
      case 'FUTURE_DELIVERY_REQUESTED': return pick(l, {
        en: 'You asked us to deliver later. Which day in the next 3 days (not Sunday) suits you: morning, afternoon or evening?',
        hi: 'आपने बाद में डिलीवरी के लिए कहा था। अगले 3 दिनों में (रविवार छोड़कर) कौन सा दिन ठीक रहेगा: सुबह, दोपहर या शाम?',
        hinglish: 'Aapne baad mein delivery ke liye kaha tha. Agle 3 din mein (Sunday chhodkar) kaunsa din theek rahega: subah, dopahar ya shaam?',
        ta: 'பிறகு டெலிவரி செய்யச் சொன்னீர்கள். அடுத்த 3 நாட்களில் (ஞாயிறு தவிர) எந்த நாள் வசதி: காலை, மதியம் அல்லது மாலை?' });
      default: return pick(l, {
        en: 'We tried to deliver but could not reach you. Do you still want it? If yes, which day and time suit you: morning, afternoon or evening?',
        hi: 'हमने डिलीवरी की कोशिश की, पर आपसे संपर्क नहीं हो पाया। क्या आपको यह अब भी चाहिए? अगर हाँ, तो कौन सा दिन और समय ठीक रहेगा: सुबह, दोपहर या शाम?',
        hinglish: 'Humne delivery ki koshish ki, par aapse contact nahi ho paya. Kya aapko yeh ab bhi chahiye? Agar haan, toh kaunsa din aur time theek rahega: subah, dopahar ya shaam?',
        ta: 'டெலிவரி செய்ய முயன்றோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. உங்களுக்கு இது இன்னும் வேண்டுமா? வேண்டும் என்றால் எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?' });
    }
  },
  askDay: (l: Lang) => pick(l, {
    en: 'Which day should we come? We deliver within the next 3 days, except Sunday.', hi: 'हम किस दिन आएँ? हम अगले 3 दिनों में डिलीवरी कर सकते हैं, रविवार छोड़कर।',
    hinglish: 'Hum kis din aayein? Agle 3 din mein delivery ho sakti hai, Sunday chhodkar.', ta: 'எந்த நாள் வரலாம்? அடுத்த 3 நாட்களுக்குள் டெலிவரி செய்யலாம், ஞாயிறு தவிர.' }),
  askSlot: (l: Lang, day: string) => pick(l, {
    en: `What time on ${dayText(l, day)}: morning, afternoon or evening?`, hi: `${dayText(l, day)} को किस समय: सुबह, दोपहर या शाम?`,
    hinglish: `${dayText(l, day)} ko kis time: subah, dopahar ya shaam?`, ta: `${dayText(l, day)} எந்த நேரம்: காலை, மதியம் அல்லது மாலை?` }),
  askHouse: (l: Lang) => pick(l, {
    en: 'Please send the house or flat number and street.', hi: 'कृपया मकान या फ्लैट नंबर और गली/सड़क का नाम भेजें।', hinglish: 'Please ghar ya flat number aur gali/road ka naam bhejein.', ta: 'வீட்டு அல்லது பிளாட் எண்ணையும் தெருவின் பெயரையும் அனுப்பவும்.' }),
  askPincode: (l: Lang) => pick(l, { en: 'What is the 6-digit pincode?', hi: '6 अंकों का पिनकोड क्या है?', hinglish: '6 digit pincode kya hai?', ta: '6 இலக்க பின்கோடு என்ன?' }),
  askLandmark: (l: Lang) => pick(l, {
    en: 'Is there a landmark nearby? If there is none, reply NO.', hi: 'पास में कोई लैंडमार्क है? अगर नहीं है, तो "नहीं" लिखें।', hinglish: 'Paas mein koi landmark hai? Agar nahi hai, toh "nahi" likhein.', ta: 'அருகில் ஏதாவது அடையாளம் உள்ளதா? இல்லையென்றால் "இல்லை" என அனுப்பவும்.' }),
  badPincode: (l: Lang, p: string) => pick(l, {
    en: `${p} is not a valid pincode. Please send the correct 6-digit pincode.`, hi: `${p} सही पिनकोड नहीं है। कृपया 6 अंकों का सही पिनकोड भेजें।`,
    hinglish: `${p} sahi pincode nahi hai. Please 6 digit ka sahi pincode bhejein.`, ta: `${p} சரியான பின்கோடு அல்ல. சரியான 6 இலக்க பின்கோடை அனுப்பவும்.` }),
  notServed: (l: Lang, p: string) => pick(l, {
    en: `Sorry, we do not deliver to pincode ${p}. Please check it, or send another address where we can deliver.`, hi: `माफ़ कीजिए, हम पिनकोड ${p} पर डिलीवरी नहीं करते। कृपया इसे जाँच लें, या कोई और पता भेजें।`,
    hinglish: `Sorry, hum pincode ${p} par delivery nahi karte. Please check karein, ya koi aur address bhejein.`, ta: `மன்னிக்கவும், ${p} பின்கோடுக்கு நாங்கள் டெலிவரி செய்வதில்லை. சரிபார்க்கவும், அல்லது வேறு முகவரியை அனுப்பவும்.` }),
  badDay: (l: Lang, why: DayProblem, suggest: string) => {
    const reason = {
      past: { en: 'That day has already passed.', hi: 'वह दिन बीत चुका है।', hinglish: 'Woh din nikal chuka hai.', ta: 'அந்த நாள் கடந்துவிட்டது.' },
      too_far: { en: 'We can only book up to 3 days ahead.', hi: 'हम केवल अगले 3 दिनों तक बुक कर सकते हैं।', hinglish: 'Hum sirf agle 3 din tak book kar sakte hain.', ta: 'அடுத்த 3 நாட்களுக்குள் மட்டுமே பதிவு செய்ய முடியும்.' },
      sunday: { en: 'We do not deliver on Sundays.', hi: 'हम रविवार को डिलीवरी नहीं करते।', hinglish: 'Hum Sunday ko delivery nahi karte.', ta: 'ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.' },
      slot_over: { en: 'It is too late to book that time today.', hi: 'आज उस समय की बुकिंग अब नहीं हो सकती।', hinglish: 'Aaj us time ki booking ab nahi ho sakti.', ta: 'இன்று அந்த நேரத்திற்கு இனி பதிவு செய்ய முடியாது.' },
    }[why][l];
    const d = dayText(l, suggest);
    return `${reason} ${pick(l, { en: `Does ${d} work for you?`, hi: `क्या ${d} ठीक रहेगा?`, hinglish: `Kya ${d} theek rahega?`, ta: `${d} வசதியாக இருக்குமா?` })}`;
  },
  confirmFix(l: Lang, v: { day?: string; slot?: Slot; address?: string; prepaid?: boolean }) {
    const lines: string[] = [];
    if (v.address) lines.push(`${pick(l, { en: 'Address', hi: 'पता', hinglish: 'Address', ta: 'முகவரி' })}: ${v.address}`);
    if (v.prepaid) lines.push(pick(l, { en: 'Payment: online, instead of cash', hi: 'भुगतान: कैश की जगह ऑनलाइन', hinglish: 'Payment: cash ki jagah online', ta: 'கட்டணம்: பணத்திற்குப் பதிலாக ஆன்லைன்' }));
    if (v.day && v.slot) lines.push(`${pick(l, { en: 'Delivery', hi: 'डिलीवरी', hinglish: 'Delivery', ta: 'டெலிவரி' })}: ${when(l, v.day, v.slot)}`);
    return `${pick(l, { en: 'Please check:', hi: 'कृपया जाँच लें:', hinglish: 'Please check karein:', ta: 'சரிபார்க்கவும்:' })}\n${lines.map((x) => `• ${x}`).join('\n')}\n${pick(l, {
      en: 'Is this correct? Reply YES to confirm.', hi: 'क्या यह सही है? पक्का करने के लिए "हाँ" लिखें।', hinglish: 'Kya yeh sahi hai? Confirm karne ke liye "haan" likhein.', ta: 'இது சரியா? உறுதி செய்ய "ஆம்" என அனுப்பவும்.' })}`;
  },
  confirmRto: (l: Lang) => pick(l, {
    en: 'Understood. Shall I cancel the delivery and send the parcel back? Reply YES to return it. If someone at home ordered it and you want it, tell me a day instead.',
    hi: 'ठीक है। क्या मैं डिलीवरी रद्द करके पार्सल वापस भेज दूँ? वापस भेजने के लिए "हाँ" लिखें। अगर घर में किसी ने मँगवाया है और आपको चाहिए, तो दिन बता दें।',
    hinglish: 'Theek hai. Kya main delivery cancel karke parcel wapas bhej doon? Wapas bhejne ke liye "haan" likhein. Agar ghar mein kisi ne mangwaya hai aur aapko chahiye, toh din bata dein.',
    ta: 'சரி. டெலிவரியை ரத்து செய்து பார்சலைத் திருப்பி அனுப்பட்டுமா? திருப்பி அனுப்ப "ஆம்" என அனுப்பவும். வீட்டில் யாராவது ஆர்டர் செய்திருந்து உங்களுக்கு வேண்டும் என்றால், ஒரு நாளைச் சொல்லுங்கள்.' }),
  booked: (l: Lang, day: string, slot: Slot) => pick(l, {
    en: `Done. Your delivery is booked for ${when(l, day, slot)}. Please keep your phone on.`, hi: `हो गया। आपकी डिलीवरी ${when(l, day, slot)} के लिए बुक है। कृपया फ़ोन चालू रखें।`,
    hinglish: `Ho gaya. Aapki delivery ${when(l, day, slot)} ke liye book hai. Please phone on rakhein.`, ta: `முடிந்தது. உங்கள் டெலிவரி ${when(l, day, slot)} பதிவு செய்யப்பட்டது. தொலைபேசியை ஆனில் வைத்திருக்கவும்.` }),
  addressSaved: (l: Lang) => pick(l, { en: 'Your address is updated.', hi: 'आपका पता अपडेट हो गया है।', hinglish: 'Aapka address update ho gaya hai.', ta: 'உங்கள் முகவரி புதுப்பிக்கப்பட்டது.' }),
  prepaidSaved: (l: Lang, link?: string | null) => `${pick(l, {
    en: 'Your order is switched to online payment. Please pay before the delivery.', hi: 'आपका ऑर्डर ऑनलाइन भुगतान पर बदल दिया गया है। कृपया डिलीवरी से पहले भुगतान करें।',
    hinglish: 'Aapka order online payment par badal diya gaya hai. Please delivery se pehle pay karein.', ta: 'உங்கள் ஆர்டர் ஆன்லைன் கட்டணத்திற்கு மாற்றப்பட்டது. டெலிவரிக்கு முன் செலுத்தவும்.' })}${link ? `\n${link}` : ''}`,
  returned: (l: Lang) => pick(l, {
    en: 'Done. The delivery is cancelled and the parcel will go back to the seller. You do not need to do anything.', hi: 'हो गया। डिलीवरी रद्द कर दी गई है और पार्सल विक्रेता को वापस जाएगा। आपको कुछ करने की ज़रूरत नहीं है।',
    hinglish: 'Ho gaya. Delivery cancel kar di gayi hai aur parcel seller ko wapas jayega. Aapko kuch karne ki zaroorat nahi hai.', ta: 'முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டது, பார்சல் விற்பனையாளருக்குத் திரும்பும். நீங்கள் எதுவும் செய்ய வேண்டாம்.' }),
  delayed: (l: Lang) => pick(l, {
    en: 'I have noted this. Our system is slow right now, so I will message you once it is confirmed.', hi: 'मैंने यह नोट कर लिया है। हमारा सिस्टम अभी धीमा है, पक्का होते ही मैं आपको मैसेज करूँगा।',
    hinglish: 'Maine note kar liya hai. Hamara system abhi slow hai, confirm hote hi main aapko message karunga.', ta: 'இதைக் குறித்துக்கொண்டேன். எங்கள் சிஸ்டம் இப்போது மெதுவாக உள்ளது, உறுதியானதும் செய்தி அனுப்புகிறேன்.' }),
  whatToChange: (l: Lang) => pick(l, {
    en: 'No problem, nothing has been changed. What should I correct?', hi: 'कोई बात नहीं, कुछ भी बदला नहीं गया है। क्या ठीक करूँ?', hinglish: 'Koi baat nahi, kuch bhi change nahi hua hai. Kya theek karun?', ta: 'பரவாயில்லை, எதுவும் மாற்றப்படவில்லை. எதைத் திருத்த வேண்டும்?' }),
  noPromise: (l: Lang) => pick(l, {
    en: 'I cannot offer discounts or refunds. I can arrange a new delivery, or send the parcel back.', hi: 'मैं छूट या रिफंड नहीं दे सकता। मैं दोबारा डिलीवरी करवा सकता हूँ, या पार्सल वापस भेज सकता हूँ।',
    hinglish: 'Main discount ya refund nahi de sakta. Main dobara delivery karwa sakta hoon, ya parcel wapas bhej sakta hoon.', ta: 'என்னால் தள்ளுபடியோ பணத்தைத் திரும்பவோ தர முடியாது. மீண்டும் டெலிவரி ஏற்பாடு செய்யலாம், அல்லது பார்சலைத் திருப்பி அனுப்பலாம்.' }),
  redirect: (l: Lang) => pick(l, {
    en: 'I can only help with this delivery.', hi: 'मैं केवल इस डिलीवरी में मदद कर सकता हूँ।', hinglish: 'Main sirf is delivery mein help kar sakta hoon.', ta: 'இந்த டெலிவரிக்கு மட்டுமே என்னால் உதவ முடியும்.' }),
  notUnderstood: (l: Lang) => pick(l, { en: 'Sorry, I did not understand that.', hi: 'माफ़ कीजिए, मैं समझ नहीं पाया।', hinglish: 'Sorry, main samajh nahi paya.', ta: 'மன்னிக்கவும், எனக்குப் புரியவில்லை.' }),
  politeClose: (l: Lang) => pick(l, {
    en: 'I am sorry for the trouble. I will not bother you further here. If you need help with this order, our support team is available; just reply "agent".', hi: 'असुविधा के लिए खेद है। मैं आपको यहाँ और परेशान नहीं करूँगा। इस ऑर्डर में मदद चाहिए, तो "agent" लिखें, हमारी टीम आपसे बात करेगी।',
    hinglish: 'Pareshani ke liye sorry. Main aapko yahan aur disturb nahi karunga. Is order mein help chahiye toh "agent" likhein, hamari team aapse baat karegi.', ta: 'சிரமத்திற்கு வருந்துகிறோம். இனி இங்கே தொந்தரவு செய்ய மாட்டேன். இந்த ஆர்டருக்கு உதவி வேண்டுமானால் "agent" என அனுப்பவும், எங்கள் குழு பேசும்.' }),
  optedOut: (l: Lang) => pick(l, {
    en: 'You are opted out. We will not message you again.', hi: 'आपके मैसेज बंद कर दिए गए हैं। हम आपको दोबारा मैसेज नहीं करेंगे।', hinglish: 'Aapke messages band kar diye gaye hain. Hum aapko dobara message nahi karenge.', ta: 'உங்களுக்கான செய்திகள் நிறுத்தப்பட்டன. இனி செய்தி அனுப்ப மாட்டோம்.' }),
  handover: (l: Lang) => pick(l, {
    en: 'I am passing this to our support team. A person will reply to you here.', hi: 'मैं यह हमारी सपोर्ट टीम को दे रहा हूँ। हमारी टीम से कोई आपको यहीं जवाब देगा।', hinglish: 'Main yeh hamari support team ko de raha hoon. Team se koi aapko yahin reply karega.', ta: 'இதை எங்கள் உதவிக் குழுவிடம் ஒப்படைக்கிறேன். ஒருவர் இங்கேயே பதிலளிப்பார்.' }),
  alreadyBooked: (l: Lang, day: string, slot: Slot) => `${pick(l, {
    en: `Your delivery is already booked for ${when(l, day, slot)}, so I cannot book a second one myself.`, hi: `आपकी डिलीवरी पहले से ${when(l, day, slot)} के लिए बुक है, इसलिए मैं खुद दूसरी बुकिंग नहीं कर सकता।`,
    hinglish: `Aapki delivery pehle se ${when(l, day, slot)} ke liye book hai, isliye main khud doosri booking nahi kar sakta.`, ta: `உங்கள் டெலிவரி ஏற்கனவே ${when(l, day, slot)} பதிவாகியுள்ளது, எனவே நானே இரண்டாவது பதிவு செய்ய முடியாது.` })} ${say.handover(l)}`,
  allSet: (l: Lang) => pick(l, { en: 'You are all set. Thank you!', hi: 'सब हो गया है। धन्यवाद!', hinglish: 'Sab ho gaya hai. Dhanyavaad!', ta: 'எல்லாம் தயார். நன்றி!' }),
  reminder: (l: Lang) => pick(l, { en: 'A quick reminder about your parcel.', hi: 'आपके पार्सल के बारे में एक रिमाइंडर।', hinglish: 'Aapke parcel ke baare mein ek reminder.', ta: 'உங்கள் பார்சல் பற்றிய ஒரு நினைவூட்டல்.' }),
  faq(l: Lang, k: 'who' | 'what' | 'amount' | 'when', v: { brand: string; item: string; amount: number; awb: string; booked?: { day: string; slot: Slot } }) {
    if (k === 'who') return pick(l, {
      en: `I am Dellivery's automated assistant for your ${v.brand} parcel, tracking number ${v.awb}. I will never ask for an OTP or card details.`, hi: `मैं आपके ${v.brand} पार्सल (ट्रैकिंग नंबर ${v.awb}) के लिए डेलिवरी (Dellivery) का ऑटोमेटेड असिस्टेंट हूँ। मैं कभी OTP या कार्ड की जानकारी नहीं माँगूँगा।`,
      hinglish: `Main aapke ${v.brand} parcel (tracking number ${v.awb}) ke liye Dellivery ka automated assistant hoon. Main kabhi OTP ya card details nahi maangunga.`, ta: `உங்கள் ${v.brand} பார்சலுக்கான (டிராக்கிங் எண் ${v.awb}) டெல்லிவரி (Dellivery) தானியங்கி உதவியாளர் நான். OTP அல்லது கார்டு விவரங்களை ஒருபோதும் கேட்க மாட்டேன்.` });
    if (k === 'when' && v.booked) return pick(l, { en: `It is booked for ${when(l, v.booked.day, v.booked.slot)}.`, hi: `यह ${when(l, v.booked.day, v.booked.slot)} के लिए बुक है।`, hinglish: `Yeh ${when(l, v.booked.day, v.booked.slot)} ke liye book hai.`, ta: `${when(l, v.booked.day, v.booked.slot)} பதிவாகியுள்ளது.` });
    if (k === 'when') return pick(l, { en: 'It will come on the day you choose.', hi: 'यह आपके चुने हुए दिन आएगा।', hinglish: 'Yeh aapke chune hue din aayega.', ta: 'நீங்கள் தேர்ந்தெடுக்கும் நாளில் வரும்.' });
    return pick(l, { en: `It is your ${v.brand} order: ${v.item}, ₹${v.amount}.`, hi: `यह आपका ${v.brand} ऑर्डर है: ${v.item}, ₹${v.amount}।`, hinglish: `Yeh aapka ${v.brand} order hai: ${v.item}, ₹${v.amount}.`, ta: `இது உங்கள் ${v.brand} ஆர்டர்: ${v.item}, ₹${v.amount}.` });
  },
};
