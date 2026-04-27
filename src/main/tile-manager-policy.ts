import type { AppPermission, AppPopupMode, TileViewMode } from '../shared/types';

export const TILE_PERMISSIONS: AppPermission[] = [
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

export const DEFAULT_TILE_PERMISSIONS: AppPermission[] = ['clipboard-read', 'clipboard-sanitized-write'];
const TILE_PERMISSION_SET = new Set<AppPermission>(TILE_PERMISSIONS);
const TILE_VIEW_MODES: TileViewMode[] = ['desktop', 'mobile'];

export function normalizeTilePermissions(permissions: unknown): AppPermission[] {
  const source = Array.isArray(permissions) ? permissions : [];
  const next: AppPermission[] = [];
  const seen = new Set<AppPermission>();
  for (const value of source) {
    const permission = String(value) as AppPermission;
    if (!TILE_PERMISSION_SET.has(permission) || seen.has(permission)) {
      continue;
    }
    next.push(permission);
    seen.add(permission);
  }
  return next.length > 0 ? next : [...DEFAULT_TILE_PERMISSIONS];
}

export function normalizePopupMode(mode: unknown): AppPopupMode {
  return mode === 'external' || mode === 'deny' ? mode : 'same-tile';
}

export function normalizeTileViewMode(mode: unknown): TileViewMode {
  const candidate = String(mode ?? '').trim() as TileViewMode;
  return TILE_VIEW_MODES.includes(candidate) ? candidate : 'desktop';
}

export function stripElectronTokenFromUserAgent(userAgent: string): string {
  return userAgent.replace(/\sElectron\/[^\s]+/i, '').trim();
}

export function getUrlHostname(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isXOrTwitterHost(host: string): boolean {
  const normalizedHost = String(host).trim().toLowerCase();
  return (
    normalizedHost === 'x.com' ||
    normalizedHost.endsWith('.x.com') ||
    normalizedHost === 'twitter.com' ||
    normalizedHost.endsWith('.twitter.com') ||
    normalizedHost === 't.co' ||
    normalizedHost.endsWith('.t.co')
  );
}

export function isGoogleOAuthHost(host: string): boolean {
  const normalizedHost = String(host).trim().toLowerCase();
  return (
    normalizedHost === 'google.com' ||
    normalizedHost.endsWith('.google.com') ||
    normalizedHost === 'googleapis.com' ||
    normalizedHost.endsWith('.googleapis.com') ||
    normalizedHost === 'googleusercontent.com' ||
    normalizedHost.endsWith('.googleusercontent.com') ||
    normalizedHost === 'gstatic.com' ||
    normalizedHost.endsWith('.gstatic.com')
  );
}

export function isXRuntimeByAllowedHosts(allowedHosts: string[]): boolean {
  return allowedHosts.some((host) => {
    const normalizedHost = String(host).trim().toLowerCase();
    return (
      normalizedHost === 'x.com' ||
      normalizedHost.endsWith('.x.com') ||
      normalizedHost === 'twitter.com' ||
      normalizedHost.endsWith('.twitter.com')
    );
  });
}

export function shouldRelaxPopupAllowlist(popupMode: AppPopupMode, allowedHosts: string[]): boolean {
  if (popupMode !== 'same-tile') {
    return false;
  }
  return isXRuntimeByAllowedHosts(allowedHosts);
}

export interface PopupDecisionInput {
  popupMode: AppPopupMode;
  normalizedUrl: string | null;
  hasUserGesture: boolean;
  isAllowlistedUrl: boolean;
  relaxAllowlist: boolean;
  isBlankPopup: boolean;
}

export type PopupDecisionAction = 'allow' | 'deny' | 'external';

export function decidePopupAction(input: PopupDecisionInput): PopupDecisionAction {
  if (input.popupMode === 'deny') {
    return 'deny';
  }

  if (input.popupMode === 'external') {
    if (!input.hasUserGesture) {
      return 'deny';
    }
    if (input.normalizedUrl) {
      return 'external';
    }
    return 'deny';
  }

  if (input.isBlankPopup) {
    return 'allow';
  }

  if (input.normalizedUrl && (input.isAllowlistedUrl || input.relaxAllowlist)) {
    return 'allow';
  }

  return 'deny';
}
