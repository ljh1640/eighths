// Eighths — shared schema, normalization and text heuristics.
// Pure ES module: runs in Node and in the browser (web app imports the same file).

export const MODEL_DEFAULT = 'nvidia/Nemotron-3.5-Super-VL';
export const NEBIUS_BASE_URL = 'https://api.tokenfactory.nebius.com/v1';
export const TAVILY_BASE_URL = 'https://api.tavily.com';

// Breakdown categories we ask the model to fill, in the order the report shows them.
export const ELEMENT_FIELDS = [
  'cast',
  'extras',
  'props',
  'wardrobe',
  'makeup',
  'vehicles',
  'animals',
  'stunts',
  'sfx',
  'vfx',
  'sound',
  'equipment',
];

export const ELEMENT_LABELS = {
  cast: 'Cast',
  extras: 'Extras / Atmosphere',
  props: 'Props',
  wardrobe: 'Wardrobe',
  makeup: 'Makeup / Hair',
  vehicles: 'Vehicles',
  animals: 'Animals',
  stunts: 'Stunts',
  sfx: 'Practical SFX',
  vfx: 'VFX',
  sound: 'Sound / Music',
  equipment: 'Special Equipment',
};

export const LIST_FIELDS = ELEMENT_FIELDS.filter((f) => f !== 'cast');

