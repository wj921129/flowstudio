import React from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { GroupStats } from '../utils/group-view-projection';
import { useGroupViewStore } from '../../../stores/group-view-store';

export interface GroupViewContextValue {
  groupStatsMap: ReadonlyMap<string, GroupStats>;
  collapsedGroupIds: ReadonlySet<string>;
  activePipGroupId: string | null;
  proxyHandlesByGroupId: ReadonlyMap<string, readonly string[]>;
  isCompactOverview: boolean;
  onToggleCollapse: (groupId: string, currentlyCollapsed: boolean) => void;
  onOpenPip: (groupId: string) => void;
}

export interface GroupViewContextSnapshot {
  groupStatsMap: ReadonlyMap<string, GroupStats>;
  collapsedGroupIds: ReadonlySet<string>;
  proxyHandleKeysByGroupId: ReadonlyMap<string, string>;
  isCompactOverview: boolean;
}

export interface GroupViewContextStoreState extends GroupViewContextSnapshot {
  sync: (snapshot: GroupViewContextSnapshot) => void;
}

export type GroupViewContextStoreApi = StoreApi<GroupViewContextStoreState>;

const EMPTY_STATS = new Map<string, GroupStats>();
const EMPTY_SET = new Set<string>();
const EMPTY_HANDLES = new Map<string, readonly string[]>();
const EMPTY_HANDLE_KEYS = new Map<string, string>();

export function buildProxyHandleKeysMap(
  proxyHandlesByGroupId: ReadonlyMap<string, readonly string[]>,
): Map<string, string> {
  if (proxyHandlesByGroupId.size === 0) return EMPTY_HANDLE_KEYS;
  const map = new Map<string, string>();
  for (const [id, handles] of proxyHandlesByGroupId) {
    if (handles.length > 0) map.set(id, handles.join(','));
  }
  return map.size > 0 ? map : EMPTY_HANDLE_KEYS;
}

export function createGroupViewContextStore(): GroupViewContextStoreApi {
  return createStore<GroupViewContextStoreState>((set, get) => ({
    groupStatsMap: EMPTY_STATS,
    collapsedGroupIds: EMPTY_SET,
    proxyHandleKeysByGroupId: EMPTY_HANDLE_KEYS,
    isCompactOverview: false,
    sync: (snapshot) => {
      const prev = get();
      if (
        prev.groupStatsMap === snapshot.groupStatsMap &&
        prev.collapsedGroupIds === snapshot.collapsedGroupIds &&
        prev.proxyHandleKeysByGroupId === snapshot.proxyHandleKeysByGroupId &&
        prev.isCompactOverview === snapshot.isCompactOverview
      ) {
        return;
      }
      set(snapshot);
    },
  }));
}

const DEFAULT_TOGGLE_COLLAPSE = (groupId: string, currentlyCollapsed: boolean) => {
  useGroupViewStore.getState().toggleGroupCollapsed(groupId, currentlyCollapsed);
};

const DEFAULT_OPEN_PIP = (groupId: string) => {
  useGroupViewStore.getState().openPip(groupId);
};

const DEFAULT_VALUE: GroupViewContextValue = {
  groupStatsMap: EMPTY_STATS,
  collapsedGroupIds: EMPTY_SET,
  activePipGroupId: null,
  proxyHandlesByGroupId: EMPTY_HANDLES,
  isCompactOverview: false,
  onToggleCollapse: DEFAULT_TOGGLE_COLLAPSE,
  onOpenPip: DEFAULT_OPEN_PIP,
};

const EMPTY_GROUP_VIEW_STORE = createGroupViewContextStore();

export const GroupViewContext = React.createContext<GroupViewContextValue>(DEFAULT_VALUE);
export const GroupViewStoreContext = React.createContext<GroupViewContextStoreApi | null>(null);

export function useGroupViewContext(): GroupViewContextValue {
  return React.useContext(GroupViewContext);
}

export function useGroupNodeView(groupId: string) {
  const store = React.useContext(GroupViewStoreContext) ?? EMPTY_GROUP_VIEW_STORE;
  const isCollapsed = useStore(store, (s) => s.collapsedGroupIds.has(groupId));
  const childCount = useStore(store, (s) => s.groupStatsMap.get(groupId)?.childCount ?? 0);
  const decisionCount = useStore(store, (s) => s.groupStatsMap.get(groupId)?.decisionCount ?? 0);
  const extraHandleKey = useStore(store, (s) => s.proxyHandleKeysByGroupId.get(groupId) ?? '');
  return {
    isCollapsed,
    childCount,
    decisionCount,
    extraHandleKey,
    onToggleCollapse: DEFAULT_TOGGLE_COLLAPSE,
    onOpenPip: DEFAULT_OPEN_PIP,
  };
}
