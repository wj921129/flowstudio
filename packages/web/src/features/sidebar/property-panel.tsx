import React, { useCallback, useState, useEffect, useRef } from 'react';
import {
  X,
  Layers,
  Trash2,
  RotateCcw,
  CirclePlay,
  Square,
  Diamond,
  ArrowRightLeft,
  FileText,
  Workflow,
  Database,
  StickyNote,
  Spline,
  Check,
  Lock,
  Pin,
  Unlock,
  Plus,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import {
  EDGE_ROUTING_TYPES,
  EDGE_ROUTING_LABELS,
  getNodeRegistryEntry,
  getDefaultNodeSize,
  normalizeDetailItems,
  normalizeKeyRules,
  resolveEdgeRoutingType,
  resolveNodeContent,
  resolveNodeDetailItems,
  resolveNodeImplLocation,
  resolveNodeKeyRules,
  resolveNodeSourceLocation,
  resolveNodeTechDetail,
  resolveNodeTitle,
  type FlowNode,
  type FlowEdge,
  type NodeDetailItem,
  type NodeKeyRule,
  type NodeLockMode,
  type SpecEdgeRouting,
} from '@flowstudio/shared';
import { useFlowStore } from '../../stores/flow-store';
import { getNodeDimensions } from '../canvas/utils/group-calculator';
import { isNodeLocked } from '../canvas/utils/node-lock-manager';
import { usePresentationStore } from '../presentation';

const NODE_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  CirclePlay,
  Square,
  Diamond,
  ArrowRightLeft,
  FileText,
  Workflow,
  Database,
  StickyNote,
  Layers,
};

function resolveNodeIcon(iconName?: string): React.ComponentType<{ className?: string }> {
  if (!iconName) return Square;
  return NODE_ICON_MAP[iconName] ?? Square;
}

interface ColorPreset {
  label: string;
  value: string;
}

const FILL_COLOR_PRESETS: ColorPreset[] = [
  { label: '默认底色', value: 'var(--fs-node-bg)' },
  { label: '主色蓝', value: 'var(--fs-palette-1)' },
  { label: '自然绿', value: 'var(--fs-palette-2)' },
  { label: '琥珀黄', value: 'var(--fs-palette-3)' },
  { label: '警示红', value: 'var(--fs-palette-4)' },
  { label: '罗兰紫', value: 'var(--fs-palette-5)' },
  { label: '石板灰', value: 'var(--fs-palette-6)' },
  { label: '便签黄', value: 'var(--fs-note-bg)' },
  { label: '画布底色', value: 'var(--fs-canvas-bg)' },
  { label: '透明', value: 'transparent' },
];

const BORDER_COLOR_PRESETS: ColorPreset[] = [
  { label: '默认边框', value: 'var(--fs-node-border)' },
  { label: '主色蓝', value: 'var(--fs-palette-1)' },
  { label: '自然绿', value: 'var(--fs-palette-2)' },
  { label: '琥珀黄', value: 'var(--fs-palette-3)' },
  { label: '警示红', value: 'var(--fs-palette-4)' },
  { label: '罗兰紫', value: 'var(--fs-palette-5)' },
  { label: '石板灰', value: 'var(--fs-palette-6)' },
  { label: '便签边框', value: 'var(--fs-note-border)' },
  { label: '强调蓝', value: 'var(--fs-accent)' },
];

const FONT_COLOR_PRESETS: ColorPreset[] = [
  { label: '默认文本', value: 'var(--fs-node-text)' },
  { label: '次要文本', value: 'var(--fs-text-muted)' },
  { label: '主色蓝', value: 'var(--fs-palette-1)' },
  { label: '自然绿', value: 'var(--fs-palette-2)' },
  { label: '琥珀黄', value: 'var(--fs-palette-3)' },
  { label: '警示红', value: 'var(--fs-palette-4)' },
  { label: '罗兰紫', value: 'var(--fs-palette-5)' },
];

const EDGE_COLOR_PRESETS: ColorPreset[] = [
  { label: '默认线条', value: 'var(--fs-edge-stroke)' },
  { label: '强调蓝', value: 'var(--fs-accent)' },
  { label: '主色蓝', value: 'var(--fs-palette-1)' },
  { label: '自然绿', value: 'var(--fs-palette-2)' },
  { label: '琥珀黄', value: 'var(--fs-palette-3)' },
  { label: '警示红', value: 'var(--fs-palette-4)' },
  { label: '罗兰紫', value: 'var(--fs-palette-5)' },
  { label: '石板灰', value: 'var(--fs-palette-6)' },
];

interface PaletteColorPickerProps {
  label: string;
  currentValue?: string;
  defaultValue: string;
  presets: ColorPreset[];
  disabled?: boolean;
  onChange: (value: string | undefined) => void;
}

