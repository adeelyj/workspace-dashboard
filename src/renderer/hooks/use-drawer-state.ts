import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from 'react';

export type DrawerPanel = 'workspaces' | 'saved-sites' | 'tiles' | 'apps' | 'extensions' | 'shortcuts';

export interface DrawerUiState {
  activeDrawer: DrawerPanel | null;
  isUtilityPaneCollapsed: boolean;
}

function getDrawerTitle(panel: DrawerPanel | null): string {
  if (panel === 'workspaces') {
    return 'Workspaces';
  }
  if (panel === 'tiles') {
    return 'Tiles';
  }
  if (panel === 'saved-sites') {
    return 'Saved Sites';
  }
  if (panel === 'apps') {
    return 'Apps';
  }
  if (panel === 'shortcuts') {
    return 'Shortcuts';
  }
  if (panel === 'extensions') {
    return 'Extensions (Experimental)';
  }
  return '';
}

export interface DrawerState {
  activeDrawer: DrawerPanel | null;
  isUtilityPaneCollapsed: boolean;
  setIsUtilityPaneCollapsed: Dispatch<SetStateAction<boolean>>;
  toggleDrawerPanel: (panel: DrawerPanel) => void;
  closeDrawerPanel: () => void;
  drawerTitle: string;
}

export function createInitialDrawerUiState(): DrawerUiState {
  return {
    activeDrawer: null,
    isUtilityPaneCollapsed: true
  };
}

export function getNextDrawerUiStateForToggle(
  currentState: DrawerUiState,
  panel: DrawerPanel
): DrawerUiState {
  if (currentState.activeDrawer === panel) {
    if (currentState.isUtilityPaneCollapsed) {
      return {
        activeDrawer: panel,
        isUtilityPaneCollapsed: false
      };
    }

    return createInitialDrawerUiState();
  }

  return {
    activeDrawer: panel,
    isUtilityPaneCollapsed: false
  };
}

export function getClosedDrawerUiState(): DrawerUiState {
  return createInitialDrawerUiState();
}

export function useDrawerState(): DrawerState {
  const [drawerState, setDrawerState] = useState<DrawerUiState>(createInitialDrawerUiState);

  const setIsUtilityPaneCollapsed = useCallback<Dispatch<SetStateAction<boolean>>>((nextValue) => {
    setDrawerState((currentState) => ({
      ...currentState,
      isUtilityPaneCollapsed:
        typeof nextValue === 'function'
          ? (nextValue as (current: boolean) => boolean)(currentState.isUtilityPaneCollapsed)
          : nextValue
    }));
  }, []);

  const toggleDrawerPanel = useCallback((panel: DrawerPanel) => {
    setDrawerState((currentState) => getNextDrawerUiStateForToggle(currentState, panel));
  }, []);

  const closeDrawerPanel = useCallback(() => {
    setDrawerState(getClosedDrawerUiState());
  }, []);

  const drawerTitle = useMemo(() => getDrawerTitle(drawerState.activeDrawer), [drawerState.activeDrawer]);

  return {
    activeDrawer: drawerState.activeDrawer,
    isUtilityPaneCollapsed: drawerState.isUtilityPaneCollapsed,
    setIsUtilityPaneCollapsed,
    toggleDrawerPanel,
    closeDrawerPanel,
    drawerTitle
  };
}
