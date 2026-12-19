# Eighths — Devpost submission pack

Hackathon: **Nebius AI Builder Hackathon: Built on NVIDIA accelerated computing**
(nebiusaibuilderhackathon.devpost.com) · deadline 2027-03-12 05:00 KST (Mar 11, 2027 12:00pm PST).
Judging: Apr 1–9, 2027 · Winners: Apr 27, 2027.

---

## Project name & tagline

**Eighths** — *the script breakdown that shows its work.*

## Elevator pitch

Eighths turns a screenplay PDF into a production breakdown a first AD can trust: a vision-language
model reads each page, code measures every scene on the eighth-of-a-page ruler, deterministic
checks catch the model's mistakes and send them back for repair, and the result becomes a
stripboard shoot schedule with cast days and exports.

## Inspiration

Before a short film shoots, someone breaks the script down — for every scene: cast, props,
wardrobe, vehicles, stunts, VFX — and measures how long it runs in eighths of a page (1 page = 8/8).
It is slow, easy to get wrong, and every schedule decision depends on it. Vision models are finally
good at reading formatted pages, but a breakdown needs numbers that are exact and an account of
what was checked. Eighths splits the work: the model reads, the code measures, checks and repairs.

## What it does

- **Reads** a screenplay PDF page by page with `nvidia/Nemotron-3.5-Super-VL` on **Nebius Token
  Factory** (page image + numbered text lines → structured scene JSON: slug, synopsis, cast with
  speaking flag, extras, props, wardrobe, makeup, vehicles, animals, stunts, practical SFX, VFX,
  sound, special equipment, notes, evidence quote).
- **Measures** scene length in eighths from the PDF's own text geometry (heading line positions),
  never from the model. A total check makes the scene eighths sum exactly to the script length.
- **Checks** its own extraction in code: heading lines with no scene, character cues missing from
  the cast list, cast names that never appear on the page text, headings that could not be
  anchored. Failures become a complaint list.
- **Repairs**: the complaints and the previous JSON are sent back to the model as a repair turn
  (bounded, default 2 per page), then re-checked; the best attempt is kept and every step is
  recorded in the agent trace.
- **Schedules**: stripboard order (sets grouped, INT before EXT, DAY before NIGHT) packed into
  shoot days at a chosen capacity (16–48 eighths), with utilisation, company moves, cast days,
  warnings (set split across days, stunts, day+night), a what-if table, and special-units list.
- **Researches locations** with **Tavily**: one runtime search per unique set for permit and
  public-location guidance, with sources.
- **Exports** CSV breakdown sheet, Markdown report and the full run JSON.

## How it was built

- **Nebius Token Factory (direct API)** — every model request goes to
  `https://api.tokenfactory.nebius.com/v1/chat/completions` with a bearer API key
  (`src/provider.js`); no third-party router. Default model `nvidia/Nemotron-3.5-Super-VL`
  (vision + text, structured JSON output). The hosted page calls Token Factory directly from the
  browser with the visitor's key; the CLI uses `NEBIUS_API_KEY`.
- **NVIDIA Best Use tie-in** — the project is built around Nemotron 3.5 Super VL: it is the only
  model used, and the page-read prompts, JSON contract and repair turns are designed for what it
  does (document/visual reading, reasoning, tool-free structured extraction with our own
  deterministic tools around it).
- **Tavily** — `POST https://api.tavily.com/search` once per unique location
  (`search_depth: basic`, 3 results, sources shown).
- **No backend** — the app is static ES modules on GitHub Pages; PDF rendering and line-layout
  extraction happen in the browser with pdf.js. The CLI is Node 20+ with zero npm dependencies
  plus PyMuPDF for PDF rendering.
- **Zero-dependency core** — `src/` is plain ES modules shared by browser, CLI and tests.
- **Tests** — 45 `node:test` cases run the agent end to end against a scripted mock model built
  from the authored golden breakdown: a model that misses a scene and gets repaired, one that never
  fixes it (checks go red, run still completes), invalid JSON, continuation pages, retries, auth
  errors, scheduling invariants, CSV escaping.

## Challenges

- **Exact numbers from an LLM workflow.** Solved by never letting the model output a number:
  it picks the numbered text line of each heading and the ruler in `src/layout.js` does the math.
  When the model's line number is off, `reconcileSlugLines` recovers it from the heading text.
- **Knowing when the model is wrong.** Built deterministic checks that only need the PDF layout:
  heading coverage, cue-vs-cast, cast grounding, anchored lines. They double as the repair prompt.
- **Pages that continue a scene** (no heading) — handled by a separate continuation call whose
  findings are folded into the open scene.
- **Evaluating without ground truth** — because the demo screenplay is authored from structured
  data, the golden breakdown is known independently of the model.

