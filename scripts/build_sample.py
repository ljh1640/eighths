#!/usr/bin/env python3
"""Build the original sample screenplay PDF used by the Eighths demo.

The screenplay "The Last Bus Home" is an original short film written for this
project. Everything is laid out in standard Courier 12pt screenplay format on
US Letter pages (54 lines per page), and the script records the text geometry
(layout.json) so the eighth-page ruler in src/layout.js can measure scenes
from real line positions.

Outputs (relative to the repository root):
  docs/demo/sample-script.pdf
  docs/demo/pages/page-NN.jpg
  docs/demo/layout.json
  tests/fixtures/sample-golden.source.json  (authored breakdown, without eighths)
"""

import json
import os
import sys

try:
    import pymupdf as fitz
except ImportError:  # older PyMuPDF
    import fitz

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DEMO = os.path.join(ROOT, "docs", "demo")
OUT_PAGES = os.path.join(OUT_DEMO, "pages")
OUT_FIXTURES = os.path.join(ROOT, "tests", "fixtures")

PAGE_W, PAGE_H = 612, 792
TOP = 72
LINE_H = 12
LINES_PER_PAGE = 54  # 648pt of text area
CHAR_W = 7.2  # Courier 12pt

# Indents (points from left edge)
X_ACTION = 108
X_DIALOGUE = 187
X_CUE = 266
X_PAREN = 223
X_RIGHT = 540

CHARS_ACTION = int((X_RIGHT - X_ACTION) / CHAR_W)      # 60
CHARS_DIALOGUE = int((X_RIGHT - X_DIALOGUE) / CHAR_W)  # 49 -> capped below
CHARS_DIALOGUE = 36
CHARS_PAREN = 30


