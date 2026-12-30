export const EDGE_LABEL_DEFAULT_MAX_LINE_WIDTH = 152;
export const EDGE_LABEL_HORIZONTAL_MAX_LINE_WIDTH = 180;
export const EDGE_LABEL_MAX_LINES = 3;
export const EDGE_LABEL_LINE_HEIGHT = 17;
export const EDGE_LABEL_PAD_X = 14;
export const EDGE_LABEL_PAD_Y = 6;
export const EDGE_LABEL_SAFE_MARGIN_MAIN = 18;
export const EDGE_LABEL_SAFE_MARGIN_CROSS = 18;

export interface EdgeLabelLayoutMetrics {
  text: string;
  width: number;
  height: number;
  lines: string[];
  wrapped: boolean;
}

const ATOMIC_TOKEN_RE = /[A-Za-z0-9_./:=<>!-]+/g;
const WIDE_CHAR_RE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/;
const WIDE_ASCII_RE = /[A-ZMW@#%&+=]/;

function charWidth(ch: string): number {
  if (ch === ' ' || ch === '\t') return 4;
  if (WIDE_CHAR_RE.test(ch)) return 12.2;
  if (WIDE_ASCII_RE.test(ch)) return 7.6;
  return 6.6;
}

export function measureEdgeLabelLineWidth(line: string): number {
  let w = 0;
  for (const ch of line) w += charWidth(ch);
  return Math.round(w * 10) / 10;
}

export function measureEdgeLabelBox(label?: string): { width: number; height: number; lines: string[] } {
  const normalized = typeof label === 'string' ? label.replace(/\r\n?/g, '\n').trim() : '';
  if (!normalized) return { width: 0, height: 0, lines: [] };
  const lines = normalized.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length === 0) return { width: 0, height: 0, lines: [] };
  const maxW = Math.max(...lines.map(measureEdgeLabelLineWidth));
  return {
    width: Math.ceil(maxW + EDGE_LABEL_PAD_X),
    height: Math.ceil(lines.length * EDGE_LABEL_LINE_HEIGHT + EDGE_LABEL_PAD_Y),
    lines,
  };
}

function collectAtomicSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  ATOMIC_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATOMIC_TOKEN_RE.exec(text)) !== null) {
    if (m[0].length >= 2) spans.push([m.index, m.index + m[0].length]);
  }
  return spans;
}

function isInsideAtomicSpan(index: number, spans: ReadonlyArray<[number, number]>): boolean {
  for (const [s, e] of spans) {
    if (index > s && index < e) return true;
  }
  return false;
}

interface BreakPoint {
  index: number;
  priority: number;
  prefixW: number;
}

function buildPrefixWidths(text: string): number[] {
  const prefix = new Array<number>(text.length + 1);
  prefix[0] = 0;
  for (let i = 0; i < text.length; i++) {
    prefix[i + 1] = prefix[i] + charWidth(text[i]);
  }
  return prefix;
}

function findBreakPoints(text: string, prefix: readonly number[]): BreakPoint[] {
  const spans = collectAtomicSpans(text);
  const map = new Map<number, number>();
  const mark = (idx: number, priority: number, allowInsideAtomic = false) => {
    if (idx <= 0 || idx >= text.length) return;
    if (!allowInsideAtomic && isInsideAtomicSpan(idx, spans)) return;
    const prev = map.get(idx);
    if (prev === undefined || priority < prev) map.set(idx, priority);
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '；' || ch === ';' || ch === '、' || ch === '，' || ch === ',' || ch === '｜' || ch === '|') {
      mark(i + 1, 1, true);
    } else if (ch === '/' && !isInsideAtomicSpan(i, spans)) {
      mark(i + 1, 1);
    } else if (ch === '（' || ch === '(' || ch === '【' || ch === '[' || ch === '→') {
      mark(i, 2, true);
    } else if (ch === '且' || ch === '或' || ch === '并') {
      mark(i, 3);
    } else if (ch === ' ' || ch === '\t') {
      mark(i + 1, 3);
    }
  }
  for (const op of [' && ', ' || ', '&&', '||']) {
    let pos = text.indexOf(op);
    while (pos !== -1) {
      mark(pos + op.length, 1, true);
      pos = text.indexOf(op, pos + op.length);
    }
  }
  for (const arrow of ['->', '=>']) {
    let pos = text.indexOf(arrow);
    while (pos !== -1) {
      mark(pos, 2, true);
      pos = text.indexOf(arrow, pos + arrow.length);
    }
  }
  for (let i = 1; i < text.length; i++) {
    if (!isInsideAtomicSpan(i, spans)) mark(i, 4);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, priority]) => ({ index, priority, prefixW: prefix[index] }));
}

