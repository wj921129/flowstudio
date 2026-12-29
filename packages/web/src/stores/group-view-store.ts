import { create } from 'zustand';
import type { FlowNode, XYPosition } from '@flowstudio/shared';

export interface GroupViewState {
  diagramId: string | null;
  collapsedOverrides: Record<string, boolean>;
  compactPositions: Record<string, XYPosition>;
  compactOrigin: XYPosition | null;
  activePipGroupId: string | null;
  isPipMaximized: boolean;
  syncDiagram: (diagramId: string | null) => void;
  toggleGroupCollapsed: (groupId: string, currentlyCollapsed: boolean) => void;
  setGroupCollapsed: (groupId: string, collapsed: boolean) => void;
  collapseAllGroups: (groupIds: readonly string[]) => void;
  expandAllGroups: (groupIds: readonly string[]) => void;
  setCompactPositions: (patch: Record<string, XYPosition>) => void;
  setCompactOrigin: (origin: XYPosition | null) => void;
  removeCompactPositions: (ids: readonly string[]) => void;
  clearCompactPositions: () => void;
  openPip: (groupId: string) => void;
  closePip: () => void;
  togglePipMaximized: () => void;
}

export function resolveCollapsedGroupIds(
  nodes: readonly FlowNode[],
  overrides: Readonly<Record<string, boolean>>,
): Set<string> {
  const collapsed = new Set<string>();
  for (const node of nodes) {
    if (node.type !== 'group') continue;
    const isCollapsed =
      Object.prototype.hasOwnProperty.call(overrides, node.id)
        ? overrides[node.id]
        : Boolean(node.data?.isCollapsed);
    if (isCollapsed) collapsed.add(node.id);
  }
  return collapsed;
}

export const useGroupViewStore = create<GroupViewState>((set) => ({
  diagramId: null,
  collapsedOverrides: {},
  compactPositions: {},
  compactOrigin: null,
  activePipGroupId: null,
  isPipMaximized: false,
  syncDiagram: (diagramId) =>
    set((s) =>
      s.diagramId === diagramId
        ? s
        : {
            diagramId,
            collapsedOverrides: {},
            compactPositions: {},
            compactOrigin: null,
            activePipGroupId: null,
            isPipMaximized: false,
          },
    ),
  toggleGroupCollapsed: (groupId, currentlyCollapsed) =>
    set((s) => {
      const nextCompact = { ...s.compactPositions };
      delete nextCompact[groupId];
      return {
        collapsedOverrides: {
          ...s.collapsedOverrides,
          [groupId]: !currentlyCollapsed,
        },
        compactPositions: nextCompact,
        ...(Object.keys(nextCompact).length === 0 ? { compactOrigin: null } : {}),
      };
    }),
  setGroupCollapsed: (groupId, collapsed) =>
    set((s) => {
      const nextCompact = { ...s.compactPositions };
      delete nextCompact[groupId];
      return {
        collapsedOverrides: {
          ...s.collapsedOverrides,
          [groupId]: collapsed,
        },
        compactPositions: nextCompact,
        ...(Object.keys(nextCompact).length === 0 ? { compactOrigin: null } : {}),
      };
    }),
  collapseAllGroups: (groupIds) =>
    set((s) => {
      const next = { ...s.collapsedOverrides };
      for (const id of groupIds) next[id] = true;
      return { collapsedOverrides: next, compactPositions: {}, compactOrigin: null };
    }),
  expandAllGroups: (groupIds) =>
    set((s) => {
      const next = { ...s.collapsedOverrides };
      for (const id of groupIds) next[id] = false;
      return { collapsedOverrides: next, compactPositions: {}, compactOrigin: null };
    }),
  setCompactPositions: (patch) =>
    set((s) => {
      const keys = Object.keys(patch);
      if (keys.length === 0) return s;
      return { compactPositions: { ...s.compactPositions, ...patch } };
    }),
  setCompactOrigin: (origin) => set({ compactOrigin: origin }),
  removeCompactPositions: (ids) =>
    set((s) => {
      if (ids.length === 0) return s;
      let changed = false;
      const next = { ...s.compactPositions };
      for (const id of ids) {
        if (Object.prototype.hasOwnProperty.call(next, id)) {
          delete next[id];
          changed = true;
        }
      }
      return changed
        ? {
            compactPositions: next,
            ...(Object.keys(next).length === 0 ? { compactOrigin: null } : {}),
          }
        : s;
    }),
  clearCompactPositions: () =>
    set((s) =>
      Object.keys(s.compactPositions).length === 0 && s.compactOrigin === null
        ? s
        : { compactPositions: {}, compactOrigin: null },
    ),
  openPip: (groupId) => set({ activePipGroupId: groupId }),
  closePip: () => set({ activePipGroupId: null, isPipMaximized: false }),
  togglePipMaximized: () => set((s) => ({ isPipMaximized: !s.isPipMaximized })),
}));