## Accomplishments we're proud of

- An agent loop where the model's output is checked in code and the model is sent back to fix
  specific failures — visible step by step in the trace.
- An eighth-page ruler that is reproducible from the PDF and tested for exactness.
- The whole thing runs three ways from one codebase: hosted page (bring your own key), CLI, tests.
- A real, original short-film sample: *The Last Bus Home* (7 pages, 12 scenes, 44 eighths).

## What we learned

- Vision-language models read formatted screenplay pages well but will skip or misplace things;
  cheap deterministic checks catch most of it when the layout is available.
- Separating "what the model reads" from "what the code measures" makes the report explainable.

## What's next

- More checks (element-level evidence matching, e.g. every prop quote appears on the page).
- Budget estimation and day-out-of-days from cast days.
- A multi-language screenplay layout option.

## Built with

`nebius-token-factory`, `nvidia/Nemotron-3.5-Super-VL`, `nemotron`, `tavily`, `javascript`,
`node.js`, `pdf.js`, `pymupdf`, `github-pages`, `nlp`, `agent`, `film-production`

## Links to put on the submission form

- **Try it (hosted)**: https://ljh1640.github.io/eighths/ (sample run: `?demo=1`)
- **Public repo**: https://github.com/ljh1640/eighths (MIT, root LICENSE visible in About)
- **Demo video**: https://youtu.be/&lt;VIDEO_ID&gt; — ≤ 3 min, public, audio explains
  how the project uses Nebius Token Factory and Nemotron 3.5 Super VL
- **Partner tools used**: NVIDIA (Nemotron 3.5 Super VL), Tavily

---

## Demo video script (≤ 3:00, screen recording + voice)

Recording notes: 1280×720 or 1440×900 browser window, no copyrighted music, voice over the
screen recording; show real screen action (no AI-generated video).

| Time | On screen | Voice |
|---|---|---|
| 0:00–0:15 | Eighths hero + sample button | "A first AD reads a screenplay with a pencil and a ruler: one page is eight eighths. This is Eighths — a script breakdown agent that shows its work." |
| 0:15–0:45 | Click **Load the sample breakdown**; scroll the 12-scene breakdown, open one scene | "Here's a seven-page short film. Twelve scenes, measured on the eighth-page ruler — 5 4/8 pages. Every scene has its cast, props, wardrobe, stunts, VFX, and a thumbnail of the page it came from." |
| 0:45–1:35 | Open **Self-checks**, open **Agent trace**; show `src/provider.js` curl/endpoint and prompts | "Every page is read by NVIDIA Nemotron 3.5 Super VL on Nebius Token Factory — the app calls the Token Factory API directly. The model only says which numbered line holds each heading. The eighth math comes from the PDF text geometry in code. Then the checker looks for missed headings, character cues missing from the cast, cast names that never appear on the page — and sends those complaints back to the model as a repair turn. You can see every read, check and repair in the trace." |
| 1:35–1:55 | Show a live run starting from the drop zone (or the trace of the recorded run) | "On your own script, pdf.js renders each page in the browser and the same core modules run — the same code the CLI uses." |
| 1:55–2:25 | Scroll to **Stripboard schedule**; change max eighths per day 32 → 16; show cast days + what-if + CSV download | "The stripboard groups sets, interior before exterior, day before night, and packs them into shoot days. Change the day length and it re-plans: 32 eighths is two days, 16 is three. Cast days, company moves, stunts and split sets are flagged — and the breakdown exports as CSV." |
| 2:25–2:45 | Scroll to **Location notes** | "With Tavily, Eighths makes one live search per location for permit and public-location guidance, with sources the producer can open." |
| 2:45–3:00 | Back to hero / repo | "The model reads. The code measures, checks and repairs. Eighths — open source, MIT, built for the Nebius AI Builder Hackathon." |

---

## Submission checklist (Devpost form)

- [ ] Video uploaded to YouTube as **public**, ≤ 3:00, audio explains Nebius usage.
      Upload with the dedicated YouTube account `ljh06042159@gmail.com` (user instruction).
- [ ] Devpost: open the Nebius hackathon → **Create project** → paste description, add links
      (repo, hosted URL, video), select partner tools NVIDIA + Tavily, add built-with tags.
- [ ] Feedback questions about Nebius Token Factory + partner tools (answer honestly from the
      run: requests, tokens, what worked, what was awkward — e.g. billing promo gate, json mode).
- [ ] Repository public, LICENSE at root, README with setup; hosted app stays up through judging
      (GitHub Pages, no expiry).
- [ ] Optional but planned: record a genuine live run into `docs/demo/run.json`
      (`npm run demo`, needs `NEBIUS_API_KEY` + `TAVILY_API_KEY`) so the sample run on the hosted
      page is a real Token Factory run.
