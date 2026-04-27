import { describe, expect, it } from 'vitest';
import { getDrawerSavedSites, getDrawerWorkspaces } from '../drawer-utils';
import type { SavedSiteEntry, WorkspaceDefinition } from '../../shared/types';

function createWorkspace(id: string, name: string): WorkspaceDefinition {
  return {
    id,
    name,
    layoutTemplateId: 'focus',
    layout: [],
    tiles: []
  };
}

function createSavedSite(
  id: string,
  title: string,
  url: string
): SavedSiteEntry {
  return {
    id,
    title,
    url,
    appId: `saved-site-app-${id}`,
    icon: '',
    createdAt: '2026-03-07T00:00:00.000Z',
    updatedAt: '2026-03-07T00:00:00.000Z'
  };
}

describe('drawer utils', () => {
  it('pins the active workspace to the top of the drawer list', () => {
    const workspaces = [
      createWorkspace('ws-1', 'Default'),
      createWorkspace('ws-2', 'Tech News'),
      createWorkspace('ws-3', 'World News')
    ];

    expect(getDrawerWorkspaces(workspaces, 'ws-2').map((workspace) => workspace.id)).toEqual([
      'ws-2',
      'ws-1',
      'ws-3'
    ]);
  });

  it('keeps the original workspace order when no active workspace is found', () => {
    const workspaces = [
      createWorkspace('ws-1', 'Default'),
      createWorkspace('ws-2', 'Tech News')
    ];

    expect(getDrawerWorkspaces(workspaces, 'missing').map((workspace) => workspace.id)).toEqual([
      'ws-1',
      'ws-2'
    ]);
  });

  it('sorts saved sites alphabetically by title for the drawer launcher view', () => {
    const savedSites = [
      createSavedSite('site-1', 'The Verge', 'https://www.theverge.com'),
      createSavedSite('site-2', 'Ars Technica', 'https://arstechnica.com'),
      createSavedSite('site-3', 'Dawn', 'https://www.dawn.com')
    ];

    expect(getDrawerSavedSites(savedSites, '').map((site) => site.title)).toEqual([
      'Ars Technica',
      'Dawn',
      'The Verge'
    ]);
  });

  it('filters saved sites by title or url', () => {
    const savedSites = [
      createSavedSite('site-1', 'The Verge', 'https://www.theverge.com'),
      createSavedSite('site-2', 'Dawn', 'https://www.dawn.com')
    ];

    expect(getDrawerSavedSites(savedSites, 'verge').map((site) => site.id)).toEqual(['site-1']);
    expect(getDrawerSavedSites(savedSites, 'dawn.com').map((site) => site.id)).toEqual(['site-2']);
  });
});
