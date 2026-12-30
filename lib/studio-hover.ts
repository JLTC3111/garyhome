/** Milliseconds, for the menus that open on hover in the staff portal. */
export const HOVER_OPEN_DELAY = 120, HOVER_CLOSE_DELAY = 120;

type Held<Value> = { current: Value };
type Point = { clientX: number; clientY: number };
const at = ({ clientX, clientY }: Point) => `${clientX},${clientY}`;
// The page hears these events before anything on it does.
const first = { capture: true };
let lastSeen = "";

/** Remembers where the mouse is, for openAfterRest. */
export function followMouse() {
  const move = (event: PointerEvent) => { lastSeen = at(event); };
  document.addEventListener("pointermove", move, first);
  return () => document.removeEventListener("pointermove", move, first);
}

/** Opens a menu once the mouse has moved onto it and rested there, so passing over it does nothing. */
export function openAfterRest(event: Point & { buttons: number }, timer: Held<number | undefined>, menu: Held<Element | null>, open: () => void) {
  // A menu can also appear under a mouse that is not moving: closing the listing editor with its X
  // uncovers Preferences in the same corner.
  if (event.buttons || at(event) === lastSeen) return;
  // A panel that a click opened in the top bar stays in front.
  const free = () => !menu.current?.closest(".admin-topbar-actions")?.querySelector('[aria-expanded="true"], [role="alertdialog"]');
  timer.current = window.setTimeout(() => {
    if (free()) open();
    // The menu that the mouse has just left can still be closing.
    else timer.current = window.setTimeout(() => { if (free()) open(); }, HOVER_OPEN_DELAY);
  }, HOVER_OPEN_DELAY);
}

/** Lets Escape close a menu that hovering opened, which does not hold the focus. Otherwise the key would
 *  close the listing editor behind it, with everything typed there. */
export function closeOnEscape(menu: Held<Element | null>, close: () => void) {
  const key = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || menu.current?.contains(document.activeElement)) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  document.addEventListener("keydown", key, first);
  return () => document.removeEventListener("keydown", key, first);
}
