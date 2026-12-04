# Project 000 · Word Premium Style v3.1

Locked by David on 26 November 2026 at 02:19 ("go for b ... this will be the locked pre set from now on for word files of this type of things"). One style for every Word file made for David from a locked Claude Doc, in any project, by Claude or Codex.

It replaces: the Word Premium preset v3.0 draft of Trench Dev Intel (25 Nov 2026), the Apple-style manual pack v1.0 (Jul 2026) and the older "Fusion" preset v2.0 (Oct 2026).
What changed from v3.0: the calm look (option B) chosen by David; the old "Capisco" block names replaced by plain ones; one everyday comparison at most, on the one-page part only; project-only rules moved to project add-ons.

How to use it: paste this whole text into the chat before asking for a Word file ("make the Word file in our premium style"). Look once at `03_Sample_page_style_B.png`.

## 1. Goal

A calm, premium founder book that can also be checked. Beautiful enough to show an investor, simple enough for someone new, honest enough to review: every tick and every number can be traced to a file.

## 2. When a Word file is made

- Only from a Claude Doc that David has locked. The Claude Doc stays the one source; the Word file is never edited by hand.
- Only for documents that leave the project or must live offline: investors, partners, printing, a file to send. Working notes, plans and reviews stay Claude Docs.
- Always two editions from one build, with the same pages: `<Topic>_v<x.y>.docx` (light: print, PDF, sharing) and `<Topic>_v<x.y>_dark.docx` (dark: reading on screen).
- The cover says which Claude Doc revision it was made from. A later change goes into the Claude Doc first, then a new Word version is made; the old files go to `_to_delete/`.

## 3. Page

- A4 portrait, margins 2.2 cm all round. Footer, muted and centred: `<title> · v<version> · <date> · Page N`.
- Fonts: headings Georgia (bold, navy); body Aptos 10.5 pt, ink; code Courier New 9 pt. Line spacing 1.2.
- Sizes: title 32 pt · part title 22 pt · Heading 2 14 pt · subtitle Georgia 11 pt muted · eyebrow Aptos 8 pt bold blue, capitals, letter-spaced · box and table text 10 pt · captions 8 pt italic muted.

## 4. Colours (light edition, hex). A colour always means the same thing

- navy 0B1220: headings, table header row · ink 1F2937: body · muted 6B7280: subtitles, captions, footer, "How to read it"
- blue 3B82F6, tint EFF6FF: the main thing, "In short", eyebrows
- grey bar 9CA3AF, tint F3F4F6: "Where it stands", the cover's status block
- amber B77F0B (text) / F2B544 (bar): the word "Invented" on an invented example
- red EF4444: a safety warning, only where one is needed
- lines E5E7EB; alternating table rows F9FAFB / white
- In pictures, the same grammar as the Claude Doc: blue outline with light fill = the main thing, ours, the same everywhere; orange outline = what differs, a risk, a stop; grey band = shared or underneath; dashed = not built.

## 5. Blocks (option B, the calm look)

Only two kinds of box exist. Everything else is clean text.

- **"In short" box:** pale blue tint, 3 pt blue bar on the left, the bold label "In short" in blue, then 2 to 4 sentences with the answer first.
- **"Where it stands" box:** pale grey tint, 3 pt grey bar, bold label "Where it stands · <date>" in navy, then what is proven, in use, or only planned, said plainly.
- **Bold lead-ins** for everything else, as the first words of a normal paragraph: "Why it exists.", "Example.", "Plain explanation.", "Built with.", "Decided.", "Waits.", "With thanks."
- **Invented example:** a normal paragraph that starts with "Invented example." with "Invented" in amber. Nothing invented anywhere else.
- No other coloured boxes, and no table cells used as coloured boxes.

**Cover:** eyebrow (project), title, one-sentence promise under a thin blue rule, the North Star in an "In short" box, then a plain four-row table (Prepared for / Version and source revision / Status / As of), then a "Where it stands" box with the checklist: `[x]` only for what a file, fingerprint or receipt proves, `[ ]` for open work; last line always "A tick means a file or a receipt proves it; an empty box is work, not a wish." The first page says what the document is, who it is for, its status and the next action.

**Contents:** part numbers in blue, titles in ink. No page numbers needed.

