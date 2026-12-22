/**
 * Offline understanding of a customer message in English, Hinglish, Hindi and Tamil.
 * Used for three things: the safety-critical words (STOP), address parsing (addresses
 * must not reach a third-party LLM), and as the fallback when the LLM is off or down.
 * JS \b does not work next to Indic letters, so those words are matched without it.
 */
import type { Lang } from './config.ts';
import { addDays, today, weekday, type Slot } from './time.ts';

export interface Address { line1?: string; landmark?: string; pincode?: string; badPincode?: string }
export interface Understanding {
  lang?: Lang;
  stop?: boolean; abuse?: boolean; yes?: boolean; no?: boolean;
  day?: string; slot?: Slot; anySlot?: boolean;
  address?: Address; addressOk?: boolean;
  prepaid?: boolean; alreadyPaid?: boolean; rto?: boolean; wantsIt?: boolean;
  discount?: boolean; offtopic?: boolean; human?: boolean; delivered?: boolean;
  faq?: 'who' | 'what' | 'amount' | 'when';
}

const CITIES = /^(hyderabad|delhi|new delhi|bengaluru|bangalore|pune|lucknow|patna|mumbai|chennai|coimbatore|jaipur|india)$/i;

export function normalize(raw: string): string {
  return raw.normalize('NFC')
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966))
    .replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0xbe6))
    .replace(/[’‘`]/g, "'").replace(/[\u200b-\u200d]/g, '').replace(/[ \t]+/g, ' ').trim();
}

// ---- language -------------------------------------------------------------
const HINGLISH = /\b(haa?n|haanji|nahi+n?|nai|mat|hai|hain|tha|thi|kal|parso+n?|aaj|bhej\w*|kar[ouna]*|karo|kijiye|mera|meri|mujhe|main|mein|aap|tum|kya|kyun?|kab|kahan?|kaun|chahiye|paise|ghar|pata|paas|subah|shaam|sham|dopahar|raat|baad|wapas|theek|thik|sahi|galat|bhai\w*|accha|acha|abhi|dena|do|dedo|lunga|loonga|lenge|batao|bekaa?r|pagal|baje|ji|ke|ka|ki|ko|se|aur|bilkul|kripya|yaar)\b/gi;
const TANGLISH = /\b(naalai|nalai|naalaikku|kaalai|maalai|madhiyam|mathiyam|venum|vendam|venam|illai|illa|aama|aamaa|sari|seri|anuppu\w*|vaanga|varunga|irukk?\w*|enna|epp?o|marunaal|panna\w*|pannunga|inniki|innaikku)\b/gi;

export function detectLang(raw: string): Lang | undefined {
  if (/[\u0B80-\u0BFF]/.test(raw)) return 'ta';
  if (/[\u0900-\u097F]/.test(raw)) return 'hi';
  const words = raw.match(/[a-z']+/gi) ?? [];
  const ta = raw.match(TANGLISH)?.length ?? 0, hing = raw.match(HINGLISH)?.length ?? 0;
  if (ta && ta >= hing) return 'ta';
  // "do" is Hindi for "give" but also English ("I do not want it").
  const englishDo = /\b(i|we|you|to|can|please) do\b|\bdo (not|you|i|we|it|this|that)\b/i.test(raw);
  if (hing > (englishDo ? 1 : 0)) return 'hinglish';
  if (words.length >= 2 && !/^(ok|okay|stop|hi|hello|upi)$/i.test(words.join(' '))) return 'en';
  return undefined;
}

// ---- opt-out --------------------------------------------------------------
export function isStop(raw: string): boolean {
  const t = normalize(raw).toLowerCase();
  if (/^(ok |okay |please |pls |plz |just |no |bas |abe |bhai )*(stop|unsubscribe|opt[ -]?out|स्टॉप|ஸ்டாப்)( please| pls| it| this| now| karo| kar ?do| kijiye| करो| कर दो)?[\s.!।,]*$/.test(t)) return true;
  if (/^(stop|unsubscribe|opt[ -]?out)[.!,\n]/.test(t)) return true;
  return /\bstop (the |these |all |your |sending |me )*(messag|msg|sms|text|contact|whatsapp|chat|spam|bother|sending|bhej)/.test(t)
    || /\b(don'?t|do not|never|dont) (ever )?(message|msg|text|contact|whatsapp|send me (any |more )*(message|msg|text)s?)/.test(t)
    || /\b(message|messages|msg|msgs|sms)( \w+)? (mat|band|bandh|na) ?(kar|bhej|kij|karna)/.test(t)
    || /\b(mat bhejo|bhejna band|bhejna bandh)\b.*\b(message|msg)|\b(message|msg)s? (bhejna )?(band|bandh|mat)\b/.test(t)
    || /\b(unsubscribe|opt me out|remove my number|mera number hata|(take|remove) me (off|from) (this|the|your) list)/.test(t)
    || /\b(don'?t|do not|dont) want (any |more |these |your )+(message|msg|text|sms)/.test(t)
    || /(मैसेज|मेसेज|संदेश|मेसज)[^.।]{0,14}(मत|बंद|ना भेज|न भेज)|(मत भेजो|भेजना बंद)[^.।]*(मैसेज|संदेश)/.test(t)
    || /(மெசேஜ்|மெசேஜ|செய்தி|தகவல்)[^.]{0,16}(அனுப்பாதீர்|அனுப்பாதே|அனுப்ப வேண்டாம்|நிறுத்து|வேண்டாம்)|^(நிறுத்து|நிறுத்துங்கள்|நிறுத்தவும்)[\s.!]*$/.test(t);
}

// ---- dates and slots ------------------------------------------------------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS: [RegExp, number][] = [
  [/\b(sunday|sun|ravivaa?r|itwaa?r)\b|रविवार|इतवार|ஞாயிறு|ஞாயிற்று/, 0], [/\b(monday|mon|somvaa?r|somwaa?r)\b|सोमवार|திங்கள்|திங்கட்/, 1],
  [/\b(tuesday|tues?|mangalvaa?r|mangalwaa?r)\b|मंगलवार|செவ்வாய்/, 2], [/\b(wednesday|wed|budhvaa?r|budhwaa?r)\b|बुधवार|புதன்/, 3],
  [/\b(thursday|thurs?|guruvaa?r|guruwaa?r|veervaa?r)\b|गुरुवार|गुरूवार|வியாழன்|வியாழக்/, 4], [/\b(friday|fri|shukravaa?r|shukrawaa?r)\b|शुक्रवार|வெள்ளி/, 5],
  [/\b(saturday|sat|shanivaa?r|shaniwaa?r)\b|शनिवार|சனி/, 6],
];
const NUM: Record<string, number> = { one: 1, ek: 1, two: 2, do: 2, three: 3, teen: 3, four: 4, char: 4, five: 5, paanch: 5, एक: 1, दो: 2, तीन: 3, चार: 4, இரண்டு: 2, மூன்று: 3 };

function parseDay(t: string): string | undefined {
  const at = (n: number) => addDays(today(), n);
  if (/day after (tomm?orr?ow|tmrw|tmr)|\bovermorrow\b|\bparso+n?\b|परसों|परसो|நாளை மறுநாள்|நாளைமறுநாள்|நாளை மறுதினம்|\b(naalai|nalai) maru\w*/.test(t)) return at(2);
  let m = t.match(/\b(\d|one|two|three|four|five|ek|do|teen|char|paanch)\s*(?:days?|din)\s*(?:later|baad|ke baad|mein|me)?\b/) ?? t.match(/(\d|एक|दो|तीन|चार)\s*दिन/) ?? t.match(/(\d|இரண்டு|மூன்று)\s*நா(?:ள்|ட்)/);
  if (m) return at(NUM[m[1]!] ?? Number(m[1]));
  if (/next week|agle hafte|अगले हफ्ते|अगले हफ़्ते|அடுத்த வாரம்|next month|agle mahine/.test(t)) return at(7);
  if (/\b(tomm?orr?ow|tmrw|tmr|tmrow|kal|naalai|nalai|naalaikku)\b|कल|நாளை/.test(t)) return at(1);
  m = t.match(/(?<![\d/])(\d{1,2})[/-](\d{1,2})(?:[/-]\d{2,4})?(?![\d/])/);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return onDate(Number(m[1]), Number(m[2]));
  m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:of )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/);
  if (m) return onDate(Number(m[1]), MONTHS.indexOf(m[2]!) + 1);
  m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s*(\d{1,2})\b/);
  if (m) return onDate(Number(m[2]), MONTHS.indexOf(m[1]!) + 1);
  m = t.match(/\b(\d{1,2})\s*(?:tarikh|tareekh)|\b(\d{1,2})(?:st|nd|rd|th)\b(?!\s*(?:cross|main|floor|street|block|lane|avenue|phase|stage|road))|(\d{1,2})\s*(?:तारीख|தேதி|ஆம் தேதி)/);
  if (m) return onDate(Number(m[1] ?? m[2] ?? m[3]));
  for (const [re, wd] of WEEKDAYS) if (re.test(t)) return at((wd - weekday(today()) + 7) % 7);
  if (/\b(today|aaj|tonight|inniki|innaikku)\b|आज|இன்று|இன்னைக்கு|இன்றே|\b(abhi|now) (aa|bhej|deliver)|deliver (it )?(right )?now/.test(t)) return at(0);
  return undefined;
}
function onDate(d: number, month?: number): string | undefined {
  if (d < 1 || d > 31) return undefined;
  for (let n = 0; n < 365; n++) {
    const day = addDays(today(), n);
    if (Number(day.slice(8)) === d && (!month || Number(day.slice(5, 7)) === month)) return day;
  }
  return undefined;
}

function parseSlot(t: string): { slot?: Slot; anySlot?: boolean } {
  let s = t.replace(/good (morning|afternoon|evening|night)/g, ' ')
    .replace(/\b(not|no)( in)?( the)? (morning|afternoon|evening)|\b(subah|shaa?m|dopahar)( ko| mein| me)? (nahi+n?|mat)\b|(सुबह|शाम|दोपहर)( को| में)? नहीं|(காலை|மாலை|மதியம்) (வேண்டாம்|இல்லை)/g, ' ');
  if (/\b(morning|subah|subha|kaalai|forenoon)\b|सुबह|காலை/.test(s)) return { slot: 'morning' };
  if (/\b(afternoon|after noon|dopahar|dopeher|dupahar|noon|lunch|madhiyam|mathiyam)\b|दोपहर|மதியம்|மதிய|பிற்பகல்/.test(s)) return { slot: 'afternoon' };
  if (/\b(evening|eve|shaam|sham|night|tonight|raat|maalai)\b|शाम|रात|மாலை|இரவு/.test(s)) return { slot: 'evening' };
  const m = s.match(/(?<!\d)(\d{1,2})(?:[:.]\d{2})?\s*(am|pm|a\.m|p\.m|baje|o'?clock|बजे|மணி)/) ?? s.match(/\b(?:after|before|by|around|at)\s+(\d{1,2})(?:[:.]\d{2})?()(?!\s*\w*\s*(?:cross|main|street|days?))\b/);
  if (m) {
    let h = Number(m[1]);
    if (/^p/.test(m[2] ?? '') && h < 12) h += 12;
    else if (!/^a/.test(m[2] ?? '') && h < 8) h += 12;
    if (/\bbefore\b|se pehle|से पहले/.test(s)) h -= 1;
    if (h <= 24) return { slot: h < 12 ? 'morning' : h < 16 ? 'afternoon' : 'evening' };
  }
  if (/any ?time|whenever|kabhi bhi|कभी भी|किसी भी समय|எப்போது வேண்டுமானாலும்|எப்ப வேணாலும்|full day|whole day|pura din|all day/.test(s)) return { anySlot: true };
  return {};
}

// ---- address --------------------------------------------------------------
const PLACE = /\b(flat|house|h\.? ?no|door|plot|apartments?|apts?|building|bldg|tower|block|floor|sector|street|st|road|rd|lane|gali|galli|cross|\d+(?:st|nd|rd|th)? main|main (?:road|rd)|nagar|colony|society|residency|enclave|vihar|extension|layout|phase|marg|chowk|mohalla|makaan|makan|ghar number|ghar no|bunglow|villa)\b|मकान|गली|सड़क|नगर|कॉलोनी|फ्लैट|फ़्लैट|தெரு|நகர்|வீட்டு எண்|சாலை|பிளாட்/i;
const PIN_WORD = /(?:pin ?-?code|pin|postal code|zip|पिनकोड|पिन कोड|पिन|பின்கோடு|பின் கோடு|அஞ்சல் குறியீடு)/i;

const PHONE = /(?:\+?91[\s-]?)?(?<!\d)[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;

/** Could this text hold a postal address? Errs towards yes: such text is never sent to the LLM. */
export function looksLikeAddress(raw: string): boolean {
  const t = normalize(raw).replace(PHONE, ' ');
  return PLACE.test(t) || PIN_WORD.test(t) || /(?<!\d)\d{3} ?\d{3}(?!\d)/.test(t) || /\blandmark\b|\bnear\b|\bopposite\b|ke (paas|pass|samne)|के (पास|सामने)|அருகில்|எதிரில்/i.test(t)
    || /[a-z]?[-/]?\d+[a-z]?\s*,\s*\S+/i.test(t);
}

export function parseAddress(raw: string, expecting: string | null): Address | undefined {
  let t = normalize(raw).replace(PHONE, ' ');
  const out: Address = {};
  const inAddress = expecting === 'address' || expecting === 'house' || expecting === 'landmark' || expecting === 'pincode';

  // Pincode: labelled number first, then any 6 digits, then a stand-alone number of the wrong length.
  const take = (re: RegExp) => { const m = t.match(re); if (m) t = t.replace(m[0], ' , '); return m; };
  let m = take(new RegExp(`${PIN_WORD.source}\\s*(?:number|no\\.?|is|hai|:|-|=|है)*\\s*(\\d[\\d ]{1,9}\\d)`, 'i'))
    ?? take(/(?<![\d-])([1-9]\d{2} ?\d{3})(?!\d)/);
  if (!m && (inAddress || looksLikeAddress(t))) m = take(/(?:^|[,\s])(\d{4,5}|\d{7,9})(?=\s*(?:[,.]|hai|है|$))/);
  if (m) {
    const digits = m[1]!.replace(/ /g, '');
    if (/^[1-9]\d{5}$/.test(digits)) out.pincode = digits; else out.badPincode = digits;
  }

  // Landmark: "landmark X", "near X", "X ke paas".
  const clean = (s: string) => s.replace(/^(?:and|the|is|hai|aur)\s+/i, '').replace(/\s+(?:and|aur|hai|है)$/i, '').trim();
  m = take(/(?:landmark|लैंडमार्क|லேண்ட்மார்க்)\s*(?:is|hai|:|-|है)?\s*([^,;.।\n]+)/i)
    ?? take(/(?:^|[,.\s])(?:near ?by|near to|near|opposite|opp\.?|behind|beside|next to|in front of)\s+([^,;.।\n]+)/i)
    ?? take(/(?:^|,|\.|।|\n)\s*([^,.।\n]+?)\s+(?:ke (?:paas|pass|samne|saamne|peeche|bagal)|के (?:पास|सामने|पीछे|बगल)|அருகில்|அருகே|எதிரில்|பக்கத்தில்)(?: (?:hai|mein|me|है|में))?/i);
  if (m) {
    let lm = clean(m[1]!);
    // No comma between the street and the landmark: keep the words after the last number.
    if (!/landmark/i.test(m[0]) && /\d/.test(lm)) {
      const words = lm.split(' ');
      const tail = words.slice(-2).join(' ');
      t += `, ${words.slice(0, -2).join(' ')}`;
      lm = tail;
    }
    // "koi landmark nahi hai" is an answer, not a landmark called "nahi".
    if (/^(nahi+n?|nai|no|none|nothing|not)\b|^(नहीं|இல்லை)/i.test(lm) || /\bno landmark/i.test(t + m[0])) lm = '';
    out.landmark = lm;
  }

  // What is left, minus the lead-in and any sentence that is about something else, is line 1.
  t = t.replace(/^.*?(?:full address|correct address|new address|right address|sahi (?:pata|address)|address|पता|முகவரி)\s*(?:is|hai|:|-|है)\s*(?!(?:wrong|galat|not|गलत|incomplete|missing)\b)/i, '')
    .replace(/^.*?(?:missing(?: tha| hai)?|wrong|galat(?: hai| tha)?|incorrect|incomplete|गलत(?: है| था)?|தவறு)\s*[.।:,!-]\s*/i, '')
    .replace(/^\s*(?:it is|it's|its|yeh hai|ye hai|यह है)\s+/i, '');
  const keep = t.split(/(?<=\S{4,}|[,\s])[.!?।]\s+|\n/).filter((s) => PLACE.test(s) || /\d/.test(s) || (inAddress && !parseDay(s.toLowerCase()) && !parseSlot(s.toLowerCase()).slot));
  const parts = keep.join(', ').split(',').map((s) => clean(s.replace(/[.।]+$/, '').replace(new RegExp(`\\b${PIN_WORD.source}\\b\\s*[:-]?\\s*$`, 'i'), '')))
    .filter((s) => s && !CITIES.test(s) && !/^(sorry|yes|haan|pin|and|aur|ok|please|hai|है|மன்னிக்கவும்|माफ़ कीजिए|माफ कीजिए|it is|deliver|the)$/i.test(s));
  let line = parts.join(', ');
  // "kal shaam bhej dijiye makaan 12, Gandhi Nagar": drop the request in front of the address.
  const timed = (s: string) => { // "12/4 MG Road" is a house number, not 12 April
    const x = s.toLowerCase().replace(/\b\d+\/\d+\s*(?=[a-z]|$)/, '');
    return Boolean(parseDay(x) || parseSlot(x).slot);
  };
  const at = line.search(PLACE);
  if (at > 0 && timed(line.slice(0, at))) line = line.slice(at);
  const other = timed(line);
  if (line && ((PLACE.test(line) && (inAddress || /\d/.test(line))) || (/\d/.test(line) && !other && (inAddress || out.pincode || out.badPincode || out.landmark)))) out.line1 = line;
  else if (line && !other && expecting === 'address' && (out.pincode || out.landmark) && line.length > 5 && !/\b(sorry|address|galat|wrong)\b/i.test(line)) out.line1 = line;
  else if (line && !other && expecting === 'landmark' && out.landmark === undefined && !out.pincode && !out.badPincode && !yesNo(line.toLowerCase()).yes && !yesNo(line.toLowerCase()).no) out.landmark = line;
  return Object.keys(out).length ? out : undefined;
}

// ---- yes / no -------------------------------------------------------------
function yesNo(t: string): { yes?: boolean; no?: boolean } {
  const s = t.replace(/\b(no (problem|issue|worries)|why not|kyun nahi|not bad)\b/g, ' ok ');
  const no = /^(no+|nope|nah|na|illa|illai)\b|\b(nahi+n?|nai|galat|wrong|incorrect|illai|not (correct|right|ok|okay|this|that|what))\b|नहीं|गलत|இல்லை|தவறு/.test(s);
  const yes = /\b(yes+|yeah|yep|yup|ya|ok|okay|okey|okk+|sure|correct|right|confirm(ed)?|fine|perfect|done|go ahead|please do|works|haa?n+|haa?nji|haa|ji|sahi|theek|thik|bilkul|zaroor|kar ?do|kar dijiye|aama+|seri|sari)\b|^(y|k|ha)$|हाँ|हां|जी|सही|ठीक|बिल्कुल|कर दो|कर दीजिए|ஆம்|ஆமா|சரி|👍|✅/.test(s);
  return no ? { no: true } : yes ? { yes: true } : {};
}

// ---- everything -----------------------------------------------------------
export function understandRules(raw: string, expecting: string | null = null): Understanding {
  const text = normalize(raw), t = text.toLowerCase();
  const u: Understanding = { lang: detectLang(text) };
  if (isStop(raw)) return { ...u, stop: true };

  const discount = /\b(discounts?|refunds?|cash ?back|coupon|offer|free delivery|compensation|\d+ ?% ?(off)?|(price|paisa|paise|daam|rate|amount) (kam|thoda kam|less)|kam kar|less price|reduce the (price|amount))\b|छूट|डिस्काउंट|रिफंड|रिफ़ंड|पैसे (वापस|कम)|दाम कम|தள்ளுபடி|டிஸ்கவுண்ட்|ரீஃபண்ட்|பணத்தை? திரு|விலை(யை)? குறை|paise (wapas|kam)/.test(t);
  if (discount) u.discount = true;

  u.abuse = /\b(idiots?|useless|stupid|dumb|moron|bekaa?r|bakwaa?s|pagal|go to hell|f+u+c*k\w*|shit|bastards?|bloody|asshole|chut\w+|madar\w+|bhos\w+|gandu|gadh[ae]|kutt[ae]|haraa?mi|saa?le|worst (company|service)|dimaa?g (mat|kha)\w*|pareshaa?n mat|leave me alone|get lost|wast(e|ing) my time|baar baar (message|msg|call))\b|बेकार|पागल|परेशान मत|बकवास|कुत्ते|हरामी|साले|दिमाग मत|பயனற்ற|தொல்லை|முட்டாள்|கேவல|லூசு/.test(t) || undefined;
  u.offtopic = /\b(cricket|match|score|ipl|movie|film|song|weather|joke|news|election|recipe|capital of|good phone|phone batao|recommend|poem|homework|stock|bitcoin|love you|girlfriend)\b|मैच|क्रिकेट|मौसम|फिल्म|चुटकुला|மேட்ச்|கிரிக்கெட்|வானிலை|படம்|ஜோக்/.test(t) || undefined;
  u.human = /\b(human|real person|agent|representative|customer ?care|supervisor|manager|executive|call me|call karo|call kijiye|phone karo|(talk|speak) to (someone|a person|somebody|you)|kisi se baat|insaan|baat karni|baat karao)\b|किसी से बात|इंसान|कॉल कर|फोन कर|फ़ोन कर|பேச வேண்டும்|பேசணும்|மனிதர்|கால் பண்ணு/.test(t) || undefined;
  u.delivered = /\b(already (received|delivered|got)|(received|got) (it|the (order|parcel|package)) already|have received|i received|(order|parcel|saman|delivery)? ?mil (gaya|chuka|gayi)|deliver ho (gaya|chuka))\b|मिल (गया|चुका|गई)|கிடைத்துவிட்டது|வந்துவிட்டது/.test(t) || undefined;
  u.alreadyPaid = /\b(already paid|have paid|i paid|paid (already|online)|payment (is )?done|paid it|(payment|pay) kar (diya|chuka|di))\b|भुगतान कर (दिया|चुका)|पेमेंट कर (दिया|चुका)|பணம் (செலுத்திவிட்டேன்|கட்டிவிட்டேன்)/.test(t) || undefined;

  const orderedOnline = /order(ed)? online|online order/.test(t);
  if (!u.alreadyPaid && !/\b(not|no|nahi) (online|upi)|(online|upi) (se )?nahi|cash (hi|only)|only cash|ऑनलाइन नहीं/.test(t)
    && (/\b(upi|gpay|google ?pay|phone ?pe|paytm|bhim|prepaid|payment link|pay ?link|link bhej\w*|pay (now|online|by|via|with|through)|(debit|credit) card|net ?banking|qr( code)?)\b|यूपीआई|पेमेंट लिंक|ஆன்லைன|யுபிஐ|பேமெண்ட்|ஜிபே/.test(t) || (/\bonline\b/.test(t) && !orderedOnline) || /ऑनलाइन/.test(t))) u.prepaid = true;

  const dontCancel = /\b(don'?t|do not|not|never|dont) (want to )?cancel|cancel (mat|nahi|na) |रद्द (मत|नहीं)|कैंसिल (मत|नहीं)|ரத்து செய்ய(ாதீர்| வேண்டாம்)/.test(t);
  const strongRto = !dontCancel && /\b(cancel\w*|never ordered|(did ?n'?t|did not|have ?n'?t|haven'?t|have not|not) (place|order)\w*|not my order|wrong person|order (hi |to |toh )?(nahi+n?|nai) (kiya|ki|kia|diya)|nahi+n? (mangwaya|mangaya|order)|return (it|this|the|kar|karo|to)|(send|take) (it |this )?back|wapas (le|kar|bhej)\w*|refuse|not interested|stop (the |my )?(order|delivery|parcel))\b|ऑर्डर नहीं|ऑर्डर ही नहीं|रद्द|कैंसिल|वापस (ले|कर|भेज)|नहीं मंगवाया|नहीं मँगवाया|ஆர்டர் (செய்யவில்லை|பண்ணல|பண்ணவில்லை)|ரத்து|திருப்பி|கேன்சல்/.test(t);
  const weakRto = !dontCancel && /\b(don'?t|do not|dont|no longer|didn'?t|not) (want|need|require)|(nahi+n?|nai) (chahiye|chaiye|chahie|lena|lenge|lunga|loonga|lungi)|vendam|venam\b|नहीं (चाहिए|लेना|लूँगा|लूंगा|लेंगे)|வேண்டாம்|வேணாம்/.test(t);

  // "kal ghar pe nahi tha" is yesterday, and "not tomorrow" is not a request for tomorrow.
  const future = t.replace(/(\bkal\b|कल)[^,.;।]*?(\b(tha|thi)\b|था|थी)/g, ' ')
    .replace(/\b(not|can'?t|cannot)( be home| do| available)? (today|tomorrow)|(today|tomorrow) (is )?(not|no|won'?t)( \w+)?|\b(kal|aaj|parso)( ko| toh?)? (nahi+n?|mat|nai)( \w+)?|(कल|आज|परसों) (नहीं|मत)( चाहिए)?|(நாளை|இன்று) (வேண்டாம்|முடியாது|இல்லை)/g, ' ');
  u.day = parseDay(future);
  Object.assign(u, parseSlot(future));
  if (u.offtopic && !/\b(deliver|bhej|come|aa ja|send|parcel|order)/.test(t)) { u.day = undefined; u.slot = undefined; }

  if (strongRto && !(discount && /पैसे वापस|பணத்தை|paise wapas/.test(t) && !/\b(cancel|return)|रद्द/.test(t)) || (weakRto && !u.day)) u.rto = true;
  if (/\b(want it|i want|need it|chahiye|deliver|bhej ?(do|dijiye|dena)|send it|aa jao|venum)\b|चाहिए|भेज (दो|दीजिए)|வேண்டும்|அனுப்பு/.test(t) && !u.rto && !weakRto && !u.offtopic) u.wantsIt = true;
  // "haan bhej do" answers whatever we just asked, including "shall I send it back?".
  if (expecting === 'confirm' && !/\b(want|need|chahiye|venum)\b|चाहिए|வேண்டும்/.test(t)) u.wantsIt = undefined;

  u.addressOk = /address (toh? |bhi )?(is |hai )?(already )?(the )?(correct|right|fine|same|ok|sahi|theek)|same address|address wahi|sahi address hai|पता (तो )?(सही|वही|ठीक)|முகவரி (சரி|அதே)/.test(t) && !/not (correct|right)|sahi nahi|सही नहीं|சரியில்லை/.test(t) || undefined;
  if (!u.addressOk && !u.rto) u.address = parseAddress(raw, expecting);
  // "24 Dec" or "5 pm" must not become an address, and "Sector 12" must not become a date.
  if (u.address?.line1 && u.day && !/tomorrow|kal\b|parso|today|aaj|कल|परसों|आज|நாளை|இன்று|day/.test(future)) u.day = undefined;

  if (/\b(who (are|is) (you|this)|kaun (ho|hai|bol)|are you (a )?(bot|robot|human|real)|is (this|it) (a )?(bot|real|scam|fraud|fake|genuine)|fraud|scam)\b|कौन (हो|है|हैं|बोल)|யார் (நீங்கள்|இது)|நீங்கள் யார்/.test(t)) u.faq = 'who';
  else if (/\b(how much|kitn[aei]|total amount|cod amount|what.{0,12}(amount|price))\b|कितन|எவ்வளவு/.test(t)) u.faq = 'amount';
  else if (/\b(which|what)( is| was)?( the| this| my)? (order|item|product|parcel|package)|kaun ?s[ai] (order|parcel|saman)|kya (order|parcel|saman)|what did i order\b|कौन सा|क्या (ऑर्डर|सामान)|என்ன (ஆர்டர்|பொருள்)|எந்த ஆர்டர்/.test(t)) u.faq = 'what';
  else if (!u.day && /\b(when (will|is|can)|where is|kab (tak|aa|mil|deliver)\w*|kaha+n? hai|status)\b|कब|कहाँ है|कहां है|எப்போது|எங்கே/.test(t)) u.faq = 'when';

  if (!u.discount || !u.wantsIt) Object.assign(u, yesNo(t));
  if (u.rto) u.yes = undefined;
  for (const k of Object.keys(u) as (keyof Understanding)[]) if (u[k] === undefined || u[k] === false) delete u[k];
  return u;
}

/** Did the customer say something we can act on? */
export const actionable = (u: Understanding) =>
  Boolean(u.day || u.slot || u.anySlot || u.address || u.prepaid || u.rto || u.addressOk);
