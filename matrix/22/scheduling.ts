import { ɵsetDocument } from '@angular/core';

// Core 22 reads the style host even when no style host service is installed.
const styleHostOnly = Object.freeze({ head: null });
export function configurePlatform() {
  ɵsetDocument(styleHostOnly as unknown as Document);
}
export const scheduling = [];
