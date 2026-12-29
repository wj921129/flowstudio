import React from 'react';
import type { GroupStats } from '../utils/group-view-projection';

export interface GroupViewContextValue {
  groupStatsMap: ReadonlyMap<string, GroupStats>;
  collapsedGroupIds: ReadonlySet<string>;
  activePipGroupId: string | null;
  proxyHandlesByGroupId: ReadonlyMap<string, readonly string[]>;
  isCompactOverview: boolean;
  onToggleCollapse: (groupId: string, currentlyCollapsed: boolean) => void;
  onOpenPip: (groupId: string) => void;
}

const EMPTY_STATS = new Map<string, GroupStats>();
const EMPTY_SET = new Set<string>();
const EMPTY_HANDLES = new Map<string, readonly string[]>();

const DEFAULT_VALUE: GroupViewContextValue = {
  groupStatsMap: EMPTY_STATS,
  collapsedGroupIds: EMPTY_SET,
  activePipGroupId: null,
  proxyHandlesByGroupId: EMPTY_HANDLES,
  isCompactOverview: false,
  onToggleCollapse: () => {},
  onOpenPip: () => {},
};

export const GroupViewContext = React.createContext<GroupViewContextValue>(DEFAULT_VALUE);

export function useGroupViewContext(): GroupViewContextValue {
  return React.useContext(GroupViewContext);
}
