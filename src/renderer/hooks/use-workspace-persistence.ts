import {
  useCallback,
  useEffect,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction
} from 'react';
import type { AppSettings, WorkspaceDefinition } from '../../shared/types';

interface LoadedWorkspaceState {
  workspaces: WorkspaceDefinition[];
  settings: AppSettings;
  activeWorkspaceId: string;
}

export interface UseWorkspacePersistenceInput {
  hydrated: boolean;
  workspaces: WorkspaceDefinition[];
  settings: AppSettings;
  activeWorkspaceId: string;
  isSwitchingWorkspace: boolean;
  setIsSwitchingWorkspace: Dispatch<SetStateAction<boolean>>;
  setStatusMessage: Dispatch<SetStateAction<string>>;
  applyLoadedState: (payload: LoadedWorkspaceState) => void;
  workspaceSwitchTokenRef: MutableRefObject<number>;
}

export interface WorkspacePersistenceResult {
  saveCurrentStateNow: () => Promise<void>;
  switchWorkspace: (workspaceId: string) => Promise<void>;
}

export function useWorkspacePersistence({
  hydrated,
  workspaces,
  settings,
  activeWorkspaceId,
  isSwitchingWorkspace,
  setIsSwitchingWorkspace,
  setStatusMessage,
  applyLoadedState,
  workspaceSwitchTokenRef
}: UseWorkspacePersistenceInput): WorkspacePersistenceResult {
  const saveCurrentStateNow = useCallback(async () => {
    if (!hydrated) {
      return;
    }

    await window.dashboard.saveWorkspace({
      workspaces,
      settings,
      activeWorkspaceId
    });
  }, [hydrated, workspaces, settings, activeWorkspaceId]);

  const switchWorkspace = useCallback(
    async (workspaceId: string) => {
      if (workspaceId === activeWorkspaceId || isSwitchingWorkspace) {
        return;
      }

      const token = workspaceSwitchTokenRef.current + 1;
      workspaceSwitchTokenRef.current = token;
      setIsSwitchingWorkspace(true);
      try {
        await saveCurrentStateNow();
        const loaded = await window.dashboard.loadWorkspace({ workspaceId });
        if (workspaceSwitchTokenRef.current !== token) {
          return;
        }
        applyLoadedState(loaded);
        setStatusMessage(
          `Switched to workspace: ${loaded.workspaces.find((ws) => ws.id === workspaceId)?.name ?? workspaceId}`
        );
      } catch (error) {
        if (workspaceSwitchTokenRef.current === token) {
          setStatusMessage(`Workspace switch failed: ${(error as Error).message}`);
        }
      } finally {
        if (workspaceSwitchTokenRef.current === token) {
          setIsSwitchingWorkspace(false);
        }
      }
    },
    [
      activeWorkspaceId,
      applyLoadedState,
      isSwitchingWorkspace,
      saveCurrentStateNow,
      setIsSwitchingWorkspace,
      setStatusMessage,
      workspaceSwitchTokenRef
    ]
  );

  useEffect(() => {
    let cancelled = false;

    window.dashboard
      .loadWorkspace({})
      .then((loaded) => {
        if (!cancelled) {
          applyLoadedState(loaded);
        }
      })
      .catch((error: Error) => {
        if (!cancelled) {
          setStatusMessage(`Failed to load saved state: ${error.message}`);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [applyLoadedState, setStatusMessage]);

  useEffect(() => {
    if (!hydrated) {
      return;
    }

    const timer = window.setTimeout(() => {
      void window.dashboard
        .saveWorkspace({
          workspaces,
          settings,
          activeWorkspaceId
        })
        .catch((error: Error) => {
          setStatusMessage(`Autosave failed: ${error.message}`);
        });
    }, 350);

    return () => {
      window.clearTimeout(timer);
    };
  }, [hydrated, workspaces, settings, activeWorkspaceId, setStatusMessage]);

  return {
    saveCurrentStateNow,
    switchWorkspace
  };
}
