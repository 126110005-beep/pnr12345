// Small MNIST classifier for isolated rows of ten separate, dark handwritten digits.
// Only makes suggestions. Never send its predictions for automatic booking checks.
(function (root) {
  function classify(input, layers) {
    for (const { weights, bias, scale } of layers) {
      const scores = bias.slice();
      for (let i = 0; i < input.length; i++) {
        if (!input[i]) continue;
        const factor = input[i] * scale;
        for (let j = 0; j < scores.length; j++) scores[j] += factor * weights[i * scores.length + j];
      }
      if (scores.length === 10) {
        const best = Math.max(...scores);
        const probability = 1 / scores.reduce((sum, score) => sum + Math.exp(score - best), 0);
        return probability >= 0.8 ? scores.indexOf(best) : null;
      }
      input = scores.map(score => Math.max(0, score));
    }
    return null;
  }

  // Half-open runs of ink, separated by whitespace.
  function spans(counts) {
    const out = [];
    for (let i = 0; i < counts.length;) {
      if (!counts[i]) { i++; continue; }
      const start = i;
      while (counts[i]) i++;
      if (i - start >= 2) out.push([start, i]);
    }
    return out;
  }

  function read(ink, width, height, layers) {
    const rows = new Uint32Array(height);
    for (let i = 0; i < ink.length; i++) if (ink[i]) rows[Math.floor(i / width)]++;
    for (const [top, bottom] of spans(rows)) {
      const h = bottom - top;
      if (h < 12 || h > width / 3) continue;
      const columns = new Uint32Array(width);
      for (let y = top; y < bottom; y++) {
        for (let x = 0; x < width; x++) columns[x] += ink[y * width + x];
      }
      const boxes = spans(columns);
      if (boxes.length !== 10 || boxes[9][1] - boxes[0][0] > 16 * h) continue;
      let result = '';
      for (const [left, right] of boxes) {
        const w = right - left;
        const occupied = y => ink.subarray(y * width + left, y * width + right).includes(1);
        let a = top, b = bottom;
        while (a < b && !occupied(a)) a++;
        while (b > a && !occupied(b - 1)) b--;
        if (b - a < h * 0.55 || w > h * 1.4) break;
        const input = new Uint8Array(320);
        for (let i = 0; i < input.length; i++) {
          const y = a + Math.floor((Math.floor(i / 16) + 0.5) * (b - a) / 20);
          const x = left + Math.floor((i % 16 + 0.5) * w / 16);
          input[i] = ink[y * width + x];
        }
        const digit = classify(input, layers);
        if (digit === null) break;
        result += digit;
      }
      if (result.length === 10) return result;
    }
    return '';
  }

  let model;
  async function suggest(canvas) {
    if (!model) model = fetch('/vendor/digits/model.json').then(response => {
      if (!response.ok) throw new Error('Digit model unavailable');
      return response.json();
    }).catch(error => { model = null; throw error; });
    const layers = await model;
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    const ink = new Uint8Array(width * height);
    for (let i = 0; i < ink.length; i++) ink[i] = data[i * 4] < 160 ? 1 : 0;
    return read(ink, width, height, layers);
  }
  if (typeof module === 'object') module.exports = { read };
  else root.TicketDigits = { suggest };
})(globalThis);
