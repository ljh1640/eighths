// Eighths — exports. CSV / Markdown / JSON built from the same result object.

import { ELEMENT_FIELDS, ELEMENT_LABELS } from './schema.js';
import { formatEighths, formatEighthsLong } from './layout.js';
import { buildSchedule, specialUnits, whatIf } from './schedule.js';

function csvCell(value) {
  const s = Array.isArray(value) ? value.join('; ') : value == null ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function castCell(scene) {
  return (scene.cast || []).map((m) => (m.tags?.length ? `${m.name} (${m.tags.join(' ')})` : m.name)).join('; ');
}

export function toCSV(result) {
  const header = [
    'Scene #',
    'ID',
    'Heading',
    'INT/EXT',
    'Location',
    'Time',
    'Eighths',
    'Pages',
    'Page',
    'Synopsis',
    'Cast',
    'Extras / Atmosphere',
    'Props',
    'Wardrobe',
    'Makeup / Hair',
    'Vehicles',
    'Animals',
    'Stunts',
    'Practical SFX',
    'VFX',
    'Sound / Music',
    'Special Equipment',
    'Notes',
  ];
  const rows = [header];
  for (const s of result.scenes) {
    rows.push([
      s.sceneNumber ?? '',
      s.id,
      s.heading,
      s.intExt,
      s.location,
      s.timeOfDay,
      formatEighths(s.eighths),
      (s.eighths / 8).toFixed(3).replace(/0+$/, '').replace(/\.$/, ''),
      s.page,
      s.synopsis,
      castCell(s),
      s.extras,
      s.props,
      s.wardrobe,
      s.makeup,
      s.vehicles,
      s.animals,
      s.stunts,
      s.sfx,
      s.vfx,
      s.sound,
      s.equipment,
      s.notes,
    ]);
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function mdTable(headers, rows) {
  const esc = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(esc).join(' | ')} |`),
  ].join('\n');
}

export function toMarkdown(result, { schedule } = {}) {
  const sched = schedule ?? buildSchedule(result.scenes, { maxEighthsPerDay: 32 });
  const lines = [];
  const m = result.meta;
  lines.push(`# Eighths — breakdown for ${m.source}`);
  lines.push('');
  lines.push(`Model: \`${m.model}\` via ${m.provider} · ${m.sceneCount} scenes · ${formatEighthsLong(m.totalEighths)} · ${result.locations.length} location(s) · ${result.castSummary.length} cast · ${m.pageCount} pages`);
  lines.push('');
  lines.push('## Self-checks');
  lines.push('');
  for (const c of result.checks) lines.push(`- **${c.status.toUpperCase()}** · ${c.label} — ${c.detail}`);
  lines.push('');
  lines.push('## Breakdown');
  lines.push('');
  lines.push(
    mdTable(
      ['#', 'Heading', 'Eighths', 'Synopsis', 'Cast', 'Props', 'Stunts / VFX / SFX', 'Page'],
      result.scenes.map((s) => [
        s.sceneNumber ?? s.id,
        s.heading,
        formatEighths(s.eighths),
        s.synopsis,
        castCell(s),
        s.props.join('; '),
        [...s.stunts, ...s.vfx, ...s.sfx].join('; '),
        s.page,
      ]),
    ),
  );
  lines.push('');
  lines.push('## Elements by scene');
  lines.push('');
  for (const s of result.scenes) {
    const parts = [];
    for (const f of ELEMENT_FIELDS) {
      if (f === 'cast') {
        if (s.cast.length) parts.push(`- ${ELEMENT_LABELS[f]}: ${castCell(s)}`);
      } else if (s[f].length) parts.push(`- ${ELEMENT_LABELS[f]}: ${s[f].join(', ')}`);
    }
    lines.push(`### ${s.sceneNumber ? `Scene ${s.sceneNumber} · ` : ''}${s.heading} — ${formatEighths(s.eighths)} (p.${s.page})`);
    if (s.synopsis) lines.push(`> ${s.synopsis}`);
    lines.push(...parts);
    if (s.notes) lines.push(`- Notes: ${s.notes}`);
    lines.push('');
  }
  lines.push('## Stripboard schedule');
  lines.push('');
  lines.push(`${sched.dayCount} shoot day(s) at ≤ ${sched.maxEighthsPerDay}/8 pages per day · ${sched.totalCompanyMoves} company move(s).`);
  lines.push('');
  for (const d of sched.days) {
    lines.push(`### Day ${d.day} — ${formatEighths(d.eighths)} (${Math.round(d.utilization * 100)}%) · ${d.locations.join(' + ') || '—'}`);
    lines.push(mdTable(['Scene', 'Heading', 'INT/EXT', 'Time', 'Eighths', 'Cast'], d.strips.map((id) => {
      const s = result.scenes.find((x) => x.id === id);
      return [s.sceneNumber ?? s.id, s.heading, s.intExt, s.timeOfDay, formatEighths(s.eighths), castCell(s)];
    })));
    for (const w of d.warnings) lines.push(`- ⚠ ${w}`);
    lines.push('');
  }
  lines.push('## Cast days');
  lines.push('');
  lines.push(mdTable(['Cast', 'Days', 'Scenes'], sched.castDays.map((c) => [c.name, c.days.join(', '), result.castSummary.find((x) => x.name === c.name)?.scenes.join(', ') ?? ''])));
  lines.push('');
  lines.push('## What if?');
  lines.push('');
  lines.push(mdTable(['Max eighths / day', 'Pages / day', 'Shoot days'], whatIf(result.scenes).map((w) => [w.maxEighthsPerDay, w.pagesPerDay, w.dayCount])));
  lines.push('');
  const su = specialUnits(result.scenes);
  const suLines = Object.entries(su).filter(([, arr]) => arr.length).map(([f, arr]) => `- ${ELEMENT_LABELS[f]}: scenes ${arr.map((a) => a.scene).join(', ')}`);
  if (suLines.length) {
    lines.push('## Special units');
    lines.push('');
    lines.push(...suLines);
    lines.push('');
  }
  return lines.join('\n');
}

export function toJSON(result) {
  return JSON.stringify(result, null, 2);
}
