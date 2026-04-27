import type { SavedSiteEntry, WorkspaceDefinition } from '../shared/types';

function compareSavedSiteEntries(left: SavedSiteEntry, right: SavedSiteEntry): number {
  const titleCompare = left.title.localeCompare(right.title, undefined, { sensitivity: 'base' });
  if (titleCompare !== 0) {
    return titleCompare;
  }
  return left.url.localeCompare(right.url, undefined, { sensitivity: 'base' });
}

export function getDrawerWorkspaces(
  workspaces: WorkspaceDefinition[],
  activeWorkspaceId: string
): WorkspaceDefinition[] {
  const activeWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId);
  if (!activeWorkspace) {
    return [...workspaces];
  }

  return [
    activeWorkspace,
    ...workspaces.filter((workspace) => workspace.id !== activeWorkspaceId)
  ];
}

export function getDrawerSavedSites(
  savedSites: SavedSiteEntry[],
  query: string
): SavedSiteEntry[] {
  const normalizedQuery = query.trim().toLowerCase();
  const orderedSites = [...savedSites].sort(compareSavedSiteEntries);
  if (!normalizedQuery) {
    return orderedSites;
  }

  return orderedSites.filter((site) => {
    const haystack = `${site.title} ${site.url}`.toLowerCase();
    return haystack.includes(normalizedQuery);
  });
}
