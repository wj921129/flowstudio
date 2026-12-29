import {
  GROUP_HEADER_HEIGHT,
  GROUP_PADDING_BOTTOM,
  GROUP_PADDING_TOP,
  GROUP_PADDING_X,
  resolveNodeTitle,
  type FlowEdge,
  type FlowNode,
  type XYPosition,
} from '@flowstudio/shared';

export interface GroupPortalData {
  label: string;
  title: string;
  type: 'group-portal';
  portalKind: 'inlet' | 'outlet';
  targetGroupId?: string;
  ownerTitle: string;
  edgeLabels: string[];
  edgeCount: number;
  [key: string]: unknown;
}

export interface GroupPipGraph {
  groupNode: FlowNode;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export interface PipNodeMoveDelta {
  putNodes: FlowNode[];
}

const PORTAL_WIDTH = 176;
const PORTAL_HEIGHT = 48;
const PORTAL_GAP_X = 72;
const PORTAL_GAP_Y = 56;

export function buildGroupPipGraph(
  groupId: string,
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  orientation: 'vertical' | 'horizontal' = 'vertical',
): GroupPipGraph | null {
  const groupNode = nodes.find((n) => n.id === groupId && n.type === 'group');
  if (!groupNode) return null;

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const members = nodes.filter((n) => n.parentId === groupId);
  const memberIds = new Set(members.map((n) => n.id));
  const gx = groupNode.position.x;
  const gy = groupNode.position.y;

  const localMembers: FlowNode[] = members.map((m) => ({
    ...m,
    parentId: undefined,
    extent: undefined,
    draggable: m.data?.lockMode === 'position' || m.data?.lockMode === 'full' ? false : undefined,
  }));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const m of localMembers) {
    const w = m.width ?? 160;
    const h = m.height ?? 60;
    minX = Math.min(minX, m.position.x);
    minY = Math.min(minY, m.position.y);
    maxX = Math.max(maxX, m.position.x + w);
    maxY = Math.max(maxY, m.position.y + h);
  }
  if (!Number.isFinite(minX)) {
    minX = GROUP_PADDING_X;
    minY = GROUP_HEADER_HEIGHT + GROUP_PADDING_TOP;
    maxX = minX + 160;
    maxY = minY + 60;
  }

  const pipEdges: FlowEdge[] = [];
  const inletBuckets = new Map<
    string,
    { ownerId: string; targetGroupId?: string; ownerTitle: string; labels: string[]; links: Array<{ target: string; label?: string }> }
  >();
  const outletBuckets = new Map<
    string,
    { ownerId: string; targetGroupId?: string; ownerTitle: string; labels: string[]; links: Array<{ source: string; label?: string }> }
  >();

  for (const e of edges) {
    const srcIn = memberIds.has(e.source);
    const tgtIn = memberIds.has(e.target);
    if (srcIn && tgtIn) {
      const waypoints = e.data?.waypoints?.map((pt) => ({ x: pt.x - gx, y: pt.y - gy }));
      pipEdges.push({
        ...e,
        data: {
          ...(e.data ?? {}),
          ...(waypoints ? { waypoints } : {}),
        },
      });
      continue;
    }
    const label = typeof e.data?.label === 'string' ? e.data.label.trim() : '';
    if (!srcIn && tgtIn) {
      const srcNode = nodeById.get(e.source);
      const srcGroup = srcNode?.parentId ? nodeById.get(srcNode.parentId) : undefined;
      const isGroupOwner = srcGroup?.type === 'group';
      const ownerId = isGroupOwner ? srcGroup!.id : e.source;
      const ownerTitle = resolveNodeTitle(isGroupOwner ? srcGroup!.data : srcNode?.data) || ownerId;
      const bucket = inletBuckets.get(ownerId);
      if (bucket) {
        if (label && !bucket.labels.includes(label)) bucket.labels.push(label);
        bucket.links.push({ target: e.target, label: label || undefined });
      } else {
        inletBuckets.set(ownerId, {
          ownerId,
          targetGroupId: isGroupOwner ? srcGroup!.id : undefined,
          ownerTitle,
          labels: label ? [label] : [],
          links: [{ target: e.target, label: label || undefined }],
        });
      }
    } else if (srcIn && !tgtIn) {
      const tgtNode = nodeById.get(e.target);
      const tgtGroup = tgtNode?.parentId ? nodeById.get(tgtNode.parentId) : undefined;
      const isGroupOwner = tgtGroup?.type === 'group';
      const ownerId = isGroupOwner ? tgtGroup!.id : e.target;
      const ownerTitle = resolveNodeTitle(isGroupOwner ? tgtGroup!.data : tgtNode?.data) || ownerId;
      const bucket = outletBuckets.get(ownerId);
      if (bucket) {
        if (label && !bucket.labels.includes(label)) bucket.labels.push(label);
        bucket.links.push({ source: e.source, label: label || undefined });
      } else {
        outletBuckets.set(ownerId, {
          ownerId,
          targetGroupId: isGroupOwner ? tgtGroup!.id : undefined,
          ownerTitle,
          labels: label ? [label] : [],
          links: [{ source: e.source, label: label || undefined }],
        });
      }
    }
  }

