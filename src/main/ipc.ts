import * as electronMain from 'electron/main';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { IPC_CHANNELS } from '../shared/ipc';
import { uniqueHosts } from './security';
import { SessionManager } from './session-manager';
import { WorkspaceStore } from './store';
import { TileManager } from './tile-manager';
import type {
  AppSettings,
  ExtensionLoadPayload,
  ExtensionOperationResult,
  ExtensionRemovePayload,
  IconPickPayload,
  IconPickResult,
  MenuPopupPayload,
  ModalVisibilityPayload,
  SurfaceSuspensionPayload,
  SessionCacheClearResult,
  ShortcutBindingsUpdatePayload,
  TileBoundsBatchPayload,
  TileControlPayload,
  TileCreatePayload,
  TileNavigatePayload,
  TileRemovePayload,
  WindowChromeThemePayload,
  WorkspaceOverflowMenuPayload,
  WorkspaceLoadPayload,
  WorkspaceSavePayload
} from '../shared/types';

interface RegisterIpcHandlersInput {
  getWindow: () => electronMain.BrowserWindow | null;
  tileManager: TileManager;
  workspaceStore: WorkspaceStore;
  sessionManager: SessionManager;
  emitStatus: (message: string, level?: 'info' | 'warn' | 'error') => void;
  popupHamburgerMenu: (payload: MenuPopupPayload) => void;
  popupWorkspaceOverflowMenu: (payload: WorkspaceOverflowMenuPayload) => void;
  updateWindowChromeTheme: (payload: WindowChromeThemePayload) => void;
}

const { dialog, ipcMain } = electronMain;
const ICON_EXTENSIONS = new Set(['.svg', '.png', '.jpg', '.jpeg']);
const MAX_ICON_FILE_SIZE_BYTES = 5 * 1024 * 1024;

function buildDashboardIconUrl(fileName: string): string {
  return `dashboard-icon://${fileName}`;
}

function getManagedIconDirectory(): string {
  return path.join(electronMain.app.getPath('userData'), 'icons');
}

function getIconDialogFilters(): electronMain.FileFilter[] {
  return [
    {
      name: 'Supported images',
      extensions: ['svg', 'png', 'jpg', 'jpeg']
    }
  ];
}

function dedupePathArray(paths: string[]): string[] {
  return [...new Set(paths.map((item) => item.trim()).filter(Boolean))];
}

function updateExtensionPaths(
  currentSettings: AppSettings,
  nextPaths: string[]
): AppSettings {
  return {
    ...currentSettings,
    extensionPaths: dedupePathArray(nextPaths)
  };
}

export function registerIpcHandlers({
  getWindow,
  tileManager,
  workspaceStore,
  sessionManager,
  emitStatus,
  popupHamburgerMenu,
  popupWorkspaceOverflowMenu,
  updateWindowChromeTheme
}: RegisterIpcHandlersInput): void {
  ipcMain.on(IPC_CHANNELS.tileCreate, (_event, payload: TileCreatePayload) => {
    const state = workspaceStore.getState();
    const allowedHosts = uniqueHosts([...(payload.allowedHosts ?? []), ...state.settings.allowlistDefaults]);
    tileManager.createTile(payload, allowedHosts);
  });

  ipcMain.on(IPC_CHANNELS.tileRemove, (_event, payload: TileRemovePayload) => {
    tileManager.removeTile(payload.tileId);
  });

  ipcMain.on(IPC_CHANNELS.tileNavigate, (_event, payload: TileNavigatePayload) => {
    tileManager.navigateTile(payload);
  });

  ipcMain.on(IPC_CHANNELS.tileControl, (_event, payload: TileControlPayload) => {
    tileManager.controlTile(payload);
  });

  ipcMain.on(IPC_CHANNELS.tileBoundsBatch, (_event, payload: TileBoundsBatchPayload) => {
    tileManager.applyBoundsBatch(payload);
  });

  ipcMain.handle(IPC_CHANNELS.workspaceSave, async (_event, payload: WorkspaceSavePayload) => {
    workspaceStore.saveWorkspace(payload);
  });

  ipcMain.handle(IPC_CHANNELS.workspaceLoad, async (_event, payload: WorkspaceLoadPayload) => {
    return workspaceStore.loadWorkspace(payload ?? {});
  });

  ipcMain.handle(IPC_CHANNELS.extensionsLoad, async (_event, payload: ExtensionLoadPayload) => {
    return loadExtension(getWindow, workspaceStore, sessionManager, emitStatus, payload);
  });

  ipcMain.handle(IPC_CHANNELS.extensionsRemove, async (_event, payload: ExtensionRemovePayload) => {
    return removeExtension(workspaceStore, sessionManager, emitStatus, payload);
  });

  ipcMain.handle(IPC_CHANNELS.iconsPick, async (_event, payload: IconPickPayload) => {
    return pickAndImportIcon(getWindow, payload ?? {});
  });

  ipcMain.on(IPC_CHANNELS.shortcutsUpdate, (_event, payload: ShortcutBindingsUpdatePayload) => {
    tileManager.updateShortcutBindings(payload?.bindings);
  });

  ipcMain.on(IPC_CHANNELS.appMenuShow, (_event, payload: MenuPopupPayload) => {
    popupHamburgerMenu(payload);
  });

  ipcMain.on(IPC_CHANNELS.workspaceOverflowMenuShow, (_event, payload: WorkspaceOverflowMenuPayload) => {
    popupWorkspaceOverflowMenu(payload);
  });

  ipcMain.on(IPC_CHANNELS.windowChromeTheme, (_event, payload: WindowChromeThemePayload) => {
    updateWindowChromeTheme(payload);
  });

  ipcMain.on(IPC_CHANNELS.modalVisibility, (_event, payload: ModalVisibilityPayload) => {
    tileManager.setModalVisibility(Boolean(payload?.open));
  });

  ipcMain.on(IPC_CHANNELS.scrollSurfaceSuspension, (_event, payload: SurfaceSuspensionPayload) => {
    tileManager.setScrollSurfaceSuspended(Boolean(payload?.open));
  });

  ipcMain.handle(IPC_CHANNELS.sessionClearCache, async (): Promise<SessionCacheClearResult> => {
    try {
      await sessionManager.clearCache();
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: (error as Error).message
      };
    }
  });
}

