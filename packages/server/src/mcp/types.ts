/**
 * @fileoverview MCP (Model Context Protocol) 核心协议与工具定义
 * @description 遵循 MCP JSON-RPC 2.0 规范，定义 FlowStudio 7 大协同操作工具
 */

import type { EdgeStrokeStyle, NodeDetailItem, NodeKeyRule, SpecEdgeRouting } from '@flowstudio/shared';

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface McpInsertNodeSpec {
  id?: string;
  type?: string;
  title?: string;
  label?: string;
  content?: string;
  description?: string;
  keyRules?: NodeKeyRule[];
  detailItems?: NodeDetailItem[];
  techDetail?: string;
  sourceLocation?: string;
  implLocation?: string;
  laneId?: string;
  groupId?: string;
  style?: Record<string, unknown>;
}

export type McpOp =
  | { op: 'add_node'; type?: string; title?: string; label?: string; content?: string; description?: string; keyRules?: NodeKeyRule[]; detailItems?: NodeDetailItem[]; techDetail?: string; sourceLocation?: string; implLocation?: string; id?: string; laneId?: string; groupId?: string; isFrame?: boolean; isCollapsed?: boolean; headerColor?: string; role?: 'main' | 'branch' | 'annotation'; attachTo?: string; earlyExit?: boolean; style?: Record<string, unknown> }
  | { op: 'update_node'; id: string; title?: string; label?: string; content?: string; description?: string; keyRules?: NodeKeyRule[]; detailItems?: NodeDetailItem[]; techDetail?: string; sourceLocation?: string; implLocation?: string; groupId?: string | null; isFrame?: boolean; isCollapsed?: boolean; headerColor?: string | null; earlyExit?: boolean; style?: Record<string, unknown> }
  | { op: 'delete_node'; id: string }
  | { op: 'connect'; source: string; target: string; sourceHandle?: string; targetHandle?: string; label?: string; kind?: 'next' | 'branch' | 'loop' | 'jump' | 'annotate' | 'tree'; strokeStyle?: EdgeStrokeStyle; routingType?: SpecEdgeRouting; style?: Record<string, unknown> }
  | { op: 'disconnect'; edgeId?: string; source?: string; target?: string }
  | { op: 'add_lane'; label: string; id?: string; poolId?: string }
  | { op: 'move_to_lane'; nodeId: string; laneId: string }
  | { op: 'move_node'; id: string; position: { x: number; y: number } }
  | { op: 'update_edge'; id: string; label?: string; sourceHandle?: string; targetHandle?: string; strokeStyle?: EdgeStrokeStyle; routingType?: SpecEdgeRouting; style?: Record<string, unknown> }
  | {
      op: 'insert_between';
      source: string;
      target: string;
      node: McpInsertNodeSpec;
      edgeLabel?: string;
      upstreamLabel?: string;
      downstreamLabel?: string;
      direction?: 'RIGHT' | 'DOWN';
      strokeStyle?: EdgeStrokeStyle;
      routingType?: SpecEdgeRouting;
    };

export interface CompactDiagram {
  id: string;
  title: string;
  paradigm?: string;
  orientation?: 'horizontal' | 'vertical';
  edgeRouting?: SpecEdgeRouting;
  mainOrder?: string[];
  lanes: Array<{ id: string; label: string }>;
  groups: Array<{
    id: string;
    title: string;
    label: string;
    summary?: string;
    collapsed?: boolean;
    headerColor?: string;
    position: { x: number; y: number };
    width?: number;
    height?: number;
    lockMode?: 'none' | 'position' | 'full';
  }>;
  nodes: Array<{
    id: string;
    type: string;
    title?: string;
    label: string;
    content?: string;
    keyRules?: NodeKeyRule[];
    detailItems?: NodeDetailItem[];
    techDetail?: string;
    sourceLocation?: string;
    implLocation?: string;
    laneId?: string;
    groupId?: string;
    role?: 'main' | 'branch' | 'annotation';
    attachTo?: string;
    earlyExit?: boolean;
    position: { x: number; y: number };
    lockMode?: 'none' | 'position' | 'full';
  }>;
  edges: Array<{
    id: string;
    source: string;
    target: string;
    sourceHandle?: string;
    targetHandle?: string;
    label?: string;
    kind?: 'next' | 'branch' | 'loop' | 'jump' | 'annotate' | 'tree';
    strokeStyle?: EdgeStrokeStyle;
    routingType?: SpecEdgeRouting;
  }>;
}
