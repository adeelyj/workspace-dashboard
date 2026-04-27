import { describe, expect, it } from 'vitest';
import { diffTileRuntime, type TileRuntimeState } from '../hooks/use-tile-runtime-sync';

function createRuntimeState(overrides: Partial<TileRuntimeState> = {}): TileRuntimeState {
  return {
    tileId: 'tile-1',
    appId: 'app-gmail',
    url: 'https://mail.google.com',
    allowedHosts: ['google.com'],
    allowedHostsKey: 'google.com',
    permissions: ['clipboard-read'],
    permissionsKey: 'clipboard-read',
    popupMode: 'same-tile',
    viewMode: 'desktop',
    ...overrides
  };
}

describe('diffTileRuntime', () => {
  it('creates new tiles when they are missing from previous runtime', () => {
    const next = createRuntimeState();
    const result = diffTileRuntime(new Map(), [next]);
    expect(result.actions.map((action) => action.type)).toEqual(['create']);
  });

  it('recreates tile when app policy changes', () => {
    const previous = createRuntimeState();
    const next = createRuntimeState({ permissionsKey: 'clipboard-read,notifications', permissions: ['clipboard-read', 'notifications'] });
    const result = diffTileRuntime(new Map([[previous.tileId, previous]]), [next]);
    expect(result.actions.map((action) => action.type)).toEqual(['remove', 'create']);
  });

  it('emits view and navigation updates when runtime changes are incremental', () => {
    const previous = createRuntimeState();
    const next = createRuntimeState({ viewMode: 'mobile', url: 'https://mail.google.com/mail/u/0/' });
    const result = diffTileRuntime(new Map([[previous.tileId, previous]]), [next]);
    expect(result.actions.map((action) => action.type)).toEqual(['set-view', 'navigate']);
  });
});
