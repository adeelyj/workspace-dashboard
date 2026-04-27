import { describe, expect, it } from 'vitest';
import {
  createInitialDrawerUiState,
  getClosedDrawerUiState,
  getNextDrawerUiStateForToggle
} from '../hooks/use-drawer-state';

describe('drawer state transitions', () => {
  it('starts with the utility pane collapsed and no active panel', () => {
    expect(createInitialDrawerUiState()).toEqual({
      activeDrawer: null,
      isUtilityPaneCollapsed: true
    });
  });

  it('opens the requested drawer panel from the default collapsed state', () => {
    expect(
      getNextDrawerUiStateForToggle(createInitialDrawerUiState(), 'tiles')
    ).toEqual({
      activeDrawer: 'tiles',
      isUtilityPaneCollapsed: false
    });
  });

  it('collapses the utility pane when the active rail icon is clicked again', () => {
    expect(
      getNextDrawerUiStateForToggle(
        {
          activeDrawer: 'saved-sites',
          isUtilityPaneCollapsed: false
        },
        'saved-sites'
      )
    ).toEqual({
      activeDrawer: null,
      isUtilityPaneCollapsed: true
    });
  });

  it('reopens the same panel if it is selected while the drawer is collapsed', () => {
    expect(
      getNextDrawerUiStateForToggle(
        {
          activeDrawer: 'apps',
          isUtilityPaneCollapsed: true
        },
        'apps'
      )
    ).toEqual({
      activeDrawer: 'apps',
      isUtilityPaneCollapsed: false
    });
  });

  it('returns to the closed default state when explicitly closed', () => {
    expect(getClosedDrawerUiState()).toEqual({
      activeDrawer: null,
      isUtilityPaneCollapsed: true
    });
  });
});
