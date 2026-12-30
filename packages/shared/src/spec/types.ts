import type { EdgeStrokeStyle, FlowNodeType } from '../types.js';
import type { NodeDetailItem, NodeKeyRule } from '../node-detail.js';

export type Paradigm = 'circuit-flow' | 'timeline-annotated' | 'swimlane' | 'tiered-dag' | 'tree';
export type SwimlaneOrientation = 'horizontal' | 'vertical';
export type SpecEdgeRouting = 'orthogonal' | 'straight' | 'brace';
export type SpecRole = 'main' | 'branch' | 'annotation';
export type SpecEdgeKind = 'next' | 'branch' | 'loop' | 'jump' | 'annotate' | 'tree';

export interface SpecGroup {
  id: string;
  title?: string;
  label?: string;
  summary?: string;
  collapsed?: boolean;
  headerColor?: string;
}

export interface SpecNode {
  id: string;
  title?: string;
  label?: string;
  type?: FlowNodeType;
  role?: SpecRole;
  laneId?: string;
  groupId?: string;
  attachTo?: string;
  content?: string;
  description?: string;
  keyRules?: NodeKeyRule[];
  detailItems?: NodeDetailItem[];
  techDetail?: string;
  sourceLocation?: string;
  implLocation?: string;
  earlyExit?: boolean;
}

export interface SpecEdge {
  from: string;
  to: string;
  kind?: SpecEdgeKind;
  label?: string;
  strokeStyle?: EdgeStrokeStyle;
  routingType?: SpecEdgeRouting;
  sourceHandle?: string;
  targetHandle?: string;
}

export interface DiagramSpec {
  paradigm: Paradigm;
  orientation?: SwimlaneOrientation;
  edgeRouting?: SpecEdgeRouting;
  adaptiveEdgeLabels?: boolean;
  title?: string;
  lanes?: Array<{ id: string; label: string }>;
  groups?: SpecGroup[];
  nodes: SpecNode[];
  edges: SpecEdge[];
}
