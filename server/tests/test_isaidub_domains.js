import axios from 'axios';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const domains = [
  'isaidub.ceo',
  'isaidub.one',
  'isaidub.co',
  'isaidub.la',
  'isaidub.me',
  'isaidub.com',
  'isaidub.net'
];

async function checkDomains() {
  for (const d of domains) {
    try {
      const url = `https://${d}/movie/tamil-dubbed-movies-collections/`;
      const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000, maxRedirects: 5 });
      console.log(`SUCCESS [${d}] -> Status: ${res.status}, Length: ${res.data.length}, URL: ${res.request.res.responseUrl || url}`);
    } catch (err) {
      console.log(`FAILED [${d}] -> ${err.message}`);
    }
  }
}

checkDomains();
