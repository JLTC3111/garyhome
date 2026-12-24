// Copies the site's photos from public/ to a public R2 bucket and verifies them.
//
//   node scripts/upload-site-assets.mjs                                  list what would be sent
//   node --env-file=.env.r2-assets scripts/upload-site-assets.mjs --apply
//   node scripts/upload-site-assets.mjs --check https://<image domain>
//
// It never deletes anything, locally or in R2, and skips files that already match.
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AwsClient } from "aws4fetch";

const types = { ".avif": "image/avif", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp" };
const publicRoot = fileURLToPath(new URL("../public/", import.meta.url));

export async function siteAssets(root = publicRoot) {
  const files = [];
  for (const folder of ["images", "vinhomes_affiliation"]) {
    for (const entry of await readdir(path.join(root, folder), { recursive: true, withFileTypes: true })) {
      const type = types[path.extname(entry.name).toLowerCase()];
      if (!entry.isFile() || !type) continue;
      const file = path.join(entry.parentPath, entry.name), key = path.relative(root, file).split(path.sep).join("/");
      files.push({ file, key, type, cacheControl: key.startsWith("images/optimized/")
        ? "public, max-age=31536000, immutable" : "public, max-age=604800, stale-while-revalidate=2592000" });
    }
  }
  return files.sort((a, b) => a.key.localeCompare(b.key));
}

const encodeKey = key => key.split("/").map(encodeURIComponent).join("/");
const md5 = bytes => createHash("md5").update(bytes).digest("hex");
async function each(items, run, size = 6) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => { for (let item; (item = queue.shift());) await run(item); }));
}

/** True when the stored object has the same bytes, type and cache rule. */
function matches(response, asset, bytes) {
  return response.ok && response.headers.get("etag")?.replace(/^W\/|"/g, "") === md5(bytes)
    && response.headers.get("content-type") === asset.type && response.headers.get("cache-control") === asset.cacheControl;
}

export async function uploadAssets(assets, { endpoint, send }) {
  const result = { sent: 0, same: 0 };
  await each(assets, async asset => {
    const bytes = await readFile(asset.file), url = `${endpoint}/${encodeKey(asset.key)}`;
    const head = () => send(url, { method: "HEAD", headers: { "Accept-Encoding": "identity" } });
    const before = await head();
    if (matches(before, asset, bytes)) { result.same++; return; }
    if (!before.ok && before.status !== 404) throw new Error(`R2 refused ${asset.key} (${before.status})`);
    const put = await send(url, { method: "PUT", body: bytes, headers: { "Content-Type": asset.type, "Cache-Control": asset.cacheControl } });
    if (!put.ok || !matches(await head(), asset, bytes)) throw new Error(`Could not verify ${asset.key} (${put.status})`);
    result.sent++;
  });
  return result;
}

/** Downloads every file from the public domain and compares the bytes. */
export async function checkAssets(assets, origin, get = fetch) {
  const failed = [];
  await each(assets, async asset => {
    const response = await get(`${origin}/${encodeKey(asset.key)}`).catch(() => null);
    const same = response?.ok && md5(Buffer.from(await response.arrayBuffer())) === md5(await readFile(asset.file));
    if (!same) failed.push(asset.key);
  });
  return failed;
}

async function main([mode, origin]) {
  const assets = await siteAssets();
  if (mode === "--check") {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.hostname.endsWith(".r2.dev")) throw new Error("Give the https custom image domain, not an r2.dev address.");
    const failed = await checkAssets(assets, url.origin);
    console.log(failed.length ? `${failed.length} of ${assets.length} files are missing or different:\n${failed.slice(0, 20).join("\n")}` : `All ${assets.length} files match.`);
    process.exitCode = failed.length ? 1 : 0;
  } else if (mode === "--apply") {
    const setting = name => process.env[name] || (() => { throw new Error(`Missing ${name}`); })();
    const client = new AwsClient({ accessKeyId: setting("R2_ASSETS_ACCESS_KEY_ID"), secretAccessKey: setting("R2_ASSETS_SECRET_ACCESS_KEY"), service: "s3", region: "auto" });
    const endpoint = `https://${setting("R2_ASSETS_ACCOUNT_ID")}.r2.cloudflarestorage.com/${setting("R2_ASSETS_BUCKET")}`;
    const { sent, same } = await uploadAssets(assets, { endpoint, send: (url, init) => client.fetch(url, init) });
    console.log(`Uploaded and verified ${sent} files. ${same} already matched.`);
  } else console.log(`${assets.length} files are ready. Run again with --apply to upload them.`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
