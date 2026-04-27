import type { PersistedState } from '../shared/types';
import { createBuiltinAppCatalog } from '../shared/default-app-catalog';
import { DEFAULT_SHORTCUT_BINDINGS } from '../shared/shortcuts';

const defaultState: PersistedState = {
  workspaces: [
    {
      id: 'workspace-default',
      name: 'Default',
      layoutTemplateId: 'quad',
      layout: [
        { i: 'tile-gmail', x: 0, y: 0, w: 6, h: 5, minW: 3, minH: 3 },
        { i: 'tile-calendar', x: 6, y: 0, w: 6, h: 5, minW: 3, minH: 3 },
        { i: 'tile-tasks', x: 0, y: 5, w: 4, h: 4, minW: 3, minH: 3 },
        { i: 'tile-notes', x: 4, y: 5, w: 8, h: 4, minW: 3, minH: 3 }
      ],
      tiles: [
        { tileId: 'tile-gmail', appId: 'app-gmail' },
        { tileId: 'tile-calendar', appId: 'app-calendar' },
        { tileId: 'tile-tasks', appId: 'app-tasks' },
        { tileId: 'tile-notes', appId: 'app-notes' }
      ]
    }
  ],
  settings: {
    appCatalog: createBuiltinAppCatalog(),
    savedSites: [],
    allowlistDefaults: ['google.com', 'accounts.google.com'],
    extensionPaths: [],
    theme: 'dark',
    shortcuts: { ...DEFAULT_SHORTCUT_BINDINGS },
    windowBehavior: {
      mode: 'hybrid',
      resizeRule: 'proportional',
      liveSyncFps: 30,
      boundsDiffPx: 2,
      layoutLocked: false
    }
  },
  lastWorkspaceId: 'workspace-default'
};

export function createDefaultState(): PersistedState {
  return structuredClone(defaultState);
}
