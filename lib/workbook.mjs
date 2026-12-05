// Project 000 · `project000 workbook` — WORKBOOK.md → native Word (.docx) in Word Premium Style v3.1.
// Zero dependencies, cross-platform: Node.js >= 22 built-ins only (hand-built OOXML + PKZIP via node:zlib).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseArgs } from 'node:util';

const SAFE_URL = /^https?:\/\//i;
const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

export function escapeXml(text) {
  return String(text ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

// ── ZIP (PKZIP, deflate, deterministic 1980-01-01 timestamps) ──────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4); // version needed
    lh.writeUInt16LE(0x0800, 6); // UTF-8 names
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt16LE(0x0000, 10); // time
    lh.writeUInt16LE(0x0021, 12); // date 1980-01-01
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4); // version made by
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0x0000, 12);
    ch.writeUInt16LE(0x0021, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42); // extra/comment/disk/attrs stay 0
    locals.push(lh, nameBuf, comp);
    centrals.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

// ── Markdown → blocks ─────────────────────────────────────────────────────────────────────────
const RE = {
  fence: /^\s*```/,
  heading: /^(#{1,6})\s+(.*?)\s*#*\s*$/,
  hr: /^\s*(?:-{3,}|\*{3,})\s*$/,
  quote: /^\s*>/,
  ul: /^\s*[-*]\s+(.*)$/,
  ol: /^\s*\d+[.)]\s+(.*)$/,
  tableSep: /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/,
};

function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim());
}

function isTableStart(lines, i) {
  return lines[i].trim().startsWith('|') && i + 1 < lines.length && lines[i + 1].includes('-') && RE.tableSep.test(lines[i + 1]);
}

function startsBlock(lines, i) {
  const l = lines[i];
  return RE.fence.test(l) || RE.heading.test(l) || RE.hr.test(l) || RE.quote.test(l) || RE.ul.test(l) || RE.ol.test(l) || isTableStart(lines, i);
}

export function parseMarkdown(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (RE.fence.test(line)) {
      const body = [];
      i++;
      while (i < lines.length && !RE.fence.test(lines[i])) body.push(lines[i++]);
      i++; // skip closing fence (or EOF)
      blocks.push({ type: 'code', text: body.join('\n') });
      continue;
    }
    const h = line.match(RE.heading);
    if (h) {
      blocks.push({ type: 'heading', level: Math.min(h[1].length, 3), text: h[2] });
      i++;
      continue;
    }
    if (RE.hr.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }
    if (RE.quote.test(line)) {
      const inner = [];
      while (i < lines.length && RE.quote.test(lines[i])) inner.push(lines[i++].replace(/^\s*>\s?/, ''));
      const first = (inner.find((l) => l.trim()) ?? '').trim();
      let kind = 'note';
      if (/^\*\*in short/i.test(first)) kind = 'in-short';
      else if (/^\*\*where it stands/i.test(first)) kind = 'status';
      blocks.push({ type: 'box', kind, blocks: parseMarkdown(inner.join('\n')) });
      continue;
    }
    if (isTableStart(lines, i)) {
      const head = splitRow(lines[i]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const r = splitRow(lines[i++]);
        rows.push(head.map((_, c) => r[c] ?? ''));
      }
      blocks.push({ type: 'table', head, rows });
      continue;
    }
    const listType = RE.ul.test(line) ? 'ul' : RE.ol.test(line) ? 'ol' : null;
    if (listType) {
      const re = RE[listType];
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(re);
        if (m) items.push(m[1]);
        else if (items.length && /^\s{2,}\S/.test(lines[i]) && !startsBlock(lines, i)) items[items.length - 1] += ` ${lines[i].trim()}`;
        else break;
        i++;
      }
      if (listType === 'ol') blocks.push({ type: 'ol', items });
      else {
        blocks.push({
          type: 'ul',
          items: items.map((t) => {
            const c = t.match(/^\[([ xX])\]\s+(.*)$/);
            return c ? { text: c[2], check: c[1] === ' ' ? 'open' : 'done' } : { text: t, check: null };
          }),
        });
      }
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && (para.length === 0 || !startsBlock(lines, i))) para.push(lines[i++].trim());
    blocks.push({ type: 'paragraph', text: para.join(' ') });
  }
  return blocks;
}

// Inline Markdown → runs. Leftmost match wins, so a code span that starts first keeps its `**` literal.
const INLINE = /`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*(?=\S)(.+?)\*\*|(?<![*\w])\*(?=[^\s*])([^*]+?)\*(?!\*)/;

export function parseInline(text) {
  const runs = [];
  let s = String(text ?? '');
  while (s) {
    const m = s.match(INLINE);
    if (!m) {
      runs.push({ text: s });
      break;
    }
    if (m.index > 0) runs.push({ text: s.slice(0, m.index) });
    if (m[1] !== undefined) runs.push({ text: m[1], code: true });
    else if (m[2] !== undefined) {
      const safe = SAFE_URL.test(m[3]);
      for (const r of parseInline(m[2])) runs.push(safe ? { ...r, link: true } : r);
    } else if (m[4] !== undefined) for (const r of parseInline(m[4])) runs.push({ ...r, bold: true });
    else for (const r of parseInline(m[5])) runs.push({ ...r, italic: true });
    s = s.slice(m.index + m[0].length);
  }
  return runs.filter((r) => r.text);
}

// ── Word Premium Style v3.1 palettes ──────────────────────────────────────────────────────────
const PALETTES = {
  light: {
    page: null, heading: '0B1220', ink: '1F2937', muted: '6B7280', line: 'E5E7EB',
    eyebrow: '3B82F6', accentRule: '3B82F6', link: '1D4ED8',
    shortBg: 'EFF6FF', shortBar: '3B82F6', shortLead: '1D4ED8',
    statusBg: 'F3F4F6', statusBar: '9CA3AF', statusLead: '0B1220',
    thBg: '0B1220', thInk: 'FFFFFF', rowOdd: 'FFFFFF', rowEven: 'F9FAFB',
    codeBg: '0B1220', codeInk: 'F9FAFB', inlineBg: 'F3F4F6', inlineInk: '0B1220',
  },
  dark: {
    page: '0E1117', heading: 'F3F4F6', ink: 'E5E7EB', muted: '9CA3AF', line: '2B3442',
    eyebrow: '60A5FA', accentRule: '60A5FA', link: '60A5FA',
    shortBg: '15233A', shortBar: '60A5FA', shortLead: '60A5FA',
    statusBg: '1A202A', statusBar: '6B7280', statusLead: 'F3F4F6',
    thBg: '263042', thInk: 'F3F4F6', rowOdd: '12171F', rowEven: '171D27',
    codeBg: '161B22', codeInk: 'E5E7EB', inlineBg: '1A202A', inlineInk: 'E5E7EB',
  },
};

const CONTENT_W = 9412;
const SANS = 'Aptos';
const SERIF = 'Georgia';
const MONO = 'Courier New';
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// ── OOXML primitives (child order follows the ECMA-376 schema so Word never offers repair) ─────
function rPr({ font, bold, italic, color, spacing, sz, shd }) {
  let x = '';
  if (font) x += `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>`;
  if (bold) x += '<w:b/><w:bCs/>';
  if (italic) x += '<w:i/><w:iCs/>';
  if (color) x += `<w:color w:val="${color}"/>`;
  if (spacing) x += `<w:spacing w:val="${spacing}"/>`;
  if (sz) x += `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`;
  if (shd) x += `<w:shd w:val="clear" w:color="auto" w:fill="${shd}"/>`;
  return x ? `<w:rPr>${x}</w:rPr>` : '';
}

function run(text, props = {}) {
  return `<w:r>${rPr(props)}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function border(side, color, sz, space = 1) {
  return `<w:${side} w:val="single" w:sz="${sz}" w:space="${space}" w:color="${color}"/>`;
}

function para(runsXml, { keepNext, bdr, before = 0, after = 120, line = 288, ind, jc, markSz } = {}) {
  let x = '';
  if (keepNext) x += '<w:keepNext/>';
  if (bdr) x += `<w:pBdr>${bdr}</w:pBdr>`;
  x += `<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="auto"/>`;
  if (ind) x += ind;
  if (jc) x += `<w:jc w:val="${jc}"/>`;
  if (markSz) x += `<w:rPr><w:sz w:val="${markSz}"/><w:szCs w:val="${markSz}"/></w:rPr>`;
  return `<w:p><w:pPr>${x}</w:pPr>${runsXml}</w:p>`;
}

// Inline runs on top of a base style; `lead` recolors a bold opening run (callout lead-ins).
function inlineRuns(text, base, p, lead) {
  return parseInline(text)
    .map((r, idx) => {
      if (r.code) return run(r.text, { font: MONO, sz: 18, color: p.inlineInk, shd: p.inlineBg, bold: r.bold, italic: r.italic });
      let color = base.color;
      if (r.link) color = p.link;
      else if (lead && idx === 0 && r.bold) color = lead;
      else if (base.boldColor && r.bold) color = base.boldColor;
      return run(r.text, { font: base.font, sz: base.sz, color, bold: base.bold || r.bold, italic: base.italic || r.italic });
    })
    .join('');
}

const NO_BORDERS = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="none" w:sz="0" w:space="0" w:color="auto"/>`).join('');

function tbl(width, cols, borders, rowsXml) {
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders>` +
    `<w:tblLayout w:type="fixed"/><w:tblLook w:val="0000" w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr>` +
    `<w:tblGrid>${cols.map((c) => `<w:gridCol w:w="${c}"/>`).join('')}</w:tblGrid>${rowsXml}</w:tbl>`
  );
}

function tc(width, fill, mar, content, tcBorders = '') {
  // A cell must end with a paragraph (nested tables are followed by an empty one).
  const body = content.endsWith('</w:tbl>') || !content ? `${content}<w:p/>` : content;
  return (
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${tcBorders ? `<w:tcBorders>${tcBorders}</w:tcBorders>` : ''}` +
    `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` +
    `<w:tcMar><w:top w:w="${mar[0]}" w:type="dxa"/><w:left w:w="${mar[3]}" w:type="dxa"/><w:bottom w:w="${mar[2]}" w:type="dxa"/><w:right w:w="${mar[1]}" w:type="dxa"/></w:tcMar>` +
    `</w:tcPr>${body}</w:tc>`
  );
}