async function loadExtension(
  getWindow: () => electronMain.BrowserWindow | null,
  workspaceStore: WorkspaceStore,
  sessionManager: SessionManager,
  emitStatus: RegisterIpcHandlersInput['emitStatus'],
  payload: ExtensionLoadPayload
): Promise<ExtensionOperationResult> {
  const state = workspaceStore.getState();
  let extensionPath = payload.path?.trim();

  if (!extensionPath) {
    const win = getWindow();
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: 'Select unpacked extension folder',
          properties: ['openDirectory']
        })
      : await dialog.showOpenDialog({
          title: 'Select unpacked extension folder',
          properties: ['openDirectory']
        });

    if (result.canceled || result.filePaths.length === 0) {
      return {
        ok: false,
        error: 'Selection canceled',
        settings: state.settings
      };
    }

    extensionPath = result.filePaths[0];
  }

  if (!extensionPath) {
    return {
      ok: false,
      error: 'No extension path selected',
      settings: state.settings
    };
  }

  try {
    const loadedPath = await sessionManager.loadExtension(extensionPath);
    const nextSettings = updateExtensionPaths(state.settings, [
      ...(state.settings.extensionPaths ?? []),
      loadedPath
    ]);
    workspaceStore.updateSettings(nextSettings);

    return {
      ok: true,
      path: loadedPath,
      settings: nextSettings
    };
  } catch (error) {
    const message = `Failed to load extension: ${(error as Error).message}`;
    emitStatus(message, 'warn');
    return {
      ok: false,
      path: extensionPath,
      error: message,
      settings: state.settings
    };
  }
}

async function pickAndImportIcon(
  getWindow: () => electronMain.BrowserWindow | null,
  payload: IconPickPayload
): Promise<IconPickResult> {
  let sourcePath = payload.path?.trim();
  if (!sourcePath) {
    const win = getWindow();
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: 'Choose app icon',
          properties: ['openFile'],
          filters: getIconDialogFilters()
        })
      : await dialog.showOpenDialog({
          title: 'Choose app icon',
          properties: ['openFile'],
          filters: getIconDialogFilters()
        });
    if (result.canceled || result.filePaths.length === 0) {
      return {
        ok: false,
        canceled: true,
        error: 'Selection canceled'
      };
    }
    sourcePath = result.filePaths[0];
  }

  if (!sourcePath) {
    return {
      ok: false,
      error: 'No icon file selected'
    };
  }

  const resolvedSourcePath = path.resolve(sourcePath);
  const extension = path.extname(resolvedSourcePath).toLowerCase();
  if (!ICON_EXTENSIONS.has(extension)) {
    return {
      ok: false,
      path: resolvedSourcePath,
      error: 'Unsupported icon format. Use SVG, PNG, JPG, or JPEG.'
    };
  }

  try {
    const fileStat = await fs.promises.stat(resolvedSourcePath);
    if (!fileStat.isFile()) {
      return {
        ok: false,
        path: resolvedSourcePath,
        error: 'Selected icon is not a file.'
      };
    }
    if (fileStat.size > MAX_ICON_FILE_SIZE_BYTES) {
      return {
        ok: false,
        path: resolvedSourcePath,
        error: `Icon file is too large (${Math.round(fileStat.size / 1024)} KB). Max is ${Math.round(
          MAX_ICON_FILE_SIZE_BYTES / 1024
        )} KB.`
      };
    }

    const fileData = await fs.promises.readFile(resolvedSourcePath);
    const hash = createHash('sha256').update(fileData).digest('hex').slice(0, 24);
    const managedFileName = `${hash}${extension}`;
    const managedIconDirectory = getManagedIconDirectory();
    const managedPath = path.join(managedIconDirectory, managedFileName);
    await fs.promises.mkdir(managedIconDirectory, { recursive: true });
    try {
      await fs.promises.access(managedPath, fs.constants.F_OK);
    } catch {
      await fs.promises.writeFile(managedPath, fileData);
    }

    return {
      ok: true,
      icon: buildDashboardIconUrl(managedFileName),
      path: managedPath
    };
  } catch (error) {
    return {
      ok: false,
      path: resolvedSourcePath,
      error: `Failed to import icon: ${(error as Error).message}`
    };
  }
}

async function removeExtension(
  workspaceStore: WorkspaceStore,
  sessionManager: SessionManager,
  emitStatus: RegisterIpcHandlersInput['emitStatus'],
  payload: ExtensionRemovePayload
): Promise<ExtensionOperationResult> {
  const state = workspaceStore.getState();

  try {
    const removedPath = sessionManager.removeExtension(payload.path);
    const nextSettings = updateExtensionPaths(
      state.settings,
      (state.settings.extensionPaths ?? []).filter((entry) => entry !== removedPath)
    );

    workspaceStore.updateSettings(nextSettings);
    return {
      ok: true,
      path: removedPath,
      settings: nextSettings
    };
  } catch (error) {
    const message = `Failed to remove extension: ${(error as Error).message}`;
    emitStatus(message, 'warn');

    return {
      ok: false,
      path: payload.path,
      error: message,
      settings: state.settings
    };
  }
}
