import test from 'node:test';
import assert from 'node:assert/strict';
import { closeOnEscape, followMouse, openAfterRest } from '../lib/studio-hover.ts';

/** `panels` lists what is open in the top bar, by the attribute that shows it. */
function topbar(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const previous = ['document', 'window'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const page = Object.assign(new EventTarget(), { activeElement: null });
  for (const [name, value] of Object.entries({ document: page, window: { setTimeout, clearTimeout } })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  t.after(() => { for (const [name, old] of previous) if (old) Object.defineProperty(globalThis, name, old); else delete globalThis[name]; });
  const panels = [], bar = { querySelector: selector => panels.find(panel => selector.split(', ').includes(panel)) ?? null };
  const inside = {}, menu = { current: { contains: node => node === inside, closest: selector => selector === '.admin-topbar-actions' ? bar : null } };
  let opened = 0;
  const send = (type, values) => { const event = Object.assign(new Event(type, { cancelable: true }), values); page.dispatchEvent(event); return event; };
  /** The mouse arrives at a point. Answers how often the menu opened after each wait. */
  const arrive = (point, waits, { buttons = 0, target = menu } = {}) => {
    opened = 0;
    openAfterRest({ clientX: point, clientY: 20, buttons }, { current: undefined }, target, () => opened++);
    return waits.map(wait => { if (typeof wait === 'function') wait(); else t.mock.timers.tick(wait); return opened; });
  };
  return { panels, inside, menu, send, arrive };
}

test('a menu opens once the mouse has moved onto it and rested there', t => {
  const { send, arrive } = topbar(t), stop = followMouse();
  send('pointermove', { clientX: 10, clientY: 20 });
  assert.deepEqual(arrive(50, [119, 1, 500]), [0, 1, 1]);
  assert.deepEqual(arrive(50, [500, 500], { buttons: 1 }), [0, 0], 'not while a button is held down');
  send('pointermove', { clientX: 50, clientY: 20 });
  assert.deepEqual(arrive(50, [500, 500]), [0, 0], 'closing an editor can uncover the icon under a mouse that is not moving');
  assert.deepEqual(arrive(51, [120]), [1]);
  stop(); send('pointermove', { clientX: 60, clientY: 20 });
  assert.deepEqual(arrive(60, [120]), [1]);
});

test('a hovered menu waits for one that is closing but never covers a panel that a click opened', t => {
  const { panels, arrive } = topbar(t), free = () => { panels.length = 0; };
  for (const panel of ['[aria-expanded="true"]', '[role="alertdialog"]']) {
    panels.push(panel);
    assert.deepEqual(arrive(80, [120, free, 119, 1]), [0, 0, 0, 1], 'the menu next to it was still closing');
    panels.push(panel);
    assert.deepEqual(arrive(80, [120, 120, free, 500]), [0, 0, 0, 0], 'it does not open later on its own');
    panels.push(panel);
    assert.deepEqual(arrive(80, [120], { target: { current: { closest: () => null } } }), [1], 'the listing editor has no top bar');
    free();
  }
});

test('Escape closes a menu that does not hold the focus, and nothing behind it', t => {
  const { inside, menu, send } = topbar(t), phases = [], add = document.addEventListener.bind(document);
  document.addEventListener = (type, handler, options) => { phases.push([type, options.capture]); add(type, handler, options); };
  let closed = 0;
  const stop = closeOnEscape(menu, () => closed++);
  assert.deepEqual(phases, [['keydown', true]], 'it hears the key before the listing editor does');
  const typed = send('keydown', { key: 'a' });
  assert.deepEqual([closed, typed.defaultPrevented, typed.cancelBubble], [0, false, false]);
  document.activeElement = inside;
  assert.equal(send('keydown', { key: 'Escape' }).cancelBubble, false, 'with the focus inside, the menu handles the key itself');
  assert.equal(closed, 0);
  document.activeElement = null;
  const escape = send('keydown', { key: 'Escape' });
  assert.deepEqual([closed, escape.defaultPrevented, escape.cancelBubble], [1, true, true]);
  stop(); send('keydown', { key: 'Escape' });
  assert.equal(closed, 1);
});
