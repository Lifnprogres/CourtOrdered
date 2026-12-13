const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function dialogFocusable(root) {
  if (!root) return [];
  return [...root.querySelectorAll(FOCUSABLE)].filter(element => !element.closest('[hidden]'));
}

export function cycleDialogFocus(items, active, shiftKey) {
  if (!items.length) return null;
  const index = items.indexOf(active);
  if (shiftKey) return index <= 0 ? items[items.length - 1] : null;
  if (index === -1 || index === items.length - 1) return items[0];
  return null;
}
