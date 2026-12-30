// Shared geometry for the interactive map and the static poster.
const LABEL_W = 132;
const PAD_R = 48;
const NODE = 9;
const INST = 8;
const COLLIDE_PAD = 1; // espaço vertical entre bolinhas
const INST_PAD = 1.5; // espaço vertical entre quadrados
const GAP_X = 0; // sem padding lateral entre nós do mesmo país
const COUNTRY_GAP = 16; // gap only between different countries
const MAP_WIDTH = 1140; // Stable proportions; the SVG scales to the available space.
const HEIGHT = 660;

const COUNTRY_EN = {
  "Austrália": "Australia",
  "Bélgica": "Belgium",
  "Bolívia": "Bolivia",
  "China": "China",
  "Coreia do Sul": "South Korea",
  "Dinamarca": "Denmark",
  "Emirados Árabes Unidos": "United Arab Emirates",
  "Equador": "Ecuador",
  "Finlândia": "Finland",
  "Honduras": "Honduras",
  "Hong Kong": "Hong Kong",
  "Irlanda": "Ireland",
  "Japão": "Japan",
  "Líbano": "Lebanon",
  "Paraguai": "Paraguay",
  "Peru": "Peru",
  "Polônia": "Poland",
  "Portugal": "Portugal",
  "República Dominicana": "Dominican Republic",
  "Romênia": "Romania",
  "Singapura": "Singapore",
  "Suécia": "Sweden",
  "Turquia": "Turkey",
  Alemanha: "Germany",
  Argentina: "Argentina",
  Áustria: "Austria",
  Brasil: "Brazil",
  Canadá: "Canada",
  Chile: "Chile",
  Colômbia: "Colombia",
  "Costa Rica": "Costa Rica",
  Cuba: "Cuba",
  "El Salvador": "El Salvador",
  Espanha: "Spain",
  "Estados Unidos": "United States",
  França: "France",
  Guatemala: "Guatemala",
  Internacional: "International",
  Israel: "Israel",
  Itália: "Italy",
  México: "Mexico",
  Nicarágua: "Nicaragua",
  Noruega: "Norway",
  Panamá: "Panama",
  "Países Baixos": "Netherlands",
  "Porto Rico": "Puerto Rico",
  "Reino Unido": "United Kingdom",
  Suíça: "Switzerland",
  Uruguai: "Uruguay",
  Venezuela: "Venezuela",
};

function countryLabel(name) {
  if (!name) return "—";
  return COUNTRY_EN[name] || name;
}

const TIPO_EN = {
  universidade: "university",
  museu: "museum",
  laboratorio: "laboratory",
  premio: "prize",
  festival: "festival",
  associacao: "association",
  espaco_de_arte: "art space",
  arquivo: "archive",
};

function tipoLabel(tipo) {
  if (!tipo) return "";
  return TIPO_EN[tipo] || tipo.replaceAll("_", " ");
}
const Y_NORTH_TOP = 18;
const Y_NORTH_BOTTOM = 140;
const Y_ARTISTS_TOP = 158;
const Y_ARTISTS_BOTTOM = 420;
const Y_SOUTH_TOP = 440;
const Y_SOUTH_BOTTOM = 640;
const ARTIST_ROWS = 5;

function countryTokens(value) {
  return String(value || "")
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
}

function primaryCountry(artist) {
  return countryTokens(artist.country)[0] || "—";
}

function matchesCountry(artistCountry, selected) {
  if (!selected) return true;
  return countryTokens(artistCountry).includes(selected);
}

