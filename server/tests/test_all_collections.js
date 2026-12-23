import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function fetchCollectionsFromPage(url) {
  const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 12000 });
  const $ = cheerio.load(res.data);
  
  const collections = [];
  $('a').each((_, el) => {
    const href = $(el).attr('href') || '';
    const text = $(el).text().trim();
    // Only real collection URLs (not pagination)
    if (
      href.includes('/movie/') &&
      /collection|duology|trilogy|quadrilogy|pentalogy|anthology/i.test(href) &&
      !/get-page|page=/.test(href)
    ) {
      const fullHref = href.startsWith('http') ? href : new URL(href, url).href;
      if (!collections.some(c => c.href === fullHref) && text.length > 3) {
        collections.push({ title: text, href: fullHref });
      }
    }
  });

  // Detect how many pages there are
  let maxPage = 1;
  $('a').each((_, el) => {
    const href = $(el).attr('href') || '';
    const m = href.match(/get-page=(\d+)/);
    if (m) maxPage = Math.max(maxPage, parseInt(m[1]));
  });

  return { collections, maxPage };
}

async function run() {
  const baseUrl = 'https://isaidub.ceo/movie/tamil-dubbed-movies-collections/';
  const { collections: page1, maxPage } = await fetchCollectionsFromPage(baseUrl);
  console.log(`Page 1: ${page1.length} collections | Total pages: ${maxPage}`);

  let allCollections = [...page1];

  for (let p = 2; p <= maxPage; p++) {
    const url = `${baseUrl}?get-page=${p}`;
    const { collections } = await fetchCollectionsFromPage(url);
    const newOnes = collections.filter(x => !allCollections.some(y => y.href === x.href));
    console.log(`Page ${p}: ${collections.length} on page, ${newOnes.length} new`);
    allCollections = [...allCollections, ...newOnes];
  }

  console.log(`\n=== TOTAL UNIQUE COLLECTIONS: ${allCollections.length} ===`);
  allCollections.forEach((c, i) => console.log(`${i+1}. ${c.title} => ${c.href}`));
}

run();
