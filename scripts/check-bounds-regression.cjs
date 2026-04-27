#!/usr/bin/env node

const checklist = [
  '1) Start telemetry mode: npm run dev:debug-bounds',
  '2) Open at least 2 tiles in one workspace',
  '3) Long scroll up/down: verify no persistent overlap and offscreen hide/show works',
  '4) Resize main window while scrolled: verify alignment remains correct',
  '5) Toggle drawer while scrolled: verify no stale overlays and tiles realign',
  '6) Drag/resize a tile after scrolling: verify no post-interaction drift',
  '7) Switch workspace while scrolled: verify old views hide and new views map correctly'
];

console.log('Bounds regression checklist');
console.log('-------------------------');
for (const item of checklist) {
  console.log(item);
}
console.log('');
console.log('Record PASS/FAIL results in the release notes before shipping.');