function shortLabel(text, max = 28) {
  const s = String(text || "");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function buildIndexes(links) {
  const byArtist = new Map();
  const byInstitution = new Map();
  for (const link of links) {
    if (!byArtist.has(link.artistId)) byArtist.set(link.artistId, []);
    byArtist.get(link.artistId).push(link);
    if (!byInstitution.has(link.institutionId)) byInstitution.set(link.institutionId, []);
    byInstitution.get(link.institutionId).push(link);
  }
  return { byArtist, byInstitution };
}

function institutionKey(id, nodes) {
  if (nodes.has(`norte:${id}`)) return `norte:${id}`;
  return `sul:${id}`;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

// Clip a connection to the visible borders of a circular artist and a square institution.
function connectionEndpoints(artist, institution, radius, halfSize) {
  const dx = institution.x - artist.x, dy = institution.y - artist.y;
  const distance = Math.hypot(dx, dy);
  if (!Number.isFinite(distance) || distance === 0) return null;
  const ux = dx / distance, uy = dy / distance;
  const targetRadius = halfSize / Math.max(Math.abs(ux), Math.abs(uy));
  if (distance <= radius + targetRadius) return null;
  return {
    start: { x: artist.x + ux * radius, y: artist.y + uy * radius },
    end: { x: institution.x - ux * targetRadius, y: institution.y - uy * targetRadius },
  };
}

function extent(values, fallback = [0, 1]) {
  const nums = values.filter((v) => v != null && Number.isFinite(v));
  if (!nums.length) return fallback;
  const lo = Math.min(...nums);
  const hi = Math.max(...nums);
  return lo === hi ? [lo - 1, hi + 1] : [lo, hi];
}

function railYs(top, bottom, count) {
  if (count <= 1) return [(top + bottom) / 2];
  return Array.from({ length: count }, (_, i) => top + ((bottom - top) * i) / (count - 1));
}

function collide(nodes, radius, iterations = 40) {
  for (let iter = 0; iter < iterations; iter++) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy) || 0.01;
        const min = radius * 2;
        if (dist < min) {
          const push = ((min - dist) / dist) * 0.5;
          dx *= push;
          dy *= push;
          // prefer horizontal separation for same-lat stacks
          a.x -= dx;
          b.x += dx;
          a.y -= dy * 0.25;
          b.y += dy * 0.25;
        }
      }
    }
  }
  return nodes;
}

/** Empacota itens em linhas horizontais centradas. */
function packHorizontalRows(items, { left, right, top, bottom, size, gapX, gapY, cols: colsOpt, rows: rowsOpt, sortFn }) {
  const sorted = [...items].sort(sortFn);
  const innerW = Math.max(right - left, size);
  const n = sorted.length;
  let cols;
  let rows;
  if (rowsOpt) {
    rows = Math.max(1, rowsOpt);
    cols = Math.max(1, Math.ceil(n / rows));
  } else {
    const autoCols = Math.max(
      1,
      Math.floor((innerW + gapX) / (size + Math.max(gapX, 0.0001)))
    );
    cols = Math.max(1, colsOpt || autoCols);
    rows = Math.max(1, Math.ceil(n / cols));
  }
  const contentH = rows * size + Math.max(rows - 1, 0) * gapY;
  const availH = Math.max(bottom - top, size);
  let y0 = top + Math.max(0, (availH - contentH) / 2);
  if (y0 + contentH > bottom) y0 = Math.max(top, bottom - contentH);

  const contentW = cols * size + Math.max(cols - 1, 0) * gapX;
  const x0 = left + Math.max(0, (innerW - contentW) / 2);

  return sorted.map((item, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    return {
      item,
      x: x0 + col * (size + gapX) + size / 2,
      y: y0 + row * (size + gapY) + size / 2,
      row,
      col,
    };
  });
}

/** Institutions: colunas por país (lon); Y pelo centroide de latitude do país. */
// Encolhe o espaço entre países quando a faixa enche; sem isso, nós se empilham na borda direita.
function fitGap(meta, availW) {
  const nodes = meta.reduce((s, m) => s + m.w, 0);
  return Math.max(0, Math.min(COUNTRY_GAP, (availW - nodes) / Math.max(meta.length - 1, 1)));
}

