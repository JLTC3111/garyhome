// Responsive budgets for the homepage snow, lettering and lights.
export function photoProfile(width: number) {
  const mobile = width <= 680;
  const tablet = !mobile && width <= 1100;
  return {
    count: mobile ? 190 : tablet ? 300 : 520,
    maxDpr: mobile ? 1.5 : tablet ? 1.75 : 2,
    frameMs: 1000 / (mobile ? 30 : 60),
    heat: mobile ? .7 : .65,
    radius: mobile ? 1.5 : 1.2,
    softness: mobile ? .12 : .15,
    swell: .05, speed: .8,
  };
}

export function lightProfile(width: number) {
  if (width <= 680) return {
    count: width < 370 ? 6 : width < 470 ? 7 : 8,
    bulbSize: width < 370 ? 13 : width < 470 ? 14 : 16,
    sag: .13, depth: .14, swing: .42, glow: .46, mobile: true,
  };
  if (width <= 1100) return {
    count: width < 850 ? 9 : 11, bulbSize: width < 850 ? 18 : 21,
    sag: .27, depth: .23, swing: .42, glow: .62, mobile: true,
  };
  return { count: 14, bulbSize: 23, sag: .45, depth: .32, swing: .42, glow: .8, mobile: false };
}

// SnowGlobe's seeded size distribution, depth, flutter and damping. Positions
// span the existing photograph, with no sphere, image texture or glass pass.
function flakes(count: number) {
  let seed = 1234567;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({length: count}, () => {
    const kind = random();
    const radius = kind < .68 ? .5 + random() * .5 : kind < .95 ? 1 + random() * 1.1 : 2.3 + random() * 2.4;
    return {
      x: random(), y: random(), z: random() * 2 - 1, vx: 0, vy: 0,
      radius, phase: random() * 2 * Math.PI,
      response: (1.6 + random() * 2.4) / (.6 + radius * .25),
      fadeHeight: .018 + random() * .02,
    };
  });
}

export class Snowfall {
  readonly data: Float32Array;
  private readonly particles: ReturnType<typeof flakes>;
  private clock = 0;
  private wind = 0;
  private swirl = .08;
  moving = true;

  constructor(count: number) {
    this.particles = flakes(count);
    this.data = new Float32Array(count * 6);
    this.step(0);
  }

  stir(direction: number, lift: boolean) {
    this.wind = Math.max(-.15, Math.min(.15, this.wind + direction * .04));
    this.swirl = lift ? .23 : Math.max(this.swirl, .06);
    if (lift || !this.moving) {
      for (const flake of this.particles) {
        flake.vy = (.15 + .5 * Math.abs(Math.sin(flake.phase))) * flake.response;
        flake.vx += .38 * Math.cos(flake.phase);
      }
    }
    this.moving = true;
  }

  step(seconds: number) {
    const dt = Math.min(.1, Math.max(0, seconds));
    const time = this.clock += dt;
    this.wind *= Math.exp(-dt * 1.3);
    this.swirl *= Math.exp(-dt / 3.2);
    let free = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const f = this.particles[i];
      // An exited sprite stays transparent until the next lift. Keep its
      // buffer slot so a new interaction needs no allocation or idle loop.
      if (f.y === 0 && f.vy === 0) continue;
      const sink = .055 * (.32 + f.radius * .22);
      const flutter = Math.sin(time * 1.7 + f.phase) * .009;
      const flow = Math.sin(2.4 * f.z + time * .7) + .8 * Math.cos(2.4 * f.y + time * .9);
      const follow = 1 - Math.exp(-dt * f.response);
      f.vx += (this.wind + flutter + this.swirl * flow - f.vx) * follow;
      f.vy += (.35 * this.swirl * Math.sin(2.4 * f.x + time * .6) - sink - f.vy) * follow;
      f.y = Math.max(0, Math.min(1, f.y + f.vy * dt));
      if (f.y > 0) {
        f.x = (f.x + f.vx * dt + 1) % 1;
        free++;
      } else f.vx = f.vy = 0;
      const big = f.radius > 2.2;
      const twinkle = .85 + .15 * Math.sin(time * 2.3 + f.phase * 3);
      const edge = Math.min(1, Math.min(f.y, 1 - f.y) / f.fadeHeight);
      const fade = edge * edge * (3 - 2 * edge);
      const k = i * 6;
      this.data[k] = f.x;
      this.data[k + 1] = f.y;
      this.data[k + 2] = f.z;
      this.data[k + 3] = f.radius * (1 + Math.max(0, f.z) * .4);
      this.data[k + 4] = (big ? .7 : .95) * twinkle * fade;
      this.data[k + 5] = big ? .65 : .35;
    }
    this.moving = free > 0;
  }
}
