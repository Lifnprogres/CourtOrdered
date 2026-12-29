// A direct visit starts at the top of the page so Tab reaches the skip link.
// A page opened inside the site moves focus to its heading, so a screen reader announces it.
const landingPath = typeof window === 'undefined' ? '' : window.location.pathname;
let leftLandingPage = false;

export function openedInsideSite() {
  if (typeof window !== 'undefined' && window.location.pathname !== landingPath) leftLandingPage = true;
  return leftLandingPage;
}
