import Store from 'electron-store';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as electronMain from 'electron/main';
import { createDefaultState } from './default-data';
import { normalizeHttpUrl, uniqueHosts } from './security';
import { createBuiltinAppCatalog } from '../shared/default-app-catalog';
import { resolveAppIcon, resolveSavedSiteIcon } from '../shared/icon-resolver';
import { normalizeShortcutBindings } from '../shared/shortcuts';
import type {
  AppCatalogEntry,
  AppPermission,
  AppPopupMode,
  AppSettings,
  AppTheme,
  LayoutTemplateId,
  PersistedState,
  SavedSiteEntry,
  TileViewMode,
  WindowBehaviorSettings,
  WorkspaceLoadPayload,
  WorkspaceLoadResult,
  WorkspaceSavePayload
} from '../shared/types';

function cloneState<T>(value: T): T {
  return structuredClone(value);
}

const TEMPLATE_IDS: LayoutTemplateId[] = ['focus', 'duo', 'tri', 'quad'];
const APP_POPUP_MODES: AppPopupMode[] = ['same-tile', 'external', 'deny'];
const APP_THEMES: AppTheme[] = ['dark', 'light-vivaldi'];
const TILE_VIEW_MODES: TileViewMode[] = ['desktop', 'mobile'];
const APP_PERMISSIONS: AppPermission[] = [
  'clipboard-read',
  'clipboard-sanitized-write',
  'deprecated-sync-clipboard-read',
  'display-capture',
  'fullscreen',
  'geolocation',
  'idle-detection',
  'media',
  'mediaKeySystem',
  'midi',
  'midiSysex',
  'notifications',
  'pointerLock',
  'keyboardLock',
  'openExternal',
  'speaker-selection',
  'storage-access',
  'top-level-storage-access',
  'window-management',
  'fileSystem'
];
const DEFAULT_APP_PERMISSIONS: AppPermission[] = ['clipboard-read', 'clipboard-sanitized-write'];
const SAVED_SITE_DEFAULT_POPUP_MODE: AppPopupMode = 'same-tile';
const SAVED_SITE_DEFAULT_PERMISSIONS: AppPermission[] = [...DEFAULT_APP_PERMISSIONS];
const SAVED_SITE_APP_ID_PREFIX = 'saved-site-app-';
const LEGACY_APP_ID_MAP: Record<string, string> = {
  'svc-gmail': 'app-gmail',
  'svc-calendar': 'app-calendar',
  'svc-tasks': 'app-tasks',
  'svc-notes': 'app-notes'
};

function stripUtf8BomFromStoreFile(storeName: string): void {
  const filePath = path.join(electronMain.app.getPath('userData'), `${storeName}.json`);
  if (!fs.existsSync(filePath)) {
    return;
  }

  const buffer = fs.readFileSync(filePath);
  const hasUtf8Bom =
    buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
  if (!hasUtf8Bom) {
    return;
  }

  fs.writeFileSync(filePath, buffer.subarray(3));
}

function normalizeAppPermissions(rawPermissions: unknown): AppPermission[] {
  const values = Array.isArray(rawPermissions) ? rawPermissions : [];
  const allowed = new Set<AppPermission>(APP_PERMISSIONS);
  const normalized: AppPermission[] = [];
  const seen = new Set<AppPermission>();
  for (const value of values) {
    const permission = String(value) as AppPermission;
    if (!allowed.has(permission) || seen.has(permission)) {
      continue;
    }
    normalized.push(permission);
    seen.add(permission);
  }
  return normalized.length > 0 ? normalized : [...DEFAULT_APP_PERMISSIONS];
}

function normalizePopupMode(rawMode: unknown): AppPopupMode {
  const candidate = String(rawMode ?? '').trim() as AppPopupMode;
  return APP_POPUP_MODES.includes(candidate) ? candidate : 'same-tile';
}

function normalizeTheme(rawTheme: unknown): AppTheme {
  const candidate = String(rawTheme ?? '').trim() as AppTheme;
  return APP_THEMES.includes(candidate) ? candidate : 'dark';
}

function normalizeTileViewMode(rawMode: unknown): TileViewMode {
  const candidate = String(rawMode ?? '').trim() as TileViewMode;
  return TILE_VIEW_MODES.includes(candidate) ? candidate : 'desktop';
}

