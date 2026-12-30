// Co-exhibitions view: institutions only. Two institutions are joined when the same roster
// entry has a confirmed exhibition ("expos") at both; the weight is the number of distinct entries.
// Method reference: Fraiberger et al., Science 362 (2018), Fig. 2. No pruning threshold is applied:
// this is a small researched sample, not a census of exhibitions.

// Pure and deterministic: same input, same graph, scores and positions.
function buildCoexhibitions(artists, institutions, links) {
  const entries = new Map(artists.map((a) => [a.id, a]));
  const places = new Map(institutions.map((i) => [i.id, i]));
  const shows = new Map(); // entry id -> institution ids
  const venues = new Set();
  for (const link of links) {
    if (link.relation !== "expos" || link.verificacao !== "confirmado") continue;
    if (!entries.has(link.artistId) || !places.has(link.institutionId)) continue;
    if (!shows.has(link.artistId)) shows.set(link.artistId, new Set());
    shows.get(link.artistId).add(link.institutionId);
    venues.add(link.institutionId);
  }

  const pairs = new Map();
  for (const [artistId, set] of shows) {
    const ids = [...set].sort();
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = ids[i] + "\u0000" + ids[j];
        if (!pairs.has(key)) pairs.set(key, { a: ids[i], b: ids[j], shared: [] });
        pairs.get(key).shared.push(artistId);
      }
    }
  }
  const byName = (x, y) => entries.get(x).name.localeCompare(entries.get(y).name, "pt");
  const edges = [...pairs.keys()].sort().map((key) => {
    const edge = pairs.get(key);
    edge.shared.sort(byName);
    edge.weight = edge.shared.length;
    return edge;
  });

  const nodes = new Map();
  for (const edge of edges) {
    for (const id of [edge.a, edge.b]) {
      if (!nodes.has(id)) nodes.set(id, { id, inst: places.get(id), edges: [], centrality: 0, x: 0, y: 0 });
      nodes.get(id).edges.push(edge);
    }
  }
  for (const [artistId, set] of shows) {
    for (const id of set) {
      const node = nodes.get(id);
      if (node) (node.entries || (node.entries = [])).push(artistId);
    }
  }
  const other = (edge, id) => (edge.a === id ? edge.b : edge.a);

  const seen = new Set();
  const components = [];
  for (const start of [...nodes.keys()].sort()) {
    if (seen.has(start)) continue;
    const ids = [start];
    seen.add(start);
    for (let i = 0; i < ids.length; i++) {
      for (const edge of nodes.get(ids[i]).edges) {
        const next = other(edge, ids[i]);
        if (!seen.has(next)) { seen.add(next); ids.push(next); }
      }
    }
    components.push(ids.map((id) => nodes.get(id)));
  }
  components.sort((a, b) => b.length - a.length || a[0].id.localeCompare(b[0].id));

  // Weighted eigenvector centrality of the whole (disconnected) graph. Its principal eigenvector is
  // non-zero only in the component(s) with the largest eigenvalue; every other node scores 0.
  // Power iteration on A + I (the shift avoids oscillation on bipartite components).
  const spectra = components.map((list) => {
    let v = new Map(list.map((n) => [n.id, 1 / Math.sqrt(list.length)]));
    let lambda = 0;
    for (let iter = 0; iter < 20000; iter++) {
      const next = new Map(list.map((n) => [n.id, v.get(n.id) + n.edges.reduce((s, e) => s + e.weight * v.get(other(e, n.id)), 0)]));
      const norm = Math.hypot(...next.values());
      let diff = 0;
      for (const [id, value] of next) {
        next.set(id, value / norm);
        diff = Math.max(diff, Math.abs(value / norm - v.get(id)));
      }
      v = next;
      lambda = norm - 1;
      if (diff < 1e-12) break;
    }
    return { list, v, lambda };
  });
  const top = Math.max(0, ...spectra.map((s) => s.lambda));
  for (const { list, v, lambda } of spectra) {
    if (top - lambda > 1e-7) continue;
    // Exact ties: the projection of the uniform start vector on the shared eigenspace.
    const share = [...v.values()].reduce((s, x) => s + x, 0);
    for (const n of list) n.centrality = v.get(n.id) * share;
  }
  const max = Math.max(0, ...[...nodes.values()].map((n) => n.centrality));
  for (const n of nodes.values()) {
    n.centrality = max ? n.centrality / max : 0;
    n.r = 3.5 + 12 * n.centrality;
  }

  return { nodes, edges, components, venues: venues.size, entries, other };
}

