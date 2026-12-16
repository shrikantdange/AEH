import { INDIC_SPEAK_VECTORS } from './indic-vectors.js';

const U = (
  'शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस ' +
  'इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस ' +
  'इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ ' +
  'इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी अस्सी ' +
  'इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे'
).split(' ');

const MONTHS = 'जनवरी फ़रवरी मार्च अप्रैल मई जून जुलाई अगस्त सितंबर अक्टूबर नवंबर दिसंबर'.split(' ');

const ORDINAL_IRREGULAR = {
  1: ['पहला', 'पहली'],
  2: ['दूसरा', 'दूसरी'],
  3: ['तीसरा', 'तीसरी'],
  4: ['चौथा', 'चौथी'],
  6: ['छठा', 'छठी'],
};

const DEV_DIGIT_MAP = {
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
  '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
};

function devToAsciiDigits(str) {
  return str.replace(/[०-९]/g, (ch) => DEV_DIGIT_MAP[ch] ?? ch);
}

export function normalizeIndicText(text, { nukta = true } = {}) {
  let t = String(text ?? '').normalize('NFC');
  t = t.replace(/[\u200b\ufeff]/g, '');
  t = t.replace(/(?<=[\u0900-\u097F])\s*\|\|/g, ' ॥');
  t = t.replace(/(?<=[\u0900-\u097F])\s*\|/g, '।');
  if (nukta === false) {
    t = t.replace(/\u093c/g, '');
  }
  return t.replace(/[ \t]+/g, ' ').trim();
}

function words(num) {
  let n = Number(num);
  if (!Number.isInteger(n) || n < 0) return null;
  if (n < 100) return U[n];

  const out = [];
  for (const [val, name] of [
    [10_000_000, 'करोड़'],
    [100_000, 'लाख'],
    [1000, 'हज़ार'],
    [100, 'सौ'],
  ]) {
    const q = Math.floor(n / val);
    n %= val;
    if (q > 0) {
      out.push(`${val === 10_000_000 ? words(q) : U[q]} ${name}`);
    }
  }
  if (n > 0) out.push(U[n]);
  return out.join(' ');
}

function formatRupees(rawStr) {
  const s = devToAsciiDigits(rawStr)
    .replace(/₹|Rs\.?|रुपये|,/gi, '')
    .trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;

  const [rPart, pPart = ''] = s.split('.');
  const r = Number(rPart || 0);
  const p = pPart ? Number((pPart + '00').slice(0, 2)) : 0;

  if (r >= 1_000_000_000) return null; // Keep below 100 crore range for exact Indian words.
  const parts = [];
  if (r > 0) parts.push(`${words(r)} ${r === 1 ? 'रुपया' : 'रुपये'}`);
  if (p > 0) parts.push(`${U[p]} ${p === 1 ? 'पैसा' : 'पैसे'}`);
  return parts.length > 0 ? parts.join(' ') : 'शून्य रुपये';
}

function dayPeriod(h) {
  if (h >= 4 && h < 12) return 'सुबह';
  if (h >= 12 && h < 16) return 'दोपहर';
  if (h >= 16 && h < 20) return 'शाम';
  return 'रात';
}

function formatTime(rawStr) {
  const m = devToAsciiDigits(rawStr).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const mi = Number(m[2]);
  const ap = (m[3] || '').toUpperCase();

  if (mi > 59 || (ap ? h < 1 || h > 12 : h > 23)) return null;
  if (ap === 'PM' && h !== 12) h += 12;
  if (ap === 'AM' && h === 12) h = 0;

  const h12 = h % 12 || 12;
  const nxt = (h12 % 12) + 1;
  let core;
  if (mi === 0) core = `${U[h12]} बजे`;
  else if (mi === 15) core = `सवा ${U[h12]} बजे`;
  else if (mi === 30) core = h12 === 1 ? 'डेढ़ बजे' : h12 === 2 ? 'ढाई बजे' : `साढ़े ${U[h12]} बजे`;
  else if (mi === 45) core = `पौने ${U[nxt]} बजे`;
  else core = `${U[h12]} बजकर ${U[mi]} मिनट`;

  return `${dayPeriod(h)} के ${core}`;
}

