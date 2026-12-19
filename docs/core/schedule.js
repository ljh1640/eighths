// Eighths — stripboard and shooting schedule (deterministic, no model calls).
//
// The schedule is built in the classic order of a stripboard: scenes are
// grouped by set (location), interior before exterior, day before night, then
// script order. Strips are then packed into shoot days of at most
// `maxEighthsPerDay` eighths (32/8 = 4 pages by default).

import { TIME_ORDER } from './schema.js';

const INT_EXT_ORDER = { INT: 0, 'INT/EXT': 1, 'EXT/INT': 2, EXT: 3, '?': 4 };

export function stripColor(scene) {
  const ext = scene.intExt === 'EXT' || scene.intExt === 'EXT/INT';
  const night = scene.timeBucket === 'NIGHT';
  if (scene.intExt === 'INT/EXT' || scene.intExt === 'EXT/INT') return 'split';
  if (ext && night) return 'ext-night';
  if (ext) return 'ext-day';
  if (night) return 'int-night';
  return 'int-day';
}

/**
 * Stripboard order: one location group after another (largest first, ties by
 * first appearance), inside a group INT before EXT and DAY before NIGHT.
 */
export function stripboardOrder(scenes) {
  const groups = new Map();
  scenes.forEach((s, i) => {
    const key = s.location || 'UNKNOWN';
    if (!groups.has(key)) groups.set(key, { key, eighths: 0, first: i, scenes: [] });
    const g = groups.get(key);
    g.eighths += s.eighths;
    g.scenes.push(s);
  });
  const orderedGroups = [...groups.values()].sort((a, b) => b.eighths - a.eighths || a.first - b.first);
  const out = [];
  for (const g of orderedGroups) {
    const list = [...g.scenes].sort((a, b) => {
      const ie = (INT_EXT_ORDER[a.intExt] ?? 4) - (INT_EXT_ORDER[b.intExt] ?? 4);
      if (ie) return ie;
      const t = (TIME_ORDER[a.timeBucket] ?? 4) - (TIME_ORDER[b.timeBucket] ?? 4);
      if (t) return t;
      return a.id - b.id;
    });
    out.push(...list);
  }
  return out;
}

function summarizeDay(dayNumber, strips, maxEighthsPerDay) {
  const locations = [];
  let moves = 0;
  let prevLoc = null;
  const cast = new Set();
  for (const s of strips) {
    if (s.location !== prevLoc) {
      if (prevLoc !== null) moves += 1;
      prevLoc = s.location;
      if (!locations.includes(s.location)) locations.push(s.location);
    }
    for (const m of s.cast) cast.add(m.name);
  }
  const eighths = strips.reduce((a, s) => a + s.eighths, 0);
  return {
    day: dayNumber,
    strips: strips.map((s) => s.id),
    eighths,
    pages: eighths / 8,
    utilization: maxEighthsPerDay ? eighths / maxEighthsPerDay : 0,
    locations,
    companyMoves: moves,
    cast: [...cast].sort(),
    hasNight: strips.some((s) => s.timeBucket === 'NIGHT'),
    hasDay: strips.some((s) => s.timeBucket !== 'NIGHT'),
    warnings: [],
  };
}

/**
 * Pack the stripboard into shoot days.
 * @param {object[]} scenes breakdown scenes (id, location, intExt, timeBucket, eighths, cast)
 * @param {{maxEighthsPerDay?: number}} [options]
 */
export function buildSchedule(scenes, { maxEighthsPerDay = 32 } = {}) {
  const limit = Math.max(1, maxEighthsPerDay);
  const ordered = stripboardOrder(scenes);
  const days = [];
  let current = [];
  let currentEighths = 0;
  for (const s of ordered) {
    if (current.length && currentEighths + s.eighths > limit) {
      days.push(summarizeDay(days.length + 1, current, limit));
      current = [];
      currentEighths = 0;
    }
    current.push(s);
    currentEighths += s.eighths;
  }
  if (current.length) days.push(summarizeDay(days.length + 1, current, limit));

  // Notes a 1st AD would want flagged.
  const locationDays = new Map();
  for (const d of days) for (const loc of d.locations) locationDays.set(loc, [...(locationDays.get(loc) ?? []), d.day]);
  for (const [loc, list] of locationDays) {
    if (list.length > 1) {
      for (const d of days) if (d.locations.includes(loc)) d.warnings.push(`${loc} is shot on days ${list.join(' & ')} — a set split across days.`);
    }
  }
  for (const d of days) {
    if (d.hasNight && d.hasDay) d.warnings.push('Day and night scenes on the same day — check natural light and overtime.');
    const stunts = d.strips.map((id) => scenes.find((s) => s.id === id)).filter((s) => s.stunts?.length);
    if (stunts.length) d.warnings.push(`Stunts on this day (scenes ${stunts.map((s) => s.sceneNumber ?? s.id).join(', ')}) — schedule a stunt rehearsal and a safety supervisor.`);
  }

  const castDays = new Map();
  for (const s of ordered) {
    for (const m of s.cast) {
      const day = days.find((d) => d.strips.includes(s.id))?.day;
      if (!castDays.has(m.name)) castDays.set(m.name, new Set());
      castDays.get(m.name).add(day);
    }
  }
  const castSummary = [...castDays.entries()]
    .map(([name, set]) => ({ name, days: [...set].sort((a, b) => a - b) }))
    .sort((a, b) => b.days.length - a.days.length || a.name.localeCompare(b.name));

  const totalEighths = scenes.reduce((a, s) => a + s.eighths, 0);
  return {
    maxEighthsPerDay: limit,
    totalEighths,
    totalPages: totalEighths / 8,
    dayCount: days.length,
    averageEighthsPerDay: days.length ? totalEighths / days.length : 0,
    totalCompanyMoves: days.reduce((a, d) => a + d.companyMoves, 0),
    days,
    castDays: castSummary,
    order: ordered.map((s) => s.id),
  };
}

/** How many shoot days would each capacity take? */
export function whatIf(scenes, capacities = [16, 24, 32, 40, 48]) {
  return capacities.map((c) => ({ maxEighthsPerDay: c, pagesPerDay: c / 8, dayCount: buildSchedule(scenes, { maxEighthsPerDay: c }).dayCount }));
}

/** Elements that need special-unit planning across the script. */
export function specialUnits(scenes) {
  const fields = ['stunts', 'vfx', 'sfx', 'animals', 'vehicles', 'equipment'];
  const out = {};
  for (const f of fields) {
    out[f] = scenes.filter((s) => s[f]?.length).map((s) => ({ scene: s.sceneNumber ?? s.id, id: s.id, items: s[f] }));
  }
  return out;
}
