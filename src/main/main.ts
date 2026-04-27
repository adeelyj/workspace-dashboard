import * as electronMain from 'electron/main';
import * as electronCommon from 'electron/common';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IPC_CHANNELS } from '../shared/ipc';
import { registerIpcHandlers } from './ipc';
import { SessionManager } from './session-manager';
import { WorkspaceStore } from './store';
import { TileManager } from './tile-manager';
import { isHttpUrl } from './security';
import type { AppStatusMessage, AppTheme, TileEventMessage, WorkspaceMenuEntry } from '../shared/types';

const { app, BrowserWindow, Menu } = electronMain;
const { shell } = electronCommon;
const DASHBOARD_ICON_SCHEME = 'dashboard-icon';
const ICON_MIME_BY_EXTENSION: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg'
};

electronMain.protocol.registerSchemesAsPrivileged([
  {
    scheme: DASHBOARD_ICON_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  }
]);

let mainWindow: electronMain.BrowserWindow | null = null;
let workspaceStore: WorkspaceStore | null = null;
let sessionManager: SessionManager | null = null;
let tileManager: TileManager | null = null;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CUSTOM_TITLEBAR_HEIGHT = 42;

function normalizeTheme(theme: unknown): AppTheme {
  return theme === 'light-vivaldi' ? 'light-vivaldi' : 'dark';
}

function getWindowChromeTheme(theme: AppTheme): electronMain.TitleBarOverlayOptions {
  if (theme === 'light-vivaldi') {
    return {
      color: '#eef2f7',
      symbolColor: '#233549',
      height: CUSTOM_TITLEBAR_HEIGHT
    };
  }

  return {
    color: '#111924',
    symbolColor: '#e4edf7',
    height: CUSTOM_TITLEBAR_HEIGHT
  };
}

const sendToRenderer = (channel: string, payload: unknown): void => {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send(channel, payload);
};

const emitStatus = (message: string, level: 'info' | 'warn' | 'error' = 'info'): void => {
  const payload: AppStatusMessage = {
    message,
    level,
    at: new Date().toISOString()
  };
  sendToRenderer(IPC_CHANNELS.appStatus, payload);
};

function getManagedIconDirectory(): string {
  return path.join(app.getPath('userData'), 'icons');
}