const PaletteColorPicker: React.FC<PaletteColorPickerProps> = ({
  label,
  currentValue,
  defaultValue,
  presets,
  disabled = false,
  onChange,
}) => {
  const activeValue = currentValue || defaultValue;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <label className="text-[11px] font-medium text-[var(--fs-text-muted)]">{label}</label>
        {!disabled && currentValue && currentValue !== defaultValue && (
          <button
            type="button"
            onClick={() => onChange(undefined)}
            className="text-[10px] text-[var(--fs-text-muted)] hover:text-[var(--fs-primary)] flex items-center gap-0.5 transition-colors cursor-pointer"
            title="恢复默认颜色"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span>重置</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-10 gap-1 justify-items-center">
        {presets.map((preset) => {
          const isSelected = activeValue === preset.value;
          const isTransparent = preset.value === 'transparent';
          const isWhiteLike =
            preset.value === 'var(--fs-node-bg)' ||
            preset.value === '#ffffff' ||
            preset.value === '#fff' ||
            preset.value === 'white';
          return (
            <button
              key={preset.value}
              type="button"
              disabled={disabled}
              title={preset.label}
              aria-label={`${label}-${preset.label}`}
              onClick={() => onChange(preset.value)}
              className={`w-[18px] h-[18px] rounded-md border flex items-center justify-center transition-all shrink-0 relative ${
                disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
              } ${
                isSelected
                  ? 'border-[var(--fs-selection-ring)] ring-2 ring-[var(--fs-selection-ring)] ring-offset-1 ring-offset-[var(--fs-surface)] scale-110 shadow-sm z-10'
                  : isWhiteLike
                  ? 'border-slate-300 dark:border-slate-600 hover:scale-105'
                  : 'border-[var(--fs-border)] hover:scale-105 hover:border-[var(--fs-text-muted)]'
              }`}
              style={{
                backgroundColor: isTransparent ? 'transparent' : preset.value,
                backgroundImage: isTransparent
                  ? 'linear-gradient(45deg, #cbd5e1 25%, transparent 25%, transparent 75%, #cbd5e1 75%), linear-gradient(45deg, #cbd5e1 25%, transparent 25%, transparent 75%, #cbd5e1 75%)'
                  : undefined,
                backgroundSize: isTransparent ? '6px 6px' : undefined,
                backgroundPosition: isTransparent ? '0 0, 3px 3px' : undefined,
              }}
            >
              {isSelected && (
                <Check
                  className={`w-3 h-3 ${
                    isWhiteLike || isTransparent
                      ? 'text-slate-900'
                      : 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)]'
                  }`}
                  strokeWidth={3}
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};

interface PropertyTextInputProps {
  label: string;
  value: string;
  placeholder?: string;
  multiline?: boolean;
  rows?: number;
  disabled?: boolean;
  onChangeCommit: (value: string) => void;
}

const PropertyTextInput: React.FC<PropertyTextInputProps> = ({
  label,
  value,
  placeholder,
  multiline = false,
  rows = 3,
  disabled = false,
  onChangeCommit,
}) => {
  const [localValue, setLocalValue] = useState(value);

  useEffect(() => {
    setLocalValue(value);
  }, [value]);

  const handleBlur = () => {
    if (!disabled && localValue !== value) {
      onChangeCommit(localValue);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (multiline) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.currentTarget.blur();
      } else if (e.key === 'Escape') {
        setLocalValue(value);
        e.currentTarget.blur();
      }
      return;
    }
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      setLocalValue(value);
      e.currentTarget.blur();
    }
  };

  const sharedClass =
    'w-full px-2.5 py-1.5 text-xs rounded-lg bg-[var(--fs-bg)] border border-[var(--fs-border)] text-[var(--fs-text)] outline-none focus:border-[var(--fs-primary)] transition-colors disabled:opacity-60 disabled:cursor-not-allowed';

  return (
    <div>
      <label className="text-[11px] font-medium text-[var(--fs-text-muted)] block mb-1">
        {label}
      </label>
      {multiline ? (
        <textarea
          rows={rows}
          value={localValue}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => setLocalValue(e.target.value)}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          className={`${sharedClass} leading-relaxed resize-y`}
        />
      ) : (
        <input
          type="text"
          value={localValue}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => setLocalValue(e.target.value)}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          className={sharedClass}
        />
      )}
    </div>
  );
};

const KeyRulesEditor: React.FC<{
  nodeId: string;
  rules: NodeKeyRule[];
  disabled: boolean;
  onCommit: (next: NodeKeyRule[]) => void;
}> = ({ nodeId, rules, disabled, onCommit }) => {
  const serialized = JSON.stringify(rules);
  const lastNodeIdRef = useRef(nodeId);
  const lastCommittedRef = useRef(serialized);
  const [draft, setDraft] = useState<NodeKeyRule[]>(rules);

  useEffect(() => {
    if (lastNodeIdRef.current !== nodeId || serialized !== lastCommittedRef.current) {
      lastNodeIdRef.current = nodeId;
      lastCommittedRef.current = serialized;
      setDraft(rules);
    }
  }, [nodeId, serialized]);

  const inputClass =
    'w-full px-1.5 py-1 text-[11px] rounded border border-[var(--fs-border)] bg-[var(--fs-bg)] text-[var(--fs-text)] focus:outline-none focus:ring-1 focus:ring-[var(--fs-primary)] disabled:opacity-50 disabled:cursor-not-allowed';

  const commit = (list: NodeKeyRule[]) => {
    const normalized = normalizeKeyRules(list);
    const nextSerialized = JSON.stringify(normalized);
    if (nextSerialized !== lastCommittedRef.current) {
      lastCommittedRef.current = nextSerialized;
      onCommit(normalized);
    }
  };

  return (
    <div className="space-y-1.5 pt-2 border-t border-[var(--fs-border)]/70">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[var(--fs-text)]">
          关键状态 / 规则（可选）
          {draft.length > 0 && <span className="ml-1 text-[10px] font-normal text-[var(--fs-text-muted)]">{draft.length}</span>}
        </span>
        <button
          type="button"
          disabled={disabled || draft.length >= 12}
          onClick={() => setDraft([...draft, { label: '', value: '' }])}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] rounded border border-[var(--fs-border)] text-[var(--fs-text-muted)] hover:text-[var(--fs-primary)] hover:border-[var(--fs-primary)]/40 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          <Plus className="w-3 h-3" />
          <span>添加</span>
        </button>
      </div>
      {draft.map((rule, idx) => (
        <div key={idx} className="flex items-center gap-1">
          <input
            type="text"
            value={rule.label}
            placeholder="项名"
            disabled={disabled}
            onChange={(e) => {
              const next = draft.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r));
              setDraft(next);
            }}
            onBlur={() => commit(draft)}
            className={`${inputClass} w-20 shrink-0`}
          />
          <input
            type="text"
            value={rule.value}
            placeholder="关键值"
            disabled={disabled}
            onChange={(e) => {
              const next = draft.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r));
              setDraft(next);
            }}
            onBlur={() => commit(draft)}
            className={`${inputClass} flex-1 min-w-0`}
          />
          <button
            type="button"
            disabled={disabled}
            title="删除规则"
            aria-label="删除规则"
            onClick={() => {
              const next = draft.filter((_, i) => i !== idx);
              setDraft(next);
              commit(next);
            }}
            className="p-1 rounded text-[var(--fs-text-muted)] hover:text-red-500 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      ))}
    </div>
  );
};

const DetailItemsEditor: React.FC<{
  nodeId: string;
  items: NodeDetailItem[];
  disabled: boolean;
  onCommit: (next: NodeDetailItem[]) => void;
}> = ({ nodeId, items, disabled, onCommit }) => {
  const serialized = JSON.stringify(items);
  const lastNodeIdRef = useRef(nodeId);
  const lastCommittedRef = useRef(serialized);
  const [draft, setDraft] = useState<NodeDetailItem[]>(items);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  useEffect(() => {
    if (lastNodeIdRef.current !== nodeId) {
      lastNodeIdRef.current = nodeId;
      lastCommittedRef.current = serialized;
      setDraft(items);
      setExpandedIdx(null);
    } else if (serialized !== lastCommittedRef.current) {
      lastCommittedRef.current = serialized;
      setDraft(items);
    }
  }, [nodeId, serialized]);

  const inputClass =
    'w-full px-1.5 py-1 text-[11px] rounded border border-[var(--fs-border)] bg-[var(--fs-bg)] text-[var(--fs-text)] focus:outline-none focus:ring-1 focus:ring-[var(--fs-primary)] disabled:opacity-50 disabled:cursor-not-allowed';

  const commit = (list: NodeDetailItem[]) => {
    const normalized = normalizeDetailItems(list);
    const nextSerialized = JSON.stringify(normalized);
    if (nextSerialized !== lastCommittedRef.current) {
      lastCommittedRef.current = nextSerialized;
      onCommit(normalized);
    }
  };

  const updateField = (idx: number, key: keyof NodeDetailItem, value: string) => {
    setDraft((prev) => prev.map((it, i) => (i === idx ? { ...it, [key]: value } : it)));
  };

  return (
    <div className="space-y-1.5 pt-2 border-t border-[var(--fs-border)]/70">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[var(--fs-text)]">
          业务步骤 / 分支（可选）
          {draft.length > 0 && <span className="ml-1 text-[10px] font-normal text-[var(--fs-text-muted)]">{draft.length}</span>}
        </span>
        <button
          type="button"
          disabled={disabled || draft.length >= 20}
          onClick={() => {
            const next = [...draft, { title: '', condition: '', summary: '', sourceLocation: '', implLocation: '' }];
            setDraft(next);
            setExpandedIdx(next.length - 1);
          }}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] rounded border border-[var(--fs-border)] text-[var(--fs-text-muted)] hover:text-[var(--fs-primary)] hover:border-[var(--fs-primary)]/40 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          <Plus className="w-3 h-3" />
          <span>添加</span>
        </button>
      </div>
      {draft.map((item, idx) => {
        const isOpen = expandedIdx === idx;
        return (
          <div key={idx} className="rounded-md border border-[var(--fs-border)]/80 bg-[var(--fs-bg)]/40">
            <div className="flex items-center justify-between gap-1 px-2 py-1">
              <button
                type="button"
                onClick={() => setExpandedIdx(isOpen ? null : idx)}
                className="flex items-center gap-1 min-w-0 flex-1 text-left text-[11px] text-[var(--fs-text)] cursor-pointer"
              >
                {isOpen ? <ChevronDown className="w-3 h-3 shrink-0" /> : <ChevronRight className="w-3 h-3 shrink-0" />}
                <span className="truncate font-medium">
                  {idx + 1}. {item.title?.trim() || item.summary.trim() || '未命名步骤'}
                </span>
              </button>
              <button
                type="button"
                disabled={disabled}
                title="删除步骤"
                aria-label="删除步骤"
                onClick={() => {
                  const next = draft.filter((_, i) => i !== idx);
                  setDraft(next);
                  commit(next);
                  setExpandedIdx((prev) => (prev === idx ? null : prev !== null && prev > idx ? prev - 1 : prev));
                }}
                className="p-0.5 rounded text-[var(--fs-text-muted)] hover:text-red-500 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
            {isOpen && (
              <div className="space-y-1.5 px-2 pb-2 pt-1 border-t border-[var(--fs-border)]/60">
                <input
                  type="text"
                  value={item.title ?? ''}
                  placeholder="业务/步骤名"
                  disabled={disabled}
                  onChange={(e) => updateField(idx, 'title', e.target.value)}
                  onBlur={() => commit(draft)}
                  className={inputClass}
                />
                <input
                  type="text"
                  value={item.condition ?? ''}
                  placeholder="判断条件/状态（可选）"
                  disabled={disabled}
                  onChange={(e) => updateField(idx, 'condition', e.target.value)}
                  onBlur={() => commit(draft)}
                  className={inputClass}
                />
                <textarea
                  rows={2}
                  value={item.summary}
                  placeholder="业务说明"
                  disabled={disabled}
                  onChange={(e) => updateField(idx, 'summary', e.target.value)}
                  onBlur={() => commit(draft)}
                  className={`${inputClass} resize-y`}
                />
                <input
                  type="text"
                  value={item.sourceLocation ?? ''}
                  placeholder="代码位置，如 OrderService.java:42"
                  disabled={disabled}
                  onChange={(e) => updateField(idx, 'sourceLocation', e.target.value)}
                  onBlur={() => commit(draft)}
                  className={inputClass}
                />
                <input
                  type="text"
                  value={item.implLocation ?? ''}
                  placeholder="实现位置（可选），如 OrderMapper.xml:20"
                  disabled={disabled}
                  onChange={(e) => updateField(idx, 'implLocation', e.target.value)}
                  onBlur={() => commit(draft)}
                  className={inputClass}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

const LOCK_MODE_OPTIONS: ReadonlyArray<{
  value: NodeLockMode;
  label: string;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  activeClass: string;
}> = [
  {
    value: 'none',
    label: '未锁定',
    title: '未锁定 - 允许移动、编辑与删除',
    icon: Unlock,
    activeClass: 'bg-[var(--fs-surface)] text-[var(--fs-text)] shadow-xs ring-1 ring-[var(--fs-border)]',
  },
  {
    value: 'position',
    label: '坐标锁',
    title: '坐标锁定 - 禁止拖拽，允许编辑文案与删除',
    icon: Pin,
    activeClass: 'bg-amber-500/15 text-amber-600 ring-1 ring-amber-500/40 font-medium',
  },
  {
    value: 'full',
    label: '完全锁',
    title: '完全锁定 - 禁止移动、编辑与删除',
    icon: Lock,
    activeClass: 'bg-rose-500/15 text-rose-600 ring-1 ring-rose-500/40 font-medium',
  },
];

const LockModeControl: React.FC<{
  value: NodeLockMode | 'mixed';
  onChange: (mode: NodeLockMode) => void;
}> = ({ value, onChange }) => (
  <div className="space-y-1.5 pt-3 border-t border-[var(--fs-border)]">
    <div className="flex items-center justify-between">
      <span className="text-[11px] font-medium text-[var(--fs-text-muted)]">锁定模式</span>
      <span className="text-[10px] text-[var(--fs-text-muted)]">Ctrl+L</span>
    </div>
    <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--fs-bg)] border border-[var(--fs-border)]">
      {LOCK_MODE_OPTIONS.map((opt) => {
        const Icon = opt.icon;
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-label={opt.label}
            aria-pressed={active}
            title={opt.title}
            onClick={() => onChange(opt.value)}
            className={`flex items-center justify-center gap-1 py-1 px-1.5 rounded-md text-[11px] transition-colors cursor-pointer ${
              active
                ? opt.activeClass
                : 'text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-surface)]/60'
            }`}
          >
            <Icon className="w-3 h-3 shrink-0" />
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
    {value === 'mixed' && (
      <p className="text-[10px] text-[var(--fs-text-muted)]">当前为混合锁定状态，点击档位统一设置</p>
    )}
  </div>
);

export interface PropertyPanelProps {
  className?: string;
}

export const PropertyPanel: React.FC<PropertyPanelProps> = ({ className = '' }) => {
  const nodes = useFlowStore((s) => s.nodes);
  const edges = useFlowStore((s) => s.edges);
  const selectedNodeIds = useFlowStore((s) => s.selectedNodeIds);
  const selectedEdgeId = useFlowStore((s) => s.selectedEdgeId);
  const activeTool = useFlowStore((s) => s.activeTool);
  const isSpacePanning = useFlowStore((s) => s.isSpacePanning);
  const updateNodeData = useFlowStore((s) => s.updateNodeData);
  const updateNodeDimensions = useFlowStore((s) => s.updateNodeDimensions);
  const updateEdgeData = useFlowStore((s) => s.updateEdgeData);
  const setSelectedLockMode = useFlowStore((s) => s.setSelectedLockMode);
  const setSelectedNodes = useFlowStore((s) => s.setSelectedNodes);
  const setSelectedEdge = useFlowStore((s) => s.setSelectedEdge);
  const deleteSelected = useFlowStore((s) => s.deleteSelected);
  const isReadOnly = usePresentationStore((s) => s.isReadOnly);

  const selectedIdSet = new Set(selectedNodeIds);
  const resolvedNodes = nodes.filter((n) => selectedIdSet.has(n.id) || n.selected);
  const isSingleNodeSelected = resolvedNodes.length === 1;
  const isMultiNodeSelected = resolvedNodes.length >= 2;

  const selectedNode: FlowNode | undefined = isSingleNodeSelected ? resolvedNodes[0] : undefined;

  const selectedNodes: FlowNode[] = isMultiNodeSelected ? resolvedNodes : [];

  const selectedEdge: FlowEdge | undefined =
    resolvedNodes.length === 0 && selectedEdgeId
      ? edges.find((e) => e.id === selectedEdgeId)
      : undefined;

  const handleDeselect = useCallback(() => {
    setSelectedNodes([]);
    setSelectedEdge(null);
  }, [setSelectedNodes, setSelectedEdge]);

  if (
    isReadOnly ||
    activeTool === 'pan' ||
    isSpacePanning ||
    (!selectedNode && !isMultiNodeSelected && !selectedEdge)
  ) {
    return null;
  }

  const nodeDisabled = isNodeLocked(selectedNode, 'content');
  const nodeDeleteDisabled = selectedNode
    ? isNodeLocked(selectedNode, 'delete')
    : isMultiNodeSelected
      ? selectedNodes.every((n) => isNodeLocked(n, 'delete'))
      : false;
  const singleLockMode: NodeLockMode = selectedNode?.data?.lockMode ?? 'none';
  const multiLockModes = new Set(selectedNodes.map((n) => n.data?.lockMode ?? 'none'));
  const multiLockValue: NodeLockMode | 'mixed' =
    multiLockModes.size === 1 ? Array.from(multiLockModes)[0] : 'mixed';
  const selectClass =
    'w-full text-[11px] px-1.5 py-1.5 rounded-lg bg-[var(--fs-bg)] border border-[var(--fs-border)] text-[var(--fs-text)] outline-none focus:border-[var(--fs-primary)] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed';

  return (
    <aside
      aria-label="图元属性面板"
      className={`h-full w-64 flex flex-col bg-fs-surface border-l border-fs-border shrink-0 select-none z-10 overflow-hidden ${className}`}
    >
      <div className="h-11 px-3 flex items-center justify-between border-b border-fs-border shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {selectedNode ? (
            React.createElement(resolveNodeIcon(getNodeRegistryEntry(selectedNode.type)?.icon), {
              className: 'w-4 h-4 text-fs-primary shrink-0',
            })
          ) : isMultiNodeSelected ? (
            <Layers className="w-4 h-4 text-fs-primary shrink-0" />
          ) : (
            <Spline className="w-4 h-4 text-fs-primary shrink-0" />
          )}
          <span className="text-xs font-semibold text-fs-text truncate">
            {selectedNode
              ? getNodeRegistryEntry(selectedNode.type)?.label || '节点属性'
              : isMultiNodeSelected
                ? `已选 ${selectedNodes.length} 个节点`
                : '连线属性'}
          </span>
        </div>

        <button
          type="button"
          onClick={handleDeselect}
          aria-label="取消选中"
          title="取消选中"
          className="p-1 rounded-lg text-fs-text-muted hover:text-fs-text hover:bg-fs-bg transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-3">
        {selectedNode && (
          <>
            <div className="space-y-2.5">
              <PropertyTextInput
                label="标题"
                value={resolveNodeTitle(selectedNode.data)}
                placeholder="输入图元标题..."
                disabled={nodeDisabled}
                onChangeCommit={(val) => updateNodeData(selectedNode.id, { title: val, label: val })}
              />

              <PropertyTextInput
                label="业务说明"
                value={resolveNodeContent(selectedNode.data)}
                placeholder="面向产品/运营的业务规则说明 (Ctrl+Enter 提交)..."
                multiline
                rows={3}
                disabled={nodeDisabled}
                onChangeCommit={(val) => updateNodeData(selectedNode.id, { content: val })}
              />

              <KeyRulesEditor
                nodeId={selectedNode.id}
                rules={resolveNodeKeyRules(selectedNode.data)}
                disabled={nodeDisabled}
                onCommit={(keyRules) => updateNodeData(selectedNode.id, { keyRules })}
              />

              <DetailItemsEditor
                nodeId={selectedNode.id}
                items={resolveNodeDetailItems(selectedNode.data)}
                disabled={nodeDisabled}
                onCommit={(detailItems) => updateNodeData(selectedNode.id, { detailItems })}
              />

              <div className="space-y-2 pt-2 border-t border-[var(--fs-border)]/70">
                <div className="text-[11px] font-semibold text-[var(--fs-text)]">开发信息（可选）</div>

                <PropertyTextInput
                  label="代码位置"
                  value={resolveNodeSourceLocation(selectedNode.data)}
                  placeholder="如 OrderService.java:120-145"
                  disabled={nodeDisabled}
                  onChangeCommit={(val) => updateNodeData(selectedNode.id, { sourceLocation: val })}
                />

                <PropertyTextInput
                  label="实现位置"
                  value={resolveNodeImplLocation(selectedNode.data)}
                  placeholder="可选，如 OrderMapper.xml:30-45"
                  disabled={nodeDisabled}
                  onChangeCommit={(val) => updateNodeData(selectedNode.id, { implLocation: val })}
                />

                <PropertyTextInput
                  label="开发细节"
                  value={resolveNodeTechDetail(selectedNode.data)}
                  placeholder="方法名、关键字段、SQL 等，浮窗默认折叠..."
                  multiline
                  rows={2}
                  disabled={nodeDisabled}
                  onChangeCommit={(val) => updateNodeData(selectedNode.id, { techDetail: val })}
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-3 border-t border-[var(--fs-border)]">
              <div className="text-[11px] font-semibold text-[var(--fs-text)]">外观</div>

              <PaletteColorPicker
                label="填充色"
                currentValue={selectedNode.data.style?.fillColor}
                defaultValue="var(--fs-node-bg)"
                presets={FILL_COLOR_PRESETS}
                disabled={nodeDisabled}
                onChange={(val) => updateNodeData(selectedNode.id, { style: { fillColor: val } })}
              />

              <PaletteColorPicker
                label="边框色"
                currentValue={selectedNode.data.style?.borderColor}
                defaultValue="var(--fs-node-border)"
                presets={BORDER_COLOR_PRESETS}
                disabled={nodeDisabled}
                onChange={(val) => updateNodeData(selectedNode.id, { style: { borderColor: val } })}
              />

              <PaletteColorPicker
                label="文字色"
                currentValue={selectedNode.data.style?.fontColor}
                defaultValue="var(--fs-node-text)"
                presets={FONT_COLOR_PRESETS}
                disabled={nodeDisabled}
                onChange={(val) => updateNodeData(selectedNode.id, { style: { fontColor: val } })}
              />

              <div className="grid grid-cols-3 gap-1.5">
                <div>
                  <label className="text-[11px] font-medium text-[var(--fs-text-muted)] block mb-1">
                    线宽
                  </label>
                  <select
                    disabled={nodeDisabled}
                    value={selectedNode.data.style?.borderWidth ?? 1.5}
                    onChange={(e) =>
                      updateNodeData(selectedNode.id, {
                        style: { borderWidth: parseFloat(e.target.value) },
                      })
                    }
                    className={selectClass}
                  >
                    <option value={1}>1px</option>
                    <option value={1.5}>1.5px</option>
                    <option value={2}>2px</option>
                    <option value={3}>3px</option>
                    <option value={4}>4px</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-medium text-[var(--fs-text-muted)] block mb-1">
                    线型
                  </label>
                  <select
                    disabled={nodeDisabled}
                    value={selectedNode.data.style?.borderStyle ?? 'solid'}
                    onChange={(e) =>
                      updateNodeData(selectedNode.id, {
                        style: { borderStyle: e.target.value as 'solid' | 'dashed' },
                      })
                    }
                    className={selectClass}
                  >
                    <option value="solid">实线</option>
                    <option value="dashed">虚线</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-medium text-[var(--fs-text-muted)] block mb-1">
                    字号
                  </label>
                  <select
                    disabled={nodeDisabled}
                    value={selectedNode.data.style?.fontSize ?? 14}
                    onChange={(e) =>
                      updateNodeData(selectedNode.id, {
                        style: { fontSize: parseInt(e.target.value, 10) },
                      })
                    }
                    className={selectClass}
                  >
                    <option value={12}>12px</option>
                    <option value={14}>14px</option>
                    <option value={16}>16px</option>
                    <option value={18}>18px</option>
                    <option value={20}>20px</option>
                  </select>
                </div>
              </div>
            </div>

            {(() => {
              const dimensions = getNodeDimensions(selectedNode);
              const defaultSize = getDefaultNodeSize(selectedNode.type);
              const isCustomSize =
                Math.round(dimensions.width) !== defaultSize.width ||
                Math.round(dimensions.height) !== defaultSize.height;

              return (
                <div className="space-y-1.5 pt-3 border-t border-[var(--fs-border)]">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-medium text-[var(--fs-text-muted)]">
                      尺寸
                    </label>
                    {isCustomSize && !nodeDisabled && (
                      <button
                        type="button"
                        onClick={() =>
                          updateNodeDimensions(
                            selectedNode.id,
                            defaultSize.width,
                            defaultSize.height
                          )
                        }
                        className="text-[10px] text-[var(--fs-text-muted)] hover:text-[var(--fs-primary)] flex items-center gap-0.5 transition-colors cursor-pointer"
                        title="恢复预设尺寸"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        <span>重置</span>
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[var(--fs-bg)] border border-[var(--fs-border)] focus-within:border-[var(--fs-primary)]">
                      <span className="text-[10px] font-mono text-[var(--fs-text-muted)]">W</span>
                      <input
                        type="number"
                        aria-label="宽度"
                        min={20}
                        max={2000}
                        step={15}
                        disabled={nodeDisabled}
                        value={Math.round(dimensions.width)}
                        onChange={(e) => {
                          const val = parseInt(e.target.value, 10);
                          if (!isNaN(val) && val > 0) {
                            updateNodeDimensions(selectedNode.id, val, dimensions.height);
                          }
                        }}
                        className="w-full text-xs bg-transparent text-[var(--fs-text)] outline-none font-mono disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[var(--fs-bg)] border border-[var(--fs-border)] focus-within:border-[var(--fs-primary)]">
                      <span className="text-[10px] font-mono text-[var(--fs-text-muted)]">H</span>
                      <input
                        type="number"
                        aria-label="高度"
                        min={20}
                        max={2000}
                        step={15}
                        disabled={nodeDisabled}
                        value={Math.round(dimensions.height)}
                        onChange={(e) => {
                          const val = parseInt(e.target.value, 10);
                          if (!isNaN(val) && val > 0) {
                            updateNodeDimensions(selectedNode.id, dimensions.width, val);
                          }
                        }}
                        className="w-full text-xs bg-transparent text-[var(--fs-text)] outline-none font-mono disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            {selectedNode.type === 'group' && (
              <div className="pt-3 border-t border-[var(--fs-border)]">
                <div className="flex items-center justify-between p-2 rounded-lg bg-[var(--fs-bg)] border border-[var(--fs-border)]">
                  <div className="flex flex-col">
                    <span className="text-xs font-medium text-[var(--fs-text)]">容器框形态</span>
                    <span className="text-[10px] text-[var(--fs-text-muted)]">
                      {selectedNode.data.isFrame ? '显式容器框' : '纯逻辑组合框'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    disabled={nodeDisabled}
                    aria-checked={Boolean(selectedNode.data.isFrame)}
                    onClick={() =>
                      updateNodeData(selectedNode.id, { isFrame: !selectedNode.data.isFrame })
                    }
                    className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors ${
                      nodeDisabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                    } ${
                      selectedNode.data.isFrame
                        ? 'bg-[var(--fs-primary)] justify-end'
                        : 'bg-[var(--fs-border)] justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-[var(--fs-surface)] shadow-xs transition-transform" />
                  </button>
                </div>
              </div>
            )}

            <LockModeControl
              value={singleLockMode}
              onChange={(mode) => updateNodeData(selectedNode.id, { lockMode: mode })}
            />
          </>
        )}

        {isMultiNodeSelected && (
          <div className="space-y-2">
            <p className="text-[11px] text-[var(--fs-text-muted)]">
              批量管理已选节点的锁定状态或删除，可在上方工具栏进行组合与对齐。
            </p>
            <LockModeControl value={multiLockValue} onChange={setSelectedLockMode} />
          </div>
        )}

        {selectedEdge && (
          <div className="space-y-3">
            <PropertyTextInput
              label="标签"
              value={selectedEdge.data?.label || selectedEdge.label || ''}
              placeholder="输入连线标签..."
              onChangeCommit={(val) => updateEdgeData(selectedEdge.id, { label: val })}
            />

            <div className="space-y-2.5 pt-3 border-t border-[var(--fs-border)]">
              <div className="text-[11px] font-semibold text-[var(--fs-text)]">外观</div>

              <div>
                <label className="text-[11px] font-medium text-[var(--fs-text-muted)] block mb-1">
                  连线方式
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--fs-bg)] border border-[var(--fs-border)]">
                  {EDGE_ROUTING_TYPES.map((rt) => {
                    const currentRouting = resolveEdgeRoutingType(selectedEdge);
                    const active = currentRouting === rt;
                    return (
                      <button
                        key={rt}
                        type="button"
                        aria-label={EDGE_ROUTING_LABELS[rt]}
                        aria-pressed={active}
                        onClick={() => updateEdgeData(selectedEdge.id, { routingType: rt as SpecEdgeRouting })}
                        className={`py-1 px-1.5 rounded-md text-[11px] transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--fs-surface)] text-[var(--fs-primary)] font-medium shadow-xs ring-1 ring-[var(--fs-primary)]/30'
                            : 'text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-surface)]/60'
                        }`}
                      >
                        {EDGE_ROUTING_LABELS[rt]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(selectedEdge.data?.manualRoute || (selectedEdge.data?.waypoints?.length ?? 0) > 0) && (
                <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-[var(--fs-bg)] border border-[var(--fs-border)]">
                  <span className="text-[11px] text-[var(--fs-text-muted)]">
                    {selectedEdge.data?.manualRoute ? '已固定手动路线' : '含自定义折点'}
                  </span>
                  <button
                    type="button"
                    aria-label="恢复自动走线"
                    onClick={() => updateEdgeData(selectedEdge.id, { waypoints: undefined, manualRoute: undefined })}
                    className="px-2 py-0.5 rounded-md text-[11px] font-medium text-[var(--fs-primary)] hover:bg-[var(--fs-surface)] border border-[var(--fs-primary)]/30 transition-colors cursor-pointer shrink-0"
                  >
                    恢复自动走线
                  </button>
                </div>
              )}

              <PaletteColorPicker
                label="线条颜色"
                currentValue={selectedEdge.data?.style?.strokeColor}
                defaultValue="var(--fs-edge-stroke)"
                presets={EDGE_COLOR_PRESETS}
                onChange={(val) => updateEdgeData(selectedEdge.id, { style: { strokeColor: val } })}
              />

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-medium text-[var(--fs-text-muted)] block mb-1">
                    粗细
                  </label>
                  <select
                    value={selectedEdge.data?.style?.strokeWidth ?? 1.5}
                    onChange={(e) =>
                      updateEdgeData(selectedEdge.id, {
                        style: { strokeWidth: parseFloat(e.target.value) },
                      })
                    }
                    className={selectClass}
                  >
                    <option value={1}>1px</option>
                    <option value={1.5}>1.5px</option>
                    <option value={2}>2px</option>
                    <option value={3}>3px</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-medium text-[var(--fs-text-muted)] block mb-1">
                    线型
                  </label>
                  <select
                    value={selectedEdge.data?.style?.strokeStyle ?? 'solid'}
                    onChange={(e) =>
                      updateEdgeData(selectedEdge.id, {
                        style: { strokeStyle: e.target.value as 'solid' | 'dashed' | 'dotted' },
                      })
                    }
                    className={selectClass}
                  >
                    <option value="solid">实线</option>
                    <option value="dashed">虚线</option>
                    <option value="dotted">点线</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between p-2 rounded-lg bg-[var(--fs-bg)] border border-[var(--fs-border)]">
                <span className="text-xs font-medium text-[var(--fs-text)]">动画流动</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(selectedEdge.data?.style?.animated || selectedEdge.animated)}
                  onClick={() => {
                    const isCurrentlyAnimated = Boolean(
                      selectedEdge.data?.style?.animated || selectedEdge.animated
                    );
                    updateEdgeData(selectedEdge.id, {
                      style: { animated: !isCurrentlyAnimated },
                    });
                  }}
                  className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors cursor-pointer ${
                    selectedEdge.data?.style?.animated || selectedEdge.animated
                      ? 'bg-[var(--fs-primary)] justify-end'
                      : 'bg-[var(--fs-border)] justify-start'
                  }`}
                >
                  <span className="w-4 h-4 rounded-full bg-[var(--fs-surface)] shadow-xs transition-transform" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="p-3 border-t border-[var(--fs-border)] mt-auto shrink-0 bg-[var(--fs-surface)]">
        <button
          type="button"
          disabled={selectedNode || isMultiNodeSelected ? nodeDeleteDisabled : false}
          onClick={() => deleteSelected()}
          className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[var(--fs-palette-4)] hover:bg-[var(--fs-palette-4)]/10 border border-[var(--fs-palette-4)]/30 hover:border-[var(--fs-palette-4)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>{selectedNode ? '删除节点' : isMultiNodeSelected ? '删除已选节点' : '删除连线'}</span>
        </button>
      </div>
    </aside>
  );
};
