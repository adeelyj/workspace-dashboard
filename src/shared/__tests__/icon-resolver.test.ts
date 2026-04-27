import { describe, expect, it } from 'vitest';
import {
  buildIconCandidates,
  buildMonogramDataUri,
  getUiIconPath,
  isLikelyLocalFilesystemPath,
  resolveAppIcon,
  resolveSavedSiteIcon
} from '../icon-resolver';

describe('icon resolver', () => {
  it('keeps explicit valid app icons unchanged', () => {
    const icon = 'dashboard-icon://custom/gmail.svg';
    expect(resolveAppIcon({ icon, appId: 'app-gmail', name: 'Gmail' })).toBe(icon);
  });

  it('backfills mapped app icons when missing', () => {
    const resolved = resolveAppIcon({
      icon: '',
      appId: 'app-gmail',
      name: 'Gmail',
      defaultUrl: 'https://mail.google.com/'
    });
    expect(resolved).toBe('./icons/gmail.svg');
  });

  it('treats local filesystem icon paths as broken and falls back', () => {
    const resolved = resolveAppIcon({
      icon: 'C:\\icons\\gmail.png',
      appId: 'app-gmail',
      name: 'Gmail',
      defaultUrl: 'https://mail.google.com/'
    });
    expect(resolved).toBe('./icons/gmail.svg');
  });

  it('falls back to favicon for unknown apps with valid host', () => {
    const resolved = resolveAppIcon({
      icon: '',
      appId: 'app-custom',
      name: 'Custom Tool',
      defaultUrl: 'https://example.com/path'
    });
    expect(resolved).toBe('https://www.google.com/s2/favicons?domain=example.com&sz=64');
  });

  it('falls back to monogram when app host is unavailable', () => {
    const resolved = resolveAppIcon({
      icon: '',
      appId: 'app-custom',
      name: 'Local Helper',
      defaultUrl: 'not-a-url'
    });
    expect(resolved.startsWith('data:image/svg+xml;utf8,')).toBe(true);
  });

  it('resolves saved-site icons by domain map and then favicon', () => {
    const mapped = resolveSavedSiteIcon({
      icon: '',
      url: 'https://x.com/openai',
      title: 'X'
    });
    expect(mapped).toBe('./icons/twitter.png');

    const fallback = resolveSavedSiteIcon({
      icon: '',
      url: 'https://example.org/path',
      title: 'Example'
    });
    expect(fallback).toBe('https://www.google.com/s2/favicons?domain=example.org&sz=64');
  });

  it('normalizes shorthand icon candidates', () => {
    expect(buildIconCandidates('gmail')).toContain('./icons/gmail.svg');
    expect(buildIconCandidates('./icons/gmail.svg')).toEqual([
      './icons/gmail.svg',
      'icons/gmail.svg',
      '/icons/gmail.svg'
    ]);
  });

  it('builds deterministic monogram data URIs', () => {
    const first = buildMonogramDataUri('Workspace');
    const second = buildMonogramDataUri('Workspace');
    expect(first).toBe(second);
    expect(first.startsWith('data:image/svg+xml;utf8,')).toBe(true);
  });

  it('returns expected UI icon paths', () => {
    expect(getUiIconPath('tiles')).toBe('./icons/ui-tiles.svg');
  });

  it('detects local filesystem paths', () => {
    expect(isLikelyLocalFilesystemPath('C:\\Users\\dev\\Downloads\\icon.png')).toBe(true);
    expect(isLikelyLocalFilesystemPath('./icons/gmail.svg')).toBe(false);
    expect(isLikelyLocalFilesystemPath('https://cdn.example.com/icon.svg')).toBe(false);
  });
});
