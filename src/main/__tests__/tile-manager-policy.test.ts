import { describe, expect, it } from 'vitest';
import {
  decidePopupAction,
  normalizePopupMode,
  normalizeTilePermissions,
  normalizeTileViewMode,
  shouldRelaxPopupAllowlist
} from '../tile-manager-policy';

describe('tile manager policy helpers', () => {
  it('normalizes popup and view mode defaults', () => {
    expect(normalizePopupMode('external')).toBe('external');
    expect(normalizePopupMode('unexpected')).toBe('same-tile');
    expect(normalizeTileViewMode('mobile')).toBe('mobile');
    expect(normalizeTileViewMode('x')).toBe('desktop');
  });

  it('normalizes permissions and keeps defaults', () => {
    expect(normalizeTilePermissions(['notifications', 'notifications'])).toEqual(['notifications']);
    expect(normalizeTilePermissions(['not-a-permission'])).toEqual([
      'clipboard-read',
      'clipboard-sanitized-write'
    ]);
  });

  it('allows popup relax mode only for x/twitter same-tile runtimes', () => {
    expect(shouldRelaxPopupAllowlist('same-tile', ['x.com'])).toBe(true);
    expect(shouldRelaxPopupAllowlist('external', ['x.com'])).toBe(false);
    expect(shouldRelaxPopupAllowlist('same-tile', ['google.com'])).toBe(false);
  });

  it('enforces popup action policy for deny/external/same-tile modes', () => {
    expect(
      decidePopupAction({
        popupMode: 'deny',
        normalizedUrl: 'https://x.com',
        hasUserGesture: true,
        isAllowlistedUrl: true,
        relaxAllowlist: false,
        isBlankPopup: false
      })
    ).toBe('deny');

    expect(
      decidePopupAction({
        popupMode: 'external',
        normalizedUrl: 'https://x.com',
        hasUserGesture: false,
        isAllowlistedUrl: true,
        relaxAllowlist: false,
        isBlankPopup: false
      })
    ).toBe('deny');

    expect(
      decidePopupAction({
        popupMode: 'external',
        normalizedUrl: 'https://x.com',
        hasUserGesture: true,
        isAllowlistedUrl: true,
        relaxAllowlist: false,
        isBlankPopup: false
      })
    ).toBe('external');

    expect(
      decidePopupAction({
        popupMode: 'same-tile',
        normalizedUrl: null,
        hasUserGesture: false,
        isAllowlistedUrl: false,
        relaxAllowlist: false,
        isBlankPopup: true
      })
    ).toBe('allow');
  });
});
