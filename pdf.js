// Tiny PDF writer: A4 pages, Helvetica text, lines, filled boxes, polylines. Enough for Fit Log reports, no library.
const W1252 = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };
function enc(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    let c = ch.codePointAt(0);
    if (W1252[ch]) c = W1252[ch];
    else if (ch === '→') { out += '->'; continue; }
    else if (c > 255) c = 63; // '?'
    const b = String.fromCharCode(c);
    out += b === '(' || b === ')' || b === '\\' ? '\\' + b : b;
  }
  return out;
}
// Helvetica average widths (per 1000 em) — good enough for wrapping and right-aligning.
const narrow = 'iljtf.,;:\'!|I ()[]-r';
const wide = 'mwMW@%';
export function textWidth(s, size, bold = false) {
  let w = 0;
  for (const ch of String(s ?? '')) w += narrow.includes(ch) ? 0.28 : wide.includes(ch) ? 0.83 : /[A-Z0-9]/.test(ch) ? 0.64 : 0.53;
  return w * size * (bold ? 1.05 : 1);
}

export class Pdf {
  constructor() { this.W = 595.28; this.H = 841.89; this.pages = []; this.addPage(); }
  addPage() { this.ops = []; this.pages.push(this.ops); this.y = 50; return this; }
  // y is measured from the TOP of the page, like a screen.
  color(hex, stroke = false) {
    const n = parseInt(hex.slice(1), 16);
    this.ops.push(`${((n >> 16) & 255) / 255} ${((n >> 8) & 255) / 255} ${(n & 255) / 255} ${stroke ? 'RG' : 'rg'}`);
    return this;
  }
  text(x, y, s, size = 10, { bold = false, color = '#111827', align = 'left' } = {}) {
    if (align === 'right') x -= textWidth(s, size, bold);
    if (align === 'center') x -= textWidth(s, size, bold) / 2;
    this.color(color);
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${(this.H - y).toFixed(2)} Td (${enc(s)}) Tj ET`);
    return this;
  }
  line(x1, y1, x2, y2, color = '#d1d5db', w = 0.6) {
    this.color(color, true);
    this.ops.push(`${w} w ${x1.toFixed(2)} ${(this.H - y1).toFixed(2)} m ${x2.toFixed(2)} ${(this.H - y2).toFixed(2)} l S`);
    return this;
  }
  rect(x, y, w, h, fill = '#f3f4f6') {
    this.color(fill);
    this.ops.push(`${x.toFixed(2)} ${(this.H - y - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    return this;
  }
  poly(points, color = '#0284c7', w = 1.6) {
    if (points.length < 2) return this;
    this.color(color, true);
    this.ops.push(`${w} w 1 j ` + points.map(([x, y], i) => `${x.toFixed(2)} ${(this.H - y).toFixed(2)} ${i ? 'l' : 'm'}`).join(' ') + ' S');
    return this;
  }
  /** Wraps text into lines that fit maxW. */
  wrap(s, size, maxW, bold = false) {
    const words = String(s ?? '').split(/\s+/); const lines = []; let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (textWidth(t, size, bold) > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  }
  /** Starts a new page when fewer than h points are left. */
  need(h) { if (this.y + h > this.H - 50) this.addPage(); return this; }

  toBlob() {
    const objs = [];
    const add = (s) => { objs.push(s); return objs.length; };
    const catalog = add(null), pagesId = add(null);
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    this.pages.forEach((ops, i) => {
      const footer = `BT /F1 8 Tf 0.42 0.45 0.5 rg ${this.W / 2 - 20} 25 Td (Page ${i + 1} of ${this.pages.length}) Tj ET`;
      const stream = [...ops, footer].join('\n');
      const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`));
    });
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'; const offs = [];
    objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
    // Every char is one byte (0-255), so offsets above are byte offsets.
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
    return new Blob([bytes], { type: 'application/pdf' });
  }
}
