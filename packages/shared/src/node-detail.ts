export type NodeCodeRefKind = 'source' | 'impl';

export interface NodeCodeRef {
  kind: NodeCodeRefKind;
  label?: string;
  bizLabel?: string;
  text: string;
  copyText: string;
  filePart: string;
  linePart: string;
}

export interface NodeKeyRule {
  label: string;
  value: string;
}

export interface NodeDetailItem {
  title?: string;
  condition?: string;
  summary: string;
  sourceLocation?: string;
  implLocation?: string;
}

export interface ResolvedDetailItem {
  title?: string;
  condition?: string;
  summary: string;
  codeRefs: NodeCodeRef[];
}

export interface NodeDetailLike {
  content?: string;
  description?: string;
  keyRules?: NodeKeyRule[];
  detailItems?: NodeDetailItem[];
  techDetail?: string;
  sourceLocation?: string;
  implLocation?: string;
}

export interface ResolvedNodeDetail {
  businessText: string;
  keyRules: NodeKeyRule[];
  detailItems: ResolvedDetailItem[];
  techDetail: string;
  codeRefs: NodeCodeRef[];
  hasDetail: boolean;
}

const MAX_KEY_RULES = 12;
const MAX_DETAIL_ITEMS = 20;
const CODE_EXT = 'java|kt|kts|groovy|scala|xml|ts|tsx|js|jsx|mjs|cjs|py|go|rs|cs|cpp|cc|cxx|c|h|hpp|php|rb|swift|sql|vue|svelte|html|htm|css|scss|less|yml|yaml|json|sh|bat|ps1';
const LABEL_PREFIX = 'XML实现参考|实现参考|XML参考|实现位置|底层实现|底层参考|参考实现|源码位置|代码位置|代码行|源码|实现|调用|sourceLocation|implLocation|Ref|Reference';
const LABEL_PREFIX_RE = new RegExp(`^(${LABEL_PREFIX})\\s*[:：]\\s*(.+)$`, 'i');
const IMPL_LABEL_RE = /(实现|XML|底层|impl)/i;
const HAS_FILE_OR_LINE_RE = new RegExp(`\\.(?:${CODE_EXT})(?::\\d|$)`, 'i');
const SINGLE_LOC_SRC = `[^\\s()（）,，、;；:：|]+?\\.(?:${CODE_EXT}):\\d+(?:\\s*[-–—]\\s*\\d+)?`;
const LINE_ONLY_TOKEN_SRC = `(?:[Ll]:?|:)?\\d+(?:\\s*[-–—]\\s*\\d+)?`;
const ENTRY_SRC = `(?:(?:${LABEL_PREFIX})[ \\t]*[:：][ \\t]*)?(?:[^|()（）,，、;；:：\\r\\n]{1,24}\\|[ \\t]*)?${SINGLE_LOC_SRC}`;
const ENTRY_OR_LINE_SRC = `(?:${ENTRY_SRC}|(?:[^|()（）,，、;；:：\\r\\n]{1,24}\\|[ \\t]*)?${LINE_ONLY_TOKEN_SRC})`;
const PAREN_LOC_RE = new RegExp(`[ \\t]*[（(]\\s*(${ENTRY_SRC}(?:(?:\\s*[,，、;；]\\s*)${ENTRY_OR_LINE_SRC}|\\s+${ENTRY_SRC})*)\\s*[）)]`, 'gi');
const LINE_LOC_RE = new RegExp(`^[ \\t]*(${LABEL_PREFIX})[ \\t]*[:：][ \\t]*(${ENTRY_SRC}(?:(?:[ \\t]*[,，、;；][ \\t]*)${ENTRY_OR_LINE_SRC}|[ \\t]+${ENTRY_SRC})*)[ \\t]*$`, 'gim');
const ENTRY_SPLIT_RE = new RegExp(ENTRY_OR_LINE_SRC, 'gi');
const LINE_ONLY_REF_RE = /^(?:[Ll]:?|:)?(\d+(?:\s*[-–—]\s*\d+)?)$/;
const LIST_LINE_RE = /^\s*(?:(?:\d+\s*[.、)）])|[-•*]|【([^】]{1,20})】)\s*(.+)$/;
const SHORT_TITLE_RE = /^([^\s:：。！？；;()（）]{1,16})\s*[:：]\s*(.+)$/;
const PIPE_TAG_RE = /^([^|\r\n]{1,24}?)\s*\|\s*(.+)$/;
const BRACKET_TAG_RE = /^\[([^\]\r\n]{1,24})\]\s*(.+)$/;
const FULL_BRACKET_TAG_RE = /^【([^】\r\n]{1,24})】\s*(.+)$/;
const COLON_TAG_RE = /^([^\s./\\:：|\r\n]{1,24})\s*[:：]\s*(.+)$/;

