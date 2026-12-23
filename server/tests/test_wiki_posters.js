import axios from 'axios';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function fetchWikiSummaryPoster(title) {
  const variants = [title, `${title} (film)`, `${title} (franchise)`, `${title} (film series)`];
  for (const v of variants) {
    try {
      const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(v.replace(/\s+/g, '_'))}`;
      const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 4000 });
      if (res.data && res.data.thumbnail && res.data.thumbnail.source) {
        return res.data.thumbnail.source;
      }
    } catch {}
  }
  return null;
}

async function test() {
  const titles = [
    'Batman',
    'Transformers',
    'The Matrix',
    'Transporter',
    'Spider-Man',
    'The Mummy',
    'Species',
    'Home Alone',
    'The Lord of the Rings',
    'X-Men'
  ];

  console.log('=== Testing Wikipedia REST Summary Poster ===\n');
  for (const t of titles) {
    const poster = await fetchWikiSummaryPoster(t);
    console.log(`${t} => ${poster}`);
  }
}

test();
