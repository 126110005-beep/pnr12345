// Builds data/platforms.json: where each station is and where its numbered platforms run.
//
//   node scripts/update-platforms.js BRC ADI ST    adds or refreshes these stations
//
// Station positions: Datameet Indian Railways dataset (CC0), as used for the station names.
// Platforms: OpenStreetMap, © OpenStreetMap contributors, Open Database License
// (https://www.openstreetmap.org/copyright). The resulting file stays under that licence.
// One small area is read for each station, so do not use this for hundreds of them at once.
const fs = require('node:fs');
const path = require('node:path');
// Read directly: rail-enquiries.js needs the file this script makes.
const stationNames = { ...require('../data/station-metadata.json'), ...require('../data/stations.json') };

const POSITIONS = 'https://raw.githubusercontent.com/datameet/railways/master/stations.json';
const OUTPUT = path.join(__dirname, '..', 'data', 'platforms.json');
const NEAR_STATION_M = 1200; // a long platform's middle can be this far from the station's point
const SHORTEST_M = 80;
const AGENT = { 'User-Agent': 'station-platform-map/1.0' };
const round = value => Number(value.toFixed(5)); // about one metre

function metres(a, b) {
  const x = (a[1] - b[1]) * Math.cos((a[0] + b[0]) / 2 * Math.PI / 180) * 111320;
  return Math.hypot(x, (a[0] - b[0]) * 110574);
}

// "2;2A;3" or "Platform 2 & 3" -> ["2", "2A", "3"]
function platformNumbers(tags) {
  const text = tags.ref || tags.local_ref || (/platform|^\s*pf/i.test(tags.name || '') ? tags.name : '') || '';
  return [...new Set((text.toUpperCase().match(/\b\d{1,2}[A-Z]?\b/g) || []))];
}

// The two points furthest apart are the ends of the platform.
function ends(points) {
  let best = [points[0], points[0], 0];
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const length = metres(points[i], points[j]);
      if (length > best[2]) best = [points[i], points[j], length];
    }
  }
  return best;
}

// The numbered platforms near a station, from the map's nodes, ways and relations.
function platformsNear(at, elements) {
  const byId = new Map(elements.map(item => [`${item.type}${item.id}`, item]));
  const wayPoints = way => ((way && way.nodes) || []).map(id => byId.get(`node${id}`)).filter(Boolean).map(node => [node.lat, node.lon]);
  const found = new Map();
  for (const item of elements) {
    const tags = item.tags || {};
    if (tags.railway !== 'platform' && !(tags.public_transport === 'platform' && tags.train === 'yes')) continue;
    const numbers = platformNumbers(tags);
    const points = item.type === 'way' ? wayPoints(item)
      : (item.members || []).filter(member => member.type === 'way').flatMap(member => wayPoints(byId.get(`way${member.ref}`)));
    if (!numbers.length || points.length < 2) continue;
    const [a, b] = ends(points);
    if (metres(at, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]) > NEAR_STATION_M) continue;
    // One platform is sometimes drawn in pieces, so pieces with the same numbers are joined.
    const key = numbers.join(';');
    found.set(key, [...(found.get(key) || []), ...points]);
  }
  return [...found].map(([key, points]) => [key, ...ends(points)])
    .filter(([, , , length]) => length >= SHORTEST_M && length < 1500)
    .map(([key, a, b]) => [key, ...a.map(round), ...b.map(round)]);
}

// The dataset is older than these renamings.
const RENAMED = { BCT: 'MMCT', CSTM: 'CSMT', ALD: 'PRYJ', MGS: 'DDU' };

function positions(dataset) {
  const output = {};
  for (const { properties, geometry } of dataset.features) {
    const listed = String((properties && properties.code) || '').trim().toUpperCase();
    const code = RENAMED[listed] || listed;
    const [lon, lat] = (geometry && geometry.coordinates) || [];
    const inIndia = lat > 6 && lat < 38 && lon > 68 && lon < 98;
    if (stationNames[code] && inIndia) output[code] = [[round(lat), round(lon)]];
  }
  return output;
}

// Next-door stations, such as Bandra and Bandra Terminus, use the same platform numbers. A platform
// belongs to the station it is nearest, and a number found twice is left out: guessing could send
// someone to the wrong place.
function withoutDoubts(all) {
  const places = Object.entries(all).map(([code, entry]) => [code, entry[0]]);
  const output = {};
  for (const [code, [at, ...platforms]] of Object.entries(all)) {
    const others = platforms.length ? places
      // Closer than this is the same station under an older code, such as its metre-gauge part.
      .filter(([name, place]) => name !== code && metres(place, at) > 350 && metres(place, at) < 4000) : [];
    const own = platforms.filter(([, a, b, c, d]) => {
      const middle = [(a + c) / 2, (b + d) / 2];
      return !others.some(([, place]) => metres(place, middle) < metres(at, middle));
    });
    const times = {};
    own.forEach(([numbers]) => numbers.split(';').forEach(number => { times[number] = (times[number] || 0) + 1; }));
    output[code] = [at, ...own.filter(([numbers]) => numbers.split(';').every(number => times[number] === 1))];
  }
  return output;
}

async function getJson(url) {
  const response = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(40 * 1000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function main(codes) {
  const old = fs.existsSync(OUTPUT) ? JSON.parse(fs.readFileSync(OUTPUT, 'utf8')) : {};
  let output = positions(await getJson(POSITIONS));
  if (Object.keys(output).length < 3000) throw new Error('Too few stations were found. Nothing was written.');
  for (const [code, entry] of Object.entries(old)) if (output[code]) output[code].push(...entry.slice(1));

  for (const code of codes) {
    if (!output[code]) { console.log(`${code}: position not known`); continue; }
    const [lat, lon] = output[code][0];
    try {
      const area = [lon - 0.011, lat - 0.009, lon + 0.011, lat + 0.009].map(value => value.toFixed(5)).join(',');
      const { elements } = await getJson(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${area}`);
      const platforms = platformsNear([lat, lon], elements);
      output[code] = [output[code][0], ...platforms];
      console.log(`${code}: ${platforms.map(entry => entry[0]).join(', ') || 'no numbered platforms on the map'}`);
    } catch (error) {
      console.log(`${code}: ${error.message}; left as it was`);
    }
    await new Promise(resolve => { setTimeout(resolve, 1500); }); // go gently on a shared service
  }

  output = withoutDoubts(output);
  const all = Object.keys(output).sort();
  fs.writeFileSync(OUTPUT, `{\n${all.map(code => `${JSON.stringify(code)}:${JSON.stringify(output[code])}`).join(',\n')}\n}\n`);
  console.log(`${all.length} stations, ${all.filter(code => output[code].length > 1).length} with numbered platforms`);
}

module.exports = { platformsNear, platformNumbers, positions, withoutDoubts };

if (require.main === module) {
  main(process.argv.slice(2).map(code => code.toUpperCase())).catch(error => { console.error(error.message); process.exitCode = 1; });
}
