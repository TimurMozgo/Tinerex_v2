import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const apiBase = process.env.TINEREX_API_BASE?.trim().replace(/\/$/, '');
if (!/^https:\/\/[A-Za-z0-9.-]+(?:\/[^\s]*)?$/.test(apiBase || '')) throw new Error('Set TINEREX_API_BASE to the HTTPS Cloudflare Worker URL.');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'public');
const output = path.join(root, 'docs');
await mkdir(output, { recursive: true });

let html = await readFile(path.join(source, 'index.html'), 'utf8');
html = html.replace(/(src|href)="\/(?!\/)([^"]+)"/g, '$1="./$2"');
html = html.replace('<script src="./app.js" defer></script>', `<script>window.TINEREX_API_BASE=${JSON.stringify(apiBase)};</script>\n  <script src="./app.js" defer></script>`);
html = html.replace(/[ \t]+$/gm, '').replace(/\n+$/, '\n');
await writeFile(path.join(output, 'index.html'), html);
let css = await readFile(path.join(source, 'styles.css'), 'utf8');
css = css.replaceAll("url('/cases/", "url('./cases/");
css = css.replace(/[ \t]+$/gm, '').replace(/\n+$/, '\n');
await writeFile(path.join(output, 'styles.css'), css);
await copyFile(path.join(source, 'app.js'), path.join(output, 'app.js'));
await copyFile(path.join(source, 'case-audio.js'), path.join(output, 'case-audio.js'));
await mkdir(path.join(output, 'assets', 'coins'), { recursive: true });
await copyFile(path.join(source, 'assets', 'logo-tinerex-01.svg'), path.join(output, 'assets', 'logo-tinerex-01.svg'));
await copyFile(path.join(source, 'assets', 'bot-avatar.jpg'), path.join(output, 'assets', 'bot-avatar.jpg'));
await cp(path.join(source, 'assets', 'coins'), path.join(output, 'assets', 'coins'), { recursive: true, force: true });
await cp(path.join(source, 'cases', 'cards'), path.join(output, 'cases', 'cards'), { recursive: true, force: true });
await writeFile(path.join(output, '.nojekyll'), '');
console.log('GitHub Pages files updated in docs/');
