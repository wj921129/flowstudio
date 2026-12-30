/**
 * @fileoverview 泳道节点拖拽吸附与尺寸自动撑开管理器
 * @description 处理普通节点拖入/拖出泳道时的父子关系绑定、坐标系转换与容器自动扩容
 */

import { distributeEdgePorts, isAutoManagedPort, type FlowEdge, type FlowNode, type XYPosition } from '@flowstudio/shared';
import { getNodeDimensions } from './group-calculator';
import { isNodeLocked } from './node-lock-manager';

/**
 * 计算任意节点在画布上的全局世界绝对坐标
 */
export function getAbsoluteWorldPosition(nodeId: string, nodes: FlowNode[]): XYPosition {
  const node = nodes.find((n) => n.id === nodeId);
  if (!node) return { x: 0, y: 0 };

  let currentX = node.position.x;
  let currentY = node.position.y;
  let currentParentId = node.parentId;

  // 递归累加祖先节点坐标
  const visited = new Set<string>([nodeId]);
  while (currentParentId) {
    if (visited.has(currentParentId)) break; // 防循环引用
    visited.add(currentParentId);

    const parentNode = nodes.find((n) => n.id === currentParentId);
    if (!parentNode) break;

    currentX += parentNode.position.x;
    currentY += parentNode.position.y;
    currentParentId = parentNode.parentId;
  }

  return { x: currentX, y: currentY };
}

/**
 * 获取泳道条带的全局绝对包围盒
 */
export function getLaneAbsoluteBounds(lane: FlowNode, nodes: FlowNode[]): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const worldPos = getAbsoluteWorldPosition(lane.id, nodes);
  const { width, height } = getNodeDimensions(lane);
  return {
    x: worldPos.x,
    y: worldPos.y,
    width,
    height,
  };
}

/**
 * 核心处理器：处理节点拖拽结束时的泳道吸附判定与父子坐标转换
 * @param draggedNodeId 被拖动的节点 ID
 * @param currentNodes 当前全量节点列表
 * @returns 是否发生嵌套状态或坐标调整，及更新后的新节点列表
 */
