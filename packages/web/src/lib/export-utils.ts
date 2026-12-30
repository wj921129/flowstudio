/**
 * @fileoverview 图表商业级全格式保真导出与导入工具 (PNG / SVG / JSON)
 * @description 支持无损矢量 SVG 保真生成（9大专业节点几何形状 + 泳道嵌套）、2x Retina 超清 PNG 栅格化导出与标准 JSON 工程文件解析验证
 */

import type { FlowNode, FlowEdge, XYPosition } from '@flowstudio/shared';
import { EDGE_LABEL_LINE_HEIGHT, flowNodeSchema, flowEdgeSchema, getBorderAnchorWorldPoint, getEdgeDashArray, measureEdgeLabelBox, parseBorderAnchorHandle, resolveNodeTitle } from '@flowstudio/shared';
import { getPointAtPolylineRatio, resolveStaticEdgePoints } from '../features/canvas/custom-edges/waypoint-path-utils.js';
import { getNodeDimensions } from '../features/canvas/utils/group-calculator.js';
import { getNodeWorldPosition } from '../features/canvas/utils/split-insert-manager.js';
import { sanitizeNodes, sanitizeEdges } from './storage.js';

/**
 * 触发浏览器本地下载二进制或文本文件
 */
export function downloadFile(filename: string, content: Blob | string, mimeType: string): void {
  const blob = typeof content === 'string' ? new Blob([content], { type: mimeType }) : content;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function escapeXml(unsafe: string): string {
  return String(unsafe || '').replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '\'': return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

export function escapeXmlAttr(unsafe: unknown): string {
  return escapeXml(String(unsafe ?? ''));
}

/**
 * 调色板与主题内置 CSS 变量备用映射表
 */
const CSS_VAR_FALLBACK_MAP: Record<string, string> = {
  '--fs-palette-1': '#3B82F6',
  '--fs-palette-2': '#10B981',
  '--fs-palette-3': '#F59E0B',
  '--fs-palette-4': '#EF4444',
  '--fs-palette-5': '#8B5CF6',
  '--fs-palette-6': '#06B6D4',
  '--fs-palette-7': '#64748B',
  '--fs-palette-8': '#EC4899',
  '--fs-border': '#CBD5E1',
  '--fs-surface': '#FFFFFF',
  '--fs-text': '#0F172A',
  '--fs-text-muted': '#64748B',
};

/**
 * 解析可能包含 var(--fs-*) 的 CSS 变量颜色，确保独立导出的 SVG/PNG 脱离宿主网页时不丢失颜色 (M5)
 */
export function resolveCssVarColor(color: unknown): string {
  if (typeof color !== 'string') return '';
  const trimmed = color.trim();
  if (!trimmed.includes('var(')) return trimmed;

  const match = /var\(\s*(--[a-zA-Z0-9_-]+)/.exec(trimmed);
  if (match && match[1]) {
    const varName = match[1];
    if (typeof document !== 'undefined' && document.documentElement) {
      try {
        const computed = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
        if (computed) return computed;
      } catch {
        // fallback to map
      }
    }
    if (CSS_VAR_FALLBACK_MAP[varName]) {
      return CSS_VAR_FALLBACK_MAP[varName];
    }
  }
  return trimmed;
}

/**
 * 校验并清理 SVG 颜色值，仅允许合法 hex / rgb / rgba / hsl / hsla 与安全 CSS 颜色关键字，
 * 严防注入引号、括号或恶意脚本属性
 */
export function sanitizeSvgColor(color: unknown, fallback = '#000000'): string {
  if (typeof color !== 'string') return fallback;
  const resolved = resolveCssVarColor(color);
  const trimmed = resolved.trim();
  // 16 进制颜色 (#fff, #ffffff, #ffffffff)
  if (/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
    return trimmed;
  }
  // rgb(...) 或 rgba(...)
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\)$/.test(trimmed)) {
    return trimmed;
  }
  // hsl(...) 或 hsla(...)
  if (/^hsla?\(\s*\d{1,3}(\.\d+)?(deg)?\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%(\s*,\s*(0|1|0?\.\d+))?\s*\)$/.test(trimmed)) {
    return trimmed;
  }
  // 安全 CSS 颜色单词白名单
  const safeNamedColors = new Set([
    'transparent', 'none', 'currentcolor', 'black', 'white', 'gray', 'red', 'green',
    'blue', 'yellow', 'orange', 'purple', 'cyan', 'magenta', 'silver', 'navy', 'teal'
  ]);
  if (safeNamedColors.has(trimmed.toLowerCase())) {
    return trimmed.toLowerCase();
  }
  return fallback;
}

/**
 * 校验并限制 SVG 几何与排版数值，防止 NaN、Infinity 或越界注入
 */
export function sanitizeSvgNumber(num: unknown, fallback: number, min = -100000, max = 100000): number {
  const n = typeof num === 'number' ? num : Number(num);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

/**
 * 计算节点连接桩 (Handle) 在世界坐标系下的端点
 */
function getHandleEndpoint(
  node: FlowNode,
  worldPos: XYPosition,
  handleId?: string,
  isSource = true
): XYPosition {
  const { width: w, height: h } = getNodeDimensions(node);
  const { x, y } = getBorderAnchorWorldPoint(
    { x: worldPos.x, y: worldPos.y, width: w, height: h },
    handleId,
    isSource ? 'right' : 'left',
    node.type
  );
  return { x, y };
}

/**
 * 将图表生成为独立完整的保真纯矢量 SVG 字符串
 */
export function generateDiagramSvg(nodes: FlowNode[], edges: FlowEdge[], title: string): string {
  if (nodes.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200"><rect width="400" height="200" fill="#FAFAFA"/><text x="200" y="100" text-anchor="middle" fill="#94A3B8" font-size="14" font-family="-apple-system, sans-serif">空图表</text></svg>`;
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const worldPosMap = new Map<string, XYPosition>();
  for (const n of nodes) {
    worldPosMap.set(n.id, getNodeWorldPosition(n, byId));
  }

  // 计算世界坐标包围盒
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    const wp = worldPosMap.get(n.id)!;
    const { width: w, height: h } = getNodeDimensions(n);
    minX = Math.min(minX, wp.x);
    minY = Math.min(minY, wp.y);
    maxX = Math.max(maxX, wp.x + w);
    maxY = Math.max(maxY, wp.y + h);
  }

  const padding = 50;
  const vx = Math.floor(minX - padding);
  const vy = Math.floor(minY - padding);
  const vw = Math.ceil(maxX - minX + padding * 2);
  const vh = Math.ceil(maxY - minY + padding * 2);

  let svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="${vx} ${vy} ${vw} ${vh}">
  <defs>
    <marker id="fs-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#64748B" />
    </marker>
    <filter id="card-shadow" x="-5%" y="-5%" width="110%" height="115%">
      <feDropShadow dx="0" dy="2" stdDeviation="3" flood-opacity="0.08" />
    </filter>
  </defs>

  <!-- 背景底色 -->
  <rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="#FAFAFA" />
`;

  const containerPriority: Record<string, number> = { pool: 0, lane: 1, group: 2 };
  const containerNodes = nodes
    .filter((n) => n.type === 'pool' || n.type === 'lane' || n.type === 'group')
    .sort((a, b) => (containerPriority[a.type ?? ''] ?? 9) - (containerPriority[b.type ?? ''] ?? 9));
  const leafNodes = nodes.filter((n) => n.type !== 'pool' && n.type !== 'lane' && n.type !== 'group');

  const renderSvgNode = (node: FlowNode): string => {
    let out = '';
    const { width: nw, height: nh } = getNodeDimensions(node);
    const wp = worldPosMap.get(node.id)!;
    const x = wp.x;
    const y = wp.y;
    const label = resolveNodeTitle(node.data);
    const safeNodeId = escapeXml(node.id).replace(/--/g, '__');

    const styleData = node.data?.style || {};
    const defaultFill = node.type === 'comment' ? '#FEF9C3' : '#FFFFFF';
    const defaultBorder = node.type === 'comment' ? '#FDE047' : '#CBD5E1';
    const fillColor = sanitizeSvgColor(styleData.fillColor, defaultFill);
    const strokeColor = sanitizeSvgColor(styleData.borderColor, defaultBorder);
    const strokeWidth = sanitizeSvgNumber(styleData.borderWidth, node.type === 'pool' ? 2 : 1.5, 0.5, 20);
    const strokeDash = styleData.borderStyle === 'dashed' ? 'stroke-dasharray="5 5"' : '';
    const fontColor = sanitizeSvgColor(styleData.fontColor, '#1E293B');
    const fontSize = sanitizeSvgNumber(styleData.fontSize, 12, 6, 72);

    switch (node.type) {
      case 'pool': {
        const isHoriz = node.data?.orientation !== 'vertical';
        const headerSize = sanitizeSvgNumber(node.data?.headerSize, 40, 20, 200);
        out += `    <!-- Pool: ${safeNodeId} -->\n`;
        out += `    <rect x="${x}" y="${y}" width="${nw}" height="${nh}" rx="8" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash} filter="url(#card-shadow)" />\n`;
        if (isHoriz) {
          out += `    <rect x="${x}" y="${y}" width="${nw}" height="${headerSize}" rx="8" fill="#F1F5F9" stroke="${strokeColor}" stroke-width="${strokeWidth}" />\n`;
          out += `    <rect x="${x}" y="${y + headerSize - 8}" width="${nw}" height="8" fill="#F1F5F9" />\n`;
          out += `    <text x="${x + 16}" y="${y + headerSize / 2 + 4}" font-size="13" font-family="-apple-system, sans-serif" font-weight="600" fill="#0F172A">${escapeXml(label)}</text>\n`;
        } else {
          out += `    <rect x="${x}" y="${y}" width="${headerSize}" height="${nh}" rx="8" fill="#F1F5F9" stroke="${strokeColor}" stroke-width="${strokeWidth}" />\n`;
          out += `    <rect x="${x + headerSize - 8}" y="${y}" width="8" height="${nh}" fill="#F1F5F9" />\n`;
          out += `    <text x="${x + headerSize / 2}" y="${y + nh / 2}" text-anchor="middle" font-size="13" font-family="-apple-system, sans-serif" font-weight="600" fill="#0F172A" transform="rotate(-90 ${x + headerSize / 2} ${y + nh / 2})">${escapeXml(label)}</text>\n`;
        }
        break;
      }

      case 'lane': {
        out += `    <!-- Lane: ${safeNodeId} -->\n`;
        out += `    <rect x="${x}" y="${y}" width="${nw}" height="${nh}" fill="${fillColor || '#F8FAFC'}" stroke="${strokeColor}" stroke-width="${strokeWidth}" stroke-dasharray="4 4" />\n`;
        out += `    <rect x="${x}" y="${y}" width="36" height="${nh}" fill="#F1F5F9" stroke="${strokeColor}" stroke-width="1" />\n`;
        out += `    <text x="${x + 18}" y="${y + nh / 2}" text-anchor="middle" font-size="11" font-family="-apple-system, sans-serif" font-weight="600" fill="#64748B" transform="rotate(-90 ${x + 18} ${y + nh / 2})">${escapeXml(label)}</text>\n`;
        break;
      }

      case 'group': {
        out += `    <!-- Group: ${safeNodeId} -->\n`;
        out += `    <rect x="${x}" y="${y}" width="${nw}" height="${nh}" rx="8" fill="${fillColor || '#F8FAFC'}" stroke="${strokeColor}" stroke-width="${strokeWidth}" stroke-dasharray="5 5" />\n`;
        if (label) {
          out += `    <text x="${x + 12}" y="${y + 20}" font-size="11" font-family="-apple-system, sans-serif" font-weight="600" fill="#64748B">${escapeXml(label)}</text>\n`;
        }
        break;
      }

      case 'start-end': {
        const radius = nh / 2;
        out += `    <rect x="${x}" y="${y}" width="${nw}" height="${nh}" rx="${radius}" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash} filter="url(#card-shadow)" />\n`;
        out += `    <text x="${x + nw / 2}" y="${y + nh / 2 + 4}" text-anchor="middle" font-size="${fontSize}" font-family="-apple-system, sans-serif" font-weight="500" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        break;
      }

      case 'decision': {
        const cx = x + nw / 2;
        const cy = y + nh / 2;
        const pts = `${cx},${y} ${x + nw},${cy} ${cx},${y + nh} ${x},${cy}`;
        out += `    <polygon points="${pts}" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash} filter="url(#card-shadow)" />\n`;
        out += `    <text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="${fontSize}" font-family="-apple-system, sans-serif" font-weight="500" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        break;
      }

      case 'io': {
        const offset = Math.min(20, nw * 0.15);
        const pts = `${x + offset},${y} ${x + nw},${y} ${x + nw - offset},${y + nh} ${x},${y + nh}`;
        out += `    <polygon points="${pts}" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash} filter="url(#card-shadow)" />\n`;
        out += `    <text x="${x + nw / 2}" y="${y + nh / 2 + 4}" text-anchor="middle" font-size="${fontSize}" font-family="-apple-system, sans-serif" font-weight="500" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        break;
      }

      case 'document': {
        const d = `M ${x},${y} L ${x + nw},${y} L ${x + nw},${y + nh * 0.92} Q ${x + nw * 0.75},${y + nh * 0.84} ${x + nw * 0.5},${y + nh * 0.98} Q ${x + nw * 0.25},${y + nh * 1.06} ${x},${y + nh * 0.92} Z`;
        out += `    <path d="${d}" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash} filter="url(#card-shadow)" />\n`;
        out += `    <text x="${x + nw / 2}" y="${y + nh / 2}" text-anchor="middle" font-size="${fontSize}" font-family="-apple-system, sans-serif" font-weight="500" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        break;
      }

      case 'database': {
        const rx = nw / 2;
        const ry = Math.min(16, nh * 0.15);
        const d = `M ${x},${y + ry} L ${x},${y + nh - ry} A ${rx},${ry} 0 0 0 ${x + nw},${y + nh - ry} L ${x + nw},${y + ry} Z`;
        out += `    <path d="${d}" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash} filter="url(#card-shadow)" />\n`;
        out += `    <ellipse cx="${x + rx}" cy="${y + ry}" rx="${rx}" ry="${ry}" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" />\n`;
        out += `    <text x="${x + nw / 2}" y="${y + nh / 2 + 8}" text-anchor="middle" font-size="${fontSize}" font-family="-apple-system, sans-serif" font-weight="500" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        break;
      }

      case 'subprocess': {
        out += `    <rect x="${x}" y="${y}" width="${nw}" height="${nh}" rx="4" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash} filter="url(#card-shadow)" />\n`;
        out += `    <line x1="${x + 12}" y1="${y}" x2="${x + 12}" y2="${y + nh}" stroke="${strokeColor}" stroke-width="${strokeWidth}" />\n`;
        out += `    <line x1="${x + nw - 12}" y1="${y}" x2="${x + nw - 12}" y2="${y + nh}" stroke="${strokeColor}" stroke-width="${strokeWidth}" />\n`;
        out += `    <text x="${x + nw / 2}" y="${y + nh / 2 + 4}" text-anchor="middle" font-size="${fontSize}" font-family="-apple-system, sans-serif" font-weight="500" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        break;
      }

      case 'comment': {
        const fold = 14;
        const d = `M ${x},${y} L ${x + nw - fold},${y} L ${x + nw},${y + fold} L ${x + nw},${y + nh} L ${x},${y + nh} Z`;
        out += `    <path d="${d}" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash} filter="url(#card-shadow)" />\n`;
        out += `    <polygon points="${x + nw - fold},${y} ${x + nw},${y + fold} ${x + nw - fold},${y + fold}" fill="#E2E8F0" stroke="${strokeColor}" stroke-width="${strokeWidth}" />\n`;
        out += `    <text x="${x + nw / 2}" y="${y + nh / 2 + 4}" text-anchor="middle" font-size="${fontSize}" font-family="-apple-system, sans-serif" font-weight="500" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        break;
      }

      case 'uml-lifeline': {
        const headH = Math.min(36, nh * 0.25);
        const headW = Math.min(nw - 8, 140);
        const headX = x + (nw - headW) / 2;
        const cx = x + nw / 2;
        out += `    <!-- UmlLifeline: ${safeNodeId} -->\n`;
        out += `    <rect x="${headX}" y="${y}" width="${headW}" height="${headH}" rx="6" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" filter="url(#card-shadow)" />\n`;
        out += `    <text x="${cx}" y="${y + headH / 2 + 4}" text-anchor="middle" font-size="${fontSize}" font-family="-apple-system, sans-serif" font-weight="600" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        out += `    <line x1="${cx}" y1="${y + headH}" x2="${cx}" y2="${y + nh}" stroke="${strokeColor}" stroke-width="${strokeWidth}" stroke-dasharray="5 5" />\n`;
        break;
      }

      case 'uml-activation': {
        out += `    <!-- UmlActivation: ${safeNodeId} -->\n`;
        out += `    <rect x="${x}" y="${y}" width="${nw}" height="${nh}" rx="3" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash} filter="url(#card-shadow)" />\n`;
        if (label) {
          out += `    <text x="${x + nw / 2}" y="${y + nh / 2 + 4}" text-anchor="middle" font-size="10" font-family="-apple-system, sans-serif" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        }
        break;
      }

      case 'uml-message': {
        const cy = y + nh / 2;
        const kind = (node.data as any)?.messageKind ?? 'sync';
        const isReturn = kind === 'return';
        const isOpen = kind !== 'sync';
        const msgDash = isReturn ? 'stroke-dasharray="5 5"' : '';
        out += `    <!-- UmlMessage: ${safeNodeId} -->\n`;
        out += `    <line x1="${x}" y1="${cy}" x2="${x + nw - 8}" y2="${cy}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${msgDash} />\n`;
        if (isOpen) {
          out += `    <polyline points="${x + nw - 10},${cy - 4} ${x + nw - 2},${cy} ${x + nw - 10},${cy + 4}" fill="none" stroke="${strokeColor}" stroke-width="${strokeWidth}" />\n`;
        } else {
          out += `    <polygon points="${x + nw - 10},${cy - 4} ${x + nw - 2},${cy} ${x + nw - 10},${cy + 4}" fill="${strokeColor}" />\n`;
        }
        if (label) {
          out += `    <text x="${x + nw / 2}" y="${cy - 6}" text-anchor="middle" font-size="${fontSize}" font-family="-apple-system, sans-serif" font-weight="500" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        }
        break;
      }

      case 'rich-card': {
        const status = String((node.data as any)?.cardStatus || 'draft').toLowerCase();
        const statusColor = status === 'done' ? '#059669' : status === 'wip' ? '#2563EB' : '#64748B';
        const md = String((node.data as any)?.markdown || '');
        const mdLines = md ? md.split('\n').filter(Boolean) : [];
        out += `    <!-- RichCard: ${safeNodeId} -->\n`;
        out += `    <rect x="${x}" y="${y}" width="${nw}" height="${nh}" rx="8" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" filter="url(#card-shadow)" />\n`;
        out += `    <rect x="${x + 12}" y="${y + 10}" width="42" height="16" rx="8" fill="${statusColor}" />\n`;
        out += `    <text x="${x + 33}" y="${y + 22}" text-anchor="middle" font-size="9" font-family="-apple-system, sans-serif" font-weight="700" fill="#FFFFFF">${escapeXml(status.toUpperCase())}</text>\n`;
        out += `    <text x="${x + 62}" y="${y + 22}" font-size="${fontSize}" font-family="-apple-system, sans-serif" font-weight="600" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        let curY = y + 42;
        for (const line of mdLines.slice(0, 3)) {
          out += `    <text x="${x + 14}" y="${curY}" font-size="11" font-family="-apple-system, sans-serif" fill="#475569">${escapeXml(line)}</text>\n`;
          curY += 16;
        }
        break;
      }

      case 'arch-microservice':
      case 'arch-gateway':
      case 'arch-db-shard':
      case 'arch-cache':
      case 'arch-k8s-pod':
      case 'arch-docker': {
        const commentTag = node.type === 'arch-microservice' ? 'ArchMicroservice'
          : node.type === 'arch-gateway' ? 'ArchGateway'
          : node.type === 'arch-db-shard' ? 'ArchDbShard'
          : node.type === 'arch-cache' ? 'ArchCache'
          : node.type === 'arch-k8s-pod' ? 'ArchK8sPod'
          : 'ArchDocker';
        const glyphMap: Record<string, string> = {
          'arch-microservice': '⚙',
          'arch-gateway': '⇄',
          'arch-db-shard': '🗄',
          'arch-cache': '⚡',
          'arch-k8s-pod': '☸',
          'arch-docker': '🐳',
        };
        const glyph = glyphMap[node.type] || '▣';
        const env = (node.data as any)?.envTag as string | undefined;
        const proto = (node.data as any)?.protocol as string | undefined;
        const health = (node.data as any)?.health as string | undefined;
        out += `    <!-- ${commentTag}: ${safeNodeId} -->\n`;
        out += `    <rect x="${x}" y="${y}" width="${nw}" height="${nh}" rx="8" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash} filter="url(#card-shadow)" />\n`;
        out += `    <text x="${x + 22}" y="${y + 26}" text-anchor="middle" font-size="16">${glyph}</text>\n`;
        out += `    <text x="${x + nw / 2}" y="${y + nh / 2 + 4}" text-anchor="middle" font-size="${fontSize}" font-family="-apple-system, sans-serif" font-weight="600" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        if (proto) {
          out += `    <text x="${x + nw / 2}" y="${y + nh - 10}" text-anchor="middle" font-size="10" font-family="monospace" fill="#64748B">${escapeXml(proto)}</text>\n`;
        }
        if (env) {
          const envBg = env.toLowerCase() === 'prod' ? '#F43F5E' : '#F59E0B';
          const envW = Math.max(34, env.length * 8 + 10);
          out += `    <rect x="${x + nw - envW - 8}" y="${y + 8}" width="${envW}" height="15" rx="7.5" fill="${envBg}" />\n`;
          out += `    <text x="${x + nw - envW / 2 - 8}" y="${y + 19}" text-anchor="middle" font-size="9" font-family="-apple-system, sans-serif" font-weight="700" fill="#FFFFFF">${escapeXml(env.toUpperCase())}</text>\n`;
        }
        if (health) {
          const healthDot = health === 'ok' ? '#10B981' : health === 'warn' ? '#F59E0B' : '#EF4444';
          out += `    <circle cx="${x + nw - 14}" cy="${y + nh - 14}" r="4" fill="${healthDot}" />\n`;
        }
        break;
      }

      case 'process':
      default: {
        out += `    <!-- Process: ${safeNodeId} -->\n`;
        out += `    <rect x="${x}" y="${y}" width="${nw}" height="${nh}" rx="8" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash} filter="url(#card-shadow)" />\n`;
        out += `    <text x="${x + nw / 2}" y="${y + nh / 2 + 4}" text-anchor="middle" font-size="${fontSize}" font-family="-apple-system, sans-serif" font-weight="500" fill="${fontColor}">${escapeXml(label)}</text>\n`;
        break;
      }
    }
    return out;
  };

  svg += `  <!-- 容器层 -->\n  <g id="containers-layer">\n`;
  for (const node of containerNodes) {
    svg += renderSvgNode(node);
  }
  svg += `  </g>\n\n  <!-- 连线层 -->\n  <g id="edges-layer">\n`;

  for (const edge of edges) {
    const srcNode = byId.get(edge.source);
    const tgtNode = byId.get(edge.target);
    if (!srcNode || !tgtNode) continue;

    const srcWp = worldPosMap.get(srcNode.id)!;
    const tgtWp = worldPosMap.get(tgtNode.id)!;

    const start = getHandleEndpoint(srcNode, srcWp, edge.sourceHandle, true);
    const end = getHandleEndpoint(tgtNode, tgtWp, edge.targetHandle, false);

    const edgeStyle = edge.data?.style;
    const strokeColor = sanitizeSvgColor(edgeStyle?.strokeColor, '#64748B');
    const strokeWidth = sanitizeSvgNumber(edgeStyle?.strokeWidth, 2, 0.5, 20);
    const dashArray = getEdgeDashArray(edgeStyle?.strokeStyle);
    const strokeDash = dashArray ? `stroke-dasharray="${dashArray}"` : '';

    const sourceSide = parseBorderAnchorHandle(edge.sourceHandle)?.side ?? 'right';
    const targetSide = parseBorderAnchorHandle(edge.targetHandle)?.side ?? 'left';
    const pts = resolveStaticEdgePoints({
      edge,
      source: start,
      target: end,
      sourcePosition: sourceSide,
      targetPosition: targetSide,
      alignedFallbackStraight: true,
      ensureOrthogonal: true,
    });
    const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');

    svg += `    <path d="${pathD}" fill="none" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash} marker-end="url(#fs-arrow)" stroke-linecap="round" stroke-linejoin="round" />\n`;

    if (edge.data?.label) {
      const label = String(edge.data.label);
      const box = measureEdgeLabelBox(label);
      if (box.lines.length > 0) {
        const labelPos = getPointAtPolylineRatio(pts, typeof edge.data?.labelRatio === 'number' ? edge.data.labelRatio : 0.5);
        const lx = labelPos.x;
        const ly = labelPos.y;
        const badgeW = Math.max(24, box.width);
        const badgeH = Math.max(20, box.height);
        const firstLineY = ly - ((box.lines.length - 1) * EDGE_LABEL_LINE_HEIGHT) / 2 + 4;
        svg += `    <rect x="${lx - badgeW / 2}" y="${ly - badgeH / 2}" width="${badgeW}" height="${badgeH}" rx="4" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1" />\n`;
        svg += `    <text x="${lx}" y="${firstLineY}" text-anchor="middle" font-size="11" font-family="-apple-system, sans-serif" fill="#475569" font-weight="500">`;
        box.lines.forEach((line, i) => {
          svg += `<tspan x="${lx}" dy="${i === 0 ? 0 : EDGE_LABEL_LINE_HEIGHT}">${escapeXml(line)}</tspan>`;
        });
        svg += `</text>\n`;
      }
    }
  }

  svg += `  </g>\n\n  <!-- 图元节点层 -->\n  <g id="nodes-layer">\n`;
  for (const node of leafNodes) {
    svg += renderSvgNode(node);
  }

  svg += `  </g>\n</svg>`;
  return svg;
}

