import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultState } from '../main/default-data';
import { decidePopupAction } from '../main/tile-manager-policy';
import { isAllowedUrl } from '../main/security';
import { diffTileRuntime, type TileRuntimeState } from '../renderer/hooks/use-tile-runtime-sync';

let mockInitialState: Record<string, unknown> | undefined;

class SmokeElectronStore<T extends Record<string, unknown>> {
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
  default: SmokeElectronStore
}));

vi.mock('electron/main', () => ({
  app: {
    getPath: () => process.cwd()
  }
}));

describe('[smoke] dashboard core flows', () => {
  beforeEach(() => {
    mockInitialState = undefined;
  });

  it('workspace lifecycle: create -> switch -> persist', async () => {
    const { WorkspaceStore } = await import('../main/store');
    const baseline = createDefaultState();
    const additionalWorkspace = {
      id: 'workspace-smoke',
      name: 'Smoke',
      layoutTemplateId: 'focus' as const,
      layout: [],
      tiles: []
    };

    const store = new WorkspaceStore();
    store.saveWorkspace({
      workspaces: [...baseline.workspaces, additionalWorkspace],
      activeWorkspaceId: additionalWorkspace.id,
      settings: baseline.settings
    });

    const loaded = store.loadWorkspace({ workspaceId: additionalWorkspace.id });
    expect(loaded.activeWorkspaceId).toBe(additionalWorkspace.id);
  });

  it('tile lifecycle: create -> navigate -> remove', () => {
    const tile: TileRuntimeState = {
      tileId: 'tile-1',
      appId: 'app-gmail',
      url: 'https://mail.google.com',
      allowedHosts: ['google.com'],
      allowedHostsKey: 'google.com',
      permissions: ['clipboard-read'],
      permissionsKey: 'clipboard-read',
      popupMode: 'same-tile',
      viewMode: 'desktop'
    };

    const first = diffTileRuntime(new Map(), [tile]);
    expect(first.actions.map((action) => action.type)).toEqual(['create']);

    const changed = diffTileRuntime(first.nextByTileId, [
      {
        ...tile,
        viewMode: 'mobile',
        url: 'https://mail.google.com/mail/u/0/'
      }
    ]);
    expect(changed.actions.map((action) => action.type)).toEqual(['set-view', 'navigate']);

    const removed = diffTileRuntime(changed.nextByTileId, []);
    expect(removed.actions.map((action) => action.type)).toEqual(['remove']);
  });

  it('policy flow: blocked URL and popup mode behavior', () => {
    expect(isAllowedUrl('https://mail.google.com', ['google.com'])).toBe(true);
    expect(isAllowedUrl('https://example.com', ['google.com'])).toBe(false);

    expect(
      decidePopupAction({
        popupMode: 'same-tile',
        normalizedUrl: 'https://mail.google.com',
        hasUserGesture: true,
        isAllowlistedUrl: true,
        relaxAllowlist: false,
        isBlankPopup: false
      })
    ).toBe('allow');

    expect(
      decidePopupAction({
        popupMode: 'external',
        normalizedUrl: 'https://example.com',
        hasUserGesture: true,
        isAllowlistedUrl: false,
        relaxAllowlist: false,
        isBlankPopup: false
      })
    ).toBe('external');

    expect(
      decidePopupAction({
        popupMode: 'deny',
        normalizedUrl: 'https://example.com',
        hasUserGesture: true,
        isAllowlistedUrl: false,
        relaxAllowlist: false,
        isBlankPopup: false
      })
    ).toBe('deny');
  });
});