// Force layout per component (heavier edges pull harder and closer), then the components are packed
// side by side, so the space between components carries no meaning.
function layoutCoexhibitions(graph, aspect = 1.8) {
  const boxes = graph.components.map((list) => {
    list.forEach((n, i) => {
      const angle = i * 2.399963; // golden angle
      const radius = 28 * Math.sqrt(i + 0.5);
      n.x = Math.cos(angle) * radius;
      n.y = Math.sin(angle) * radius;
      n.vx = n.vy = 0;
    });
    const at = new Map(list.map((n) => [n.id, n]));
    const edges = list.flatMap((n) => n.edges.filter((e) => e.a === n.id));
    let alpha = 1;
    for (let iter = 0; iter < 600; iter++) {
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          const dx = a.x - b.x || 0.01 * (j - i);
          const dy = a.y - b.y || 0.01;
          const dist = Math.hypot(dx, dy);
          const min = a.r + b.r + 20;
          let force = Math.min(5200 / (dist * dist), 8);
          if (dist < min) force += (min - dist) * 0.4;
          a.vx += (dx / dist) * force; a.vy += (dy / dist) * force;
          b.vx -= (dx / dist) * force; b.vy -= (dy / dist) * force;
        }
      }
      for (const e of edges) {
        const a = at.get(e.a);
        const b = at.get(e.b);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const pull = (dist - 80 / Math.sqrt(e.weight)) * 0.015 * e.weight;
        a.vx += (dx / dist) * pull; a.vy += (dy / dist) * pull;
        b.vx -= (dx / dist) * pull; b.vy -= (dy / dist) * pull;
      }
      for (const n of list) {
        n.vx = (n.vx - n.x * 0.008) * 0.8;
        n.vy = (n.vy - n.y * 0.012) * 0.8;
        n.x += n.vx * alpha;
        n.y += n.vy * alpha;
      }
      alpha = Math.max(0.03, alpha * 0.993);
    }
    const x1 = Math.min(...list.map((n) => n.x - n.r));
    const y1 = Math.min(...list.map((n) => n.y - n.r));
    return {
      list, x1, y1,
      w: Math.max(...list.map((n) => n.x + n.r)) - x1,
      h: Math.max(...list.map((n) => n.y + n.r)) - y1,
    };
  });
  if (!boxes.length) return;

  const gap = 60;
  const place = (box, x, y) => {
    for (const n of box.list) { n.x += x - box.x1; n.y += y - box.y1; }
  };
  const [main, ...rest] = boxes;
  place(main, 0, 0);
  const wide = aspect >= 1;
  const cellW = Math.max(0, ...rest.map((b) => b.w)) + gap;
  const cellH = Math.max(0, ...rest.map((b) => b.h)) + gap / 2;
  const per = Math.max(1, Math.floor((wide ? Math.max(main.h, cellH * 3) : Math.max(main.w, cellW * 2)) / (wide ? cellH : cellW)));
  rest.forEach((box, i) => {
    const along = i % per;
    const across = Math.floor(i / per);
    if (wide) place(box, main.w + gap + across * cellW, along * cellH);
    else place(box, along * cellW, main.h + gap + across * cellH);
  });
}