const spacer = () => para('', { before: 0, after: 120, line: 240, markSz: 8 });

function plain(text) {
  return parseInline(text).map((r) => r.text).join('');
}

// Column widths: sqrt of the longest cell per column, so narrow status columns don't steal description space.
function columnWidths(head, rows, total) {
  const weights = head.map((h, c) => Math.sqrt(Math.min(Math.max(...[h, ...rows.map((r) => r[c])].map((t) => plain(t).length), 4), 400)));
  const sum = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => Math.floor((total * w) / sum));
  widths[widths.length - 1] += total - widths.reduce((a, b) => a + b, 0);
  return widths;
}

function renderBlocks(blocks, p, ctx) {
  const out = [];
  const width = ctx.width;
  const body = { font: SANS, sz: 21, color: p.ink };
  blocks.forEach((b, idx) => {
    if (b.type === 'heading') {
      if (b.level === 1) {
        if (ctx.top && !ctx.seenTitle) {
          ctx.seenTitle = true;
          const name = b.text.match(/^(.*?)\s*[—–-]\s*Project Workbook\s*$/i)?.[1];
          const eyebrow = name ? `${plain(name).toUpperCase()} · PROJECT WORKBOOK` : 'PROJECT WORKBOOK';
          out.push(para(run(eyebrow, { font: SANS, bold: true, color: p.eyebrow, spacing: 40, sz: 16 }), { after: 60, keepNext: true }));
          const next = blocks[idx + 1];
          if (next?.type === 'paragraph' && /^\*\*(?:Version|Last Updated):\*\*/i.test(next.text)) ctx.meta = next;
        }
        out.push(para(inlineRuns(b.text, { font: SERIF, sz: 56, color: p.heading, bold: true }, p), {
          keepNext: true, bdr: border('bottom', p.accentRule, 8, 8), before: 0, after: 160, line: 240,
        }));
      } else if (b.level === 2) {
        out.push(para(inlineRuns(b.text, { font: SERIF, sz: 30, color: p.heading, bold: true }, p), {
          keepNext: true, bdr: border('bottom', p.line, 4, 4), before: 280, after: 100, line: 240,
        }));
      } else {
        out.push(para(inlineRuns(b.text, { font: SERIF, sz: 24, color: p.heading, bold: true }, p), { keepNext: true, before: 200, after: 80, line: 240 }));
      }
    } else if (b.type === 'paragraph') {
      const runs = parseInline(b.text);
      if (b === ctx.meta) {
        out.push(para(inlineRuns(b.text, { font: SANS, sz: 19, color: p.muted, boldColor: p.heading }, p), { after: 200 }));
      } else if (runs.length && runs.every((r) => r.italic)) {
        out.push(para(inlineRuns(b.text, { font: SANS, sz: 18, color: p.muted }, p), { after: ctx.inBox ? 0 : 120 }));
      } else {
        const lead = ctx.lead && idx === 0 ? ctx.lead : null;
        out.push(para(inlineRuns(b.text, body, p, lead), { after: ctx.inBox ? 80 : 120 }));
      }
    } else if (b.type === 'hr') {
      out.push(para('', { bdr: border('top', p.line, 4, 1) + border('bottom', p.line, 4, 1), before: 120, after: 120, line: 240, markSz: 4 }));
    } else if (b.type === 'ul' || b.type === 'ol') {
      const after = ctx.inBox ? 60 : 80;
      b.items.forEach((item, n) => {
        let prefix;
        let text = item;
        if (b.type === 'ol') prefix = run(`${n + 1}. `, { ...body });
        else {
          text = item.text;
          if (item.check === 'done') prefix = run('☑ ', { font: SANS, sz: 21, bold: true, color: p.eyebrow });
          else if (item.check === 'open') prefix = run('☐ ', { font: SANS, sz: 21, color: p.muted });
          else prefix = run('• ', { ...body });
        }
        out.push(para(prefix + inlineRuns(text, body, p), { after, ind: '<w:ind w:left="360" w:hanging="220"/>' }));
      });
    } else if (b.type === 'code') {
      const lines = b.text.split('\n').map((l) => para(run(l, { font: MONO, sz: 18, color: p.codeInk }), { after: 0, line: 240 }));
      out.push(tbl(width, [width], NO_BORDERS, `<w:tr><w:trPr><w:cantSplit/></w:trPr>${tc(width, p.codeBg, [140, 180, 140, 180], lines.join(''))}</w:tr>`), spacer());
    } else if (b.type === 'table') {
      const widths = columnWidths(b.head, b.rows, width);
      const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => border(s, p.line, 4, 0)).join('');
      const mar = [100, 140, 100, 140];
      const cellPara = (t, base) => para(inlineRuns(t, base, p), { after: 0, line: 264 });
      const head = b.head.map((h, c) => tc(widths[c], p.thBg, mar, cellPara(h, { font: SANS, sz: 20, color: p.thInk, bold: true }))).join('');
      let rowsXml = `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${head}</w:tr>`;
      b.rows.forEach((r, n) => {
        const fill = n % 2 === 0 ? p.rowOdd : p.rowEven;
        rowsXml += `<w:tr><w:trPr><w:cantSplit/></w:trPr>${r.map((t, c) => tc(widths[c], fill, mar, cellPara(t, { font: SANS, sz: 19, color: p.ink }))).join('')}</w:tr>`;
      });
      out.push(tbl(width, widths, borders, rowsXml), spacer());
    } else if (b.type === 'box') {
      const isShort = b.kind === 'in-short';
      const fill = isShort ? p.shortBg : p.statusBg;
      const bar = isShort ? p.shortBar : p.statusBar;
      const inner = renderBlocks(b.blocks, p, { width: width - 400, inBox: true, lead: isShort ? p.shortLead : p.statusLead });
      const tcB = `${'<w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>'}${border('left', bar, 24, 0)}<w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>`;
      out.push(tbl(width, [width], NO_BORDERS, `<w:tr><w:trPr><w:cantSplit/></w:trPr>${tc(width, fill, [140, 180, 140, 220], inner, tcB)}</w:tr>`), spacer());
    }
  });
  return out.join('');
}

