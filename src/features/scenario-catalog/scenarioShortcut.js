export function isScenarioCatalogShortcut(event) {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.repeat || event.key?.toLowerCase() !== 's') return false;
  const target = event.target;
  // Keep native Save behavior available to text editors and active dialogs.
  return !target?.isContentEditable && !target?.closest?.('input,textarea,select,[contenteditable="true"],[role="dialog"]');
}
