import type { WorkspaceDefinition } from '../shared/types';

const TAB_GAP = 8;
const MIN_TAB_WIDTH = 108;
const MAX_TAB_WIDTH = 196;
const CHAR_WIDTH = 8;
const TAB_HORIZONTAL_PADDING = 38;
const OVERFLOW_TRIGGER_WIDTH = 54;

export interface WorkspaceTabLayout {
  visibleWorkspaces: WorkspaceDefinition[];
  overflowWorkspaces: WorkspaceDefinition[];
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function estimateWorkspaceTabWidth(name: string): number {
  return clampNumber(name.trim().length * CHAR_WIDTH + TAB_HORIZONTAL_PADDING, MIN_TAB_WIDTH, MAX_TAB_WIDTH);
}

export function getWorkspaceTabLayout(
  workspaces: WorkspaceDefinition[],
  activeWorkspaceId: string,
  availableWidth: number
): WorkspaceTabLayout {
  if (workspaces.length === 0) {
    return {
      visibleWorkspaces: [],
      overflowWorkspaces: []
    };
  }

  if (availableWidth <= 0) {
    const fallbackActive =
      workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? workspaces[0];
    return {
      visibleWorkspaces: [fallbackActive],
      overflowWorkspaces: workspaces.filter((workspace) => workspace.id !== fallbackActive.id)
    };
  }

  const widthsById = new Map(
    workspaces.map((workspace) => [workspace.id, estimateWorkspaceTabWidth(workspace.name)])
  );
  const totalWidth = workspaces.reduce((sum, workspace, index) => {
    const width = widthsById.get(workspace.id) ?? MIN_TAB_WIDTH;
    return sum + width + (index === 0 ? 0 : TAB_GAP);
  }, 0);

  if (totalWidth <= availableWidth) {
    return {
      visibleWorkspaces: workspaces,
      overflowWorkspaces: []
    };
  }

  const widthBudget = Math.max(availableWidth - OVERFLOW_TRIGGER_WIDTH - TAB_GAP, MIN_TAB_WIDTH);
  const visibleIds: string[] = [];
  let usedWidth = 0;

  for (const workspace of workspaces) {
    const nextWidth = widthsById.get(workspace.id) ?? MIN_TAB_WIDTH;
    const proposedWidth = visibleIds.length === 0 ? nextWidth : usedWidth + TAB_GAP + nextWidth;
    if (proposedWidth > widthBudget) {
      break;
    }
    visibleIds.push(workspace.id);
    usedWidth = proposedWidth;
  }

  const activeWorkspace =
    workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? workspaces[0];
  if (!visibleIds.includes(activeWorkspace.id)) {
    if (visibleIds.length === 0) {
      visibleIds.push(activeWorkspace.id);
    } else {
      visibleIds[visibleIds.length - 1] = activeWorkspace.id;
    }
  }

  const visibleIdSet = new Set(visibleIds);
  return {
    visibleWorkspaces: workspaces.filter((workspace) => visibleIdSet.has(workspace.id)),
    overflowWorkspaces: workspaces.filter((workspace) => !visibleIdSet.has(workspace.id))
  };
}
