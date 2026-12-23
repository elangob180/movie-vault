import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function testBatmanFolder() {
  const url = 'https://isaidub.ceo/movie/batman-triology-tamil-dubbed-collections/';
  console.log(`Fetching: ${url}`);
  const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT } });
  const $ = cheerio.load(res.data);

  console.log('--- Page Title ---', $('title').text().trim());

  console.log('--- All Links in Folder ---');
  $('a').each((_, el) => {
    const href = $(el).attr('href');
    const text = $(el).text().trim();
    if (href && text.length > 2) {
      console.log(`[${text}] -> ${href}`);
    }
  });
}

testBatmanFolder();