export function handleNodeDragNesting(
  draggedNodeId: string,
  currentNodes: FlowNode[]
): { updated: boolean; nextNodes: FlowNode[] } {
  const draggedNode = currentNodes.find((n) => n.id === draggedNodeId);
  if (!draggedNode) return { updated: false, nextNodes: currentNodes };

  // 泳道池和泳道容器本身不作为被吸附的业务子节点
  if (draggedNode.type === 'pool' || draggedNode.type === 'lane') {
    return { updated: false, nextNodes: currentNodes };
  }

  const { width: nodeW, height: nodeH } = getNodeDimensions(draggedNode);
  const nodeWorldPos = getAbsoluteWorldPosition(draggedNode.id, currentNodes);
  const centerWorldX = nodeWorldPos.x + nodeW / 2;
  const centerWorldY = nodeWorldPos.y + nodeH / 2;

  const lanes = currentNodes.filter((n) => n.type === 'lane');

  // 寻找被拖拽节点中心点所落入的目标泳道
  let targetLane: FlowNode | null = null;
  for (const lane of lanes) {
    const bounds = getLaneAbsoluteBounds(lane, currentNodes);
    if (
      centerWorldX >= bounds.x &&
      centerWorldX <= bounds.x + bounds.width &&
      centerWorldY >= bounds.y &&
      centerWorldY <= bounds.y + bounds.height
    ) {
      targetLane = lane;
      break;
    }
  }

  // 若常规矩形未命中，但该节点原本就属于某条泳道，检查是否属于沿泳道方向延伸扩容
  if (!targetLane && draggedNode.parentId) {
    const origLane = lanes.find((l) => l.id === draggedNode.parentId);
    if (origLane) {
      const origBounds = getLaneAbsoluteBounds(origLane, currentNodes);
      const pool = origLane.parentId ? currentNodes.find((n) => n.id === origLane.parentId) : null;
      const isHorizontal = (pool?.data?.orientation ?? 'horizontal') === 'horizontal';

      if (isHorizontal) {
        // 横向泳道：上下在条带内且位于表头右侧 -> 认定为沿泳道向右延伸
        if (
          centerWorldY >= origBounds.y &&
          centerWorldY <= origBounds.y + origBounds.height &&
          centerWorldX >= origBounds.x
        ) {
          targetLane = origLane;
        }
      } else {
        // 纵向泳道：左右在条带内且位于表头下方 -> 认定为沿泳道向下延伸
        if (
          centerWorldX >= origBounds.x &&
          centerWorldX <= origBounds.x + origBounds.width &&
          centerWorldY >= origBounds.y
        ) {
          targetLane = origLane;
        }
      }
    }
  }

  let nextNodes = [...currentNodes];
  let didChange = false;

  if (targetLane) {
    // 1. 拖入或处于目标泳道中
    const laneWorldPos = getAbsoluteWorldPosition(targetLane.id, currentNodes);
    const localX = nodeWorldPos.x - laneWorldPos.x;
    const localY = nodeWorldPos.y - laneWorldPos.y;

    const isDifferentParent = draggedNode.parentId !== targetLane.id;

    if (isDifferentParent) {
      const targetPool = targetLane.parentId ? currentNodes.find((n) => n.id === targetLane!.parentId) : null;
      const targetHorizontal = (targetPool?.data?.orientation ?? 'horizontal') === 'horizontal';
      const minLocalX = targetHorizontal ? 50 : 10;
      const minLocalY = targetHorizontal ? 10 : 46;
      nextNodes = nextNodes.map((n) => {
        if (n.id === draggedNode.id) {
          return {
            ...n,
            parentId: targetLane!.id,
            extent: undefined,
            position: { x: Math.max(minLocalX, localX), y: Math.max(minLocalY, localY) },
          };
        }
        return n;
      });
      didChange = true;
    }

    // 2. 泳道自动撑开检测 (Auto-expand)
    const laneChildren = nextNodes.filter((n) => n.parentId === targetLane!.id);
    let maxChildRight = 0;
    let maxChildBottom = 0;

    for (const child of laneChildren) {
      const { width: cw, height: ch } = getNodeDimensions(child);
      maxChildRight = Math.max(maxChildRight, child.position.x + cw);
      maxChildBottom = Math.max(maxChildBottom, child.position.y + ch);
    }

    const { width: currentLaneW, height: currentLaneH } = getNodeDimensions(targetLane);
    const padding = 40;
    const neededLaneW = Math.max(currentLaneW, maxChildRight + padding);
    const neededLaneH = Math.max(currentLaneH, maxChildBottom + padding);

    if (!isNodeLocked(targetLane, 'position') && (neededLaneW > currentLaneW || neededLaneH > currentLaneH)) {
      nextNodes = nextNodes.map((n) => {
        if (n.id === targetLane!.id) {
          return {
            ...n,
            width: neededLaneW,
            height: neededLaneH,
            style: { ...(n.style || {}), width: neededLaneW, height: neededLaneH },
          };
        }
        return n;
      });

      if (targetLane.parentId) {
        const pool = nextNodes.find((n) => n.id === targetLane!.parentId);
        if (pool && !isNodeLocked(pool, 'position')) {
          const poolLanes = nextNodes.filter((n) => n.parentId === pool.id);
          const isHorizontal = (pool.data?.orientation ?? 'horizontal') === 'horizontal';

          let poolTotalW = pool.width ?? 800;
          let poolTotalH = pool.height ?? 400;

          if (isHorizontal) {
            poolTotalW = Math.max(poolTotalW, neededLaneW);
            const totalLaneHeights = poolLanes.reduce(
              (sum, l) => sum + (l.height ?? (l.style?.height as number) ?? 200),
              0
            );
            poolTotalH = Math.max(poolTotalH, totalLaneHeights + (pool.data?.headerSize ?? 40));
          } else {
            poolTotalH = Math.max(poolTotalH, neededLaneH + (pool.data?.headerSize ?? 40));
            const totalLaneWidths = poolLanes.reduce(
              (sum, l) => sum + (l.width ?? (l.style?.width as number) ?? 240),
              0
            );
            poolTotalW = Math.max(poolTotalW, totalLaneWidths);
          }

          nextNodes = nextNodes.map((n) => {
            if (n.id === pool.id) {
              return {
                ...n,
                width: poolTotalW,
                height: poolTotalH,
                style: { ...(n.style || {}), width: poolTotalW, height: poolTotalH },
              };
            }
            return n;
          });
        }
      }

      didChange = true;
    }
  } else if (draggedNode.parentId && lanes.some((l) => l.id === draggedNode.parentId)) {
    // 3. 拖出原泳道，回到画布顶层
    nextNodes = nextNodes.map((n) => {
      if (n.id === draggedNode.id) {
        return {
          ...n,
          parentId: undefined,
          extent: undefined,
          position: { x: nodeWorldPos.x, y: nodeWorldPos.y },
        };
      }
      return n;
    });
    didChange = true;
  }

  return { updated: didChange, nextNodes };
}

