import React, { createContext, useContext, useEffect, useState, useMemo, useCallback, useRef } from 'react';
import * as Y from 'yjs';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import type { DiagramPermissionRole, RotateSignResult, UserIdentity } from '@flowstudio/shared';
import type { CollaborationConnectionStatus } from './types.js';
import { YjsDiagramBridge } from './yjs-doc-bridge.js';
import { CollaborativeUndoManager } from './undo-manager.js';
import { getOrCreateUserIdentity, saveUserNickname } from './user-identity.js';
import { useAwareness } from './use-awareness.js';
import { useRemoteUsersStore } from './remote-users-store.js';
import { createDocEpochGuard } from './doc-epoch-guard.js';
import { NicknameModal } from './nickname-modal.js';
import { useFlowStore } from '../../stores/flow-store.js';
import { useSidebarStore } from '../sidebar/sidebar-store.js';
import { bindCommentsYjs, useCommentsStore } from '../comments/index.js';
import { EdgeRoutingManager } from '../canvas/custom-edges/edge-routing-manager.js';
import { apiClient } from '../../lib/api-client.js';
import { usePresentationStore } from '../presentation/presentation-store.js';
import {
  buildWsAuthToken,
  extractSignFromLocation,
  getDiagramSign,
  hasPromptedUserSign,
  removeDiagramSign,
  setDiagramSign,
  stripSignFromLocation,
  useAdminStore,
  useUserSignStore,
} from '../auth/index.js';

export interface CollaborationContextValue {
  diagramId: string;
  provider: HocuspocusProvider | null;
  doc: Y.Doc;
  bridge: YjsDiagramBridge;
  undoManager: CollaborativeUndoManager;
  connectionStatus: CollaborationConnectionStatus;
  isSynced: boolean;
  currentUser: UserIdentity;
  permissionRole: DiagramPermissionRole | 'checking';
  canEdit: boolean;
  hasSign: boolean;
  editSign: string | null;
  refreshPermission: () => Promise<void>;
  rotateSign: () => Promise<RotateSignResult>;
  updateNickname: (name: string) => void;
  broadcastCursor: (cursor: { x: number; y: number } | null) => void;
  broadcastViewport?: (viewport: { x: number; y: number; zoom: number }) => void;
  broadcastAiPlanning?: (isPlanning: boolean, prompt?: string) => void;
}

interface CollaborationSession {
  doc: Y.Doc;
  bridge: YjsDiagramBridge;
  undoManager: CollaborativeUndoManager;
  provider: HocuspocusProvider;
}

const CollaborationContext = createContext<CollaborationContextValue | null>(null);

export interface CollaborationProviderProps {
  diagramId: string;
  wsUrl?: string;
  children: React.ReactNode;
}