  const portalNodes: FlowNode[] = [];
  const isHoriz = orientation === 'horizontal';
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  const placePortals = (count: number, side: 'inlet' | 'outlet', index: number): XYPosition => {
    const gap = 20;
    if (isHoriz) {
      const totalH = count * PORTAL_HEIGHT + (count - 1) * gap;
      const startY = centerY - totalH / 2;
      return {
        x: side === 'inlet' ? minX - PORTAL_GAP_X - PORTAL_WIDTH : maxX + PORTAL_GAP_X,
        y: startY + index * (PORTAL_HEIGHT + gap),
      };
    }
    const totalW = count * PORTAL_WIDTH + (count - 1) * gap;
    const startX = centerX - totalW / 2;
    return {
      x: startX + index * (PORTAL_WIDTH + gap),
      y: side === 'inlet' ? minY - PORTAL_GAP_Y - PORTAL_HEIGHT : maxY + PORTAL_GAP_Y,
    };
  };

  const inlets = [...inletBuckets.values()];
  inlets.forEach((b, idx) => {
    const id = `__portal_in__${b.ownerId}`;
    const data: GroupPortalData = {
      title: b.ownerTitle,
      label: b.ownerTitle,
      type: 'group-portal',
      portalKind: 'inlet',
      ...(b.targetGroupId ? { targetGroupId: b.targetGroupId } : {}),
      ownerTitle: b.ownerTitle,
      edgeLabels: b.labels,
      edgeCount: b.links.length,
    };
    portalNodes.push({
      id,
      type: 'group-portal' as FlowNode['type'],
      position: placePortals(inlets.length, 'inlet', idx),
      width: PORTAL_WIDTH,
      height: PORTAL_HEIGHT,
      draggable: false,
      selectable: false,
      data: data as unknown as FlowNode['data'],
    });
    b.links.forEach((link, li) => {
      pipEdges.push({
        id: `__portal_in_edge__${b.ownerId}__${link.target}__${li}`,
        source: id,
        target: link.target,
        type: 'orthogonal',
        sourceHandle: isHoriz ? 'right' : 'bottom',
        targetHandle: isHoriz ? 'left' : 'top',
        data: {
          kind: 'next',
          routingType: 'orthogonal',
          ...(link.label ? { label: link.label } : {}),
          style: { strokeStyle: 'dashed' },
        },
      });
    });
  });

  const outlets = [...outletBuckets.values()];
  outlets.forEach((b, idx) => {
    const id = `__portal_out__${b.ownerId}`;
    const data: GroupPortalData = {
      title: b.ownerTitle,
      label: b.ownerTitle,
      type: 'group-portal',
      portalKind: 'outlet',
      ...(b.targetGroupId ? { targetGroupId: b.targetGroupId } : {}),
      ownerTitle: b.ownerTitle,
      edgeLabels: b.labels,
      edgeCount: b.links.length,
    };
    portalNodes.push({
      id,
      type: 'group-portal' as FlowNode['type'],
      position: placePortals(outlets.length, 'outlet', idx),
      width: PORTAL_WIDTH,
      height: PORTAL_HEIGHT,
      draggable: false,
      selectable: false,
      data: data as unknown as FlowNode['data'],
    });
    b.links.forEach((link, li) => {
      pipEdges.push({
        id: `__portal_out_edge__${b.ownerId}__${link.source}__${li}`,
        source: link.source,
        target: id,
        type: 'orthogonal',
        sourceHandle: isHoriz ? 'right' : 'bottom',
        targetHandle: isHoriz ? 'left' : 'top',
        data: {
          kind: 'next',
          routingType: 'orthogonal',
          ...(link.label ? { label: link.label } : {}),
          style: { strokeStyle: 'dashed' },
        },
      });
    });
  });

