import type { ShortcutBindings, ShortcutCommandId } from './types';

export const SHORTCUT_COMMANDS: ShortcutCommandId[] = [
  'workspace-switch-1',
  'workspace-switch-2',
  'workspace-switch-3',
  'workspace-switch-4',
  'workspace-switch-5',
  'workspace-switch-6',
  'workspace-switch-7',
  'workspace-switch-8',
  'workspace-switch-9',
  'utility-toggle'
];

export const SHORTCUT_LABELS: Record<ShortcutCommandId, string> = {
  'workspace-switch-1': 'Switch to workspace 1',
  'workspace-switch-2': 'Switch to workspace 2',
  'workspace-switch-3': 'Switch to workspace 3',
  'workspace-switch-4': 'Switch to workspace 4',
  'workspace-switch-5': 'Switch to workspace 5',
  'workspace-switch-6': 'Switch to workspace 6',
  'workspace-switch-7': 'Switch to workspace 7',
  'workspace-switch-8': 'Switch to workspace 8',
  'workspace-switch-9': 'Switch to workspace 9',
  'utility-toggle': 'Toggle utility panel'
};

export const DEFAULT_SHORTCUT_BINDINGS: ShortcutBindings = {
  'workspace-switch-1': 'Mod+1',
  'workspace-switch-2': 'Mod+2',
  'workspace-switch-3': 'Mod+3',
  'workspace-switch-4': 'Mod+4',
  'workspace-switch-5': 'Mod+5',
  'workspace-switch-6': 'Mod+6',
  'workspace-switch-7': 'Mod+7',
  'workspace-switch-8': 'Mod+8',
  'workspace-switch-9': 'Mod+9',
  'utility-toggle': 'Mod+Shift+6'
};

const DISPLAY_ALIASES: Record<string, string> = {
  'Mod+Shift+6': 'Mod+^'
};

const NAMED_KEYS = new Set([
  'Tab',
  'Enter',
  'Escape',
  'Backspace',
  'Insert',
  'Delete',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Space'
]);

function normalizeKeyToken(key: string): string | null {
  const raw = key.trim();
  if (!raw) {
    return null;
  }

  if (raw === '^') {
    return '6';
  }

  const digitFromCodeMatch = /^digit([0-9])$/i.exec(raw);
  if (digitFromCodeMatch?.[1]) {
    return digitFromCodeMatch[1];
  }

  if (/^[0-9]$/.test(raw)) {
    return raw;
  }

  if (/^[a-z]$/i.test(raw)) {
    return raw.toUpperCase();
  }

  const compact = raw.replace(/[\s_-]+/g, '');
  const named = [...NAMED_KEYS].find((candidate) => candidate.toLowerCase() === compact.toLowerCase());
  if (named) {
    return named;
  }

  return null;
}

function canonicalizeBindingParts(mod: boolean, alt: boolean, shift: boolean, key: string): string {
  const parts: string[] = [];
  if (mod) {
    parts.push('Mod');
  }
  if (alt) {
    parts.push('Alt');
  }
  if (shift) {
    parts.push('Shift');
  }
  parts.push(key);
  return parts.join('+');
}

export function normalizeShortcutBinding(input: string): string | null {
  const tokens = input
    .split('+')
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    return null;
  }

  let mod = false;
  let alt = false;
  let shift = false;
  let keyToken: string | null = null;

  for (const token of tokens) {
    const lowered = token.toLowerCase();
    if (lowered === 'mod' || lowered === 'cmd' || lowered === 'command' || lowered === 'ctrl' || lowered === 'control' || lowered === 'meta') {
      mod = true;
      continue;
    }
    if (lowered === 'alt' || lowered === 'option') {
      alt = true;
      continue;
    }
    if (lowered === 'shift') {
      shift = true;
      continue;
    }
    if (keyToken) {
      return null;
    }
    keyToken = token;
  }

  if (!mod || !keyToken) {
    return null;
  }

  const normalizedKey = normalizeKeyToken(keyToken);
  if (!normalizedKey) {
    return null;
  }

  if (keyToken === '^') {
    shift = true;
  }

  return canonicalizeBindingParts(mod, alt, shift, normalizedKey);
}

function normalizeEventKey(rawKey: string, rawCode: string): string | null {
  const key = String(rawKey ?? '').trim();
  const code = String(rawCode ?? '').trim();

  if (/^Digit[0-9]$/.test(code)) {
    return code.slice(-1);
  }

  if (/^Key[A-Z]$/.test(code)) {
    return code.slice(-1).toUpperCase();
  }

  if (key === '^') {
    return '6';
  }

  if (key === 'Dead' && /^Digit[0-9]$/.test(code)) {
    return code.slice(-1);
  }

  const normalized = normalizeKeyToken(key);
  return normalized;
}

function matchBinding(
  bindings: ShortcutBindings,
  buildEventBinding: () => string | null
): ShortcutCommandId | null {
  const eventBinding = buildEventBinding();
  if (!eventBinding) {
    return null;
  }

  for (const commandId of SHORTCUT_COMMANDS) {
    if (bindings[commandId] === eventBinding) {
      return commandId;
    }
  }

  return null;
}

export function normalizeShortcutBindings(input: Partial<Record<ShortcutCommandId, string>> | null | undefined): ShortcutBindings {
  const next: ShortcutBindings = { ...DEFAULT_SHORTCUT_BINDINGS };
  if (!input) {
    return next;
  }

  for (const commandId of SHORTCUT_COMMANDS) {
    const candidate = input[commandId];
    if (typeof candidate !== 'string') {
      continue;
    }
    const normalized = normalizeShortcutBinding(candidate);
    if (!normalized) {
      continue;
    }
    next[commandId] = normalized;
  }

  return next;
}

export function formatShortcutBinding(binding: string): string {
  return DISPLAY_ALIASES[binding] ?? binding;
}

export function getWorkspaceIndexFromCommand(commandId: ShortcutCommandId): number | null {
  const match = /^workspace-switch-([1-9])$/.exec(commandId);
  if (!match?.[1]) {
    return null;
  }
  return Number.parseInt(match[1], 10);
}

export function findShortcutCommandForKeyboardEvent(
  bindings: ShortcutBindings,
  event: {
    key: string;
    code: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
  }
): ShortcutCommandId | null {
  return matchBinding(bindings, () => {
    const eventKey = normalizeEventKey(event.key, event.code);
    if (!eventKey) {
      return null;
    }
    const mod = Boolean(event.ctrlKey || event.metaKey);
    if (!mod) {
      return null;
    }
    return canonicalizeBindingParts(mod, Boolean(event.altKey), Boolean(event.shiftKey), eventKey);
  });
}

export function findShortcutCommandForBeforeInput(
  bindings: ShortcutBindings,
  input: {
    key?: string | null;
    code?: string | null;
    control?: boolean;
    meta?: boolean;
    alt?: boolean;
    shift?: boolean;
  }
): ShortcutCommandId | null {
  return matchBinding(bindings, () => {
    const eventKey = normalizeEventKey(String(input.key ?? ''), String(input.code ?? ''));
    if (!eventKey) {
      return null;
    }
    const mod = Boolean(input.control || input.meta);
    if (!mod) {
      return null;
    }
    return canonicalizeBindingParts(mod, Boolean(input.alt), Boolean(input.shift), eventKey);
  });
}