function placeInstitutions(items, width, top, bottom) {
  const left = LABEL_W + 24;
  const right = width - PAD_R;
  const pad = 10;
  const gapY = INST_PAD;
  const availW = Math.max(right - left, INST);
  const bandTop = top + pad;
  const bandBot = bottom - pad;
  const bandH = Math.max(bandBot - bandTop, INST);

  const groups = new Map();
  for (const item of items) {
    const c = item.country || "—";
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(item);
  }

  const countries = [...groups.entries()]
    .map(([country, list]) => {
      const lon =
        list.reduce((s, d) => s + (d.lon ?? 0), 0) / Math.max(list.length, 1);
      const lat =
        list.reduce((s, d) => s + (d.lat ?? 0), 0) / Math.max(list.length, 1);
      return { country, list, lon, lat };
    })
    .sort(
      (a, b) =>
        a.lon - b.lon ||
        b.list.length - a.list.length ||
        a.country.localeCompare(b.country, "pt")
    );

  const [latLo, latHi] = extent(
    countries.map((c) => c.lat),
    [0, 1]
  );

  const meta = countries.map(({ country, list, lat, lon }) => {
    const sorted = [...list].sort((a, b) =>
      a.name.localeCompare(b.name, "pt")
    );
    const n = sorted.length;
    const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
    const rows = Math.ceil(n / cols);
    const w = cols * INST + Math.max(cols - 1, 0) * GAP_X;
    const h = rows * INST + Math.max(rows - 1, 0) * gapY;
    return { country, list: sorted, cols, rows, n, w, h, lat, lon };
  });

  const countryGap = fitGap(meta, availW);
  const contentW =
    meta.reduce((s, m) => s + m.w, 0) +
    countryGap * Math.max(meta.length - 1, 0);
  const placed = [];
  let cursor = left + Math.max(0, (availW - contentW) / 2);

  for (const m of meta) {
    // latitude alta → mais acima na faixa
    const t =
      latHi === latLo ? 0.5 : (latHi - m.lat) / (latHi - latLo);
    const travel = Math.max(bandH - m.h, 0);
    let y0 = bandTop + t * travel;
    y0 = clamp(y0, bandTop, bandBot - m.h);

    m.list.forEach((item, i) => {
      const col = i % m.cols;
      const row = Math.floor(i / m.cols);
      placed.push({
        item,
        country: m.country,
        x: cursor + col * (INST + GAP_X) + INST / 2,
        y: y0 + row * (INST + gapY) + INST / 2,
      });
    });

    cursor += m.w + countryGap;
  }

  for (const n of placed) {
    n.x = clamp(n.x, left + INST / 2, right - INST / 2);
    n.y = clamp(n.y, top + INST / 2, bottom - INST / 2);
  }
  return { placed, latLo, latHi, countries: meta.map((m) => m.country) };
}

/** Artistas em grid por país, com COUNTRY_GAP entre países. */
function placeArtists(items, widthHint) {
  const width = Math.max(widthHint, 320);
  const left = LABEL_W + 24;
  const right = width - PAD_R;
  const midX = (left + right) / 2;
  const midY = (Y_ARTISTS_TOP + Y_ARTISTS_BOTTOM) / 2;
  const gapX = GAP_X;
  const gapY = COLLIDE_PAD;
  const top = Y_ARTISTS_TOP + 8;
  const bottom = Y_ARTISTS_BOTTOM - 8;
  const bandH = Math.max(bottom - top, NODE);
  const availW = Math.max(right - left, NODE);

  const groups = new Map();
  for (const item of items) {
    const c = primaryCountry(item);
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(item);
  }

  const countries = [...groups.entries()]
    .sort(
      (a, b) =>
        b[1].length - a[1].length || a[0].localeCompare(b[0], "pt")
    )
    .map(([country]) => country);

  const meta = countries.map((country) => {
    const list = [...groups.get(country)].sort((a, b) =>
      a.name.localeCompare(b.name, "pt")
    );
    const n = list.length;
    const rows = Math.min(ARTIST_ROWS, Math.max(1, n));
    const cols = Math.max(1, Math.ceil(n / rows));
    const w = cols * NODE + Math.max(cols - 1, 0) * gapX;
    const h = rows * NODE + Math.max(rows - 1, 0) * gapY;
    return { country, list, cols, rows, w, h };
  });

  const countryGap = fitGap(meta, availW);
  const contentW =
    meta.reduce((s, m) => s + m.w, 0) +
    countryGap * Math.max(meta.length - 1, 0);
  let cursor = left + Math.max(0, (availW - contentW) / 2);
  const placed = [];

  for (const m of meta) {
    const y0 = top + Math.max(0, (bandH - m.h) / 2);
    m.list.forEach((item, i) => {
      const col = i % m.cols;
      const row = Math.floor(i / m.cols);
      placed.push({
        item,
        country: m.country,
        x: cursor + col * (NODE + gapX) + NODE / 2,
        y: y0 + row * (NODE + gapY) + NODE / 2,
        offsetX: 0,
        offsetY: 0,
      });
    });
    cursor += m.w + countryGap;
  }

  for (const p of placed) {
    p.x = clamp(p.x, left + NODE / 2, right - NODE / 2);
    p.y = clamp(p.y, top + NODE / 2, bottom - NODE / 2);
    p.offsetX = p.x - midX;
    p.offsetY = p.y - midY;
  }

  return {
    placed,
    labels: [],
    countries,
    midX,
    midY,
    width,
  };
}

