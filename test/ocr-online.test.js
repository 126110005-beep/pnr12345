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

test('OCR.space reads first, so its larger allowance is used before Azure\'s', async () => {
  withAzure();
  answer = { ParsedResults: [{ ParsedText: 'from OCR.space' }], IsErroredOnProcessing: false };
  sent = [];
  assert.deepEqual((await post({ image, turn: 0 }, '10.1.0.5')).body, { text: 'from OCR.space' });
  assert.equal(sent.length, 1);
});

test('Azure gives the second reading, with its key in a header and the picture as bytes', async () => {
  withAzure();
  sent = [];
  const { body } = await post({ image, second: true, turn: 1 }, '10.1.0.6');
  assert.deepEqual(body, { text: 'Train 12046\nPNR 2101234567' });
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /^https:\/\/example\.cognitiveservices\.azure\.com\/computervision\/imageanalysis:analyze\?features=read/);
  assert.equal(sent[0].options.headers['Ocp-Apim-Subscription-Key'], 'azure-key');
  assert.equal(sent[0].options.body.toString(), 'hello');
});

test('Azure takes over when OCR.space refuses', async () => {
  withAzure();
  answer = { IsErroredOnProcessing: true };
  sent = [];
  assert.match((await post({ image, turn: 0 }, '10.1.0.7')).body.text, /2101234567/);
  assert.equal(sent.length, 2);
  answer = { ParsedResults: [{ ParsedText: 'from OCR.space' }], IsErroredOnProcessing: false };
});

const print = letter => letter.repeat(64);

test('the same picture shared again is answered without any reader', async () => {
  withAzure();
  await post({ image, turn: 0, file: print('a') }, '10.1.0.8');
  sent = [];
  const { body } = await post({ image, turn: 0, file: print('a') }, '10.1.0.8');
  assert.deepEqual(body, { text: 'from OCR.space', readings: 1 });
  assert.equal(sent.length, 0);
  // A further reading is still possible, and is remembered as well.
  await post({ image, second: true, turn: 1, file: print('a') }, '10.1.0.8');
  assert.equal(sent.length, 1);
  assert.match((await post({ image, turn: 0, file: print('a') }, '10.1.0.8')).body.text, /from OCR\.space[^]*2101234567/);
  // Another picture is not mixed up with it.
  assert.equal((await post({ image, turn: 0, file: print('b') }, '10.1.0.8')).body.readings, undefined);
});

test('Azure is left alone once its share for the day is used', async () => {
  withAzure();
  process.env.AZURE_MONTHLY_PICTURES = '1';
  sent = [];
  assert.deepEqual((await post({ image, second: true, turn: 1 }, '10.1.0.9')).body, { text: 'from OCR.space' });
  assert.ok(sent.every(call => !call.url.includes('azure')));
  delete process.env.AZURE_MONTHLY_PICTURES;
});

test('OCR.space is left alone once its pictures for the day are used, and Azure steps in', async () => {
  withAzure();
  process.env.OCR_SPACE_DAILY_PICTURES = '1'; // the tests above have used more than that
  sent = [];
  const { status, body } = await post({ image, turn: 0 }, '10.1.0.10');
  assert.equal(status, 200);
  assert.match(body.text, /2101234567/);
  assert.ok(sent.every(call => call.url.includes('azure')));
});

test('when both allowances are used up the phone is told so, and nothing is sent', async () => {
  withAzure();
  process.env.OCR_SPACE_DAILY_PICTURES = '1';
  process.env.AZURE_MONTHLY_PICTURES = '1';
  sent = [];
  const errors = [];
  const realError = console.error;
  console.error = (...parts) => errors.push(parts.join(' '));
  try {
    const { status, body } = await post({ image, turn: 0 }, '10.1.0.11');
    assert.equal(status, 429);
    assert.equal(body.usedUp, true);
    assert.equal(sent.length, 0);
    assert.deepEqual(errors, []); // expected, so not logged as a failure
  } finally { console.error = realError; }
});

test('a reader that merely fails is not reported as used up', async () => {
  withAzure();
  process.env.OCR_SPACE_DAILY_PICTURES = '1';
  delete process.env.AZURE_MONTHLY_PICTURES;
  azure = () => new Response('{}', { status: 500 });
  const { status, body } = await post({ image, turn: 0 }, '10.1.0.12');
  assert.equal(status, 502);
  assert.equal(body.usedUp, undefined);
  azure = azureText('Train 12046\nPNR 2101234567');
  delete process.env.OCR_SPACE_DAILY_PICTURES;
});
