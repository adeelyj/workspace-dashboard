import path from 'node:path';
import * as electronMain from 'electron/main';
import type { AppPermission, AppSettings } from '../shared/types';

type StatusEmitter = (message: string, level?: 'info' | 'warn' | 'error') => void;
type PermissionResolverInput = {
  webContentsId: number;
  permission: string;
  requestingOrigin?: string;
};
type PermissionResolver = (input: PermissionResolverInput) => boolean;
const { session } = electronMain;
const ALWAYS_ALLOWED_SESSION_PERMISSIONS = new Set<AppPermission>([
  'clipboard-read',
  'clipboard-sanitized-write',
  'deprecated-sync-clipboard-read'
]);

export class SessionManager {
  private readonly appSession: electronMain.Session;
  private permissionResolver: PermissionResolver | null = null;

  constructor(private readonly emitStatus: StatusEmitter) {
    this.appSession = session.fromPartition('persist:dashboard');
    this.configurePermissionPolicy(this.appSession);
  }

  getSession(): electronMain.Session {
    return this.appSession;
  }

  setPermissionResolver(resolver: PermissionResolver | null): void {
    this.permissionResolver = resolver;
  }

  async preloadExtensions(settings: AppSettings): Promise<void> {
    for (const extensionPath of settings.extensionPaths ?? []) {
      try {
        await this.loadExtension(extensionPath);
      } catch (error) {
        this.emitStatus(
          `Failed to load extension at ${extensionPath}: ${(error as Error).message}`,
          'warn'
        );
      }
    }
  }

  async loadExtension(extensionPath: string): Promise<string> {
    const normalizedPath = path.resolve(extensionPath);
    const existingExtension = this.findExtensionByPath(normalizedPath);
    if (existingExtension) {
      return existingExtension.path;
    }

    await this.appSession.loadExtension(normalizedPath, {
      allowFileAccess: true
    });

    this.emitStatus(`Loaded unpacked extension: ${normalizedPath}`);
    return normalizedPath;
  }

  removeExtension(extensionPath: string): string {
    const normalizedPath = path.resolve(extensionPath);
    const extension = this.findExtensionByPath(normalizedPath);
    if (!extension) {
      return normalizedPath;
    }

    this.appSession.removeExtension(extension.id);
    this.emitStatus(`Removed unpacked extension: ${normalizedPath}`);
    return normalizedPath;
  }

  async clearCache(): Promise<void> {
    await this.appSession.clearCache();
    this.emitStatus('Session cache cleared.');
  }

  private configurePermissionPolicy(targetSession: electronMain.Session): void {
    targetSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
      if (ALWAYS_ALLOWED_SESSION_PERMISSIONS.has(permission as AppPermission)) {
        return true;
      }
      if (!webContents || !this.permissionResolver) {
        return false;
      }
      return this.permissionResolver({
        webContentsId: webContents.id,
        permission,
        requestingOrigin
      });
    });
    targetSession.setPermissionRequestHandler((webContents, permission, callback, details: any) => {
      if (ALWAYS_ALLOWED_SESSION_PERMISSIONS.has(permission as AppPermission)) {
        callback(true);
        return;
      }
      if (!this.permissionResolver) {
        callback(false);
        return;
      }
      callback(
        this.permissionResolver({
          webContentsId: webContents.id,
          permission,
          requestingOrigin: details?.requestingOrigin
        })
      );
    });
  }

  private findExtensionByPath(extensionPath: string) {
    const expected = path.resolve(extensionPath).toLowerCase();
    return this.appSession
      .getAllExtensions()
      .find((extension) => path.resolve(extension.path).toLowerCase() === expected);
  }
}