function normalizeWindowBehaviorSettings(rawWindowBehavior: unknown): WindowBehaviorSettings {
  const source =
    rawWindowBehavior && typeof rawWindowBehavior === 'object'
      ? (rawWindowBehavior as Record<string, unknown>)
      : {};
  const liveSyncFpsNumber = Number(source.liveSyncFps);
  const boundsDiffPxNumber = Number(source.boundsDiffPx);

  return {
    mode: 'hybrid',
    resizeRule: 'proportional',
    liveSyncFps: Number.isFinite(liveSyncFpsNumber)
      ? Math.max(10, Math.min(60, Math.round(liveSyncFpsNumber)))
      : 30,
    boundsDiffPx: Number.isFinite(boundsDiffPxNumber)
      ? Math.max(0, Math.min(12, Math.round(boundsDiffPxNumber)))
      : 2,
    layoutLocked: source.layoutLocked === true
  };
}

function normalizeAppCatalog(rawCatalog: unknown): AppCatalogEntry[] {
  if (!Array.isArray(rawCatalog)) {
    return createBuiltinAppCatalog();
  }

  const catalogSource = rawCatalog;
  if (catalogSource.length === 0) {
    return [];
  }
  const normalized: AppCatalogEntry[] = [];
  const seenIds = new Set<string>();

  for (const entry of catalogSource) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }

    const item = entry as Record<string, unknown>;
    const id = String(item.id ?? '').trim();
    const name = String(item.name ?? '').trim();
    const iconInput = typeof item.icon === 'string' ? item.icon : '';
    const defaultUrl = normalizeHttpUrl(String(item.defaultUrl ?? ''));
    if (!id || !name || !defaultUrl || seenIds.has(id)) {
      continue;
    }

    const defaultHost = new URL(defaultUrl).hostname.toLowerCase();
    const rawHosts = Array.isArray(item.allowedHosts)
      ? item.allowedHosts.map((host) => String(host))
      : [];
    const allowedHosts = uniqueHosts([defaultHost, ...rawHosts]);

    normalized.push({
      id,
      name,
      icon: resolveAppIcon({
        icon: iconInput,
        appId: id,
        name,
        defaultUrl
      }),
      defaultUrl,
      allowedHosts,
      permissions: normalizeAppPermissions(item.permissions),
      popupMode: normalizePopupMode(item.popupMode)
    });
    seenIds.add(id);
  }

  if (normalized.length > 0) {
    return normalized;
  }

  return createBuiltinAppCatalog();
}

function getSavedSiteAppIdForUrl(url: string): string {
  const hash = createHash('sha1').update(url).digest('hex').slice(0, 16);
  return `${SAVED_SITE_APP_ID_PREFIX}${hash}`;
}

function getSavedSiteFallbackTitle(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

function normalizeSavedSites(rawSavedSites: unknown): SavedSiteEntry[] {
  if (!Array.isArray(rawSavedSites)) {
    return [];
  }

  const normalized: SavedSiteEntry[] = [];
  const seenUrls = new Set<string>();
  const now = new Date().toISOString();

  for (const entry of rawSavedSites) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }

    const item = entry as Record<string, unknown>;
    const normalizedUrl = normalizeHttpUrl(String(item.url ?? ''));
    if (!normalizedUrl || seenUrls.has(normalizedUrl)) {
      continue;
    }

    const title = String(item.title ?? '').trim() || getSavedSiteFallbackTitle(normalizedUrl);
    const icon = resolveSavedSiteIcon({
      icon: String(item.icon ?? ''),
      url: normalizedUrl,
      title
    });
    const createdAt = String(item.createdAt ?? '').trim() || now;
    const updatedAt = String(item.updatedAt ?? '').trim() || createdAt;
    const id = String(item.id ?? '').trim() || `saved-site-${createHash('md5').update(normalizedUrl).digest('hex').slice(0, 12)}`;
    const appId = String(item.appId ?? '').trim() || getSavedSiteAppIdForUrl(normalizedUrl);

    normalized.push({
      id,
      url: normalizedUrl,
      appId,
      title,
      icon,
      createdAt,
      updatedAt
    });
    seenUrls.add(normalizedUrl);
  }

  return normalized;
}

function buildSavedSiteManagedApp(site: SavedSiteEntry): AppCatalogEntry {
  const host = new URL(site.url).hostname.toLowerCase();
  const isXHost =
    host === 'x.com' ||
    host.endsWith('.x.com') ||
    host === 'twitter.com' ||
    host.endsWith('.twitter.com');
  const allowlistSeeds = isXHost
    ? [
        host,
        'x.com',
        'twitter.com',
        't.co',
        'twimg.com',
        'google.com',
        'googleapis.com',
        'gstatic.com',
        'googleusercontent.com',
        'recaptcha.net'
      ]
    : [host];
  const permissions = isXHost
    ? normalizeAppPermissions([
        ...SAVED_SITE_DEFAULT_PERMISSIONS,
        'storage-access',
        'top-level-storage-access'
      ])
    : [...SAVED_SITE_DEFAULT_PERMISSIONS];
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
    allowedHosts: uniqueHosts(allowlistSeeds),
    permissions,
    popupMode: SAVED_SITE_DEFAULT_POPUP_MODE
  };
}

