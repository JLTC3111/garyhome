import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import ts from 'typescript';
import * as listingTable from '../lib/listing-table.ts';
import * as studioHover from '../lib/studio-hover.ts';

const require = createRequire(import.meta.url);
const source = ts.transpileModule(fs.readFileSync(new URL('../components/listing-column-filters.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;

// Stands in for the Radix popover, which needs a real page. As in Radix, the icon's own click runs
// first, and the popover opens or closes only if that click was not prevented.
const Filter = React.createContext(null);
const popover = {
  Popover: ({ open, onOpenChange, children }) => React.createElement(Filter.Provider, { value: { open, onOpenChange } }, children),
  PopoverTrigger({ children }) {
    const { open, onOpenChange } = React.useContext(Filter), own = children.props.onClick;
    return React.cloneElement(children, { 'aria-expanded': open, onClick: event => { own(event); if (!event.defaultPrevented) onOpenChange(!open); } });
  },
  PopoverContent({ children, ...props }) {
    const { open, onOpenChange } = React.useContext(Filter);
    return open ? React.createElement('section', { ...props, dismiss: () => onOpenChange(false) }, children) : null;
  },
};

/** The Status and Posted by filters side by side, with a mouse and a clock the test controls. */
async function filters(t) {
  let now = 0, next = 0;
  const timers = new Map(), nodes = new Map(), page = new EventTarget(), search = { name: 'search box', closest: () => null };
  page.documentElement = new EventTarget();
  page.activeElement = search;
  const globals = {
    document: page, IS_REACT_ACT_ENVIRONMENT: true,
    window: { setTimeout: (run, ms) => { timers.set(++next, { run, at: now + ms }); return next; }, clearTimeout: id => timers.delete(id) },
  };
  const previous = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });

  const loaded = { exports: {} };
  const dependency = id => id === './ui/popover' ? popover : id === '@/lib/listing-table' ? listingTable
    : id === '@/lib/studio-hover' ? studioHover : id === '@/lib/submissions' ? { hanoiToday: () => '2026-12-30' } : require(id);
  vm.runInThisContext('(function(exports,require,module){' + source + '\n})')(loaded.exports, dependency, loaded);
  const { ListingPosterFilter, ListingStatusFilter } = loaded.exports, text = message => message;
  // An icon or an opened filter. Its first field stands for everything inside it.
  const createNodeMock = ({ type, props }) => {
    const field = { closest: () => null, focus() { page.activeElement = field; } };
    const node = { field, contains: target => target === node || target === field, querySelector: () => field, closest: selector => type === 'button' && selector === '.' + props.className ? node : null };
    nodes.set(type + ' ' + props['aria-label'], node);
    return node;
  };
  let renderer;
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(React.Fragment, null,
      React.createElement(ListingStatusFilter, { status: '', onStatus() {}, text }),
      React.createElement(ListingPosterFilter, { poster: '', onPoster() {}, text })), { createNodeMock });
  });
  t.after(async () => {
    await act(async () => renderer.unmount());
    assert.equal(timers.size, 0, 'nothing is left waiting after the page closes');
    for (const [key, old] of previous) if (old) Object.defineProperty(globalThis, key, old); else delete globalThis[key];
  });

  const fire = (where, type, target, values = {}) => act(async () => {
    const event = new Event(type);
    for (const [key, value] of Object.entries({ target, pointerType: 'mouse', buttons: 0, ...values })) Object.defineProperty(event, key, { value });
    where.dispatchEvent(event);
  });
  const icon = label => renderer.root.findByProps({ className: 'listing-column-filter', 'aria-label': label });
  const panel = label => renderer.root.findAll(node => node.type === 'section' && node.props['aria-label'] === label)[0];
  const table = { closest: () => null };
  const cancelable = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
  let spot = 0;
  /** The mouse moves to a new spot. React hears about it first, then the page. */
  async function moveTo(target, label, values = {}) {
    const point = { clientX: ++spot, clientY: 0, pointerType: 'mouse', buttons: 0, ...values };
    if (label) await act(async () => icon(label).props.onPointerMove(point));
    await fire(page, 'pointermove', target, point);
  }
  return {
    page, search, table, icon, panel, fire,
    opened: label => icon(label).props['aria-expanded'],
    wait: (ms, then) => act(async () => { now += ms; for (const [id, timer] of [...timers]) if (timer.at <= now && timers.delete(id)) timer.run(); then?.(); }),
    onIcon: (label, values) => moveTo(nodes.get('button ' + label), label, values),
    offIcon: label => act(async () => icon(label).props.onPointerLeave()),
    onPanel: label => moveTo(nodes.get('section ' + label)),
    onTable: values => moveTo(table, undefined, values),
    // The table changed size: the browser reports the same spot with something else under it.
    slidAway: () => fire(page, 'pointermove', table, { clientX: spot, clientY: 0 }),
    leavePage: () => fire(page.documentElement, 'pointerleave', page.documentElement),
    typeIn: label => fire(page, 'keydown', nodes.get('section ' + label).field),
    pressIn: label => fire(page, 'pointerdown', nodes.get('section ' + label).field),
    pressIcon: label => fire(page, 'pointerdown', nodes.get('button ' + label)),
    inside: label => nodes.get('section ' + label).field,
    click: label => act(async () => icon(label).props.onClick(cancelable())),
    escape: label => act(async () => panel(label).props.dismiss()),
    /** Radix moves the typing cursor, or closes the filter, unless the filter cancels the event. */
    allows(props, handler, target) {
      const event = Object.assign(cancelable(), { target });
      props[handler](event);
      return !event.defaultPrevented;
    },
    iconNode: label => nodes.get('button ' + label),
  };
}
const STATUS = 'Filter status', POSTER = 'Filter posted by';

