import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const source = new URL('../supabase/functions/_shared/storage/', import.meta.url);
const destinations = [
  new URL('../../gary_visa_service/website/supabase/functions/_shared/storage/', import.meta.url),
  new URL('../../gary_jobs/gary-teaching-jobs/supabase/functions/_shared/storage/', import.meta.url),
];
const files = ['index.mjs', 'index.d.mts', 'r2.mjs', 'r2.d.mts', 'README.md'];
const check = process.argv.includes('--check');

for (const destination of destinations) {
  if (!check) await mkdir(destination, {recursive: true});
  for (const name of files) {
    const body = await readFile(new URL(name, source));
    const target = new URL(name, destination);
    if (check) {
      if (!(await readFile(target)).equals(body)) throw new Error(`Shared storage differs: ${fileURLToPath(target)}`);
    } else {
      await writeFile(target, body);
    }
  }
  console.log(`${check ? 'Verified' : 'Vendored'} shared storage: ${fileURLToPath(destination)}`);
}
