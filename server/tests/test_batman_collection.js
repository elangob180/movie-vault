import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function testBatmanCollection() {
  const url = 'https://isaidub.ceo/movie/tamil-dubbed-movies-collections/';
  const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT } });
  const $ = cheerio.load(res.data);

  console.log('--- Collections Page Links ---');
  $('a').each((_, el) => {
    const href = $(el).attr('href');
    const text = $(el).text().trim();
    if (href && (text.includes('Batman') || text.includes('Trilogy') || text.includes('Collection') || text.includes('Species') || text.includes('Matrix'))) {
      console.log(`Text: "${text}" | Href: ${href}`);
    }
  });
}

testBatmanCollection();