function wrapSingleParagraph(text: string, maxLineWidth: number, maxLines: number): string[] {
  const totalW = measureEdgeLabelLineWidth(text);
  if (maxLines <= 1 || totalW <= maxLineWidth || text.length <= 2) return [text];
  const prefix = buildPrefixWidths(text);
  const breaks = findBreakPoints(text, prefix);
  if (breaks.length === 0) return [text];

  const targetLines = Math.max(2, Math.min(maxLines, Math.ceil(totalW / maxLineWidth)));
  const lines: string[] = [];
  let start = 0;

  while (start < text.length) {
    const remainingLines = targetLines - lines.length;
    const remW = prefix[text.length] - prefix[start];
    if (remainingLines <= 1 || remW <= maxLineWidth) {
      const tail = text.slice(start).trim();
      if (tail) lines.push(tail);
      break;
    }
    const idealW = remW / remainingLines;
    const startW = prefix[start];
    const maxAllowedW = Math.max(maxLineWidth, idealW * 1.15);
    const cands = breaks.filter((b) => b.index > start && b.index < text.length);
    if (cands.length === 0) {
      const tail = text.slice(start).trim();
      if (tail) lines.push(tail);
      break;
    }
    const fitting = cands.filter((b) => b.prefixW - startW <= maxAllowedW);
    const pool = fitting.length > 0 ? fitting : cands;
    let best = pool[0];
    let bestScore = Infinity;
    for (const bp of pool) {
      const lineW = bp.prefixW - startW;
      const overflowPenalty = lineW > maxLineWidth ? (lineW - maxLineWidth) * 1.8 : 0;
      const orphanPenalty = lineW < 22 || remW - lineW < 18 ? 60 : 0;
      const priorityPenalty = (bp.priority - 1) * 26;
      const distPenalty = Math.abs(lineW - idealW);
      const score = distPenalty + priorityPenalty + overflowPenalty + orphanPenalty;
      if (score < bestScore) {
        bestScore = score;
        best = bp;
      }
    }
    const chunk = text.slice(start, best.index).trim();
    if (chunk) lines.push(chunk);
    start = best.index;
    while (start < text.length && (text[start] === ' ' || text[start] === '\t')) start++;
  }

  return lines.length > 0 ? lines : [text];
}

export function formatAdaptiveEdgeLabel(
  label?: string,
  opts?: { maxLineWidth?: number; maxLines?: number; axis?: 'vertical' | 'horizontal' },
): EdgeLabelLayoutMetrics {
  const raw = typeof label === 'string' ? label.replace(/\r\n?/g, '\n').trim() : '';
  if (!raw) return { text: '', width: 0, height: 0, lines: [], wrapped: false };
  const maxLineWidth =
    opts?.maxLineWidth ??
    (opts?.axis === 'horizontal' ? EDGE_LABEL_HORIZONTAL_MAX_LINE_WIDTH : EDGE_LABEL_DEFAULT_MAX_LINE_WIDTH);
  const maxLines = Math.max(1, opts?.maxLines ?? EDGE_LABEL_MAX_LINES);
  const paragraphs = raw.split('\n').map((p) => p.trim()).filter((p) => p.length > 0);
  const lines: string[] = [];
  for (let i = 0; i < paragraphs.length; i++) {
    const remainingParas = paragraphs.length - i - 1;
    if (lines.length >= maxLines) {
      lines[lines.length - 1] = `${lines[lines.length - 1]} ${paragraphs[i]}`.trim();
    } else {
      const budget = Math.max(1, maxLines - lines.length - remainingParas);
      lines.push(...wrapSingleParagraph(paragraphs[i], maxLineWidth, budget));
    }
  }
  const text = lines.join('\n');
  const box = measureEdgeLabelBox(text);
  return {
    text,
    width: box.width,
    height: box.height,
    lines: box.lines,
    wrapped: lines.length > paragraphs.length || text !== raw,
  };
}

export function computeEdgeLabelGapRequirement(
  label: string | undefined,
  edgeAxis: 'vertical' | 'horizontal',
  opts?: { maxLineWidth?: number; maxLines?: number },
): EdgeLabelLayoutMetrics & { requiredSpan: number } {
  const metrics = formatAdaptiveEdgeLabel(label, { ...opts, axis: edgeAxis });
  if (!metrics.text) return { ...metrics, requiredSpan: 0 };
  const requiredSpan =
    edgeAxis === 'horizontal'
      ? Math.ceil(metrics.width + EDGE_LABEL_SAFE_MARGIN_MAIN * 2)
      : Math.ceil(metrics.height + EDGE_LABEL_SAFE_MARGIN_CROSS * 2);
  return { ...metrics, requiredSpan };
}
