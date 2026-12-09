import React from 'react';
import { useFlowStore } from '../../stores/flow-store';
import { useCommentsStore } from '../comments';
import { usePresentationStore } from '../presentation';

export type RightPanelTabId = 'copilot' | 'mermaid' | 'history' | 'review';

const TABS: Array<{ id: RightPanelTabId; label: string; writeOnly?: boolean }> = [
  { id: 'copilot', label: 'AI', writeOnly: true },
  { id: 'mermaid', label: 'Mermaid' },
  { id: 'history', label: '版本', writeOnly: true },
  { id: 'review', label: '评审' },
];

export const RightPanelTabs: React.FC<{ activeTab: RightPanelTabId }> = ({ activeTab }) => {
  const isReadOnly = usePresentationStore((s) => s.isReadOnly);

  const handleSwitch = (tab: RightPanelTabId) => {
    if (tab === activeTab) return;
    const flow = useFlowStore.getState();
    const comments = useCommentsStore.getState();
    flow.setCopilotOpen(tab === 'copilot');
    flow.setMermaidDrawerOpen(tab === 'mermaid');
    flow.setHistoryDrawerOpen(tab === 'history');
    comments.setReviewDrawerOpen(tab === 'review');
  };

  return (
    <div className="px-2 py-1.5 border-b border-fs-border bg-fs-bg/40 flex items-center gap-1 shrink-0 select-none">
      {TABS.filter((t) => !(isReadOnly && t.writeOnly)).map((t) => {
        const isActive = t.id === activeTab;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => handleSwitch(t.id)}
            title={t.label}
            className={`flex-1 py-1 px-1.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
              isActive
                ? 'bg-fs-surface text-fs-primary border border-fs-border shadow-xs'
                : 'text-fs-text-muted hover:text-fs-text hover:bg-fs-surface/60 cursor-pointer'
            }`}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
};