function footerXml(p, title, version, date) {
  const base = { font: SANS, sz: 16, color: p.muted };
  const lead = [plain(title ?? ''), version, date].filter(Boolean).join(' · ');
  const fld = (t) => `<w:r>${rPr(base)}<w:fldChar w:fldCharType="${t}"/></w:r>`;
  const page =
    fld('begin') + `<w:r>${rPr(base)}<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>` + fld('separate') + run('1', base) + fld('end');
  return `${XML_HEAD}<w:ftr ${NS}>${para(run(`${lead ? `${lead} · ` : ''}Page `, base) + page, { after: 0, line: 240, jc: 'center' })}</w:ftr>`;
}

function stylesXml(p) {
  const font = `<w:rFonts w:ascii="${SANS}" w:hAnsi="${SANS}" w:eastAsia="${SANS}" w:cs="${SANS}"/>`;
  return (
    `${XML_HEAD}<w:styles ${NS}>` +
    `<w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:spacing w:after="120" w:line="288" w:lineRule="auto"/></w:pPr>` +
    `<w:rPr>${font}<w:color w:val="${p.ink}"/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:style>` +
    `</w:styles>`
  );
}

const SETTINGS_XML =
  `${XML_HEAD}<w:settings ${NS}><w:displayBackgroundShape/><w:defaultTabStop w:val="720"/>` +
  `<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;

const CONTENT_TYPES =
  `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
  '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>' +
  '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
  '</Types>';

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const ROOT_RELS =
  `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`;
