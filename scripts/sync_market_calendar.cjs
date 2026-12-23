// The frontend copy keeps standalone frontend and backend Docker builds independent.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'backend/app/data/market_calendar.json');
const destination = path.join(root, 'frontend/src/lib/marketCalendar.json');
const data = fs.readFileSync(source, 'utf8');
JSON.parse(data);
fs.writeFileSync(destination, data);
console.log('Market calendar synchronized');
