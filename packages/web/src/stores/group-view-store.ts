import { create } from 'zustand';
import type { FlowNode } from '@flowstudio/shared';

export interface GroupViewState {
  diagramId: string | null;
  collapsedOverrides: Record<string, boolean>;
  activePipGroupId: string | null;
  isPipMaximized: boolean;
  syncDiagram: (diagramId: string | null) => void;
  toggleGroupCollapsed: (groupId: string, currentlyCollapsed: boolean) => void;
  setGroupCollapsed: (groupId: string, collapsed: boolean) => void;
  collapseAllGroups: (groupIds: readonly string[]) => void;
  expandAllGroups: (groupIds: readonly string[]) => void;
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
  activePipGroupId: null,
  isPipMaximized: false,
  syncDiagram: (diagramId) =>
    set((s) =>
      s.diagramId === diagramId
        ? s
        : {
            diagramId,
            collapsedOverrides: {},
            activePipGroupId: null,
            isPipMaximized: false,
          },
    ),
  toggleGroupCollapsed: (groupId, currentlyCollapsed) =>
    set((s) => ({
      collapsedOverrides: {
        ...s.collapsedOverrides,
        [groupId]: !currentlyCollapsed,
      },
    })),
  setGroupCollapsed: (groupId, collapsed) =>
    set((s) => ({
      collapsedOverrides: {
        ...s.collapsedOverrides,
        [groupId]: collapsed,
      },
    })),
  collapseAllGroups: (groupIds) =>
    set((s) => {
      const next = { ...s.collapsedOverrides };
      for (const id of groupIds) next[id] = true;
      return { collapsedOverrides: next };
    }),
  expandAllGroups: (groupIds) =>
    set((s) => {
      const next = { ...s.collapsedOverrides };
      for (const id of groupIds) next[id] = false;
      return { collapsedOverrides: next };
    }),
  openPip: (groupId) => set({ activePipGroupId: groupId }),
  closePip: () => set({ activePipGroupId: null, isPipMaximized: false }),
  togglePipMaximized: () => set((s) => ({ isPipMaximized: !s.isPipMaximized })),
}));
