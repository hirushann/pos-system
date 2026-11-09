// npm run down -- "Back at 6pm"   puts the site in maintenance mode (optional message)
// npm run up                      brings it back
// npm run suspend -- "Call Dayz Solutions 077 123 4567"   "hosting trial expired" page (text = contact details)
// npm run activate                brings it back
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const [mode, ...words] = process.argv.slice(2);

if (mode === 'suspend') {
  writeFileSync(file('.suspended'), words.join(' '));
  console.log('Site is SUSPENDED (hosting trial expired page). Run `npm run activate` to bring it back.');
} else if (mode === 'activate') {
  rmSync(file('.suspended'), { force: true });
  console.log('Site is ACTIVE.');
} else if (mode === 'down') {
  writeFileSync(file('.maintenance'), words.join(' '));
  console.log('Site is DOWN for maintenance. Run `npm run up` to bring it back.');
} else if (mode === 'up') {
  rmSync(file('.maintenance'), { force: true });
  console.log('Site is UP.');
} else {
  console.error('Usage: node scripts/maintenance.mjs down [message] | up | suspend [contact] | activate');
  process.exit(1);
}
