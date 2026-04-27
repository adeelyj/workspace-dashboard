import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type ReactElement
} from 'react';
import GridLayout, {
  WidthProvider,
  type Layout,
  type LayoutItem
} from 'react-grid-layout/legacy';
import { v4 as uuidv4 } from 'uuid';
import { createBuiltinAppCatalog } from '../shared/default-app-catalog';
import {
  buildAppIconCandidates,
  buildIconCandidates,
  getUiIconPath,
  isLikelyLocalFilesystemPath,
  resolveAppIcon,
  resolveSavedSiteIcon,
  type UiIconKey
} from '../shared/icon-resolver';
import {
  DEFAULT_SHORTCUT_BINDINGS,
  findShortcutCommandForKeyboardEvent,
  getWorkspaceIndexFromCommand,
  normalizeShortcutBindings,
  SHORTCUT_COMMANDS,
  SHORTCUT_LABELS
} from '../shared/shortcuts';
import type {
  AppCatalogEntry,
  AppPermission,
  AppPopupMode,
  AppSettings,
  AppTheme,
  BoundsBatchItem,
  LayoutTemplateId,
  MenuPopupPayload,
  MenuCommandMessage,
  ShortcutCommandId,
  ShortcutCommandMessage,
  WindowBehaviorSettings,
  SavedSiteEntry,
  TileControlAction,
  TileEventMessage,
  TileViewMode,
  WorkspaceDefinition,
  WorkspaceMenuEntry,
  WorkspaceTile
} from '../shared/types';
import { useDrawerState, type DrawerPanel } from './hooks/use-drawer-state';
import { getDrawerSavedSites, getDrawerWorkspaces } from './drawer-utils';
import { getWorkspaceTabLayout } from './titlebar-tabs';
import {
  type TileRuntimeState,
  useTileRuntimeSync
} from './hooks/use-tile-runtime-sync';
import { useWorkspacePersistence } from './hooks/use-workspace-persistence';
import {
  createShortcutDraftState,
  validateShortcutDrafts,
  type ShortcutDraftState
} from './shortcut-dialog';

const ManagedGridLayout = WidthProvider(GridLayout);

const GRID_COLUMNS = 12;
const GRID_MARGIN: [number, number] = [12, 12];
const DEFAULT_ROW_HEIGHT = 112;
const MIN_ROW_HEIGHT = 72;
const MAX_ROW_HEIGHT = 220;
const SCROLL_SYNC_FPS_CAP = 18;
const SCROLL_SYNC_MIN_DELTA_PX = 18;
const SCROLL_VISIBLE_TILE_LIMIT = 4;
const SCROLL_BOUNDS_TOLERANCE_PX = 16;
const SCROLL_SURFACE_SUSPEND_DELTA_PX = 28;
const WINDOW_TITLEBAR_HEIGHT = 42;
const WINDOW_CONTROLS_SPACER_WIDTH = 148;
const DEFAULT_TILE_ASPECT_RATIO = 0.72;
const CONTENT_BOUNDS_INSET = 10;
const SCROLL_IDLE_MS = 120;
const SETTLE_STABLE_FRAMES = 2;
const SETTLE_MAX_FRAMES = 6;
const MAX_TILES_PER_WORKSPACE = 24;
const MAX_STATUS_LOG_ENTRIES = 60;
const DEFAULT_TEMPLATE_ID: LayoutTemplateId = 'focus';
const SAVED_SITE_APP_ID_PREFIX = 'saved-site-app-';
const DEFAULT_APP_POPUP_MODE: AppPopupMode = 'same-tile';
const DEFAULT_APP_PERMISSIONS: AppPermission[] = ['clipboard-read', 'clipboard-sanitized-write'];
const SAVED_SITE_DEFAULT_POPUP_MODE: AppPopupMode = 'same-tile';
const SAVED_SITE_DEFAULT_PERMISSIONS: AppPermission[] = [...DEFAULT_APP_PERMISSIONS];
const DEFAULT_THEME: AppTheme = 'dark';
const TILE_VIEW_MODE_OPTIONS: TileViewMode[] = ['desktop', 'mobile'];
const APP_PERMISSION_OPTIONS: AppPermission[] = [
  'clipboard-read',
  'clipboard-sanitized-write',
  'deprecated-sync-clipboard-read',
  'notifications',
  'storage-access',
  'top-level-storage-access',
  'media',
  'mediaKeySystem',
  'geolocation',
  'fullscreen',
  'pointerLock',
  'keyboardLock',
  'openExternal',
  'fileSystem',
  'idle-detection',
  'display-capture',
  'speaker-selection',
  'window-management',
  'midi',
  'midiSysex'
];
const APP_PERMISSION_SET = new Set<AppPermission>(APP_PERMISSION_OPTIONS);
const DEFAULT_WINDOW_BEHAVIOR: WindowBehaviorSettings = {
  mode: 'hybrid',
  resizeRule: 'proportional',
  liveSyncFps: 30,
  boundsDiffPx: 2,
  layoutLocked: false
};
const SIDEBAR_DRAWER_ACTIONS: Array<{
  panel: DrawerPanel;
  iconKey: UiIconKey;
  label: string;
}> = [
  { panel: 'saved-sites', iconKey: 'saved-sites', label: 'Saved Sites' },
  { panel: 'tiles', iconKey: 'tiles', label: 'Tiles' },
  { panel: 'apps', iconKey: 'apps', label: 'Apps' },
  { panel: 'extensions', iconKey: 'extensions', label: 'Extensions' }
];

interface FlushBoundsResult {
  changedCount: number;
  sentBatch: boolean;
}

type BoundsSyncMode = 'scroll' | 'settle';

interface TileUiState {
  title?: string;
  loading: boolean;
  currentUrl?: string;
  lastError?: string;
}

interface StatusLogEntry {
  id: string;
  message: string;
  createdAt: string;
}

const FALLBACK_APP_CATALOG: AppCatalogEntry[] = createBuiltinAppCatalog();

interface TemplateSlot {
  x: number;
  y: number;
  w: number;
  h: number;
  minW?: number;
  minH?: number;
}

const TEMPLATE_SLOTS: Record<LayoutTemplateId, TemplateSlot[]> = {
  focus: [{ x: 0, y: 0, w: 12, h: 8, minW: 6, minH: 4 }],
  duo: [
    { x: 0, y: 0, w: 6, h: 8, minW: 4, minH: 4 },
    { x: 6, y: 0, w: 6, h: 8, minW: 4, minH: 4 }
  ],
  tri: [
    { x: 0, y: 0, w: 12, h: 6, minW: 6, minH: 4 },
    { x: 0, y: 6, w: 6, h: 6, minW: 4, minH: 4 },
    { x: 6, y: 6, w: 6, h: 6, minW: 4, minH: 4 }
  ],
  quad: [
    { x: 0, y: 0, w: 6, h: 6, minW: 4, minH: 4 },
    { x: 6, y: 0, w: 6, h: 6, minW: 4, minH: 4 },
    { x: 0, y: 6, w: 6, h: 6, minW: 4, minH: 4 },
    { x: 6, y: 6, w: 6, h: 6, minW: 4, minH: 4 }
  ]
};

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function toLayout(layout: WorkspaceDefinition['layout']): Layout {
  return layout.map((item) => ({ ...item }));
}

function fromLayout(layout: Layout): WorkspaceDefinition['layout'] {
  return layout.map((item) => ({
    i: item.i,
    x: item.x,
    y: item.y,
    w: item.w,
    h: item.h,
    minW: item.minW,
    minH: item.minH
  }));
}

function cloneAppCatalog(catalog: AppCatalogEntry[]): AppCatalogEntry[] {
  return catalog.map((entry) => ({
    ...entry,
    allowedHosts: [...entry.allowedHosts],
    permissions: normalizePermissionInput(entry.permissions),
    popupMode: normalizePopupModeInput(entry.popupMode)
  }));
}

function getAppMap(apps: AppCatalogEntry[]): Map<string, AppCatalogEntry> {
  return new Map(apps.map((app) => [app.id, app]));
}

function hasScheme(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(value);
}

function extractHttpUrlFromOneNoteLink(urlInput: string): string | null {
  const trimmed = urlInput.trim();
  if (!/^(ms-)?onenote:/i.test(trimmed)) {
    return null;
  }

  const withoutScheme = trimmed.replace(/^(ms-)?onenote:/i, '').trim();
  if (/^https?:\/\//i.test(withoutScheme)) {
    return withoutScheme;
  }

  const directMatch = trimmed.match(/https?:\/\/\S+/i);
  if (directMatch?.[0]) {
    return directMatch[0];
  }

  try {
    const parsed = new URL(trimmed);
    const candidateKeys = ['url', 'weburl', 'target', 'link'];
    for (const key of candidateKeys) {
      const rawValue = parsed.searchParams.get(key);
      if (!rawValue) {
        continue;
      }
      const decodedValue = decodeURIComponent(rawValue);
      if (/^https?:\/\//i.test(decodedValue)) {
        return decodedValue;
      }
      if (/^https?:\/\//i.test(rawValue)) {
        return rawValue;
      }
    }
  } catch {
    return null;
  }

  return null;
}

