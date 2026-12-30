import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { zipSync } from 'fflate';
import { parseBank } from '../public/bank.js';
import { subtractionBanks } from '../public/subtraction.js';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const web = join(root, 'public');
const demo = join(root, 'content', 'demo');
const bankPath = join(demo, 'bank.json');
const bank = parseBank(await readFile(bankPath, 'utf8'), 'json');
const paths = [
  ['index.html', join(web, 'admin.html')],
  ['ipad.html', join(web, 'admin.html')],
  ...['app.js', 'bank.js', 'session.js', 'storage.js', 'subtraction.js', 'media.js', 'admin.css'].map(name => [`r9/${name}`, join(web, name)]),
  ...['sw.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'].map(name => [name, join(web, name)]),
  ['vendor/fflate.js', join(dirname(require.resolve('fflate/package.json')), 'esm', 'browser.js')],
  ['vendor/fflate-LICENSE.txt', join(dirname(require.resolve('fflate/package.json')), 'LICENSE')],
  ['demo/bank.json', bankPath],
  ...bank.questions.map(q => [`demo/${q.audio}`, join(demo, q.audio)]),
  ...subtractionBanks.map(({ id }) => [`subtraction/${id}.zip`, join(root, 'content', 'subtraction', `${id}.zip`)]),
];
const files = Object.fromEntries(await Promise.all(paths.map(async ([name, path]) => [name, await readFile(path)])));
const output = resolve(process.argv[2] ?? join(root, 'exports', 'a5-mh-iphone-web.zip'));
await mkdir(dirname(output), { recursive: true });
await writeFile(output, zipSync(files));
console.log(`iPhone 网页部署包：${output}`);