  return {
    groupNode,
    nodes: [...portalNodes, ...localMembers],
    edges: pipEdges,
  };
}

export function computePipNodeMoveDelta(
  groupId: string,
  movedNodeId: string,
  newLocalPos: XYPosition,
  nodes: readonly FlowNode[],
): PipNodeMoveDelta | null {
  const groupNode = nodes.find((n) => n.id === groupId && n.type === 'group');
  const movedNode = nodes.find((n) => n.id === movedNodeId && n.parentId === groupId);
  if (!groupNode || !movedNode) return null;
  if (groupNode.data?.lockMode === 'position' || groupNode.data?.lockMode === 'full') return null;
  if (movedNode.data?.lockMode === 'position' || movedNode.data?.lockMode === 'full') return null;

  const minLocalX = GROUP_PADDING_X;
  const minLocalY = GROUP_HEADER_HEIGHT + GROUP_PADDING_TOP;
  const rawShiftX = Math.max(0, minLocalX - newLocalPos.x);
  const rawShiftY = Math.max(0, minLocalY - newLocalPos.y);

  const nextGroupX = Math.max(0, groupNode.position.x - rawShiftX);
  const nextGroupY = Math.max(0, groupNode.position.y - rawShiftY);
  const groupMovedLeft = groupNode.position.x - nextGroupX;
  const groupMovedUp = groupNode.position.y - nextGroupY;

  const finalMovedPos: XYPosition = {
    x: Math.max(minLocalX, newLocalPos.x + groupMovedLeft),
    y: Math.max(minLocalY, newLocalPos.y + groupMovedUp),
  };

  const siblings = nodes.filter((n) => n.parentId === groupId && n.id !== movedNodeId);
  const putNodes: FlowNode[] = [];
  let maxRight = finalMovedPos.x + (movedNode.width ?? 160);
  let maxBottom = finalMovedPos.y + (movedNode.height ?? 60);

  for (const sib of siblings) {
    const nextPos = {
      x: sib.position.x + groupMovedLeft,
      y: sib.position.y + groupMovedUp,
    };
    maxRight = Math.max(maxRight, nextPos.x + (sib.width ?? 160));
    maxBottom = Math.max(maxBottom, nextPos.y + (sib.height ?? 60));
    if (groupMovedLeft !== 0 || groupMovedUp !== 0) {
      putNodes.push({ ...sib, position: nextPos });
    }
  }

  const nextGroupW = Math.max((groupNode.width ?? 0) + groupMovedLeft, maxRight + GROUP_PADDING_X);
  const nextGroupH = Math.max((groupNode.height ?? 0) + groupMovedUp, maxBottom + GROUP_PADDING_BOTTOM);
  const movedChanged =
    finalMovedPos.x !== movedNode.position.x || finalMovedPos.y !== movedNode.position.y;
  const groupChanged =
    nextGroupX !== groupNode.position.x ||
    nextGroupY !== groupNode.position.y ||
    nextGroupW !== groupNode.width ||
    nextGroupH !== groupNode.height;

  if (!movedChanged && !groupChanged && putNodes.length === 0) return null;

  if (movedChanged) {
    putNodes.push({ ...movedNode, position: finalMovedPos });
  }
  if (groupChanged) {
    putNodes.unshift({
      ...groupNode,
      position: { x: nextGroupX, y: nextGroupY },
      width: nextGroupW,
      height: nextGroupH,
    });
  }
  return { putNodes };
}
