import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import sharp from "sharp";
import { fernAtlas, fernBand } from "../components/home-fern-frost.ts";
import { lightProfile } from "../components/home-snow.ts";
import { bulbOpacity, bulbPower, cableOpacity, strandTiming, StrandSequence } from "../components/string-lights/sequence.ts";

const snapshot = (sequence, count, now) => {
  const timing = strandTiming(count);
  const elapsed = sequence.progress(now) * timing.total;
  return {
    cable: cableOpacity(timing, elapsed),
    bulbs: Array.from({ length: count }, (_, i) => [
      bulbOpacity(timing, elapsed, i), bulbPower(timing, elapsed, i),
    ]),
  };
};

test("cable leads the left-to-right lighting and leaves after the last dark bulb", () => {
  for (const count of [6, 7, 8, 9, 11, 14]) {
    const timing = strandTiming(count);
    const sequence = new StrandSequence();
    const start = 100;
    sequence.move(true, timing.total, start, false);
    const cableOnly = snapshot(sequence, count, start + timing.cable);
    assert.equal(cableOnly.cable, 1);
    assert.ok(cableOnly.bulbs.every(([visible, power]) => visible === 0 && power === 0));
    for (let i = 0; i < count; i++) {
      const local = timing.cable + timing.stagger * i;
      const fresh = snapshot(sequence, count, start + local + 1);
      assert.ok(fresh.bulbs[i][0] > 0);
      assert.equal(fresh.bulbs[i][1], 0);
      if (i + 1 < count) assert.deepEqual(fresh.bulbs[i + 1], [0, 0]);
    }
    const end = start + timing.total;
    assert.ok(snapshot(sequence, count, end).bulbs.every(([visible, power]) => visible === 1 && power === 1));
    sequence.move(false, timing.total, end, false);
    const lastFading = snapshot(sequence, count, end + 15);
    assert.equal(lastFading.bulbs.at(-1)[0], 1);
    assert.ok(lastFading.bulbs.at(-1)[1] < 1);
    assert.equal(lastFading.bulbs.at(-2)[1], 1);
    assert.deepEqual(snapshot(sequence, count, end + timing.power + 5).bulbs.at(-1), [1, 0]);
    assert.ok(snapshot(sequence, count, end + timing.power + 40).bulbs.at(-1)[0] < 1);
    assert.deepEqual(snapshot(sequence, count, end + timing.total - timing.cable), cableOnly);
    assert.equal(snapshot(sequence, count, end + timing.total).cable, 0);
    assert.equal(sequence.remaining(end + timing.total), 0);
  }
  assert.ok(strandTiming(6).total >= 450 && strandTiming(8).total <= 600);
  assert.ok(strandTiming(14).total >= 800 && strandTiming(14).total <= 1000);
});

test("mid-bulb and mid-cable reversals retain every visible channel and never reveal unused bulbs", () => {
  const count = 14;
  const timing = strandTiming(count);
  const sequence = new StrandSequence();
  sequence.move(true, timing.total, 1000, false);
  // Eight bulb silhouettes are visible. Several are still acquiring power.
  const flip = 1000 + timing.cable + 7 * timing.stagger + 28;
  const current = snapshot(sequence, count, flip);
  assert.equal(current.bulbs.filter(([v]) => v > 0).length, 8);
  assert.ok(current.bulbs.some(([, p]) => p > 0 && p < 1));
  sequence.move(false, timing.total, flip, false);
  assert.deepEqual(snapshot(sequence, count, flip), current);
  assert.ok(snapshot(sequence, count, flip + 50).bulbs.slice(8).every(([v]) => !v));
  const partial = snapshot(sequence, count, flip + 70);
  sequence.move(true, timing.total, flip + 70, false);
  assert.deepEqual(snapshot(sequence, count, flip + 70), partial);
  for (const [time, direction] of [[flip + 91, false], [flip + 106, true], [flip + 148, false]]) {
    const before = snapshot(sequence, count, time);
    sequence.move(direction, timing.total, time, false);
    assert.deepEqual(snapshot(sequence, count, time), before);
  }
  const duringCable = flip + 148 + sequence.remaining(flip + 148) - timing.cable / 2;
  const mid = snapshot(sequence, count, duringCable);
  assert.ok(mid.cable > 0 && mid.cable < 1);
  assert.ok(mid.bulbs.every(([v]) => v === 0));
  sequence.move(true, timing.total, duringCable, false);
  assert.deepEqual(snapshot(sequence, count, duringCable), mid);
  assert.ok(snapshot(sequence, count, duringCable + 30).cable > mid.cable);
  const second = snapshot(sequence, count, duringCable + 30);
  sequence.move(false, timing.total, duringCable + 30, false);
  assert.deepEqual(snapshot(sequence, count, duringCable + 30), second);
  assert.equal(sequence.progress(duringCable + 1000), 0);
});