test('a resting mouse opens a filter, and moving off it closes it', async t => {
  const h = await filters(t);
  await h.onIcon(STATUS); await h.offIcon(STATUS); await h.wait(500);
  assert.equal(h.opened(STATUS), false, 'crossing the icon does not open it');
  for (const values of [{ pointerType: 'touch' }, { buttons: 1 }]) {
    await h.onIcon(STATUS, values); await h.wait(500);
    assert.equal(h.opened(STATUS), false, 'touch and a pressed mouse do not hover');
    await h.offIcon(STATUS);
  }

  await h.onIcon(STATUS); await h.wait(119); assert.equal(h.opened(STATUS), false);
  await h.wait(1); assert.equal(h.opened(STATUS), true);
  assert.equal(h.icon(STATUS).props.title, undefined, 'no browser tooltip covers the opened filter');
  await h.offIcon(STATUS); await h.onTable(); await h.wait(100); await h.onPanel(STATUS); await h.wait(1000);
  assert.equal(h.opened(STATUS), true, 'the way from the icon into the filter does not close it');
  await h.onTable({ buttons: 1 }); await h.wait(1000);
  assert.equal(h.opened(STATUS), true, 'selecting text past the edge does not close it');
  await h.onTable(); await h.wait(119); assert.equal(h.opened(STATUS), true);
  await h.wait(1); assert.equal(h.opened(STATUS), false);

  await h.onIcon(STATUS); await h.wait(120); await h.leavePage(); await h.wait(120);
  assert.equal(h.opened(STATUS), false, 'leaving the window closes it too');
  await h.offIcon(STATUS); await h.onIcon(STATUS); await h.wait(120, h.icon(STATUS).props.onPointerLeave);
  assert.equal(h.opened(STATUS), true); await h.onTable(); await h.wait(120);
  assert.equal(h.opened(STATUS), false, 'a mouse that leaves just as it opens does not leave it stuck');
  await h.offIcon(STATUS); await h.onIcon(STATUS); // Still waiting to open when the page closes.
});

test('hovering leaves the typing cursor alone, and a click on the icon goes into the filter', async t => {
  const h = await filters(t);
  await h.onIcon(POSTER); await h.wait(120);
  assert.equal(h.allows(h.panel(POSTER).props, 'onOpenAutoFocus'), false);
  assert.equal(h.page.activeElement, h.search);
  await h.click(POSTER);
  assert.equal(h.opened(POSTER), true, 'the click does not close what hovering opened');
  assert.equal(h.page.activeElement, h.inside(POSTER));
  await h.click(POSTER); assert.equal(h.opened(POSTER), false, 'the next click does');
  await h.onIcon(POSTER); await h.wait(500);
  assert.equal(h.opened(POSTER), false, 'it stays closed until the mouse comes back');

  await h.offIcon(POSTER); await h.onIcon(POSTER); await h.click(POSTER);
  assert.equal(h.opened(POSTER), true, 'a quick click opens it without waiting');
  assert.equal(h.allows(h.panel(POSTER).props, 'onOpenAutoFocus'), true);
  await h.wait(500); await h.click(POSTER); assert.equal(h.opened(POSTER), false);
});

