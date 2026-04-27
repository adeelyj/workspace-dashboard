import * as electronMain from 'electron/main';
import * as electronCommon from 'electron/common';
import { isAllowedUrl, normalizeHttpUrl } from './security';
import { SessionManager } from './session-manager';
import {
  type AppliedBoundsAction,
  computeVisibleBounds,
  getHiddenBounds,
  getTraceSignature,
  isSameBounds,
  partitionBoundsItems
} from './tile-manager-bounds';
import {
  decidePopupAction,
  getUrlHostname as getPolicyHostname,
  isGoogleOAuthHost as isGoogleOAuthPolicyHost,
  isXOrTwitterHost as isXOrTwitterPolicyHost,
  isXRuntimeByAllowedHosts as isXRuntimeByPolicyHosts,
  normalizePopupMode,
  normalizeTilePermissions,
  normalizeTileViewMode,
  shouldRelaxPopupAllowlist as shouldRelaxPopupAllowlistForRuntime,
  stripElectronTokenFromUserAgent
} from './tile-manager-policy';
import {
  DEFAULT_SHORTCUT_BINDINGS,
  findShortcutCommandForBeforeInput,
  normalizeShortcutBindings
} from '../shared/shortcuts';
import type {
  AppPermission,
  AppPopupMode,
  BoundsBatchItem,
  ShortcutBindings,
  ShortcutCommandId,
  TileBoundsBatchPayload,
  TileControlPayload,
  TileCreatePayload,
  TileEventMessage,
  TileNavigatePayload,
  TileViewMode
} from '../shared/types';

type TileEventEmitter = (event: TileEventMessage) => void;
type StatusEmitter = (message: string, level?: 'info' | 'warn' | 'error') => void;
type ShortcutCommandEmitter = (commandId: ShortcutCommandId) => void;
const { WebContentsView } = electronMain;
const { shell } = electronCommon;

type WindowGetter = () => electronMain.BrowserWindow | null;

interface TileRuntime {
  tileId: string;
  appId: string;
  allowedHosts: string[];
  permissions: Set<AppPermission>;
  popupMode: AppPopupMode;
  viewMode: TileViewMode;
  webContentsId: number;
  view: electronMain.WebContentsView;
  lastBounds: electronMain.Rectangle;
  lastVisible: boolean;
  currentUrl: string;
  autoFitPending: boolean;
  popupWindows: Set<electronMain.BrowserWindow>;
  relatedWebContentsIds: Set<number>;
}

interface AppliedBoundsTrace {
  tileId: string;
  action: AppliedBoundsAction;
  input: BoundsBatchItem;
  applied: BoundsBatchItem;
  clamped: boolean;
  changed: boolean;
}

