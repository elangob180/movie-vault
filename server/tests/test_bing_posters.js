import axios from 'axios';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function fetchPosterViaBing(title) {
  try {
    const query = `${title} movie poster`;
    const searchUrl = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&first=1`;
    const resp = await axios.get(searchUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
    const m = resp.data.match(/murl&quot;:&quot;(https?:[^&]+\.(?:jpg|jpeg|png|webp)[^&]*)&quot;/i);
    if (m && m[1]) return m[1];
  } catch {}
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

  for (const t of titles) {
    const poster = await fetchPosterViaBing(t);
    console.log(`${t} => ${poster}`);
  }
}

test();