test("elapsed time, resize timing and reduced motion keep the latest destination", () => {
  const desktop = strandTiming(lightProfile(1440).count).total;
  const mobile = strandTiming(lightProfile(390).count).total;
  const sequence = new StrandSequence();
  const intents = [true, false, true, false, true, false, true];
  intents.forEach((on, i) => {
    const now = i * 17;
    sequence.move(on, desktop, now, false);
    for (const hz of [30, 60, 120, 144]) {
      const expected = on
        ? Math.min(1, sequence.progress(now) + (1000 / hz) / desktop)
        : Math.max(0, sequence.progress(now) - (1000 / hz) / desktop);
      assert.ok(Math.abs(sequence.progress(now + 1000 / hz) - expected) < 1e-10);
    }
  });
  const p = sequence.progress(280);
  sequence.move(true, mobile, 280, false);
  assert.equal(sequence.progress(280), p);
  sequence.move(false, mobile, 405, true);
  assert.equal(sequence.progress(405), 0);
  sequence.move(true, mobile, 410, true);
  assert.equal(sequence.progress(410), 1);
  assert.equal(sequence.remaining(410), 0);
});

test("frost has its own header row and a matching fixed viewport edge without a hero spacer", () => {
  const sheet = postcss.parse(readFileSync(new URL("../components/home-festive-lights.css", import.meta.url), "utf8"));
  const rules = (selector) => sheet.nodes.find(rule => rule.selector === selector).nodes;
  const value = (selector, prop) => rules(selector).find(node => node.prop === prop)?.value;
  const hero = ":root:not([data-home-xmas-off]) .hero.hero-with-string-lights";
  const strip = ".home-fern-band";
  const both = ".home-fern-frost";
  const bottom = '.home-fern-frost[data-edge="lower"]';
  assert.equal(value(hero, "position"), "relative");
  assert.equal(value(hero, "padding-bottom"), undefined);
  assert.equal(value(strip, "height"), "var(--home-fern-depth)");
  assert.equal(value(strip, "pointer-events"), "none");
  assert.equal(value(":root[data-home-xmas-off]", "--home-fern-depth"), "0px");
  assert.equal(value(both, "width"), "100%");
  assert.equal(value(both, "height"), "100%");
  assert.equal(value(both, "pointer-events"), "none");
  assert.equal(value(bottom, "position"), "fixed");
  assert.equal(value(bottom, "inset-inline"), "0");
  assert.equal(value(bottom, "bottom"), "0");
  assert.equal(value(bottom, "height"), value(strip, "height"));
});

test("only the active Xmas preference overrides the badge's default right corner", () => {
  const sheet = postcss.parse(readFileSync(new URL("../components/home-festive-lights.css", import.meta.url), "utf8"));
  const positions = [];
  sheet.walkRules(/\.hero-photo-label/, rule => {
    const props = Object.fromEntries(rule.nodes.map(node => [node.prop, node.value]));
    if (!props.left && !props.right && !props.top) return;
    assert.equal(rule.selector, ':root:not([data-home-xmas-off]) .hero-photo-label[data-xmas="on"]');
    positions.push(props);
  });
  assert.equal(positions[0].right, "auto");
  assert.ok(positions.every(props => parseFloat(props.left) > 0));
});