**The one-page part:** two or three short paragraphs, then four plain lines (Core idea / Main user / Main output / Success signal), then "Decided." and "Waits." as two separate bold-lead paragraphs. This is the only place for a "Plain explanation": one everyday comparison (a kitchen, a workshop, a library). Never from the owner's chat metaphor world (no boats or yachts in a board document), and never inside a picture. The parts themselves stay literal.

**Every part, in this order:** eyebrow "PART n" → Georgia title → muted one-line subtitle with a thin grey rule → "In short" box → the picture → "How to read it." (small, muted, right under its picture) → short paragraphs, each opening with a few bold words → "Example." from the project's own field (a real case first) → "Built with." only in documents builders will read → "Where it stands" box.

**Pictures:** taken from the locked Claude Doc. The title inside the picture states the finding, not the topic. Full text width (16.6 cm); a tall picture may be up to 23 cm; never shrink a picture below 85 % of its natural size or below 10 cm. Caption under it: `<what it is> · <one detail>`, 8 pt italic muted. Light edition: the light picture; dark edition: the same picture made dark (lightness flipped, every colour keeps its hue).

**Tables:** only for a real comparison or a lookup. Navy header row with white bold text, alternating light rows, thin grey lines, header row repeats on a new page, rows never split.

**Code or workflow blocks:** navy background, Courier New 9 pt, white text.

**At the end:** a receipts table (file · SHA-256 first 16 · bytes · last written, read from the files that day), then "Reality check.": one real question and its honest answer.

## 6. Page flow: the 80 % rule (David, 25 Nov 2026)

- Every page except the last is at least 80 % full. A page holding one small box is a failure.
- Parts do not start on a new page. Only the cover ends with a page break; everything else flows.
- A part may split across pages, but smoothly: eyebrow, title and subtitle stay with their "In short"; a picture stays with its caption; "How to read it" stays with its picture.
- When a picture would leave a hole: (a) shrink it to the space left, only if it stays above its minimum size; (b) otherwise let one to three short paragraphs of the part come before it; (c) never pad with empty lines and never shrink text or margins.
- Check it, do not guess it: render to PDF, measure each page, fix, render again. LibreOffice uses Gelasio for Georgia and Inter for Aptos, so Word on a Mac breaks pages almost, not exactly, the same: leave a small margin and say so. Judge the final flow in Word itself.

## 7. Writing (the house voice)

- Result first, then the proof, then one next action. Explain why before what.
- Plain words for someone with no technical background; a special word gets a short explanation the first time.
- Short sentences, paragraphs of three sentences at most.
- A number always carries what it counts and where it comes from.
- Roles: who builds, who reviews, who decides; the owner decides. A document shown outside the project is reviewed first.
- **Project add-ons:** a project may add its own rules in a short add-on kept with the project. Example, the crypto research projects: every coin named carries its contract address and a DexScreener link; research only, no trading, no keys, no personal advice.

## 8. Dark edition

- Word's own Dark Mode only changes the screen; pictures stay white. So the dark edition is built as its own file, same pages.
- Colours (same roles as section 4): page 0E1117 · headings F3F4F6 · body E5E7EB · muted 9CA3AF · blue 60A5FA, tint 15233A · grey bar 6B7280, tint 1A202A · amber F2B544 · table header 263042, rows 12171F / 171D27 · lines 2B3442.
- Read it with Word's page mode set to light, so Word does not shift the colours twice. Print or share the light edition.

## 9. Files and names

- `<Topic>_v<major.minor>.docx` and `<Topic>_v<major.minor>_dark.docx`; a new version replaces the old one (old files to `_to_delete/`, never left beside the new).
- Before delivery: the file passes a format check, every page is looked at in a render, the 80 % rule holds, both editions have the same pages.

## 10. Quality checklist

Clarity: a non-technical reader understands every page. · Calm: two kinds of box, no clutter. · Structure: pictures and tables reduce confusion. · Honesty: every tick and number traced to a file. · Practical: the next step is named. · Page flow: the 80 % rule holds and splits are smooth. · Same family: the Word book looks like its Claude Doc.

## Build kit

The reference build kit is Trench Dev Intel's `03_BUILDER_Word/` of 25 Nov 2026 (build.js, fill.py, tune.py, darken.py). It must be updated to the calm look and the new block names before reuse; building a Word book is per-document work, not one click.
