export const IPC_CHANNELS = {
  tileCreate: 'tile/create',
  tileRemove: 'tile/remove',
  tileNavigate: 'tile/navigate',
  tileControl: 'tile/control',
  tileBoundsBatch: 'tile/boundsBatch',
  workspaceSave: 'workspace/save',
  workspaceLoad: 'workspace/load',
  extensionsLoad: 'extensions/load',
  extensionsRemove: 'extensions/remove',
  iconsPick: 'icons/pick',
  shortcutsUpdate: 'shortcuts/update',
  appMenuShow: 'menu/showAppMenu',
  workspaceOverflowMenuShow: 'menu/showWorkspaceOverflow',
  windowChromeTheme: 'window/chromeTheme',
  modalVisibility: 'ui/modalVisibility',
  scrollSurfaceSuspension: 'ui/scrollSurfaceSuspension',
  sessionClearCache: 'session/clearCache',
  tileEvent: 'tile/event',
  appStatus: 'app/status',
  workspaceShortcut: 'workspace/shortcut',
  shortcutCommand: 'shortcut/command',
  menuCommand: 'menu/command'
} as const;

export type RendererToMainChannel =
  | (typeof IPC_CHANNELS)['tileCreate']
  | (typeof IPC_CHANNELS)['tileRemove']
  | (typeof IPC_CHANNELS)['tileNavigate']
  | (typeof IPC_CHANNELS)['tileControl']
  | (typeof IPC_CHANNELS)['tileBoundsBatch']
  | (typeof IPC_CHANNELS)['workspaceSave']
  | (typeof IPC_CHANNELS)['workspaceLoad']
  | (typeof IPC_CHANNELS)['extensionsLoad']
  | (typeof IPC_CHANNELS)['extensionsRemove']
  | (typeof IPC_CHANNELS)['iconsPick']
  | (typeof IPC_CHANNELS)['shortcutsUpdate']
  | (typeof IPC_CHANNELS)['appMenuShow']
  | (typeof IPC_CHANNELS)['workspaceOverflowMenuShow']
  | (typeof IPC_CHANNELS)['windowChromeTheme']
  | (typeof IPC_CHANNELS)['modalVisibility']
  | (typeof IPC_CHANNELS)['scrollSurfaceSuspension']
  | (typeof IPC_CHANNELS)['sessionClearCache'];

export type MainToRendererChannel =
  | (typeof IPC_CHANNELS)['tileEvent']
  | (typeof IPC_CHANNELS)['appStatus']
  | (typeof IPC_CHANNELS)['workspaceShortcut']
  | (typeof IPC_CHANNELS)['shortcutCommand']
  | (typeof IPC_CHANNELS)['menuCommand'];
