export function sanitizeHost(hostInput: string): string | null {
  const trimmed = hostInput.trim().toLowerCase();
  if (!trimmed) {
    return null;
  }

  if (trimmed.includes('://')) {
    try {
      const parsed = new URL(trimmed);
      return parsed.hostname.toLowerCase();
    } catch {
      return null;
    }
  }

  return trimmed.replace(/^\*\./, '');
}

export function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function hasScheme(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(value);
}

function extractHttpUrlFromOneNoteLink(urlInput: string): string | null {
  const trimmed = urlInput.trim();
  if (!/^(ms-)?onenote:/i.test(trimmed)) {
    return null;
  }

  const withoutScheme = trimmed.replace(/^(ms-)?onenote:/i, '').trim();
  if (/^https?:\/\//i.test(withoutScheme)) {
    return withoutScheme;
  }

  const directMatch = trimmed.match(/https?:\/\/\S+/i);
  if (directMatch?.[0]) {
    return directMatch[0];
  }

  try {
    const parsed = new URL(trimmed);
    const candidateKeys = ['url', 'weburl', 'target', 'link'];
    for (const key of candidateKeys) {
      const rawValue = parsed.searchParams.get(key);
      if (!rawValue) {
        continue;
      }
      const decodedValue = decodeURIComponent(rawValue);
      if (/^https?:\/\//i.test(decodedValue)) {
        return decodedValue;
      }
      if (/^https?:\/\//i.test(rawValue)) {
        return rawValue;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function normalizeHttpUrl(urlInput: string): string | null {
  const trimmed = urlInput.trim();
  if (!trimmed) {
    return null;
  }

  const oneNoteHttpTarget = extractHttpUrlFromOneNoteLink(trimmed);
  const normalizedInput = oneNoteHttpTarget ?? trimmed;
  const candidate = hasScheme(normalizedInput) ? normalizedInput : `https://${normalizedInput}`;
  if (!isHttpUrl(candidate)) {
    return null;
  }

  try {
    return new URL(candidate).toString();
  } catch {
    return null;
  }
}

function hostMatches(hostname: string, allowedHost: string): boolean {
  const normalizedAllowed = sanitizeHost(allowedHost);
  if (!normalizedAllowed) {
    return false;
  }

  if (hostname === normalizedAllowed) {
    return true;
  }

  return hostname.endsWith(`.${normalizedAllowed}`);
}

export function isAllowedUrl(url: string, allowedHosts: string[]): boolean {
  if (!isHttpUrl(url)) {
    return false;
  }

  let hostname = '';
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }

  return allowedHosts.some((allowedHost) => hostMatches(hostname, allowedHost));
}

export function uniqueHosts(hosts: string[]): string[] {
  const unique = new Set<string>();
  for (const host of hosts) {
    const normalized = sanitizeHost(host);
    if (normalized) {
      unique.add(normalized);
    }
  }
  return [...unique];
}
