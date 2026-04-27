import * as electronRenderer from 'electron/renderer';
import type { IpcRendererEvent } from 'electron';
import { IPC_CHANNELS } from '../shared/ipc';
import type {
  AppStatusMessage,
  DashboardApi,
  ExtensionLoadPayload,
  IconPickPayload,
  IconPickResult,
  ExtensionOperationResult,
  MenuCommandMessage,
  MenuPopupPayload,
  ModalVisibilityPayload,
  SurfaceSuspensionPayload,
  ExtensionRemovePayload,
  TileBoundsBatchPayload,
  TileControlPayload,
  TileCreatePayload,
  TileEventMessage,
  TileNavigatePayload,
  TileRemovePayload,
  SessionCacheClearResult,
  ShortcutBindingsUpdatePayload,
  ShortcutCommandMessage,
  WindowChromeThemePayload,
  WorkspaceOverflowMenuPayload,
  WorkspaceShortcutMessage,
  WorkspaceLoadPayload,
  WorkspaceLoadResult,
  WorkspaceSavePayload
} from '../shared/types';

const { contextBridge, ipcRenderer } = electronRenderer;

function isTruthyFlag(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

const DEBUG_BOUNDS_ENABLED = isTruthyFlag(process.env.DASHBOARD_DEBUG_BOUNDS);
let rendererBatchSeq = 0;
const lastRendererBoundsByTile = new Map<string, string>();

function getBoundsSignature(item: {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
}): string {
  return `${item.x},${item.y},${item.width},${item.height},${item.visible ? '1' : '0'}`;
}

function logRendererBoundsBatch(payload: TileBoundsBatchPayload): void {
  if (!DEBUG_BOUNDS_ENABLED) {
    return;
  }

  rendererBatchSeq += 1;
  let changedCount = 0;
  for (const item of payload.items) {
    const signature = getBoundsSignature(item);
    const previousSignature = lastRendererBoundsByTile.get(item.tileId);
    const changed = previousSignature !== signature;
    if (changed) {
      changedCount += 1;
      console.log(
        `[bounds] stage=renderer-send batchSeq=${rendererBatchSeq} tileId=${item.tileId} x=${item.x} y=${item.y} width=${item.width} height=${item.height} visible=${item.visible ? '1' : '0'} changed=1`
      );
    }
    lastRendererBoundsByTile.set(item.tileId, signature);
  }

  console.log(
    `[bounds] stage=renderer-send batchSeq=${rendererBatchSeq} items=${payload.items.length} changed=${changedCount}`
  );
}

const api: DashboardApi = {
  platform: process.platform,
  createTile(payload: TileCreatePayload): void {
    ipcRenderer.send(IPC_CHANNELS.tileCreate, payload);
  },
  removeTile(payload: TileRemovePayload): void {
    ipcRenderer.send(IPC_CHANNELS.tileRemove, payload);
  },
  navigateTile(payload: TileNavigatePayload): void {
    ipcRenderer.send(IPC_CHANNELS.tileNavigate, payload);
  },
  controlTile(payload: TileControlPayload): void {
    ipcRenderer.send(IPC_CHANNELS.tileControl, payload);
  },
  sendBoundsBatch(payload: TileBoundsBatchPayload): void {
    logRendererBoundsBatch(payload);
    ipcRenderer.send(IPC_CHANNELS.tileBoundsBatch, payload);
  },
  saveWorkspace(payload: WorkspaceSavePayload): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceSave, payload);
  },
  loadWorkspace(payload: WorkspaceLoadPayload): Promise<WorkspaceLoadResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.workspaceLoad, payload);
  },
  loadExtension(payload: ExtensionLoadPayload): Promise<ExtensionOperationResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.extensionsLoad, payload);
  },
  removeExtension(payload: ExtensionRemovePayload): Promise<ExtensionOperationResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.extensionsRemove, payload);
  },
  pickIcon(payload: IconPickPayload = {}): Promise<IconPickResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.iconsPick, payload);
  },
  updateShortcuts(payload: ShortcutBindingsUpdatePayload): void {
    ipcRenderer.send(IPC_CHANNELS.shortcutsUpdate, payload);
  },
  showAppMenu(payload: MenuPopupPayload): void {
    ipcRenderer.send(IPC_CHANNELS.appMenuShow, payload);
  },
  showWorkspaceOverflowMenu(payload: WorkspaceOverflowMenuPayload): void {
    ipcRenderer.send(IPC_CHANNELS.workspaceOverflowMenuShow, payload);
  },
  setWindowChromeTheme(payload: WindowChromeThemePayload): void {
    ipcRenderer.send(IPC_CHANNELS.windowChromeTheme, payload);
  },
  setModalVisibility(payload: ModalVisibilityPayload): void {
    ipcRenderer.send(IPC_CHANNELS.modalVisibility, payload);
  },
  setScrollSurfaceSuspended(payload: SurfaceSuspensionPayload): void {
    ipcRenderer.send(IPC_CHANNELS.scrollSurfaceSuspension, payload);
  },
  clearSessionCache(): Promise<SessionCacheClearResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.sessionClearCache);
  },
  onTileEvent(listener: (message: TileEventMessage) => void): () => void {
    const wrapped = (_event: IpcRendererEvent, message: TileEventMessage) => listener(message);
    ipcRenderer.on(IPC_CHANNELS.tileEvent, wrapped);
    return () => {
      ipcRenderer.off(IPC_CHANNELS.tileEvent, wrapped);
    };
  },
  onAppStatus(listener: (message: AppStatusMessage) => void): () => void {
    const wrapped = (_event: IpcRendererEvent, message: AppStatusMessage) => listener(message);
    ipcRenderer.on(IPC_CHANNELS.appStatus, wrapped);
    return () => {
      ipcRenderer.off(IPC_CHANNELS.appStatus, wrapped);
    };
  },
  onWorkspaceShortcut(listener: (message: WorkspaceShortcutMessage) => void): () => void {
    const wrapped = (_event: IpcRendererEvent, message: WorkspaceShortcutMessage) => listener(message);
    ipcRenderer.on(IPC_CHANNELS.workspaceShortcut, wrapped);
    return () => {
      ipcRenderer.off(IPC_CHANNELS.workspaceShortcut, wrapped);
    };
  },
  onShortcutCommand(listener: (message: ShortcutCommandMessage) => void): () => void {
    const wrapped = (_event: IpcRendererEvent, message: ShortcutCommandMessage) => listener(message);
    ipcRenderer.on(IPC_CHANNELS.shortcutCommand, wrapped);
    return () => {
      ipcRenderer.off(IPC_CHANNELS.shortcutCommand, wrapped);
    };
  },
  onMenuCommand(listener: (message: MenuCommandMessage) => void): () => void {
    const wrapped = (_event: IpcRendererEvent, message: MenuCommandMessage) => listener(message);
    ipcRenderer.on(IPC_CHANNELS.menuCommand, wrapped);
    return () => {
      ipcRenderer.off(IPC_CHANNELS.menuCommand, wrapped);
    };
  }
};

contextBridge.exposeInMainWorld('dashboard', api);
