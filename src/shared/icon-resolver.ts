import iconMap from './icon-map.json';

export const ICON_EXTENSIONS = ['svg', 'png', 'jpg', 'jpeg', 'webp'] as const;
export type UiIconKey = keyof typeof iconMap.uiToFile;

function hasScheme(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(value);
}

function hasFileExtension(value: string): boolean {
  return /\.[a-zA-Z0-9]+$/.test(value);
}

function stripKnownIconPrefixes(value: string): string {
  return value
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
    .replace(/^public\/+/, '')
    .replace(/^icons\/+/i, '');
}

function dedupeIconCandidates(candidates: string[]): string[] {
  const seen = new Set<string>();
  const next: string[] = [];
  for (const candidate of candidates) {
    const normalized = candidate.trim();
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    next.push(normalized);
  }
  return next;
}

function splitIconNameWords(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase()
    .split(/[^a-z0-9]+/g)
    .filter(Boolean);
}

function buildIconNameTokens(value: string): string[] {
  const words = splitIconNameWords(value);
  if (words.length === 0) {
    return [];
  }
  const tokens = new Set<string>();
  tokens.add(words.join(''));
  if (words.length > 1) {
    tokens.add(`${words[0].charAt(0)}${words.slice(1).join('')}`);
    tokens.add(words.map((word) => word.charAt(0)).join(''));
  }
  return [...tokens].filter(Boolean);
}

function buildLocalIconCandidates(nameWithExtension: string): string[] {
  return dedupeIconCandidates([
    `./icons/${nameWithExtension}`,
    `icons/${nameWithExtension}`,
    `/icons/${nameWithExtension}`
  ]);
}

function isLocalIconPath(value: string): boolean {
  const normalized = value.trim().replace(/\\/g, '/').toLowerCase();
  return (
    normalized.startsWith('./icons/') ||
    normalized.startsWith('icons/') ||
    normalized.startsWith('/icons/') ||
    normalized.startsWith('public/icons/')
  );
}

export function isLikelyLocalFilesystemPath(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }
  if (/^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\')) {
    return true;
  }
  if (hasScheme(trimmed)) {
    return /^file:/i.test(trimmed);
  }

  const normalized = trimmed.replace(/\\/g, '/');
  if (isLocalIconPath(normalized)) {
    return false;
  }

  return (
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('.\\') ||
    trimmed.startsWith('..\\')
  );
}