function formatYear(rawStr) {
  const y = Number(devToAsciiDigits(rawStr).trim());
  if (!Number.isInteger(y) || y < 0 || y > 9999) return null;
  if (y >= 1100 && y <= 1999) {
    const century = Math.floor(y / 100);
    const rem = y % 100;
    return `${U[century]} सौ${rem ? ` ${U[rem]}` : ''}`;
  }
  return words(y);
}

function formatDate(rawStr, dateOrder = 'DMY') {
  const m = devToAsciiDigits(rawStr).trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const y = m[3];
  const d = dateOrder === 'MDY' ? b : a;
  const mon = dateOrder === 'MDY' ? a : b;
  if (mon < 1 || mon > 12 || d < 1 || d > 31) return null;
  const yearSpoken = formatYear(y);
  if (!yearSpoken) return null;
  return `${U[d]} ${MONTHS[mon - 1]} ${yearSpoken}`;
}

function formatPhone(rawStr) {
  const digits = devToAsciiDigits(rawStr).replace(/\D/g, '');
  if (!digits) return null;
  return [...digits].map((c) => U[Number(c)]).join(' ');
}

function formatOrdinal(rawStr, gender = 'm') {
  const n = Number(devToAsciiDigits(rawStr).trim());
  if (!Number.isInteger(n) || n < 1 || n > 9999999) return null;
  if (ORDINAL_IRREGULAR[n]) return ORDINAL_IRREGULAR[n][gender === 'f' ? 1 : 0];
  if (n === 100) return gender === 'f' ? 'सौवीं' : 'सौवाँ';
  return `${words(n)}${gender === 'f' ? 'वीं' : 'वाँ'}`;
}

function formatFlat(rawStr) {
  const n = Number(devToAsciiDigits(rawStr).trim());
  if (!Number.isInteger(n) || n < 0 || n > 999999) return null;
  if (n >= 1100 && n <= 9999 && n % 1000 >= 100 && Math.floor(n / 100) % 10 !== 0) {
    const rem = n % 100;
    return `${U[Math.floor(n / 100)]} सौ${rem ? ` ${U[rem]}` : ''}`;
  }
  return words(n);
}

const INLINE_TOKEN_RE =
  /(?:₹|Rs\.?\s*)\s*[0-9०-९,]+(?:\.[0-9०-९]{1,2})?|\b[0-9०-९]{1,2}[/.-][0-9०-९]{1,2}[/.-][0-9०-९]{4}\b|\b[0-9०-९]{1,2}:[0-9०-९]{2}(?:\s*(?:AM|PM))?\b|\+[0-9०-९][0-9०-९\s-]{6,}|[0-9०-९]+/gi;

function speakAutoToken(src, dateOrder) {
  const ascii = devToAsciiDigits(src);
  if (/^(?:₹|Rs\.?)/i.test(ascii)) {
    const out = formatRupees(ascii);
    return out ? { spoken: out, kind: 'amount' } : null;
  }
  if (/^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/.test(ascii)) {
    const out = formatDate(ascii, dateOrder);
    return out ? { spoken: out, kind: 'date' } : null;
  }
  if (/^\d{1,2}:\d{2}(?:\s*(?:AM|PM))?$/i.test(ascii)) {
    const out = formatTime(ascii);
    return out ? { spoken: out, kind: 'time' } : null;
  }
  if (/^\+/.test(ascii) || ascii.replace(/\D/g, '').length > 7) {
    const out = formatPhone(ascii);
    return out ? { spoken: out, kind: 'phone' } : null;
  }
  if (/^\d+$/.test(ascii)) {
    const n = Number(ascii);
    if (n <= 99_99_99_999) {
      return { spoken: words(n), kind: 'number' };
    }
  }
  return null;
}

/**
 * Pure-offline Hindi TTS & caption normalizer.
 */
