// CineVault API Smoke Test — verifies core endpoints respond cleanly
const API = process.env.CINEVAULT_API || 'http://127.0.0.1:3001';

const checks = [
  { name: 'GET /api/files', url: `${API}/api/files`, validate: d => d.success === true && Array.isArray(d.files) },
  { name: 'GET /api/upcoming-releases (kollywood 2026)', url: `${API}/api/upcoming-releases?lang=kollywood&years=2026`, validate: d => d.success === true && Array.isArray(d.movies) },
  { name: 'GET /api/worldwide-search', url: `${API}/api/worldwide-search?q=&type=all&language=all&year=all&page=1`, validate: d => d.success === true && Array.isArray(d.results) },
  { name: 'GET /api/source-health', url: `${API}/api/source-health`, validate: d => d.success === true && typeof d.total === 'number' },
  { name: 'GET /api/filter-presets', url: `${API}/api/filter-presets`, validate: d => d.success === true && Array.isArray(d.presets) },
  { name: 'GET /api/mood/profiles', url: `${API}/api/mood/profiles`, validate: d => d.success === true && Array.isArray(d.profiles) && d.profiles.length === 12 },
  { name: 'GET /api/mood/history', url: `${API}/api/mood/history`, validate: d => d.success === true && Array.isArray(d.weekly) },
  { name: 'GET /api/remote/status', url: `${API}/api/remote/status`, validate: d => d.success === true && typeof d.enabled === 'boolean' },
  { name: 'GET /api/party/rooms', url: `${API}/api/party/rooms`, validate: d => d.success === true && Array.isArray(d.rooms) },
];

(async () => {
  let failed = 0;
  for (const c of checks) {
    try {
      const res = await fetch(c.url, { signal: AbortSignal.timeout(15000) });
      const data = await res.json();
      if (!res.ok || !c.validate(data)) {
        console.error(`FAIL ${c.name}: status=${res.status}`);
        failed++;
      } else {
        console.log(`PASS ${c.name}`);
      }
    } catch (err) {
      console.error(`FAIL ${c.name}: ${err.message}`);
      failed++;
    }
  }
  process.exit(failed ? 1 : 0);
})();
