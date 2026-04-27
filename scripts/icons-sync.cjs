const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT_DIR = path.resolve(__dirname, '..');
const ICON_MAP_PATH = path.join(ROOT_DIR, 'src', 'shared', 'icon-map.json');
const DEFAULT_CATALOG_PATH = path.join(ROOT_DIR, 'src', 'shared', 'default-app-catalog.ts');
const ICON_DIR = path.join(ROOT_DIR, 'public', 'icons');
const REPORT_ONLY = process.argv.includes('--report');

const CURATED_BRAND_SLUGS = {
  gmail: 'gmail',
  calendar: 'googlecalendar',
  tasks: 'googletasks',
  notes: 'googlekeep',
  todoist: 'todoist',
  twitter: 'x',
  x: 'x',
  linkedin: 'linkedin',
  onenote: 'microsoftonenote',
  simplenote: 'simplenote',
  purelymail: 'maildotru'
};

function normalizeToken(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function getHash(value) {
  return crypto.createHash('sha1').update(value).digest('hex');
}

function normalizeFileRef(ref) {
  return String(ref ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
    .replace(/^public\/+/, '')
    .replace(/^icons\/+/i, '');
}

function parseBuiltinCatalogEntries(source) {
  const pattern =
    /{\s*id:\s*'([^']+)'\s*,\s*name:\s*'([^']+)'\s*,\s*icon:\s*'([^']+)'\s*,\s*defaultUrl:\s*'([^']+)'/gs;
  const entries = [];
  let match = null;
  while ((match = pattern.exec(source)) !== null) {
    entries.push({
      id: match[1],
      name: match[2],
      icon: normalizeFileRef(match[3]),
      defaultUrl: match[4]
    });
  }
  return entries;
}

function getDomainFromUrl(urlInput) {
  try {
    return new URL(urlInput).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function fileExists(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function stringToMonogram(label) {
  const clean = String(label ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return clean.slice(0, 2) || 'AP';
}

function colorFromLabel(label) {
  const hash = parseInt(getHash(label).slice(0, 8), 16);
  return hash % 360;
}

function buildMonogramSvg(label) {
  const monogram = stringToMonogram(label);
  const hue = colorFromLabel(label);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="hsl(${hue}, 44%, 36%)"/><text x="50%" y="54%" text-anchor="middle" dominant-baseline="middle" fill="hsl(0,0%,97%)" font-family="IBM Plex Sans, Segoe UI, sans-serif" font-size="26" font-weight="700">${monogram}</text></svg>`;
}

function getBrandSlug(target) {
  const options = [
    normalizeToken(target.name),
    normalizeToken(target.appId),
    normalizeToken(target.domain).replace(/com$/, '')
  ].filter(Boolean);

  for (const option of options) {
    if (CURATED_BRAND_SLUGS[option]) {
      return CURATED_BRAND_SLUGS[option];
    }
  }
  return null;
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'workspace-dashboard-icons-sync'
    }
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.text();
}

async function fetchBuffer(url) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'workspace-dashboard-icons-sync'
    }
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

function toRelativeIconPath(fileName) {
  return `./icons/${fileName}`.replace(/\\/g, '/');
}

function printSummary(summary) {
  console.log('');
  console.log('icons:sync summary');
  console.log(`- inventory: ${summary.inventory}`);
  console.log(`- existing local: ${summary.existing}`);
  console.log(`- resolved via curated brand: ${summary.brand}`);
  console.log(`- resolved via favicon fallback: ${summary.favicon}`);
  console.log(`- resolved via monogram fallback: ${summary.monogram}`);
  console.log(`- unresolved: ${summary.unresolved}`);
  if (summary.changedFiles.length > 0) {
    console.log('- changed files:');
    for (const file of summary.changedFiles) {
      console.log(`  - ${file}`);
    }
  } else {
    console.log('- changed files: none');
  }
  if (summary.unresolvedEntries.length > 0) {
    console.log('- unresolved entries:');
    for (const entry of summary.unresolvedEntries) {
      console.log(`  - ${entry}`);
    }
  }
}

function buildTargets(iconMap, builtinCatalog) {
  const targets = [];
  const seen = new Set();

  for (const [appId, file] of Object.entries(iconMap.appIdToFile ?? {})) {
    const catalogEntry = builtinCatalog.find((entry) => entry.id === appId);
    targets.push({
      key: `app:${appId}`,
      appId,
      name: catalogEntry?.name ?? appId,
      fileName: normalizeFileRef(file),
      domain: getDomainFromUrl(catalogEntry?.defaultUrl ?? ''),
      mapSection: 'appIdToFile',
      mapKey: appId
    });
  }

  for (const [name, file] of Object.entries(iconMap.nameToFile ?? {})) {
    targets.push({
      key: `name:${name}`,
      name,
      fileName: normalizeFileRef(file),
      domain: '',
      mapSection: 'nameToFile',
      mapKey: name
    });
  }

  for (const [domain, file] of Object.entries(iconMap.domainToFile ?? {})) {
    targets.push({
      key: `domain:${domain}`,
      name: domain,
      domain,
      fileName: normalizeFileRef(file),
      mapSection: 'domainToFile',
      mapKey: domain
    });
  }

  for (const [uiKey, file] of Object.entries(iconMap.uiToFile ?? {})) {
    targets.push({
      key: `ui:${uiKey}`,
      name: uiKey,
      fileName: normalizeFileRef(file),
      domain: '',
      mapSection: 'uiToFile',
      mapKey: uiKey
    });
  }

  for (const entry of builtinCatalog) {
    if (!entry.icon) {
      continue;
    }
    const iconFile = normalizeFileRef(entry.icon);
    const key = `builtin:${entry.id}:${iconFile}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    targets.push({
      key,
      appId: entry.id,
      name: entry.name,
      fileName: iconFile,
      domain: getDomainFromUrl(entry.defaultUrl),
      mapSection: null,
      mapKey: null
    });
  }

  targets.sort((left, right) => left.key.localeCompare(right.key));
  return targets;
}

async function main() {
  ensureDirectory(ICON_DIR);
  const iconMap = readJson(ICON_MAP_PATH);
  const catalogSource = fs.readFileSync(DEFAULT_CATALOG_PATH, 'utf8');
  const builtinCatalog = parseBuiltinCatalogEntries(catalogSource);
  const targets = buildTargets(iconMap, builtinCatalog);

  const summary = {
    inventory: targets.length,
    existing: 0,
    brand: 0,
    favicon: 0,
    monogram: 0,
    unresolved: 0,
    changedFiles: [],
    unresolvedEntries: []
  };

  let mapChanged = false;

  for (const target of targets) {
    const existingPath = path.join(ICON_DIR, target.fileName);
    if (target.fileName && fileExists(existingPath)) {
      summary.existing += 1;
      continue;
    }

    const ext = path.extname(target.fileName || '').toLowerCase();
    const stem = path.basename(target.fileName || `${normalizeToken(target.name) || 'icon'}.svg`, ext || '.svg');
    let resolved = false;
    let finalFileName = target.fileName || `${stem}.svg`;

    const brandSlug = getBrandSlug(target);
    if (brandSlug && ext !== '.png' && ext !== '.jpg' && ext !== '.jpeg' && ext !== '.webp') {
      try {
        const svg = await fetchText(`https://cdn.simpleicons.org/${encodeURIComponent(brandSlug)}`);
        if (!REPORT_ONLY) {
          finalFileName = `${stem}.svg`;
          const outputPath = path.join(ICON_DIR, finalFileName);
          fs.writeFileSync(outputPath, svg, 'utf8');
          summary.changedFiles.push(path.relative(ROOT_DIR, outputPath));
        }
        summary.brand += 1;
        resolved = true;
      } catch {
        resolved = false;
      }
    }

    if (!resolved && target.domain) {
      try {
        const png = await fetchBuffer(
          `https://www.google.com/s2/favicons?domain=${encodeURIComponent(target.domain)}&sz=64`
        );
        const outputExt = ext || '.png';
        finalFileName = `${stem}${outputExt}`;
        if (!REPORT_ONLY) {
          const outputPath = path.join(ICON_DIR, finalFileName);
          fs.writeFileSync(outputPath, png);
          summary.changedFiles.push(path.relative(ROOT_DIR, outputPath));
        }
        summary.favicon += 1;
        resolved = true;
      } catch {
        resolved = false;
      }
    }

    if (!resolved) {
      finalFileName = `${stem}.svg`;
      const svg = buildMonogramSvg(target.name || target.domain || target.key);
      if (!REPORT_ONLY) {
        const outputPath = path.join(ICON_DIR, finalFileName);
        fs.writeFileSync(outputPath, svg, 'utf8');
        summary.changedFiles.push(path.relative(ROOT_DIR, outputPath));
      }
      summary.monogram += 1;
      resolved = true;
    }

    if (!resolved) {
      summary.unresolved += 1;
      summary.unresolvedEntries.push(target.key);
      continue;
    }

    if (
      target.mapSection &&
      target.mapKey &&
      iconMap[target.mapSection] &&
      iconMap[target.mapSection][target.mapKey] !== finalFileName
    ) {
      iconMap[target.mapSection][target.mapKey] = finalFileName;
      mapChanged = true;
    }
  }

  if (!REPORT_ONLY && mapChanged) {
    fs.writeFileSync(ICON_MAP_PATH, `${JSON.stringify(iconMap, null, 2)}\n`, 'utf8');
    summary.changedFiles.push(path.relative(ROOT_DIR, ICON_MAP_PATH));
  }

  printSummary(summary);
  if (summary.unresolved > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`icons:sync failed: ${error.message}`);
  process.exit(1);
});
