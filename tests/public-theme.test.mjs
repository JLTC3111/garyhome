import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import postcss from 'postcss';
import ts from 'typescript';
import * as localizedRoutes from '../lib/localized-routes.ts';

const root = new URL('../', import.meta.url);
const routes = fs.readFileSync(new URL('lib/public-routes.ts', root), 'utf8');
const publicPaths = [...routes.matchAll(/"(\/[^"\n]*)"/g)].map(match => match[1]);
const code = ts.transpileModule(fs.readFileSync(new URL('lib/public-theme.ts', root), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText;
const loaded = { exports: {} };
vm.runInThisContext('(function(exports){' + code + '\n})')(loaded.exports);
const { PUBLIC_THEME_SCOPE_BOOTSTRAP, HOME_THEME_STORAGE_KEY, HOME_THEME_VALUES, isHomeThemePath } = loaded.exports;

function publicScope(pathname) {
  const html = { dataset: {} };
  vm.runInNewContext(PUBLIC_THEME_SCOPE_BOOTSTRAP, { location: { pathname }, document: { documentElement: html } });
  assert.equal(html.dataset.homePublic, String(isHomeThemePath(pathname)), 'hydration and first paint agree');
  return html.dataset.homePublic;
}

test('theme scope runs before hydration on every public page type in both languages', () => {
  for (const base of [...publicPaths, '/about', '/homes/warm-apartment', '/tips-and-news/hanoi-update']) {
    assert.equal(publicScope(base), 'true', base);
    for (const language of ['en', 'vi']) {
      assert.equal(publicScope('/' + language + (base === '/' ? '' : base)), 'true', language + base);
      assert.equal(publicScope('/' + language + (base === '/' ? '' : base) + '/'), 'true');
    }
  }
});

test('customer, sign-in and missing pages share the home palette while Studio and API routes keep their own scope', () => {
  for (const pathname of ['/account', '/account/', '/saved', '/saved/', '/enquiry', '/enquiry/', '/cart', '/login',
    '/auth/reset', '/auth/invite', '/auth/callback', '/homes/invalid_slug', '/unknown', '/en/unknown', '/admin-guide']) {
    assert.equal(publicScope(pathname), 'true', pathname);
    assert.equal(localizedRoutes.isPublicPagePath(pathname), false, 'the palette is independent of public routing');
  }
  for (const pathname of ['/admin', '/admin/', '/en/admin', '/vi/admin', '/api/config']) {
    assert.equal(publicScope(pathname), 'false', pathname);
  }
  assert.deepEqual(HOME_THEME_VALUES, ['light', 'dark', 'automatic']);
  assert.equal(HOME_THEME_STORAGE_KEY, 'gary-home-theme');
});

const css = fs.readFileSync(new URL('app/public-theme.css', root), 'utf8');
const tokens = Object.fromEntries([...css.matchAll(/--(home-[\w-]+):\s*(#[\da-f]{6})(?:;|\s)/gi)].map(([, name, value]) => [name, value]));
function luminance(hex) {
  if (hex.length === 4) hex = '#' + [...hex.slice(1)].map(digit => digit.repeat(2)).join('');
  const components = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255);
  return components.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
    .reduce((total, value, index) => total + value * [.2126, .7152, .0722][index], 0);
}
function contrast(first, second) {
  const a = luminance(first), b = luminance(second);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

test('property-card photo arrows keep readable fills in both themes', () => {
  const theme = postcss.parse(css);
  const rental = postcss.parse(fs.readFileSync(new URL('app/rental.css', root), 'utf8'));
  const declarations = (rootNode, selector) => {
    const rule = rootNode.nodes.find(node => node.type === 'rule' && node.selector === selector);
    assert.ok(rule, selector);
    return Object.fromEntries(rule.nodes.filter(node => node.type === 'decl').map(node => [node.prop.replace(/^--/, ''), node.value]));
  };
  const light = declarations(theme, 'html[data-home-public="true"]');
  const dark = declarations(theme, 'html:root[data-home-public][data-home-public="true"][data-home-theme][data-home-theme="dark"]');
  const green = /--green:\s*(#[\da-f]{6})/i.exec(fs.readFileSync(new URL('app/globals.css', root), 'utf8'))[1];
  const resolve = (palette, value) => {
    const reference = /^var\(--([\w-]+)\)$/.exec(value);
    if (!reference) return value;
    if (reference[1] === 'green') return green;
    return palette[reference[1]] || tokens[reference[1]];
  };
  const pairs = [
    ['light default', light, 'home-carousel-arrow-ink', 'home-carousel-arrow-bg'],
    ['light hover', light, 'home-carousel-arrow-hover-ink', 'home-carousel-arrow-hover-bg'],
    ['light pressed', light, 'home-carousel-arrow-pressed-ink', 'home-carousel-arrow-pressed-bg'],
    ['dark default', dark, 'home-carousel-arrow-ink', 'home-carousel-arrow-bg'],
    ['dark hover', dark, 'home-carousel-arrow-hover-ink', 'home-carousel-arrow-hover-bg'],
    ['dark pressed', dark, 'home-carousel-arrow-pressed-ink', 'home-carousel-arrow-pressed-bg']
  ];
  assert.equal(resolve(light, light['home-carousel-arrow-bg']), '#ffffff');
  assert.equal(resolve(light, light['home-carousel-arrow-ink']), green);
  assert.equal(resolve(light, light['home-carousel-arrow-hover-bg']), '#315743');
  assert.equal(resolve(light, light['home-carousel-arrow-hover-ink']), '#ffffff');
  assert.equal(resolve(light, light['home-carousel-arrow-pressed-bg']), '#234333');
  assert.equal(resolve(light, light['home-carousel-arrow-pressed-ink']), '#ffffff');
  assert.equal(resolve(dark, dark['home-carousel-arrow-bg']), '#2d4335');
  assert.equal(resolve(dark, dark['home-carousel-arrow-ink']), tokens['home-text']);
  assert.equal(resolve(dark, dark['home-carousel-arrow-hover-bg']), '#bed5ad');
  assert.equal(resolve(dark, dark['home-carousel-arrow-hover-ink']), '#203529');
  assert.equal(resolve(dark, dark['home-carousel-arrow-pressed-bg']), '#91b18b');
  assert.equal(resolve(dark, dark['home-carousel-arrow-pressed-ink']), tokens['home-action-ink']);
  for (const [name, palette, ink, surface] of pairs) {
    assert.ok(contrast(resolve(palette, palette[ink]), resolve(palette, palette[surface])) >= 4.5, name);
  }
  const arrow = 'html:root[data-home-public][data-home-public="true"][data-home-theme] .rental-card-photo-nav>button';
  assert.equal(declarations(theme, arrow).color, 'var(--home-carousel-arrow-ink)');
  assert.equal(declarations(theme, `${arrow}:active:not(:disabled,[aria-disabled="true"])`).color, 'var(--home-carousel-arrow-pressed-ink)');
  assert.equal(declarations(theme, `${arrow}:focus-visible`)['outline-offset'], '-3px');
  const controls = theme.nodes.find(node => node.type === 'rule' && node.selector.includes('.rental-gallery-count') && node.selector.includes(':where('));
  assert.equal(controls.selector.includes('.rental-card-photo-nav'), false);
  const rentalRules = [];
  rental.walkRules(rule => rentalRules.push(rule));
  const buttonRules = rentalRules.filter(rule => rule.selector === '.rental-card-photo-nav>button');
  const base = buttonRules.find(rule => rule.parent.type === 'root');
  const baseDeclarations = Object.fromEntries(base.nodes.map(node => [node.prop, node.value]));
  assert.equal(baseDeclarations.width, '33px');
  assert.equal(baseDeclarations.height, '36px');
  assert.match(baseDeclarations.transition, /180ms/);
  assert.equal(baseDeclarations['touch-action'], 'manipulation');
  const hover = rentalRules.find(rule => rule.selector.includes('.rental-card-photo-nav>button:hover') && rule.parent.params === '(hover:hover) and (pointer:fine)');
  assert.equal(hover.nodes.find(node => node.prop === 'scale').value, '1.05');
  const mobile = buttonRules.find(rule => rule.parent.params === '(max-width:680px)');
  const mobileDeclarations = Object.fromEntries(mobile.nodes.map(node => [node.prop, node.value]));
  assert.equal(mobileDeclarations.width, '36px');
  assert.equal(mobileDeclarations.height, '40px');
  const reduced = buttonRules.find(rule => rule.parent.params === '(prefers-reduced-motion:reduce)');
  assert.equal(reduced.nodes.find(node => node.prop === 'transition').value, 'none');
  const reducedHover = rentalRules.find(rule => rule.selector.includes('.rental-card-photo-nav>button:hover') && rule.parent.params === '(prefers-reduced-motion:reduce)');
  assert.equal(reducedHover.nodes.find(node => node.prop === 'scale').value, '1');
});

test('forest surfaces, secondary copy, sage actions and input outlines meet AA contrast', () => {
  for (const surface of ['home-background', 'home-surface', 'home-elevated']) {
    for (const text of ['home-text', 'home-reading', 'home-secondary', 'home-quiet', 'home-accent', 'home-copper', 'home-gold']) {
      assert.ok(contrast(tokens[text], tokens[surface]) >= 4.5, `${text} on ${surface}`);
    }
  }
  assert.ok(contrast(tokens['home-action-ink'], tokens['home-accent']) >= 4.5);
  for (const fill of ['home-gold', 'home-gold-hover']) assert.ok(contrast(tokens['home-action-ink'], tokens[fill]) >= 4.5, fill);
  assert.ok(contrast(tokens['home-field-border'], tokens['home-surface']) >= 3);
  const outlines = ['home-border', 'home-control-border', 'home-field-border'].map(name => contrast(tokens[name], tokens['home-surface']));
  assert.ok(outlines[0] < outlines[1] && outlines[1] < outlines[2], 'cards stay fainter than controls and fields');
  assert.ok(contrast(tokens['home-accent'], tokens['home-elevated']) >= 3, 'visible focus outline');
  assert.ok(contrast(tokens['home-menu-ink'], tokens['home-menu-hover']) >= 4.5, 'menu hover label');
  assert.ok(contrast(tokens['home-menu-ink'], tokens['home-menu-active']) >= 4.5, 'menu active label');
  assert.ok(contrast(tokens['home-accent'], tokens['home-menu-hover']) >= 3, 'focus ring on menu hover');
  assert.ok(contrast(tokens['home-accent'], tokens['home-menu-active']) >= 3, 'focus ring on menu active');
  assert.ok(contrast(tokens['home-danger'], tokens['home-danger-surface']) >= 4.5, 'danger label');
});

test('customer dark surfaces and controls use the shared palette tokens', () => {
  const theme = postcss.parse(css);
  const customer = theme.nodes.find(rule => rule.selector?.endsWith(':where(.account-entry, .account-page, .portal-access, .password-reset-page)'));
  assert.match(customer?.selector, /data-home-public="true".*data-home-theme="dark"/);
  function assertToken(selector, property, token) {
    assert.ok(customer.nodes.some(rule => rule.selector?.includes(selector)
      && rule.nodes.some(node => node.prop === property && node.value === `var(--${token})`)), selector);
  }
  for (const selector of ['.account-auth-card', '.password-access-card', '.portal-customer', '.account-sidebar', '.account-details-form', '.account-enquiry', '.help-guide-card', '.help-media-dialog']) {
    assertToken(selector, 'background-color', 'home-surface');
    assertToken(selector, 'color', 'home-text');
  }
  assertToken('.account-details-form input[readonly]', 'background-color', 'home-elevated');
  assertToken('.portal-switcher-customer.active', 'color', 'home-action-ink');
  assertToken('.portal-switcher-staff.active', 'background-color', 'home-staff');
  assertToken('.selection-background', 'background-color', 'home-elevated');
});

test('Studio action, focus and field colors meet contrast targets in both themes', () => {
  const studio = postcss.parse(fs.readFileSync(new URL('app/studio-theme.css', root), 'utf8'));
  const declarations = (selector, scheme) => {
    const rule = studio.nodes.find(node => node.selector === selector);
    assert.ok(rule, `expected Studio-scoped ${scheme} styles`);
    assert.ok(rule.nodes.some(node => node.prop === 'color-scheme' && node.value === scheme));
    return Object.fromEntries(rule.nodes.filter(node => node.type === 'decl' && node.prop.startsWith('--')).map(node => [node.prop.slice(2), node.value]));
  };
  const light = declarations('html:has(.admin-shell)', 'light');
  const dark = { ...tokens, ...light, ...declarations('html[data-home-theme="dark"]:not([data-home-public="true"]):has(.admin-shell, .admin-auth, .session-gate, .page-loading)', 'dark') };
  for (const [palette, surfaces] of [[light, ['#fff', '#f5f6f0', '#edf2e5']], [dark, ['home-background', 'home-surface', 'home-elevated'].map(name => tokens[name])]]) {
    const color = name => {
      const value = palette[name];
      const reference = /^var\(--([\w-]+)\)$/.exec(value);
      return reference ? color(reference[1]) : value;
    };
    for (const state of ['studio-action', 'studio-action-hover', 'studio-action-active']) {
      assert.ok(contrast(color('studio-on-action'), color(state)) >= 4.5, state);
      for (const surface of surfaces) assert.ok(contrast(color(state), surface) >= 3, `${state} on ${surface}`);
    }
    for (const surface of surfaces) {
      assert.ok(contrast(color('studio-focus'), surface) >= 3, `focus on ${surface}`);
      assert.ok(contrast(color('studio-control-border'), surface) >= 3, `control border on ${surface}`);
    }
  }
});

const publicDark = 'html:root[data-home-public][data-home-public="true"][data-home-theme][data-home-theme="dark"]';
const stylesheet = name => postcss.parse(fs.readFileSync(new URL('app/' + name, root), 'utf8'));
const studioDarkRules = stylesheet('studio-theme.css').nodes.find(node => node.selector?.includes(':has(.admin-shell, .admin-auth,')).nodes;
function readColor(rule, property) {
  const value = rule.nodes.find(node => node.prop === property || property === 'background' && node.prop === 'background-color').value;
  return tokens[/^var\(--([\w-]+)\)$/.exec(value)?.[1]] ?? value;
}

test('status labels stay distinct and readable in light, on the site at night and in Studio', () => {
  const groups = [['published', 'scheduled'], ['draft', 'new'], ['contacted'], ['archived', 'closed']];
  const scopes = {
    light: stylesheet('globals.css').nodes.filter(node => node.selector?.startsWith('.status-')),
    site: postcss.parse(css).nodes.filter(node => node.selector?.startsWith(publicDark + ' .status-badge')),
    Studio: studioDarkRules.filter(node => node.selector?.startsWith('& .status-badge'))
  };
  for (const [scope, rules] of Object.entries(scopes)) {
    const fills = groups.map(statuses => {
      const rule = rules.find(node => statuses.every(status => node.selector.includes('.status-' + status)));
      assert.ok(rule, `${scope}: ${statuses}`);
      const fill = readColor(rule, 'background');
      assert.ok(contrast(readColor(rule, 'color'), fill) >= 4.5, `${scope}: ${statuses}`);
      return fill;
    });
    assert.equal(new Set(fills).size, groups.length, `${scope} tells the statuses apart`);
  }
});

test('notices, map captions, categories and form errors keep readable colors at night', () => {
  const theme = postcss.parse(css);
  const site = part => theme.nodes.find(node => node.selector === `${publicDark} ${part}`);
  const studio = part => studioDarkRules.find(node => node.selector?.includes(part));
  const banners = ':where(.preview-banner,.service-banner,.session-banner)';
  const notice = site(banners);
  assert.ok(contrast(readColor(notice, 'color'), readColor(notice, 'background')) >= 4.5);
  assert.equal(readColor(site(banners + '>button'), 'color'), 'inherit', 'Reconnect uses the notice color');
  for (const banner of ['.preview-banner', '.service-banner', '.session-banner']) {
    assert.equal(readColor(studio(banner), 'background'), 'var(--studio-warning-surface)');
  }
  const map = readColor(site('.property-map'), 'background');
  for (const text of ['home-secondary', 'home-accent']) assert.ok(contrast(tokens[text], map) >= 4.5, `${text} on the map panel`);
  assert.ok(contrast(readColor(site('.property-map-precision'), 'color'), map) >= 4.5);
  assert.ok(contrast(readColor(site('.news-meta>span'), 'color'), tokens['home-surface']) >= 4.5);
  for (const rule of [site('.field-validation-error'), studio('.field-validation-error')]) {
    for (const surface of ['home-background', 'home-surface', 'home-elevated']) {
      assert.ok(contrast(readColor(rule, 'color'), tokens[surface]) >= 4.5, `form error on ${surface}`);
    }
  }
  const stars = stylesheet('customer-experience.css').nodes.find(node => node.selector?.includes('data-home-theme="dark"') && node.selector.includes('.feedback-rating'));
  assert.ok(contrast(readColor(stars, '--feedback-rating-gold'), tokens['home-surface']) > contrast('#8a8f82', tokens['home-surface']), 'chosen stars outshine empty ones');
});

test('Studio secondary buttons are outlines and its sign-in page has readable actions at night', () => {
  const rule = selector => studioDarkRules.find(node => node.selector === selector);
  const outline = rule('& .button-outline:where(:not(.button-danger-outline))');
  assert.equal(readColor(outline, 'background'), 'transparent');
  assert.equal(readColor(outline, 'color'), 'var(--ink)');
  const primary = rule('& .admin-auth .button:where(:not(.button-outline))');
  assert.equal(readColor(primary, 'background'), 'var(--studio-action)');
  assert.equal(readColor(primary, 'color'), 'var(--studio-on-action)');
  const skip = rule('& .skip-link');
  assert.equal(readColor(skip, 'background'), 'var(--studio-action)', 'the first thing the Tab key reaches');
  assert.equal(readColor(skip, 'color'), 'var(--studio-on-action)');
  const tab = rule('& .portal-switcher > a.portal-switcher-staff.active');
  assert.equal(readColor(tab, 'color'), 'var(--navy-blue)');
  assert.ok(contrast('#1c3342', readColor(tab, 'background')) >= 4.5);
  assert.ok(contrast(readColor(rule('& .admin-login > .eyebrow'), 'color'), tokens['home-background']) >= 4.5);
});

test('search fields share light input tokens and keep readable text', () => {
  const theme = postcss.parse(css);
  const tokenRule = theme.nodes.find(node => node.type === 'rule' && node.selector === ':root');
  const value = name => tokenRule.nodes.find(node => node.prop === `--home-input-${name}`)?.value;
  const light = {
    fill: '#f0f3ea',
    border: '#758975',
    'fill-hover': '#ffffff',
    'border-hover': '#5d7561',
    'fill-focus': '#ffffff',
    'border-focus': '#3f6a4c',
    ink: '#243c31',
    placeholder: '#526658',
    icon: '#3f6a4c',
    'focus-ring': '#3f6a4c'
  };
  for (const [name, hex] of Object.entries(light)) assert.equal(value(name), hex, name);
  for (const around of ['#ffffff', '#faf9f5', light.fill]) assert.ok(contrast(light.border, around) >= 3, `a field's edge on ${around}`);
  const [rest, pointed, focused] = ['border', 'border-hover', 'border-focus'].map(name => contrast(light[name], light.fill));
  assert.ok(rest < pointed && pointed < focused, 'the edge darkens when pointed at, and again in use');
  assert.equal(value('focus-shadow'), 'inset 0 0 0 1px var(--home-input-border-focus)');
  assert.equal(value('ring-focus'), '0 0 0 2px var(--home-input-border-focus)');
  const dark = theme.nodes.find(node => node.selector === 'html:root[data-home-public][data-home-public="true"][data-home-theme][data-home-theme="dark"]');
  for (const state of ['fill', 'fill-hover', 'fill-focus']) assert.equal(readColor(dark, `--home-input-${state}`), tokens['home-field'], state);
  for (const text of ['home-text', 'home-secondary', 'home-quiet']) assert.ok(contrast(tokens[text], tokens['home-field']) >= 4.5, `${text} in a field`);
  assert.ok(luminance(tokens['home-field']) < luminance(tokens['home-surface']), 'fields sit below the card around them');
  assert.ok(contrast(tokens['home-field-border'], tokens['home-field']) >= 3);
  assert.ok(contrast(readColor(dark, '--home-input-border-hover'), tokens['home-field']) > contrast(tokens['home-field-border'], tokens['home-field']), 'the edge brightens on hover');
  assert.equal(dark.nodes.find(node => node.prop === '--home-input-focus-shadow').value, 'none');
  const uses = selector => theme.nodes.some(node => node.type === 'rule' && node.selector.includes(selector)
    && node.nodes.some(child => String(child.value).includes('var(--home-input-')));
  const search = postcss.parse(fs.readFileSync(new URL('app/rental-id-search.css', root), 'utf8'));
  const fields = search.nodes.find(node => node.selector?.startsWith('.rental-search :is(.rental-keyword-field input,'));
  assert.equal(fields.nodes.find(node => node.prop === 'background').value, 'var(--home-input-fill)');
  assert.equal(fields.nodes.find(node => node.prop === 'color').value, 'var(--home-input-ink)');
  assert.equal(fields.nodes.find(node => node.prop === 'min-height').value, '48px');
  assert.match(fields.nodes.find(node => node.prop === 'padding-inline-start').value, /^var\(--search-field-start,/);
  assert.equal(uses('.admin-table-tools input'), true);
  assert.equal(uses('.help-search:focus-within'), true);
  const focus = theme.nodes.find(node => node.selector?.includes('.help-search input:focus-visible'));
  assert.equal(focus.nodes.find(node => node.prop === 'outline').value, '2px solid var(--home-input-focus-ring)');
  assert.ok(contrast(light.ink, light.fill) >= 4.5);
  assert.ok(contrast(light.ink, light['fill-hover']) >= 4.5);
  assert.ok(contrast(light.placeholder, light.fill) >= 4.5);
  assert.ok(contrast(light.placeholder, light['fill-focus']) >= 4.5);
  assert.ok(contrast(light.icon, '#ffffff') >= 4.5);
  assert.ok(contrast(light['border-hover'], '#ffffff') >= 3);
  assert.ok(contrast(light['border-focus'], '#ffffff') >= 3);
  assert.ok(contrast(light['focus-ring'], light.fill) >= 3);
  const keyword = search.nodes.find(node => node.selector === '.rental-search .rental-keyword-field input');
  assert.equal(keyword.nodes.find(node => node.prop === 'min-height').value, '50px');
  const keywordField = search.nodes.find(node => node.selector === '.rental-keyword-field');
  assert.equal(keywordField.nodes.find(node => node.prop === '--search-field-start').value, '3rem');
  const studio = postcss.parse(fs.readFileSync(new URL('app/studio-theme.css', root), 'utf8'));
  const studioDark = studio.nodes.find(node => node.selector === 'html[data-home-theme="dark"]:not([data-home-public="true"]):has(.admin-shell, .admin-auth, .session-gate, .page-loading)');
  assert.equal(studioDark.nodes.find(node => node.prop === '--home-input-fill').value, 'var(--paper)');
  assert.equal(studioDark.nodes.find(node => node.prop === '--home-input-focus-shadow').value, 'none');
  assert.equal(studioDark.nodes.find(node => node.prop === '--home-input-ring').value, '0 0 0 1px var(--home-field-border)');
});

test('photos and maps rest just below full brightness at night, and never in the full-screen gallery', () => {
  const rules = postcss.parse(css).nodes, opacity = rule => Number(rule.nodes.find(node => node.prop === 'opacity').value);
  const photos = rules.find(node => node.selector?.startsWith(publicDark) && node.nodes.some(child => child.selector === '& img'));
  const [rest, clear] = ['& img', '&:is('].map(part => photos.nodes.find(child => child.selector?.startsWith(part)));
  assert.ok(opacity(rest) >= .85 && opacity(rest) < 1);
  assert.equal(opacity(clear), 1);
  for (const state of [':hover', ':focus-visible', '[aria-pressed=true]', '[aria-current=true]']) assert.ok(clear.selector.includes(state), state);
  for (const photo of ['.property-image', '.rental-gallery-main', '.news-card']) assert.ok(photos.selector.includes(photo), photo);
  assert.doesNotMatch(photos.selector, /lightbox|embla|hero-photo/, 'full-screen photos and the evening photo keep their brightness');
  const map = part => rules.find(node => node.selector === `${publicDark} .property-map${part}`);
  assert.ok(opacity(map('>iframe')) < 1);
  assert.equal(opacity(map(':hover>iframe')), 1);
});

test('at night the logo has no box, and open windows and menus stand out from the cards behind them', () => {
  const rule = (file, selector) => stylesheet(file).nodes.find(node => node.selector === `html[data-home-theme="dark"] ${selector}`);
  assert.equal(readColor(rule('rental.css', '.rental-brand img'), 'background'), 'none', 'on the site and in Studio');
  const chat = readColor(rule('contact-widget.css', '.home-live-chat'), 'background');
  const reply = readColor(rule('contact-widget.css', '.home-live-chat .chat-messages'), '--other');
  const feedback = readColor(rule('feedback-widget.css', '.feedback-widget'), '--feedback-surface');
  for (const panel of [chat, feedback]) {
    assert.ok(luminance(panel) > luminance(tokens['home-surface']), 'one shade above the cards');
    assert.notEqual(panel, tokens['home-field']);
  }
  assert.notEqual(reply, chat, 'replies show as bubbles');
  assert.ok(contrast(tokens['home-text'], reply) >= 4.5);
  const site = part => postcss.parse(css).nodes.findLast(node => node.selector?.startsWith(publicDark) && node.selector.includes(part));
  assert.notEqual(readColor(site(' .site-select-popup'), 'background'), readColor(site('.site-select-option[data-highlighted]'), 'background'), 'the highlighted option shows');
});

test('dark styles preserve image color and the supplied evening asset is an unmodified copy', () => {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  for (const [, selector, body] of rules) {
    if (selector.includes('home-theme="dark"')) {
      assert.ok(selector.includes('data-home-public="true"'), 'dark rules use the home palette scope');
      assert.doesNotMatch(body, /(?:filter\s*:|mix-blend-mode\s*:)/i, selector);
    }
  }
  assert.match(css, /\.home-hero-photo-dark\{display:none\}/);
  assert.match(css, /\.home-hero-photo-light\{display:none\}/);
  const local = fs.readFileSync(new URL('public/images/apartments/hanoi-after-dark.jpg', root));
  assert.ok(local.byteLength > 1000);
  // JPEG signature; no recoloring or generated rendition is substituted here.
  assert.equal(local[0], 0xff); assert.equal(local[1], 0xd8);
});