function normalizeHttpUrlInput(urlInput: string): string | null {
  const trimmed = urlInput.trim();
  if (!trimmed) {
    return null;
  }

  const oneNoteHttpTarget = extractHttpUrlFromOneNoteLink(trimmed);
  const normalizedInput = oneNoteHttpTarget ?? trimmed;
  const candidate = hasScheme(normalizedInput) ? normalizedInput : `https://${normalizedInput}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName.toUpperCase();
  return target.isContentEditable || tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT';
}

function normalizeHostInput(hostInput: string): string | null {
  const trimmed = hostInput.trim().toLowerCase();
  if (!trimmed) {
    return null;
  }

  const withoutWildcard = trimmed.replace(/^\*\./, '');
  const candidate = hasScheme(withoutWildcard) ? withoutWildcard : `https://${withoutWildcard}`;
  try {
    const parsed = new URL(candidate);
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

function uniqueHosts(hosts: string[]): string[] {
  const unique = new Set<string>();
  for (const host of hosts) {
    const normalized = normalizeHostInput(host);
    if (normalized) {
      unique.add(normalized);
    }
  }
  return [...unique];
}

function hostMatchesAllowedHost(hostname: string, allowedHost: string): boolean {
  const normalizedHost = normalizeHostInput(hostname);
  const normalizedAllowed = normalizeHostInput(allowedHost);
  if (!normalizedHost || !normalizedAllowed) {
    return false;
  }

  return normalizedHost === normalizedAllowed || normalizedHost.endsWith(`.${normalizedAllowed}`);
}

function isHostAllowedByList(hostname: string, allowedHosts: string[]): boolean {
  return allowedHosts.some((allowedHost) => hostMatchesAllowedHost(hostname, allowedHost));
}

function parseExtraHostsInput(hostsInput: string): string[] {
  return uniqueHosts(hostsInput.split(',').map((entry) => entry.trim()));
}

function normalizePermissionInput(rawPermissions: unknown): AppPermission[] {
  const values: string[] =
    typeof rawPermissions === 'string'
      ? rawPermissions.split(',')
      : Array.isArray(rawPermissions)
        ? rawPermissions.map((entry) => String(entry))
        : [];
  const normalized: AppPermission[] = [];
  const seen = new Set<AppPermission>();
  for (const value of values) {
    const permission = String(value).trim() as AppPermission;
    if (!APP_PERMISSION_SET.has(permission) || seen.has(permission)) {
      continue;
    }
    normalized.push(permission);
    seen.add(permission);
  }
  return normalized.length > 0 ? normalized : [...DEFAULT_APP_PERMISSIONS];
}

function normalizePopupModeInput(rawMode: unknown): AppPopupMode {
  return rawMode === 'external' || rawMode === 'deny' ? rawMode : DEFAULT_APP_POPUP_MODE;
}

function normalizeThemeInput(rawTheme: unknown): AppTheme {
  return rawTheme === 'light-vivaldi' ? 'light-vivaldi' : DEFAULT_THEME;
}

function normalizeTileViewModeInput(rawMode: unknown): TileViewMode {
  return rawMode === 'mobile' ? 'mobile' : 'desktop';
}

function permissionListToInput(permissions: AppPermission[]): string {
  return permissions.join(', ');
}

function getUrlHostname(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

function normalizeCatalogEntry(entry: {
  id: string;
  name: string;
  icon: string;
  defaultUrl: string;
  allowedHosts: string[];
  permissions: unknown;
  popupMode: unknown;
}): AppCatalogEntry | null {
  const id = entry.id.trim();
  const name = entry.name.trim();
  const defaultUrl = normalizeHttpUrlInput(entry.defaultUrl);
  if (!id || !name || !defaultUrl) {
    return null;
  }

  const defaultHost = getUrlHostname(defaultUrl);
  if (!defaultHost) {
    return null;
  }

  return {
    id,
    name,
    icon: resolveAppIcon({
      icon: entry.icon,
      appId: id,
      name,
      defaultUrl
    }),
    defaultUrl,
    allowedHosts: uniqueHosts([defaultHost, ...entry.allowedHosts]),
    permissions: normalizePermissionInput(entry.permissions),
    popupMode: normalizePopupModeInput(entry.popupMode)
  };
}

function normalizeCatalogEntries(
  catalogInput: unknown,
  fallbackCatalog: AppCatalogEntry[]
): AppCatalogEntry[] {
  if (!Array.isArray(catalogInput)) {
    return cloneAppCatalog(fallbackCatalog);
  }

  const source = catalogInput;
  if (source.length === 0) {
    return [];
  }
  const normalized: AppCatalogEntry[] = [];
  const seenIds = new Set<string>();

  for (const entry of source) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }

    const item = entry as Record<string, unknown>;
    const normalizedEntry = normalizeCatalogEntry({
      id: String(item.id ?? ''),
      name: String(item.name ?? ''),
      icon: typeof item.icon === 'string' ? item.icon : '',
      defaultUrl: String(item.defaultUrl ?? ''),
      allowedHosts: Array.isArray(item.allowedHosts) ? item.allowedHosts.map((host) => String(host)) : [],
      permissions: item.permissions,
      popupMode: item.popupMode
    });
    if (!normalizedEntry || seenIds.has(normalizedEntry.id)) {
      continue;
    }

    seenIds.add(normalizedEntry.id);
    normalized.push(normalizedEntry);
  }

  if (normalized.length > 0) {
    return normalized;
  }

  return cloneAppCatalog(fallbackCatalog);
}

function ensureWorkspaceLayout(workspace: WorkspaceDefinition): WorkspaceDefinition['layout'] {
  const tileIds = new Set(workspace.tiles.map((tile) => tile.tileId));
  const nextLayout = workspace.layout.filter((item) => tileIds.has(item.i));
  const existingIds = new Set(nextLayout.map((item) => item.i));

  for (const tile of workspace.tiles) {
    if (!existingIds.has(tile.tileId)) {
      nextLayout.push(nextOverflowLayoutItem(tile.tileId, nextLayout, workspace.layoutTemplateId));
    }
  }

  return nextLayout;
}

function pruneWorkspacesByCatalog(
  workspaces: WorkspaceDefinition[],
  appIds: Set<string>
): {
  workspaces: WorkspaceDefinition[];
  removedTileIds: string[];
  removedCount: number;
  changed: boolean;
} {
  const removedTileIds: string[] = [];
  let removedCount = 0;
  let changed = false;
  const nextWorkspaces = workspaces.map((workspace) => {
    const nextTiles = workspace.tiles.filter((tile) => {
      const keep = appIds.has(tile.appId);
      if (!keep) {
        removedTileIds.push(tile.tileId);
        removedCount += 1;
      }
      return keep;
    });

    const nextWorkspace =
      nextTiles.length === workspace.tiles.length
        ? workspace
        : {
            ...workspace,
            tiles: nextTiles
          };
    const nextLayout = ensureWorkspaceLayout(nextWorkspace);
    const workspaceChanged =
      nextTiles.length !== workspace.tiles.length ||
      nextLayout.length !== workspace.layout.length ||
      nextTiles.some((tile, index) => tile !== workspace.tiles[index]) ||
      nextLayout.some((item, index) => item !== workspace.layout[index]);
    if (workspaceChanged) {
      changed = true;
      return {
        ...nextWorkspace,
        layout: nextLayout
      };
    }
    return workspace;
  });

  return {
    workspaces: nextWorkspaces,
    removedTileIds: [...new Set(removedTileIds)],
    removedCount,
    changed
  };
}

function getExtraHostsInput(app: AppCatalogEntry): string {
  const defaultHost = getUrlHostname(app.defaultUrl);
  if (!defaultHost) {
    return app.allowedHosts.join(', ');
  }
  return app.allowedHosts.filter((host) => host !== defaultHost).join(', ');
}

function resolveTileUrl(tile: WorkspaceTile, appsById: Map<string, AppCatalogEntry>): string {
  const app = appsById.get(tile.appId);
  if (!app) {
    return 'about:blank';
  }

  const override = tile.urlOverride?.trim();
  if (!override) {
    return app.defaultUrl;
  }

  return normalizeHttpUrlInput(override) ?? app.defaultUrl;
}

function isCloseBounds(left: BoundsBatchItem, right: BoundsBatchItem, threshold: number): boolean {
  return (
    Math.abs(left.x - right.x) <= threshold &&
    Math.abs(left.y - right.y) <= threshold &&
    Math.abs(left.width - right.width) <= threshold &&
    Math.abs(left.height - right.height) <= threshold &&
    left.visible === right.visible
  );
}

function getTemplateSlots(templateId: LayoutTemplateId): TemplateSlot[] {
  return TEMPLATE_SLOTS[templateId] ?? TEMPLATE_SLOTS[DEFAULT_TEMPLATE_ID];
}

function createLayoutItemFromSlot(tileId: string, slot: TemplateSlot): LayoutItem {
  return {
    i: tileId,
    x: slot.x,
    y: slot.y,
    w: slot.w,
    h: slot.h,
    minW: slot.minW,
    minH: slot.minH
  };
}

function getTemplateBottom(templateId: LayoutTemplateId): number {
  return getTemplateSlots(templateId).reduce((maxBottom, slot) => Math.max(maxBottom, slot.y + slot.h), 0);
}

function findMatchingTemplateSlotIndex(item: LayoutItem, slots: TemplateSlot[]): number {
  return slots.findIndex(
    (slot) => item.x === slot.x && item.y === slot.y && item.w === slot.w && item.h === slot.h
  );
}

function nextOverflowLayoutItem(
  tileId: string,
  currentLayout: WorkspaceDefinition['layout'],
  templateId: LayoutTemplateId
): LayoutItem {
  const templateBottom = getTemplateBottom(templateId);
  const maxBottom = currentLayout.reduce((value, item) => Math.max(value, item.y + item.h), 0);
  return {
    i: tileId,
    x: 0,
    y: Math.max(templateBottom, maxBottom),
    w: 6,
    h: 6,
    minW: 3,
    minH: 3
  };
}

function buildLayoutFromTemplate(tiles: WorkspaceTile[], templateId: LayoutTemplateId): WorkspaceDefinition['layout'] {
  const slots = getTemplateSlots(templateId);
  const nextLayout: WorkspaceDefinition['layout'] = [];

  for (let index = 0; index < tiles.length; index += 1) {
    const tile = tiles[index];
    const slot = slots[index];
    if (slot) {
      nextLayout.push(createLayoutItemFromSlot(tile.tileId, slot));
      continue;
    }

    nextLayout.push(nextOverflowLayoutItem(tile.tileId, nextLayout, templateId));
  }

  return nextLayout;
}

function getUniqueWorkspaceName(
  preferredName: string,
  workspaces: WorkspaceDefinition[],
  excludeWorkspaceId?: string
): string {
  const baseName = preferredName.trim() || 'New Workspace';
  const existingNames = new Set(
    workspaces
      .filter((workspace) => workspace.id !== excludeWorkspaceId)
      .map((workspace) => workspace.name.trim().toLowerCase())
  );

  if (!existingNames.has(baseName.toLowerCase())) {
    return baseName;
  }

  let suffix = 2;
  while (existingNames.has(`${baseName} ${suffix}`.toLowerCase())) {
    suffix += 1;
  }
  return `${baseName} ${suffix}`;
}

function isManagedSavedSiteAppId(appId: string): boolean {
  return appId.startsWith(SAVED_SITE_APP_ID_PREFIX);
}

function getSavedSiteAppIdForUrl(url: string): string {
  let hash = 2166136261;
  for (let index = 0; index < url.length; index += 1) {
    hash ^= url.charCodeAt(index);
    hash +=
      (hash << 1) +
      (hash << 4) +
      (hash << 7) +
      (hash << 8) +
      (hash << 24);
  }
  const normalizedHash = (hash >>> 0).toString(16).padStart(8, '0');
  return `${SAVED_SITE_APP_ID_PREFIX}${normalizedHash}`;
}

function getSavedSiteFallbackTitle(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

function renderUiIcon(iconKey: UiIconKey, alt: string, className = 'ui-icon'): ReactElement {
  return <img src={getUiIconPath(iconKey)} alt={alt} className={className} />;
}

function formatActivityLogTime(isoTimestamp: string): string {
  try {
    return new Date(isoTimestamp).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return isoTimestamp;
  }
}

function getMenuAnchorPayload(element: HTMLElement): MenuPopupPayload {
  const rect = element.getBoundingClientRect();
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.bottom + 4)
  };
}

function getSavedSiteAllowlistSeeds(host: string): string[] {
  const normalizedHost = host.trim().toLowerCase();
  if (!normalizedHost) {
    return [];
  }

  if (
    normalizedHost === 'x.com' ||
    normalizedHost.endsWith('.x.com') ||
    normalizedHost === 'twitter.com' ||
    normalizedHost.endsWith('.twitter.com')
  ) {
    return [normalizedHost, 'x.com', 'twitter.com', 't.co', 'twimg.com'];
  }

  return [normalizedHost];
}

function getSavedSitePermissions(host: string): AppPermission[] {
  const normalizedHost = host.trim().toLowerCase();
  const isXHost =
    normalizedHost === 'x.com' ||
    normalizedHost.endsWith('.x.com') ||
    normalizedHost === 'twitter.com' ||
    normalizedHost.endsWith('.twitter.com');
  if (!isXHost) {
    return [...SAVED_SITE_DEFAULT_PERMISSIONS];
  }
  return normalizePermissionInput([
    ...SAVED_SITE_DEFAULT_PERMISSIONS,
    'storage-access',
    'top-level-storage-access'
  ]);
}

function buildSavedSiteManagedApp(site: SavedSiteEntry): AppCatalogEntry {
  const host = getUrlHostname(site.url) ?? '';
  return {
    id: site.appId,
    name: site.title,
    icon: resolveAppIcon({
      icon: site.icon,
      appId: site.appId,
      name: site.title,
      defaultUrl: site.url
    }),
    defaultUrl: site.url,
    allowedHosts: uniqueHosts([
      ...getSavedSiteAllowlistSeeds(host),
      'google.com',
      'googleapis.com',
      'gstatic.com',
      'googleusercontent.com',
      'recaptcha.net'
    ]),
    permissions: getSavedSitePermissions(host),
    popupMode: SAVED_SITE_DEFAULT_POPUP_MODE
  };
}

function upsertManagedSavedSiteApps(
  appCatalog: AppCatalogEntry[],
  savedSites: SavedSiteEntry[]
): AppCatalogEntry[] {
  if (savedSites.length === 0) {
    return appCatalog;
  }

  const sitesByAppId = new Map(savedSites.map((site) => [site.appId, site]));
  const nextCatalog = appCatalog.map((entry) => {
    const site = sitesByAppId.get(entry.id);
    if (!site) {
      return entry;
    }
    return buildSavedSiteManagedApp(site);
  });

  const existingIds = new Set(nextCatalog.map((entry) => entry.id));
  for (const site of savedSites) {
    if (existingIds.has(site.appId)) {
      continue;
    }
    nextCatalog.push(buildSavedSiteManagedApp(site));
  }

  return nextCatalog;
}

function normalizeSavedSitesInput(savedSitesInput: unknown): SavedSiteEntry[] {
  if (!Array.isArray(savedSitesInput)) {
    return [];
  }

  const now = new Date().toISOString();
  const seenUrls = new Set<string>();
  const normalized: SavedSiteEntry[] = [];
  for (const entry of savedSitesInput) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const item = entry as Record<string, unknown>;
    const normalizedUrl = normalizeHttpUrlInput(String(item.url ?? ''));
    if (!normalizedUrl || seenUrls.has(normalizedUrl)) {
      continue;
    }
    const title = String(item.title ?? '').trim() || getSavedSiteFallbackTitle(normalizedUrl);
    const icon = resolveSavedSiteIcon({
      icon: String(item.icon ?? ''),
      url: normalizedUrl,
      title
    });
    normalized.push({
      id: String(item.id ?? '').trim() || `saved-site-${uuidv4()}`,
      url: normalizedUrl,
      appId: String(item.appId ?? '').trim() || getSavedSiteAppIdForUrl(normalizedUrl),
      title,
      icon,
      createdAt: String(item.createdAt ?? '').trim() || now,
      updatedAt: String(item.updatedAt ?? '').trim() || now
    });
    seenUrls.add(normalizedUrl);
  }
  return normalized;
}

function isAppReferencedByAnyTile(workspaces: WorkspaceDefinition[], appId: string): boolean {
  return workspaces.some((workspace) => workspace.tiles.some((tile) => tile.appId === appId));
}

