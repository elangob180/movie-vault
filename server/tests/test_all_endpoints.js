import axios from 'axios';

const API = 'http://127.0.0.1:3001';

async function testEndpoints() {
  console.log('🧪 Starting Endpoints Audit...\n');

  const tests = [
    { name: 'GET /api/files', fn: () => axios.get(`${API}/api/files`) },
    { name: 'GET /api/history', fn: () => axios.get(`${API}/api/history`) },
    { name: 'GET /api/download-status', fn: () => axios.get(`${API}/api/download-status`) },
    { name: 'GET /api/upcoming-releases', fn: () => axios.get(`${API}/api/upcoming-releases?years=2025&lang=isaidub`) },
    { name: 'POST /api/search-movies', fn: () => axios.post(`${API}/api/search-movies`, { query: 'Amaran' }) },
    { name: 'GET /api/trailer', fn: () => axios.get(`${API}/api/trailer?title=Amaran`) },
    { name: 'GET /api/movie-poster', fn: () => axios.get(`${API}/api/movie-poster?title=Amaran&industry=Kollywood&year=2024`) },
    { name: 'POST /api/inspect-media', fn: () => axios.post(`${API}/api/inspect-media`, { url: 'https://isaidub.ceo/movie/amaran-2024-tamil-movie/' }) },
    { name: 'GET /api/movie-info', fn: () => axios.get(`${API}/api/movie-info?title=Amaran&year=2024&industry=Kollywood`) },
  ];

  for (const t of tests) {
    try {
      const res = await t.fn();
      console.log(`✅ ${t.name}: STATUS ${res.status}`);
    } catch (err) {
      console.error(`❌ ${t.name}: ERROR ${err.message}`);
    }
  }

  console.log('\n🏁 Audit complete.');
}

testEndpoints();
