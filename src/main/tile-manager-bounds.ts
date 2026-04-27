import type * as electronMain from 'electron/main';
import type { BoundsBatchItem } from '../shared/types';

export interface PartitionedBoundsItems {
  hiddenItems: BoundsBatchItem[];
  visibleItems: BoundsBatchItem[];
}

export type AppliedBoundsAction =
  | 'visible'
  | 'hidden-offscreen'
  | 'hidden-zero'
  | 'hidden-explicit'
  | 'hidden-overlay'
  | 'hidden-suspended';

export interface AppliedBoundsShape {
  action: AppliedBoundsAction;
  applied: BoundsBatchItem;
  clamped: boolean;
}

export function partitionBoundsItems(items: BoundsBatchItem[]): PartitionedBoundsItems {
  const hiddenItems: BoundsBatchItem[] = [];
  const visibleItems: BoundsBatchItem[] = [];
  for (const item of items) {
    if (item.visible && item.width > 0 && item.height > 0) {
      visibleItems.push(item);
    } else {
      hiddenItems.push(item);
    }
  }
  return {
    hiddenItems,
    visibleItems
  };
}

export function getHiddenBounds(): electronMain.Rectangle {
  return { x: 0, y: 0, width: 0, height: 0 };
}

export function isSameBounds(left: electronMain.Rectangle, right: electronMain.Rectangle): boolean {
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  );
}

export interface VisibleBoundsComputation {
  bounds: electronMain.Rectangle;
  roundedWidth: number;
  roundedHeight: number;
  isOutsideViewport: boolean;
}

export function computeVisibleBounds(
  item: BoundsBatchItem,
  contentBounds: electronMain.Rectangle
): VisibleBoundsComputation {
  const x = Math.round(item.x);
  const y = Math.round(item.y);
  const roundedWidth = Math.round(item.width);
  const roundedHeight = Math.round(item.height);
  const maxWidth = Math.max(0, contentBounds.width + Math.max(0, -x));
  const maxHeight = Math.max(0, contentBounds.height + Math.max(0, -y));
  const width = Math.max(0, Math.min(roundedWidth, maxWidth));
  const height = Math.max(0, Math.min(roundedHeight, maxHeight));
  const isOutsideViewport =
    x >= contentBounds.width ||
    y >= contentBounds.height ||
    x + width <= 0 ||
    y + height <= 0;

  return {
    bounds: {
      x,
      y,
      width,
      height
    },
    roundedWidth,
    roundedHeight,
    isOutsideViewport
  };
}

export function getTraceSignature(input: {
  action: AppliedBoundsAction;
  applied: BoundsBatchItem;
  clamped: boolean;
}): string {
  return [
    input.action,
    input.applied.x,
    input.applied.y,
    input.applied.width,
    input.applied.height,
    input.applied.visible ? '1' : '0',
    input.clamped ? '1' : '0'
  ].join(',');
}
