import fs from 'node:fs';
const expected='20261220-maintenance1';
for(const file of ['public/app.js','cloudflare-worker/src/release.js','google-apps-script/TinerexInstall.gs','public/index.html']) {
  if(!fs.readFileSync(file,'utf8').includes(expected)) throw new Error(`Release mismatch: ${file}`);
}
for(const file of ['app.js','case-prize-icons.js','cases/three/performance.js','assets/gifts/catalog.json']) {
  if(!fs.readFileSync('public/'+file).equals(fs.readFileSync('docs/'+file)))throw new Error('Pages is not rebuilt: '+file);
}
console.log('Release '+expected+': source and published files agree.');
