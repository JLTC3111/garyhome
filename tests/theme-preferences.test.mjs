import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import ts from 'typescript';
import { unlocalizedPath } from '../lib/localized-routes.ts';
import * as studioHover from '../lib/studio-hover.ts';

const require = createRequire(import.meta.url);
const source = ts.transpileModule(fs.readFileSync(new URL('../components/site-preferences.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true }
}).outputText;

async function controls(t, { language = 'en', pathname = '/en', studio = false, seasonal = true, hover = false, topbar = null, choice = null } = {}) {
  const previous = new Map();
  for (const [name, value] of Object.entries({
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: class {},
    document: Object.assign(new EventTarget(), { activeElement: null }),
    window: { setTimeout, clearTimeout, matchMedia: () => ({ matches: false }) }
  })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  const selections = [], localeChanges = [], focus = [], festiveChanges = [];
  const preferencesModule = { exports: {} };
  const Segment = props => React.createElement('div', { 'data-choice-group': props['aria-label'] },
    props.items.map(item => React.createElement('button', { key: item.value, 'data-value': item.value,
      'aria-checked': props.value === item.value, onClick: () => props.onChange(item.value) }, item.label))
  );
  vm.runInThisContext('(function(exports,require,module){' + source + '\n})')(preferencesModule.exports, id => {
    if (id === './site-context') return { useSite: () => ({ language, currency: 'USD', setLanguage: value => localeChanges.push(value), t: (en, vi) => language === 'vi' ? vi : en }) };
    if (id === './public-theme-provider') return { useHomeAppearance: () => ({ preference: 'dark', setTheme: value => selections.push(value) }) };
    if (id === 'next/navigation') return { usePathname: () => pathname };
    if (id === '@/lib/localized-routes') return { unlocalizedPath };
    if (id === '@/lib/studio-hover') return studioHover;
    if (id === '@/lib/home-festive-lights') return { HOME_FESTIVE_LIGHTS_ENABLED: seasonal };
    if (id === '@/lib/public-theme') return { isHomeTheme: value => ['light', 'dark', 'automatic'].includes(value), isHomeThemePath: value => !value.startsWith('/admin') };
    if (id === './currency-switcher') return { CurrencySwitcher: () => React.createElement('span', null, 'USD / VND') };
    if (id === './react-bits/rubber-segment') return { __esModule: true, default: Segment };
    if (id === './react-bits/squish-switch') return { __esModule: true, default: ({ checked, label, onChange }) => (
      React.createElement('button', { role: 'switch', 'aria-checked': checked, 'aria-label': label, onClick: () => onChange(!checked) })
    ) };
    if (id === './use-festive-motion') return { useFestiveMotion: () => ({ enabled: true, setEnabled: value => festiveChanges.push(value) }) };
    return require(id);
  }, preferencesModule);
  let renderer;
  await act(async () => { renderer = TestRenderer.create(React.createElement(preferencesModule.exports.SitePreferences, { studio, hover }), {
    createNodeMock: node => ({ contains: target => !!target && target === choice, closest: selector => selector === '.admin-topbar-actions' ? topbar : null, querySelector: () => choice, focus() { focus.push(node.props.className); },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 200 }) })
  }); });
  await act(async () => renderer.root.findByProps({ 'aria-haspopup': 'dialog' }).props.onClick());
  t.after(async () => {
    await act(async () => renderer.unmount());
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return { renderer, selections, localeChanges, focus, festiveChanges };
}

for (const language of ['en', 'vi']) test(`header preference choices dispatch Light, Dark and Auto without changing ${language} language or currency`, async t => {
  const ui = await controls(t, { language, pathname: '/' + language });
  const group = ui.renderer.root.findByProps({ 'data-choice-group': language === 'en' ? 'Color theme' : 'Chế độ giao diện' });
  assert.deepEqual(group.findAllByType('button').map(button => button.children.join('')), language === 'en' ? ['Light', 'Dark', 'Auto'] : ['Sáng', 'Tối', 'Tự động']);
  assert.equal(group.findByProps({ 'data-value': 'dark' }).props['aria-checked'], true);
  for (const value of ['light', 'dark', 'automatic']) await act(async () => group.findByProps({ 'data-value': value }).props.onClick());
  assert.deepEqual(ui.selections, ['light', 'dark', 'automatic']);
  assert.deepEqual(ui.localeChanges, []);
  assert.ok(ui.renderer.root.findAllByType('span').some(span => span.children.includes('USD / VND')));
  const appearance = ui.renderer.root.findByProps({ className: 'home-theme-preferences' });
  const festive = appearance.findByProps({ role: 'switch' });
  assert.equal(festive.props['aria-label'], language === 'en' ? 'Xmas effects' : 'Giáng Sinh');
  await act(async () => festive.props.onClick());
  assert.deepEqual(ui.festiveChanges, [false]);
});

test('the header menu stays open while the page fades to the chosen theme', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { renderer } = await controls(t, { hover: true });
  const menu = renderer.root.find(node => node.type === 'div' && node.props.className?.includes('is-hoverable'));
  const open = () => renderer.root.findByProps({ 'aria-haspopup': 'dialog' }).props['aria-expanded'];
  const mouse = (action, clientX, wait) => act(async () => {
    menu.props['onPointer' + action]({ pointerType: 'mouse', relatedTarget: null, clientX, clientY: 50 });
    t.mock.timers.tick(wait);
  });
  await mouse('Enter', 50, 0);
  // The browser reports that the mouse left when a fade starts, and that it is back when the fade ends.
  await mouse('Leave', 50, 500); assert.equal(open(), true);
  await mouse('Enter', 50, 5000); assert.equal(open(), true);
  await mouse('Leave', 50, 600); assert.equal(open(), false, 'the mouse went elsewhere during the fade');
  await mouse('Enter', 50, 0); assert.equal(open(), true);
  await mouse('Leave', 400, 119); assert.equal(open(), true);
  await mouse('Leave', 400, 120); assert.equal(open(), false, 'otherwise the menu closes as before');
  const trigger = renderer.root.findByProps({ 'aria-haspopup': 'dialog' });
  await mouse('Enter', 50, 0); await act(async () => trigger.props.onClick());
  assert.equal(open(), false, 'only the staff portal keeps the menu open after a click');
  await mouse('Leave', 400, 500); await mouse('Enter', 50, 0);
  await act(async () => document.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })));
  assert.equal(open(), true, 'the public header handles Escape itself');
  await mouse('Leave', 400, 500);
  assert.equal(trigger.props.title, trigger.props['aria-label']);
  window.matchMedia = () => ({ matches: true });
  await mouse('Enter', 50, 500); assert.equal(open(), false, 'the compact public header has no hover');
});

