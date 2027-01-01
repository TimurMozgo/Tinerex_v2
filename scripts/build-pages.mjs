import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Avoid fs.cp walking parent directories outside a restricted Windows workspace.
async function cp(source,target) {
  await mkdir(target,{recursive:true});
  for(const entry of await readdir(source,{withFileTypes:true})) {
    const from=path.join(source,entry.name),to=path.join(target,entry.name);
    if(entry.isDirectory()) await cp(from,to);
    else if(entry.isFile()) await copyFile(from,to);
    else throw new Error('Unsupported build asset: '+from);
  }
}

const apiBase = process.env.TINEREX_API_BASE?.trim().replace(/\/$/, '');
if (!/^https:\/\/[A-Za-z0-9.-]+(?:\/[^\s]*)?$/.test(apiBase || '')) throw new Error('Set TINEREX_API_BASE to the HTTPS Cloudflare Worker URL.');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'public');
const output = path.join(root, 'docs');
await mkdir(output, { recursive: true });

let html = await readFile(path.join(source, 'index.html'), 'utf8');
html = html.replace(/(src|href)="\/(?!\/)([^"]+)"/g, '$1="./$2"');
html = html.replace(/<script src="\.\/app\.js(?:\?[^\"]*)?" defer><\/script>/, match => `<script>window.TINEREX_API_BASE=${JSON.stringify(apiBase)};</script>\n  ${match}`);
html = html.replace(/[ \t]+$/gm, '').replace(/\n+$/, '\n');
await writeFile(path.join(output, 'index.html'), html);
let css = await readFile(path.join(source, 'styles.css'), 'utf8');
css = css.replaceAll("url('/cases/", "url('./cases/");
css = css.replace(/[ \t]+$/gm, '').replace(/\n+$/, '\n');
await writeFile(path.join(output, 'styles.css'), css);
await copyFile(path.join(source, 'profile.css'), path.join(output, 'profile.css'));
await copyFile(path.join(source, 'checkout.css'), path.join(output, 'checkout.css'));
await copyFile(path.join(source, 'storefront.css'), path.join(output, 'storefront.css'));
await copyFile(path.join(source, 'case-sheet.css'), path.join(output, 'case-sheet.css'));
await copyFile(path.join(source, 'overlays.css'), path.join(output, 'overlays.css'));
await copyFile(path.join(source, 'gold.css'), path.join(output, 'gold.css'));
await copyFile(path.join(source, 'confirmation-dialog.js'), path.join(output, 'confirmation-dialog.js'));
await copyFile(path.join(source, 'app.js'), path.join(output, 'app.js'));
await copyFile(path.join(source, 'haptics.js'), path.join(output, 'haptics.js'));
await copyFile(path.join(source, 'receipt-picker.js'), path.join(output, 'receipt-picker.js'));
await copyFile(path.join(source, 'draft-cancellations.js'), path.join(output, 'draft-cancellations.js'));
await copyFile(path.join(source, 'case-audio.js'), path.join(output, 'case-audio.js'));
await copyFile(path.join(source, 'case-prize-icons.js'), path.join(output, 'case-prize-icons.js'));
await cp(path.join(source, 'assets', 'winter'), path.join(output, 'assets', 'winter'), { recursive: true, force: true });
await cp(path.join(source, 'assets', 'storefront'), path.join(output, 'assets', 'storefront'), { recursive: true, force: true });
await cp(path.join(source, 'assets', 'fonts'), path.join(output, 'assets', 'fonts'), { recursive: true, force: true });
await mkdir(path.join(output, 'assets', 'coins'), { recursive: true });
await copyFile(path.join(source, 'assets', 'logo-tinerex-01.svg'), path.join(output, 'assets', 'logo-tinerex-01.svg'));
await copyFile(path.join(source, 'assets', 'bot-avatar.jpg'), path.join(output, 'assets', 'bot-avatar.jpg'));
await copyFile(path.join(source, 'assets', 'support-avatar.jpg'), path.join(output, 'assets', 'support-avatar.jpg'));
await copyFile(path.join(source, 'assets', 'referral-banner.jpg'), path.join(output, 'assets', 'referral-banner.jpg'));
await cp(path.join(source, 'assets', 'coins'), path.join(output, 'assets', 'coins'), { recursive: true, force: true });
await cp(path.join(source, 'assets', 'gifts'), path.join(output, 'assets', 'gifts'), { recursive: true, force: true });
await mkdir(path.join(output, 'cases', 'cards'), { recursive: true });
for (const name of ['spark-white-front', 'spark-front', 'pulse-front', 'legend-front']) await copyFile(path.join(source, 'cases', 'cards', `${name}.jpg`), path.join(output, 'cases', 'cards', `${name}.jpg`));
await cp(path.join(source, 'cases', 'prizes'), path.join(output, 'cases', 'prizes'), { recursive: true, force: true });
await cp(path.join(source, 'cases', 'three'), path.join(output, 'cases', 'three'), { recursive: true, force: true });
await writeFile(path.join(output, '.nojekyll'), '');
console.log('GitHub Pages files updated in docs/');
