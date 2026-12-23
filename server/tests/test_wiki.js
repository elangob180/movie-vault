import axios from 'axios';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36';

async function test() {
  const title = 'Anbe Diana';
  // Test Wikipedia REST Summary with User-Agent
  try {
    const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
    const wikiRes = await axios.get(url, {
      headers: { 'User-Agent': USER_AGENT }
    });
    console.log('Wiki Summary response:', wikiRes.data.title);
    console.log('Wiki Summary originalimage:', wikiRes.data.originalimage);
    console.log('Wiki Summary thumbnail:', wikiRes.data.thumbnail);
  } catch (err) {
    console.log('Wiki summary failed:', err.message);
  }
}
test();
