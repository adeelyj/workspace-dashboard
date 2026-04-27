import { useEffect, useRef } from 'react';
import type {
  AppPermission,
  AppPopupMode,
  AppCatalogEntry,
  TileViewMode,
  WorkspaceDefinition,
  WorkspaceTile
} from '../../shared/types';

export interface TileRuntimeState {
  tileId: string;
  appId: string;
  url: string;
  allowedHosts: string[];
  allowedHostsKey: string;
  permissions: AppPermission[];
  permissionsKey: string;
  popupMode: AppPopupMode;
  viewMode: TileViewMode;
}

export type TileRuntimeAction =
  | { type: 'create'; payload: TileRuntimeState }
  | { type: 'remove'; tileId: string }
  | { type: 'navigate'; tileId: string; url: string }
  | { type: 'set-view'; tileId: string; viewMode: TileViewMode };

export interface DiffTileRuntimeResult {
  actions: TileRuntimeAction[];
  nextByTileId: Map<string, TileRuntimeState>;
}

export function diffTileRuntime(
  previousByTileId: Map<string, TileRuntimeState>,
  nextStates: TileRuntimeState[]
): DiffTileRuntimeResult {
  const actions: TileRuntimeAction[] = [];
  const nextByTileId = new Map<string, TileRuntimeState>(nextStates.map((item) => [item.tileId, item]));

  for (const runtimeState of nextStates) {
    const previous = previousByTileId.get(runtimeState.tileId);
    if (!previous) {
      actions.push({ type: 'create', payload: runtimeState });
      continue;
    }

    if (
      previous.appId !== runtimeState.appId ||
      previous.allowedHostsKey !== runtimeState.allowedHostsKey ||
      previous.permissionsKey !== runtimeState.permissionsKey ||
      previous.popupMode !== runtimeState.popupMode
    ) {
      actions.push({ type: 'remove', tileId: runtimeState.tileId });
      actions.push({ type: 'create', payload: runtimeState });
      continue;
    }

    if (previous.viewMode !== runtimeState.viewMode) {
      actions.push({ type: 'set-view', tileId: runtimeState.tileId, viewMode: runtimeState.viewMode });
    }

    if (previous.url !== runtimeState.url) {
      actions.push({ type: 'navigate', tileId: runtimeState.tileId, url: runtimeState.url });
    }
  }

  for (const previousTileId of previousByTileId.keys()) {
    if (!nextByTileId.has(previousTileId)) {
      actions.push({ type: 'remove', tileId: previousTileId });
    }
  }

  return {
    actions,
    nextByTileId
  };
}

function applyRuntimeAction(action: TileRuntimeAction): void {
  if (action.type === 'create') {
    window.dashboard.createTile({
      tileId: action.payload.tileId,
      appId: action.payload.appId,
      allowedHosts: action.payload.allowedHosts,
      permissions: action.payload.permissions,
      popupMode: action.payload.popupMode,
      viewMode: action.payload.viewMode,
      url: action.payload.url
    });
    return;
  }

  if (action.type === 'remove') {
    window.dashboard.removeTile({ tileId: action.tileId });
    return;
  }

  if (action.type === 'navigate') {
    window.dashboard.navigateTile({
      tileId: action.tileId,
      url: action.url
    });
    return;
  }

  window.dashboard.controlTile({
    tileId: action.tileId,
    action: action.viewMode === 'mobile' ? 'setViewMobile' : 'setViewDesktop'
  });
}

function hasRuntimeActions(actions: TileRuntimeAction[]): boolean {
  return actions.length > 0;
}

export interface UseTileRuntimeSyncInput {
  hydrated: boolean;
  activeWorkspace: WorkspaceDefinition | null;
  runtimeAppsById: Map<string, AppCatalogEntry>;
  buildRuntimeState: (tile: WorkspaceTile) => TileRuntimeState | null;
  onRuntimeChanged: () => void;
}

export function useTileRuntimeSync({
  hydrated,
  activeWorkspace,
  runtimeAppsById,
  buildRuntimeState,
  onRuntimeChanged
}: UseTileRuntimeSyncInput): void {
  const runtimeByTileIdRef = useRef<Map<string, TileRuntimeState>>(new Map());

  useEffect(() => {
    if (!hydrated || !activeWorkspace) {
      return;
    }

    const nextStates = activeWorkspace.tiles
      .map((tile) => {
        if (!runtimeAppsById.has(tile.appId)) {
          return null;
        }
        return buildRuntimeState(tile);
      })
      .filter((entry): entry is TileRuntimeState => Boolean(entry));

    const result = diffTileRuntime(runtimeByTileIdRef.current, nextStates);
    for (const action of result.actions) {
      applyRuntimeAction(action);
    }

    runtimeByTileIdRef.current = result.nextByTileId;
    if (hasRuntimeActions(result.actions)) {
      onRuntimeChanged();
    }
  }, [activeWorkspace, buildRuntimeState, hydrated, onRuntimeChanged, runtimeAppsById]);

  useEffect(() => {
    return () => {
      for (const tileId of runtimeByTileIdRef.current.keys()) {
        window.dashboard.removeTile({ tileId });
      }
    };
  }, []);
}
