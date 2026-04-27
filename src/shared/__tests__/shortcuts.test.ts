import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SHORTCUT_BINDINGS,
  findShortcutCommandForBeforeInput,
  findShortcutCommandForKeyboardEvent,
  formatShortcutBinding,
  normalizeShortcutBinding,
  normalizeShortcutBindings
} from '../shortcuts';

describe('shortcut helpers', () => {
  it('normalizes common binding aliases', () => {
    expect(normalizeShortcutBinding('Ctrl+Shift+6')).toBe('Mod+Shift+6');
    expect(normalizeShortcutBinding('Mod+^')).toBe('Mod+Shift+6');
    expect(formatShortcutBinding('Mod+Shift+6')).toBe('Mod+^');
  });

  it('keeps defaults when invalid bindings are provided', () => {
    const bindings = normalizeShortcutBindings({
      ...DEFAULT_SHORTCUT_BINDINGS,
      'workspace-switch-1': 'Mod+1',
      'workspace-switch-2': 'Invalid'
    });
    expect(bindings['workspace-switch-1']).toBe('Mod+1');
    expect(bindings['workspace-switch-2']).toBe(DEFAULT_SHORTCUT_BINDINGS['workspace-switch-2']);
  });

  it('matches renderer keyboard events', () => {
    const command = findShortcutCommandForKeyboardEvent(DEFAULT_SHORTCUT_BINDINGS, {
      key: '1',
      code: 'Digit1',
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false
    });
    expect(command).toBe('workspace-switch-1');
  });

  it('matches main before-input shortcuts', () => {
    const command = findShortcutCommandForBeforeInput(DEFAULT_SHORTCUT_BINDINGS, {
      key: '6',
      code: 'Digit6',
      control: true,
      shift: true,
      alt: false,
      meta: false
    });
    expect(command).toBe('utility-toggle');
  });
});
