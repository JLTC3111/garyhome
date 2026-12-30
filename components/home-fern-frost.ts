import { assetUrl } from "../lib/asset-origin.ts";

type Crystal = { x: number; y: number; dx: number; dy: number; width: number };
type Deposit = {
  tile: number;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  opacity: number;
  flip: boolean;
};
type Band = {
  crust: Deposit[];
  sprigs: Deposit[];
  fronds: Deposit[];
  crystals: Crystal[][];
  grains: Crystal[][];
};

export const fernAtlas = {
  src: "/images/seasonal/fern-frost-960.webp",
  columns: 3,
  rows: 2,
  tileWidth: 320,
  tileHeight: 187,
};

function seededRandom(seed: number) {
  return () => {
    seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
    return seed / 4294967296;
  };
}

function densityAt(x: number, seed: number) {
  const cell = Math.floor(x);
  function hash(i: number) {
    const mixed = Math.imul(i ^ seed, 1597334677);
    return (Math.imul(mixed ^ (mixed >>> 16), 2246822519) >>> 0) / 4294967296;
  }
  const f = x - cell;
  const left = hash(cell);
  return left + (hash(cell + 1) - left) * f * f * (3 - 2 * f);
}

// Several sizes of ice respond to the same uneven density along the rim.
// Both edges use the same ice profile. Only the seed and painting direction differ.
export function fernBand(width: number, depth: number, lower: boolean): Band {
  const seed = lower ? 716971 : 370261;
  let random = seededRandom(seed);
  const crust: Deposit[] = [];
  const sprigs: Deposit[] = [];
  const fronds: Deposit[] = [];
  const crystals: Crystal[][] = [[], []];
  const grains: Crystal[][] = [[], []];
  const compact = width <= 1100;
  const variants = fernAtlas.columns * fernAtlas.rows;
  let tile = 0;

  function density(x: number) {
    const field = .64 * densityAt(x / (depth * 2.4), seed) + .36 * densityAt(x / (depth * .58), seed + 127);
    return Math.max(0, Math.min(1, (field - .5) * 1.22 + .58));
  }

  function deposit(x: number, y: number, width: number, height: number, angle: number, opacity: number) {
    tile = (tile + 1 + Math.floor(random() * (variants - 1))) % variants;
    return { tile, x, y, width, height, angle, opacity, flip: random() < .5 };
  }

  function branch(x: number, y: number, angle: number, length: number, width: number, layer: Crystal[]) {
    const dx = length * Math.sin(angle);
    const dy = length * Math.cos(angle);
    layer.push({ x, y, dx, dy, width });
    return { dx, dy };
  }

  function fern(x: number, y: number, direction: number, length: number, layer: Crystal[]) {
    const thickness = Math.max(.45, length * (.048 + random() * .024));
    const stem = branch(x, y, direction, length, thickness, layer);
    const ribs = Math.max(3, Math.min(7, Math.round(length / 3.6)));
    for (const side of [-1, 1]) {
      for (let i = 0; i < ribs; i++) {
        const u = .13 + .78 * (i + random() * .72) / ribs;
        const sx = x + stem.dx * u;
        const sy = y + stem.dy * u;
        const angle = direction + side * (Math.PI / 3 + (random() - .5) * .26);
        const reach = length * (.28 + random() * .25) * (1 - u) ** .76;
        const rib = branch(sx, sy, angle, reach, Math.max(.24, thickness * .53), layer);
        if (reach > 3.6) {
          const offset = .25 + random() * .29;
          branch(sx + rib.dx * offset, sy + rib.dy * offset, angle - side * Math.PI / 3,
            reach * (.44 + .21 * random()), .2 + thickness * .16, layer);
        }
      }
    }
  }

  // Overlapping deposits form an uneven shallow crust. Its thinnest
  // areas disperse into small grains.
  let x = -depth * .13;
  while (x < width + depth * .08) {
    const local = density(x);
    const extent = depth * (.14 + random() * (.17 + .44 * local));
    const y = depth * (.054 + random() ** 1.45 * (.10 + .095 * local));
    if (random() < .13 + 1.06 * local) {
      crust.push(deposit(x, y, extent, extent * (.37 + random() * .43),
        (random() - .5) * Math.PI * 1.1, .15 + .69 * local * random() ** .67));
      if (random() < .34 + .36 * local) {
        fern(x, y + random() * extent * .32, (random() - .5) * Math.PI * 1.46,
          depth * (.037 + random() * .147), crystals[random() < .65 ? 0 : 1]);
      }
    }
    for (let j = 0; j < (compact ? 4 : 7); j++) {
      branch(x + (random() - .5) * extent, random() ** 1.9 * depth * (.055 + .22 * local),
        random() * Math.PI * 2, .22 + random() * depth * .016, .19 + random() * .43,
        grains[random() < .76 ? 0 : 1]);
    }
    x += depth * (.031 + (.068 + random() * .13) * (1 - local * .61)) * .88;
  }

  // Mid-sized growths can point along the glass or back towards the rim.
  random = seededRandom(seed + 337);
  tile = 0;
  x = depth * (.4 * random() - .12);
  while (x < width) {
    const local = density(x);
    if (random() < .14 + 1.12 * local) {
      const height = depth * (.16 + random() * (.19 + .22 * local));
      const y = depth * (.06 + random() ** 1.5 * .18);
      const side = random() < .5 ? -1 : 1;
      const sideways = random() < .22;
      const angle = sideways ? 1.28 + random() * .61 : .08 + random() * 1.12;
      sprigs.push(deposit(x, y, height * (.86 + random() * .82), height,
        side * angle, .18 + random() * .49));
    }
    x += depth * (.12 + random() ** 1.6 * (1.16 - .63 * local));
  }

  // A few larger feathers emerge from the crust, with large unequal gaps
  // and stronger left/right lean than the individual texture tiles.
  random = seededRandom(seed + 967);
  tile = 0;
  let previousLean = 0;
  x = depth * (.32 + random() * 1.42);
  while (x < width - depth * .09) {
    const local = density(x);
    if (local > .37 || random() < .28) {
      const length = depth * (.64 + .31 * random());
      const y = depth * (.049 + random() * .092);
      const side = random() < .5 + previousLean * .33 ? -1 : 1;
      previousLean = side;
      const angle = side * (.14 + random() * .70);
      const span = length * (.75 + random() * .52);
      const reach = length * Math.cos(angle) + span * .5 * Math.abs(Math.sin(angle));
      const scale = Math.min(1, (depth * .98 - y) / reach);
      fronds.push(deposit(x, y, span * scale, length * scale, angle, .31 + random() * .35));
    }
    x += depth * ((compact ? 2.3 : 1.6) + random() ** 1.25 * (7 - 2 * local));
  }
  return { crust, sprigs, fronds, crystals, grains };
}