function normalizeRange(text: string): string {
  return text.replace(/:(\d+)\s*[-–—]\s*(\d+)$/, ':$1-$2');
}

function splitFileAndLine(text: string): { filePart: string; linePart: string } {
  const m = text.match(/^(.+?)(:\d+(?:-\d+)?)$/);
  return m ? { filePart: m[1], linePart: m[2] } : { filePart: text, linePart: '' };
}

function isValidBizLabel(label: string): boolean {
  const trimmed = label.trim();
  if (!trimmed || trimmed.length > 24) return false;
  if (/[./\\\r\n]/.test(trimmed)) return false;
  if (/^https?$/i.test(trimmed)) return false;
  return true;
}

function extractValidFilePart(loc: string): string | undefined {
  if (!HAS_FILE_OR_LINE_RE.test(loc)) return undefined;
  const { filePart } = splitFileAndLine(loc);
  return filePart && HAS_FILE_OR_LINE_RE.test(filePart) ? filePart : undefined;
}

function parseCodeLocation(raw?: string | null, fallbackFile?: string): { loc: string; bizLabel?: string; unverified?: boolean } | null {
  if (typeof raw !== 'string') return null;
  let text = raw.trim();
  if (!text) return null;
  if (text.startsWith('未验证')) return { loc: text, unverified: true };

  const prefixMatch = text.match(LABEL_PREFIX_RE);
  if (prefixMatch) text = prefixMatch[2].trim();

  let bizLabel: string | undefined;
  const pipeMatch = text.match(PIPE_TAG_RE);
  if (pipeMatch && isValidBizLabel(pipeMatch[1])) {
    bizLabel = pipeMatch[1].trim();
    text = pipeMatch[2].trim();
  } else {
    const bracketMatch = text.match(BRACKET_TAG_RE);
    if (bracketMatch && isValidBizLabel(bracketMatch[1])) {
      bizLabel = bracketMatch[1].trim();
      text = bracketMatch[2].trim();
    } else {
      const fullBracketMatch = text.match(FULL_BRACKET_TAG_RE);
      if (fullBracketMatch && isValidBizLabel(fullBracketMatch[1])) {
        bizLabel = fullBracketMatch[1].trim();
        text = fullBracketMatch[2].trim();
      } else {
        const colonMatch = text.match(COLON_TAG_RE);
        if (colonMatch) {
          const left = colonMatch[1].trim();
          const right = colonMatch[2].trim();
          const isDrive = /^[a-zA-Z]$/.test(left) && /^[/\\]/.test(right);
          if (!isDrive && isValidBizLabel(left) && HAS_FILE_OR_LINE_RE.test(right)) {
            bizLabel = left;
            text = right;
          }
        }
      }
    }
  }

  const lineOnlyMatch = text.match(LINE_ONLY_REF_RE);
  if (lineOnlyMatch && fallbackFile) {
    const normalized = normalizeRange(`:${lineOnlyMatch[1]}`);
    return bizLabel ? { loc: `${fallbackFile}${normalized}`, bizLabel } : { loc: `${fallbackFile}${normalized}` };
  }

  const parts = text.split(/[/\\]/);
  const loc = normalizeRange(parts[parts.length - 1].trim());
  if (!loc) return null;
  return bizLabel ? { loc, bizLabel } : { loc };
}