test('the staff portal menu opens when the mouse rests on it, and a click then keeps it open', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const others = [], choice = { focus: () => { document.activeElement = choice; } };
  const { renderer, focus } = await controls(t, { studio: true, hover: true, choice, topbar: { querySelector: () => others[0] ?? null } });
  window.matchMedia = () => ({ matches: true });
  const trigger = () => renderer.root.findByProps({ 'aria-haspopup': 'dialog' }), open = () => trigger().props['aria-expanded'];
  const click = () => act(async () => trigger().props.onClick()), wait = ms => act(async () => t.mock.timers.tick(ms));
  const send = (type, values) => act(async () => document.dispatchEvent(Object.assign(new Event(type), values)));
  const mouse = async (action, ms, { type = 'mouse', at = action === 'Enter' ? 50 : 400 } = {}) => {
    await act(async () => renderer.root.findByProps({ className: 'site-preferences studio-preferences' }).props['onPointer' + action]({ pointerType: type, buttons: 0, relatedTarget: null, clientX: at, clientY: 50 }));
    await wait(ms);
  };
  assert.equal(document.activeElement, choice, 'a click still goes into the menu');
  await mouse('Leave', 500, { type: 'touch' }); assert.equal(open(), true, 'lifting a finger does not close it');
  await click(); assert.equal(open(), false); document.activeElement = null;
  assert.equal(trigger().props.title, undefined, 'no browser tooltip covers the opened menu');

  await mouse('Enter', 119); assert.equal(open(), false);
  await mouse('Leave', 500); assert.equal(open(), false, 'passing over the icon does not open it');
  await mouse('Enter', 500, { type: 'touch' }); assert.equal(open(), false);
  await mouse('Enter', 120); assert.equal(open(), true, 'it opens in a narrow window too');
  await click(); assert.equal(open(), true, 'the click does not close what hovering opened');
  await click(); assert.equal(open(), false, 'the next click does');
  await mouse('Leave', 500); await mouse('Enter', 120); await mouse('Leave', 119); assert.equal(open(), true);
  await wait(1); assert.equal(open(), false);
  assert.deepEqual([document.activeElement, focus], [null, []], 'hovering leaves the typing cursor alone');
  await mouse('Enter', 120); choice.focus(); await mouse('Leave', 120);
  assert.deepEqual([open(), focus], [false, ['site-preferences-trigger']], 'a choice in the menu does not lose the keyboard focus');
  document.activeElement = null;

  await mouse('Enter', 0); await click(); assert.equal(open(), true, 'a quick click opens it without waiting');
  await wait(500); await click(); assert.equal(open(), false); document.activeElement = null;
  await mouse('Leave', 500); await mouse('Enter', 120); await send('keydown', { key: 'Escape' }); assert.equal(open(), false);
  await mouse('Leave', 500); await send('pointermove', { clientX: 50, clientY: 50 }); await mouse('Enter', 500);
  assert.equal(open(), false, 'closing an editor can uncover the icon under a mouse that is not moving');
  await mouse('Leave', 500); others.push({}); await mouse('Enter', 120, { at: 60 }); await wait(120);
  assert.equal(open(), false, 'hovering does not cover notifications opened with a click');
  await click(); assert.equal(open(), true);
});

