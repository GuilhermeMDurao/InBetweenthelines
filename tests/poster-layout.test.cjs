const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const site = path.join(__dirname, '../HTML/latam-artists');
const layout = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(site, 'map-layout.js'), 'utf8'), layout);
const clip = layout.connectionEndpoints;

function checkBorders(from, to, ends) {
  assert.ok(ends);
  assert.ok(Math.abs(Math.hypot(ends.start.x - from.x, ends.start.y - from.y) - 4.5) < 1e-9);
  assert.ok(Math.abs(Math.max(Math.abs(ends.end.x - to.x), Math.abs(ends.end.y - to.y)) - 4) < 1e-9);
  const dx = to.x - from.x, dy = to.y - from.y;
  assert.ok((ends.end.x - ends.start.x) * dx + (ends.end.y - ends.start.y) * dy > 0);
}

test('horizontal, vertical and diagonal links stop at both symbol borders', () => {
  const from = { x: 10, y: 10 };
  for (const to of [{ x: 100, y: 10 }, { x: 10, y: 100 }, { x: 100, y: 100 }, { x: -80, y: -60 }]) {
    checkBorders(from, to, clip(from, to, 4.5, 4));
  }
});

test('coincident or overlapping symbols do not produce reversed or invalid links', () => {
  assert.equal(clip({ x: 0, y: 0 }, { x: 0, y: 0 }, 4.5, 4), null);
  assert.equal(clip({ x: 0, y: 0 }, { x: 5, y: 0 }, 4.5, 4), null);
});

test('every link in the full dataset uses the correct circle and square boundaries', () => {
  layout.data = JSON.parse(fs.readFileSync(path.join(site, 'data/artist-institutions-v8.json'), 'utf8'));
  const artists = vm.runInContext('placeArtists(data.artists, MAP_WIDTH).placed', layout);
  const institutions = vm.runInContext('[...placeInstitutions(data.institutions.norte, MAP_WIDTH, Y_NORTH_TOP, Y_NORTH_BOTTOM).placed, ...placeInstitutions(data.institutions.sul, MAP_WIDTH, Y_SOUTH_TOP, Y_SOUTH_BOTTOM).placed]', layout);
  const byArtist = new Map(artists.map((node) => [node.item.id, node]));
  const byInstitution = new Map(institutions.map((node) => [node.item.id, node]));
  let checked = 0;
  for (const link of layout.data.links) {
    const from = byArtist.get(link.artistId), to = byInstitution.get(link.institutionId);
    if (!from || !to) continue;
    checkBorders(from, to, clip(from, to, 4.5, 4));
    checked++;
  }
  assert.ok(checked > 1000);
});

test('institutions of many countries never overlap at the border', () => {
  const items = Array.from({ length: 40 }, (_, i) => ({ name: `i${i}`, country: `c${i}`, lon: i, lat: 0 }));
  const { placed } = layout.placeInstitutions(items, 1140, 18, 140);
  const xs = placed.map((p) => p.x).sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= 8 - 1e-9);
});