const palettes = {
  light: {
    crystal: ["#276b60", "#64b5a5"],
    grain: "#438f84",
    root: "#205c5599",
    face: "#72c5b773",
    tip: "#b0f2e858",
  },
  dark: { crystal: ["#92b6c5", "#c5e0eb"], grain: "#e2f3fa", root: "#b7d7e92b", face: "#456f8c18", tip: "transparent" },
};
type Theme = keyof typeof palettes;
type Tile = { crust: HTMLCanvasElement; fern: HTMLCanvasElement };
const cache = new Map<string, Band>();
let atlas: Promise<Tile[] | null> | undefined;

function sliceTile(image: HTMLImageElement, index: number, root: boolean) {
  const { columns, tileWidth, tileHeight } = fernAtlas;
  const sx = (index % columns) * tileWidth;
  const sy = Math.floor(index / columns) * tileHeight;
  const top = root ? Math.round(tileHeight * (.08 + (index % columns) * .035)) : 0;
  const sourceHeight = root ? Math.round(tileHeight * .32) : tileHeight;
  const slice = document.createElement("canvas");
  slice.width = root ? 160 : 320;
  slice.height = root ? 48 : 187;
  const ctx = slice.getContext("2d");
  if (!ctx) return null;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, sx, sy + top, tileWidth, sourceHeight, 0, 0, slice.width, slice.height);
  // Feather the artificial crop while keeping the crystal alpha inside it.
  // This also removes the straight edge before tilting the larger feathers.
  ctx.globalCompositeOperation = "destination-in";
  const taper = ctx.createLinearGradient(0, 0, 0, slice.height);
  taper.addColorStop(0, "transparent");
  taper.addColorStop(root ? .24 : .14, "black");
  taper.addColorStop(.64, "black");
  taper.addColorStop(1, root ? "transparent" : "black");
  ctx.fillStyle = taper;
  ctx.fillRect(0, 0, slice.width, slice.height);
  return slice;
}

function loadAtlas() {
  return atlas ??= new Promise(resolve => {
    const image = new Image();
    image.decoding = "async";
    image.fetchPriority = "low";
    image.onload = () => {
      const valid = image.naturalWidth === fernAtlas.columns * fernAtlas.tileWidth
        && image.naturalHeight === fernAtlas.rows * fernAtlas.tileHeight;
      if (!valid) return resolve(null);
      const tiles: Tile[] = [];
      for (let i = 0; i < fernAtlas.columns * fernAtlas.rows; i++) {
        const crust = sliceTile(image, i, true);
        const fern = sliceTile(image, i, false);
        if (!crust || !fern) return resolve(null);
        tiles.push({ crust, fern });
      }
      resolve(tiles);
    };
    image.onerror = () => resolve(null);
    image.src = assetUrl(fernAtlas.src);
  });
}

function drawCrystals(ctx: CanvasRenderingContext2D, crystals: Crystal[], ink: string, opacity: number) {
  ctx.globalAlpha = opacity;
  ctx.fillStyle = ink;
  ctx.beginPath();
  for (const { x, y, dx, dy, width } of crystals) {
    const half = width * .5 / Math.hypot(dx, dy);
    const sx = -dy * half, sy = dx * half;
    ctx.moveTo(x + sx * .7, y + sy * .7);
    ctx.lineTo(x + dx * .28 + sx, y + dy * .28 + sy);
    ctx.lineTo(x + dx, y + dy);
    ctx.lineTo(x + dx * .43 - sx, y + dy * .43 - sy);
    ctx.lineTo(x - sx * .7, y - sy * .7);
    ctx.closePath();
  }
  ctx.fill();
}

