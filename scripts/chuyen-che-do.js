// Đổi APP_MODE trong backend/.env.  node scripts/chuyen-che-do.js [dev|deploy]
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const ENV = path.join(__dirname, '..', 'backend', '.env');
if (!fs.existsSync(ENV)) { console.error('Chua co backend/.env'); process.exit(1); }

const LINE = /^APP_MODE=.*$/m;
const current = () => ((fs.readFileSync(ENV, 'utf8').match(LINE) || [''])[0].split('=')[1] || '').trim().toLowerCase() === 'dev' ? 'dev' : 'deploy';

function set(mode) {
  if (mode !== 'dev' && mode !== 'deploy') { console.log('Khong doi gi.'); return; }
  const text = fs.readFileSync(ENV, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  // [^\r\n]* để giữ nguyên ký tự xuống dòng kiểu Windows
  const next = LINE.test(text)
    ? text.replace(/^APP_MODE=[^\r\n]*/m, `APP_MODE=${mode}`)
    : `${text.replace(/\s*$/, '')}${eol}APP_MODE=${mode}${eol}`;
  fs.writeFileSync(ENV, next);
  console.log(`Da chuyen sang che do: ${mode.toUpperCase()}. Khoi dong lai backend (s.bat) de ap dung.`);
}

if (process.argv[2]) set(process.argv[2].toLowerCase());
else {
  console.log(`Che do hien tai: ${current().toUpperCase()}\n  1 = DEV    (thu nghiem: chon nhanh tai khoan, Swagger)\n  2 = DEPLOY (chay that)\n  Enter = giu nguyen`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question('Chon: ', (a) => { rl.close(); set({ 1: 'dev', 2: 'deploy' }[a.trim()]); });
}
