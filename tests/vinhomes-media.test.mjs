import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import sharp from 'sharp';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const require = createRequire(new URL('../lib/vinhomes.ts', import.meta.url));
function load(path, dependencies = {}) {
  const {outputText} = ts.transpileModule(read(path), {compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  }});
  const module = {exports: {}};
  new Function('exports', 'require', 'module', outputText)(module.exports, id => dependencies[id] ?? require(id), module);
  return module.exports;
}
const vinhomes = load('lib/vinhomes.ts');
const {vinhomesPreview, vinhomesProjects} = vinhomes;
const asset = path => new URL(`../public${path}`, import.meta.url);

test('all Vinhomes originals and WebP references preserve dimensions, aspect ratios and ICC', async () => {
  const dimensions = require('../data/vinhomes-photo-dimensions.json');
  const originals = vinhomesProjects.flatMap(project => project.images);
  assert.deepEqual(vinhomesProjects.map(project => [project.slug, project.images.length]),
    [['gardenia', 9], ['skylake', 10], ['smart-city', 7]]);
  assert.deepEqual(Object.keys(dimensions), originals);
  const derivatives = new Set();
  for (const project of vinhomesProjects) {
    for (const [index, source] of project.images.entries()) {
      const original = asset(source);
      const {width, height, icc} = await sharp(readFileSync(original)).metadata();
      assert.ok(icc);
      const candidates = new Set();
      for (const context of ['thumbnail', 'display', ...(index === 0 ? ['card'] : [])]) {
        const preview = vinhomesPreview(source, context);
        assert.deepEqual([preview.width, preview.height], [width, height]);
        const urls = preview.srcSet.split(', ');
        assert.equal(urls[0].split(' ')[0], preview.src);
        const expected = context === 'thumbnail' ? [160] : context === 'card' ? [480, 960] : [480, 960, 1440];
        assert.deepEqual(urls.map(item => Number(item.split(' ')[1].slice(0, -1))),
          [...new Set(expected.map(limit => Math.min(width, limit)))]);
        urls.forEach(item => candidates.add(item));
      }
      for (const candidate of candidates) {
        const [path, descriptor] = candidate.split(' ');
        const target = Number(descriptor.slice(0, -1));
        const file = asset(path);
        const output = readFileSync(file);
        const metadata = await sharp(output).metadata();
        assert.equal(metadata.format, 'webp');
        assert.deepEqual([metadata.width, metadata.height], [target, Math.round(height * target / width)]);
        assert.deepEqual(metadata.icc, icc);
        assert.ok(output.length < statSync(original).size && output.length <= 500000);
        derivatives.add(path);
      }
    }
  }
  assert.equal(derivatives.size, 100);
});

test('homepage cards render native responsive WebP source sets in both languages', () => {
  const sticker = load('components/mini-sticker-peel.tsx');
  const {ContentImage} = load('components/content-image.tsx', {
    'next/image': () => assert.fail('Prebuilt source sets must bypass the Next image optimizer'),
    '@/lib/optimized-property-images': {publicPropertyImageSource: src => src},
    '@/lib/asset-origin': {assetUrl: src => src, assetSrcSet: srcSet => srcSet},
  });
  for (const language of ['en', 'vi']) {
    const {VinhomesCollection} = load('components/vinhomes-collection.tsx', {
      './content-image': {ContentImage},
      './localized-link': props => React.createElement('a', props),
      './site-context': {useSite: () => ({language, t: (en,vi) => language === 'vi' ? vi : en})},
      './property-gallery': {},
      './property-card': {Price: () => null},
      './currency-switcher': {CurrencySwitcher: () => null},
      './mini-sticker-peel': sticker,
      '@/lib/vinhomes': vinhomes,
    });
    const html = renderToStaticMarkup(React.createElement(VinhomesCollection));
    for (const project of vinhomesProjects) {
      const preview = vinhomesPreview(project.images[0], 'card');
      assert.ok(html.includes(`src="${preview.src}"`));
      assert.ok(html.includes(`srcSet="${preview.srcSet}"`));
      assert.ok(html.includes(`alt="${language === 'vi' ? 'Không gian căn hộ tại' : 'Apartment interior at'} ${project.name}"`));
      assert.ok(html.includes(`<div class="mini-sticker-peel">${project.name}</div>`));
    }
    assert.ok(html.includes('sizes="(max-width: 680px) calc(100vw - 30px), (max-width: 1352px) 33vw, 400px"'));
    assert.doesNotMatch(html, /\.jpg|\/_next\/image/);
  }
});
