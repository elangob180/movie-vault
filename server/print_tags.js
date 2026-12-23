import axios from 'axios';

async function test() {
  const q = 'Anbe Diana Tamil movie poster';
  const searchUrl = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`;
  const res = await axios.get(searchUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
    }
  });
  console.log('HTML length:', res.data.length);
  console.log('HTML snippet:');
  console.log(res.data.slice(0, 3000));
}
test();
