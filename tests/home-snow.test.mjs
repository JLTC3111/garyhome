import test from "node:test";
import assert from "node:assert/strict";
import { lightProfile, photoProfile, Snowfall } from "../components/home-snow.ts";

test("snow spans the rectangular photo with a repeatable mix of sizes, depths and soft edges", () => {
  const { data } = new Snowfall(520);
  assert.deepEqual(data, new Snowfall(520).data);
  const corners = new Set();
  let small = 0, large = 0;
  for (let i = 0; i < data.length; i += 6) {
    const [x, y, z, diameter, alpha, softness] = data.subarray(i, i + 6);
    if (Math.abs(x - .5) > .35 && Math.abs(y - .5) > .35) corners.add([x > .5, y > .5].join());
    assert.ok(z >= -1 && z <= 1 && alpha > 0 && alpha <= 1);
    assert.ok(diameter >= .5 && diameter < 6.6 && softness > 0 && softness < 1);
    if (diameter <= 1.4) small++;
    if (diameter > 2.3) large++;
  }
  assert.equal(corners.size, 4);
  assert.ok(small > 260 && large > 0 && large < 70);
});

test("snow fades out at the photo edge, sleeps invisibly and can be stirred again", () => {
  const snow = new Snowfall(190);
  const heights = () => snow.data.filter((_, i) => i % 6 === 1);
  const alphas = () => snow.data.filter((_, i) => i % 6 === 4);
  const settle = () => {
    let faded = false;
    for (let i = 0; i < 1500 && snow.moving; i++) {
      snow.step(1/30);
      for (let k = 0; k < snow.data.length; k += 6) {
        const y = snow.data[k + 1], alpha = snow.data[k + 4];
        if (y === 0 || y === 1) assert.equal(alpha, 0);
        if (y > 0 && y < .003) {
          assert.ok(alpha < .08);
          faded ||= alpha > 0;
        }
      }
    }
    assert.ok(faded);
    assert.equal(snow.moving, false);
    assert.ok(heights().every(y => y === 0));
    assert.ok(alphas().every(alpha => alpha === 0));
  };
  settle();
  snow.stir(1, false);
  for (let i = 0; i < 15; i++) snow.step(1/30);
  assert.ok(heights().some(y => y > .25));
  assert.ok(alphas().some(alpha => alpha > .5));
  snow.stir(-1, true);
  for (let i = 0; i < 60; i++) {
    snow.step(1/30);
    assert.ok(snow.data.every((v, index) => index % 6 > 1 || (v >= 0 && v <= 1)));
  }
  settle();
});

test("snowfall timing is consistent at 30, 60 and 120 Hz", () => {
  const durations = [30, 60, 120].map(hz => {
    const snow = new Snowfall(64);
    let frames = 0;
    while (snow.moving && frames < hz * 60) {
      snow.step(1 / hz);
      frames++;
    }
    assert.ok(!snow.moving);
    return frames / hz;
  });
  assert.ok(Math.max(...durations) - Math.min(...durations) < .1);
});

test("responsive lights, particle counts and frame budgets", () => {
  assert.deepEqual([320, 390, 480, 680, 768, 900, 1440].map(w => lightProfile(w).count), [6, 7, 8, 8, 9, 11, 14]);
  const phone = photoProfile(390), tablet = photoProfile(800), desktop = photoProfile(1440);
  assert.deepEqual([phone.count, tablet.count, desktop.count], [190, 300, 520]);
  assert.deepEqual([phone.maxDpr, tablet.maxDpr, desktop.maxDpr], [1.5, 1.75, 2]);
  assert.equal(phone.frameMs, 2 * desktop.frameMs);
  for (const key of ["sag", "bulbSize", "glow"]) assert.ok(lightProfile(390)[key] < lightProfile(1440)[key]);
});