def wrap(text, width):
    words = text.split()
    lines, cur = [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if len(trial) <= width:
            cur = trial
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines or [""]


# ---------------------------------------------------------------------------
# The screenplay. Blocks: ("action", text) ("cue", NAME) ("paren", text)
# ("dialogue", text) ("transition", text) ("blank",) .
# `golden` is the authored breakdown the live model output is evaluated against.
# ---------------------------------------------------------------------------

SCENES = [
    {
        "number": 1,
        "heading": "EXT. BUS DEPOT - NIGHT",
        "blocks": [
            ("action", "Rain. A row of city buses glisten under sodium lamps, parked in a long silver line."),
            ("action", "MIRA (20s, driver's uniform) walks toward BUS 47 carrying a steel thermos. She is the only person in the yard."),
            ("action", "She stops at the bus door and looks up at the rain, as if it owes her something."),
            ("action", "A hand-painted sign beside the gate reads: LAST RUN 12:00."),
            ("action", "Mira checks her wristwatch. 11:58 P.M. She sighs and climbs the steps."),
        ],
        "golden": {
            "synopsis": "In the rain-soaked depot, driver Mira walks to Bus 47 for her shift.",
            "cast": [{"name": "MIRA", "speaking": False}],
            "extras": [], "props": ["THERMOS", "WRISTWATCH", "SIGN"], "wardrobe": ["DRIVER'S UNIFORM"], "makeup": [],
            "vehicles": ["BUS 47"], "animals": [], "stunts": [], "sfx": ["RAIN"], "vfx": [],
            "sound": ["RAIN"], "equipment": [],
        },
    },
    {
        "number": 2,
        "heading": "INT. BUS 47 - NIGHT",
        "blocks": [
            ("action", "Mira climbs into the driver's seat and clips her badge to her jacket. A folded paper crane sits on the dashboard."),
            ("action", "She pours tea from the thermos into its cap. The radio hisses."),
            ("cue", "MIRA"),
            ("paren", "(into radio)"),
            ("dialogue", "Driver 47, departing depot. Last run."),
            ("cue", "DISPATCHER (V.O.)"),
            ("dialogue", "Copy, 47. Everyone's counting on you tonight."),
            ("action", "Mira laughs under her breath. She turns the key; the engine coughs, then roars."),
            ("cue", "MIRA"),
            ("dialogue", "Tell the depot to keep the lights on for me."),
            ("cue", "DISPATCHER (V.O.)"),
            ("dialogue", "Will do. And Mira — drive slow out there."),
            ("action", "Mira pulls the paper crane from the dashboard and sets it on top of the radio."),
        ],
        "golden": {
            "synopsis": "Mira signs on for the last run of the night and starts Bus 47.",
            "cast": [{"name": "MIRA", "speaking": True}, {"name": "DISPATCHER (V.O.)", "speaking": True}],
            "extras": [], "props": ["THERMOS", "BADGE", "PAPER CRANE"], "wardrobe": ["JACKET"],
            "makeup": [], "vehicles": ["BUS 47"], "animals": [], "stunts": [], "sfx": [],
            "vfx": [], "sound": ["RADIO", "ENGINE"], "equipment": [],
        },
    },
    {
        "number": 3,
        "heading": "EXT. BUS STOP - NIGHT",
        "blocks": [
            ("action", "A bus shelter flickers. JUN (20s, soaked hoodie) runs for the bus, waving both arms."),
            ("action", "He carries a backpack and a cracked phone. Water flies off him with every step."),
            ("action", "Mira pulls the door open. The hydraulics sigh."),
            ("cue", "MIRA"),
            ("dialogue", "You're lucky."),
            ("cue", "JUN"),
            ("dialogue", "Last one. Promise."),
            ("cue", "MIRA"),
            ("dialogue", "That's what the last guy said."),
            ("action", "Jun grins and climbs aboard, dripping on the steps."),
            ("action", "The door folds shut behind him with a hiss."),
        ],
        "golden": {
            "synopsis": "Jun sprints through the rain and catches Mira's last bus.",
            "cast": [{"name": "MIRA", "speaking": True}, {"name": "JUN", "speaking": True}],
            "extras": [], "props": ["BACKPACK", "CRACKED PHONE"], "wardrobe": ["HOODIE"],
            "makeup": [], "vehicles": ["BUS 47"], "animals": [], "stunts": [], "sfx": ["RAIN"],
            "vfx": [], "sound": ["RAIN"], "equipment": [],
        },
    },
    {
        "number": 4,
        "heading": "INT. BUS 47 - NIGHT",
        "blocks": [
            ("action", "Jun drops into a seat, dripping. He props a tiny clay pot with a seedling on his knee."),
            ("action", "The bus fills with the smell of wet wool and diesel."),
            ("action", "Mira eyes him in the mirror."),
            ("cue", "JUN"),
            ("dialogue", "It's for my grandma. She's at the hospice."),
            ("cue", "MIRA"),
            ("dialogue", "You're carrying a plant on a bus."),
            ("cue", "JUN"),
            ("dialogue", "She said it blooms at dawn."),
            ("cue", "MIRA"),
            ("dialogue", "Does it have a name?"),
            ("cue", "JUN"),
            ("dialogue", "She calls it Hope. I think she's joking."),
            ("action", "Mira says nothing. She turns up the wipers."),
        ],
        "golden": {
            "synopsis": "Jun explains the seedling is a gift for his grandmother in hospice.",
            "cast": [{"name": "JUN", "speaking": True}, {"name": "MIRA", "speaking": True}],
            "extras": [], "props": ["CLAY POT", "SEEDLING"], "wardrobe": ["HOODIE"], "makeup": [],
            "vehicles": ["BUS 47"], "animals": [], "stunts": [], "sfx": [], "vfx": [],
            "sound": ["WIPERS"], "equipment": [],
        },
    },
    {
        "number": 5,
        "heading": "EXT. RIVER BRIDGE - NIGHT",
        "blocks": [
            ("action", "Rain hammers the bridge. The bus rolls past empty streetlights."),
            ("action", "On the shoulder, a STRAY DOG limps through the downpour, one paw held up."),
            ("action", "Mira slows. The bus drifts to a stop."),
            ("cue", "MIRA"),
            ("dialogue", "One stop only."),
            ("action", "Jun pulls the dog inside, wrapping it in his hoodie."),
            ("action", "The dog shakes itself all over the dashboard."),
            ("cue", "MIRA"),
            ("dialogue", "It's getting a bath on my bus."),
            ("action", "Mira bites her lip and flicks the wiper switch. The bus pulls away."),
        ],
        "golden": {
            "synopsis": "Mira stops the bus on the bridge to rescue a limping stray dog.",
            "cast": [{"name": "MIRA", "speaking": True}, {"name": "JUN", "speaking": False}],
            "extras": [], "props": [], "wardrobe": ["HOODIE"], "makeup": [],
            "vehicles": ["BUS 47"], "animals": ["STRAY DOG"], "stunts": [], "sfx": ["RAIN"],
            "vfx": [], "sound": ["RAIN"], "equipment": [],
        },
    },
    {
        "number": 6,
        "heading": "INT. BUS 47 - NIGHT",
        "blocks": [
            ("action", "The dog curls on the floor, shivering. Jun feeds it half a rice cake."),
            ("action", "Mira glances at the mirror, hiding a smile."),
            ("cue", "JUN"),
            ("dialogue", "You do this every night?"),
            ("cue", "MIRA"),
            ("dialogue", "Only when it rains."),
            ("cue", "JUN"),
            ("dialogue", "Does the dog have a name?"),
            ("cue", "MIRA"),
            ("dialogue", "Ticket."),
            ("action", "She adjusts the radio. A weather broadcast crackles — a flood warning for the river bridge."),
            ("action", "The wipers beat like a clock."),
        ],
        "golden": {
            "synopsis": "Jun feeds the stray dog while a flood warning crackles over the radio.",
            "cast": [{"name": "JUN", "speaking": True}, {"name": "MIRA", "speaking": True}],
            "extras": [], "props": ["RICE CAKE"], "wardrobe": [], "makeup": [],
            "vehicles": ["BUS 47"], "animals": ["STRAY DOG"], "stunts": [], "sfx": [],
            "vfx": [], "sound": ["RADIO WEATHER BROADCAST", "WIPERS"], "equipment": [],
        },
    },
    {
        "number": 7,
        "heading": "EXT. RIVER BRIDGE - NIGHT",
        "blocks": [
            ("action", "The bridge ahead is flooded. Water laps across the asphalt."),
            ("action", "A police barricade: two flare lights and an OFFICER waving both arms."),
            ("action", "The bus skids. Mira wrenches the wheel — the bus swings hard and its side mirror tears off."),
            ("cue", "OFFICER"),
            ("dialogue", "Bridge is out! Turn back!"),
            ("cue", "MIRA"),
            ("dialogue", "Open the other lane."),
            ("cue", "OFFICER"),
            ("dialogue", "There is no other lane!"),
            ("cue", "MIRA"),
            ("paren", "(quiet)"),
            ("dialogue", "I can't. I'm the last bus home."),
            ("action", "She backs the bus off the bridge, tires spinning on the wet road."),
        ],
        "golden": {
            "synopsis": "Floodwater closes the bridge; Mira skids, swerves, and refuses to turn back.",
            "cast": [{"name": "OFFICER", "speaking": True}, {"name": "MIRA", "speaking": True}],
            "extras": [], "props": ["FLARE LIGHTS", "BARRICADE"], "wardrobe": [], "makeup": [],
            "vehicles": ["BUS 47"], "animals": [], "stunts": ["BUS SKID", "BUS SWERVE"],
            "sfx": ["RAIN", "FLARES"], "vfx": [], "sound": ["RAIN"], "equipment": [],
        },
    },
    {
        "number": 8,
        "heading": "INT. BUS 47 - NIGHT",
        "blocks": [
            ("action", "Mira pulls the wheel and the bus turns onto a narrow old road."),
            ("action", "Jun clutches the clay pot. The dog stands, ears pricked."),
            ("cue", "JUN"),
            ("dialogue", "This road's not on the map."),
            ("cue", "MIRA"),
            ("dialogue", "My road."),
            ("cue", "JUN"),
            ("dialogue", "You always drive this way?"),
            ("cue", "MIRA"),
            ("dialogue", "Since before you were born."),
            ("action", "Jun's phone lights up — the map glitches, then an incoming call from GRANDMA HOSPICE."),
            ("action", "The radio dissolves into static. The dog growls at the windshield."),
        ],
        "golden": {
            "synopsis": "Mira takes an unmapped back road as Jun's phone receives a call from the hospice.",
            "cast": [{"name": "JUN", "speaking": True}, {"name": "MIRA", "speaking": True}],
            "extras": [], "props": ["CLAY POT", "PHONE"], "wardrobe": [], "makeup": [],
            "vehicles": ["BUS 47"], "animals": ["STRAY DOG"], "stunts": [], "sfx": [],
            "vfx": ["PHONE SCREEN GLOW", "MAP GLITCH"], "sound": ["PHONE RINGTONE"], "equipment": [],
        },
    },
    {
        "number": 9,
        "heading": "EXT. ALLEY - DAWN",
        "blocks": [
            ("action", "Rain thins. The bus squeezes between shuttered market stalls."),
            ("action", "A black cat watches from a wall; the dog barks."),
            ("action", "An old SECURITY GUARD unlocks a back gate with a huge key ring."),
            ("cue", "JUN"),
            ("dialogue", "There! The back gate!"),
            ("cue", "GUARD"),
            ("dialogue", "That's a city bus."),
            ("cue", "JUN"),
            ("dialogue", "It's a rescue bus."),
            ("cue", "GUARD"),
            ("dialogue", "Move it. The lane floods in ten minutes."),
            ("action", "Mira eases the bus through the gate. The mirrorless side scrapes the brick."),
        ],
        "golden": {
            "synopsis": "A security guard opens a back alley gate so the bus can slip through before it floods.",
            "cast": [{"name": "JUN", "speaking": True}, {"name": "GUARD", "speaking": True}, {"name": "MIRA", "speaking": False}],
            "extras": [], "props": ["KEY RING"], "wardrobe": [], "makeup": [],
            "vehicles": ["BUS 47"], "animals": ["BLACK CAT", "STRAY DOG"], "stunts": [],
            "sfx": ["RAIN"], "vfx": [], "sound": ["DOG BARK"], "equipment": [],
        },
    },
    {
        "number": 10,
        "heading": "INT. HOSPICE CORRIDOR - DAWN",
        "blocks": [
            ("action", "A steady tracking shot follows Mira and Jun down the corridor. The dog stays by the door."),
            ("action", "A NURSE looks up from the desk."),
            ("cue", "NURSE"),
            ("dialogue", "Visiting hours ended at eight."),
            ("action", "Jun holds up the dripping seedling."),
            ("cue", "JUN"),
            ("dialogue", "She said it blooms at dawn."),
            ("cue", "NURSE"),
            ("dialogue", "Are you family?"),
            ("cue", "JUN"),
            ("dialogue", "I'm her grandson."),
            ("cue", "NURSE"),
            ("dialogue", "And the driver?"),
            ("cue", "JUN"),
            ("dialogue", "She's with me."),
            ("action", "The nurse looks at the window light, then waves them through."),
        ],
        "golden": {
            "synopsis": "Jun talks past a nurse by holding up the seedling, and she lets them in.",
            "cast": [{"name": "NURSE", "speaking": True}, {"name": "JUN", "speaking": True}, {"name": "MIRA", "speaking": False}],
            "extras": [], "props": ["SEEDLING", "CLAY POT"], "wardrobe": ["HOODIE"], "makeup": [],
            "vehicles": [], "animals": ["STRAY DOG"], "stunts": [], "sfx": [], "vfx": [],
            "sound": [], "equipment": ["DOLLY"],
        },
    },
    {
        "number": 11,
        "heading": "INT. HOSPICE ROOM - DAWN",
        "blocks": [
            ("action", "A small room. GRANDMA (80s) lies in a bed by the window. Jun sets the seedling on the sill."),
            ("action", "Grandma opens her eyes and smiles."),
            ("cue", "GRANDMA"),
            ("dialogue", "You're late."),
            ("cue", "JUN"),
            ("dialogue", "The bridge was flooded."),
            ("cue", "GRANDMA"),
            ("dialogue", "Then you're right on time."),
            ("cue", "GRANDMA"),
            ("dialogue", "You brought the bus driver too?"),
            ("action", "Mira, at the door, nods."),
            ("cue", "GRANDMA"),
            ("dialogue", "Told you. The last bus home always comes."),
            ("action", "Sunlight touches the seedling's first white petal."),
        ],
        "golden": {
            "synopsis": "Grandma wakes to see Jun, the seedling, and Mira at her door.",
            "cast": [{"name": "GRANDMA", "speaking": True}, {"name": "JUN", "speaking": False}, {"name": "MIRA", "speaking": False}],
            "extras": [], "props": ["SEEDLING", "CLAY POT"], "wardrobe": [], "makeup": ["ELDERLY MAKEUP"],
            "vehicles": [], "animals": [], "stunts": [], "sfx": [], "vfx": [],
            "sound": [], "equipment": [],
        },
    },
    {
        "number": 12,
        "heading": "EXT. HOSPICE STEPS - DAWN",
        "blocks": [
            ("action", "Sunrise over the river. Mira climbs back into BUS 47; the stray dog trots at her heel."),
            ("action", "Jun waves from the steps, phone in hand."),
            ("cue", "JUN"),
            ("dialogue", "Same time tomorrow?"),
            ("action", "Mira smiles and closes the door."),
            ("action", "The bus pulls away into the morning, the dog's tail thumping the driver's seat."),
            ("transition", "FADE OUT."),
            ("transition", "THE END"),
        ],
        "golden": {
            "synopsis": "At sunrise, Jun asks if Mira will come back tomorrow as she drives away.",
            "cast": [{"name": "JUN", "speaking": True}, {"name": "MIRA", "speaking": False}],
            "extras": [], "props": ["PHONE"], "wardrobe": [], "makeup": [],
            "vehicles": ["BUS 47"], "animals": ["STRAY DOG"], "stunts": [], "sfx": [],
            "vfx": [], "sound": ["BUS ENGINE"], "equipment": [],
        },
    },
]


class PageBuilder:
    def __init__(self, doc):
        self.doc = doc
        self.page = None
        self.lines = []  # text lines for layout.json
        self.row = 0

    def new_page(self):
        self.page = self.doc.new_page(width=PAGE_W, height=PAGE_H)
        self.lines.append([])
        self.row = 0

    @property
    def current_lines(self):
        return self.lines[-1]

    def remaining(self):
        return LINES_PER_PAGE - self.row

    def write(self, text, x, kind="action"):
        baseline = TOP + self.row * LINE_H + 10.5
        self.page.insert_text((x, baseline), text, fontname="cour", fontsize=12)
        self.current_lines.append({"y": round(TOP + self.row * LINE_H, 2), "x": round(x, 2), "text": text})
        self.row += 1

    def blank(self):
        self.row += 1


def build():
    doc = fitz.open()
    pb = PageBuilder(doc)

    # ---- Title page -------------------------------------------------------
    pb.new_page()
    pb.blank(); pb.blank(); pb.blank(); pb.blank(); pb.blank()
    pb.write("THE LAST BUS HOME", 150)
    pb.blank(); pb.blank()
    pb.write("written by", 240)
    pb.blank()
    pb.write("Junhee Lee", 235)
    pb.blank(); pb.blank(); pb.blank(); pb.blank()
    pb.write("A short film screenplay", 200)
    title_lines = pb.current_lines

    # ---- Body -------------------------------------------------------------
    pb.new_page()
    pb.write("FADE IN:", X_ACTION, "transition")
    pb.blank()

    scene_positions = {}
    for scene in SCENES:
        heading_text = f"{scene['number']}. {scene['heading']}"

        # Flatten the scene into layout lines first so we can keep a heading with content.
        items = []
        for bi, block in enumerate(scene["blocks"]):
            kind = block[0]
            if kind == "cue":
                if items and items[-1][0] != "blank":
                    items.append(("blank", 0, ""))
            if kind == "action":
                for ln in wrap(block[1], CHARS_ACTION):
                    items.append(("action", X_ACTION, ln))
            elif kind == "cue":
                items.append(("cue", X_CUE, block[1]))
            elif kind == "paren":
                for ln in wrap(block[1], CHARS_PAREN):
                    items.append(("paren", X_PAREN, ln))
            elif kind == "dialogue":
                for ln in wrap(block[1], CHARS_DIALOGUE):
                    items.append(("dialogue", X_DIALOGUE, ln))
            elif kind == "transition":
                items.append(("transition", X_RIGHT - len(block[1]) * CHAR_W, block[1]))
            elif kind == "blank":
                items.append(("blank", 0, ""))
            # A blank line separates paragraphs and dialogue blocks, like a real screenplay.
            if kind in ("action", "dialogue", "transition") and bi < len(scene["blocks"]) - 1:
                items.append(("blank", 0, ""))

        # Heading needs one blank line before and at least 2 content lines after.
        need = 1 + 1 + 2
        if pb.remaining() < need:
            pb.new_page()
        else:
            pb.blank()
        scene_positions[scene["number"]] = {"pageIndex": len(pb.lines) - 1, "lineIndex": len(pb.current_lines)}
        pb.write(heading_text, X_ACTION, "slug")
        pb.blank()

        i = 0
        while i < len(items):
            kind, x, text = items[i]
            if kind == "blank":
                pb.blank(); i += 1; continue
            # Keep a cue with at least its first dialogue/paren line.
            if kind == "cue":
                block_len = 1
                j = i + 1
                while j < len(items) and items[j][0] in ("paren", "dialogue"):
                    block_len += 1; j += 1
                if pb.remaining() < min(block_len, 3):
                    pb.new_page()
            if pb.remaining() < 1:
                pb.new_page()
            pb.write(text, x, kind)
            i += 1

    # Add a page number footer on every page after the title page? Not needed.

    os.makedirs(OUT_PAGES, exist_ok=True)
    os.makedirs(OUT_FIXTURES, exist_ok=True)

    pdf_path = os.path.join(OUT_DEMO, "sample-script.pdf")
    doc.save(pdf_path)

    # Render JPEG page images + write layout.json
    layout = {"pages": []}
    for idx, page in enumerate(doc):
        pix = page.get_pixmap(dpi=110)
        pix.save(os.path.join(OUT_PAGES, f"page-{idx + 1:02d}.jpg"))
        lines = pb.lines[idx] if idx < len(pb.lines) else []
        layout["pages"].append({"page": idx + 1, "width": PAGE_W, "height": PAGE_H, "lines": lines})

    with open(os.path.join(OUT_DEMO, "layout.json"), "w", encoding="utf-8") as f:
        json.dump(layout, f, ensure_ascii=False, indent=1)

    # Authored golden breakdown (eighths get filled in by scripts/make_golden.mjs)
    golden = {
        "title": "The Last Bus Home",
        "scenes": [
            {
                "number": s["number"],
                "heading": s["heading"],
                "position": scene_positions[s["number"]],
                **s["golden"],
            }
            for s in SCENES
        ],
    }
    with open(os.path.join(OUT_FIXTURES, "sample-golden.source.json"), "w", encoding="utf-8") as f:
        json.dump(golden, f, ensure_ascii=False, indent=1)

    print(f"pages={len(doc)} lines={sum(len(p['lines']) for p in layout['pages'])} -> {pdf_path}")


if __name__ == "__main__":
    build()
