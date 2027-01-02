// A plain click on a link opens the page inside the site. Ctrl, Cmd, Shift and Alt clicks
// keep the browser's own behavior, such as opening a new tab, so the current page stays.
export function takesPlainClick(event) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button > 0) return false;
  event.preventDefault();
  return true;
}
