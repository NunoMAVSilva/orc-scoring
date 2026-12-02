// Constrói docs/data/orc_catalog.json (pesquisa de certificados ORC na app) a partir dos ficheiros
// descarregados de https://data.orc.org/public/WPub.dll?action=DownRMS&CountryId=<PAÍS>&ext=json
// Uso: node scripts/build-orc-catalog.mjs <pasta com bulk-<PAÍS>.json>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.argv[2];
if (!dir) { console.error('Indique a pasta com os ficheiros bulk-<PAÍS>.json'); process.exit(1); }
const fields = ['name', 'sail', 'class', 'country', 'type', 'issued', 'CDL', 'ToT_CL', 'ToT_WL', 'sportboat', 'ref', 'GPH'];
const num = (x, d) => x == null || x === '' ? null : Math.round(Number(x) * 10 ** d) / 10 ** d;
const rows = [];
for (const f of readdirSync(dir).filter(f => /^bulk-[A-Z]{3}\.json$/.test(f)).sort()) {
  const data = JSON.parse(readFileSync(join(dir, f), 'utf8').replace(/^﻿/, ''));
  for (const r of data.rms || []) {
    if (r.Family && r.Family !== 'ORC') continue;
    if (!['CLUB', 'INTL'].includes(r.C_Type)) continue;
    rows.push([r.YachtName || '', r.SailNo || '', r.Class || '', r.NatAuth || f.slice(5, 8), r.C_Type === 'INTL' ? 'I' : 'C', String(r.IssueDate || '').slice(0, 10),
      num(r.CDL, 3), num(r.TMF_Offshore, 4), num(r.TMF_Inshore, 4), r.Division === 'S' ? 1 : 0, r.RefNo || '', num(r.GPH, 1)]);
  }
}
rows.sort((a, b) => a[3].localeCompare(b[3]) || a[0].localeCompare(b[0]));
const built = new Date().toISOString().slice(0, 10);
writeFileSync(join(root, 'docs', 'data', 'orc_catalog.json'), JSON.stringify({ built, fields, rows }));
console.log(`orc_catalog.json: ${rows.length} certificados, ${new Set(rows.map(r => r[3])).size} países (${built})`);