function getDashboardIconFileName(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${DASHBOARD_ICON_SCHEME}:`) {
    return null;
  }

  const rawName = `${parsed.hostname}${parsed.pathname}`;
  const decoded = decodeURIComponent(rawName).replace(/^\/+/, '').trim();
  if (!decoded) {
    return null;
  }
  if (decoded.includes('/') || decoded.includes('\\') || decoded.includes('..')) {
    return null;
  }
  return decoded;
}

async function registerDashboardIconProtocol(): Promise<void> {
  await electronMain.protocol.handle(DASHBOARD_ICON_SCHEME, async (request) => {
    const fileName = getDashboardIconFileName(request.url);
    if (!fileName) {
      return new Response('Invalid icon URL', { status: 400 });
    }

    const iconPath = path.join(getManagedIconDirectory(), fileName);
    let data: Buffer;
    try {
      data = await fs.promises.readFile(iconPath);
    } catch {
      return new Response('Icon not found', { status: 404 });
    }

    const mimeType = ICON_MIME_BY_EXTENSION[path.extname(fileName).toLowerCase()] ?? 'application/octet-stream';
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        'Content-Type': mimeType,
        'Cache-Control': 'public, max-age=31536000, immutable'
      }
    });
  });
}

function shouldAllowRendererNavigation(targetUrl: string, devServerUrl?: string): boolean {
  if (targetUrl.startsWith('file://')) {
    return true;
  }

  if (!devServerUrl) {
    return false;
  }

  try {
    const targetOrigin = new URL(targetUrl).origin;
    const devOrigin = new URL(devServerUrl).origin;
    return targetOrigin === devOrigin;
  } catch {
    return false;
  }
}

async function safeOpenExternal(url: string): Promise<void> {
  if (!isHttpUrl(url)) {
    return;
  }

  try {
    await shell.openExternal(url);
  } catch (error) {
    emitStatus(`Failed to open URL externally: ${(error as Error).message}`, 'warn');
  }
}

function getCurrentTheme(): AppTheme {
  return normalizeTheme(workspaceStore?.getState().settings.theme);
}

function updateWindowChromeTheme(theme: AppTheme): void {
  if (!mainWindow || mainWindow.isDestroyed() || process.platform !== 'win32') {
    return;
  }

  mainWindow.setTitleBarOverlay(getWindowChromeTheme(theme));
}

function createWindow(): void {
  const preloadPath = path.join(__dirname, '../preload/preload.cjs');
  const isWindows = process.platform === 'win32';

  mainWindow = new BrowserWindow({
    width: 1600,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    backgroundColor: '#0e1219',
    ...(isWindows
      ? {
          autoHideMenuBar: true,
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: getWindowChromeTheme(getCurrentTheme())
        }
      : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      webSecurity: true,
      safeDialogs: true
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (isWindows) {
    mainWindow.menuBarVisible = false;
    mainWindow.autoHideMenuBar = true;
  }
  mainWindow.webContents.zoomFactor = 1;
  void mainWindow.webContents.setVisualZoomLevelLimits(1, 1);

  mainWindow.webContents.on('before-input-event', (event: any, input: any) => {
    const isModifierPressed = Boolean(input.control || input.meta);
    if (!isModifierPressed || input.type !== 'keyDown') {
      return;
    }

    const key = String(input.key ?? '').toLowerCase();
    if (key === '+' || key === '=' || key === '-' || key === '_' || key === '0') {
      event.preventDefault();
    }
  });

  mainWindow.webContents.setWindowOpenHandler((details) => {
    void safeOpenExternal(details.url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, details: any) => {
    const targetUrl = typeof details === 'string' ? details : details.url;
    if (shouldAllowRendererNavigation(targetUrl, devServerUrl)) {
      return;
    }

    event.preventDefault();
    void safeOpenExternal(targetUrl);
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    // Keep this log to diagnose renderer bootstrap failures in packaged/prod mode.
    console.error(
      `[window] did-fail-load code=${errorCode} description=${errorDescription} url=${validatedURL}`
    );
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[window] render-process-gone reason=${details.reason}`);
  });

  mainWindow.webContents.on('did-finish-load', () => {
    console.log(`[window] did-finish-load url=${mainWindow?.webContents.getURL() ?? ''}`);
  });

  mainWindow.webContents.on('console-message', (details: any) => {
    const level = details?.level ?? 0;
    const message = details?.message ?? '';
    const line = details?.lineNumber ?? details?.line ?? 0;
    const sourceId = details?.sourceId ?? 'renderer';
    console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`);
  });

  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl).catch((error) => {
      console.error(`[window] loadURL failed: ${(error as Error).message}`);
    });
  } else {
    const rendererHtmlPath = path.join(__dirname, '../renderer/index.html');
    console.log(`[window] loading file ${rendererHtmlPath}`);
    void mainWindow.loadFile(rendererHtmlPath).catch((error) => {
      console.error(`[window] loadFile failed: ${(error as Error).message}`);
    });
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('closed', () => {
    tileManager?.clearAll();
    mainWindow = null;
  });
}

function sendMenuCommand(commandId: 'open-shortcuts' | 'open-activity-log'): void {
  sendToRenderer(IPC_CHANNELS.menuCommand, { commandId });
}

function buildFileMenuItems(): electronMain.MenuItemConstructorOptions[] {
  return [{ role: 'quit' }];
}

function buildEditMenuItems(): electronMain.MenuItemConstructorOptions[] {
  return [
    { role: 'undo' },
    { role: 'redo' },
    { type: 'separator' },
    { role: 'cut' },
    { role: 'copy' },
    { role: 'paste' },
    { role: 'selectAll' }
  ];
}

function buildViewMenuItems(): electronMain.MenuItemConstructorOptions[] {
  return [
    {
      label: 'Shortcuts',
      accelerator: 'CmdOrCtrl+,',
      click: () => {
        sendMenuCommand('open-shortcuts');
      }
    },
    {
      label: 'Activity Log',
      click: () => {
        sendMenuCommand('open-activity-log');
      }
    },
    { type: 'separator' },
    { role: 'togglefullscreen' },
    ...(process.env.VITE_DEV_SERVER_URL
      ? ([{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }] as electronMain.MenuItemConstructorOptions[])
      : [])
  ];
}

function buildWindowMenuItems(): electronMain.MenuItemConstructorOptions[] {
  return [{ role: 'minimize' }, { role: 'close' }];
}

function buildApplicationMenu(): electronMain.Menu {
  const template: electronMain.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: buildFileMenuItems()
    },
    {
      label: 'Edit',
      submenu: buildEditMenuItems()
    },
    {
      label: 'View',
      submenu: buildViewMenuItems()
    },
    {
      label: 'Window',
      submenu: buildWindowMenuItems()
    }
  ];

  if (process.platform === 'darwin') {
    template.unshift({
      label: app.name,
      submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }]
    });
  }

  return Menu.buildFromTemplate(template);
}

function buildHamburgerMenu(): electronMain.Menu {
  const sections = [
    { label: 'File', items: buildFileMenuItems() },
    { label: 'Edit', items: buildEditMenuItems() },
    { label: 'View', items: buildViewMenuItems() },
    { label: 'Window', items: buildWindowMenuItems() }
  ];

  const template: electronMain.MenuItemConstructorOptions[] = [];
  sections.forEach((section, index) => {
    if (index > 0) {
      template.push({ type: 'separator' });
    }
    template.push({ label: section.label, enabled: false });
    template.push(...section.items);
  });

  return Menu.buildFromTemplate(template);
}

function popupHamburgerMenu(x: number, y: number): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  buildHamburgerMenu().popup({
    window: mainWindow,
    x,
    y
  });
}

function popupWorkspaceOverflowMenu(
  x: number,
  y: number,
  workspaces: WorkspaceMenuEntry[],
  activeWorkspaceId: string
): void {
  if (!mainWindow || mainWindow.isDestroyed() || workspaces.length === 0) {
    return;
  }

  const template: electronMain.MenuItemConstructorOptions[] = workspaces.map((workspace) => ({
    label: workspace.name,
    type: 'radio',
    checked: workspace.id === activeWorkspaceId,
    click: () => {
      sendToRenderer(IPC_CHANNELS.menuCommand, {
        commandId: 'switch-workspace',
        workspaceId: workspace.id
      });
    }
  }));

  Menu.buildFromTemplate(template).popup({
    window: mainWindow,
    x,
    y
  });
}

app.whenReady().then(async () => {
  workspaceStore = new WorkspaceStore();
  sessionManager = new SessionManager(emitStatus);
  tileManager = new TileManager(
    () => mainWindow,
    sessionManager,
    (event: TileEventMessage) => {
      sendToRenderer(IPC_CHANNELS.tileEvent, event);
    },
    emitStatus,
    (commandId) => {
      sendToRenderer(IPC_CHANNELS.shortcutCommand, { commandId });
    }
  );
  tileManager.updateShortcutBindings(workspaceStore.getState().settings.shortcuts);
  sessionManager.setPermissionResolver(({ webContentsId, permission, requestingOrigin }) =>
    tileManager?.isPermissionAllowedForWebContents(webContentsId, permission, requestingOrigin) ?? false
  );

  await sessionManager.preloadExtensions(workspaceStore.getState().settings);
  await registerDashboardIconProtocol();

  createWindow();
  Menu.setApplicationMenu(buildApplicationMenu());
  registerIpcHandlers({
    getWindow: () => mainWindow,
    tileManager,
    workspaceStore,
    sessionManager,
    emitStatus,
    popupHamburgerMenu: ({ x, y }) => {
      popupHamburgerMenu(x, y);
    },
    popupWorkspaceOverflowMenu: ({ x, y, workspaces, activeWorkspaceId }) => {
      popupWorkspaceOverflowMenu(x, y, workspaces, activeWorkspaceId);
    },
    updateWindowChromeTheme: ({ theme }) => {
      updateWindowChromeTheme(normalizeTheme(theme));
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  tileManager?.clearAll();
});
