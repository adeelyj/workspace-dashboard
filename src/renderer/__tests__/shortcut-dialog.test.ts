import { describe, expect, it } from 'vitest';
import { DEFAULT_SHORTCUT_BINDINGS } from '../../shared/shortcuts';
import { createShortcutDraftState, validateShortcutDrafts } from '../shortcut-dialog';

describe('shortcut dialog helpers', () => {
  it('creates display-friendly drafts from persisted bindings', () => {
    const drafts = createShortcutDraftState(DEFAULT_SHORTCUT_BINDINGS);

    expect(drafts['workspace-switch-1']).toBe('Mod+1');
    expect(drafts['utility-toggle']).toBe('Mod+^');
  });

  it('validates a complete set of shortcut drafts', () => {
    const result = validateShortcutDrafts(
      createShortcutDraftState({
        ...DEFAULT_SHORTCUT_BINDINGS,
        'workspace-switch-1': 'Mod+Q',
        'workspace-switch-2': 'Mod+W'
      })
    );

    expect(result.ok).toBe(true);
    expect(result.bindings?.['workspace-switch-1']).toBe('Mod+Q');
    expect(result.bindings?.['workspace-switch-2']).toBe('Mod+W');
  });

  it('rejects invalid shortcut input', () => {
    const drafts = createShortcutDraftState(DEFAULT_SHORTCUT_BINDINGS);
    drafts['workspace-switch-3'] = 'Shift+3';

    const result = validateShortcutDrafts(drafts);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('Switch to workspace 3');
  });

  it('rejects conflicting shortcut bindings', () => {
    const drafts = createShortcutDraftState(DEFAULT_SHORTCUT_BINDINGS);
    drafts['workspace-switch-2'] = drafts['workspace-switch-1'];

    const result = validateShortcutDrafts(drafts);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('Shortcut conflict');
  });
});