test('the homepage preference hides festive animations when the season is disabled', async t => {
  const ui = await controls(t, { seasonal: false });
  assert.equal(ui.renderer.root.findAllByProps({ role: 'switch' }).length, 0);
});

test('staff preferences group language and appearance and return focus on Escape', async t => {
  const ui = await controls(t, { language: 'vi', pathname: '/admin', studio: true });
  const dialog = ui.renderer.root.findByProps({ role: 'dialog' });
  assert.equal(dialog.props['aria-label'], 'Ngôn ngữ và giao diện');
  const language = dialog.findByProps({ 'data-choice-group': 'Ngôn ngữ' });
  assert.equal(language.findByProps({ 'data-value': 'vi' }).props['aria-checked'], true);
  const group = dialog.findByProps({ 'data-choice-group': 'Chế độ giao diện' });
  assert.deepEqual(group.findAllByType('button').map(button => button.children.join('')), ['Sáng', 'Tối', 'Tự động']);
  assert.deepEqual(dialog.findAllByType('legend').map(legend => legend.children.join('')), ['Ngôn ngữ', 'Giao diện']);
  await act(async () => language.findByProps({ 'data-value': 'en' }).props.onClick());
  await act(async () => group.findByProps({ 'data-value': 'automatic' }).props.onClick());
  assert.deepEqual(ui.localeChanges, ['en']);
  assert.deepEqual(ui.selections, ['automatic']);
  const wrapper = ui.renderer.root.findByProps({ className: 'site-preferences studio-preferences' });
  let stopped = false;
  await act(async () => wrapper.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() { stopped = true; } }));
  assert.equal(stopped, true, 'an outer editor cannot receive Escape from an open preferences panel');
  assert.equal(wrapper.findAllByProps({ role: 'dialog' }).length, 0);
  assert.deepEqual(ui.focus, ['site-preferences-trigger']);
});

test('customer portal header retains language, currency and the shared appearance choice', async t => {
  const ui = await controls(t, { pathname: '/account' });
  assert.equal(ui.renderer.root.findAll(node => node.props['data-choice-group'] === 'Color theme').length, 1);
  assert.equal(ui.renderer.root.findAllByProps({ role: 'switch' }).length, 0);
  assert.deepEqual(ui.selections, []);
});