test('only Escape from inside a filter moves the typing cursor back to its icon', async t => {
  const h = await filters(t);
  const open = async () => { await h.offIcon(POSTER); await h.onIcon(POSTER); await h.wait(120); return h.panel(POSTER).props; };
  let panel = await open();
  await h.escape(POSTER); assert.equal(h.opened(POSTER), false);
  assert.equal(h.allows(panel, 'onCloseAutoFocus'), false, 'the search box keeps it');

  panel = await open();
  assert.equal(h.allows(panel, 'onInteractOutside', h.iconNode(POSTER)), false, 'the icon is part of the filter');
  assert.equal(h.allows(panel, 'onInteractOutside', h.table), true);
  await h.click(POSTER); await h.escape(POSTER);
  assert.equal(h.allows(panel, 'onCloseAutoFocus'), true);

  await h.offIcon(POSTER); await h.onIcon(POSTER); await h.click(POSTER); panel = h.panel(POSTER).props;
  h.page.activeElement = h.inside(POSTER);
  await h.offIcon(POSTER); await h.onTable(); await h.wait(599); assert.equal(h.opened(POSTER), true);
  await h.wait(1); assert.equal(h.opened(POSTER), false);
  assert.equal(h.allows(panel, 'onCloseAutoFocus'), false, 'closing with the mouse does not scroll back to the icon');
});

test('a filter in use survives a resizing table, typing and the browser calendar', async t => {
  const h = await filters(t);
  await h.onIcon(POSTER); await h.wait(120); await h.pressIcon(POSTER); await h.click(POSTER);
  await h.slidAway(); await h.wait(5000);
  assert.equal(h.opened(POSTER), true, 'only a moving mouse closes it');
  await h.offIcon(POSTER); await h.onTable(); await h.wait(599); assert.equal(h.opened(POSTER), true);
  await h.typeIn(POSTER); await h.wait(5000);
  assert.equal(h.opened(POSTER), true, 'typing keeps it open');
  await h.leavePage(); await h.wait(5000);
  assert.equal(h.opened(POSTER), true, 'the mouse may be on the browser calendar');
  await h.onTable(); await h.wait(300); await h.onPanel(POSTER); await h.wait(5000);
  assert.equal(h.opened(POSTER), true, 'there is time to come back from it');
  await h.onTable(); await h.wait(600); assert.equal(h.opened(POSTER), false);

  await h.onIcon(STATUS); await h.wait(120); await h.offIcon(STATUS); await h.onPanel(STATUS); await h.pressIn(STATUS);
  await h.onTable(); await h.wait(599); assert.equal(h.opened(STATUS), true, 'a choice made with the mouse counts as use');
  await h.wait(1); assert.equal(h.opened(STATUS), false);
});

test('one filter is open at a time, and a filter opened with the keyboard ignores a mouse elsewhere', async t => {
  const h = await filters(t);
  await h.onIcon(STATUS); await h.wait(120); await h.offIcon(STATUS); await h.onPanel(STATUS); await h.pressIn(STATUS);
  await h.onTable(); await h.onIcon(POSTER);
  assert.equal(h.opened(STATUS), false, 'the next icon closes it at once');
  await h.wait(120); assert.equal(h.opened(POSTER), true);
  await h.offIcon(POSTER); await h.onTable(); await h.wait(120); assert.equal(h.opened(POSTER), false);

  await h.click(STATUS); assert.equal(h.allows(h.panel(STATUS).props, 'onOpenAutoFocus'), true);
  await h.onTable(); await h.leavePage(); await h.wait(5000);
  assert.equal(h.opened(STATUS), true);
  await h.onPanel(STATUS); await h.onTable(); await h.wait(600);
  assert.equal(h.opened(STATUS), false, 'once the mouse has been in it, leaving closes it');

  await h.click(STATUS); await h.onIcon(STATUS); await h.escape(STATUS); await h.onIcon(STATUS); await h.wait(500);
  assert.equal(h.opened(STATUS), false, 'Escape closes it for as long as the mouse stays on the icon');
  await h.offIcon(STATUS); await h.onIcon(STATUS); await h.wait(120); await h.onTable(); // Still waiting to close when the page closes.
});
