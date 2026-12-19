// Eighths — prompts for the page reader (Nebius Token Factory, Nemotron 3.5 Super VL).

import { ELEMENT_FIELDS } from './schema.js';

export const SYSTEM_PROMPT = `You are Eighths, a script supervisor's assistant. You read ONE page of a screenplay, given as an image and as numbered text lines, and turn it into a production breakdown.

Return JSON only (no markdown fence, no commentary) with this shape:

{
  "scenes": [
    {
      "slug_line": 14,
      "scene_number": null,
      "heading": "INT. HOSPITAL ROOM - NIGHT",
      "synopsis": "one sentence, at most 25 words",
      "cast": [{"name": "MIRA", "speaking": true}],
      "extras": [],
      "props": [],
      "wardrobe": [],
      "makeup": [],
      "vehicles": [],
      "animals": [],
      "stunts": [],
      "sfx": [],
      "vfx": [],
      "sound": [],
      "equipment": [],
      "notes": "",
      "evidence": "a short exact quote from the page that supports the main elements"
    }
  ]
}

Rules:
- List ONLY scenes whose heading (slug line) begins on THIS page, in page order.
- "slug_line" is the number of the numbered text line that holds that heading (L14 -> 14). Use the numbered TEXT to pick the number; use the IMAGE to understand formatting, indentation and dialogue.
- "heading" must be copied exactly from that text line, without any scene number at the start.
- "scene_number" is the production scene number printed at the start of the heading, as a string, or null.
- cast: named characters who appear in the scene (speaking in dialogue or clearly present in the action). "speaking" is true if they have dialogue. Put voice-over, O.S. or phone tags in the name only when the script marks them, e.g. "MIRA (V.O.)". Do not add characters who are only mentioned.
- extras: unnamed or background people ("NURSES", "COMMUTERS").
- props: objects an actor handles or that the camera features (a phone, a bloodied envelope). Break long descriptions into short uppercase noun phrases.
- wardrobe: costume items specifically needed. makeup: specific makeup, hair or injuries. vehicles: named or described vehicles. animals: any animal. stunts: any stunt, fall, fight, crash or unsafe action. sfx: practical on-set effects (rain rig, breakaway glass, fire). vfx: effects added in post (screen replacement, matte painting, digital double). sound: playback, music cues, or sound the scene depends on (a radio broadcast, a song). equipment: special gear (crane, dolly, underwater housing, rig).
- Keep every list item a short UPPERCASE phrase (1-5 words). Omit lists that are empty (use []). Never invent items that are not supported by the page text or image.
- "notes" holds continuity or production cautions you notice (e.g. "continues to next page", "same set as scene 12").
- If the page contains no scene heading at all, return {"scenes": []}.`;

export const CONTINUATION_PROMPT = `You are Eighths, a script supervisor's assistant. This page of a screenplay has NO scene heading: it continues a scene that began on an earlier page (or it is front matter such as a title page).

Decide whether the page continues a scene in progress. If it does, list only the NEW breakdown elements that appear on this page — items that an earlier breakdown of the scene would not already include. Ignore elements already covered by the heading and earlier pages.

Return JSON only:
{
  "continuing": true,
  "add": {"cast": [{"name": "MIRA", "speaking": false}], "extras": [], "props": [], "wardrobe": [], "makeup": [], "vehicles": [], "animals": [], "stunts": [], "sfx": [], "vfx": [], "sound": [], "equipment": []},
  "notes": "optional continuity note, or empty"
}

If the page is a title page, credits page, or otherwise does not continue a scene, return {"continuing": false, "add": {}, "notes": ""}.`;

function imagePart(image) {
  if (!image) return null;
  const url = typeof image === 'string' ? image : image.dataUrl;
  if (!url) return null;
  return { type: 'image_url', image_url: { url } };
}

/** Messages for one page of screenplay. `linesText` is already numbered (L01| ...). */
export function buildPageMessages({ pageNumber, totalPages, linesText, image, previousHeading }) {
  const text = [
    `Screenplay page ${pageNumber} of ${totalPages}.`,
    previousHeading ? `The last heading seen on an earlier page was: ${previousHeading}` : null,
    'Numbered text lines of this page:',
    '```',
    linesText,
    '```',
    'Extract every scene whose heading starts on this page. Return JSON only.',
  ]
    .filter(Boolean)
    .join('\n');
  const content = [{ type: 'text', text }];
  const img = imagePart(image);
  if (img) content.push(img);
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content },
  ];
}

export function buildContinuationMessages({ pageNumber, totalPages, linesText, image, previousHeading }) {
  const text = [
    `Screenplay page ${pageNumber} of ${totalPages}. It has no scene heading.`,
    previousHeading ? `The open scene heading from earlier pages was: ${previousHeading}` : 'No scene is open yet.',
    'Numbered text lines of this page:',
    '```',
    linesText,
    '```',
    'Return JSON only.',
  ].join('\n');
  const content = [{ type: 'text', text }];
  const img = imagePart(image);
  if (img) content.push(img);
  return [
    { role: 'system', content: CONTINUATION_PROMPT },
    { role: 'user', content },
  ];
}

/**
 * A repair turn: give the model its previous JSON and the concrete problems the
 * deterministic checker found, and ask for the complete corrected JSON.
 */
export function buildRepairMessages({ pageNumber, linesText, image, previousJson, issues, kind = 'page' }) {
  const problemList = issues
    .map((issue, i) => `${i + 1}. [${issue.code}] ${issue.message}`)
    .join('\n');
  const text = [
    `Your previous answer for screenplay page ${pageNumber} failed the automatic checks.`,
    `Your previous JSON:`,
    '```json',
    JSON.stringify(previousJson, null, 1),
    '```',
    'Numbered text lines of the page:',
    '```',
    linesText,
    '```',
    'Problems found by the checker:',
    problemList,
    kind === 'continuation'
      ? 'Fix every problem. Return the complete corrected JSON for this page in the same shape as before.'
      : 'Fix every problem. Return the complete corrected JSON for this page in the same shape as before ({"scenes": [...]}).',
  ].join('\n');
  const content = [{ type: 'text', text }];
  const img = imagePart(image);
  if (img) content.push(img);
  const sys = kind === 'continuation' ? CONTINUATION_PROMPT : SYSTEM_PROMPT;
  return [
    { role: 'system', content: sys },
    { role: 'user', content },
  ];
}

/** The list fields a continuation response may add. */
export const CONTINUATION_FIELDS = ELEMENT_FIELDS;