function isTruthyFlag(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

const MOBILE_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const MOBILE_DEVICE_EMULATION: electronMain.Parameters = {
  screenPosition: 'mobile',
  screenSize: { width: 390, height: 844 },
  viewPosition: { x: 0, y: 0 },
  deviceScaleFactor: 3,
  viewSize: { width: 390, height: 844 },
  scale: 1
};
const OAUTH_COMPAT_PERMISSION_NAMES = new Set<string>([
  'identity-credentials-get',
  'publickey-credentials-get',
  'storage-access',
  'top-level-storage-access'
]);

export class TileManager {
  private readonly tiles = new Map<string, TileRuntime>();
  private static readonly MIN_ZOOM = 0.5;
  private static readonly MAX_ZOOM = 2.5;
  private static readonly ZOOM_STEP = 0.1;
  private readonly debugBoundsEnabled = isTruthyFlag(process.env.DASHBOARD_DEBUG_BOUNDS);
  private readonly debugOAuthEnabled = isTruthyFlag(process.env.DASHBOARD_DEBUG_OAUTH);
  private boundsBatchSeq = 0;
  private readonly lastAppliedByTile = new Map<string, string>();
  private readonly tileIdByWebContentsId = new Map<number, string>();
  private readonly baseUserAgentByWebContentsId = new Map<number, string>();
  private readonly mobileEmulationEnabledByWebContentsId = new Map<number, boolean>();
  private shortcutBindings: ShortcutBindings = { ...DEFAULT_SHORTCUT_BINDINGS };
  private modalVisibilityOpen = false;
  private scrollSurfaceSuspended = false;

  constructor(
    private readonly getWindow: WindowGetter,
    private readonly sessionManager: SessionManager,
    private readonly emitTileEvent: TileEventEmitter,
    private readonly emitStatus: StatusEmitter,
    private readonly emitShortcutCommand: ShortcutCommandEmitter
  ) {}

  createTile(payload: TileCreatePayload, allowedHosts: string[]): void {
    this.removeTile(payload.tileId);

    const win = this.getWindow();
    if (!win || win.isDestroyed()) {
      return;
    }

    const tileView = new WebContentsView({
      webPreferences: {
        session: this.sessionManager.getSession(),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true
      }
    });

    const runtime: TileRuntime = {
      tileId: payload.tileId,
      appId: payload.appId,
      allowedHosts,
      permissions: new Set(normalizeTilePermissions(payload.permissions)),
      popupMode: normalizePopupMode(payload.popupMode),
      viewMode: normalizeTileViewMode(payload.viewMode),
      webContentsId: tileView.webContents.id,
      view: tileView,
      lastBounds: { x: 0, y: 0, width: 0, height: 0 },
      lastVisible: false,
      currentUrl: payload.url,
      autoFitPending: true,
      popupWindows: new Set<electronMain.BrowserWindow>(),
      relatedWebContentsIds: new Set<number>([tileView.webContents.id])
    };

    this.attachTileEvents(runtime);
    this.baseUserAgentByWebContentsId.set(tileView.webContents.id, tileView.webContents.getUserAgent());
    runtime.view.webContents.zoomFactor = 1;

    tileView.setBounds(runtime.lastBounds);
    tileView.setVisible(false);
    win.contentView.addChildView(tileView);

    this.tiles.set(payload.tileId, runtime);
    this.tileIdByWebContentsId.set(runtime.webContentsId, runtime.tileId);
    void this.loadTileUrl(runtime, payload.url);
  }

  removeTile(tileId: string): void {
    const runtime = this.tiles.get(tileId);
    if (!runtime) {
      return;
    }

    for (const popupWindow of runtime.popupWindows) {
      if (!popupWindow.isDestroyed()) {
        popupWindow.close();
      }
    }
    runtime.popupWindows.clear();

    const win = this.getWindow();
    if (win && !win.isDestroyed()) {
      try {
        win.contentView.removeChildView(runtime.view);
      } catch {
        // Ignore detach errors from already-detached views.
      }
    }

    runtime.view.webContents.removeAllListeners();
    if (!runtime.view.webContents.isDestroyed()) {
      runtime.view.webContents.close({ waitForBeforeUnload: false });
    }

    this.tiles.delete(tileId);
    for (const webContentsId of runtime.relatedWebContentsIds) {
      this.tileIdByWebContentsId.delete(webContentsId);
      this.baseUserAgentByWebContentsId.delete(webContentsId);
      this.mobileEmulationEnabledByWebContentsId.delete(webContentsId);
    }
    this.lastAppliedByTile.delete(tileId);
  }

  updateShortcutBindings(bindings: Partial<Record<ShortcutCommandId, string>> | null | undefined): void {
    this.shortcutBindings = normalizeShortcutBindings(bindings);
  }

  setModalVisibility(open: boolean): void {
    if (this.modalVisibilityOpen === open) {
      return;
    }

    this.modalVisibilityOpen = open;
    this.refreshAllRuntimeVisibility();
  }

  setScrollSurfaceSuspended(open: boolean): void {
    if (this.scrollSurfaceSuspended === open) {
      return;
    }

    this.scrollSurfaceSuspended = open;
    this.refreshAllRuntimeVisibility();
  }

  isPermissionAllowedForWebContents(
    webContentsId: number,
    permission: string,
    requestingOrigin?: string
  ): boolean {
    const tileId = this.tileIdByWebContentsId.get(webContentsId);
    if (!tileId) {
      return false;
    }

    const runtime = this.tiles.get(tileId);
    if (!runtime) {
      return false;
    }

    const normalizedPermission = permission as AppPermission;
    const isOAuthCompatPermission =
      this.shouldRelaxPopupAllowlist(runtime) &&
      OAUTH_COMPAT_PERMISSION_NAMES.has(String(permission).trim().toLowerCase());
    if (!runtime.permissions.has(normalizedPermission) && !isOAuthCompatPermission) {
      return false;
    }

    if (requestingOrigin && /^https?:/i.test(requestingOrigin)) {
      if (this.shouldRelaxPopupAllowlist(runtime)) {
        return true;
      }
      return isAllowedUrl(requestingOrigin, runtime.allowedHosts);
    }

    return true;
  }

  navigateTile(payload: TileNavigatePayload): void {
    const runtime = this.tiles.get(payload.tileId);
    if (!runtime) {
      return;
    }

    void this.loadTileUrl(runtime, payload.url);
  }

  controlTile(payload: TileControlPayload): void {
    const runtime = this.tiles.get(payload.tileId);
    if (!runtime) {
      return;
    }

    const webContents = runtime.view.webContents;
    if (webContents.isDestroyed()) {
      return;
    }

    switch (payload.action) {
      case 'back': {
        if (webContents.navigationHistory.canGoBack()) {
          webContents.navigationHistory.goBack();
        }
        break;
      }
      case 'forward': {
        if (webContents.navigationHistory.canGoForward()) {
          webContents.navigationHistory.goForward();
        }
        break;
      }
      case 'reload': {
        webContents.reload();
        break;
      }
      case 'openExternal': {
        if (runtime.currentUrl) {
          void this.openExternal(runtime.currentUrl);
        }
        break;
      }
      case 'zoomIn': {
        this.adjustZoom(runtime, TileManager.ZOOM_STEP);
        break;
      }
      case 'zoomOut': {
        this.adjustZoom(runtime, -TileManager.ZOOM_STEP);
        break;
      }
      case 'zoomReset': {
        this.setZoom(runtime, 1);
        break;
      }
      case 'zoomFit': {
        void this.fitToTileWidth(runtime);
        break;
      }
      case 'setViewDesktop': {
        this.setTileViewMode(runtime, 'desktop');
        break;
      }
      case 'setViewMobile': {
        this.setTileViewMode(runtime, 'mobile');
        break;
      }
      default:
        break;
    }
  }

  applyBoundsBatch(payload: TileBoundsBatchPayload): void {
    const win = this.getWindow();
    if (!win || win.isDestroyed()) {
      return;
    }

    const { hiddenItems, visibleItems } = partitionBoundsItems(payload.items);
    const contentBounds = visibleItems.length > 0 ? win.getContentBounds() : null;
    this.boundsBatchSeq += 1;
    const batchSeq = this.boundsBatchSeq;
    let changedCount = 0;

    for (const item of hiddenItems) {
      const trace = this.applyBounds(item, batchSeq, win, contentBounds);
      if (trace?.changed) {
        changedCount += 1;
      }
    }

    for (const item of visibleItems) {
      const trace = this.applyBounds(item, batchSeq, win, contentBounds);
      if (trace?.changed) {
        changedCount += 1;
      }
    }

    if (this.debugBoundsEnabled) {
      console.log(
        `[bounds] stage=main-apply batchSeq=${batchSeq} items=${payload.items.length} hiddenInput=${hiddenItems.length} visibleInput=${visibleItems.length} changed=${changedCount}`
      );
    }
  }

  clearAll(): void {
    for (const tileId of [...this.tiles.keys()]) {
      this.removeTile(tileId);
    }
  }

  private setTileViewMode(runtime: TileRuntime, nextMode: TileViewMode): void {
    if (runtime.viewMode === nextMode) {
      return;
    }

    runtime.viewMode = nextMode;
    const mainContents = runtime.view.webContents;
    if (!mainContents.isDestroyed()) {
      this.maybeApplyOAuthCompatibleUserAgent(runtime, mainContents);
      mainContents.reload();
    }

    for (const popupWindow of runtime.popupWindows) {
      if (popupWindow.isDestroyed()) {
        continue;
      }
      const popupContents = popupWindow.webContents;
      if (popupContents.isDestroyed()) {
        continue;
      }
      this.maybeApplyOAuthCompatibleUserAgent(runtime, popupContents);
    }

    this.emitStatus(`${runtime.appId} view mode: ${nextMode}`);
  }

  private async loadTileUrl(runtime: TileRuntime, url: string): Promise<void> {
    const normalizedUrl = normalizeHttpUrl(url);
    if (!normalizedUrl) {
      this.emitTileEvent({
        tileId: runtime.tileId,
        type: 'error',
        data: `Invalid URL: ${url}`
      });
      return;
    }

    if (!isAllowedUrl(normalizedUrl, runtime.allowedHosts)) {
      this.emitTileEvent({
        tileId: runtime.tileId,
        type: 'error',
        data: `Blocked navigation to non-allowlisted URL: ${normalizedUrl}`
      });
      this.emitPolicyBlocked(runtime, normalizedUrl, 'load');
      return;
    }

    runtime.currentUrl = normalizedUrl;
    runtime.autoFitPending = true;
    try {
      await runtime.view.webContents.loadURL(normalizedUrl);
    } catch (error) {
      this.emitTileEvent({
        tileId: runtime.tileId,
        type: 'error',
        data: `Failed to load URL: ${(error as Error).message}`
      });
    }
  }

  private applyBounds(
    item: BoundsBatchItem,
    batchSeq: number,
    win: electronMain.BrowserWindow,
    contentBounds: electronMain.Rectangle | null
  ): AppliedBoundsTrace | null {
    const runtime = this.tiles.get(item.tileId);
    if (!runtime) {
      return null;
    }

    const hiddenBounds = getHiddenBounds();

    if (item.visible && item.width > 0 && item.height > 0) {
      const nextContentBounds = contentBounds ?? win.getContentBounds();
      const visibleBounds = computeVisibleBounds(item, nextContentBounds);
      const bounds = visibleBounds.bounds;

      if (bounds.width <= 0 || bounds.height <= 0) {
        if (!isSameBounds(runtime.lastBounds, hiddenBounds)) {
          runtime.view.setBounds(hiddenBounds);
          runtime.lastBounds = hiddenBounds;
        }
        this.setRuntimeVisibility(runtime, false);
        return this.finalizeBoundsTrace(batchSeq, {
          tileId: item.tileId,
          action: 'hidden-zero',
          input: item,
          applied: {
            tileId: item.tileId,
            x: hiddenBounds.x,
            y: hiddenBounds.y,
            width: hiddenBounds.width,
            height: hiddenBounds.height,
            visible: false
          },
          clamped: true
        });
      }

      if (visibleBounds.isOutsideViewport) {
        if (!isSameBounds(runtime.lastBounds, hiddenBounds)) {
          runtime.view.setBounds(hiddenBounds);
          runtime.lastBounds = hiddenBounds;
        }
        this.setRuntimeVisibility(runtime, false);
        return this.finalizeBoundsTrace(batchSeq, {
          tileId: item.tileId,
          action: 'hidden-offscreen',
          input: item,
          applied: {
            tileId: item.tileId,
            x: hiddenBounds.x,
            y: hiddenBounds.y,
            width: hiddenBounds.width,
            height: hiddenBounds.height,
            visible: false
          },
          clamped: false
        });
      }

      if (!isSameBounds(runtime.lastBounds, bounds)) {
        runtime.view.setBounds(bounds);
        runtime.lastBounds = bounds;
      }

      if (this.modalVisibilityOpen) {
        this.setRuntimeVisibility(runtime, false);
        return this.finalizeBoundsTrace(batchSeq, {
          tileId: item.tileId,
          action: 'hidden-overlay',
          input: item,
          applied: {
            tileId: item.tileId,
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            visible: false
          },
          clamped:
            bounds.width !== visibleBounds.roundedWidth ||
            bounds.height !== visibleBounds.roundedHeight
        });
      }

      if (this.scrollSurfaceSuspended) {
        this.setRuntimeVisibility(runtime, false);
        return this.finalizeBoundsTrace(batchSeq, {
          tileId: item.tileId,
          action: 'hidden-suspended',
          input: item,
          applied: {
            tileId: item.tileId,
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            visible: false
          },
          clamped:
            bounds.width !== visibleBounds.roundedWidth ||
            bounds.height !== visibleBounds.roundedHeight
        });
      }

      this.setRuntimeVisibility(runtime, true);
      if (runtime.autoFitPending) {
        runtime.autoFitPending = false;
        void this.fitToTileWidth(runtime);
      }
      return this.finalizeBoundsTrace(batchSeq, {
        tileId: item.tileId,
        action: 'visible',
        input: item,
        applied: {
          tileId: item.tileId,
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          visible: true
        },
        clamped:
          bounds.width !== visibleBounds.roundedWidth ||
          bounds.height !== visibleBounds.roundedHeight
      });
    }

    if (!isSameBounds(runtime.lastBounds, hiddenBounds)) {
      runtime.view.setBounds(hiddenBounds);
      runtime.lastBounds = hiddenBounds;
    }
    this.setRuntimeVisibility(runtime, false);
    return this.finalizeBoundsTrace(batchSeq, {
      tileId: item.tileId,
      action: 'hidden-explicit',
      input: item,
      applied: {
        tileId: item.tileId,
        x: hiddenBounds.x,
        y: hiddenBounds.y,
        width: hiddenBounds.width,
        height: hiddenBounds.height,
        visible: false
      },
      clamped: false
    });
  }

  private finalizeBoundsTrace(
    batchSeq: number,
    trace: Omit<AppliedBoundsTrace, 'changed'>
  ): AppliedBoundsTrace {
    const nextSignature = getTraceSignature(trace);
    const previousSignature = this.lastAppliedByTile.get(trace.tileId);
    const changed = previousSignature !== nextSignature;
    this.lastAppliedByTile.set(trace.tileId, nextSignature);

    if (this.debugBoundsEnabled && changed) {
      const input = trace.input;
      const applied = trace.applied;
      console.log(
        `[bounds] stage=main-apply batchSeq=${batchSeq} tileId=${trace.tileId} input=(x:${input.x},y:${input.y},w:${input.width},h:${input.height},visible:${input.visible ? '1' : '0'}) applied=(x:${applied.x},y:${applied.y},w:${applied.width},h:${applied.height},visible:${applied.visible ? '1' : '0'}) action=${trace.action} clamped=${trace.clamped ? '1' : '0'} changed=1`
      );
    }

    return {
      ...trace,
      changed
    };
  }

  private setRuntimeVisibility(runtime: TileRuntime, visible: boolean): void {
    if (runtime.lastVisible === visible) {
      return;
    }
    runtime.view.setVisible(visible);
    runtime.lastVisible = visible;
  }

  private refreshAllRuntimeVisibility(): void {
    for (const runtime of this.tiles.values()) {
      if (runtime.view.webContents.isDestroyed()) {
        continue;
      }
      this.refreshRuntimeVisibility(runtime);
    }
  }

  private refreshRuntimeVisibility(runtime: TileRuntime): void {
    const shouldShow =
      !this.modalVisibilityOpen &&
      !this.scrollSurfaceSuspended &&
      runtime.lastBounds.width > 0 &&
      runtime.lastBounds.height > 0;

    this.setRuntimeVisibility(runtime, shouldShow);
    if (shouldShow && runtime.autoFitPending) {
      runtime.autoFitPending = false;
      void this.fitToTileWidth(runtime);
    }
  }

  private getPopupWindowOptions(): electronMain.BrowserWindowConstructorOptions {
    const parentWindow = this.getWindow();
    return {
      width: 520,
      height: 760,
      minWidth: 420,
      minHeight: 520,
      show: true,
      autoHideMenuBar: true,
      parent: parentWindow && !parentWindow.isDestroyed() ? parentWindow : undefined,
      backgroundColor: '#ffffff',
      webPreferences: {
        session: this.sessionManager.getSession(),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        safeDialogs: true
      }
    };
  }

  private getUrlHostname(url: string): string | null {
    return getPolicyHostname(url);
  }

  private isXOrTwitterHost(host: string): boolean {
    return isXOrTwitterPolicyHost(host);
  }

  private isGoogleOAuthHost(host: string): boolean {
    return isGoogleOAuthPolicyHost(host);
  }

  private maybeLogOAuthDebug(message: string): void {
    if (!this.debugOAuthEnabled) {
      return;
    }
    console.log(`[oauth] ${message}`);
  }

  private maybeForwardPopupOAuthReturn(
    runtime: TileRuntime,
    popupContents: electronMain.WebContents,
    url: string,
    source: string
  ): boolean {
    if (!this.shouldRelaxPopupAllowlist(runtime)) {
      return false;
    }

    const normalizedUrl = normalizeHttpUrl(url);
    if (!normalizedUrl) {
      return false;
    }

    const host = this.getUrlHostname(normalizedUrl);
    if (!host || !this.isXOrTwitterHost(host)) {
      return false;
    }

    const tileContents = runtime.view.webContents;
    if (tileContents.isDestroyed()) {
      return false;
    }

    this.maybeLogOAuthDebug(
      `forwarding popup OAuth return tileId=${runtime.tileId} source=${source} url=${normalizedUrl}`
    );

    runtime.currentUrl = normalizedUrl;
    void tileContents.loadURL(normalizedUrl).catch((error) => {
      this.emitTileEvent({
        tileId: runtime.tileId,
        type: 'error',
        data: `Failed to complete OAuth return from popup: ${(error as Error).message}`
      });
    });

    if (!popupContents.isDestroyed()) {
      popupContents.close();
    }

    return true;
  }

  private isXRuntime(runtime: TileRuntime): boolean {
    return isXRuntimeByPolicyHosts(runtime.allowedHosts);
  }

  private maybeApplyOAuthCompatibleUserAgent(
    runtime: TileRuntime,
    webContents: electronMain.WebContents
  ): void {
    const webContentsId = webContents.id;
    if (!this.baseUserAgentByWebContentsId.has(webContentsId)) {
      this.baseUserAgentByWebContentsId.set(webContentsId, webContents.getUserAgent());
    }

    if (runtime.viewMode === 'mobile') {
      webContents.setUserAgent(MOBILE_USER_AGENT);
      webContents.enableDeviceEmulation(MOBILE_DEVICE_EMULATION);
      this.mobileEmulationEnabledByWebContentsId.set(webContentsId, true);
      return;
    }

    if (this.mobileEmulationEnabledByWebContentsId.get(webContentsId)) {
      webContents.disableDeviceEmulation();
      this.mobileEmulationEnabledByWebContentsId.set(webContentsId, false);
    }
    const baseUserAgent = this.baseUserAgentByWebContentsId.get(webContentsId) ?? webContents.getUserAgent();
    if (!this.isXRuntime(runtime)) {
      if (webContents.getUserAgent() !== baseUserAgent) {
        webContents.setUserAgent(baseUserAgent);
      }
      return;
    }

    const compatUserAgent = stripElectronTokenFromUserAgent(baseUserAgent);
    if (compatUserAgent && compatUserAgent !== webContents.getUserAgent()) {
      webContents.setUserAgent(compatUserAgent);
    }
  }

  private shouldRelaxPopupAllowlist(runtime: TileRuntime): boolean {
    return shouldRelaxPopupAllowlistForRuntime(runtime.popupMode, runtime.allowedHosts);
  }

  private handleWindowOpen(runtime: TileRuntime, details: any): { action: 'allow'; overrideBrowserWindowOptions: electronMain.BrowserWindowConstructorOptions } | { action: 'deny' } {
    const nextUrlRaw = String(details?.url ?? '').trim();
    const normalizedUrl = normalizeHttpUrl(nextUrlRaw);
    const popupDecision = decidePopupAction({
      popupMode: runtime.popupMode,
      normalizedUrl,
      hasUserGesture: Boolean(details?.userGesture),
      isAllowlistedUrl: normalizedUrl ? isAllowedUrl(normalizedUrl, runtime.allowedHosts) : false,
      relaxAllowlist: this.shouldRelaxPopupAllowlist(runtime),
      isBlankPopup: nextUrlRaw === '' || nextUrlRaw === 'about:blank'
    });

    if (popupDecision === 'allow') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: this.getPopupWindowOptions()
      };
    }

    if (popupDecision === 'external' && normalizedUrl) {
      void this.openExternal(normalizedUrl);
      return { action: 'deny' };
    }

    if (normalizedUrl) {
      this.emitPolicyBlocked(runtime, normalizedUrl, 'popup');
    }
    return { action: 'deny' };
  }

  private attachPopupNavigationPolicy(
    runtime: TileRuntime,
    popupContents: electronMain.WebContents
  ): void {
    let sawGoogleOAuthHost = false;
    let oauthReturnForwarded = false;

    const trackPopupUrl = (rawUrl: unknown, source: string): void => {
      if (oauthReturnForwarded || !this.shouldRelaxPopupAllowlist(runtime)) {
        return;
      }

      const normalizedUrl = normalizeHttpUrl(String(rawUrl ?? '').trim());
      if (!normalizedUrl) {
        return;
      }

      const host = this.getUrlHostname(normalizedUrl);
      if (!host) {
        return;
      }

      if (this.isGoogleOAuthHost(host)) {
        sawGoogleOAuthHost = true;
        this.maybeLogOAuthDebug(
          `popup reached Google OAuth host tileId=${runtime.tileId} source=${source} url=${normalizedUrl}`
        );
        return;
      }

      if (!sawGoogleOAuthHost) {
        return;
      }

      if (this.isXOrTwitterHost(host)) {
        oauthReturnForwarded = this.maybeForwardPopupOAuthReturn(
          runtime,
          popupContents,
          normalizedUrl,
          source
        );
      }
    };

    popupContents.setWindowOpenHandler((details: any) => this.handleWindowOpen(runtime, details));
    popupContents.on('did-create-window', (childWindow: any) => {
      this.registerPopupWindow(runtime, childWindow as electronMain.BrowserWindow);
    });

    popupContents.on('will-navigate', (event: any, details: any) => {
      const nextUrl = typeof details === 'string' ? details : details.url;
      const isMainFrame = typeof details === 'string' ? true : details.isMainFrame;
      if (!isMainFrame) {
        return;
      }
      trackPopupUrl(nextUrl, 'will-navigate');

      const nextUrlRaw = String(nextUrl ?? '').trim();
      const isAboutBlank =
        !nextUrlRaw || nextUrlRaw === 'about:blank' || nextUrlRaw.startsWith('about:blank#');
      if (isAboutBlank) {
        return;
      }

      const normalizedUrl = normalizeHttpUrl(nextUrlRaw);
      if (!normalizedUrl) {
        if (this.shouldRelaxPopupAllowlist(runtime)) {
          return;
        }
        event.preventDefault();
        return;
      }

      if (!this.shouldRelaxPopupAllowlist(runtime) && !isAllowedUrl(normalizedUrl, runtime.allowedHosts)) {
        event.preventDefault();
        this.emitPolicyBlocked(runtime, normalizedUrl, 'navigation');
      }
    });

    popupContents.on('will-redirect', (event: any, details: any) => {
      const nextUrl = typeof details === 'string' ? details : details.url;
      const isMainFrame = typeof details === 'string' ? true : details.isMainFrame;
      if (!isMainFrame) {
        return;
      }
      trackPopupUrl(nextUrl, 'will-redirect');

      const nextUrlRaw = String(nextUrl ?? '').trim();
      const isAboutBlank =
        !nextUrlRaw || nextUrlRaw === 'about:blank' || nextUrlRaw.startsWith('about:blank#');
      if (isAboutBlank) {
        return;
      }

      const normalizedUrl = normalizeHttpUrl(nextUrlRaw);
      if (!normalizedUrl) {
        if (this.shouldRelaxPopupAllowlist(runtime)) {
          return;
        }
        event.preventDefault();
        return;
      }

      if (!this.shouldRelaxPopupAllowlist(runtime) && !isAllowedUrl(normalizedUrl, runtime.allowedHosts)) {
        event.preventDefault();
        this.emitPolicyBlocked(runtime, normalizedUrl, 'redirect');
      }
    });

    popupContents.on('did-navigate', (_event: any, navigatedUrl: string) => {
      trackPopupUrl(navigatedUrl, 'did-navigate');
    });
  }

  private registerPopupWindow(runtime: TileRuntime, popupWindow: electronMain.BrowserWindow): void {
    const popupContents = popupWindow.webContents;
    const popupWebContentsId = popupContents.id;

    this.maybeApplyOAuthCompatibleUserAgent(runtime, popupContents);
    runtime.popupWindows.add(popupWindow);
    runtime.relatedWebContentsIds.add(popupWebContentsId);
    this.tileIdByWebContentsId.set(popupWebContentsId, runtime.tileId);
    this.attachPopupNavigationPolicy(runtime, popupContents);

    const cleanup = () => {
      runtime.popupWindows.delete(popupWindow);
      runtime.relatedWebContentsIds.delete(popupWebContentsId);
      this.tileIdByWebContentsId.delete(popupWebContentsId);
      this.baseUserAgentByWebContentsId.delete(popupWebContentsId);
      this.mobileEmulationEnabledByWebContentsId.delete(popupWebContentsId);
    };
    popupContents.once('destroyed', cleanup);
    popupWindow.once('closed', () => {
      cleanup();
    });
  }

  private attachTileEvents(runtime: TileRuntime): void {
    const webContents = runtime.view.webContents;

    this.maybeApplyOAuthCompatibleUserAgent(runtime, webContents);
    webContents.setWindowOpenHandler((details: any) => this.handleWindowOpen(runtime, details));
    webContents.on('did-create-window', (popupWindow: any) => {
      this.registerPopupWindow(runtime, popupWindow as electronMain.BrowserWindow);
    });

    webContents.on('will-navigate', (event: any, details: any) => {
      const nextUrl = typeof details === 'string' ? details : details.url;
      const isMainFrame = typeof details === 'string' ? true : details.isMainFrame;
      if (!isMainFrame) {
        return;
      }

      if (!isAllowedUrl(nextUrl, runtime.allowedHosts)) {
        event.preventDefault();
        this.emitTileEvent({
          tileId: runtime.tileId,
          type: 'error',
          data: `Blocked navigation to non-allowlisted URL: ${nextUrl}`
        });
        this.emitPolicyBlocked(runtime, nextUrl, 'navigation');
      }
    });

    webContents.on('will-redirect', (event: any, details: any) => {
      const nextUrl = typeof details === 'string' ? details : details.url;
      const isMainFrame = typeof details === 'string' ? true : details.isMainFrame;
      if (!isMainFrame) {
        return;
      }

      if (!isAllowedUrl(nextUrl, runtime.allowedHosts)) {
        event.preventDefault();
        this.emitTileEvent({
          tileId: runtime.tileId,
          type: 'error',
          data: `Blocked redirect to non-allowlisted URL: ${nextUrl}`
        });
        this.emitPolicyBlocked(runtime, nextUrl, 'redirect');
      }
    });

    webContents.on('did-start-loading', () => {
      this.emitTileEvent({
        tileId: runtime.tileId,
        type: 'loading',
        data: true
      });
    });

    webContents.on('did-stop-loading', () => {
      this.emitTileEvent({
        tileId: runtime.tileId,
        type: 'loading',
        data: false
      });

      if (runtime.autoFitPending) {
        runtime.autoFitPending = false;
        void this.fitToTileWidth(runtime);
      }
    });

    webContents.on('before-input-event', (event: any, input: any) => {
      if (input.type !== 'keyDown') {
        return;
      }

      const key = String(input.key ?? '').toLowerCase();
      const isModifierPressed = Boolean(input.control || input.meta);
      const isPasteShortcut =
        isModifierPressed && !input.alt && key === 'v';
      const isShiftInsertPaste =
        Boolean(input.shift) && !input.alt && !isModifierPressed && key === 'insert';
      if (isPasteShortcut || isShiftInsertPaste) {
        event.preventDefault();
        webContents.paste();
        console.log(
          `[input] stage=tile-paste-fallback tileId=${runtime.tileId} appId=${runtime.appId} shortcut=${isPasteShortcut ? 'mod+v' : 'shift+insert'}`
        );
        return;
      }

      const shortcutCommandId = findShortcutCommandForBeforeInput(this.shortcutBindings, input);
      if (shortcutCommandId) {
        event.preventDefault();
        this.emitShortcutCommand(shortcutCommandId);
        return;
      }

      if (!isModifierPressed) {
        return;
      }

      if (key === '+' || key === '=' || key === 'add') {
        event.preventDefault();
        this.adjustZoom(runtime, TileManager.ZOOM_STEP);
        return;
      }

      if (key === '-' || key === '_' || key === 'subtract') {
        event.preventDefault();
        this.adjustZoom(runtime, -TileManager.ZOOM_STEP);
        return;
      }

      if (key === '0') {
        event.preventDefault();
        this.setZoom(runtime, 1);
      }
    });

    webContents.on('did-navigate', (_event: any, url: string) => {
      runtime.currentUrl = url;
      this.emitTileEvent({
        tileId: runtime.tileId,
        type: 'did-navigate',
        data: { url }
      });
    });

    webContents.on('page-title-updated', (event: any, title: string) => {
      event.preventDefault();
      this.emitTileEvent({
        tileId: runtime.tileId,
        type: 'title-updated',
        data: { title }
      });
    });

    webContents.on('did-fail-load', (_event: any, errorCode: number, errorDescription: string, validatedURL: string, isMainFrame: boolean) => {
      if (!isMainFrame) {
        return;
      }

      this.emitTileEvent({
        tileId: runtime.tileId,
        type: 'error',
        data: `Load failure ${errorCode} (${errorDescription}) for ${validatedURL}`
      });
    });

    webContents.on('render-process-gone', (_event: any, details: any) => {
      this.emitTileEvent({
        tileId: runtime.tileId,
        type: 'error',
        data: `Renderer process crashed: ${details.reason}`
      });
    });
  }

  private emitCategorizedStatus(
    category: 'tile-runtime' | 'tile-popup' | 'tile-policy' | 'tile-bounds',
    message: string,
    level: 'info' | 'warn' | 'error' = 'info'
  ): void {
    this.emitStatus(`[${category}] ${message}`, level);
  }

  private async openExternal(url: string): Promise<void> {
    const normalizedUrl = normalizeHttpUrl(url);
    if (!normalizedUrl) {
      this.emitCategorizedStatus('tile-popup', `Blocked non-http URL: ${url}`, 'warn');
      return;
    }

    try {
      await shell.openExternal(normalizedUrl);
    } catch (error) {
      this.emitCategorizedStatus(
        'tile-popup',
        `Failed to open external URL ${normalizedUrl}: ${(error as Error).message}`,
        'warn'
      );
    }
  }

  private emitPolicyBlocked(
    runtime: TileRuntime,
    url: string,
    reason: 'load' | 'navigation' | 'redirect' | 'popup'
  ): void {
    const normalizedUrl = normalizeHttpUrl(url);
    if (!normalizedUrl) {
      return;
    }

    this.emitTileEvent({
      tileId: runtime.tileId,
      type: 'policy-blocked',
      data: {
        url: normalizedUrl,
        reason,
        appId: runtime.appId,
        category: 'tile-policy'
      }
    });
    this.emitCategorizedStatus(
      'tile-policy',
      `Blocked ${reason} for ${runtime.appId}: ${normalizedUrl}`,
      'warn'
    );
  }

  private adjustZoom(runtime: TileRuntime, delta: number): void {
    const current = runtime.view.webContents.zoomFactor;
    this.setZoom(runtime, current + delta);
  }

  private setZoom(runtime: TileRuntime, nextZoom: number): void {
    const clamped = Math.max(TileManager.MIN_ZOOM, Math.min(TileManager.MAX_ZOOM, nextZoom));
    const rounded = Math.round(clamped * 100) / 100;
    runtime.view.webContents.zoomFactor = rounded;
    this.emitStatus(`${runtime.appId} zoom: ${Math.round(rounded * 100)}%`);
  }

  private async fitToTileWidth(runtime: TileRuntime): Promise<void> {
    const webContents = runtime.view.webContents;
    if (webContents.isDestroyed()) {
      return;
    }

    const targetWidth = runtime.lastBounds.width;
    if (!targetWidth || targetWidth < 80) {
      return;
    }

    try {
      const metrics = (await webContents.executeJavaScript(
        `(() => {
          const root = document.documentElement;
          const body = document.body;
          const viewportWidth = window.innerWidth || 0;
          const rootWidth = root ? root.scrollWidth : 0;
          const bodyWidth = body ? body.scrollWidth : 0;
          const contentWidth = Math.max(viewportWidth, rootWidth, bodyWidth);
          return { contentWidth };
        })();`,
        true
      )) as { contentWidth?: number };

      const contentWidth = Number(metrics?.contentWidth ?? 0);
      if (!Number.isFinite(contentWidth) || contentWidth <= 0) {
        this.setZoom(runtime, 1);
        return;
      }

      // Keep a small gutter so scrollbar/resize edges stay accessible.
      const fitZoom = (targetWidth * 0.98) / contentWidth;
      this.setZoom(runtime, fitZoom);
    } catch {
      this.setZoom(runtime, 1);
    }
  }
}
