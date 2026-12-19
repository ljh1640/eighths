#!/usr/bin/env python3
"""Render a screenplay PDF into page images + text layout for Eighths.

Usage:
    python3 cli/render_pages.py <script.pdf> <outdir> [--dpi 110] [--first-page N] [--last-page N]

Writes:
    <outdir>/pages/page-01.jpg ...
    <outdir>/layout.json   {"pages": [{"page":1,"width":612,"height":792,"lines":[{"y":..,"x":..,"text":".."}]}]}

Requires PyMuPDF (pip install pymupdf).
"""

import argparse
import json
import os
import sys

try:
    import pymupdf as fitz
except ImportError:
    try:
        import fitz
    except ImportError:
        sys.stderr.write("Eighths needs PyMuPDF to read a PDF: pip install pymupdf\n")
        sys.exit(2)


def extract_lines(page):
    lines = []
    data = page.get_text("dict")
    for block in data.get("blocks", []):
        if block.get("type", 0) != 0:
            continue
        for line in block.get("lines", []):
            text = "".join(span.get("text", "") for span in line.get("spans", []))
            text = text.replace("\u00a0", " ").rstrip()
            if not text.strip():
                continue
            x0, y0 = line["bbox"][0], line["bbox"][1]
            lines.append({"y": round(float(y0), 2), "x": round(float(x0), 2), "text": text.strip()})
    # Reading order: top to bottom, then left to right on the same baseline.
    lines.sort(key=lambda l: (round(l["y"] / 3.0), l["x"]))
    return lines


def main():
    ap = argparse.ArgumentParser(description="Render a screenplay PDF for Eighths")
    ap.add_argument("pdf")
    ap.add_argument("outdir")
    ap.add_argument("--dpi", type=int, default=110)
    ap.add_argument("--first-page", type=int, default=1)
    ap.add_argument("--last-page", type=int, default=0)
    args = ap.parse_args()

    doc = fitz.open(args.pdf)
    total = len(doc)
    last = args.last_page if args.last_page > 0 else total
    pages_dir = os.path.join(args.outdir, "pages")
    os.makedirs(pages_dir, exist_ok=True)

    layout = {"pages": []}
    index = 0
    for page_number in range(max(1, args.first_page), min(total, last) + 1):
        page = doc[page_number - 1]
        index += 1
        pix = page.get_pixmap(dpi=args.dpi)
        pix.save(os.path.join(pages_dir, f"page-{index:02d}.jpg"))
        layout["pages"].append({
            "page": index,
            "sourcePage": page_number,
            "width": round(float(page.rect.width), 2),
            "height": round(float(page.rect.height), 2),
            "lines": extract_lines(page),
        })

    with open(os.path.join(args.outdir, "layout.json"), "w", encoding="utf-8") as f:
        json.dump(layout, f, ensure_ascii=False, indent=1)

    n_lines = sum(len(p["lines"]) for p in layout["pages"])
    print(json.dumps({"pages": index, "lines": n_lines, "outdir": args.outdir}))


if __name__ == "__main__":
    main()