/**
 * 导出高清 PNG 图片（支持 2x Retina 像素比，保证极致清晰度）
 */
export async function exportToPng(
  nodes: FlowNode[],
  edges: FlowEdge[],
  title: string,
  scale = 2
): Promise<void> {
  const svgString = generateDiagramSvg(nodes, edges, title);
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = (err) => reject(err);
    img.src = url;
  });

  const canvas = document.createElement('canvas');
  canvas.width = img.width * scale;
  canvas.height = img.height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    URL.revokeObjectURL(url);
    throw new Error('无法初始化 2D 画布上下文');
  }

  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0);
  URL.revokeObjectURL(url);

  const cleanTitle = (title || 'flowstudio-diagram').replace(/[/\\?%*:|"<>]/g, '_').trim();
  canvas.toBlob((pngBlob) => {
    if (pngBlob) {
      downloadFile(`${cleanTitle}.png`, pngBlob, 'image/png');
    }
  }, 'image/png');
}

/**
 * 导出独立矢量 SVG 文件
 */
export function exportToSvg(nodes: FlowNode[], edges: FlowEdge[], title: string): void {
  const svgString = generateDiagramSvg(nodes, edges, title);
  const cleanTitle = (title || 'flowstudio-diagram').replace(/[/\\?%*:|"<>]/g, '_').trim();
  downloadFile(`${cleanTitle}.svg`, svgString, 'image/svg+xml;charset=utf-8');
}

/**
 * 导出标准 JSON 备份工程文件
 */
export function exportToJson(nodes: FlowNode[], edges: FlowEdge[], title: string): void {
  const cleanTitle = (title || 'flowstudio-diagram').replace(/[/\\?%*:|"<>]/g, '_').trim();
  const exportData = {
    title,
    version: '1.0',
    exportedAt: new Date().toISOString(),
    nodes: sanitizeNodes(nodes),
    edges: sanitizeEdges(edges),
  };
  const jsonString = JSON.stringify(exportData, null, 2);
  downloadFile(`${cleanTitle}.json`, jsonString, 'application/json');
}

export interface ParsedDiagramJson {
  success: boolean;
  title?: string;
  nodes?: FlowNode[];
  edges?: FlowEdge[];
  error?: string;
}

/**
 * 校验并解析外部导入的 JSON 备份工程文件 (M8 / F12 强化校验)
 */
export function validateAndParseDiagramJson(rawJson: string): ParsedDiagramJson {
  try {
    // 限制导入文件大小防内存 DoS (10MB)
    if (rawJson.length > 10 * 1024 * 1024) {
      return { success: false, error: '导入的工程文件过大（超过 10MB 上限）' };
    }

    const data = JSON.parse(rawJson);
    if (!data || typeof data !== 'object') {
      return { success: false, error: 'JSON 文件根节点必须为对象' };
    }

    if (!Array.isArray(data.nodes)) {
      return { success: false, error: 'JSON 文件缺少有效的 nodes 节点数组' };
    }

    const title = typeof data.title === 'string' ? escapeXml(data.title.trim()).slice(0, 100) : '导入流程图';
    const rawNodes = data.nodes as FlowNode[];
    const rawEdges = Array.isArray(data.edges) ? (data.edges as FlowEdge[]) : [];

    // 校验每个节点包含基本字段合法性与有限数字坐标
    for (const node of rawNodes) {
      if (!node.id || typeof node.id !== 'string' || !node.type || typeof node.type !== 'string' || !node.position) {
        return { success: false, error: `节点数据不完整：缺少合法 id, type 或 position` };
      }
      if (
        typeof node.position.x !== 'number' ||
        !Number.isFinite(node.position.x) ||
        typeof node.position.y !== 'number' ||
        !Number.isFinite(node.position.y)
      ) {
        return { success: false, error: `节点 ${node.id} 坐标不是有效的数字` };
      }
      if (!node.data || typeof node.data !== 'object') {
        node.data = { label: String(node.id), type: node.type as any };
      } else if (!node.data.type) {
        node.data.type = node.type as any;
      }
    }

    // 复用 shared 导出的 Zod Schema 深度结构校验
    const validNodes: FlowNode[] = [];
    for (const rawNode of rawNodes) {
      const nodeRes = flowNodeSchema.safeParse(rawNode);
      if (!nodeRes.success) {
        const issue = nodeRes.error.issues[0];
        return {
          success: false,
          error: `节点数据结构校验失败: ${issue?.path.join('.') || 'root'} - ${issue?.message || '格式错误'}`,
        };
      }
      validNodes.push(nodeRes.data as FlowNode);
    }

    const validEdges: FlowEdge[] = [];
    for (const rawEdge of rawEdges) {
      if (!rawEdge.id || !rawEdge.source || !rawEdge.target) {
        return { success: false, error: `连线数据不完整：缺少 id, source 或 target` };
      }
      const edgeRes = flowEdgeSchema.safeParse(rawEdge);
      if (!edgeRes.success) {
        const issue = edgeRes.error.issues[0];
        return {
          success: false,
          error: `连线数据结构校验失败: ${issue?.path.join('.') || 'root'} - ${issue?.message || '格式错误'}`,
        };
      }
      validEdges.push(edgeRes.data as FlowEdge);
    }

    const sanitizedNodes = sanitizeNodes(validNodes);
    const sanitizedEdges = sanitizeEdges(validEdges);

    return {
      success: true,
      title,
      nodes: sanitizedNodes,
      edges: sanitizedEdges,
    };
  } catch (err: any) {
    return {
      success: false,
      error: `JSON 解析失败：${err.message || String(err)}`,
    };
  }
}