function convexHull(points) {
  const pts = points
    .map((p) => ({ x: p.x, y: p.y }))
    .sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  if (pts.length <= 1) return pts;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function padHull(hull, pad) {
  if (hull.length === 0) return [];
  if (hull.length === 1) {
    const p = hull[0];
    return [
      { x: p.x - pad, y: p.y },
      { x: p.x, y: p.y - pad },
      { x: p.x + pad, y: p.y },
      { x: p.x, y: p.y + pad },
    ];
  }
  if (hull.length === 2) {
    const [a, b] = hull;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (dy / len) * pad;
    const ny = (-dx / len) * pad;
    return [
      { x: a.x + nx, y: a.y + ny },
      { x: b.x + nx, y: b.y + ny },
      { x: b.x - nx, y: b.y - ny },
      { x: a.x - nx, y: a.y - ny },
    ];
  }
  // offset uniforme nas normais (leque limpo, como no mockup)
  const n = hull.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const prev = hull[(i - 1 + n) % n];
    const cur = hull[i];
    const next = hull[(i + 1) % n];
    const e1x = cur.x - prev.x;
    const e1y = cur.y - prev.y;
    const e2x = next.x - cur.x;
    const e2y = next.y - cur.y;
    const l1 = Math.hypot(e1x, e1y) || 1;
    const l2 = Math.hypot(e2x, e2y) || 1;
    // normal externa (polígono CCW)
    const n1x = e1y / l1;
    const n1y = -e1x / l1;
    const n2x = e2y / l2;
    const n2y = -e2x / l2;
    let nx = n1x + n2x;
    let ny = n1y + n2y;
    const len = Math.hypot(nx, ny) || 1;
    out.push({
      x: cur.x + (nx / len) * pad,
      y: cur.y + (ny / len) * pad,
    });
  }
  return out;
}

// Mobile keeps every institution in context and browses the artist band by country.
function placeMobileMap(artists, institutions) {
  const width = 500;
  const scale = (width - 40) / (MAP_WIDTH - PAD_R - LABEL_W - 24);
  function institutionPack(items, sourceTop, sourceBottom, top, bottom) {
    const pack = placeInstitutions(items, MAP_WIDTH, sourceTop, sourceBottom);
    return { ...pack, placed:pack.placed.map((p) => ({
      ...p, x:20 + (p.x - LABEL_W - 24)*scale,
      y:top + (p.y-sourceTop)/(sourceBottom-sourceTop)*(bottom-top),
    })) };
  }
  const rows = Math.min(5, Math.max(1, artists.length));
  const cols = Math.ceil(artists.length / rows);
  const spacing = 8;
  const sorted = [...artists].sort((a,b) => a.name.localeCompare(b.name, "pt"));
  const artistPack = {
    width, midX:width/2, midY:252, labels:[],
    placed:sorted.map((item,i) => ({
      item, country:primaryCountry(item),
      x:width/2 - (cols-1)*spacing/2 + Math.floor(i/rows)*spacing,
      y:252 - (rows-1)*spacing/2 + i%rows*spacing,
      offsetX:Math.floor(i/rows)*spacing - (cols-1)*spacing/2,
      offsetY:i%rows*spacing - (rows-1)*spacing/2,
    })),
  };
  return {
    artistPack,
    northPack:institutionPack(institutions.norte,Y_NORTH_TOP,Y_NORTH_BOTTOM,45,170),
    southPack:institutionPack(institutions.sul,Y_SOUTH_TOP,Y_SOUTH_BOTTOM,375,515),
  };
}
