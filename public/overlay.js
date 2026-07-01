/**
 * overlay.js — stub kept for backward compatibility.
 * In the new iframe architecture, all hover/selection is handled
 * by the injected script inside the iframe (see src/routes/proxy.js).
 * This file intentionally does nothing.
 */
const Overlay = {
  init() {},
  setImage() {},
  setInteractiveElements() {},
  addHighlight() {},
  clearHighlights() {},
  clearHighlightsOnlyTemp() {},
  showInspectHighlight() {},
  lockInspectHighlight() {},
  clearLockedHighlight() {},
  nextColor() { return '#00d4ff'; },
  syncCanvasSize() {}
};