function formatParsedLocation(parsed: { loc: string; bizLabel?: string; unverified?: boolean }): string {
  if (parsed.unverified) return parsed.loc;
  return parsed.bizLabel ? `${parsed.bizLabel}|${parsed.loc}` : parsed.loc;
}

function advanceLastFile(parts: readonly string[], current?: string): string | undefined {
  let last = current;
  for (const s of parts) {
    const parsed = parseCodeLocation(s);
    const nextFile = parsed && !parsed.unverified ? extractValidFilePart(parsed.loc) : undefined;
    if (nextFile) last = nextFile;
  }
  return last;
}

export function formatCodeLocation(raw?: string | null, fallbackFile?: string): string {
  const parsed = parseCodeLocation(raw, fallbackFile);
  return parsed ? formatParsedLocation(parsed) : '';
}

export function splitCodeLocations(raw?: string | null, fallbackFile?: string): string[] {
  if (typeof raw !== 'string') return [];
  const seen = new Set<string>();
  const list: string[] = [];
  let lastFile = fallbackFile;
  for (const line of raw.split(/[\r\n]+/)) {
    const trimmedLine = line.trim();
    if (!trimmedLine) continue;
    if (trimmedLine.startsWith('未验证')) {
      if (!seen.has(trimmedLine)) {
        seen.add(trimmedLine);
        list.push(trimmedLine);
      }
      continue;
    }
    for (const part of trimmedLine.split(/[,，、;；]+/)) {
      const parsed = parseCodeLocation(part, lastFile);
      if (!parsed) continue;
      if (!parsed.unverified) {
        const nextFile = extractValidFilePart(parsed.loc);
        if (nextFile) lastFile = nextFile;
      }
      const cleaned = formatParsedLocation(parsed);
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      list.push(cleaned);
    }
  }
  return list;
}

export function normalizeCodeLocationField(raw?: string | null, fallbackFile?: string): string {
  const list = splitCodeLocations(raw, fallbackFile);
  return list.length > 0 ? list.join(', ') : '';
}