export function App(): ReactElement {
  const [workspaces, setWorkspaces] = useState<WorkspaceDefinition[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    appCatalog: cloneAppCatalog(FALLBACK_APP_CATALOG),
    savedSites: [],
    allowlistDefaults: [],
    extensionPaths: [],
    theme: DEFAULT_THEME,
    shortcuts: { ...DEFAULT_SHORTCUT_BINDINGS },
    windowBehavior: { ...DEFAULT_WINDOW_BEHAVIOR }
  });
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');
  const [, setStatusMessageState] = useState<string>('');
  const [hydrated, setHydrated] = useState(false);
  const [tileStateById, setTileStateById] = useState<Record<string, TileUiState>>({});
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string | null>(null);
  const [workspaceNameDraftById, setWorkspaceNameDraftById] = useState<Record<string, string>>({});
  const [confirmDeleteWorkspaceId, setConfirmDeleteWorkspaceId] = useState<string | null>(null);
  const {
    activeDrawer,
    isUtilityPaneCollapsed,
    setIsUtilityPaneCollapsed,
    toggleDrawerPanel,
    drawerTitle
  } = useDrawerState();
  const [newAppName, setNewAppName] = useState('');
  const [newAppDefaultUrl, setNewAppDefaultUrl] = useState('');
  const [newAppIcon, setNewAppIcon] = useState('');
  const [newAppExtraHosts, setNewAppExtraHosts] = useState('');
  const [newSavedSiteUrl, setNewSavedSiteUrl] = useState('');
  const [savedSiteSearch, setSavedSiteSearch] = useState('');
  const [isShortcutsDialogOpen, setIsShortcutsDialogOpen] = useState(false);
  const [shortcutDrafts, setShortcutDrafts] = useState<ShortcutDraftState>(() =>
    createShortcutDraftState(DEFAULT_SHORTCUT_BINDINGS)
  );
  const [shortcutDialogError, setShortcutDialogError] = useState('');
  const [isActivityLogOpen, setIsActivityLogOpen] = useState(false);
  const [isScrollSurfaceSuspended, setIsScrollSurfaceSuspendedState] = useState(false);
  const [activityLogEntries, setActivityLogEntries] = useState<StatusLogEntry[]>([]);
  const [newAppPermissions, setNewAppPermissions] = useState(permissionListToInput(DEFAULT_APP_PERMISSIONS));
  const [newAppPopupMode, setNewAppPopupMode] = useState<AppPopupMode>(DEFAULT_APP_POPUP_MODE);
  const [iconCandidateIndexByKey, setIconCandidateIndexByKey] = useState<Record<string, number>>({});
  const [blockedUrlsByTileId, setBlockedUrlsByTileId] = useState<Record<string, string[]>>({});
  const [isSwitchingWorkspace, setIsSwitchingWorkspace] = useState(false);
  const [appDraftsById, setAppDraftsById] = useState<
    Record<
      string,
      {
        name: string;
        defaultUrl: string;
        icon: string;
        extraHosts: string;
        permissions: string;
        popupMode: AppPopupMode;
      }
    >
  >({});
  const runtimeApps = useMemo(
    () => normalizeCatalogEntries(settings.appCatalog, FALLBACK_APP_CATALOG),
    [settings.appCatalog]
  );
  const visibleApps = useMemo(
    () => runtimeApps.filter((app) => !isManagedSavedSiteAppId(app.id)),
    [runtimeApps]
  );
  const savedSites = useMemo(() => settings.savedSites ?? [], [settings.savedSites]);
  const deferredSavedSiteSearch = useDeferredValue(savedSiteSearch);
  const activeTheme = useMemo(() => normalizeThemeInput(settings.theme), [settings.theme]);
  const isLayoutLocked = settings.windowBehavior.layoutLocked ?? false;
  const isWindowsTitleBar = window.dashboard.platform === 'win32';
  const activeShortcutBindings = useMemo(
    () => normalizeShortcutBindings(settings.shortcuts),
    [settings.shortcuts]
  );
  const defaultShortcutDrafts = useMemo(
    () => createShortcutDraftState(DEFAULT_SHORTCUT_BINDINGS),
    []
  );
  const [nextAppId, setNextAppId] = useState<string>(visibleApps[0]?.id ?? '');
  const [rowHeight, setRowHeight] = useState<number>(DEFAULT_ROW_HEIGHT);
  const [titlebarTabsWidth, setTitlebarTabsWidth] = useState(0);

  const setStatusMessage = useCallback<Dispatch<SetStateAction<string>>>(
    (nextValue) => {
      setStatusMessageState((currentMessage) => {
        const resolvedMessage =
          typeof nextValue === 'function' ? nextValue(currentMessage) : nextValue;
        const trimmedMessage = resolvedMessage.trim();
        if (trimmedMessage) {
          setActivityLogEntries((currentEntries) => [
            {
              id: `activity-${uuidv4()}`,
              message: trimmedMessage,
              createdAt: new Date().toISOString()
            },
            ...currentEntries
          ].slice(0, MAX_STATUS_LOG_ENTRIES));
        }
        return resolvedMessage;
      });
    },
    []
  );

  const runtimeAppsById = useMemo(() => getAppMap(runtimeApps), [runtimeApps]);
  const visibleAppsById = useMemo(() => getAppMap(visibleApps), [visibleApps]);
  const activeWorkspace = useMemo(
    () => workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId]
  );
  const drawerWorkspaces = useMemo(
    () => getDrawerWorkspaces(workspaces, activeWorkspaceId),
    [workspaces, activeWorkspaceId]
  );
  const drawerSavedSites = useMemo(
    () => getDrawerSavedSites(savedSites, deferredSavedSiteSearch),
    [savedSites, deferredSavedSiteSearch]
  );
  const workspaceTabLayout = useMemo(
    () => getWorkspaceTabLayout(workspaces, activeWorkspaceId, titlebarTabsWidth),
    [workspaces, activeWorkspaceId, titlebarTabsWidth]
  );
  const activeTiles = useMemo(
    () => activeWorkspace?.tiles ?? [],
    [activeWorkspace?.tiles]
  );
  const resolvedNextAppId = useMemo(
    () =>
      visibleApps.some((app) => app.id === nextAppId)
        ? nextAppId
        : (visibleApps[0]?.id ?? ''),
    [nextAppId, visibleApps]
  );

  const tileContentRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const tileBoundsCache = useRef<Map<string, BoundsBatchItem>>(new Map());

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const drawerContentRef = useRef<HTMLDivElement | null>(null);
  const titlebarTabsRef = useRef<HTMLDivElement | null>(null);
  const titlebarMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const workspaceOverflowButtonRef = useRef<HTMLButtonElement | null>(null);
  const rafHandle = useRef<number | null>(null);
  const throttleTimeoutHandle = useRef<number | null>(null);
  const scrollIdleTimeoutHandle = useRef<number | null>(null);
  const settleRafHandle = useRef<number | null>(null);
  const lastScrollTopRef = useRef<number>(0);
  const lastScrollLeftRef = useRef<number>(0);
  const scrollSurfaceSuspendedRef = useRef<boolean>(false);
  const settleFrameCount = useRef<number>(0);
  const stableFrameCount = useRef<number>(0);
  const lastFlushAt = useRef<number>(0);
  const forceNextFullSync = useRef<boolean>(false);
  const isInteractingRef = useRef<boolean>(false);
  const isScrollingRef = useRef<boolean>(false);
  const workspaceSwitchTokenRef = useRef<number>(0);
  const tileAppIdByTileIdRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    if (!activeWorkspace) {
      tileAppIdByTileIdRef.current = new Map();
      return;
    }

    tileAppIdByTileIdRef.current = new Map(
      activeWorkspace.tiles.map((tile) => [tile.tileId, tile.appId])
    );
  }, [activeWorkspace]);

  const applyLoadedState = useCallback(
    (payload: {
      workspaces: WorkspaceDefinition[];
      settings: AppSettings;
      activeWorkspaceId: string;
    }) => {
      const normalizedWorkspaces = payload.workspaces.map((workspace) => ({
        ...workspace,
        tiles: workspace.tiles.map((tile) => ({
          ...tile,
          viewMode: normalizeTileViewModeInput(tile.viewMode)
        })),
        layoutTemplateId:
          workspace.layoutTemplateId ??
          (workspace.tiles.length <= 1 ? 'focus' : 'duo')
      }));
      const normalizedCatalog = normalizeCatalogEntries(
        payload.settings.appCatalog,
        FALLBACK_APP_CATALOG
      );
      const normalizedSavedSites = normalizeSavedSitesInput(payload.settings.savedSites);
      const catalogWithSavedSites = upsertManagedSavedSiteApps(normalizedCatalog, normalizedSavedSites);
      const appIds = new Set(catalogWithSavedSites.map((entry) => entry.id));
      const pruned = pruneWorkspacesByCatalog(normalizedWorkspaces, appIds);

      const normalizedSettings: AppSettings = {
        appCatalog: catalogWithSavedSites,
        savedSites: normalizedSavedSites,
        allowlistDefaults: payload.settings.allowlistDefaults ?? [],
        extensionPaths: payload.settings.extensionPaths ?? [],
        theme: normalizeThemeInput(payload.settings.theme),
        shortcuts: normalizeShortcutBindings(payload.settings.shortcuts),
        windowBehavior: {
          ...DEFAULT_WINDOW_BEHAVIOR,
          ...(payload.settings.windowBehavior ?? {})
        }
      };

      const fallbackWorkspaceId = pruned.workspaces[0]?.id ?? '';
      const activeWorkspaceId = pruned.workspaces.some(
        (workspace) => workspace.id === payload.activeWorkspaceId
      )
        ? payload.activeWorkspaceId
        : fallbackWorkspaceId;
      const normalized = {
        workspaces: pruned.workspaces,
        settings: normalizedSettings,
        activeWorkspaceId
      };
      if (pruned.removedCount > 0) {
        setStatusMessage(`Removed ${pruned.removedCount} tile(s) linked to missing apps.`);
      }
      setWorkspaces(normalized.workspaces);
      setSettings(normalized.settings);
      setAppDraftsById(
        Object.fromEntries(
          catalogWithSavedSites
            .filter((app) => !isManagedSavedSiteAppId(app.id))
            .map((app) => [
            app.id,
            {
              name: app.name,
              defaultUrl: app.defaultUrl,
              icon: app.icon,
              extraHosts: getExtraHostsInput(app),
              permissions: permissionListToInput(normalizePermissionInput(app.permissions)),
              popupMode: normalizePopupModeInput(app.popupMode)
            }
          ])
        )
      );
      setActiveWorkspaceId(normalized.activeWorkspaceId);
      setEditingWorkspaceId(null);
      setWorkspaceNameDraftById({});
      setConfirmDeleteWorkspaceId(null);
      setHydrated(true);
    },
    []
  );

  const flushBounds = useCallback((options?: { force?: boolean; mode?: BoundsSyncMode }): FlushBoundsResult => {
    if (!activeWorkspaceId) {
      return {
        changedCount: 0,
        sentBatch: false
      };
    }

    const scrollRect = scrollContainerRef.current?.getBoundingClientRect();
    if (!scrollRect) {
      return {
        changedCount: 0,
        sentBatch: false
      };
    }

    const force = Boolean(options?.force);
    const mode = options?.mode ?? 'settle';
    const isScrollMode = mode === 'scroll';
    const windowWidth = window.innerWidth;
    const windowHeight = window.innerHeight;
    const baseBoundsDiffPx = clampNumber(settings.windowBehavior.boundsDiffPx ?? 2, 0, 12);
    const boundsDiffPx = isScrollMode
      ? Math.max(baseBoundsDiffPx, SCROLL_BOUNDS_TOLERANCE_PX)
      : baseBoundsDiffPx;
    const nextPayload: BoundsBatchItem[] = [];
    const activeTileIds = new Set(activeTiles.map((tile) => tile.tileId));
    const rawNextByTileId = new Map<string, BoundsBatchItem>();
    const scrollVisibleCandidates: Array<{ tileId: string; visibleArea: number; nextItem: BoundsBatchItem }> = [];
    let changedCount = 0;

    for (const tileId of activeTileIds) {
      const element = tileContentRefs.current.get(tileId);

      if (!element) {
        rawNextByTileId.set(tileId, {
          tileId,
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          visible: false
        });
        continue;
      }

      const rect = element.getBoundingClientRect();
      const clippedLeft = Math.max(rect.left, scrollRect.left);
      const clippedTop = Math.max(rect.top, scrollRect.top);
      const clippedRight = Math.min(rect.right, scrollRect.right);
      const clippedBottom = Math.min(rect.bottom, scrollRect.bottom);
      const intersectsCanvas = clippedRight > clippedLeft && clippedBottom > clippedTop;
      const width = Math.max(0, Math.floor(clippedRight - clippedLeft - CONTENT_BOUNDS_INSET));
      const height = Math.max(0, Math.floor(clippedBottom - clippedTop - CONTENT_BOUNDS_INSET));

      const intersectsWindow =
        rect.bottom > 0 && rect.right > 0 && rect.top < windowHeight && rect.left < windowWidth;

      const nextItem: BoundsBatchItem = {
        tileId,
        x: Math.round(clippedLeft),
        y: Math.round(clippedTop),
        width,
        height,
        visible: width > 0 && height > 0 && intersectsCanvas && intersectsWindow
      };

      rawNextByTileId.set(tileId, nextItem);
      if (isScrollMode && nextItem.visible) {
        scrollVisibleCandidates.push({
          tileId,
          visibleArea: width * height,
          nextItem
        });
      }
    }

    const scrollVisibleTileIds = isScrollMode
      ? new Set(
          [...scrollVisibleCandidates]
            .sort((left, right) => right.visibleArea - left.visibleArea)
            .slice(0, SCROLL_VISIBLE_TILE_LIMIT)
            .map((entry) => entry.tileId)
        )
      : null;

    for (const tileId of activeTileIds) {
      const previous = tileBoundsCache.current.get(tileId);
      const rawNextItem = rawNextByTileId.get(tileId) ?? {
        tileId,
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        visible: false
      };

      let nextItem = rawNextItem;
      if (isScrollMode && rawNextItem.visible) {
        if (!scrollVisibleTileIds?.has(tileId)) {
          nextItem = {
            tileId,
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            visible: false
          };
        }
      }

      const changed = !previous || !isCloseBounds(previous, nextItem, boundsDiffPx);
      if (changed) {
        changedCount += 1;
      }
      if (force || changed) {
        nextPayload.push(nextItem);
        tileBoundsCache.current.set(tileId, nextItem);
      }
    }

    for (const cachedTileId of [...tileBoundsCache.current.keys()]) {
      if (activeTileIds.has(cachedTileId)) {
        continue;
      }

      const hidden: BoundsBatchItem = {
        tileId: cachedTileId,
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        visible: false
      };
      const changed = !isCloseBounds(tileBoundsCache.current.get(cachedTileId) ?? hidden, hidden, boundsDiffPx);
      if (changed) {
        changedCount += 1;
      }
      if (force || changed) {
        nextPayload.push(hidden);
      }
      tileBoundsCache.current.delete(cachedTileId);
    }

    if (nextPayload.length > 0) {
      window.dashboard.sendBoundsBatch({ items: nextPayload });
    }
    return {
      changedCount,
      sentBatch: nextPayload.length > 0
    };
  }, [activeWorkspaceId, activeTiles, settings.windowBehavior.boundsDiffPx]);

  const runSettleSync = useCallback(() => {
    if (!activeWorkspaceId) {
      return;
    }

    if (rafHandle.current !== null) {
      window.cancelAnimationFrame(rafHandle.current);
      rafHandle.current = null;
    }
    if (throttleTimeoutHandle.current !== null) {
      window.clearTimeout(throttleTimeoutHandle.current);
      throttleTimeoutHandle.current = null;
    }
    if (settleRafHandle.current !== null) {
      window.cancelAnimationFrame(settleRafHandle.current);
      settleRafHandle.current = null;
    }

    settleFrameCount.current = 0;
    stableFrameCount.current = 0;

    const scheduleFrame = () => {
      settleRafHandle.current = window.requestAnimationFrame(() => {
        settleRafHandle.current = null;
        const result = flushBounds({ force: forceNextFullSync.current, mode: 'settle' });
        forceNextFullSync.current = false;
        settleFrameCount.current += 1;

        if (result.changedCount > 0) {
          stableFrameCount.current = 0;
        } else {
          stableFrameCount.current += 1;
        }

        if (
          stableFrameCount.current >= SETTLE_STABLE_FRAMES ||
          settleFrameCount.current >= SETTLE_MAX_FRAMES
        ) {
          settleFrameCount.current = 0;
          stableFrameCount.current = 0;
          return;
        }

        scheduleFrame();
      });
    };

    scheduleFrame();
  }, [activeWorkspaceId, flushBounds]);

  const scheduleBoundsSync = useCallback(() => {
    if (isInteractingRef.current || settleRafHandle.current !== null || scrollSurfaceSuspendedRef.current) {
      return;
    }

    if (rafHandle.current !== null || throttleTimeoutHandle.current !== null) {
      return;
    }

    const liveSyncFps = clampNumber(settings.windowBehavior.liveSyncFps ?? 30, 10, 60);
    const targetSyncFps = isScrollingRef.current
      ? Math.min(liveSyncFps, SCROLL_SYNC_FPS_CAP)
      : liveSyncFps;
    const minIntervalMs = 1000 / targetSyncFps;
    const elapsedMs = performance.now() - lastFlushAt.current;
    const triggerFlush = () => {
      rafHandle.current = window.requestAnimationFrame(() => {
        rafHandle.current = null;
        lastFlushAt.current = performance.now();
        flushBounds({
          force: forceNextFullSync.current,
          mode: isScrollingRef.current ? 'scroll' : 'settle'
        });
        forceNextFullSync.current = false;
      });
    };

    if (elapsedMs >= minIntervalMs) {
      triggerFlush();
      return;
    }

    throttleTimeoutHandle.current = window.setTimeout(() => {
      throttleTimeoutHandle.current = null;
      triggerFlush();
    }, Math.ceil(minIntervalMs - elapsedMs));
  }, [flushBounds, settings.windowBehavior.liveSyncFps]);

  const setTileContentRef = useCallback(
    (tileId: string, node: HTMLDivElement | null) => {
      if (node) {
        tileContentRefs.current.set(tileId, node);
      } else {
        tileContentRefs.current.delete(tileId);
      }
      scheduleBoundsSync();
    },
    [scheduleBoundsSync]
  );

  useEffect(
    () => () => {
      if (rafHandle.current !== null) {
        window.cancelAnimationFrame(rafHandle.current);
      }
      if (throttleTimeoutHandle.current !== null) {
        window.clearTimeout(throttleTimeoutHandle.current);
      }
      if (scrollIdleTimeoutHandle.current !== null) {
        window.clearTimeout(scrollIdleTimeoutHandle.current);
      }
      if (settleRafHandle.current !== null) {
        window.cancelAnimationFrame(settleRafHandle.current);
      }
    },
    []
  );

  const updateActiveWorkspace = useCallback(
    (updater: (workspace: WorkspaceDefinition) => WorkspaceDefinition) => {
      setWorkspaces((currentWorkspaces) =>
        currentWorkspaces.map((workspace) =>
          workspace.id === activeWorkspaceId ? updater(workspace) : workspace
        )
      );
    },
    [activeWorkspaceId]
  );

  const recalculateRowHeight = useCallback(() => {
    if (settings.windowBehavior.resizeRule !== 'proportional') {
      return;
    }

    const containerWidth = scrollContainerRef.current?.clientWidth ?? 0;
    if (containerWidth <= 0) {
      return;
    }

    const horizontalSpacing = GRID_MARGIN[0] * (GRID_COLUMNS + 1);
    const colWidth = (containerWidth - horizontalSpacing) / GRID_COLUMNS;
    if (!Number.isFinite(colWidth) || colWidth <= 0) {
      return;
    }

    const computed = clampNumber(
      Math.round(colWidth * DEFAULT_TILE_ASPECT_RATIO),
      MIN_ROW_HEIGHT,
      MAX_ROW_HEIGHT
    );
    setRowHeight((current) => (current === computed ? current : computed));
  }, [settings.windowBehavior.resizeRule]);

  const addTileForApp = useCallback(
    (app: AppCatalogEntry) => {
      if (!activeWorkspace) {
        return;
      }
      if (activeWorkspace.tiles.length >= MAX_TILES_PER_WORKSPACE) {
        setStatusMessage(`Tile limit reached (${MAX_TILES_PER_WORKSPACE}) for workspace "${activeWorkspace.name}".`);
        return;
      }

      const tileId = `tile-${uuidv4()}`;
      const templateSlots = getTemplateSlots(activeWorkspace.layoutTemplateId);
      const layoutByTileId = new Map(activeWorkspace.layout.map((item) => [item.i, item]));
      const occupiedTemplateSlotIndexes = new Set<number>();

      for (const tile of activeWorkspace.tiles) {
        const layoutItem = layoutByTileId.get(tile.tileId);
        if (!layoutItem) {
          continue;
        }
        const slotIndex = findMatchingTemplateSlotIndex(layoutItem, templateSlots);
        if (slotIndex >= 0) {
          occupiedTemplateSlotIndexes.add(slotIndex);
        }
      }

      const nextSlotIndex = templateSlots.findIndex((_, index) => !occupiedTemplateSlotIndexes.has(index));

      updateActiveWorkspace((workspace) => ({
        ...workspace,
        tiles: [
          ...workspace.tiles,
          {
            tileId,
            appId: app.id,
            viewMode: 'desktop'
          }
        ],
        layout: [
          ...workspace.layout,
          nextSlotIndex >= 0
            ? createLayoutItemFromSlot(tileId, templateSlots[nextSlotIndex])
            : nextOverflowLayoutItem(tileId, workspace.layout, workspace.layoutTemplateId)
        ]
      }));
    },
    [activeWorkspace, updateActiveWorkspace]
  );

  const removeTile = useCallback(
    (tileId: string) => {
      updateActiveWorkspace((workspace) => ({
        ...workspace,
        tiles: workspace.tiles.filter((tile) => tile.tileId !== tileId),
        layout: workspace.layout.filter((item) => item.i !== tileId)
      }));
      setTileStateById((current) => {
        const next = { ...current };
        delete next[tileId];
        return next;
      });
      setBlockedUrlsByTileId((current) => {
        const next = { ...current };
        delete next[tileId];
        return next;
      });
    },
    [updateActiveWorkspace]
  );

  const applyTileControl = useCallback((tileId: string, action: TileControlAction) => {
    window.dashboard.controlTile({ tileId, action });
  }, []);

  const updateTileViewMode = useCallback(
    (tileId: string, nextModeInput: TileViewMode) => {
      const nextMode = normalizeTileViewModeInput(nextModeInput);
      updateActiveWorkspace((workspace) => ({
        ...workspace,
        tiles: workspace.tiles.map((tile) =>
          tile.tileId === tileId
            ? {
                ...tile,
                viewMode: nextMode
              }
            : tile
        )
      }));
    },
    [updateActiveWorkspace]
  );

  const fitTiles = useCallback(
    (tileIds: string[]) => {
      if (tileIds.length === 0) {
        return;
      }

      window.setTimeout(() => {
        for (const tileId of tileIds) {
          applyTileControl(tileId, 'zoomFit');
        }
      }, 120);
    },
    [applyTileControl]
  );

  const updateTileUrlOverride = useCallback(
    (tileId: string, value: string) => {
      const trimmedValue = value.trim();
      if (trimmedValue) {
        const normalized = normalizeHttpUrlInput(trimmedValue);
        if (!normalized) {
          setStatusMessage(
            'Invalid URL. Use an http(s) URL (OneNote links are supported if they include an https target).'
          );
          return;
        }
        const overrideHost = getUrlHostname(normalized);
        if (!overrideHost) {
          setStatusMessage('Invalid URL host.');
          return;
        }

        const tile = activeWorkspace?.tiles.find((entry) => entry.tileId === tileId);
        const app = tile ? runtimeAppsById.get(tile.appId) : undefined;
        if (app && !isHostAllowedByList(overrideHost, app.allowedHosts)) {
          setSettings((current) => ({
            ...current,
            appCatalog: current.appCatalog.map((entry) =>
              entry.id === app.id
                ? {
                    ...entry,
                    allowedHosts: uniqueHosts([...entry.allowedHosts, overrideHost])
                  }
                : entry
            )
          }));
          const nextAllowedHosts = uniqueHosts([...app.allowedHosts, overrideHost]);
          const defaultHost = getUrlHostname(app.defaultUrl);
          const existingDraft = appDraftsById[app.id];
          setAppDraftsById((current) => ({
            ...current,
              [app.id]: {
                name: existingDraft?.name ?? app.name,
                defaultUrl: existingDraft?.defaultUrl ?? app.defaultUrl,
                icon: existingDraft?.icon ?? app.icon,
                extraHosts: nextAllowedHosts
                  .filter((host) => host !== defaultHost)
                  .join(', '),
                permissions:
                  existingDraft?.permissions ??
                  permissionListToInput(normalizePermissionInput(app.permissions)),
                popupMode: existingDraft?.popupMode ?? normalizePopupModeInput(app.popupMode)
              }
            }));
          }

        updateActiveWorkspace((workspace) => ({
          ...workspace,
          tiles: workspace.tiles.map((tile) =>
            tile.tileId === tileId
              ? {
                  ...tile,
                  urlOverride: normalized
                }
              : tile
          )
        }));
        return;
      }

      updateActiveWorkspace((workspace) => ({
        ...workspace,
        tiles: workspace.tiles.map((tile) =>
          tile.tileId === tileId
            ? {
                ...tile,
                urlOverride: undefined
              }
            : tile
        )
      }));
    },
    [activeWorkspace, appDraftsById, runtimeAppsById, updateActiveWorkspace]
  );

  const allowBlockedUrlAndRetry = useCallback(
    (tileId: string, blockedUrl: string) => {
      const normalized = normalizeHttpUrlInput(blockedUrl);
      if (!normalized) {
        setStatusMessage('Blocked URL is invalid and cannot be retried.');
        return;
      }

      const blockedHost = getUrlHostname(normalized);
      if (!blockedHost) {
        setStatusMessage('Blocked URL host is invalid.');
        return;
      }

      const tile = activeWorkspace?.tiles.find((entry) => entry.tileId === tileId);
      const app = tile ? runtimeAppsById.get(tile.appId) : undefined;
      if (!tile || !app) {
        setStatusMessage('Unable to find tile/app for blocked URL retry.');
        return;
      }

      const nextAllowedHosts = uniqueHosts([...app.allowedHosts, blockedHost]);
      setSettings((current) => ({
        ...current,
        appCatalog: current.appCatalog.map((entry) =>
          entry.id === app.id
            ? {
                ...entry,
                allowedHosts: nextAllowedHosts
              }
            : entry
        )
      }));
      const defaultHost = getUrlHostname(app.defaultUrl);
      const existingDraft = appDraftsById[app.id];
      setAppDraftsById((current) => ({
        ...current,
        [app.id]: {
          name: existingDraft?.name ?? app.name,
          defaultUrl: existingDraft?.defaultUrl ?? app.defaultUrl,
          icon: existingDraft?.icon ?? app.icon,
          extraHosts: nextAllowedHosts
            .filter((host) => host !== defaultHost)
            .join(', '),
          permissions:
            existingDraft?.permissions ??
            permissionListToInput(normalizePermissionInput(app.permissions)),
          popupMode: existingDraft?.popupMode ?? normalizePopupModeInput(app.popupMode)
        }
      }));

      updateActiveWorkspace((workspace) => ({
        ...workspace,
        tiles: workspace.tiles.map((entry) =>
          entry.tileId === tileId
            ? {
                ...entry,
                urlOverride: normalized
              }
            : entry
        )
      }));
      setBlockedUrlsByTileId((current) => {
        const existing = current[tileId] ?? [];
        const nextEntries = existing.filter((entry) => entry !== normalized);
        if (nextEntries.length === 0) {
          const next = { ...current };
          delete next[tileId];
          return next;
        }
        return {
          ...current,
          [tileId]: nextEntries
        };
      });
      setStatusMessage(`Allowed host "${blockedHost}" for ${app.name} and retried URL.`);
    },
    [activeWorkspace, appDraftsById, runtimeAppsById, updateActiveWorkspace]
  );

  const updateWorkspaceTemplate = useCallback(
    (layoutTemplateId: LayoutTemplateId) => {
      updateActiveWorkspace((workspace) => ({
        ...workspace,
        layoutTemplateId
      }));
    },
    [updateActiveWorkspace]
  );

  const applyTemplateToWorkspace = useCallback(() => {
    if (!activeWorkspace) {
      return;
    }

    const tileIds = activeWorkspace.tiles.map((tile) => tile.tileId);
    updateActiveWorkspace((workspace) => ({
      ...workspace,
      layout: buildLayoutFromTemplate(workspace.tiles, workspace.layoutTemplateId)
    }));
    forceNextFullSync.current = true;
    runSettleSync();
    fitTiles(tileIds);
    setStatusMessage(`Applied ${activeWorkspace.layoutTemplateId} template.`);
  }, [activeWorkspace, fitTiles, runSettleSync, updateActiveWorkspace]);

  const openNextAppTile = useCallback(() => {
    const fallbackApp = visibleApps[0];
    const appToAdd = visibleApps.find((app) => app.id === resolvedNextAppId) ?? fallbackApp;
    if (!appToAdd) {
      setStatusMessage('No apps available.');
      return;
    }
    addTileForApp(appToAdd);
  }, [addTileForApp, resolvedNextAppId, visibleApps]);

  const openSavedSite = useCallback(
    (site: SavedSiteEntry) => {
      const app = runtimeAppsById.get(site.appId) ?? buildSavedSiteManagedApp(site);
      addTileForApp(app);
    },
    [addTileForApp, runtimeAppsById]
  );

  const addSavedSiteFromInput = useCallback(
    (rawUrl?: string) => {
      const normalizedUrl = normalizeHttpUrlInput(rawUrl ?? newSavedSiteUrl);
      if (!normalizedUrl) {
        setStatusMessage('Saved site URL must be a valid http(s) URL.');
        return;
      }

      const existingSite = savedSites.find((site) => site.url === normalizedUrl);
      if (existingSite) {
        openSavedSite(existingSite);
        setNewSavedSiteUrl('');
        setStatusMessage(`Opened saved site: ${existingSite.title}`);
        return;
      }

      const now = new Date().toISOString();
      const title = getSavedSiteFallbackTitle(normalizedUrl);
      const newSite: SavedSiteEntry = {
        id: `saved-site-${uuidv4()}`,
        url: normalizedUrl,
        appId: getSavedSiteAppIdForUrl(normalizedUrl),
        title,
        icon: resolveSavedSiteIcon({
          icon: '',
          url: normalizedUrl,
          title
        }),
        createdAt: now,
        updatedAt: now
      };

      setSettings((current) => {
        const currentSites = normalizeSavedSitesInput(current.savedSites);
        if (currentSites.some((site) => site.url === normalizedUrl)) {
          return current;
        }
        const nextSavedSites = [newSite, ...currentSites];
        return {
          ...current,
          savedSites: nextSavedSites,
          appCatalog: upsertManagedSavedSiteApps(current.appCatalog, nextSavedSites)
        };
      });
      setNewSavedSiteUrl('');
      openSavedSite(newSite);
      setStatusMessage(`Saved and opened: ${newSite.title}`);
    },
    [newSavedSiteUrl, openSavedSite, savedSites]
  );

  const removeSavedSite = useCallback(
    (siteId: string) => {
      const site = savedSites.find((entry) => entry.id === siteId);
      if (!site) {
        return;
      }

      setSettings((current) => {
        const currentSites = normalizeSavedSitesInput(current.savedSites);
        const nextSavedSites = currentSites.filter((entry) => entry.id !== siteId);
        if (nextSavedSites.length === currentSites.length) {
          return current;
        }

        const savedSiteAppIds = new Set(nextSavedSites.map((entry) => entry.appId));
        const nextCatalog = current.appCatalog.filter((entry) => {
          if (!isManagedSavedSiteAppId(entry.id)) {
            return true;
          }
          if (savedSiteAppIds.has(entry.id)) {
            return true;
          }
          return isAppReferencedByAnyTile(workspaces, entry.id);
        });
        return {
          ...current,
          savedSites: nextSavedSites,
          appCatalog: upsertManagedSavedSiteApps(nextCatalog, nextSavedSites)
        };
      });
      setStatusMessage(`Removed saved site: ${site.title}`);
    },
    [savedSites, workspaces]
  );

  const createWorkspaceFromQuickList = useCallback(() => {
    if (isSwitchingWorkspace) {
      return;
    }

    const id = `workspace-${uuidv4()}`;
    const name = getUniqueWorkspaceName('New Workspace', workspaces);
    setWorkspaces((current) => [
      ...current,
      {
        id,
        name,
        layoutTemplateId: DEFAULT_TEMPLATE_ID,
        layout: [],
        tiles: []
      }
    ]);
    setActiveWorkspaceId(id);
    setConfirmDeleteWorkspaceId(null);
    setWorkspaceNameDraftById((current) => ({
      ...current,
      [id]: name
    }));
    setEditingWorkspaceId(id);
    setStatusMessage(`Created workspace: ${name}`);
  }, [isSwitchingWorkspace, workspaces]);

  const startWorkspaceRename = useCallback(
    (workspaceId: string) => {
      if (isSwitchingWorkspace) {
        return;
      }

      const workspace = workspaces.find((entry) => entry.id === workspaceId);
      if (!workspace) {
        return;
      }

      setConfirmDeleteWorkspaceId(null);
      setWorkspaceNameDraftById((current) => ({
        ...current,
        [workspaceId]: current[workspaceId] ?? workspace.name
      }));
      setEditingWorkspaceId(workspaceId);
    },
    [isSwitchingWorkspace, workspaces]
  );

  const updateWorkspaceNameDraft = useCallback((workspaceId: string, value: string) => {
    setWorkspaceNameDraftById((current) => ({
      ...current,
      [workspaceId]: value
    }));
  }, []);

  const cancelWorkspaceRename = useCallback((workspaceId: string) => {
    setEditingWorkspaceId((current) => (current === workspaceId ? null : current));
    setWorkspaceNameDraftById((current) => {
      if (!(workspaceId in current)) {
        return current;
      }
      const next = { ...current };
      delete next[workspaceId];
      return next;
    });
  }, []);

  const commitWorkspaceRename = useCallback(
    (workspaceId: string) => {
      const workspace = workspaces.find((entry) => entry.id === workspaceId);
      if (!workspace) {
        cancelWorkspaceRename(workspaceId);
        return;
      }

      const draftName = (workspaceNameDraftById[workspaceId] ?? workspace.name).trim();
      if (!draftName) {
        setStatusMessage('Workspace name cannot be empty. Reverted to previous name.');
        cancelWorkspaceRename(workspaceId);
        return;
      }

      const nextName = getUniqueWorkspaceName(draftName, workspaces, workspaceId);
      if (nextName !== workspace.name) {
        setWorkspaces((current) =>
          current.map((entry) =>
            entry.id === workspaceId
              ? {
                  ...entry,
                  name: nextName
                }
              : entry
          )
        );
        setStatusMessage(`Renamed workspace: ${workspace.name} -> ${nextName}`);
      }

      setEditingWorkspaceId((current) => (current === workspaceId ? null : current));
      setWorkspaceNameDraftById((current) => {
        if (!(workspaceId in current)) {
          return current;
        }
        const next = { ...current };
        delete next[workspaceId];
        return next;
      });
    },
    [cancelWorkspaceRename, workspaceNameDraftById, workspaces]
  );

  const finalizeWorkspaceDelete = useCallback(
    (workspaceId: string) => {
      const workspaceIndex = workspaces.findIndex((entry) => entry.id === workspaceId);
      if (workspaceIndex < 0) {
        return;
      }

      if (workspaces.length <= 1) {
        setStatusMessage('At least one workspace must remain.');
        return;
      }

      const workspaceToRemove = workspaces[workspaceIndex];
      const removedTileIds = new Set(workspaceToRemove.tiles.map((tile) => tile.tileId));
      const nextWorkspaces = workspaces.filter((entry) => entry.id !== workspaceId);
      const nearestIndex = Math.min(workspaceIndex, nextWorkspaces.length - 1);
      const nextActiveWorkspaceId =
        activeWorkspaceId === workspaceId ? nextWorkspaces[nearestIndex]?.id ?? '' : activeWorkspaceId;

      setWorkspaces(nextWorkspaces);
      setActiveWorkspaceId(nextActiveWorkspaceId);
      setConfirmDeleteWorkspaceId((current) => (current === workspaceId ? null : current));
      setEditingWorkspaceId((current) => (current === workspaceId ? null : current));
      setWorkspaceNameDraftById((current) => {
        if (!(workspaceId in current)) {
          return current;
        }
        const next = { ...current };
        delete next[workspaceId];
        return next;
      });

      if (removedTileIds.size > 0) {
        setTileStateById((current) =>
          Object.fromEntries(Object.entries(current).filter(([tileId]) => !removedTileIds.has(tileId)))
        );
        setBlockedUrlsByTileId((current) =>
          Object.fromEntries(Object.entries(current).filter(([tileId]) => !removedTileIds.has(tileId)))
        );
      }

      setStatusMessage(`Deleted workspace: ${workspaceToRemove.name}`);
    },
    [activeWorkspaceId, workspaces]
  );

  const requestWorkspaceDelete = useCallback(
    (workspaceId: string) => {
      const workspace = workspaces.find((entry) => entry.id === workspaceId);
      if (!workspace) {
        return;
      }

      if (workspaces.length <= 1) {
        setStatusMessage('At least one workspace must remain.');
        return;
      }

      if (editingWorkspaceId && editingWorkspaceId !== workspaceId) {
        cancelWorkspaceRename(editingWorkspaceId);
      }

      if (workspace.tiles.length === 0) {
        finalizeWorkspaceDelete(workspaceId);
        return;
      }

      setConfirmDeleteWorkspaceId(workspaceId);
    },
    [cancelWorkspaceRename, editingWorkspaceId, finalizeWorkspaceDelete, workspaces]
  );

  const updateAppDraftField = useCallback(
    (
      appId: string,
      key: 'name' | 'defaultUrl' | 'icon' | 'extraHosts' | 'permissions' | 'popupMode',
      value: string
    ) => {
      setAppDraftsById((current) => ({
        ...current,
        [appId]: {
          ...(current[appId] ?? {
            name: '',
            defaultUrl: '',
            icon: '',
            extraHosts: '',
            permissions: permissionListToInput(DEFAULT_APP_PERMISSIONS),
            popupMode: DEFAULT_APP_POPUP_MODE
          }),
          [key]: value
        }
      }));
    },
    []
  );

  const clearBrokenIconCacheForApp = useCallback((appId: string) => {
    setIconCandidateIndexByKey((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(`${appId}:`)))
    );
  }, []);

  const resolveIconForPersistence = useCallback(async (iconInput: string): Promise<string | null> => {
    const trimmed = iconInput.trim();
    if (!trimmed) {
      return '';
    }
    if (!isLikelyLocalFilesystemPath(trimmed)) {
      return trimmed;
    }

    const result = await window.dashboard.pickIcon({ path: trimmed });
    if (!result.ok || !result.icon) {
      if (!result.canceled && result.error) {
        setStatusMessage(`Icon import failed: ${result.error}`);
      }
      return null;
    }

    return result.icon;
  }, []);

  const addCatalogApp = useCallback(async () => {
    const name = newAppName.trim();
    if (!name) {
      setStatusMessage('App name is required.');
      return;
    }

    const defaultUrl = normalizeHttpUrlInput(newAppDefaultUrl);
    if (!defaultUrl) {
      setStatusMessage(
        'Default URL must be a valid http(s) URL (OneNote links are supported if they include an https target).'
      );
      return;
    }

    const defaultHost = getUrlHostname(defaultUrl);
    if (!defaultHost) {
      setStatusMessage('Default URL host is invalid.');
      return;
    }

    const appId = `app-${uuidv4()}`;
    const permissions = normalizePermissionInput(newAppPermissions);
    const popupMode = normalizePopupModeInput(newAppPopupMode);
    const resolvedIcon = await resolveIconForPersistence(newAppIcon);
    if (resolvedIcon === null) {
      return;
    }
    const nextApp: AppCatalogEntry = {
      id: appId,
      name,
      icon: resolvedIcon,
      defaultUrl,
      allowedHosts: uniqueHosts([defaultHost, ...parseExtraHostsInput(newAppExtraHosts)]),
      permissions,
      popupMode
    };

    setSettings((current) => ({
      ...current,
      appCatalog: [nextApp, ...current.appCatalog]
    }));
    setAppDraftsById((current) => ({
      ...current,
      [appId]: {
        name: nextApp.name,
        defaultUrl: nextApp.defaultUrl,
        icon: nextApp.icon,
        extraHosts: getExtraHostsInput(nextApp),
        permissions: permissionListToInput(permissions),
        popupMode
      }
    }));
    setNextAppId(appId);
    setNewAppName('');
    setNewAppDefaultUrl('');
    setNewAppIcon('');
    setNewAppExtraHosts('');
    setNewAppPermissions(permissionListToInput(DEFAULT_APP_PERMISSIONS));
    setNewAppPopupMode(DEFAULT_APP_POPUP_MODE);
    addTileForApp(nextApp);
    setStatusMessage(`Added app: ${name}. Opened one tile.`);
  }, [
    addTileForApp,
    newAppDefaultUrl,
    newAppExtraHosts,
    newAppIcon,
    newAppName,
    newAppPermissions,
    newAppPopupMode,
    resolveIconForPersistence
  ]);

  const saveCatalogApp = useCallback(
    async (appId: string) => {
      const existing = visibleAppsById.get(appId);
      if (!existing) {
        return;
      }

      const draft = appDraftsById[appId];
      if (!draft) {
        return;
      }

      const name = draft.name.trim();
      if (!name) {
        setStatusMessage('App name is required.');
        return;
      }

      const defaultUrl = normalizeHttpUrlInput(draft.defaultUrl);
      if (!defaultUrl) {
        setStatusMessage(
          'Default URL must be a valid http(s) URL (OneNote links are supported if they include an https target).'
        );
        return;
      }

      const defaultHost = getUrlHostname(defaultUrl);
      if (!defaultHost) {
        setStatusMessage('Default URL host is invalid.');
        return;
      }

      const allowedHosts = uniqueHosts([defaultHost, ...parseExtraHostsInput(draft.extraHosts)]);
      const permissions = normalizePermissionInput(draft.permissions);
      const popupMode = normalizePopupModeInput(draft.popupMode);
      const resolvedIcon = await resolveIconForPersistence(draft.icon);
      if (resolvedIcon === null) {
        return;
      }

      setSettings((current) => ({
        ...current,
        appCatalog: current.appCatalog.map((entry) =>
          entry.id === appId
            ? {
                ...entry,
                name,
                icon: resolvedIcon,
                defaultUrl,
                allowedHosts,
                permissions,
                popupMode
              }
            : entry
        )
      }));
      setAppDraftsById((current) => ({
        ...current,
        [appId]: {
          name,
          defaultUrl,
          icon: resolvedIcon,
          extraHosts: allowedHosts.filter((host) => host !== defaultHost).join(', '),
          permissions: permissionListToInput(permissions),
          popupMode
        }
      }));
      clearBrokenIconCacheForApp(appId);
      setStatusMessage(`Saved app: ${name}`);
    },
    [appDraftsById, clearBrokenIconCacheForApp, resolveIconForPersistence, visibleAppsById]
  );

  const removeCatalogApp = useCallback(
    (appId: string) => {
      const app = visibleAppsById.get(appId);
      if (!app) {
        return;
      }

      const nextCatalog = settings.appCatalog.filter((entry) => entry.id !== appId);
      const pruneResult = pruneWorkspacesByCatalog(
        workspaces,
        new Set(nextCatalog.map((entry) => entry.id))
      );

      setSettings((current) => ({
        ...current,
        appCatalog: current.appCatalog.filter((entry) => entry.id !== appId)
      }));
      if (pruneResult.changed) {
        setWorkspaces(pruneResult.workspaces);
      }
      if (pruneResult.removedTileIds.length > 0) {
        const removedIds = new Set(pruneResult.removedTileIds);
        setTileStateById((current) =>
          Object.fromEntries(Object.entries(current).filter(([tileId]) => !removedIds.has(tileId)))
        );
        setBlockedUrlsByTileId((current) =>
          Object.fromEntries(Object.entries(current).filter(([tileId]) => !removedIds.has(tileId)))
        );
      }
      if (nextAppId === appId) {
        setNextAppId(nextCatalog[0]?.id ?? '');
      }
      setAppDraftsById((current) =>
        Object.fromEntries(Object.entries(current).filter(([id]) => id !== appId))
      );

      if (pruneResult.removedCount > 0) {
        setStatusMessage(`Removed app "${app.name}" and ${pruneResult.removedCount} dependent tile(s).`);
        return;
      }
      setStatusMessage(`Removed app: ${app.name}`);
    },
    [nextAppId, settings.appCatalog, visibleAppsById, workspaces]
  );

  const { switchWorkspace } = useWorkspacePersistence({
    hydrated,
    workspaces,
    settings,
    activeWorkspaceId,
    isSwitchingWorkspace,
    setIsSwitchingWorkspace,
    setStatusMessage,
    applyLoadedState,
    workspaceSwitchTokenRef
  });

  const executeShortcutCommand = useCallback(
    (commandId: ShortcutCommandId) => {
      if (commandId === 'utility-toggle') {
        setIsUtilityPaneCollapsed((current) => !current);
        return;
      }

      const workspaceIndex = getWorkspaceIndexFromCommand(commandId);
      if (!workspaceIndex) {
        return;
      }
      const targetWorkspace = workspaces[workspaceIndex - 1];
      if (!targetWorkspace) {
        return;
      }
      void switchWorkspace(targetWorkspace.id);
    },
    [setIsUtilityPaneCollapsed, switchWorkspace, workspaces]
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) {
        return;
      }
      if (isEditableShortcutTarget(event.target)) {
        return;
      }

      const commandId = findShortcutCommandForKeyboardEvent(activeShortcutBindings, event);
      if (!commandId) {
        return;
      }
      event.preventDefault();
      executeShortcutCommand(commandId);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeShortcutBindings, executeShortcutCommand]);

  const loadExtension = useCallback(async () => {
    const result = await window.dashboard.loadExtension({ path: '' });
    setSettings(result.settings);
    if (!result.ok && result.error && result.error !== 'Selection canceled') {
      setStatusMessage(result.error);
      return;
    }

    if (result.ok && result.path) {
      setStatusMessage(`Loaded extension: ${result.path}`);
    }
  }, []);

  const removeExtension = useCallback(async (extensionPath: string) => {
    const result = await window.dashboard.removeExtension({ path: extensionPath });
    setSettings(result.settings);
    if (!result.ok && result.error) {
      setStatusMessage(result.error);
      return;
    }
    setStatusMessage(`Removed extension: ${extensionPath}`);
  }, []);

  const clearSessionCache = useCallback(async () => {
    const result = await window.dashboard.clearSessionCache();
    if (!result.ok) {
      setStatusMessage(result.error ?? 'Failed to clear session cache.');
      return;
    }
    setStatusMessage('Session cache cleared.');
  }, []);

  const toggleTheme = useCallback(() => {
    setSettings((current) => ({
      ...current,
      theme: activeTheme === 'dark' ? 'light-vivaldi' : 'dark'
    }));
  }, [activeTheme]);

  const toggleLayoutLock = useCallback(() => {
    const nextLocked = !isLayoutLocked;
    setSettings((current) => ({
      ...current,
      windowBehavior: {
        ...DEFAULT_WINDOW_BEHAVIOR,
        ...(current.windowBehavior ?? {}),
        layoutLocked: nextLocked
      }
    }));
    setStatusMessage(nextLocked ? 'Layout locked.' : 'Layout unlocked.');
  }, [isLayoutLocked, setStatusMessage]);

  const setScrollSurfaceSuspended = useCallback((open: boolean) => {
    if (scrollSurfaceSuspendedRef.current === open) {
      return;
    }

    scrollSurfaceSuspendedRef.current = open;
    setIsScrollSurfaceSuspendedState(open);
    window.dashboard.setScrollSurfaceSuspended({ open });
  }, []);

  const openAppMenu = useCallback(() => {
    const button = titlebarMenuButtonRef.current;
    if (!button) {
      return;
    }

    window.dashboard.showAppMenu(getMenuAnchorPayload(button));
  }, []);

  const openWorkspaceOverflowMenu = useCallback(() => {
    const button = workspaceOverflowButtonRef.current;
    if (!button || workspaceTabLayout.overflowWorkspaces.length === 0) {
      return;
    }

    const workspaces: WorkspaceMenuEntry[] = workspaceTabLayout.overflowWorkspaces.map((workspace) => ({
      id: workspace.id,
      name: workspace.name
    }));
    window.dashboard.showWorkspaceOverflowMenu({
      ...getMenuAnchorPayload(button),
      workspaces,
      activeWorkspaceId
    });
  }, [activeWorkspaceId, workspaceTabLayout.overflowWorkspaces]);

  const openShortcutsDialog = useCallback(() => {
    setShortcutDrafts(createShortcutDraftState(activeShortcutBindings));
    setShortcutDialogError('');
    setIsShortcutsDialogOpen(true);
  }, [activeShortcutBindings]);

  const closeShortcutsDialog = useCallback(() => {
    setShortcutDialogError('');
    setIsShortcutsDialogOpen(false);
  }, []);

  const resetShortcutDrafts = useCallback(() => {
    setShortcutDrafts(defaultShortcutDrafts);
    setShortcutDialogError('');
  }, [defaultShortcutDrafts]);

  const saveShortcutDrafts = useCallback(() => {
    const result = validateShortcutDrafts(shortcutDrafts);
    if (!result.ok || !result.bindings) {
      setShortcutDialogError(result.error ?? 'Unable to save shortcuts.');
      return;
    }

    setSettings((current) => ({
      ...current,
      shortcuts: result.bindings
    }));
    setShortcutDialogError('');
    setIsShortcutsDialogOpen(false);
    setStatusMessage('Shortcuts saved.');
  }, [shortcutDrafts]);

  const openActivityLog = useCallback(() => {
    setIsActivityLogOpen(true);
  }, []);

  const closeActivityLog = useCallback(() => {
    setIsActivityLogOpen(false);
  }, []);

  const clearActivityLog = useCallback(() => {
    setActivityLogEntries([]);
  }, []);

  const pickIconForNewApp = useCallback(async () => {
    const result = await window.dashboard.pickIcon();
    if (!result.ok) {
      if (!result.canceled && result.error) {
        setStatusMessage(result.error);
      }
      return;
    }
    if (!result.icon) {
      setStatusMessage('Icon import completed but no icon URL was returned.');
      return;
    }
    setNewAppIcon(result.icon);
    setStatusMessage('Icon selected.');
  }, []);

  const pickIconForAppDraft = useCallback(
    async (appId: string) => {
      const result = await window.dashboard.pickIcon();
      if (!result.ok) {
        if (!result.canceled && result.error) {
          setStatusMessage(result.error);
        }
        return;
      }
      if (!result.icon) {
        setStatusMessage('Icon import completed but no icon URL was returned.');
        return;
      }
      updateAppDraftField(appId, 'icon', result.icon);
      clearBrokenIconCacheForApp(appId);
      setStatusMessage('Icon updated.');
    },
    [clearBrokenIconCacheForApp, updateAppDraftField]
  );

  const syncSavedSiteTitleFromTile = useCallback((tileId: string, nextTitleRaw: string) => {
    const nextTitle = nextTitleRaw.trim();
    if (!nextTitle) {
      return;
    }

    const appId = tileAppIdByTileIdRef.current.get(tileId);
    if (!appId || !isManagedSavedSiteAppId(appId)) {
      return;
    }

    setSettings((current) => {
      const currentSavedSites = normalizeSavedSitesInput(current.savedSites);
      const siteIndex = currentSavedSites.findIndex((site) => site.appId === appId);
      if (siteIndex < 0) {
        return current;
      }

      const existingSite = currentSavedSites[siteIndex];
      if (existingSite.title === nextTitle) {
        return current;
      }

      const nextSavedSites = [...currentSavedSites];
      nextSavedSites[siteIndex] = {
        ...existingSite,
        title: nextTitle,
        updatedAt: new Date().toISOString()
      };

      return {
        ...current,
        savedSites: nextSavedSites,
        appCatalog: current.appCatalog.map((entry) =>
          entry.id === appId
            ? {
                ...entry,
                name: nextTitle
              }
            : entry
        )
      };
    });
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', activeTheme);
  }, [activeTheme]);

  useEffect(() => {
    if (!isWindowsTitleBar) {
      return;
    }
    window.dashboard.setWindowChromeTheme({ theme: activeTheme });
  }, [activeTheme, isWindowsTitleBar]);

  useEffect(() => {
    if (!isWindowsTitleBar) {
      return;
    }

    const node = titlebarTabsRef.current;
    if (!node) {
      return;
    }

    const updateWidth = () => {
      setTitlebarTabsWidth(node.clientWidth);
    };

    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(node);
    window.addEventListener('resize', updateWidth);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateWidth);
    };
  }, [isWindowsTitleBar]);

  useEffect(() => {
    if (!isShortcutsDialogOpen && !isActivityLogOpen) {
      return;
    }

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }

      setShortcutDialogError('');
      setIsShortcutsDialogOpen(false);
      setIsActivityLogOpen(false);
    };

    window.addEventListener('keydown', handleEscape);
    return () => {
      window.removeEventListener('keydown', handleEscape);
    };
  }, [isActivityLogOpen, isShortcutsDialogOpen]);

  useEffect(() => {
    const isModalOpen = isShortcutsDialogOpen || isActivityLogOpen;
    window.dashboard.setModalVisibility({ open: isModalOpen });

    return () => {
      window.dashboard.setModalVisibility({ open: false });
    };
  }, [isActivityLogOpen, isShortcutsDialogOpen]);

  useEffect(
    () => () => {
      if (scrollSurfaceSuspendedRef.current) {
        scrollSurfaceSuspendedRef.current = false;
        window.dashboard.setScrollSurfaceSuspended({ open: false });
      }
    },
    []
  );

  useEffect(() => {
    window.dashboard.updateShortcuts({
      bindings: activeShortcutBindings
    });
  }, [activeShortcutBindings]);

  useEffect(() => {
    const unsubscribeStatus = window.dashboard.onAppStatus((message) => {
      setStatusMessage(message.message);
    });

    const unsubscribeTileEvents = window.dashboard.onTileEvent((message: TileEventMessage) => {
      if (message.type === 'policy-blocked') {
        const payload = message.data as { url?: string; reason?: string };
        const blockedUrl = String(payload.url ?? '').trim();
        if (blockedUrl) {
          setStatusMessage(`[tile-policy] Blocked ${payload.reason ?? 'request'}: ${blockedUrl}`);
          setBlockedUrlsByTileId((current) => {
            const existing = current[message.tileId] ?? [];
            if (existing.includes(blockedUrl)) {
              return current;
            }
            return {
              ...current,
              [message.tileId]: [blockedUrl, ...existing].slice(0, 5)
            };
          });
        }
        return;
      }

      setTileStateById((current) => {
        const previous = current[message.tileId] ?? { loading: false };
        if (message.type === 'loading') {
          return {
            ...current,
            [message.tileId]: {
              ...previous,
              loading: Boolean(message.data)
            }
          };
        }

        if (message.type === 'did-navigate') {
          const payload = message.data as { url?: string };
          const navigatedUrl = String(payload.url ?? '').trim();
          if (navigatedUrl) {
            setBlockedUrlsByTileId((currentBlocked) => {
              const existing = currentBlocked[message.tileId] ?? [];
              if (!existing.includes(navigatedUrl)) {
                return currentBlocked;
              }
              const nextList = existing.filter((entry) => entry !== navigatedUrl);
              if (nextList.length === existing.length) {
                return currentBlocked;
              }
              if (nextList.length === 0) {
                const next = { ...currentBlocked };
                delete next[message.tileId];
                return next;
              }
              return {
                ...currentBlocked,
                [message.tileId]: nextList
              };
            });
          }
          return {
            ...current,
            [message.tileId]: {
              ...previous,
              currentUrl: payload.url,
              lastError: undefined
            }
          };
        }

        if (message.type === 'title-updated') {
          const payload = message.data as { title?: string };
          if (payload.title) {
            syncSavedSiteTitleFromTile(message.tileId, payload.title);
          }
          return {
            ...current,
            [message.tileId]: {
              ...previous,
              title: payload.title || previous.title
            }
          };
        }

        if (message.type === 'error') {
          return {
            ...current,
            [message.tileId]: {
              ...previous,
              lastError: String(message.data)
            }
          };
        }

        return current;
      });
    });

    return () => {
      unsubscribeStatus();
      unsubscribeTileEvents();
    };
  }, [syncSavedSiteTitleFromTile]);

  useEffect(() => {
    const unsubscribeShortcutCommand = window.dashboard.onShortcutCommand((message: ShortcutCommandMessage) => {
      executeShortcutCommand(message.commandId);
    });
    const unsubscribeWorkspaceShortcut = window.dashboard.onWorkspaceShortcut((message) => {
      const index = Number(message.index);
      if (!Number.isInteger(index) || index < 1 || index > 9) {
        return;
      }
      executeShortcutCommand(`workspace-switch-${index}` as ShortcutCommandId);
    });

    return () => {
      unsubscribeShortcutCommand();
      unsubscribeWorkspaceShortcut();
    };
  }, [executeShortcutCommand]);

  useEffect(() => {
    const unsubscribeMenuCommand = window.dashboard.onMenuCommand((message: MenuCommandMessage) => {
      if (message.commandId === 'open-shortcuts') {
        openShortcutsDialog();
        return;
      }
      if (message.commandId === 'open-activity-log') {
        openActivityLog();
        return;
      }
      if (message.commandId === 'switch-workspace' && message.workspaceId) {
        if (message.workspaceId !== activeWorkspaceId) {
          void switchWorkspace(message.workspaceId);
        }
        return;
      }
    });

    return () => {
      unsubscribeMenuCommand();
    };
  }, [activeWorkspaceId, openActivityLog, openShortcutsDialog, switchWorkspace]);

  const requestFullBoundsSync = useCallback(() => {
    forceNextFullSync.current = true;
    runSettleSync();
  }, [runSettleSync]);

  const buildTileRuntimeState = useCallback(
    (tile: WorkspaceTile): TileRuntimeState | null => {
      const app = runtimeAppsById.get(tile.appId);
      if (!app) {
        return null;
      }

      const appPermissions = normalizePermissionInput(app.permissions);
      const popupMode = normalizePopupModeInput(app.popupMode);
      const viewMode = normalizeTileViewModeInput(tile.viewMode);
      return {
        tileId: tile.tileId,
        appId: tile.appId,
        url: resolveTileUrl(tile, runtimeAppsById),
        allowedHosts: app.allowedHosts,
        allowedHostsKey: app.allowedHosts.join(','),
        permissions: appPermissions,
        permissionsKey: appPermissions.join(','),
        popupMode,
        viewMode
      };
    },
    [runtimeAppsById]
  );

  useTileRuntimeSync({
    hydrated,
    activeWorkspace,
    runtimeAppsById,
    buildRuntimeState: buildTileRuntimeState,
    onRuntimeChanged: requestFullBoundsSync
  });

  useEffect(() => {
    const scrollContainer = scrollContainerRef.current;
    if (!scrollContainer) {
      return;
    }

    const onViewportResize = () => {
      recalculateRowHeight();
      runSettleSync();
    };

    const onScroll = () => {
      const nextScrollTop = scrollContainer.scrollTop;
      const nextScrollLeft = scrollContainer.scrollLeft;
      const scrollDelta = Math.max(
        Math.abs(nextScrollTop - lastScrollTopRef.current),
        Math.abs(nextScrollLeft - lastScrollLeftRef.current)
      );
      isScrollingRef.current = true;
      lastScrollTopRef.current = nextScrollTop;
      lastScrollLeftRef.current = nextScrollLeft;

      if (scrollDelta >= SCROLL_SURFACE_SUSPEND_DELTA_PX) {
        setScrollSurfaceSuspended(true);
      } else if (!scrollSurfaceSuspendedRef.current && scrollDelta >= SCROLL_SYNC_MIN_DELTA_PX) {
        scheduleBoundsSync();
      }
      if (scrollIdleTimeoutHandle.current !== null) {
        window.clearTimeout(scrollIdleTimeoutHandle.current);
      }

      scrollIdleTimeoutHandle.current = window.setTimeout(() => {
        scrollIdleTimeoutHandle.current = null;
        isScrollingRef.current = false;
        setScrollSurfaceSuspended(false);
        lastScrollTopRef.current = scrollContainer.scrollTop;
        lastScrollLeftRef.current = scrollContainer.scrollLeft;
        forceNextFullSync.current = true;
        runSettleSync();
      }, SCROLL_IDLE_MS);
    };

    scrollContainer.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onViewportResize);

    const resizeObserver = new ResizeObserver(onViewportResize);
    resizeObserver.observe(scrollContainer);
    lastScrollTopRef.current = scrollContainer.scrollTop;
    lastScrollLeftRef.current = scrollContainer.scrollLeft;
    window.requestAnimationFrame(() => {
      recalculateRowHeight();
      forceNextFullSync.current = true;
      runSettleSync();
    });

    return () => {
      scrollContainer.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onViewportResize);
      resizeObserver.disconnect();
      if (scrollIdleTimeoutHandle.current !== null) {
        window.clearTimeout(scrollIdleTimeoutHandle.current);
        scrollIdleTimeoutHandle.current = null;
      }
      setScrollSurfaceSuspended(false);
      isScrollingRef.current = false;
      lastScrollTopRef.current = 0;
      lastScrollLeftRef.current = 0;
    };
  }, [recalculateRowHeight, runSettleSync, scheduleBoundsSync, activeWorkspaceId, activeDrawer, setScrollSurfaceSuspended]);

  useEffect(() => {
    if (!hydrated || !activeWorkspaceId) {
      return;
    }
    forceNextFullSync.current = true;
    runSettleSync();
  }, [hydrated, activeWorkspaceId, rowHeight, runSettleSync]);

  useEffect(() => {
    if (!hydrated) {
      return;
    }

    tileBoundsCache.current.clear();
    forceNextFullSync.current = true;
    runSettleSync();
  }, [hydrated, activeWorkspaceId, activeDrawer, isUtilityPaneCollapsed, runSettleSync]);

  useEffect(() => {
    if (isUtilityPaneCollapsed) {
      return;
    }
    window.requestAnimationFrame(() => {
      if (drawerContentRef.current) {
        drawerContentRef.current.scrollTop = 0;
      }
    });
  }, [activeDrawer, isUtilityPaneCollapsed]);

  const windowTitleBar = isWindowsTitleBar ? (
    <header className="window-titlebar" style={{ height: WINDOW_TITLEBAR_HEIGHT }}>
      <div className="window-titlebar-inner">
        <div className="titlebar-primary-actions">
          <button
            ref={titlebarMenuButtonRef}
            type="button"
            className="titlebar-menu-button"
            onClick={openAppMenu}
            title="Open app menu"
            aria-label="Open app menu"
          >
            {renderUiIcon('menu', 'Open app menu')}
          </button>
          <button
            type="button"
            className={`titlebar-menu-button${activeDrawer === 'workspaces' && !isUtilityPaneCollapsed ? ' active' : ''}`}
            onClick={() => toggleDrawerPanel('workspaces')}
            title={`Manage workspaces (active: ${activeWorkspace?.name ?? 'Loading'})`}
            aria-label={`Manage workspaces (active: ${activeWorkspace?.name ?? 'Loading'})`}
          >
            {renderUiIcon('workspaces', 'Manage workspaces')}
          </button>
          <button
            type="button"
            className={`titlebar-menu-button${isLayoutLocked ? ' active' : ''}`}
            onClick={toggleLayoutLock}
            title={isLayoutLocked ? 'Unlock layout' : 'Lock layout'}
            aria-label={isLayoutLocked ? 'Unlock layout' : 'Lock layout'}
            aria-pressed={isLayoutLocked}
          >
            {renderUiIcon(isLayoutLocked ? 'unlock' : 'lock', isLayoutLocked ? 'Unlock layout' : 'Lock layout')}
          </button>
        </div>

        <div className="titlebar-tabs-area" ref={titlebarTabsRef}>
          <div className="titlebar-tabs" role="tablist" aria-label="Workspaces">
            {workspaceTabLayout.visibleWorkspaces.length > 0 ? (
              workspaceTabLayout.visibleWorkspaces.map((workspace) => {
                const isActive = workspace.id === activeWorkspaceId;
                return (
                  <button
                    key={workspace.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`titlebar-tab${isActive ? ' active' : ''}`}
                    disabled={isSwitchingWorkspace && !isActive}
                    title={workspace.name}
                    onClick={() => {
                      if (!isActive) {
                        void switchWorkspace(workspace.id);
                      }
                    }}
                  >
                    {workspace.name}
                  </button>
                );
              })
            ) : (
              <div className="titlebar-tab-placeholder">Loading workspaces...</div>
            )}
          </div>

          {workspaceTabLayout.overflowWorkspaces.length > 0 ? (
            <button
              ref={workspaceOverflowButtonRef}
              type="button"
              className="titlebar-overflow-button"
              onClick={openWorkspaceOverflowMenu}
              title={`${workspaceTabLayout.overflowWorkspaces.length} more workspaces`}
              aria-label={`${workspaceTabLayout.overflowWorkspaces.length} more workspaces`}
            >
              +{workspaceTabLayout.overflowWorkspaces.length}
            </button>
          ) : null}
        </div>

        <div
          className="window-controls-spacer"
          style={{ width: WINDOW_CONTROLS_SPACER_WIDTH }}
          aria-hidden="true"
        />
      </div>
    </header>
  ) : null;

  if (!hydrated || !activeWorkspace) {
    return (
      <main className={`window-shell${isWindowsTitleBar ? ' custom-titlebar-shell' : ''}`}>
        {windowTitleBar}
        <section className="app-shell loading-shell">
          <section className="loading-card">Loading workspace dashboard...</section>
        </section>
      </main>
    );
  }

  return (
    <main className={`window-shell${isWindowsTitleBar ? ' custom-titlebar-shell' : ''}`}>
      {windowTitleBar}
      <section className={`app-shell${isUtilityPaneCollapsed ? ' utility-collapsed' : ''}`}>
      <aside className="left-sidebar">
        <header className="sidebar-title">Workspace</header>
        <div className="left-sidebar-top">
          <button
            type="button"
            className="sidebar-action"
            onClick={toggleTheme}
            title={activeTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            aria-label={activeTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {renderUiIcon(activeTheme === 'dark' ? 'theme-dark' : 'theme-light', 'Theme')}
          </button>
          {!isWindowsTitleBar ? (
            <button
              type="button"
              className={`sidebar-action${isLayoutLocked ? ' active' : ''}`}
              onClick={toggleLayoutLock}
              title={isLayoutLocked ? 'Unlock layout' : 'Lock layout'}
              aria-label={isLayoutLocked ? 'Unlock layout' : 'Lock layout'}
              aria-pressed={isLayoutLocked}
            >
              {renderUiIcon(isLayoutLocked ? 'unlock' : 'lock', isLayoutLocked ? 'Unlock layout' : 'Lock layout')}
            </button>
          ) : null}
        </div>
        <header className="sidebar-title">Apps</header>
        <div className="app-icon-list">
          {visibleApps.map((app) => {
            const iconKey = `${app.id}:${app.icon}`;
            const resolvedIcon = resolveAppIcon({
              icon: app.icon,
              appId: app.id,
              name: app.name,
              defaultUrl: app.defaultUrl
            });
            const iconCandidates = buildAppIconCandidates(resolvedIcon, app.name);
            const iconCandidateIndex = iconCandidateIndexByKey[iconKey] ?? 0;
            const iconSrc = iconCandidates[iconCandidateIndex] ?? '';
            return (
              <button
                key={app.id}
                type="button"
                className="app-icon-button"
                title={`Add ${app.name} tile`}
                aria-label={`Add ${app.name} tile`}
                onClick={() => addTileForApp(app)}
              >
                {iconSrc ? (
                  <img
                    src={iconSrc}
                    alt={app.name}
                    className="app-icon-image"
                    onError={() =>
                      setIconCandidateIndexByKey((current) => ({
                        ...current,
                        [iconKey]: iconCandidateIndex + 1
                      }))
                    }
                  />
                ) : (
                  <span className="app-icon-fallback">{app.name.charAt(0).toUpperCase()}</span>
                )}
              </button>
            );
          })}
        </div>
        <div className="left-sidebar-actions">
          {SIDEBAR_DRAWER_ACTIONS.map((action) => (
            <button
              key={action.panel}
              type="button"
              className={`sidebar-action${activeDrawer === action.panel ? ' active' : ''}`}
              onClick={() => toggleDrawerPanel(action.panel)}
              title={action.label}
              aria-label={action.label}
            >
              {renderUiIcon(action.iconKey, action.label)}
            </button>
          ))}
          {!isWindowsTitleBar ? (
            <button
              type="button"
              className={`workspace-chip${activeDrawer === 'workspaces' ? ' active' : ''}`}
              onClick={() => toggleDrawerPanel('workspaces')}
              title={`Manage workspaces (active: ${activeWorkspace.name})`}
              aria-label={`Manage workspaces (active: ${activeWorkspace.name})`}
            >
              {renderUiIcon('workspaces', 'Workspaces')}
            </button>
          ) : null}
        </div>
      </aside>

      <section className="center-pane">
        <div className="canvas-scroll" ref={scrollContainerRef}>
          <ManagedGridLayout
            className={`canvas-grid${isLayoutLocked ? ' layout-locked-grid' : ''}`}
            layout={toLayout(activeWorkspace.layout)}
            cols={GRID_COLUMNS}
            rowHeight={rowHeight}
            margin={GRID_MARGIN}
            autoSize
            compactType="vertical"
            draggableHandle=".tile-header"
            isDraggable={!isLayoutLocked}
            isResizable={!isLayoutLocked}
            onLayoutChange={(nextLayout: Layout) => {
              updateActiveWorkspace((workspace) => ({
                ...workspace,
                layout: fromLayout(nextLayout)
              }));
            }}
            onDragStart={() => {
              isInteractingRef.current = true;
            }}
            onResizeStart={() => {
              isInteractingRef.current = true;
            }}
            onDragStop={() => {
              isInteractingRef.current = false;
              runSettleSync();
            }}
            onResizeStop={() => {
              isInteractingRef.current = false;
              runSettleSync();
            }}
          >
            {activeWorkspace.tiles.map((tile) => {
              const app = runtimeAppsById.get(tile.appId);
              if (!app) {
                return null;
              }

              const tileState = tileStateById[tile.tileId] ?? { loading: false };
              const displayTitle = tileState.title || app.name;
              const tileViewMode = normalizeTileViewModeInput(tile.viewMode);
              const showScrollPlaceholder = isScrollSurfaceSuspended && !tileState.loading;

              return (
                <article key={tile.tileId} className="tile-card">
                  <header className="tile-header">
                    <span className="tile-title">{displayTitle}</span>
                    <div className="tile-controls">
                      <button type="button" title="Back" onClick={() => applyTileControl(tile.tileId, 'back')}>
                        B
                      </button>
                      <button type="button" title="Forward" onClick={() => applyTileControl(tile.tileId, 'forward')}>
                        F
                      </button>
                      <button type="button" title="Reload" onClick={() => applyTileControl(tile.tileId, 'reload')}>
                        R
                      </button>
                      <button
                        type="button"
                        title={tileViewMode === 'mobile' ? 'Switch to desktop mode' : 'Switch to mobile mode'}
                        onClick={() =>
                          updateTileViewMode(tile.tileId, tileViewMode === 'mobile' ? 'desktop' : 'mobile')
                        }
                      >
                        {tileViewMode === 'mobile' ? 'M' : 'D'}
                      </button>
                      <button type="button" title="Zoom out" onClick={() => applyTileControl(tile.tileId, 'zoomOut')}>
                        -
                      </button>
                      <button type="button" title="Zoom in" onClick={() => applyTileControl(tile.tileId, 'zoomIn')}>
                        +
                      </button>
                      <button
                        type="button"
                        className="zoom-reset-button"
                        title="Reset zoom"
                        onClick={() => applyTileControl(tile.tileId, 'zoomReset')}
                      >
                        1:1
                      </button>
                      <button
                        type="button"
                        className="zoom-fit-button"
                        title="Fit page to tile width"
                        onClick={() => applyTileControl(tile.tileId, 'zoomFit')}
                      >
                        Fit
                      </button>
                      <button type="button" title="Open in browser" onClick={() => applyTileControl(tile.tileId, 'openExternal')}>
                        O
                      </button>
                      <button type="button" title="Close tile" onClick={() => removeTile(tile.tileId)}>
                        X
                      </button>
                    </div>
                  </header>
                  <div
                    className={`tile-content-slot${tileState.loading ? ' loading' : ''}${showScrollPlaceholder ? ' scroll-suspended' : ''}`}
                    ref={(node) => setTileContentRef(tile.tileId, node)}
                  >
                    {showScrollPlaceholder ? (
                      <div className="tile-scroll-placeholder" aria-hidden="true">
                        <div className="tile-scroll-placeholder-badge">Preview paused</div>
                        <div className="tile-scroll-placeholder-lines">
                          <span className="tile-scroll-placeholder-line tile-scroll-placeholder-line-strong" />
                          <span className="tile-scroll-placeholder-line" />
                          <span className="tile-scroll-placeholder-line tile-scroll-placeholder-line-short" />
                        </div>
                      </div>
                    ) : null}
                    {tileState.lastError ? <div className="tile-error">{tileState.lastError}</div> : null}
                  </div>
                </article>
              );
            })}
          </ManagedGridLayout>
        </div>
      </section>

      <aside className={`control-drawer left-utility${activeDrawer ? ' open' : ''}${isUtilityPaneCollapsed ? ' collapsed' : ''}`}>
        <header className="drawer-header">
          <div className="drawer-title-group">
            <h2>{activeDrawer ? drawerTitle : 'Panel'}</h2>
            {activeDrawer === 'workspaces' ? (
              <span className="drawer-title-meta">{workspaces.length} workspaces</span>
            ) : null}
            {activeDrawer === 'saved-sites' ? (
              <span className="drawer-title-meta">
                {drawerSavedSites.length}/{savedSites.length} launchers
              </span>
            ) : null}
          </div>
        </header>

        {activeDrawer ? (
          <div ref={drawerContentRef} className="drawer-content">
            {activeDrawer === 'workspaces' ? (
              <section className="right-section drawer-panel">
                <header className="drawer-panel-header">
                  <div className="drawer-panel-title-group">
                    <strong className="drawer-panel-title">Switch Workspace</strong>
                    <span className="drawer-panel-meta">Active stays pinned at the top for fast switching.</span>
                  </div>
                  <button
                    type="button"
                    className="workspace-action-btn create-workspace-btn"
                    title="Create workspace"
                    aria-label="Create workspace"
                    onClick={createWorkspaceFromQuickList}
                    disabled={isSwitchingWorkspace}
                  >
                    +
                  </button>
                </header>
                <div className="drawer-panel-body">
                  <div className="workspace-quick-list drawer-workspace-list">
                    {drawerWorkspaces.map((workspace) => {
                      const isActive = workspace.id === activeWorkspaceId;
                      const isEditing = editingWorkspaceId === workspace.id;
                      const isConfirmingDelete = confirmDeleteWorkspaceId === workspace.id;
                      const draftName = workspaceNameDraftById[workspace.id] ?? workspace.name;

                      return (
                        <div key={workspace.id} className={`workspace-row${isActive ? ' active' : ''}`}>
                          {isEditing ? (
                            <input
                              type="text"
                              className="workspace-inline-editor"
                              value={draftName}
                              autoFocus
                              disabled={isSwitchingWorkspace}
                              onChange={(event) => updateWorkspaceNameDraft(workspace.id, event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  commitWorkspaceRename(workspace.id);
                                } else if (event.key === 'Escape') {
                                  event.preventDefault();
                                  cancelWorkspaceRename(workspace.id);
                                }
                              }}
                              onBlur={() => commitWorkspaceRename(workspace.id)}
                            />
                          ) : (
                            <button
                              type="button"
                              className={`workspace-main${isActive ? ' active' : ''}`}
                              disabled={isSwitchingWorkspace}
                              onClick={() => {
                                if (workspace.id !== activeWorkspaceId) {
                                  void switchWorkspace(workspace.id);
                                }
                              }}
                              onDoubleClick={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                startWorkspaceRename(workspace.id);
                              }}
                            >
                              <span className="workspace-name-row">
                                <span className="workspace-name-text">{workspace.name}</span>
                                {isActive ? <span className="workspace-badge">Active</span> : null}
                              </span>
                            </button>
                          )}
                          {isConfirmingDelete ? (
                            <div className="workspace-delete-confirm">
                              <button
                                type="button"
                                className="workspace-action-btn danger-button"
                                onClick={() => finalizeWorkspaceDelete(workspace.id)}
                                disabled={isSwitchingWorkspace}
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                className="workspace-action-btn"
                                onClick={() => setConfirmDeleteWorkspaceId(null)}
                                disabled={isSwitchingWorkspace}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="workspace-actions">
                              <button
                                type="button"
                                className="workspace-action-btn icon-only-btn"
                                title="Rename workspace"
                                aria-label="Rename workspace"
                                onClick={() => startWorkspaceRename(workspace.id)}
                                disabled={isSwitchingWorkspace}
                              >
                                {renderUiIcon('edit', 'Rename workspace', 'ui-icon ui-icon-sm')}
                              </button>
                              <button
                                type="button"
                                className="workspace-action-btn danger-button icon-only-btn"
                                title={
                                  workspaces.length <= 1
                                    ? 'At least one workspace must remain.'
                                    : 'Delete workspace'
                                }
                                aria-label="Delete workspace"
                                onClick={() => requestWorkspaceDelete(workspace.id)}
                                disabled={isSwitchingWorkspace || workspaces.length <= 1}
                              >
                                {renderUiIcon('delete', 'Delete workspace', 'ui-icon ui-icon-sm')}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {isSwitchingWorkspace ? <div className="drawer-inline-note">Switching workspace...</div> : null}
                  <section className="drawer-section">
                    <div className="drawer-section-title">Workspace Tools</div>
                    <label className="workspace-tool-label">
                      Layout Template
                      <select
                        value={activeWorkspace.layoutTemplateId}
                        onChange={(event) => updateWorkspaceTemplate(event.target.value as LayoutTemplateId)}
                      >
                        <option value="focus">Focus</option>
                        <option value="duo">Duo</option>
                        <option value="tri">Tri</option>
                        <option value="quad">Quad</option>
                      </select>
                    </label>
                    <div className="workspace-tool-row">
                      <button type="button" onClick={applyTemplateToWorkspace}>
                        Apply Template
                      </button>
                    </div>
                    <label className="workspace-tool-label">
                      Open Next App
                      <select
                        value={resolvedNextAppId}
                        onChange={(event) => setNextAppId(event.target.value)}
                        disabled={visibleApps.length === 0}
                      >
                        {visibleApps.map((app) => (
                          <option key={app.id} value={app.id}>
                            {app.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="workspace-tool-row">
                      <button type="button" onClick={openNextAppTile} disabled={visibleApps.length === 0}>
                        + Open Next App
                      </button>
                    </div>
                  </section>
                </div>
              </section>
            ) : null}

            {activeDrawer === 'saved-sites' ? (
              <section className="right-section drawer-panel">
                <header className="drawer-panel-header drawer-panel-header-stack">
                  <div className="drawer-panel-title-group">
                    <strong className="drawer-panel-title">Quick Launch</strong>
                    <span className="drawer-panel-meta">Search, add, and open saved sites without keeping them always docked.</span>
                  </div>
                  <div className="saved-sites-toolbar">
                    <input
                      type="search"
                      value={savedSiteSearch}
                      onChange={(event) => setSavedSiteSearch(event.target.value)}
                      placeholder="Search saved sites"
                    />
                    <div className="saved-sites-add">
                      <input
                        type="url"
                        value={newSavedSiteUrl}
                        onChange={(event) => setNewSavedSiteUrl(event.target.value)}
                        placeholder="https://example.com"
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            addSavedSiteFromInput();
                          }
                        }}
                      />
                      <button type="button" onClick={() => addSavedSiteFromInput()}>
                        Add
                      </button>
                    </div>
                  </div>
                </header>
                <div className="saved-sites-list saved-sites-panel-list">
                  {drawerSavedSites.length === 0 ? (
                    <div className="drawer-inline-note">
                      {savedSites.length === 0
                        ? 'No saved sites yet.'
                        : 'No saved sites match the current search.'}
                    </div>
                  ) : (
                    drawerSavedSites.map((site) => {
                      const iconKey = `saved-site:${site.id}:${site.icon}`;
                      const iconInput = resolveSavedSiteIcon({
                        icon: site.icon,
                        url: site.url,
                        title: site.title
                      });
                      const iconCandidates = buildIconCandidates(iconInput);
                      const iconCandidateIndex = iconCandidateIndexByKey[iconKey] ?? 0;
                      const iconSrc = iconCandidates[iconCandidateIndex] ?? '';
                      return (
                        <div key={site.id} className="saved-site-row">
                          <button
                            type="button"
                            className="saved-site-main"
                            title={site.url}
                            onClick={() => openSavedSite(site)}
                          >
                            {iconSrc ? (
                              <img
                                src={iconSrc}
                                alt={site.title}
                                className="saved-site-icon"
                                onError={() =>
                                  setIconCandidateIndexByKey((current) => ({
                                    ...current,
                                    [iconKey]: iconCandidateIndex + 1
                                  }))
                                }
                              />
                            ) : (
                              <span className="saved-site-icon-fallback">
                                {site.title.charAt(0).toUpperCase() || 'S'}
                              </span>
                            )}
                            <span className="saved-site-text">
                              <span className="saved-site-title">{site.title}</span>
                              <span className="saved-site-url">{site.url}</span>
                            </span>
                          </button>
                          <div className="saved-site-actions">
                            <button
                              type="button"
                              className="danger-button icon-only-btn"
                              title="Remove saved site"
                              aria-label="Remove saved site"
                              onClick={() => removeSavedSite(site.id)}
                            >
                              {renderUiIcon('delete', 'Remove saved site', 'ui-icon ui-icon-sm')}
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            ) : null}

            {activeDrawer === 'tiles' ? (
              <section className="right-section">
                <div className="tile-list">
                  {activeWorkspace.tiles.map((tile) => {
                    const app = runtimeAppsById.get(tile.appId);
                    if (!app) {
                      return null;
                    }

                    return (
                      <article key={tile.tileId} className="tile-list-item">
                        <div className="tile-list-title">{app.name}</div>
                        <label>
                          URL Override
                          <input
                            key={`${tile.tileId}:${tile.urlOverride ?? ''}`}
                            type="url"
                            defaultValue={tile.urlOverride ?? ''}
                            placeholder={app.defaultUrl}
                            onBlur={(event) => {
                              updateTileUrlOverride(tile.tileId, event.target.value);
                            }}
                          />
                        </label>
                        <label>
                          Display Mode
                          <select
                            value={normalizeTileViewModeInput(tile.viewMode)}
                            onChange={(event) =>
                              updateTileViewMode(
                                tile.tileId,
                                normalizeTileViewModeInput(event.target.value)
                              )
                            }
                          >
                            {TILE_VIEW_MODE_OPTIONS.map((mode) => (
                              <option key={mode} value={mode}>
                                {mode === 'mobile' ? 'Mobile' : 'Desktop'}
                              </option>
                            ))}
                          </select>
                        </label>
                        {(blockedUrlsByTileId[tile.tileId] ?? []).length > 0 ? (
                          <div className="tile-blocked-list">
                            {(blockedUrlsByTileId[tile.tileId] ?? []).map((blockedUrl) => (
                              <div key={`${tile.tileId}:${blockedUrl}`} className="tile-blocked-row">
                                <span title={blockedUrl}>{blockedUrl}</span>
                                <button
                                  type="button"
                                  onClick={() => allowBlockedUrlAndRetry(tile.tileId, blockedUrl)}
                                >
                                  Allow + Retry
                                </button>
                              </div>
                            ))}
                          </div>
                        ) : null}
                        <div className="tile-row-actions">
                          <button type="button" onClick={() => removeTile(tile.tileId)}>
                            Remove
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {activeDrawer === 'apps' ? (
              <section className="right-section">
                <div className="app-catalog-form">
                  <strong>Add App</strong>
                  <label>
                    Name
                    <input
                      type="text"
                      value={newAppName}
                      onChange={(event) => setNewAppName(event.target.value)}
                      placeholder="Simplenote"
                    />
                  </label>
                  <label>
                    Default URL
                    <input
                      type="url"
                      value={newAppDefaultUrl}
                      onChange={(event) => setNewAppDefaultUrl(event.target.value)}
                      placeholder="https://app.simplenote.com/"
                    />
                  </label>
                  <label>
                    Icon URL, Path, or Name
                    <input
                      type="text"
                      value={newAppIcon}
                      onChange={(event) => setNewAppIcon(event.target.value)}
                      placeholder="simplenote or ./icons/simplenote.svg"
                    />
                  </label>
                  <div className="icon-picker-row">
                    <button type="button" onClick={() => void pickIconForNewApp()}>
                      Choose Image...
                    </button>
                  </div>
                  <label>
                    Extra Hosts (comma-separated)
                    <input
                      type="text"
                      value={newAppExtraHosts}
                      onChange={(event) => setNewAppExtraHosts(event.target.value)}
                      placeholder="simplenote.com"
                    />
                  </label>
                  <label>
                    Allowed Permissions (comma-separated)
                    <input
                      type="text"
                      value={newAppPermissions}
                      onChange={(event) => setNewAppPermissions(event.target.value)}
                      placeholder={APP_PERMISSION_OPTIONS.join(', ')}
                    />
                  </label>
                  <label>
                    Popup Mode
                    <select
                      value={newAppPopupMode}
                      onChange={(event) => setNewAppPopupMode(event.target.value as AppPopupMode)}
                    >
                      <option value="same-tile">Same Tile</option>
                      <option value="external">External Browser</option>
                      <option value="deny">Deny</option>
                    </select>
                  </label>
                  <div className="app-editor-actions">
                    <button type="button" onClick={addCatalogApp}>
                      + Add App
                    </button>
                  </div>
                </div>
                <div className="app-catalog-list">
                  {visibleApps.map((app) => {
                    const draft = appDraftsById[app.id] ?? {
                      name: app.name,
                      defaultUrl: app.defaultUrl,
                      icon: app.icon,
                      extraHosts: getExtraHostsInput(app),
                      permissions: permissionListToInput(normalizePermissionInput(app.permissions)),
                      popupMode: normalizePopupModeInput(app.popupMode)
                    };

                    return (
                      <article key={app.id} className="app-editor-item">
                        <div className="app-editor-title">{app.name}</div>
                        <label>
                          Name
                          <input
                            type="text"
                            value={draft.name}
                            onChange={(event) => updateAppDraftField(app.id, 'name', event.target.value)}
                          />
                        </label>
                        <label>
                          Default URL
                          <input
                            type="url"
                            value={draft.defaultUrl}
                            onChange={(event) => updateAppDraftField(app.id, 'defaultUrl', event.target.value)}
                          />
                        </label>
                        <label>
                    Icon URL, Path, or Name
                          <input
                            type="text"
                            value={draft.icon}
                            onChange={(event) => updateAppDraftField(app.id, 'icon', event.target.value)}
                          />
                        </label>
                        <div className="icon-picker-row">
                          <button type="button" onClick={() => void pickIconForAppDraft(app.id)}>
                            Choose Image...
                          </button>
                        </div>
                        <label>
                          Extra Hosts (comma-separated)
                          <input
                            type="text"
                            value={draft.extraHosts}
                            onChange={(event) => updateAppDraftField(app.id, 'extraHosts', event.target.value)}
                          />
                        </label>
                        <label>
                          Allowed Permissions (comma-separated)
                          <input
                            type="text"
                            value={draft.permissions}
                            onChange={(event) => updateAppDraftField(app.id, 'permissions', event.target.value)}
                          />
                        </label>
                        <label>
                          Popup Mode
                          <select
                            value={draft.popupMode}
                            onChange={(event) => updateAppDraftField(app.id, 'popupMode', event.target.value)}
                          >
                            <option value="same-tile">Same Tile</option>
                            <option value="external">External Browser</option>
                            <option value="deny">Deny</option>
                          </select>
                        </label>
                        <div className="app-editor-actions">
                          <button type="button" onClick={() => saveCatalogApp(app.id)}>
                            Save
                          </button>
                          <button
                            type="button"
                            className="danger-button"
                            onClick={() => removeCatalogApp(app.id)}
                          >
                            Remove
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {activeDrawer === 'extensions' ? (
              <section className="right-section">
                <div className="extension-block">
                  <div className="extension-header">
                    <strong>Extensions</strong>
                    <button type="button" onClick={() => void loadExtension()}>
                      Load unpacked...
                    </button>
                  </div>
                  <div className="workspace-tool-row">
                    <button type="button" onClick={() => void clearSessionCache()}>
                      Clear Session Cache
                    </button>
                  </div>
                  {(settings.extensionPaths ?? []).map((entry) => (
                    <div key={entry} className="extension-row">
                      <span>{entry}</span>
                      <button type="button" onClick={() => void removeExtension(entry)}>
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        ) : (
          <div className="panel-note">Choose a rail mode to manage workspaces, saved sites, apps, tiles, or extensions.</div>
        )}
      </aside>

      {isShortcutsDialogOpen ? (
        <div className="overlay-backdrop" onClick={closeShortcutsDialog}>
          <section
            className="overlay-panel shortcuts-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-dialog-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="overlay-header">
              <div className="overlay-title-group">
                <h2 id="shortcuts-dialog-title">Shortcuts</h2>
                <p>Edit bindings here, then save when everything looks right.</p>
              </div>
              <button type="button" className="overlay-close" onClick={closeShortcutsDialog}>
                Close
              </button>
            </header>
            <div className="overlay-body shortcut-dialog-grid">
              {SHORTCUT_COMMANDS.map((commandId) => (
                <label key={commandId} className="shortcut-field">
                  <span className="shortcut-field-label">{SHORTCUT_LABELS[commandId]}</span>
                  <input
                    type="text"
                    value={shortcutDrafts[commandId]}
                    placeholder={defaultShortcutDrafts[commandId]}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      setShortcutDrafts((current) => ({
                        ...current,
                        [commandId]: nextValue
                      }));
                      if (shortcutDialogError) {
                        setShortcutDialogError('');
                      }
                    }}
                  />
                </label>
              ))}
            </div>
            <div className={`overlay-note${shortcutDialogError ? ' error' : ''}`}>
              {shortcutDialogError || 'Use bindings like Mod+1, Mod+Shift+6, or Mod+K.'}
            </div>
            <footer className="overlay-footer">
              <button type="button" onClick={resetShortcutDrafts}>
                Reset Defaults
              </button>
              <div className="overlay-footer-spacer" />
              <button type="button" onClick={closeShortcutsDialog}>
                Close
              </button>
              <button type="button" onClick={saveShortcutDrafts}>
                Save
              </button>
            </footer>
          </section>
        </div>
      ) : null}

      {isActivityLogOpen ? (
        <div className="overlay-backdrop" onClick={closeActivityLog}>
          <section
            className="overlay-panel activity-log-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="activity-log-dialog-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="overlay-header">
              <div className="overlay-title-group">
                <h2 id="activity-log-dialog-title">Activity Log</h2>
                <p>Recent status, policy, and system messages live here instead of the rail.</p>
              </div>
              <button type="button" className="overlay-close" onClick={closeActivityLog}>
                Close
              </button>
            </header>
            <div className="overlay-body activity-log-list">
              {activityLogEntries.length === 0 ? (
                <div className="overlay-empty">No activity yet.</div>
              ) : (
                activityLogEntries.map((entry) => (
                  <article key={entry.id} className="activity-log-item">
                    <div className="activity-log-meta">
                      <span>{formatActivityLogTime(entry.createdAt)}</span>
                    </div>
                    <p>{entry.message}</p>
                  </article>
                ))
              )}
            </div>
            <footer className="overlay-footer">
              <button type="button" onClick={clearActivityLog} disabled={activityLogEntries.length === 0}>
                Clear
              </button>
              <div className="overlay-footer-spacer" />
              <button type="button" onClick={closeActivityLog}>
                Close
              </button>
            </footer>
          </section>
        </div>
      ) : null}
      </section>
    </main>
  );
}
