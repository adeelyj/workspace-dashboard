import type { AppCatalogEntry } from './types';

const BUILTIN_CATALOG: AppCatalogEntry[] = [
  {
    id: 'app-gmail',
    name: 'Gmail',
    icon: './icons/gmail.svg',
    defaultUrl: 'https://mail.google.com/mail/u/0/',
    allowedHosts: ['mail.google.com', 'accounts.google.com', 'google.com'],
    permissions: ['clipboard-read', 'clipboard-sanitized-write', 'notifications'],
    popupMode: 'same-tile'
  },
  {
    id: 'app-calendar',
    name: 'Calendar',
    icon: './icons/calendar.svg',
    defaultUrl: 'https://calendar.google.com/calendar/u/0/r',
    allowedHosts: ['calendar.google.com', 'accounts.google.com', 'google.com'],
    permissions: ['clipboard-read', 'clipboard-sanitized-write', 'notifications'],
    popupMode: 'same-tile'
  },
  {
    id: 'app-tasks',
    name: 'Tasks',
    icon: './icons/tasks.svg',
    defaultUrl: 'https://tasks.google.com/embed/?origin=https://calendar.google.com',
    allowedHosts: ['tasks.google.com', 'calendar.google.com', 'accounts.google.com', 'google.com'],
    permissions: ['clipboard-read', 'clipboard-sanitized-write'],
    popupMode: 'same-tile'
  },
  {
    id: 'app-notes',
    name: 'Notes',
    icon: './icons/notes.svg',
    defaultUrl: 'https://keep.google.com/',
    allowedHosts: ['keep.google.com', 'accounts.google.com', 'google.com'],
    permissions: ['clipboard-read', 'clipboard-sanitized-write'],
    popupMode: 'same-tile'
  }
];

export function createBuiltinAppCatalog(): AppCatalogEntry[] {
  return BUILTIN_CATALOG.map((entry) => ({
    ...entry,
    allowedHosts: [...entry.allowedHosts]
  }));
}