export function normalizeKeyRules(raw?: unknown): NodeKeyRule[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: NodeKeyRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const label = typeof (item as { label?: unknown }).label === 'string' ? (item as { label: string }).label.trim() : '';
    const value = typeof (item as { value?: unknown }).value === 'string' ? (item as { value: string }).value.trim() : '';
    if (!label || !value) continue;
    const key = `${label}\0${value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ label, value });
    if (result.length >= MAX_KEY_RULES) break;
  }
  return result;
}

export function normalizeDetailItems(
  raw?: unknown,
  fallbackSourceFile?: string,
  fallbackImplFile?: string,
): NodeDetailItem[] {
  if (!Array.isArray(raw)) return [];
  const result: NodeDetailItem[] = [];
  let lastSourceFile = fallbackSourceFile;
  let lastImplFile = fallbackImplFile;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const summary = typeof rec.summary === 'string' ? rec.summary.trim() : '';
    if (!summary) continue;
    const title = typeof rec.title === 'string' ? rec.title.trim() : '';
    const condition = typeof rec.condition === 'string' ? rec.condition.trim() : '';
    const rawSrc = typeof rec.sourceLocation === 'string' ? rec.sourceLocation : undefined;
    const rawImpl = typeof rec.implLocation === 'string' ? rec.implLocation : undefined;
    const srcParts = splitCodeLocations(rawSrc, fallbackSourceFile ?? lastSourceFile);
    const implParts = splitCodeLocations(rawImpl, fallbackImplFile ?? lastImplFile);
    if (!fallbackSourceFile) lastSourceFile = advanceLastFile(srcParts, lastSourceFile);
    if (!fallbackImplFile) lastImplFile = advanceLastFile(implParts, lastImplFile);
    const sourceLocation = srcParts.length > 0 ? srcParts.join(', ') : '';
    const implLocation = implParts.length > 0 ? implParts.join(', ') : '';
    result.push({
      ...(title ? { title } : {}),
      ...(condition ? { condition } : {}),
      summary,
      ...(sourceLocation ? { sourceLocation } : {}),
      ...(implLocation ? { implLocation } : {}),
    });
    if (result.length >= MAX_DETAIL_ITEMS) break;
  }
  return result;
}

export function resolveNodeKeyRules(data?: { keyRules?: NodeKeyRule[] } | null): NodeKeyRule[] {
  return normalizeKeyRules(data?.keyRules);
}

export function resolveNodeDetailItems(data?: { detailItems?: NodeDetailItem[] } | null): NodeDetailItem[] {
  return normalizeDetailItems(data?.detailItems);
}

export function resolveNodeTechDetail(data?: { techDetail?: string } | null): string {
  return typeof data?.techDetail === 'string' ? data.techDetail.trim() : '';
}

export function resolveNodeSourceLocation(data?: { sourceLocation?: string } | null): string {
  return normalizeCodeLocationField(data?.sourceLocation);
}

export function resolveNodeImplLocation(data?: { implLocation?: string } | null): string {
  return normalizeCodeLocationField(data?.implLocation);
}

function pushCodeRef(
  refs: NodeCodeRef[],
  seen: Set<string>,
  kind: NodeCodeRefKind,
  raw: string,
  fallbackFile?: string,
): string | undefined {
  const parsed = parseCodeLocation(raw, fallbackFile);
  if (!parsed) return fallbackFile;
  const nextFile = parsed.unverified ? undefined : extractValidFilePart(parsed.loc);
  const dedupeKey = `${kind}:${parsed.bizLabel ?? ''}:${parsed.loc}`;
  if (seen.has(dedupeKey)) return nextFile ?? fallbackFile;
  seen.add(dedupeKey);
  const { filePart, linePart } = splitFileAndLine(parsed.loc);
  refs.push({
    kind,
    ...(kind === 'impl' ? { label: '实现' } : {}),
    ...(parsed.bizLabel ? { bizLabel: parsed.bizLabel } : {}),
    text: parsed.loc,
    copyText: parsed.loc,
    filePart,
    linePart,
  });
  return nextFile ?? fallbackFile;
}

function collectEntries(chunk: string, defaultKind: NodeCodeRefKind, refs: NodeCodeRef[], seen: Set<string>): void {
  const matches = chunk.match(ENTRY_SPLIT_RE) ?? [];
  let lastFile: string | undefined;
  for (const item of matches) {
    const labelMatch = item.match(LABEL_PREFIX_RE);
    const kind: NodeCodeRefKind = labelMatch ? (IMPL_LABEL_RE.test(labelMatch[1]) ? 'impl' : 'source') : defaultKind;
    lastFile = pushCodeRef(refs, seen, kind, item, lastFile);
  }
}

function extractInlineParens(text: string, refs: NodeCodeRef[], seen: Set<string>): string {
  return text
    .replace(PAREN_LOC_RE, (_full, body: string) => {
      collectEntries(body, 'source', refs, seen);
      return '';
    })
    .replace(/[ \t]+$/gm, '')
    .trim();
}

function splitTitleAndSummary(body: string, bracketTitle?: string): { title?: string; summary: string } {
  if (bracketTitle?.trim()) {
    return { title: bracketTitle.trim(), summary: body.trim() };
  }
  const m = body.match(SHORT_TITLE_RE);
  if (m && !/^https?$/i.test(m[1])) {
    return { title: m[1].trim(), summary: m[2].trim() };
  }
  return { summary: body.trim() };
}

function splitTopLevelSemicolons(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '（' || ch === '[' || ch === '【') {
      depth++;
    } else if (ch === ')' || ch === '）' || ch === ']' || ch === '】') {
      depth = Math.max(0, depth - 1);
    } else if ((ch === '；' || ch === ';') && depth === 0) {
      const seg = text.slice(start, i).trim();
      if (seg) parts.push(seg);
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function splitLeadColonAtDepthZero(text: string): { lead: string; rest: string } | null {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '（' || ch === '[' || ch === '【') {
      depth++;
    } else if (ch === ')' || ch === '）' || ch === ']' || ch === '】') {
      depth = Math.max(0, depth - 1);
    } else if (ch === '：' && depth === 0) {
      const lead = text.slice(0, i).trim();
      const rest = text.slice(i + 1).trim();
      if (lead.length >= 8 && !lead.includes('。') && rest.length > 0) {
        return { lead, rest };
      }
      return null;
    }
  }
  return null;
}

function parseLegacyContent(
  rawText: string,
  extractItemLocs: boolean,
): { businessText: string; detailItems: ResolvedDetailItem[] } | null {
  const lines = rawText.split(/\r?\n/);
  const listHits = lines.filter((line) => LIST_LINE_RE.test(line)).length;
  if (listHits >= 2) {
    const leadLines: string[] = [];
    const entries: Array<{ bracketTitle?: string; body: string }> = [];
    for (const line of lines) {
      const m = line.match(LIST_LINE_RE);
      if (m) {
        entries.push({ bracketTitle: m[1], body: m[2].trim() });
      } else if (entries.length === 0) {
        if (line.trim()) leadLines.push(line.trim());
      } else if (line.trim()) {
        entries[entries.length - 1].body += `\n${line.trim()}`;
      }
    }
    const detailItems: ResolvedDetailItem[] = [];
    for (const entry of entries) {
      const itemRefs: NodeCodeRef[] = [];
      const itemSeen = new Set<string>();
      const cleanedBody = extractItemLocs ? extractInlineParens(entry.body, itemRefs, itemSeen) : entry.body.trim();
      const { title, summary } = splitTitleAndSummary(cleanedBody, entry.bracketTitle);
      if (!summary) continue;
      detailItems.push({ ...(title ? { title } : {}), summary, codeRefs: itemRefs });
    }
    if (detailItems.length >= 2) {
      return { businessText: leadLines.join('\n').trim(), detailItems };
    }
  }

  const segments = splitTopLevelSemicolons(rawText);
  if (segments.length >= 3) {
    let businessText = '';
    const leadSplit = splitLeadColonAtDepthZero(segments[0]);
    if (leadSplit) {
      businessText = leadSplit.lead;
      segments[0] = leadSplit.rest;
    }
    const detailItems: ResolvedDetailItem[] = [];
    for (const seg of segments) {
      const itemRefs: NodeCodeRef[] = [];
      const itemSeen = new Set<string>();
      const cleanedSeg = extractItemLocs ? extractInlineParens(seg, itemRefs, itemSeen) : seg.trim();
      const { title, summary } = splitTitleAndSummary(cleanedSeg);
      if (!summary) continue;
      detailItems.push({ ...(title ? { title } : {}), summary, codeRefs: itemRefs });
    }
    if (detailItems.length >= 2) {
      return { businessText, detailItems };
    }
  }

  return null;
}

export function resolveNodeDetail(data?: NodeDetailLike | null): ResolvedNodeDetail {
  const rawContent =
    typeof data?.content === 'string' && data.content.length > 0
      ? data.content
      : typeof data?.description === 'string'
        ? data.description
        : '';
  const keyRules = normalizeKeyRules(data?.keyRules);
  const techDetail = resolveNodeTechDetail(data);
  const srcList = splitCodeLocations(data?.sourceLocation);
  const implList = splitCodeLocations(data?.implLocation);
  const hasExplicitNodeLoc = srcList.length > 0 || implList.length > 0;
  const nodeCodeRefs: NodeCodeRef[] = [];
  const nodeSeen = new Set<string>();

  let nodeFallbackSourceFile: string | undefined;
  let nodeFallbackImplFile: string | undefined;
  for (const loc of srcList) nodeFallbackSourceFile = pushCodeRef(nodeCodeRefs, nodeSeen, 'source', loc, nodeFallbackSourceFile);
  for (const loc of implList) nodeFallbackImplFile = pushCodeRef(nodeCodeRefs, nodeSeen, 'impl', loc, nodeFallbackImplFile);
  const rawDetailItems = normalizeDetailItems(data?.detailItems, nodeFallbackSourceFile, nodeFallbackImplFile);

  let businessText = '';
  let detailItems: ResolvedDetailItem[] = [];

  if (rawDetailItems.length > 0) {
    let lastItemSourceFile = nodeFallbackSourceFile;
    let lastItemImplFile = nodeFallbackImplFile;
    detailItems = rawDetailItems.map((item) => {
      const itemRefs: NodeCodeRef[] = [];
      const itemSeen = new Set<string>();
      const itemSrcFallback = nodeFallbackSourceFile ?? lastItemSourceFile;
      const itemImplFallback = nodeFallbackImplFile ?? lastItemImplFile;
      let curSrcFile = itemSrcFallback;
      let curImplFile = itemImplFallback;
      for (const loc of splitCodeLocations(item.sourceLocation, itemSrcFallback)) {
        curSrcFile = pushCodeRef(itemRefs, itemSeen, 'source', loc, curSrcFile);
      }
      for (const loc of splitCodeLocations(item.implLocation, itemImplFallback)) {
        curImplFile = pushCodeRef(itemRefs, itemSeen, 'impl', loc, curImplFile);
      }
      if (!nodeFallbackSourceFile) lastItemSourceFile = curSrcFile;
      if (!nodeFallbackImplFile) lastItemImplFile = curImplFile;
      return {
        ...(item.title ? { title: item.title } : {}),
        ...(item.condition ? { condition: item.condition } : {}),
        summary: item.summary,
        codeRefs: itemRefs,
      };
    });
    const hasAnyItemLoc = detailItems.some((item) => item.codeRefs.length > 0);
    if (!hasExplicitNodeLoc && !hasAnyItemLoc) {
      let cleaned = rawContent.replace(LINE_LOC_RE, (_full, label: string, body: string) => {
        collectEntries(body, IMPL_LABEL_RE.test(label) ? 'impl' : 'source', nodeCodeRefs, nodeSeen);
        return '';
      });
      cleaned = cleaned.replace(PAREN_LOC_RE, (_full, body: string) => {
        collectEntries(body, 'source', nodeCodeRefs, nodeSeen);
        return '';
      });
      businessText = cleaned.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    } else {
      businessText = rawContent.trim();
    }
  } else {
    let working = rawContent;
    if (!hasExplicitNodeLoc) {
      working = working.replace(LINE_LOC_RE, (_full, label: string, body: string) => {
        collectEntries(body, IMPL_LABEL_RE.test(label) ? 'impl' : 'source', nodeCodeRefs, nodeSeen);
        return '';
      });
    }
    const parsedLegacy = parseLegacyContent(working.trim(), !hasExplicitNodeLoc);
    if (parsedLegacy) {
      businessText = parsedLegacy.businessText;
      detailItems = parsedLegacy.detailItems;
    } else {
      let cleaned = working;
      if (!hasExplicitNodeLoc) {
        cleaned = cleaned.replace(PAREN_LOC_RE, (_full, body: string) => {
          collectEntries(body, 'source', nodeCodeRefs, nodeSeen);
          return '';
        });
      }
      businessText = cleaned.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    }
  }

  const itemRefKeys = new Set<string>();
  for (const item of detailItems) {
    for (const ref of item.codeRefs) {
      itemRefKeys.add(`${ref.kind}:${ref.copyText}`);
    }
  }
  const codeRefs = nodeCodeRefs.filter((ref) => ref.bizLabel || !itemRefKeys.has(`${ref.kind}:${ref.copyText}`));

  return {
    businessText,
    keyRules,
    detailItems,
    techDetail,
    codeRefs,
    hasDetail: Boolean(
      businessText ||
      keyRules.length > 0 ||
      detailItems.length > 0 ||
      techDetail ||
      codeRefs.length > 0,
    ),
  };
}

export function hasNodeDetail(data?: NodeDetailLike | null): boolean {
  return resolveNodeDetail(data).hasDetail;
}
