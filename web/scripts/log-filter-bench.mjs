// Run with hb-web node scripts/log-filter-bench.mjs (Node type stripping).
import { performance } from 'node:perf_hooks';
import { Ring, FilterCache, filterRows, matcher } from '../src/routes/logs/model.ts';
const ring = new Ring(50000);
ring.append(Array.from({ length: 5000 }, (_, t) => ({ c: 'app', t, m: `Request ${t}: ${t % 7 ? 'OK' : 'error'} ${'payload '.repeat(20)}` })));
const search = matcher('error', false, false).test;
for (const mode of ['full', 'cached']) {
  const times = [];
  for (let sample = 0; sample < 7; sample++) {
    const cache = new FilterCache();
    cache.get(ring.rows, 'error', search, true, 3, 'ewido');
    const start = performance.now();
    for (let frame = 0; frame < 100; frame++) {
      if (mode === 'full') filterRows(ring.rows, search, true, 3, 'ewido');
      else cache.get(ring.rows, 'error', search, true, 3, 'ewido');
    }
    times.push(performance.now() - start);
  }
  console.log(`${mode}: 100 repaints, 5000 rows, milliseconds: ${times.map(t => t.toFixed(3)).join(', ')}`);
}
