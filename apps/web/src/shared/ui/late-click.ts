/** Longer than the gap between two presses meant as one, shorter than a choice made on the page. */
export const LATE_CLICK_MS = 500;

/**
 * A panel just closed: the second press of a hurried double lands on the page
 * behind it — on « Supprimer », say. Presses are dropped for a moment.
 * `detail` is 0 for a click from the keyboard or a screen reader: those know
 * where they land, and pass.
 */
export function dropLateClicks(): void {
  const until = performance.now() + LATE_CLICK_MS;
  const drop = (event: MouseEvent) => {
    if (performance.now() >= until) {
      window.removeEventListener('click', drop, true);
    } else if (event.detail > 0) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  // Caught on the way down, before React or the link itself sees it.
  window.addEventListener('click', drop, true);
}