function upsertSavedSiteManagedApps(
  appCatalog: AppCatalogEntry[],
  savedSites: SavedSiteEntry[]
): AppCatalogEntry[] {
  if (savedSites.length === 0) {
    return appCatalog;
  }

  const sitesByAppId = new Map(savedSites.map((site) => [site.appId, site]));
  const nextCatalog: AppCatalogEntry[] = appCatalog.map((entry) => {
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

export class WorkspaceStore {
  private readonly store: Store<PersistedState>;

  constructor() {
    stripUtf8BomFromStoreFile('workspace-dashboard');
    this.store = new Store<PersistedState>({
      name: 'workspace-dashboard',
      defaults: createDefaultState()
    });
    this.repairIfNeeded();
  }

  getState(): PersistedState {
    return cloneState(this.store.store);
  }

  loadWorkspace(payload: WorkspaceLoadPayload): WorkspaceLoadResult {
    const state = this.getState();
    const requestedId = payload.workspaceId ?? state.lastWorkspaceId;
    const activeWorkspace = state.workspaces.find((workspace) => workspace.id === requestedId) ?? state.workspaces[0];
    if (!activeWorkspace) {
      const fallback = createDefaultState();
      this.store.set(fallback);
      return {
        workspaces: cloneState(fallback.workspaces),
        settings: cloneState(fallback.settings),
        activeWorkspaceId: fallback.lastWorkspaceId
      };
    }

    if (state.lastWorkspaceId !== activeWorkspace.id) {
      this.store.set('lastWorkspaceId', activeWorkspace.id);
    }

    return {
      workspaces: cloneState(state.workspaces),
      settings: cloneState(state.settings),
      activeWorkspaceId: activeWorkspace.id
    };
  }

  saveWorkspace(payload: WorkspaceSavePayload): void {
    const activeWorkspace = payload.workspaces.find((workspace) => workspace.id === payload.activeWorkspaceId);
    const safeActiveWorkspaceId = activeWorkspace ? payload.activeWorkspaceId : payload.workspaces[0]?.id;
    const normalizedSavedSites = normalizeSavedSites(payload.settings.savedSites);
    const normalizedCatalog = upsertSavedSiteManagedApps(
      normalizeAppCatalog(payload.settings.appCatalog),
      normalizedSavedSites
    );
    const normalizedTheme = normalizeTheme(payload.settings.theme);
    const normalizedShortcuts = normalizeShortcutBindings(payload.settings.shortcuts);

    const nextState: PersistedState = {
      workspaces: cloneState(payload.workspaces),
      settings: {
        ...cloneState(payload.settings),
        appCatalog: normalizedCatalog,
        savedSites: normalizedSavedSites,
        theme: normalizedTheme,
        shortcuts: normalizedShortcuts,
        windowBehavior: normalizeWindowBehaviorSettings(payload.settings.windowBehavior)
      },
      lastWorkspaceId: safeActiveWorkspaceId ?? createDefaultState().lastWorkspaceId
    };

    if (nextState.workspaces.length === 0) {
      this.store.set(createDefaultState());
      return;
    }

    this.store.set(nextState);
  }

  updateSettings(settings: AppSettings): void {
    const normalizedSavedSites = normalizeSavedSites(settings.savedSites);
    const normalizedCatalog = upsertSavedSiteManagedApps(
      normalizeAppCatalog(settings.appCatalog),
      normalizedSavedSites
    );
    const normalizedTheme = normalizeTheme(settings.theme);
    const normalizedShortcuts = normalizeShortcutBindings(settings.shortcuts);
    this.store.set('settings', {
      ...cloneState(settings),
      appCatalog: normalizedCatalog,
      savedSites: normalizedSavedSites,
      theme: normalizedTheme,
      shortcuts: normalizedShortcuts,
      windowBehavior: normalizeWindowBehaviorSettings(settings.windowBehavior)
    });
  }

  private repairIfNeeded(): void {
    const state = this.store.store as unknown as Record<string, unknown>;
    if (
      !Array.isArray(state.workspaces) ||
      !state.settings ||
      typeof state.settings !== 'object'
    ) {
      this.store.set(createDefaultState());
      return;
    }

    const workspaces: PersistedState['workspaces'] = [];
    for (const workspace of state.workspaces as Array<Record<string, unknown>>) {
      const id = String(workspace.id ?? '').trim();
      const name = String(workspace.name ?? '').trim();
      if (!id || !name) {
        continue;
      }

      const layout: PersistedState['workspaces'][number]['layout'] = [];
      const layoutSource = Array.isArray(workspace.layout) ? workspace.layout : [];
      for (const item of layoutSource) {
        if (!item || typeof item !== 'object') {
          continue;
        }
        const layoutItem = item as Record<string, unknown>;
        const i = String(layoutItem.i ?? '').trim();
        const x = Number(layoutItem.x);
        const y = Number(layoutItem.y);
        const w = Number(layoutItem.w);
        const h = Number(layoutItem.h);
        if (!i || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
          continue;
        }

        layout.push({
          i,
          x,
          y,
          w,
          h,
          minW: Number.isFinite(Number(layoutItem.minW)) ? Number(layoutItem.minW) : undefined,
          minH: Number.isFinite(Number(layoutItem.minH)) ? Number(layoutItem.minH) : undefined
        });
      }

      const tiles: PersistedState['workspaces'][number]['tiles'] = [];
      const tilesSource = Array.isArray(workspace.tiles) ? workspace.tiles : [];
      for (const tile of tilesSource) {
        if (!tile || typeof tile !== 'object') {
          continue;
        }
        const tileEntry = tile as Record<string, unknown>;
        const tileId = String(tileEntry.tileId ?? '').trim();
        const rawAppId = String(tileEntry.appId ?? tileEntry.serviceId ?? '').trim();
        const appId = LEGACY_APP_ID_MAP[rawAppId] ?? rawAppId;
        const urlOverrideRaw = typeof tileEntry.urlOverride === 'string' ? tileEntry.urlOverride.trim() : '';
        if (!tileId || !appId) {
          continue;
        }

        tiles.push({
          tileId,
          appId,
          urlOverride: urlOverrideRaw || undefined,
          viewMode: normalizeTileViewMode(tileEntry.viewMode)
        });
      }

      const rawTemplate = String(workspace.layoutTemplateId ?? '').trim() as LayoutTemplateId;
      const layoutTemplateId: LayoutTemplateId = TEMPLATE_IDS.includes(rawTemplate)
        ? rawTemplate
        : tiles.length <= 1
          ? 'focus'
          : 'duo';

      workspaces.push({
        id,
        name,
        layoutTemplateId,
        layout,
        tiles
      });
    }

    if (workspaces.length === 0) {
      this.store.set(createDefaultState());
      return;
    }

    const settings = state.settings as Record<string, unknown>;
    const savedSites = normalizeSavedSites(settings.savedSites);
    const appCatalog = upsertSavedSiteManagedApps(normalizeAppCatalog(settings.appCatalog), savedSites);
    const allowlistDefaults = Array.isArray(settings.allowlistDefaults)
      ? settings.allowlistDefaults.map((item) => String(item).trim()).filter(Boolean)
      : [];
    const extensionPathsRaw = settings.extensionPaths;
    const legacyExtensionPaths =
      extensionPathsRaw && typeof extensionPathsRaw === 'object'
        ? (extensionPathsRaw as Record<string, unknown>)
        : null;
    const legacyWorkPaths = Array.isArray(legacyExtensionPaths?.work)
      ? legacyExtensionPaths.work
      : [];
    const legacyPersonalPaths = Array.isArray(legacyExtensionPaths?.personal)
      ? legacyExtensionPaths.personal
      : [];
    const extensionPathsSource = Array.isArray(extensionPathsRaw)
      ? extensionPathsRaw
      : [...legacyWorkPaths, ...legacyPersonalPaths];
    const extensionPaths = [...new Set(extensionPathsSource.map((item) => String(item).trim()).filter(Boolean))];
    const theme = normalizeTheme(settings.theme);
    const shortcuts = normalizeShortcutBindings(
      settings.shortcuts && typeof settings.shortcuts === 'object'
        ? (settings.shortcuts as Record<string, string>)
        : undefined
    );

    const windowBehavior = normalizeWindowBehaviorSettings(settings.windowBehavior);

    const lastWorkspaceIdRaw = String(state.lastWorkspaceId ?? '').trim();
    const lastWorkspaceId = workspaces.some((workspace) => workspace.id === lastWorkspaceIdRaw)
      ? lastWorkspaceIdRaw
      : workspaces[0].id;

    const normalizedState: PersistedState = {
      workspaces,
      settings: {
        appCatalog,
        savedSites,
        allowlistDefaults,
        extensionPaths,
        theme,
        shortcuts,
        windowBehavior
      },
      lastWorkspaceId
    };

    if (!workspaces.some((workspace) => workspace.id === lastWorkspaceIdRaw)) {
      this.store.set('lastWorkspaceId', lastWorkspaceId);
    }
    this.store.set(normalizedState);
  }
}