export const CollaborationProvider: React.FC<CollaborationProviderProps> = ({
  diagramId,
  wsUrl,
  children,
}) => {
  const [currentUser, setCurrentUser] = useState<UserIdentity>(() => getOrCreateUserIdentity());
  const [isNicknameModalOpen, setIsNicknameModalOpen] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<CollaborationConnectionStatus>('connecting');
  const [isSynced, setIsSynced] = useState(false);
  const [session, setSession] = useState<CollaborationSession | null>(null);
  const [epochGeneration, setEpochGeneration] = useState(0);
  const [permissionRole, setPermissionRole] = useState<DiagramPermissionRole | 'checking'>('checking');
  const [canEdit, setCanEdit] = useState(false);
  const [hasSign, setHasSign] = useState(false);
  const [editSign, setEditSign] = useState<string | null>(null);

  const authVersion = useAdminStore((s) => s.authVersion);
  const userSignAuthVersion = useUserSignStore((s) => s.authVersion);
  const isUserSignModalOpen = useUserSignStore((s) => s.isModalOpen);
  const userSign = useUserSignStore((s) => s.userSign);
  const combinedAuthVersion = `${authVersion}:${userSignAuthVersion}`;
  const sessionRef = useRef<CollaborationSession | null>(null);
  sessionRef.current = session;
  const wsScopeRef = useRef<string | null>(null);
  const permissionReqIdRef = useRef(0);

  const selectedNodeIds = useFlowStore((s) => s.selectedNodeIds);
  const spotlightActive = useFlowStore((s) => s.spotlightActive);
  const spotlightTargetId = useFlowStore((s) => s.spotlightTargetId);

  const refreshPermission = useCallback(async (allowUrlSign = false, skipSendToken = false) => {
    const reqId = ++permissionReqIdRef.current;
    const urlSign = allowUrlSign ? extractSignFromLocation() : null;
    const hadLocalSign = Boolean(getDiagramSign(diagramId));
    try {
      const perm = await apiClient.getDiagramPermission(diagramId, urlSign ?? undefined);
      if (reqId !== permissionReqIdRef.current) return;
      if (urlSign) {
        if (perm.role === 'collaborator' && perm.canEdit) {
          setDiagramSign(diagramId, urlSign);
        } else if (perm.role === 'readonly') {
          if (hadLocalSign) removeDiagramSign(diagramId);
          useFlowStore.getState().showToast('编辑签名无效或已重置，已进入只读模式');
        }
        stripSignFromLocation();
      } else if (!perm.canEdit && hadLocalSign) {
        removeDiagramSign(diagramId);
        useFlowStore.getState().showToast('编辑签名已失效，已切换为只读模式');
      }
      setPermissionRole(perm.role);
      setCanEdit(perm.canEdit);
      setHasSign(perm.hasSign);
      setEditSign(perm.editSign ?? null);
      const prevScope = wsScopeRef.current;
      const nextScope = perm.canEdit ? 'read-write' : 'readonly';
      wsScopeRef.current = nextScope;
      usePresentationStore.getState().setPermissionReadOnly(!perm.canEdit);
      if (!skipSendToken && sessionRef.current?.provider && prevScope && prevScope !== nextScope) {
        sessionRef.current.provider.sendToken();
      }
    } catch {
      if (reqId !== permissionReqIdRef.current) return;
      setPermissionRole('readonly');
      setCanEdit(false);
      setEditSign(null);
      wsScopeRef.current = 'readonly';
      usePresentationStore.getState().setPermissionReadOnly(true);
    }
  }, [diagramId]);

  const rotateSign = useCallback(async () => {
    try {
      const rotated = await apiClient.rotateDiagramSign(diagramId);
      setHasSign(true);
      setEditSign(rotated.editSign);
      setCanEdit(true);
      wsScopeRef.current = 'read-write';
      usePresentationStore.getState().setPermissionReadOnly(false);
      return rotated;
    } catch (err) {
      await refreshPermission(false);
      throw err;
    }
  }, [diagramId, refreshPermission]);

  const prevDiagramIdRef = useRef<string | null>(null);
  useEffect(() => {
    const isDiagramSwitch = prevDiagramIdRef.current !== diagramId;
    prevDiagramIdRef.current = diagramId;
    if (isDiagramSwitch) {
      setPermissionRole('checking');
      setCanEdit(false);
      setEditSign(null);
      wsScopeRef.current = null;
      usePresentationStore.getState().setPermissionReadOnly(true);
    }
    refreshPermission(true);
    return () => {
      permissionReqIdRef.current += 1;
    };
  }, [diagramId, combinedAuthVersion, refreshPermission]);

  useEffect(() => {
    useSidebarStore.getState().reset();
    useRemoteUsersStore.getState().reset();
    setIsSynced(false);
    setConnectionStatus('connecting');
    wsScopeRef.current = null;

    const d = new Y.Doc();
    const b = new YjsDiagramBridge(d, { localClientId: currentUser.clientId });
    const u = new CollaborativeUndoManager(d, currentUser.clientId);

    const url =
      wsUrl ||
      `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/collaboration`;

    const ws = new HocuspocusProviderWebsocket({
      url,
      autoConnect: false,
    });

    const p = new HocuspocusProvider({
      websocketProvider: ws,
      name: diagramId,
      document: d,
      token: () => buildWsAuthToken(diagramId),
    });
    p.attach();

    let connectTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      ws.connect();
    }, 0);

    const handleStatus = ({ status }: { status: string }) => {
      if (status === 'connected') setConnectionStatus('connected');
      else if (status === 'connecting') setConnectionStatus('connecting');
      else setConnectionStatus('disconnected');
    };

    const handleAuthenticated = ({ scope }: { scope: string }) => {
      wsScopeRef.current = scope;
      if (scope === 'readonly') {
        usePresentationStore.getState().setPermissionReadOnly(true);
        refreshPermission(Boolean(extractSignFromLocation()), true);
      }
    };

    let isCancelled = false;
    const epochGuard = createDocEpochGuard(d, () => {
      if (!isCancelled) {
        setEpochGeneration((g) => g + 1);
      }
    });

    const handleSynced = ({ state }: { state: boolean }) => {
      setIsSynced(state);
      if (state) {
        epochGuard.markSynced();
        const raw = b.getRawTitle();
        if (raw) {
          useFlowStore.setState({ diagramTitle: raw });
        } else {
          apiClient.getDiagram(diagramId).then((meta) => {
            if (isCancelled || !meta?.title) return;
            if (wsScopeRef.current === 'read-write') {
              b.setTitle(meta.title, 'system:init');
            }
            useFlowStore.setState({ diagramTitle: meta.title });
          }).catch(() => {});
        }
      }
    };

    p.on('status', handleStatus);
    p.on('authenticated', handleAuthenticated);
    p.on('synced', handleSynced);

    const unbindStore = useFlowStore.getState().bindCollaboration(b, u);
    const unbindComments = bindCommentsYjs(d, currentUser.clientId);
    const unbindTheme = b.subscribe((state) => {
      if (state.themeId) {
        useSidebarStore.getState().setActiveThemeId(state.themeId);
      }
    });

    setSession({ doc: d, bridge: b, undoManager: u, provider: p });

    return () => {
      isCancelled = true;
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
      p.off('status', handleStatus);
      p.off('authenticated', handleAuthenticated);
      p.off('synced', handleSynced);
      epochGuard.destroy();
      unbindStore();
      unbindComments();
      unbindTheme();
      u.destroy();
      b.destroy();
      p.destroy();
      ws.destroy();
      d.destroy();
      EdgeRoutingManager.getInstance().clear();
      useRemoteUsersStore.getState().reset();
      useFlowStore.getState().resetDiagramState();
      useCommentsStore.getState().reset();
      useSidebarStore.getState().reset();
      setSession(null);
    };
  }, [diagramId, wsUrl, currentUser.clientId, epochGeneration, combinedAuthVersion]);

  useEffect(() => {
    if (currentUser.isFirstVisit && !isUserSignModalOpen && (hasPromptedUserSign() || Boolean(userSign))) {
      setIsNicknameModalOpen(true);
    }
  }, [currentUser.isFirstVisit, isUserSignModalOpen, userSign]);

  // 协同感知 Hook
  const { broadcastCursor, broadcastViewport, broadcastAiPlanning } = useAwareness({
    provider: session?.provider ?? null,
    currentUser,
    selectedNodeIds,
    spotlightTargetId: spotlightActive ? spotlightTargetId : null,
  });

  const handleUpdateNickname = useCallback((name: string) => {
    const updated = saveUserNickname(name);
    setCurrentUser(updated);
  }, []);

  const contextValue = useMemo<CollaborationContextValue | null>(() => {
    if (!session) return null;
    return {
      diagramId,
      provider: session.provider,
      doc: session.doc,
      bridge: session.bridge,
      undoManager: session.undoManager,
      connectionStatus,
      isSynced,
      currentUser,
      permissionRole,
      canEdit,
      hasSign,
      editSign,
      refreshPermission: () => refreshPermission(false),
      rotateSign,
      updateNickname: handleUpdateNickname,
      broadcastCursor,
      broadcastViewport,
      broadcastAiPlanning,
    };
  }, [
    session,
    diagramId,
    connectionStatus,
    isSynced,
    currentUser,
    permissionRole,
    canEdit,
    hasSign,
    editSign,
    refreshPermission,
    rotateSign,
    handleUpdateNickname,
    broadcastCursor,
    broadcastViewport,
    broadcastAiPlanning,
  ]);

  return (
    <CollaborationContext.Provider value={contextValue}>
      {children}
      <NicknameModal
        isOpen={isNicknameModalOpen}
        currentUser={currentUser}
        onSave={handleUpdateNickname}
        onClose={() => setIsNicknameModalOpen(false)}
      />
    </CollaborationContext.Provider>
  );
};

export function useCollaboration(): CollaborationContextValue | null {
  return useContext(CollaborationContext);
}
