import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultState } from '../default-data';

let mockInitialState: Record<string, unknown> | undefined;

class MockElectronStore<T extends Record<string, unknown>> {
  store: T;

  constructor(options: { defaults: T }) {
    this.store = structuredClone((mockInitialState as T | undefined) ?? options.defaults);
  }

  set(pathOrState: string | T, value?: unknown): void {
    if (typeof pathOrState !== 'string') {
      this.store = structuredClone(pathOrState);
      return;
    }

    const next = structuredClone(this.store) as Record<string, unknown>;
    next[pathOrState] = structuredClone(value);
    this.store = next as T;
  }
}

vi.mock('electron-store', () => ({
  default: MockElectronStore
}));

vi.mock('electron/main', () => ({
  app: {
    getPath: () => process.cwd()
  }
}));

describe('WorkspaceStore', () => {
  beforeEach(() => {
    mockInitialState = undefined;
  });

  it('maps legacy service IDs during repair', async () => {
    mockInitialState = {
      workspaces: [
        {
          id: 'ws-legacy',
          name: 'Legacy',
          layoutTemplateId: 'focus',
          layout: [{ i: 'tile-legacy', x: 0, y: 0, w: 12, h: 8 }],
          tiles: [{ tileId: 'tile-legacy', appId: 'svc-gmail' }]
        }
      ],
      settings: {
        appCatalog: [],
        savedSites: [],
        allowlistDefaults: [],
        extensionPaths: [],
        theme: 'dark',
        shortcuts: {},
        windowBehavior: {
          mode: 'hybrid',
          resizeRule: 'proportional',
          liveSyncFps: 30,
          boundsDiffPx: 2,
          layoutLocked: false
        }
      },
      lastWorkspaceId: 'ws-legacy'
    };

    const { WorkspaceStore } = await import('../store');
    const store = new WorkspaceStore();
    const state = store.getState();

    expect(state.workspaces[0]?.tiles[0]?.appId).toBe('app-gmail');
  });

  it('backfills missing or broken icon references during repair', async () => {
    const now = new Date().toISOString();
    mockInitialState = {
      workspaces: [
        {
          id: 'ws-icons',
          name: 'Icons',
          layoutTemplateId: 'focus',
          layout: [],
          tiles: []
        }
      ],
      settings: {
        appCatalog: [
          {
            id: 'app-gmail',
            name: 'Gmail',
            icon: 'C:\\temp\\gmail.png',
            defaultUrl: 'https://mail.google.com/mail/u/0/',
            allowedHosts: ['mail.google.com'],
            permissions: ['clipboard-read'],
            popupMode: 'same-tile'
          }
        ],
        savedSites: [
          {
            id: 'saved-x',
            url: 'https://x.com/openai',
            appId: 'saved-site-app-x',
            title: 'OpenAI on X',
            icon: 'C:\\temp\\x.png',
            createdAt: now,
            updatedAt: now
          }
        ],
        allowlistDefaults: [],
        extensionPaths: [],
        theme: 'dark',
        shortcuts: {},
        windowBehavior: {
          mode: 'hybrid',
          resizeRule: 'proportional',
          liveSyncFps: 30,
          boundsDiffPx: 2,
          layoutLocked: false
        }
      },
      lastWorkspaceId: 'ws-icons'
    };

    const { WorkspaceStore } = await import('../store');
    const store = new WorkspaceStore();
    const state = store.getState();

    const gmail = state.settings.appCatalog.find((entry) => entry.id === 'app-gmail');
    const savedSite = state.settings.savedSites.find((entry) => entry.id === 'saved-x');
    const managedSavedSiteApp = state.settings.appCatalog.find((entry) => entry.id === 'saved-site-app-x');

    expect(gmail?.icon).toBe('./icons/gmail.svg');
    expect(savedSite?.icon).toBe('./icons/twitter.png');
    expect(managedSavedSiteApp?.icon).toBe('./icons/twitter.png');
  });

  it('keeps valid custom icons unchanged while normalizing', async () => {
    const { WorkspaceStore } = await import('../store');
    const store = new WorkspaceStore();
    const baseline = createDefaultState();
    const now = new Date().toISOString();
    const customAppIcon = 'dashboard-icon://custom/mail.svg';
    const customSiteIcon = 'dashboard-icon://custom/site.svg';

    store.saveWorkspace({
      workspaces: baseline.workspaces,
      activeWorkspaceId: baseline.lastWorkspaceId,
      settings: {
        ...baseline.settings,
        appCatalog: baseline.settings.appCatalog.map((entry) =>
          entry.id === 'app-gmail' ? { ...entry, icon: customAppIcon } : entry
        ),
        savedSites: [
          {
            id: 'saved-custom',
            url: 'https://example.com',
            appId: 'saved-site-app-custom',
            title: 'Example',
            icon: customSiteIcon,
            createdAt: now,
            updatedAt: now
          }
        ]
      }
    });

    const state = store.getState();
    const gmail = state.settings.appCatalog.find((entry) => entry.id === 'app-gmail');
    const savedSite = state.settings.savedSites.find((entry) => entry.id === 'saved-custom');
    const managedSavedSiteApp = state.settings.appCatalog.find(
      (entry) => entry.id === 'saved-site-app-custom'
    );

    expect(gmail?.icon).toBe(customAppIcon);
    expect(savedSite?.icon).toBe(customSiteIcon);
    expect(managedSavedSiteApp?.icon).toBe(customSiteIcon);
  });

  it('normalizes and persists layout lock behavior', async () => {
    mockInitialState = {
      workspaces: [
        {
          id: 'ws-layout-lock',
          name: 'Layout Lock',
          layoutTemplateId: 'focus',
          layout: [],
          tiles: []
        }
      ],
      settings: {
        appCatalog: [],
        savedSites: [],
        allowlistDefaults: [],
        extensionPaths: [],
        theme: 'dark',
        shortcuts: {},
        windowBehavior: {
          mode: 'hybrid',
          resizeRule: 'proportional',
          liveSyncFps: 30,
          boundsDiffPx: 2,
          layoutLocked: 'yes'
        }
      },
      lastWorkspaceId: 'ws-layout-lock'
    };

    const { WorkspaceStore } = await import('../store');
    const store = new WorkspaceStore();
    const repaired = store.getState();

    expect(repaired.settings.windowBehavior.layoutLocked).toBe(false);

    store.saveWorkspace({
      workspaces: repaired.workspaces,
      activeWorkspaceId: repaired.lastWorkspaceId,
      settings: {
        ...repaired.settings,
        windowBehavior: {
          ...repaired.settings.windowBehavior,
          layoutLocked: true
        }
      }
    });

    expect(store.getState().settings.windowBehavior.layoutLocked).toBe(true);
  });

  it('upserts saved-site managed apps when saving workspace data', async () => {
    const { WorkspaceStore } = await import('../store');
    const store = new WorkspaceStore();
    const baseline = createDefaultState();
    const now = new Date().toISOString();

    store.saveWorkspace({
      workspaces: baseline.workspaces,
      activeWorkspaceId: baseline.lastWorkspaceId,
      settings: {
        ...baseline.settings,
        savedSites: [
          {
            id: 'saved-1',
            url: 'https://example.com',
            appId: 'saved-site-app-abc123',
            title: 'Example',
            icon: '',
            createdAt: now,
            updatedAt: now
          }
        ]
      }
    });

    const state = store.getState();
    const managedApp = state.settings.appCatalog.find((entry) => entry.id === 'saved-site-app-abc123');

    expect(managedApp?.defaultUrl).toBe('https://example.com/');
    expect(state.settings.savedSites).toHaveLength(1);
  });

  it('persists and loads active workspace selection', async () => {
    const { WorkspaceStore } = await import('../store');
    const store = new WorkspaceStore();
    const baseline = createDefaultState();
    const additionalWorkspace = {
      id: 'workspace-b',
      name: 'B',
      layoutTemplateId: 'focus' as const,
      layout: [],
      tiles: []
    };

    store.saveWorkspace({
      workspaces: [...baseline.workspaces, additionalWorkspace],
      activeWorkspaceId: additionalWorkspace.id,
      settings: baseline.settings
    });

    const loaded = store.loadWorkspace({ workspaceId: additionalWorkspace.id });
    expect(loaded.activeWorkspaceId).toBe(additionalWorkspace.id);
    expect(loaded.workspaces.some((workspace) => workspace.id === additionalWorkspace.id)).toBe(true);
  });
});