test("both edges have comparable root density and independent formations across screen sizes", () => {
  const weight = deposits => deposits.reduce((sum, d) => sum + d.width * d.height * d.opacity, 0);
  for (const [width, depth] of [[320, 46], [390, 46], [820, 52], [1024, 52], [1440, 84], [1920, 88]]) {
    const upper = fernBand(width, depth, false);
    const lower = fernBand(width, depth, true);
    const ratio = weight(upper.crust) / weight(lower.crust);
    assert.ok(ratio > .75 && ratio < 1.25);
    assert.notDeepEqual(lower, upper);
    for (const band of [upper, lower]) {
      assert.ok(band.fronds.length > 0);
      assert.ok(weight(band.crust) > weight(band.sprigs));
      assert.ok(weight(band.sprigs) > weight(band.fronds));
      assert.ok(band.sprigs.some(d => Math.abs(d.angle) > 1.28));
    }
  }
});

test("dense ice along the rim gives way to sparse fronds with varied tilt and opacity", () => {
  const upper = fernBand(1440, 84, false);
  const lower = fernBand(1440, 84, true);
  const phone = fernBand(390, 46, true);
  assert.deepEqual(fernBand(1440, 84, false), upper);
  assert.notDeepEqual(lower, upper);
  assert.deepEqual(fernBand(390, 46, true), phone);
  const wide = fernBand(1920, 84, false);
  assert.deepEqual(wide.fronds.filter(c => c.x < 1440 - 84 * .09), upper.fronds);
  for (const [band, depth] of [
    [upper, 84], [lower, 84], [fernBand(820, 52, true), 52], [phone, 46],
  ]) {
    const { crust, sprigs, fronds } = band;
    const grains = band.grains.flat();
    assert.ok(crust.length > 10 * fronds.length && crust.length > sprigs.length);
    const overlapping = crust.slice(1)
      .filter((c, i) => crust[i].x + crust[i].width / 2 > c.x - c.width / 2);
    assert.ok(overlapping.length > crust.length * .65);
    assert.ok(crust.every(c => c.y < depth * .25));
    assert.ok(crust.some(c => c.opacity < .33) && crust.some(c => c.opacity > .55));
    assert.ok(grains.length > crust.length && grains.every(c => Math.hypot(c.dx, c.dy) < 2));
    assert.ok(fronds.some(c => c.angle < -.25) && fronds.some(c => c.angle > .25));
    assert.ok(fronds.every(c =>
      c.y + c.height * Math.cos(c.angle) + c.width / 2 * Math.abs(Math.sin(c.angle)) < depth));
  }
  assert.ok(upper.sprigs.some(c => Math.abs(c.angle) > Math.PI / 2));
  const spacings = upper.fronds.slice(1).map((c, i) => c.x - upper.fronds[i].x);
  assert.ok(Math.max(...spacings) - Math.min(...spacings) > 110);
  assert.ok(phone.crystals.flat().length < upper.crystals.flat().length);
});

test("each packed texture has a dense root, translucent details and clear margins", async () => {
  const { columns, rows, tileWidth, tileHeight } = fernAtlas;
  const path = fileURLToPath(new URL(`../public${fernAtlas.src}`, import.meta.url));
  const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [columns * tileWidth, rows * tileHeight, 4]);
  for (let tile = 0; tile < columns * rows; tile++) {
    const left = (tile % columns) * tileWidth;
    const top = Math.floor(tile / columns) * tileHeight;
    let root = 0, tips = 0, midAlpha = 0;
    for (let y = 0; y < tileHeight; y++) {
      for (let x = 0; x < tileWidth; x++) {
        const alpha = data[((top + y) * info.width + left + x) * 4 + 3];
        if (x === 0 || x === tileWidth - 1 || y === tileHeight - 1) assert.equal(alpha, 0);
        if (y < tileHeight * .21 && alpha >= 128) root++;
        if (y >= tileHeight * .79 && alpha >= 128) tips++;
        if (alpha >= 32 && alpha <= 224) midAlpha++;
      }
    }
    assert.ok(root > .075 * tileWidth * tileHeight && root > 3 * tips);
    assert.ok(midAlpha > .055 * tileWidth * tileHeight);
  }
});
