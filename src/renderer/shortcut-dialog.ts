import {
  DEFAULT_SHORTCUT_BINDINGS,
  SHORTCUT_COMMANDS,
  SHORTCUT_LABELS,
  formatShortcutBinding,
  normalizeShortcutBinding
} from '../shared/shortcuts';
import type { ShortcutBindings, ShortcutCommandId } from '../shared/types';

export type ShortcutDraftState = Record<ShortcutCommandId, string>;

export interface ShortcutDraftValidationResult {
  ok: boolean;
  bindings?: ShortcutBindings;
  error?: string;
}

export function createShortcutDraftState(bindings: ShortcutBindings): ShortcutDraftState {
  return Object.fromEntries(
    SHORTCUT_COMMANDS.map((commandId) => [commandId, formatShortcutBinding(bindings[commandId])])
  ) as ShortcutDraftState;
}

export function validateShortcutDrafts(drafts: ShortcutDraftState): ShortcutDraftValidationResult {
  const nextBindings: ShortcutBindings = { ...DEFAULT_SHORTCUT_BINDINGS };
  const bindingToCommand = new Map<string, ShortcutCommandId>();

  for (const commandId of SHORTCUT_COMMANDS) {
    const normalized = normalizeShortcutBinding(drafts[commandId]);
    if (!normalized) {
      return {
        ok: false,
        error: `Invalid shortcut for "${SHORTCUT_LABELS[commandId]}". Use formats like Mod+1 or Mod+K.`
      };
    }

    const existingCommandId = bindingToCommand.get(normalized);
    if (existingCommandId) {
      return {
        ok: false,
        error: `Shortcut conflict between "${SHORTCUT_LABELS[existingCommandId]}" and "${SHORTCUT_LABELS[commandId]}".`
      };
    }

    bindingToCommand.set(normalized, commandId);
    nextBindings[commandId] = normalized;
  }

  return {
    ok: true,
    bindings: nextBindings
  };
}
