export type LayoutTemplateId = 'focus' | 'duo' | 'tri' | 'quad';

export type AppPopupMode = 'same-tile' | 'external' | 'deny';
export type AppTheme = 'dark' | 'light-vivaldi';
export type TileViewMode = 'desktop' | 'mobile';
export type MenuCommandId = 'open-shortcuts' | 'open-activity-log' | 'switch-workspace';
export type ShortcutCommandId =
  | 'workspace-switch-1'
  | 'workspace-switch-2'
  | 'workspace-switch-3'
  | 'workspace-switch-4'
  | 'workspace-switch-5'
  | 'workspace-switch-6'
  | 'workspace-switch-7'
  | 'workspace-switch-8'
  | 'workspace-switch-9'
  | 'utility-toggle';
export type ShortcutBindings = Record<ShortcutCommandId, string>;

export type AppPermission =
  | 'clipboard-read'
  | 'clipboard-sanitized-write'
  | 'deprecated-sync-clipboard-read'
  | 'display-capture'
  | 'fullscreen'
  | 'geolocation'
  | 'idle-detection'
  | 'media'
  | 'mediaKeySystem'
  | 'midi'
  | 'midiSysex'
  | 'notifications'
  | 'pointerLock'
  | 'keyboardLock'
  | 'openExternal'
  | 'speaker-selection'
  | 'storage-access'
  | 'top-level-storage-access'
  | 'window-management'
  | 'fileSystem';

export interface WorkspaceTile {
  tileId: string;
  appId: string;
  urlOverride?: string;
  viewMode?: TileViewMode;
}

export interface LayoutItem {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minW?: number;
  minH?: number;
}

export interface WorkspaceDefinition {
  id: string;
  name: string;
  layoutTemplateId: LayoutTemplateId;
  layout: LayoutItem[];
  tiles: WorkspaceTile[];
}

export interface WindowBehaviorSettings {
  mode: 'hybrid';
  resizeRule: 'proportional';
  liveSyncFps: number;
  boundsDiffPx: number;
  layoutLocked: boolean;
}

export interface AppCatalogEntry {
  id: string;
  name: string;
  icon: string;
  defaultUrl: string;
  allowedHosts: string[];
  permissions?: AppPermission[];
  popupMode?: AppPopupMode;
}

export interface SavedSiteEntry {
  id: string;
  url: string;
  appId: string;
  title: string;
  icon: string;
  createdAt: string;
  updatedAt: string;
}

export interface AppSettings {
  appCatalog: AppCatalogEntry[];
  savedSites: SavedSiteEntry[];
  allowlistDefaults: string[];
  extensionPaths: string[];
  windowBehavior: WindowBehaviorSettings;
  theme?: AppTheme;
  shortcuts?: ShortcutBindings;
}

export interface PersistedState {
  workspaces: WorkspaceDefinition[];
  settings: AppSettings;
  lastWorkspaceId: string;
}

export interface WorkspaceLoadPayload {
  workspaceId?: string;
}

export interface WorkspaceSavePayload {
  workspaces: WorkspaceDefinition[];
  settings: AppSettings;
  activeWorkspaceId: string;
}

export interface WorkspaceLoadResult {
  workspaces: WorkspaceDefinition[];
  settings: AppSettings;
  activeWorkspaceId: string;
}

export interface TileCreatePayload {
  tileId: string;
  appId: string;
  allowedHosts: string[];
  permissions?: AppPermission[];
  popupMode?: AppPopupMode;
  viewMode?: TileViewMode;
  url: string;
}

export interface TileRemovePayload {
  tileId: string;
}

export interface TileNavigatePayload {
  tileId: string;
  url: string;
}

export type TileControlAction =
  | 'back'
  | 'forward'
  | 'reload'
  | 'openExternal'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'zoomFit'
  | 'setViewDesktop'
  | 'setViewMobile';

export interface TileControlPayload {
  tileId: string;
  action: TileControlAction;
}

export interface BoundsBatchItem {
  tileId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
}

export interface TileBoundsBatchPayload {
  items: BoundsBatchItem[];
}

export interface ExtensionLoadPayload {
  path?: string;
}

export interface ExtensionRemovePayload {
  path: string;
}

export interface ExtensionOperationResult {
  ok: boolean;
  path?: string;
  error?: string;
  settings: AppSettings;
}

export interface IconPickPayload {
  path?: string;
}

export interface IconPickResult {
  ok: boolean;
  icon?: string;
  path?: string;
  error?: string;
  canceled?: boolean;
}

export type TileEventType = 'loading' | 'did-navigate' | 'title-updated' | 'error' | 'policy-blocked';

export interface TileEventMessage {
  tileId: string;
  type: TileEventType;
  data: unknown;
}

export interface AppStatusMessage {
  message: string;
  level?: 'info' | 'warn' | 'error';
  at: string;
}

export interface WorkspaceShortcutMessage {
  index: number;
}

export interface ShortcutCommandMessage {
  commandId: ShortcutCommandId;
}

export interface ShortcutBindingsUpdatePayload {
  bindings: ShortcutBindings;
}

export interface MenuCommandMessage {
  commandId: MenuCommandId;
  workspaceId?: string;
}

export interface ModalVisibilityPayload {
  open: boolean;
}

export interface SurfaceSuspensionPayload {
  open: boolean;
}

export interface MenuPopupPayload {
  x: number;
  y: number;
}

export interface WorkspaceMenuEntry {
  id: string;
  name: string;
}

export interface WorkspaceOverflowMenuPayload extends MenuPopupPayload {
  workspaces: WorkspaceMenuEntry[];
  activeWorkspaceId: string;
}

export interface WindowChromeThemePayload {
  theme: AppTheme;
}

export interface SessionCacheClearResult {
  ok: boolean;
  error?: string;
}

export interface DashboardApi {
  platform: string;
  createTile(payload: TileCreatePayload): void;
  removeTile(payload: TileRemovePayload): void;
  navigateTile(payload: TileNavigatePayload): void;
  controlTile(payload: TileControlPayload): void;
  sendBoundsBatch(payload: TileBoundsBatchPayload): void;
  saveWorkspace(payload: WorkspaceSavePayload): Promise<void>;
  loadWorkspace(payload: WorkspaceLoadPayload): Promise<WorkspaceLoadResult>;
  loadExtension(payload: ExtensionLoadPayload): Promise<ExtensionOperationResult>;
  removeExtension(payload: ExtensionRemovePayload): Promise<ExtensionOperationResult>;
  pickIcon(payload?: IconPickPayload): Promise<IconPickResult>;
  updateShortcuts(payload: ShortcutBindingsUpdatePayload): void;
  showAppMenu(payload: MenuPopupPayload): void;
  showWorkspaceOverflowMenu(payload: WorkspaceOverflowMenuPayload): void;
  setWindowChromeTheme(payload: WindowChromeThemePayload): void;
  setModalVisibility(payload: ModalVisibilityPayload): void;
  setScrollSurfaceSuspended(payload: SurfaceSuspensionPayload): void;
  clearSessionCache(): Promise<SessionCacheClearResult>;
  onTileEvent(listener: (message: TileEventMessage) => void): () => void;
  onAppStatus(listener: (message: AppStatusMessage) => void): () => void;
  onWorkspaceShortcut(listener: (message: WorkspaceShortcutMessage) => void): () => void;
  onShortcutCommand(listener: (message: ShortcutCommandMessage) => void): () => void;
  onMenuCommand(listener: (message: MenuCommandMessage) => void): () => void;
}
