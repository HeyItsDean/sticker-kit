// Turns Natural Earth's 1:110m country shapes (public domain, naturalearthdata.com) into the small file the globe
// draws from: packages/app/src/journey/world.json. Run: node scripts/build-world.mjs ne_110m_admin_0_countries.geojson
// Each country is [code, name, labelLon, labelLat, rings]. A ring is whole-degree-x2 numbers, first point absolute,
// the rest as steps from the one before. Nothing here is ever fetched while the app runs.
import { readFileSync, writeFileSync } from 'node:fs';

const input = process.argv[2];
if (!input) throw new Error('Give the path to ne_110m_admin_0_countries.geojson');
const data = JSON.parse(readFileSync(input, 'utf8'));
const Q = 2;
const out = [];
for (const f of data.features) {
  const p = f.properties;
  let code = p.ISO_A2_EH && p.ISO_A2_EH !== '-99' ? p.ISO_A2_EH : p.ISO_A2 !== '-99' ? p.ISO_A2 : '';
  if (!/^[A-Z]{2}$/.test(code)) continue;
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  // The biggest ring decides where the country is "centred"; outer rings only, holes are dropped (lakes).
  const rings = [];
  let best = { area: -1, lon: 0, lat: 0 };
  for (const poly of polys) {
    const ring = poly[0];
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    const q = [];
    let last = null;
    for (const [x, y] of ring) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      const pt = [Math.round(x * Q), Math.round(y * Q)];
      if (last && last[0] === pt[0] && last[1] === pt[1]) continue;
      q.push(pt);
      last = pt;
    }
    if (q.length < 4) continue;
    const flat = [];
    q.forEach(([x, y], i) => (i === 0 ? flat.push(x, y) : flat.push(x - q[i - 1][0], y - q[i - 1][1])));
    rings.push(flat);
    const area = (maxX - minX) * (maxY - minY);
    if (area > best.area) best = { area, lon: (minX + maxX) / 2, lat: (minY + maxY) / 2 };
  }
  if (!rings.length) continue;
  const lon = Number.isFinite(p.LABEL_X) ? p.LABEL_X : best.lon;
  const lat = Number.isFinite(p.LABEL_Y) ? p.LABEL_Y : best.lat;
  out.push([code, p.NAME, Math.round(lon * 2) / 2, Math.round(lat * 2) / 2, rings]);
}
out.sort((a, b) => a[1].localeCompare(b[1]));
writeFileSync(new URL('../packages/app/src/journey/world.json', import.meta.url), JSON.stringify({ q: Q, countries: out }));
console.log(`${out.length} countries`);
