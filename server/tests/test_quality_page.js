import axios from 'axios';
import * as cheerio from 'cheerio';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function testQualityPage() {
  const url = 'https://isaidub.ceo/movie/39648/';
  console.log(`Fetching quality page: ${url}`);
  const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT } });
  const $ = cheerio.load(res.data);

  console.log('Title:', $('title').text().trim());
  $('a').each((_, el) => {
    const h = $(el).attr('href');
    const txt = $(el).text().trim();
    if (h && txt.length > 1) {
      console.log(`  Link: [${txt}] -> ${h}`);
    }
  });
}

testQualityPage();