function drawDeposits(ctx: CanvasRenderingContext2D, deposits: Deposit[], atlas: Tile[], kind: keyof Tile) {
  for (const { tile, x, y, width, height, angle, opacity, flip } of deposits) {
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.translate(x, y);
    ctx.rotate(angle);
    if (flip) ctx.scale(-1, 1);
    ctx.drawImage(atlas[tile][kind], -width / 2, kind === "crust" ? -height / 2 : 0, width, height);
    ctx.restore();
  }
}

function paint(canvas: HTMLCanvasElement, lower: boolean, theme: Theme, texture: Tile[] | null) {
  const width = canvas.clientWidth, depth = canvas.clientHeight;
  if (!width || !depth) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2, 4096 / width);
  const pixels = Math.max(1, Math.round(width * ratio));
  const rows = Math.max(1, Math.round(depth * ratio));
  const key = `${width}:${depth}:${Number(lower)}`;
  const paintKey = `${key}:${theme}:${pixels}:${rows}:${texture ? "atlas" : "fallback"}`;
  if (canvas.dataset.fernTexture === paintKey) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  let band = cache.get(key);
  if (!band) {
    band = fernBand(width, depth, lower);
    if (cache.size >= 6) cache.delete(cache.keys().next().value!);
    cache.set(key, band);
  }

  canvas.width = pixels;
  canvas.height = rows;
  ctx.setTransform(pixels / width, 0, 0, (lower ? -rows : rows) / depth, 0, lower ? rows : 0);
  const palette = palettes[theme];
  if (texture) {
    ctx.imageSmoothingQuality = "high";
    drawDeposits(ctx, band.fronds, texture, "fern");
    drawDeposits(ctx, band.sprigs, texture, "fern");
    drawDeposits(ctx, band.crust, texture, "crust");
    // Tint only existing ice. Keep some blue-grey definition all the way
    // to the fine tips on light surfaces without filling the gaps.
    ctx.globalCompositeOperation = "source-atop";
    const reflection = ctx.createLinearGradient(0, 0, 0, depth);
    reflection.addColorStop(0, palette.root);
    reflection.addColorStop(.44, palette.face);
    reflection.addColorStop(1, palette.tip);
    ctx.fillStyle = reflection;
    ctx.fillRect(0, 0, width, depth);
    ctx.globalCompositeOperation = "source-over";
  }
  band.crystals.forEach((layer, i) => {
    drawCrystals(ctx, layer, palette.crystal[i], texture ? [.20, .38][i] : [.42, .58][i]);
  });
  band.grains.forEach((layer, i) => drawCrystals(ctx, layer, palette.grain, [.17, .38][i]));

  // Bring the accumulation to the lip with a short taper, so partially
  // obscured roots do not create a bright, straight line under the header.
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "destination-in";
  const lip = ctx.createLinearGradient(0, 0, 0, Math.min(6, depth * .066));
  lip.addColorStop(0, "transparent");
  lip.addColorStop(.38, "#000b");
  lip.addColorStop(1, "black");
  ctx.fillStyle = lip;
  ctx.fillRect(0, 0, width, depth);
  ctx.globalCompositeOperation = "source-over";
  canvas.dataset.fernTexture = paintKey;
}

export function mountFernFrost(top: HTMLCanvasElement | null, bottom: HTMLCanvasElement, initial: Theme) {
  const canvases = top ? [top, bottom] : [bottom];
  // The header and the fixed edge can be hidden independently.
  const visible = new Set<Element>(typeof IntersectionObserver === "undefined" ? canvases : []);
  let theme = initial;
  let texture: Tile[] | null | undefined;
  let loading = false;
  let disposed = false;
  function draw() {
    if (disposed || !visible.size || document.hidden) return;
    if (texture === undefined) {
      if (!loading) {
        loading = true;
        void loadAtlas().then(image => {
          if (disposed) return;
          texture = image;
          draw();
        });
      }
      return;
    }
    for (const canvas of canvases) {
      if (visible.has(canvas)) paint(canvas, canvas === bottom, theme, texture);
    }
  }
  const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(draw);
  const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    draw();
  });
  for (const canvas of canvases) {
    resize?.observe(canvas);
    observer?.observe(canvas);
  }
  document.addEventListener("visibilitychange", draw);
  window.addEventListener("resize", draw, { passive: true });
  draw();
  return {
    theme(next: Theme) {
      theme = next;
      draw();
    },
    destroy() {
      disposed = true;
      resize?.disconnect();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", draw);
      window.removeEventListener("resize", draw);
      for (const canvas of canvases) {
        canvas.width = canvas.height = 0;
        delete canvas.dataset.fernTexture;
      }
    },
  };
}
