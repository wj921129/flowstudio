export type NodeCodeRefKind = 'source' | 'impl';

export interface NodeCodeRef {
  kind: NodeCodeRefKind;
  label?: string;
  text: string;
  copyText: string;
}

export interface NodeDetailLike {
  content?: string;
  description?: string;
  techDetail?: string;
  sourceLocation?: string;
  implLocation?: string;
}

export interface ResolvedNodeDetail {
  businessText: string;
  techDetail: string;
  codeRefs: NodeCodeRef[];
  hasDetail: boolean;
}

const CODE_EXT = 'java|kt|kts|groovy|scala|xml|ts|tsx|js|jsx|mjs|cjs|py|go|rs|cs|cpp|cc|cxx|c|h|hpp|php|rb|swift|sql|vue|svelte|html|htm|css|scss|less|yml|yaml|json|sh|bat|ps1';
const LABEL_PREFIX = 'XML实现参考|实现参考|XML参考|实现位置|底层实现|底层参考|参考实现|源码位置|代码位置|代码行|源码|实现|调用|sourceLocation|implLocation|Ref|Reference';
const LABEL_PREFIX_RE = new RegExp(`^(${LABEL_PREFIX})\\s*[:：]\\s*(.+)$`, 'i');
const IMPL_LABEL_RE = /(实现|XML|底层|impl)/i;
const SINGLE_LOC_SRC = `[^\\s()（）,，、;；:：]+?\\.(?:${CODE_EXT}):\\d+(?:\\s*[-–—]\\s*\\d+)?`;
const ENTRY_SRC = `(?:(?:${LABEL_PREFIX})\\s*[:：]\\s*)?${SINGLE_LOC_SRC}`;
const PAREN_LOC_RE = new RegExp(`[ \\t]*[（(]\\s*(${ENTRY_SRC}(?:(?:\\s*[,，、;；]\\s*|\\s+)${ENTRY_SRC})*)\\s*[）)]`, 'gi');
const LINE_LOC_RE = new RegExp(`^[ \\t]*(${LABEL_PREFIX})\\s*[:：]\\s*(${ENTRY_SRC}(?:(?:\\s*[,，、;；]\\s*|\\s+)${ENTRY_SRC})*)[ \\t]*$`, 'gim');
const ENTRY_SPLIT_RE = new RegExp(ENTRY_SRC, 'gi');

function normalizeRange(text: string): string {
  return text.replace(/:(\d+)\s*[-–—]\s*(\d+)$/, ':$1-$2');
}

export function formatCodeLocation(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  let text = raw.trim();
  if (!text) return '';
  if (text.startsWith('未验证')) return text;
  const labelMatch = text.match(LABEL_PREFIX_RE);
  if (labelMatch) text = labelMatch[2].trim();
  const parts = text.split(/[/\\]/);
  return normalizeRange(parts[parts.length - 1].trim());
}

export function splitCodeLocations(raw?: string | null): string[] {
  if (typeof raw !== 'string') return [];
  const seen = new Set<string>();
  const list: string[] = [];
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
      const cleaned = formatCodeLocation(part);
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      list.push(cleaned);
    }
  }
  return list;
}

export function normalizeCodeLocationField(raw?: string | null): string {
  const list = splitCodeLocations(raw);
  return list.length > 0 ? list.join(', ') : '';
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

function pushCodeRef(refs: NodeCodeRef[], seen: Set<string>, kind: NodeCodeRefKind, raw: string): void {
  const text = formatCodeLocation(raw);
  if (!text || seen.has(text)) return;
  seen.add(text);
  refs.push(kind === 'impl' ? { kind, label: '实现', text, copyText: text } : { kind, text, copyText: text });
}

function collectEntries(chunk: string, defaultKind: NodeCodeRefKind, refs: NodeCodeRef[], seen: Set<string>): void {
  const matches = chunk.match(ENTRY_SPLIT_RE) ?? [];
  for (const item of matches) {
    const labelMatch = item.match(LABEL_PREFIX_RE);
    const kind: NodeCodeRefKind = labelMatch ? (IMPL_LABEL_RE.test(labelMatch[1]) ? 'impl' : 'source') : defaultKind;
    pushCodeRef(refs, seen, kind, item);
  }
}

export function resolveNodeDetail(data?: NodeDetailLike | null): ResolvedNodeDetail {
  const rawContent =
    typeof data?.content === 'string' && data.content.length > 0
      ? data.content
      : typeof data?.description === 'string'
        ? data.description
        : '';
  const techDetail = resolveNodeTechDetail(data);
  const srcList = splitCodeLocations(data?.sourceLocation);
  const implList = splitCodeLocations(data?.implLocation);
  const codeRefs: NodeCodeRef[] = [];
  const seen = new Set<string>();

  if (srcList.length > 0 || implList.length > 0) {
    for (const loc of srcList) pushCodeRef(codeRefs, seen, 'source', loc);
    for (const loc of implList) pushCodeRef(codeRefs, seen, 'impl', loc);
    const businessText = rawContent.trim();
    return {
      businessText,
      techDetail,
      codeRefs,
      hasDetail: Boolean(businessText || techDetail || codeRefs.length > 0),
    };
  }

  let businessText = rawContent.replace(LINE_LOC_RE, (_full, label: string, body: string) => {
    collectEntries(body, IMPL_LABEL_RE.test(label) ? 'impl' : 'source', codeRefs, seen);
    return '';
  });
  businessText = businessText.replace(PAREN_LOC_RE, (_full, body: string) => {
    collectEntries(body, 'source', codeRefs, seen);
    return '';
  });
  businessText = businessText
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    businessText,
    techDetail,
    codeRefs,
    hasDetail: Boolean(businessText || techDetail || codeRefs.length > 0),
  };
}

export function hasNodeDetail(data?: NodeDetailLike | null): boolean {
  return resolveNodeDetail(data).hasDetail;
}