export function reorderPoolOrientation(
  poolId: string,
  targetOrientation: 'horizontal' | 'vertical',
  currentNodes: FlowNode[]
): FlowNode[] {
  const pool = currentNodes.find((n) => n.id === poolId);
  if (!pool) return currentNodes;

  const headerSize = (pool.data?.headerSize as number) || 40;
  const poolLanes = currentNodes.filter((n) => n.parentId === poolId);
  if (poolLanes.length === 0) {
    return currentNodes.map((n) =>
      n.id === poolId ? { ...n, data: { ...n.data, orientation: targetOrientation } } : n
    );
  }

  const orderArray = (pool.data?.laneOrder as string[]) || [];
  const sortedLanes = [...poolLanes].sort((a, b) => {
    const idxA = orderArray.indexOf(a.id);
    const idxB = orderArray.indexOf(b.id);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    return a.position.y - b.position.y || a.position.x - b.position.x;
  });

  const isVertical = targetOrientation === 'vertical';
  const childPosMap = new Map<string, XYPosition>();
  const laneDimMap = new Map<string, { x: number; y: number; width: number; height: number }>();

  if (isVertical) {
    let offsetX = 0;
    let maxLaneH = Math.max(480, (pool.height ?? 480) - headerSize);
    const laneWidths = new Map<string, number>();

    for (const lane of sortedLanes) {
      const children = currentNodes
        .filter((n) => n.parentId === lane.id)
        .sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y);
      let maxChildW = 0;
      let cursorY = 60;
      for (const c of children) {
        const dim = getNodeDimensions(c);
        maxChildW = Math.max(maxChildW, dim.width);
        cursorY += dim.height + 50;
      }
      const laneW = Math.max(240, maxChildW + 80);
      laneWidths.set(lane.id, laneW);
      if (children.length > 0) {
        maxLaneH = Math.max(maxLaneH, cursorY - 50 + 40);
      }
      let y = 60;
      for (const c of children) {
        const dim = getNodeDimensions(c);
        const x = Math.max(40, Math.round((laneW - dim.width) / 2));
        childPosMap.set(c.id, { x, y });
        y += dim.height + 50;
      }
    }

    for (const lane of sortedLanes) {
      const w = laneWidths.get(lane.id) ?? 240;
      laneDimMap.set(lane.id, { x: offsetX, y: headerSize, width: w, height: maxLaneH });
      offsetX += w;
    }

    const newPoolW = Math.max(240, offsetX);
    const newPoolH = headerSize + maxLaneH;

    return currentNodes.map((n) => {
      if (n.id === poolId) {
        return {
          ...n,
          width: newPoolW,
          height: newPoolH,
          style: { ...(n.style || {}), width: newPoolW, height: newPoolH },
          data: { ...n.data, orientation: 'vertical', laneOrder: sortedLanes.map((l) => l.id) },
        };
      }
      const frame = laneDimMap.get(n.id);
      if (frame) {
        return {
          ...n,
          position: { x: frame.x, y: frame.y },
          width: frame.width,
          height: frame.height,
          style: { ...(n.style || {}), width: frame.width, height: frame.height },
        };
      }
      const cPos = childPosMap.get(n.id);
      if (cPos) {
        return { ...n, position: cPos };
      }
      return n;
    });
  }

  let maxLaneW = Math.max(800, pool.width ?? 800);
  const laneHeights = new Map<string, number>();

  for (const lane of sortedLanes) {
    const children = currentNodes
      .filter((n) => n.parentId === lane.id)
      .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
    let maxChildH = 0;
    let cursorX = 64;
    for (const c of children) {
      const dim = getNodeDimensions(c);
      maxChildH = Math.max(maxChildH, dim.height);
      cursorX += dim.width + 50;
    }
    const laneH = Math.max(200, maxChildH + 80);
    laneHeights.set(lane.id, laneH);
    if (children.length > 0) {
      maxLaneW = Math.max(maxLaneW, cursorX - 50 + 40);
    }
    let x = 64;
    for (const c of children) {
      const dim = getNodeDimensions(c);
      const y = Math.max(40, Math.round((laneH - dim.height) / 2));
      childPosMap.set(c.id, { x, y });
      x += dim.width + 50;
    }
  }

  let offsetY = headerSize;
  for (const lane of sortedLanes) {
    const h = laneHeights.get(lane.id) ?? 200;
    laneDimMap.set(lane.id, { x: 0, y: offsetY, width: maxLaneW, height: h });
    offsetY += h;
  }

  const newPoolW = maxLaneW;
  const newPoolH = offsetY;

  return currentNodes.map((n) => {
    if (n.id === poolId) {
      return {
        ...n,
        width: newPoolW,
        height: newPoolH,
        style: { ...(n.style || {}), width: newPoolW, height: newPoolH },
        data: { ...n.data, orientation: 'horizontal', laneOrder: sortedLanes.map((l) => l.id) },
      };
    }
    const frame = laneDimMap.get(n.id);
    if (frame) {
      return {
        ...n,
        position: { x: frame.x, y: frame.y },
        width: frame.width,
        height: frame.height,
        style: { ...(n.style || {}), width: frame.width, height: frame.height },
      };
    }
    const cPos = childPosMap.get(n.id);
    if (cPos) {
      return { ...n, position: cPos };
    }
    return n;
  });
}