const TAG_RE = /\(\s*(V\.?O\.?|O\.?S\.?|O\.?C\.?|CONT'?D\.?|PRE-?LAP|FILTERED|ON PHONE|ON RADIO|RECORDED)\s*\)/gi;

export function cleanText(value) {
  if (value == null) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

/** Uppercase, trim, and drop generic filler so the same object merges across scenes. */
export function normalizeElement(value) {
  let s = cleanText(value).toUpperCase();
  s = s.replace(/^[-•*\u2022]\s*/, '');
  s = s.replace(/[.;,]+$/, '');
  return s.trim();
}

/** "MIRA (V.O.)" -> { name: "MIRA", tags: ["V.O."], speaking: true } */
export function normalizeCastMember(raw, speaking) {
  let name = '';
  let tags = [];
  if (typeof raw === 'string') {
    name = raw;
  } else if (raw && typeof raw === 'object') {
    name = raw.name ?? raw.character ?? '';
    speaking = speaking ?? raw.speaking;
    if (Array.isArray(raw.tags)) tags = raw.tags.map(cleanText).filter(Boolean);
  }
  const found = [];
  name = cleanText(name).replace(TAG_RE, (_, tag) => {
    found.push(tag.toUpperCase().replace(/\s+/g, ''));
    return ' ';
  });
  name = normalizeElement(name);
  // "MIRA AND JUNHEE" style combined cues: keep them separate.
  const parts = name.split(/\s+(?:AND|&)\s+/).filter(Boolean);
  const names = parts.length > 1 ? parts : [name];
  if (names.some((n) => !n)) return null;
  return names.map((n) => ({
    name: n,
    tags: [...new Set([...tags, ...found])],
    speaking: speaking !== false,
  }));
}

/** Normalize the model's cast list into [{name, tags, speaking}], merged by name. */
export function normalizeCastList(rawCast) {
  const out = new Map();
  const list = Array.isArray(rawCast) ? rawCast : rawCast ? [rawCast] : [];
  for (const item of list) {
    const speaking = typeof item === 'object' && item ? item.speaking : undefined;
    const members = normalizeCastMember(item, speaking);
    if (!members) continue;
    for (const m of members) {
      const prev = out.get(m.name);
      if (prev) {
        prev.speaking = prev.speaking || m.speaking;
        prev.tags = [...new Set([...prev.tags, ...m.tags])];
      } else {
        out.set(m.name, m);
      }
    }
  }
  return [...out.values()];
}

export function normalizeListField(raw) {
  const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const s = normalizeElement(item);
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Scene headings
// ---------------------------------------------------------------------------

const INT_EXT_RE = /^(INT\.?\s*\/\s*EXT\.?|EXT\.?\s*\/\s*INT\.?|INT\.?|EXT\.?|I\/E|EST\.?|INT\/EXT)\b/i;

/** Does this raw line look like a screenplay scene heading (slug line)? */
export function looksLikeSlug(text) {
  const raw = cleanText(text);
  if (!raw || raw.length < 6) return false;
  // Shooting scripts print scene numbers before the heading: "12. INT. CAR - NIGHT".
  const t = raw.replace(/^\d+\s*[A-Z]?\s*[.)]\s*/, '');
  if (!INT_EXT_RE.test(t)) return false;
  const hasDash = /\s[-–—]\s/.test(t);
  const hasTime = /\b(DAY|NIGHT|DAWN|DUSK|MORNING|EVENING|AFTERNOON|NOON|SUNSET|SUNRISE|LATER|CONTINUOUS|MOMENTS LATER|SAME TIME)\b/i.test(t);
  return hasDash || hasTime;
}

/**
 * Parse "INT./EXT. CAR (MOVING) - NIGHT" into parts.
 * Returns { intExt, location, timeOfDay, timeBucket }.
 */
export function parseHeading(heading) {
  const t = cleanText(heading).replace(/^(?:\d+\s*[A-Z]?\s*[.)]\s*)/, ''); // drop scene numbers like "12. "
  let intExt = '';
  let rest = t;
  const m = t.match(/^(INT\.?\s*\/\s*EXT\.?|EXT\.?\s*\/\s*INT\.?|INT\.?|EXT\.?|I\/E|EST\.?|INT\/EXT)\s*/i);
  if (m) {
    intExt = m[1].toUpperCase().replace(/\s+/g, '').replace(/\.$/, '');
    if (intExt === 'INT/EXT' || intExt === 'INT./EXT' || intExt === 'I/E') intExt = 'INT/EXT';
    if (intExt === 'EXT/INT' || intExt === 'EXT./INT') intExt = 'EXT/INT';
    rest = t.slice(m[0].length).trim();
  }
  // Split on the last spaced dash: what follows is usually the time of day.
  const parts = rest.split(/\s[-–—]\s/).map((p) => p.trim()).filter(Boolean);
  let location = rest;
  let timeRaw = '';
  if (parts.length >= 2) {
    timeRaw = parts[parts.length - 1];
    location = parts.slice(0, -1).join(' - ');
  } else {
    // No dash: look for a trailing time word, e.g. "HOSPITAL ROOM NIGHT".
    const tm = rest.match(/\b(NIGHT|DAY|DAWN|DUSK|MORNING|EVENING|AFTERNOON|NOON|SUNSET|SUNRISE|CONTINUOUS)\b\s*$/i);
    if (tm) {
      timeRaw = tm[1];
      location = rest.slice(0, tm.index).trim();
    }
  }
  location = cleanText(location).replace(/^[-–—]\s*/, '').replace(/[.,]$/, '');
  return {
    intExt: intExt || '?',
    location: location || rest || 'UNKNOWN',
    timeOfDay: cleanText(timeRaw).toUpperCase() || 'UNKNOWN',
    timeBucket: timeBucket(timeRaw),
  };
}

export function timeBucket(timeRaw) {
  const t = cleanText(timeRaw).toUpperCase();
  if (!t) return 'OTHER';
  if (/NIGHT|MIDNIGHT|EVENING/.test(t)) return 'NIGHT';
  if (/DAWN|SUNRISE|MORNING|FIRST LIGHT/.test(t)) return 'DAWN';
  if (/DUSK|SUNSET|TWILIGHT/.test(t)) return 'DUSK';
  if (/DAY|NOON|AFTERNOON|MORNING/.test(t)) return 'DAY';
  return 'OTHER';
}

export const TIME_ORDER = { DAY: 0, DAWN: 1, DUSK: 2, NIGHT: 3, OTHER: 4 };

// ---------------------------------------------------------------------------
// Layout helpers (line shapes)
// ---------------------------------------------------------------------------

/**
 * A layout line is { y, x, text } in PDF points (y measured from the top of the page).
 * A character cue sits in the right half of the page and is followed by an
 * indented dialogue line that is not itself a cue or slug.
 */
export function looksLikeCharacterCue(line, nextLine, pageWidth = 612) {
  if (!line || !nextLine) return false;
  const t = cleanText(line.text);
  if (!t || t.length > 30) return false;
  if (looksLikeSlug(t)) return false;
  if (!/^[A-Z0-9][A-Z0-9 .'’\-()&]*$/.test(t)) return false;
  if (/^(CUT TO|FADE|SMASH CUT|DISSOLVE|THE END|CONTINUED|CONT'?D|END|BACK TO|SUPER:|TITLE)/.test(t)) return false;
  if (t.split(/\s+/).length > 4) return false;
  const x = Number.isFinite(line.x) ? line.x : 0;
  const nx = Number.isFinite(nextLine.x) ? nextLine.x : 0;
  // Cue must be indented toward the centre/right (offset from action margin).
  if (x < pageWidth * 0.3) return false;
  const nextText = cleanText(nextLine.text);
  if (!nextText) return false;
  if (looksLikeSlug(nextText)) return false;
  // A cue is followed by a parenthetical or by dialogue indented at or left of it.
  if (nextText.startsWith('(') || nx >= x - pageWidth * 0.06) {
    return true;
  }
  return true;
}

/** Name part of a cue line: "MIRA (V.O.)" -> "MIRA" */
export function cueName(text) {
  const members = normalizeCastMember(text);
  return members ? members[0].name : '';
}

/** Does `name` occur in `text` as a whole word (case-insensitive)? */
export function textMentionsName(text, name) {
  if (!text || !name) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Z0-9])${escaped}([^A-Z0-9]|$)`, 'i').test(text);
}
