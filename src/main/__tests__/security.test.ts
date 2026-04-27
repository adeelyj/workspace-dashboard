import { describe, expect, it } from 'vitest';
import {
  isAllowedUrl,
  isHttpUrl,
  normalizeHttpUrl,
  sanitizeHost,
  uniqueHosts
} from '../security';

describe('security helpers', () => {
  it('normalizes plain host input to https', () => {
    expect(normalizeHttpUrl('example.com')).toBe('https://example.com/');
  });

  it('extracts https target from onenote links', () => {
    const value =
      'onenote:https://example.com/page?weburl=https%3A%2F%2Fcalendar.google.com%2Fcalendar%2Fr';
    expect(normalizeHttpUrl(value)).toBe('https://example.com/page?weburl=https%3A%2F%2Fcalendar.google.com%2Fcalendar%2Fr');
  });

  it('rejects non-http protocols', () => {
    expect(normalizeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(isHttpUrl('file:///C:/test.txt')).toBe(false);
  });

  it('matches allowlist host and subdomains', () => {
    expect(isAllowedUrl('https://mail.google.com/mail/u/0/', ['google.com'])).toBe(true);
    expect(isAllowedUrl('https://evil-google.com', ['google.com'])).toBe(false);
  });

  it('normalizes and deduplicates hosts', () => {
    expect(sanitizeHost('*.Google.com')).toBe('google.com');
    expect(uniqueHosts(['Google.com', 'google.com', '*.google.com'])).toEqual(['google.com']);
  });
});