function shouldIgnoreExplicitIcon(iconInput: string): boolean {
  const trimmed = iconInput.trim();
  if (!trimmed) {
    return true;
  }

  if (isLikelyLocalFilesystemPath(trimmed)) {
    return true;
  }

  return false;
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function getHostFromUrl(urlInput: string): string | null {
  try {
    const host = new URL(urlInput).hostname.toLowerCase();
    return host || null;
  } catch {
    return null;
  }
}

function mapByName(name: string): string | null {
  const normalizedName = normalizeToken(name);
  if (!normalizedName) {
    return null;
  }
  for (const [token, iconFile] of Object.entries(iconMap.nameToFile)) {
    if (normalizeToken(token) === normalizedName) {
      return `./icons/${iconFile}`;
    }
  }
  return null;
}

function mapByDomain(host: string | null): string | null {
  if (!host) {
    return null;
  }
  const normalizedHost = host.toLowerCase();
  for (const [domain, iconFile] of Object.entries(iconMap.domainToFile)) {
    const normalizedDomain = domain.toLowerCase();
    if (normalizedHost === normalizedDomain || normalizedHost.endsWith(`.${normalizedDomain}`)) {
      return `./icons/${iconFile}`;
    }
  }
  return null;
}

function mapByAppId(appId?: string): string | null {
  if (!appId) {
    return null;
  }
  const iconFile = iconMap.appIdToFile[appId as keyof typeof iconMap.appIdToFile];
  if (!iconFile) {
    return null;
  }
  return `./icons/${iconFile}`;
}

export function buildIconCandidates(iconInput: string): string[] {
  const trimmed = iconInput.trim().replace(/\\/g, '/');
  if (!trimmed) {
    return [];
  }

  if (hasScheme(trimmed)) {
    return [trimmed];
  }

  const normalized = stripKnownIconPrefixes(trimmed);
  if (normalized !== trimmed) {
    if (hasFileExtension(normalized)) {
      return buildLocalIconCandidates(normalized);
    }
    return dedupeIconCandidates(
      ICON_EXTENSIONS.flatMap((extension) => buildLocalIconCandidates(`${normalized}.${extension}`))
    );
  }

  if (!trimmed.includes('/')) {
    if (hasFileExtension(trimmed)) {
      return buildLocalIconCandidates(trimmed);
    }
    return dedupeIconCandidates(
      ICON_EXTENSIONS.flatMap((extension) => buildLocalIconCandidates(`${trimmed}.${extension}`))
    );
  }

  if (hasFileExtension(trimmed)) {
    return dedupeIconCandidates([trimmed, `./${trimmed.replace(/^\/+/, '')}`]);
  }

  return dedupeIconCandidates([trimmed, `./${trimmed.replace(/^\/+/, '')}`]);
}

export function buildAppIconCandidates(iconInput: string, appName: string): string[] {
  const explicitCandidates = buildIconCandidates(iconInput);
  const appNameTokens = buildIconNameTokens(appName);
  if (appNameTokens.length === 0) {
    return explicitCandidates;
  }
  const inferredCandidates = appNameTokens.flatMap((token) => buildIconCandidates(token));
  return dedupeIconCandidates([...explicitCandidates, ...inferredCandidates]);
}

function hashToColorSeed(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

export function buildMonogramDataUri(labelInput: string): string {
  const label = labelInput.trim().slice(0, 2).toUpperCase() || 'A';
  const hash = hashToColorSeed(labelInput.toLowerCase());
  const hue = hash % 360;
  const background = `hsl(${hue}, 44%, 34%)`;
  const foreground = 'hsl(0, 0%, 96%)';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="${background}"/><text x="50%" y="53%" text-anchor="middle" dominant-baseline="middle" fill="${foreground}" font-family="IBM Plex Sans, Segoe UI, sans-serif" font-size="26" font-weight="700">${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function buildDomainFaviconUrl(host: string): string {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`;
}

export interface ResolveAppIconInput {
  icon?: string | null;
  appId?: string;
  name: string;
  defaultUrl?: string;
}

export function resolveAppIcon(input: ResolveAppIconInput): string {
  const explicitIcon = String(input.icon ?? '').trim();
  if (!shouldIgnoreExplicitIcon(explicitIcon)) {
    return explicitIcon;
  }

  const mappedById = mapByAppId(input.appId);
  if (mappedById) {
    return mappedById;
  }

  const mappedByName = mapByName(input.name);
  if (mappedByName) {
    return mappedByName;
  }

  const host = getHostFromUrl(String(input.defaultUrl ?? ''));
  const mappedByHost = mapByDomain(host);
  if (mappedByHost) {
    return mappedByHost;
  }

  if (host) {
    return buildDomainFaviconUrl(host);
  }

  return buildMonogramDataUri(input.name);
}

export interface ResolveSavedSiteIconInput {
  icon?: string | null;
  url: string;
  title: string;
}

export function resolveSavedSiteIcon(input: ResolveSavedSiteIconInput): string {
  const explicitIcon = String(input.icon ?? '').trim();
  if (!shouldIgnoreExplicitIcon(explicitIcon)) {
    return explicitIcon;
  }

  const host = getHostFromUrl(input.url);
  const mappedByHost = mapByDomain(host);
  if (mappedByHost) {
    return mappedByHost;
  }

  if (host) {
    return buildDomainFaviconUrl(host);
  }

  return buildMonogramDataUri(input.title || input.url);
}

export function getUiIconPath(key: UiIconKey): string {
  const iconFile = iconMap.uiToFile[key];
  return `./icons/${iconFile}`;
}