function createCoexhibitions({ svg, tooltip, detailEl, listEl, statusEl, emptyEl, countryLabel = (c) => c }) {
  const NS = "http://www.w3.org/2000/svg";
  const COLORS = { north: "#111", south: "#fff", other: "#c8c8c8" };
  const REGION = { north: "Global North", south: "Global South", other: "International or unclassified" };
  let graph = null;
  let unmapped = new Set();
  let signature = "";
  let stale = true;
  let active = false;
  let cam = { x: 0, y: 0, k: 1 };
  let userCamera = false;
  let pinned = null; // { node } | { edge } | { entry }
  let drag = null;
  let moved = false;
  let dots = new Map();
  let lines = new Map();
  let labelLayer = null;

  const edgeKey = (e) => e.a + "|" + e.b;
  const name = (id) => graph.nodes.get(id).inst.name;
  const entryName = (id) => graph.entries.get(id).name;
  const region = (inst) => unmapped.has(inst.countryIso2) ? "other"
    : inst.region === "Norte Global" ? "north" : inst.region === "Sul Global" ? "south" : "other";
  const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
  const sharedText = (n) => plural(n, "shared artist or collective", "shared artists or collectives");
  const el = (tag, attrs = {}, parent) => {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (parent) parent.append(node);
    return node;
  };
  const html = (tag, text, parent) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (parent) parent.append(node);
    return node;
  };

  const size = () => {
    const rect = svg.getBoundingClientRect();
    return { w: rect.width, h: rect.height, rect };
  };
  const screen = (n, w, h) => [(n.x - cam.x) * cam.k + w / 2, (n.y - cam.y) * cam.k + h / 2];
  // Node radius follows zoom only partly, so sizes stay readable when the view is fitted on a small screen.
  const radius = (n) => n.r * Math.min(1.8, Math.max(0.6, cam.k));

  function fit() {
    const { w, h } = size();
    if (!graph || !graph.nodes.size || !w || !h) return;
    const list = [...graph.nodes.values()];
    const xs = list.map((n) => n.x);
    const ys = list.map((n) => n.y);
    const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min(1.5, (w - 80) / Math.max(x2 - x1, 1), (h - 60) / Math.max(y2 - y1, 1));
    cam = { x: (x1 + x2) / 2, y: (y1 + y2) / 2, k: Math.max(0.05, k) };
  }

  function focusSets() {
    if (!pinned) return null;
    const nodes = new Set();
    const edges = new Set();
    if (pinned.node) {
      nodes.add(pinned.node);
      for (const e of graph.nodes.get(pinned.node).edges) { edges.add(edgeKey(e)); nodes.add(e.a).add(e.b); }
    } else if (pinned.edge) {
      edges.add(pinned.edge);
      pinned.edge.split("|").forEach((id) => nodes.add(id));
    } else {
      for (const e of graph.edges) if (e.shared.includes(pinned.entry)) { edges.add(edgeKey(e)); nodes.add(e.a).add(e.b); }
    }
    return { nodes, edges };
  }

  function paint() {
    if (!active || !graph) return;
    const { w, h } = size();
    if (!w || !h) return;
    const focus = focusSets();
    for (const edge of graph.edges) {
      const [x1, y1] = screen(graph.nodes.get(edge.a), w, h);
      const [x2, y2] = screen(graph.nodes.get(edge.b), w, h);
      const { seen, hit } = lines.get(edgeKey(edge));
      for (const line of [seen, hit]) {
        line.setAttribute("x1", x1); line.setAttribute("y1", y1);
        line.setAttribute("x2", x2); line.setAttribute("y2", y2);
      }
      const on = !focus || focus.edges.has(edgeKey(edge));
      seen.setAttribute("stroke-opacity", !on ? 0.05 : focus ? 0.85 : Math.min(0.7, 0.25 + 0.15 * (edge.weight - 1)));
    }
    for (const [id, dot] of dots) {
      const node = graph.nodes.get(id);
      const [x, y] = screen(node, w, h);
      dot.setAttribute("cx", x);
      dot.setAttribute("cy", y);
      dot.setAttribute("r", radius(node));
      dot.setAttribute("opacity", !focus || focus.nodes.has(id) ? 1 : 0.15);
      dot.setAttribute("stroke", "#111");
      dot.setAttribute("stroke-width", pinned && pinned.node === id ? 2.5 : 1);
    }
    // Most central first; a label that would cover another waits for zoom or selection.
    labelLayer.replaceChildren();
    const taken = [];
    const circles = [...graph.nodes.values()].map((n) => {
      const [x, y] = screen(n, w, h);
      const r = radius(n);
      return { id: n.id, x1: x - r, x2: x + r, y1: y - r, y2: y + r };
    });
    const list = [...graph.nodes.values()]
      .filter((n) => !focus || focus.nodes.has(n.id))
      .sort((a, b) => (pinned?.node === b.id) - (pinned?.node === a.id) || b.centrality - a.centrality || b.edges.length - a.edges.length || a.id.localeCompare(b.id));
    for (const [rank, node] of list.entries()) {
      const [x, y] = screen(node, w, h);
      if (x < 0 || x > w || y < 0 || y > h) continue;
      const text = node.inst.name.length > 34 ? node.inst.name.slice(0, 33) + "…" : node.inst.name;
      const label = el("text", { y: y + 4, "font-size": 11, fill: "#111", stroke: "#fff", "stroke-width": 3, "paint-order": "stroke" }, labelLayer);
      label.textContent = text;
      const width = label.getComputedTextLength();
      const r = radius(node) + 4;
      const spot = [
        { x: x + r, y: y + 4 }, { x: x - r - width, y: y + 4 },
        { x: x - width / 2, y: y - r - 2 }, { x: x - width / 2, y: y + r + 9 },
      ].map((p) => ({ ...p, box: { x1: p.x, x2: p.x + width, y1: p.y - 10, y2: p.y + 2 } }));
      const hits = (box, t) => box.x1 < t.x2 && box.x2 > t.x1 && box.y1 < t.y2 && box.y2 > t.y1;
      const free = spot.filter(({ box }) => box.x1 >= 0 && box.x2 <= w && !taken.some((t) => hits(box, t)));
      // The eight most central are always named if the text fits, even over a neighbouring circle.
      const at = free.find(({ box }) => !circles.some((c) => c.id !== node.id && hits(box, c))) || (rank < 8 ? free[0] : null);
      if (!at) { label.remove(); continue; }
      label.setAttribute("x", at.x);
      label.setAttribute("y", at.y);
      taken.push(at.box);
    }
  }

  function tip(lines_, x, y) {
    tooltip.replaceChildren(...lines_.map((text, i) => html(i ? "div" : "strong", text)));
    tooltip.style.display = "block";
    const box = tooltip.getBoundingClientRect();
    tooltip.style.left = `${Math.max(8, Math.min(x + 14, window.innerWidth - box.width - 8))}px`;
    tooltip.style.top = `${Math.max(8, Math.min(y + 14, window.innerHeight - box.height - 8))}px`;
  }
  const hideTip = () => { tooltip.style.display = "none"; };

  const nodeTip = (node) => [
    node.inst.name,
    `${countryLabel(node.inst.country)} · ${REGION[region(node.inst)]}`,
    `${plural(node.edges.length, "linked institution")} · centrality ${node.centrality.toFixed(2)}`,
  ];
  const edgeTip = (edge) => [
    `${name(edge.a)} — ${name(edge.b)}`,
    sharedText(edge.weight),
    ...edge.shared.slice(0, 8).map(entryName),
    ...(edge.weight > 8 ? [`+${edge.weight - 8}`] : []),
  ];

  function entryLinks(ids, parent) {
    ids.forEach((id, i) => {
      if (i) parent.append(", ");
      const a = html("a", entryName(id), parent);
      a.href = "revisao.html?id=" + encodeURIComponent(id);
    });
  }
  function button(label, action, parent) {
    const b = html("button", label, parent);
    b.type = "button";
    b.addEventListener("click", action);
    return b;
  }
  function neighbours(node, parent) {
    const ul = html("ul", "", parent);
    for (const edge of [...node.edges].sort((a, b) => b.weight - a.weight || name(graph.other(a, node.id)).localeCompare(name(graph.other(b, node.id))))) {
      const li = html("li", "", ul);
      button(name(graph.other(edge, node.id)), () => pin({ edge: edgeKey(edge) }), li);
      li.append(` (${edge.weight}): `);
      entryLinks(edge.shared, li);
    }
  }

  function describe() {
    detailEl.replaceChildren();
    if (!pinned) {
      statusEl.textContent = "";
      if (graph && graph.nodes.size) html("p", "Click a circle or a line to see the institutions and the shared names.", detailEl);
      return;
    }
    if (pinned.node) {
      const node = graph.nodes.get(pinned.node);
      html("strong", node.inst.name, detailEl);
      html("p", nodeTip(node).slice(1).join(" · "), detailEl);
      neighbours(node, detailEl);
    } else if (pinned.edge) {
      const edge = graph.edges.find((e) => edgeKey(e) === pinned.edge);
      html("strong", `${name(edge.a)} — ${name(edge.b)}`, detailEl);
      const p = html("p", sharedText(edge.weight) + ": ", detailEl);
      entryLinks(edge.shared, p);
    } else {
      const places = [...focusSets().nodes].map(name).sort((a, b) => a.localeCompare(b));
      html("strong", entryName(pinned.entry), detailEl);
      const recordLink = html("a", "Visit record", detailEl);
      recordLink.className = "visit-record";
      recordLink.href = "revisao.html?id=" + encodeURIComponent(pinned.entry);
      html("p", places.length ? "Lines this record contributes to, between: " + places.join("; ") : "Fewer than two confirmed exhibition venues in the current filters, so this record draws no line.", detailEl);
    }
    statusEl.textContent = detailEl.textContent.slice(0, 400);
  }

  function pin(next) {
    pinned = next;
    hideTip();
    describe();
    paint();
  }

  function renderList() {
    const body = listEl.querySelector("[data-list]");
    body.replaceChildren();
    if (!listEl.open || !graph) return;
    for (const node of [...graph.nodes.values()].sort((a, b) => b.centrality - a.centrality || a.inst.name.localeCompare(b.inst.name))) {
      const section = html("section", "", body);
      button(node.inst.name, () => { pin({ node: node.id }); svg.scrollIntoView({ block: "nearest" }); }, section);
      section.append(` · ${countryLabel(node.inst.country)} · centrality ${node.centrality.toFixed(2)}`);
      neighbours(node, section);
    }
  }

  function build() {
    const { w, h } = size();
    stale = false;
    layoutCoexhibitions(graph, w && h ? w / h : 1.8);
    svg.replaceChildren();
    dots = new Map();
    lines = new Map();
    const edgeLayer = el("g", {}, svg);
    const hitLayer = el("g", {}, svg);
    const nodeLayer = el("g", {}, svg);
    labelLayer = el("g", { "pointer-events": "none" }, svg);
    for (const edge of graph.edges) {
      const seen = el("line", { stroke: "#111", "stroke-width": 0.8 + 1.4 * (edge.weight - 1) }, edgeLayer);
      const hit = el("line", { stroke: "transparent", "stroke-width": 9 }, hitLayer);
      hit.dataset.edge = edgeKey(edge);
      hit.addEventListener("pointermove", (e) => { if (!drag) tip(edgeTip(edge), e.clientX, e.clientY); });
      hit.addEventListener("pointerleave", hideTip);
      lines.set(edgeKey(edge), { seen, hit });
    }
    // Small circles last, so they stay clickable on top of large ones.
    for (const node of [...graph.nodes.values()].sort((a, b) => b.r - a.r || a.id.localeCompare(b.id))) {
      const dot = el("circle", { fill: COLORS[region(node.inst)], "stroke-width": 1.5 }, nodeLayer);
      dot.dataset.node = node.id;
      dot.addEventListener("pointermove", (e) => { if (!drag) tip(nodeTip(node), e.clientX, e.clientY); });
      dot.addEventListener("pointerleave", hideTip);
      dots.set(node.id, dot);
    }
    userCamera = false;
    fit();
    describe();
    paint();
    renderList();
  }

  function zoom(factor, sx, sy) {
    const { w, h } = size();
    const px = (sx ?? w / 2) - w / 2;
    const py = (sy ?? h / 2) - h / 2;
    const k = Math.min(4, Math.max(0.05, cam.k * factor));
    cam.x += px / cam.k - px / k;
    cam.y += py / cam.k - py / k;
    cam.k = k;
    userCamera = true;
    paint();
  }

  function reset() {
    userCamera = false;
    fit();
    pin(null);
  }

  // Drag pans; a press without movement selects what is under the pointer.
  svg.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return;
    drag = { x: e.clientX, y: e.clientY, target: e.target };
    moved = false;
    svg.setPointerCapture?.(e.pointerId);
  });
  svg.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    moved = true;
    hideTip();
    cam.x -= (e.clientX - drag.x) / cam.k;
    cam.y -= (e.clientY - drag.y) / cam.k;
    drag.x = e.clientX;
    drag.y = e.clientY;
    userCamera = true;
    paint();
  });
  svg.addEventListener("pointerup", () => {
    if (drag && !moved) {
      const { node, edge } = drag.target.dataset || {};
      pin(node ? { node } : edge ? { edge } : null);
    }
    drag = null;
  });
  svg.addEventListener("pointercancel", () => { drag = null; });
  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const { rect } = size();
    zoom(Math.exp(-e.deltaY * 0.0012), e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });
  svg.addEventListener("keydown", (e) => {
    const pan = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (pan) {
      cam.x += (pan[0] * 60) / cam.k;
      cam.y += (pan[1] * 60) / cam.k;
      userCamera = true;
      paint();
    } else if (e.key === "+" || e.key === "=") zoom(1.25);
    else if (e.key === "-") zoom(0.8);
    else if (e.key === "0") reset();
    else if (e.key === "Escape") pin(null);
    else return;
    e.preventDefault();
  });
  listEl.addEventListener("toggle", renderList);
  new ResizeObserver(() => {
    if (!active || !graph) return;
    if (!userCamera) fit();
    paint();
  }).observe(svg);

  return {
    setData({ artists, institutions, links, unmappedIso = [] }) {
      const next = buildCoexhibitions(artists, institutions, links);
      const nextSignature = JSON.stringify(next.edges);
      if (nextSignature === signature) Object.assign(graph, { entries: next.entries, venues: next.venues });
      else {
        graph = next;
        signature = nextSignature;
        unmapped = new Set(unmappedIso);
        pinned = null;
        stale = true;
      }
      emptyEl.hidden = next.nodes.size > 0;
      emptyEl.textContent = `No co-exhibition link under the current filters: it takes one artist or collective with a confirmed exhibition at two institutions. Institutions with a confirmed exhibition here: ${next.venues}.`;
      if (stale && active) build();
      const leading = [...graph.nodes.values()].filter((n) => n.centrality > 1e-6).length;
      return { institutions: graph.nodes.size, edges: graph.edges.length, groups: graph.components.length, venues: next.venues, leading,
        entries: new Set(graph.edges.flatMap((e) => e.shared)).size };
    },
    setActive(value) {
      active = value;
      hideTip();
      drag = null;
      if (!active) return;
      if (stale && graph) build();
      else paint();
    },
    selectInstitution(id) {
      if (!graph.nodes.has(id)) {
        pin(null);
        detailEl.textContent = "This institution has no co-exhibition link under the current filters.";
        statusEl.textContent = detailEl.textContent;
        return;
      }
      cam.x = graph.nodes.get(id).x;
      cam.y = graph.nodes.get(id).y;
      cam.k = Math.max(cam.k, 1);
      userCamera = true;
      pin({ node: id });
    },
    selectArtist(id) {
      if (graph.entries.has(id)) pin({ entry: id });
    },
    zoom,
    reset,
  };
}

if (typeof module !== "undefined") module.exports = { buildCoexhibitions, layoutCoexhibitions };
