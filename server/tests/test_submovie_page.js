import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function testSubMoviePage() {
  const url = 'https://isaidub.ceo/movie/the-dark-knight-2008-tamil-dubbed-movie/';
  console.log(`Fetching sub movie page: ${url}`);
  const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT } });
  const $ = cheerio.load(res.data);

  console.log('Title:', $('title').text().trim());
  console.log('Links:');
  $('a').each((_, el) => {
    const href = $(el).attr('href');
    const text = $(el).text().trim();
    if (href && text.length > 2 && !/home|dmca|contact|telegram/i.test(text)) {
      console.log(`  [${text}] -> ${href}`);
    }
  });
}

testSubMoviePage();
