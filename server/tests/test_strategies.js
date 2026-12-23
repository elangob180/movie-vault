import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function fetchPosterViaTMDB(title, industry) {
  const key = process.env.TMDB_API_KEY;
  if (!key) return null;
  try {
    const langMap = { Kollywood:'ta', Bollywood:'hi', Tollywood:'te', Mollywood:'ml', Japanese:'ja', Chinese:'zh', Korean:'ko' };
    const lang = langMap[industry] || 'en';
    const url = `https://api.themoviedb.org/3/search/movie?api_key=${key}&query=${encodeURIComponent(title)}&language=${lang}-${lang.toUpperCase()}&include_adult=false`;
    const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 6000 });
    const results = res.data?.results || [];
    let poster = results[0]?.poster_path;
    if (!poster && lang !== 'en') {
      const res2 = await axios.get(url.replace(`language=${lang}-${lang.toUpperCase()}`, 'language=en-US'), { headers: { 'User-Agent': USER_AGENT }, timeout: 6000 });
      poster = (res2.data?.results || [])[0]?.poster_path;
    }
    if (poster) return `https://image.tmdb.org/t/p/w300${poster}`;
  } catch {}
  return null;
}

async function fetchPosterViaRestSummary(pageTitle, lang = 'en') {
  const variants = [
    pageTitle,
    `${pageTitle} (film)`,
    `${pageTitle} (${lang === 'ta' ? 'Tamil' : lang === 'hi' ? 'Hindi' : lang === 'te' ? 'Telugu' : lang === 'ml' ? 'Malayalam' : ''} film)`,
  ];
  for (const variant of variants) {
    try {
      const slug = encodeURIComponent(variant.replace(/ /g, '_'));
      const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${slug}`;
      const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
      if (res.data?.thumbnail?.source) {
        return res.data.thumbnail.source.replace(/\/\d+px-/, '/300px-');
      }
    } catch {}
  }
  return null;
}

async function fetchPosterViaSearch(title, lang = 'en') {
  try {
    const queries = [title, `${title} film`];
    for (const q of queries) {
      const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=3&format=json&origin=*`;
      const searchRes = await axios.get(searchUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 6000 });
      const hits = searchRes.data?.query?.search || [];
      for (const hit of hits) {
        const snippet = (hit.snippet || '').toLowerCase();
        const htitle = (hit.title || '').toLowerCase();
        const firstWord = title.toLowerCase().split(' ')[0];
        if (!snippet.includes('film') && !snippet.includes('movie') && !snippet.includes('cinema') &&
            !htitle.includes(firstWord)) continue;
        const thumbUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(hit.title)}&prop=pageimages&format=json&pithumbsize=400&origin=*`;
        const thumbRes = await axios.get(thumbUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
        const pages = thumbRes.data?.query?.pages || {};
        const page = Object.values(pages)[0];
        if (page?.thumbnail?.source) return page.thumbnail.source;
      }
    }
  } catch {}
  return null;
}

async function fetchPosterViaBing(title, industry) {
  try {
    const q = `${title} ${industry || ''} movie poster`;
    const searchUrl = `https://www.bing.com/images/search?q=${encodeURIComponent(q)}`;
    const res = await axios.get(searchUrl, {
      headers: { 'User-Agent': USER_AGENT },
      timeout: 5000
    });
    const $ = cheerio.load(res.data);
    let posterUrl = null;
    const retailDomains = ['lowes.com', 'amazon.', 'ebay.', 'walmart.', 'shutterstock.', 'pinterest.', 'dreamstime.', 'istockphoto.'];
    $('.iusc').each((i, el) => {
      const m = $(el).attr('m');
      if (m && !posterUrl) {
        try {
          const parsed = JSON.parse(m);
          if (parsed.murl && parsed.murl.startsWith('http')) {
            const lowerUrl = parsed.murl.toLowerCase();
            const isSpam = retailDomains.some(domain => lowerUrl.includes(domain));
            if (!isSpam) posterUrl = parsed.murl;
          }
        } catch {}
      }
    });
    return posterUrl;
  } catch {}
  return null;
}

async function fetchPosterViaYahooWebSearch(title, year, industry) {
  try {
    const langMap = { Kollywood:'Tamil', Bollywood:'Hindi', Tollywood:'Telugu', Mollywood:'Malayalam' };
    const lang = langMap[industry] || '';
    const q = `${title} ${year ? `(${year})` : ''} ${lang} movie poster`;
    const searchUrl = `https://search.yahoo.com/search?p=${encodeURIComponent(q)}`;
    const res = await axios.get(searchUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
      timeout: 5000
    });
    const $ = cheerio.load(res.data);
    const imgs = [];
    $('img').each((i, el) => {
      const src = $(el).attr('src') || $(el).attr('data-src');
      if (src && src.startsWith('http')) {
        const lowerSrc = src.toLowerCase();
        const isYahooIcon = lowerSrc.includes('yimg.com/') || lowerSrc.includes('favicon') || lowerSrc.includes('search_favicon');
        if (!isYahooIcon) imgs.push(src);
      }
    });
    return imgs[0] || null;
  } catch {}
  return null;
}

const movies = [
  { title: 'Euphoria', year: '2026', industry: 'Kollywood' },
  { title: 'Rajathandhiram', year: '2026', industry: 'Kollywood' },
  { title: 'Anivaan', year: '2026', industry: 'Kollywood' },
  { title: 'Anbe Diana', year: '2026', industry: 'Kollywood' },
  { title: 'Razor', year: '2026', industry: 'Kollywood' }
];

async function runTests() {
  for (const m of movies) {
    console.log(`\n--- Testing movie: ${m.title} (${m.year}) [${m.industry}] ---`);
    const tmdb = await fetchPosterViaTMDB(m.title, m.industry);
    console.log(`  TMDB:          ${tmdb}`);
    const rest = await fetchPosterViaRestSummary(m.title, 'ta');
    console.log(`  Rest (ta):     ${rest}`);
    const restEn = await fetchPosterViaRestSummary(m.title, 'en');
    console.log(`  Rest (en):     ${restEn}`);
    const searchTa = await fetchPosterViaSearch(m.title, 'ta');
    console.log(`  Search (ta):   ${searchTa}`);
    const bing = await fetchPosterViaBing(m.title, m.industry);
    console.log(`  Bing:          ${bing}`);
    const yahoo = await fetchPosterViaYahooWebSearch(m.title, m.year, m.industry);
    console.log(`  Yahoo:         ${yahoo}`);
  }
}

runTests();