const DOC_RELS =
  `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/>` +
  `<Relationship Id="rId2" Type="${REL}/settings" Target="settings.xml"/>` +
  `<Relationship Id="rId3" Type="${REL}/footer" Target="footer1.xml"/></Relationships>`;

export function buildDocx(markdown, { theme = 'light', title, version, date } = {}) {
  const p = PALETTES[theme];
  if (!p) throw new Error(`unknown theme: ${theme}`);
  const md = String(markdown ?? '');
  const docTitle = title ?? md.match(/^#\s+(.+?)\s*$/m)?.[1] ?? 'Project Workbook';
  const ver = version ?? md.match(/\*\*Version:\*\*\s*([^\s·*|]+)/i)?.[1];
  const day = date ?? md.match(/\*\*Last Updated:\*\*\s*([^\s·*|]+)/i)?.[1];
  const body = renderBlocks(parseMarkdown(md), p, { width: CONTENT_W, top: true });
  const sect =
    '<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1247" w:right="1247" w:bottom="1247" w:left="1247" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';
  const document = `${XML_HEAD}<w:document ${NS}>${p.page ? `<w:background w:color="${p.page}"/>` : ''}<w:body>${body}${sect}</w:body></w:document>`;
  return buildZip([
    { name: '[Content_Types].xml', data: CONTENT_TYPES },
    { name: '_rels/.rels', data: ROOT_RELS },
    { name: 'word/_rels/document.xml.rels', data: DOC_RELS },
    { name: 'word/document.xml', data: document },
    { name: 'word/styles.xml', data: stylesXml(p) },
    { name: 'word/settings.xml', data: SETTINGS_XML },
    { name: 'word/footer1.xml', data: footerXml(p, docTitle, ver, day) },
  ]);
}

// ── CLI ───────────────────────────────────────────────────────────────────────────────────────
function sanitize(s) {
  return (String(s ?? '').match(/[A-Za-z0-9]+/g) ?? []).join('_');
}

export function deriveSlug(markdown, fallbackName) {
  const m = String(markdown ?? '').match(/^#\s+(.+?)\s*$/m);
  const heading = m ? m[1].replace(/\s*(?:[—–-]\s*)?Project Workbook\s*$/i, '') : '';
  return sanitize(heading) || sanitize(fallbackName) || 'Project';
}

function fail(msg) {
  console.error(`ERROR  ${msg}`);
  return 1;
}

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err;
  }
}