export function refreshPoolOrientationEdges(
  poolId: string,
  nextNodes: FlowNode[],
  edges: FlowEdge[]
): FlowEdge[] {
  const laneIds = new Set(nextNodes.filter((n) => n.parentId === poolId).map((n) => n.id));
  const memberIds = new Set(
    nextNodes
      .filter((n) => n.parentId && laneIds.has(n.parentId))
      .map((n) => n.id)
  );
  if (memberIds.size === 0 || edges.length === 0) return edges;

  const fixedEdgeIds = new Set<string>();
  const lockedSourceEdgeIds = new Set<string>();
  const lockedTargetEdgeIds = new Set<string>();
  const prepared = edges.map((edge) => {
    const touchesPool = memberIds.has(edge.source) || memberIds.has(edge.target);
    if (!touchesPool || edge.data?.manualRoute === true) {
      fixedEdgeIds.add(edge.id);
      return edge;
    }
    const sourceAuto = isAutoManagedPort(edge.sourceHandle, edge.data?.autoSourceHandle);
    const targetAuto = isAutoManagedPort(edge.targetHandle, edge.data?.autoTargetHandle);
    if (!sourceAuto) lockedSourceEdgeIds.add(edge.id);
    if (!targetAuto) lockedTargetEdgeIds.add(edge.id);
    const nextData = edge.data ? { ...edge.data } : undefined;
    if (nextData && 'waypoints' in nextData) delete nextData.waypoints;
    return {
      ...edge,
      ...(sourceAuto ? { sourceHandle: undefined } : {}),
      ...(targetAuto ? { targetHandle: undefined } : {}),
      ...(nextData ? { data: nextData } : {}),
    };
  });

  return distributeEdgePorts(nextNodes, prepared, {
    fixedEdgeIds,
    lockedSourceEdgeIds,
    lockedTargetEdgeIds,
  });
}
