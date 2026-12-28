// The online reader is called through this server so the key never reaches the browser.
process.env.USE_MOCK = 'false';
process.env.TURSO_DATABASE_URL = '';
process.env.TURSO_AUTH_TOKEN = '';
process.env.AZURE_VISION_KEY = '';
process.env.AZURE_VISION_ENDPOINT = '';
process.env.OCR_SPACE_API_KEY = ''; // set, so the local .env cannot fill it in

const test = require('node:test');
const assert = require('node:assert/strict');

const app = require('../server');

const realFetch = global.fetch;
let sent = [];
let answer = { ParsedResults: [{ ParsedText: 'PNR 2101234567' }], IsErroredOnProcessing: false };

const azureText = text => () => new Response(JSON.stringify({ readResult: { blocks: [{ lines: text.split('\n').map(line => ({ text: line })) }] } }));
let azure = azureText('Train 12046\nPNR 2101234567');
const withAzure = () => { process.env.AZURE_VISION_KEY = 'azure-key'; process.env.AZURE_VISION_ENDPOINT = 'https://example.cognitiveservices.azure.com/'; };

async function post(body, ip) {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  global.fetch = async (url, options) => {
    sent.push({ url: String(url), options });
    if (String(url).includes('azure')) return azure();
    return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } });
  };
  try {
    const response = await realFetch(`http://127.0.0.1:${server.address().port}/api/ocr`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  } finally {
    global.fetch = realFetch;
    await new Promise(resolve => server.close(resolve));
  }
}

const image = 'data:image/jpeg;base64,aGVsbG8=';

test('without a key nothing is sent anywhere', async () => {
  sent = [];
  const { status } = await post({ image }, '10.1.0.1');
  assert.equal(status, 503);
  assert.equal(sent.length, 0);
});

test('a picture is passed on with the key in a header and its text returned', async () => {
  process.env.OCR_SPACE_API_KEY = 'test-key';
  sent = [];
  const { status, body } = await post({ image }, '10.1.0.2');
  assert.equal(status, 200);
  assert.deepEqual(body, { text: 'PNR 2101234567' });
  assert.equal(sent[0].url, 'https://api.ocr.space/parse/image');
  assert.equal(sent[0].options.headers.apikey, 'test-key');
  assert.equal(sent[0].options.body.get('OCREngine'), '2');
  assert.equal(sent[0].options.body.get('base64Image'), image);
});

test('only pictures are accepted', async () => {
  process.env.OCR_SPACE_API_KEY = 'test-key';
  sent = [];
  assert.equal((await post({ image: 'https://example.com/a.jpg' }, '10.1.0.3')).status, 400);
  assert.equal(sent.length, 0);
});

test('a failure at the reader is reported without its details', async () => {
  process.env.OCR_SPACE_API_KEY = 'test-key';
  answer = { IsErroredOnProcessing: true, ErrorMessage: ['secret internal detail'] };
  const { status, body } = await post({ image }, '10.1.0.4');
  assert.equal(status, 502);
  assert.doesNotMatch(body.error, /secret/);
});

test('Azure reads first, with its key in a header and the picture as bytes', async () => {
  withAzure();
  sent = [];
  const { status, body } = await post({ image }, '10.1.0.5');
  assert.equal(status, 200);
  assert.deepEqual(body, { text: 'Train 12046\nPNR 2101234567' });
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /^https:\/\/example\.cognitiveservices\.azure\.com\/computervision\/imageanalysis:analyze\?features=read/);
  assert.equal(sent[0].options.headers['Ocp-Apim-Subscription-Key'], 'azure-key');
  assert.equal(sent[0].options.body.toString(), 'hello');
});

test('OCR.space takes over when Azure refuses, and gives the second opinion', async () => {
  withAzure();
  answer = { ParsedResults: [{ ParsedText: 'from the other' }], IsErroredOnProcessing: false };
  sent = [];
  assert.deepEqual((await post({ image, second: true }, '10.1.0.6')).body, { text: 'from the other' });
  assert.equal(sent.length, 1);
  azure = () => new Response('{}', { status: 429 });
  sent = [];
  assert.deepEqual((await post({ image }, '10.1.0.6')).body, { text: 'from the other' });
  assert.equal(sent.length, 2);
});
