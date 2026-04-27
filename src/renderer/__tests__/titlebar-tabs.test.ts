import { describe, expect, it } from 'vitest';
import { estimateWorkspaceTabWidth, getWorkspaceTabLayout } from '../titlebar-tabs';
import type { WorkspaceDefinition } from '../../shared/types';

function createWorkspace(id: string, name: string): WorkspaceDefinition {
  return {
    id,
    name,
    layoutTemplateId: 'focus',
    layout: [],
    tiles: []
  };
}

describe('titlebar tab layout', () => {
  it('shows all workspaces when enough width is available', () => {
    const workspaces = [
      createWorkspace('default', 'Default'),
      createWorkspace('news', 'Tech News'),
      createWorkspace('world', 'World News')
    ];

    const layout = getWorkspaceTabLayout(workspaces, 'default', 800);

    expect(layout.visibleWorkspaces.map((workspace) => workspace.id)).toEqual([
      'default',
      'news',
      'world'
    ]);
    expect(layout.overflowWorkspaces).toHaveLength(0);
  });

  it('moves extra workspaces into overflow when width is constrained', () => {
    const workspaces = [
      createWorkspace('default', 'Default'),
      createWorkspace('news', 'Tech News'),
      createWorkspace('world', 'World News'),
      createWorkspace('projects', 'Projects')
    ];

    const layout = getWorkspaceTabLayout(workspaces, 'default', 250);

    expect(layout.visibleWorkspaces.length).toBeLessThan(workspaces.length);
    expect(layout.overflowWorkspaces.length).toBeGreaterThan(0);
  });

  it('keeps the active workspace visible even when it would overflow', () => {
    const workspaces = [
      createWorkspace('default', 'Default'),
      createWorkspace('news', 'Tech News'),
      createWorkspace('world', 'World News'),
      createWorkspace('projects', 'Projects')
    ];

    const layout = getWorkspaceTabLayout(workspaces, 'projects', 250);

    expect(layout.visibleWorkspaces.map((workspace) => workspace.id)).toContain('projects');
    expect(layout.overflowWorkspaces.map((workspace) => workspace.id)).not.toContain('projects');
  });

  it('clamps estimated tab widths for very short and very long names', () => {
    expect(estimateWorkspaceTabWidth('A')).toBeGreaterThanOrEqual(108);
    expect(estimateWorkspaceTabWidth('A very long workspace name that should clamp')).toBeLessThanOrEqual(196);
  });
});