function darkSibling(p) {
  return /\.docx$/i.test(p) ? `${p.slice(0, -5)}_dark${p.slice(-5)}` : `${p}_dark.docx`;
}

export function exportWorkbook(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { out: { type: 'string' }, dark: { type: 'boolean' }, both: { type: 'boolean' }, 'dry-run': { type: 'boolean' } },
    });
  } catch (err) {
    return fail(err.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) return fail('workbook takes at most one [target-dir]. See --help.');
  if (values.dark && values.both) return fail('choose either --dark or --both, not both');

  const target = path.resolve(positionals[0] ?? '.');
  const targetStat = lstatOrNull(target);
  if (!targetStat) return fail(`target directory not found: ${target}`);
  if (targetStat.isSymbolicLink()) return fail(`target is a symlink (refusing to follow): ${target}`);
  if (!targetStat.isDirectory()) return fail(`target is not a directory: ${target}`);

  const source = path.join(target, 'WORKBOOK.md');
  const sourceStat = lstatOrNull(source);
  if (!sourceStat) return fail(`WORKBOOK.md not found in ${target}`);
  if (sourceStat.isSymbolicLink()) return fail(`WORKBOOK.md is a symlink (refusing to follow): ${source}`);
  if (!sourceStat.isFile()) return fail(`WORKBOOK.md is not a regular file: ${source}`);

  let outPath = null;
  if (values.out !== undefined) {
    const raw = values.out.trim();
    if (!raw) return fail('--out must not be empty');
    outPath = path.resolve(raw.startsWith('~/') ? path.join(os.homedir(), raw.slice(2)) : raw);
  }

  const markdown = fs.readFileSync(source, 'utf8');
  const slug = deriveSlug(markdown, path.basename(target));
  const title = markdown.match(/^#\s+(.+?)\s*$/m)?.[1] ?? 'Project Workbook';

  let lightPath;
  let darkPath;
  if (outPath) {
    lightPath = outPath;
    darkPath = values.both ? darkSibling(outPath) : outPath;
  } else {
    const dir = path.join(target, 'exports');
    const st = lstatOrNull(dir);
    if (st?.isSymbolicLink()) return fail(`exports is a symlink (refusing to follow): ${dir}`);
    if (st && !st.isDirectory()) return fail(`exports exists and is not a directory: ${dir}`);
    lightPath = path.join(dir, `${slug}_Workbook.docx`);
    darkPath = path.join(dir, `${slug}_Workbook_dark.docx`);
  }

  let editions = [{ theme: 'light', out: lightPath }];
  if (values.dark) editions = [{ theme: 'dark', out: darkPath }];
  else if (values.both) editions.push({ theme: 'dark', out: darkPath });

  for (const { out } of editions) {
    if (out === source) return fail(`refusing to overwrite the source WORKBOOK.md: ${out}`);
    const st = lstatOrNull(out);
    if (st?.isSymbolicLink()) return fail(`output is a symlink (refusing to follow): ${out}`);
    if (st?.isDirectory()) return fail(`output is an existing directory: ${out}`);
    // Walk up to the nearest existing ancestor: recursive mkdir would follow it if it were a symlink.
    let anc = path.dirname(out);
    let ancStat = lstatOrNull(anc);
    while (!ancStat && path.dirname(anc) !== anc) ancStat = lstatOrNull((anc = path.dirname(anc)));
    if (ancStat?.isSymbolicLink()) return fail(`output parent is a symlink (refusing to follow): ${anc}`);
    if (ancStat && !ancStat.isDirectory()) return fail(`output parent is not a directory: ${anc}`);
  }

  if (values['dry-run']) {
    for (const { theme, out } of editions) console.log(`DRY-RUN EXPORT  ${theme}  →  ${out}`);
    return 0;
  }

  for (const { theme, out } of editions) {
    const buf = buildDocx(markdown, { theme, title });
    fs.mkdirSync(path.dirname(out), { recursive: true });
    try {
      const fd = fs.openSync(out, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | O_NOFOLLOW, 0o644);
      try {
        fs.writeFileSync(fd, buf);
      } finally {
        fs.closeSync(fd);
      }
    } catch (err) {
      if (err.code === 'ELOOP') return fail(`output is a symlink (refusing to follow): ${out}`);
      return fail(`failed writing ${out}: ${err.message}`);
    }
    console.log(`EXPORT  ${theme}  →  ${out} (${buf.length} bytes)`);
  }
  return 0;
}