export function indicSpeak({ text, hint = 'auto', gender = 'm', nukta = true, dateOrder = 'DMY' } = {}) {
  const raw = typeof text === 'string' ? text : '';
  const normalized = normalizeIndicText(raw, { nukta });

  if (hint === 'normalize') {
    const spoken = nukta === false ? normalizeIndicText(raw, { nukta: false }) : normalized;
    return {
      spoken,
      normalized,
      tokens: [{ src: raw, spoken, kind: 'normalize', span: [0, raw.length] }],
    };
  }

  const formatWithNukta = (str) => (nukta === false ? str.replace(/\u093c/g, '') : str);

  if (hint !== 'auto') {
    let out = null;
    if (hint === 'amount') out = formatRupees(normalized);
    else if (hint === 'year') out = formatYear(normalized);
    else if (hint === 'date') out = formatDate(normalized, dateOrder);
    else if (hint === 'time') out = formatTime(normalized);
    else if (hint === 'phone') out = formatPhone(normalized);
    else if (hint === 'ordinal') out = formatOrdinal(normalized, gender);
    else if (hint === 'flat') out = formatFlat(normalized);

    if (out !== null) {
      const spoken = formatWithNukta(out);
      return {
        spoken,
        normalized,
        tokens: [{ src: normalized, spoken, kind: hint, span: [0, normalized.length] }],
      };
    }
    return {
      spoken: normalized,
      normalized,
      tokens: [{ src: normalized, spoken: normalized, kind: 'unparsed', span: [0, normalized.length] }],
    };
  }

  const tokens = [];
  let cursor = 0;
  let result = '';
  INLINE_TOKEN_RE.lastIndex = 0;

  let match;
  while ((match = INLINE_TOKEN_RE.exec(normalized)) !== null) {
    const start = match.index;
    const src = match[0];
    if (start > cursor) {
      result += normalized.slice(cursor, start);
    }
    const converted = speakAutoToken(src, dateOrder);
    if (converted) {
      const spoken = formatWithNukta(converted.spoken);
      result += spoken;
      tokens.push({ src, spoken, kind: converted.kind, span: [start, start + src.length] });
    } else {
      result += src;
      tokens.push({ src, spoken: src, kind: 'unparsed', span: [start, start + src.length] });
    }
    cursor = start + src.length;
  }

  if (cursor < normalized.length) {
    result += normalized.slice(cursor);
  }

  const finalSpoken = formatWithNukta(result.replace(/[ \t]+/g, ' ').trim());
  return {
    spoken: finalSpoken,
    normalized,
    tokens,
  };
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Live stateless self-test running all 315 bundled Hindi vectors.
 */
export async function runIndicSelftest() {
  const start = performance.now();
  const categoryStats = {};
  const failures = [];

  for (const vec of INDIC_SPEAK_VECTORS) {
    const res = indicSpeak({
      text: vec.input,
      hint: vec.hint || 'auto',
      gender: vec.gender || 'm',
    });
    const accepted = Array.isArray(vec.accept) ? [vec.expected, ...vec.accept] : [vec.expected];
    const pass = accepted.includes(res.spoken);

    if (!categoryStats[vec.category]) categoryStats[vec.category] = { passed: 0, total: 0 };
    categoryStats[vec.category].total += 1;
    if (pass) {
      categoryStats[vec.category].passed += 1;
    } else {
      failures.push({ id: vec.id, expected: vec.expected, actual: res.spoken });
    }
  }

  const totalMs = Number((performance.now() - start).toFixed(3));
  const categories = Object.fromEntries(
    Object.entries(categoryStats).map(([k, v]) => [k, `${v.passed}/${v.total}`])
  );
  const testVectorsSha256 = await sha256Hex(JSON.stringify(INDIC_SPEAK_VECTORS));

  return {
    ok: failures.length === 0,
    tool: 'aeh_indic_speak',
    networkPolicy: 'pure-offline',
    testVectorsSha256,
    tests: {
      passed: INDIC_SPEAK_VECTORS.length - failures.length,
      failed: failures.length,
      total: INDIC_SPEAK_VECTORS.length,
      categories,
    },
    latencyMs: {
      total: totalMs,
      avgPerVector: Number((totalMs / INDIC_SPEAK_VECTORS.length).toFixed(4)),
    },
    knownFailures: [
      '79: उन्यासी vs उनासी regional dictionary variant',
      'Unambiguous 4-digit numbers without hint default to cardinal unless formatted as ₹, date, or time',
    ],
    failures,
  };
}
