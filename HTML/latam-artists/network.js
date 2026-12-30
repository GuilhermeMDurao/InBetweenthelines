// Rede artistas × instituições em canvas, compartilhada por v13.html e index.html.
// Várias relações entre o mesmo registro e a mesma instituição viram uma única aresta.

// Só o que está em `links` entra como instituição; todo registro em `artists` entra, mesmo sem aresta.
function buildGraph(artists, institutions, links) {
  const records = new Map(artists.map((a) => [a.id, a]));
  const places = new Map(institutions.map((i) => [i.id, i]));
  const pairs = new Map();
  for (const link of links) {
    if (!records.has(link.artistId) || !places.has(link.institutionId)) continue;
    pairs.set(JSON.stringify([link.artistId, link.institutionId]), [link.artistId, link.institutionId]);
  }
  const neighbors = new Map();
  const connect = (a, b) => {
    if (!neighbors.has(a)) neighbors.set(a, new Set());
    neighbors.get(a).add(b);
  };
  const usedPlaces = new Set();
  // Os dois tipos têm espaços de id separados, daí o prefixo.
  const edges = [...pairs.values()].map(([a, i]) => {
    usedPlaces.add(i);
    connect("a:" + a, "i:" + i);
    connect("i:" + i, "a:" + a);
    return ["a:" + a, "i:" + i];
  });
  const degree = (key) => (neighbors.get(key) || new Set()).size;
  return {
    records: [...records.values()],
    places: [...usedPlaces].map((id) => places.get(id)),
    edges,
    neighbors,
    degree,
  };
}

const NETWORK_TEXT = {
  pt: {
    record: "artista", institution: "instituição", north: "instituição · norte", south: "instituição · sul",
    unassigned: "instituição · internacional ou não atribuída",
    links: (n) => `${n} ligaç${n === 1 ? "ão" : "ões"}`,
    selected: (name, kind, names) => `${name}, ${kind}. ${names.length ? "Ligado a: " + names.join("; ") : "Nenhuma ligação nesta vista."}`,
    missing: "Este item não está na vista atual.",
    records: "Registros", institutions: "Instituições", none: "sem ligação nesta vista",
  },
  en: {
    record: "artist or collective", institution: "institution", north: "institution · Global North", south: "institution · Global South",
    unassigned: "institution · international or unassigned",
    links: (n) => `${n} connection${n === 1 ? "" : "s"}`,
    selected: (name, kind, names) => `${name}, ${kind}. ${names.length ? "Connected to: " + names.join("; ") : "No connection in this view."}`,
    missing: "This item is not in the current filters.",
    records: "Records", institutions: "Institutions", none: "no connection in this view",
  },
};

function createNetwork({ canvas, tooltip, statusEl, listEl, lang = "pt", unlinkedColor = null, onSelect = () => {} }) {
  const text = NETWORK_TEXT[lang];
  const ctx = canvas.getContext && canvas.getContext("2d");

  const state = {
    graph: null, signature: "", stale: false, unmapped: new Set(),
    nodes: [], edges: [], byId: new Map(),
    w: 0, h: 0,
    cam: { x: 0, y: 0, k: 1 }, minK: 0.28, userCamera: false,
    hover: null, pinned: null, drag: null, pan: null, pinch: null, moved: false,
    pointers: new Map(),
    query: "", alpha: 1, active: false, raf: 0,
  };

  function instSize(degree) {
    return 5.5 + Math.sqrt(Math.max(degree, 1) - 1) * 4.6;
  }

  function kindOf(node) {
    if (node.kind === "artist") return text.record;
    if (node.unassigned) return text.unassigned;
    return node.lane === "norte" ? text.north : text.south;
  }

  function neighborNodes(id) {
    return [...(state.graph.neighbors.get(id) || [])]
      .map((key) => state.byId.get(key))
      .filter(Boolean)
      .sort((a, b) => b.degree - a.degree || a.name.localeCompare(b.name, "pt"));
  }

  function makeNodes() {
    const { records, places, edges, degree } = state.graph;
    const nodes = records.map((a, i) => {
      const angle = (i / records.length) * Math.PI * 2;
      return {
        id: "a:" + a.id, kind: "artist", name: a.name, country: a.country || "", lane: "artistas", data: a,
        unlinked: !!a.sem_vinculo_registrado, degree: degree("a:" + a.id), r: 4.2,
        x: Math.cos(angle) * 280, y: Math.sin(angle) * 180, vx: 0, vy: 0, fixed: false,
      };
    });
    for (const [lane, sign] of [["norte", -1], ["sul", 1]]) {
      const list = places.filter((p) => (p.lane === "sul" ? "sul" : "norte") === lane);
      list.forEach((inst, i) => {
        const t = list.length === 1 ? 0.5 : i / (list.length - 1);
        const angle = -Math.PI * 0.85 + t * Math.PI * 1.7;
        const radius = 520 + (i % 7) * 42;
        const deg = degree("i:" + inst.id);
        nodes.push({
          id: "i:" + inst.id, kind: "institution", name: inst.name, country: inst.country || "", lane, data: inst,
          unassigned: inst.region === "Indefinido" || state.unmapped.has(inst.countryIso2),
          degree: deg, r: instSize(deg),
          x: Math.cos(angle) * radius, y: sign * (200 + Math.sin(t * Math.PI) * radius * 0.55),
          vx: 0, vy: 0, fixed: false,
        });
      });
    }
    state.nodes = nodes;
    state.byId = new Map(nodes.map((n) => [n.id, n]));
    state.edges = edges.map(([a, b]) => ({ source: state.byId.get(a), target: state.byId.get(b) }));
  }

  function tick() {
    const nodes = state.nodes;
    const n = nodes.length;
    const repulse = 5600;
    const spring = 0.009;
    const rest = 160;
    const damp = 0.86;

    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let dist2 = dx * dx + dy * dy;
        if (dist2 < 0.01) {
          dx = (Math.random() - 0.5) * 0.2;
          dy = (Math.random() - 0.5) * 0.2;
          dist2 = dx * dx + dy * dy;
        }
        const dist = Math.sqrt(dist2);
        const min = (a.kind === "artist" ? a.r : a.r * 0.71) + (b.kind === "artist" ? b.r : b.r * 0.71) + 28;
        let force = Math.min(repulse / dist2, 10);
        if (dist < min) force += (min - dist) * 0.35;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (!a.fixed) { a.vx += fx; a.vy += fy; }
        if (!b.fixed) { b.vx -= fx; b.vy -= fy; }
      }
    }

    for (const edge of state.edges) {
      const a = edge.source;
      const b = edge.target;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 0.01;
      // Give busy hubs longer edges and a weaker pull so their neighbours can fan out.
      const length = rest + Math.sqrt(Math.max(a.degree, b.degree)) * 18;
      const strength = spring / Math.sqrt(Math.max(1, Math.min(a.degree, b.degree)));
      const pull = (dist - length) * strength;
      const fx = (dx / dist) * pull;
      const fy = (dy / dist) * pull;
      if (!a.fixed) { a.vx += fx; a.vy += fy; }
      if (!b.fixed) { b.vx -= fx; b.vy -= fy; }
    }

    for (const node of nodes) {
      if (node.fixed) {
        node.vx = 0;
        node.vy = 0;
        continue;
      }
      node.vx += (0 - node.x) * 0.0012;
      const laneY = node.kind === "artist" ? 0 : node.lane === "norte" ? -320 : 320;
      node.vy += (laneY - node.y) * 0.0015;
      node.vx *= damp;
      node.vy *= damp;
      node.x += node.vx * state.alpha;
      node.y += node.vy * state.alpha;
    }

    state.alpha = Math.max(0.04, state.alpha * 0.992);
  }

  // Enquadra o grafo inteiro; sem isto, centenas de nós começam fora da tela.
  function fit() {
    if (!state.nodes.length || !state.w || !state.h) return;
    const xs = state.nodes.map((n) => n.x);
    const ys = state.nodes.map((n) => n.y);
    const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min(1, (state.w - 40) / Math.max(x2 - x1, 1), (state.h - 40) / Math.max(y2 - y1, 1));
    state.cam = { x: (x1 + x2) / 2, y: (y1 + y2) / 2, k: Math.max(0.05, k) };
    state.minK = Math.min(0.28, state.cam.k);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.w = rect.width;
    state.h = rect.height;
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!state.userCamera) fit();
    requestRender();
  }

  const toScreen = (x, y) => [
    (x - state.cam.x) * state.cam.k + state.w / 2,
    (y - state.cam.y) * state.cam.k + state.h / 2,
  ];
  const toWorld = (sx, sy) => [
    (sx - state.w / 2) / state.cam.k + state.cam.x,
    (sy - state.h / 2) / state.cam.k + state.cam.y,
  ];

  function hitNode(sx, sy, touch) {
    const [wx, wy] = toWorld(sx, sy);
    const slop = Math.max(3, (touch ? 12 : 4) / state.cam.k);
    let best = null;
    let bestD = Infinity;
    for (const node of state.nodes) {
      const d = Math.hypot(wx - node.x, wy - node.y);
      const r = (node.kind === "artist" ? node.r : node.r * 0.75) + slop;
      if (d <= r && d < bestD) {
        best = node;
        bestD = d;
      }
    }
    return best;
  }

  function draw() {
    ctx.clearRect(0, 0, state.w, state.h);
    const current = state.pinned || state.hover;
    const focus = current ? new Set(state.graph.neighbors.get(current) || []).add(current) : null;
    const q = state.query;

    ctx.lineWidth = 1;
    for (const edge of state.edges) {
      const on = focus ? focus.has(edge.source.id) && focus.has(edge.target.id) : false;
      const [x1, y1] = toScreen(edge.source.x, edge.source.y);
      const [x2, y2] = toScreen(edge.target.x, edge.target.y);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = on ? "#111" : focus ? "rgba(17,17,17,0.06)" : "rgba(17,17,17,0.14)";
      ctx.stroke();
    }

    for (const node of state.nodes) {
      const [x, y] = toScreen(node.x, node.y);
      const active = focus ? focus.has(node.id) : false;
      const match = q && node.name.toLowerCase().includes(q);
      const scale = state.cam.k;
      ctx.beginPath();
      if (node.kind === "artist") ctx.arc(x, y, Math.max(2.2, node.r * scale), 0, Math.PI * 2);
      else {
        const side = Math.max(3, node.r * scale);
        ctx.rect(x - side / 2, y - side / 2, side, side);
      }
      const orange = unlinkedColor && node.unlinked;
      ctx.fillStyle = node.id === current ? "#111" : orange ? unlinkedColor : "#fff";
      ctx.strokeStyle = orange && node.id !== current ? unlinkedColor : "#111";
      ctx.globalAlpha = active || match || (!focus && !q) ? 1 : 0.16;
      ctx.fill();
      ctx.lineWidth = active ? 1.6 : 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.font = "11px elza, Helvetica, Arial, sans-serif";
    ctx.textBaseline = "middle";
    const labelled = state.nodes.filter((node) =>
      (node.kind === "institution" && node.degree >= 6 && !focus && !q) ||
      (focus && node.id === current) ||
      (q && node.name.toLowerCase().includes(q) && node.kind === "institution"));
    // Os mais ligados primeiro; um rótulo que cobriria outro espera o zoom.
    labelled.sort((a, b) => (b.id === current) - (a.id === current) || b.degree - a.degree);
    const taken = [];
    const symbols = state.nodes.map((node) => {
      const [x,y] = toScreen(node.x,node.y);
      const r = node.kind === "artist" ? Math.max(2.2,node.r*state.cam.k) : Math.max(3,node.r*state.cam.k)/2;
      return { id:node.id, left:x-r-2, right:x+r+2, top:y-r-2, bottom:y+r+2 };
    });
    const overlaps = (a,b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    for (const node of labelled) {
      const [x, y] = toScreen(node.x, node.y);
      const gap = (node.kind === "artist" ? node.r : node.r / 2) * state.cam.k + 6;
      const width = ctx.measureText(node.name).width;
      const candidates = [
        { left:x+gap, y }, { left:x-gap-width, y },
        { left:x-width/2, y:y-gap-6 }, { left:x-width/2, y:y+gap+6 },
      ].map((p) => ({ ...p, right:p.left+width, top:p.y-7, bottom:p.y+7 }));
      const spot = candidates.find((box) => box.left >= 0 && box.right <= state.w && box.top >= 0 && box.bottom <= state.h &&
        !taken.some((other) => overlaps(box,other)) &&
        !symbols.some((other) => other.id !== node.id && overlaps(box,other)));
      if (!spot) continue;
      taken.push(spot);
      ctx.fillStyle = "#111";
      ctx.globalAlpha = focus && node.id !== current ? 0.35 : 1;
      ctx.fillText(node.name, spot.left, spot.y);
      ctx.globalAlpha = 1;
    }
  }

  // Desenha só enquanto a vista está aberta e há algo mudando.
  const moving = () => state.alpha > 0.045 || !!state.drag;

  function frame() {
    state.raf = 0;
    if (!state.active || !state.graph) return;
    if (moving()) tick();
    draw();
    if (moving()) requestRender();
  }

  function requestRender() {
    if (ctx && state.active && !state.raf) state.raf = requestAnimationFrame(frame);
  }

  function showTip(node, clientX, clientY) {
    const others = neighborNodes(node.id);
    const extra = others.length - 8;
    const title = document.createElement("strong");
    title.textContent = node.name;
    const line = (value) => {
      const el = document.createElement("div");
      el.className = "sub";
      el.textContent = value;
      return el;
    };
    tooltip.replaceChildren(title, line(`${kindOf(node)}${node.country ? " · " + node.country : ""} · ${text.links(node.degree)}`));
    if (others.length) {
      const names = line(others.slice(0, 8).map((n) => n.name).join("\n") + (extra > 0 ? `\n+${extra}` : ""));
      names.style.whiteSpace = "pre-line";
      tooltip.append(names);
    }
    const selectedArtist = node.kind === "artist" && state.pinned === node.id;
    tooltip.classList.toggle("is-selected", selectedArtist);
    if (selectedArtist) {
      const link = document.createElement("a");
      link.className = "visit-record";
      link.textContent = "Visit record";
      link.href = "revisao.html?id=" + encodeURIComponent(node.data.id);
      tooltip.append(link);
    }
    tooltip.style.display = "block";
    const box = tooltip.getBoundingClientRect();
    tooltip.style.left = `${Math.max(8, Math.min(clientX + 14, window.innerWidth - box.width - 8))}px`;
    tooltip.style.top = `${Math.max(8, Math.min(clientY + 14, window.innerHeight - box.height - 8))}px`;
  }

  function hideTip() {
    tooltip.style.display = "none";
    tooltip.classList.remove("is-selected");
  }

  function pin(node) {
    state.pinned = node ? node.id : null;
    if (statusEl) statusEl.textContent = node ? text.selected(node.name, kindOf(node), neighborNodes(node.id).map((n) => n.name)) : "";
    onSelect(node ? { kind: node.kind, data: node.data } : null);
    requestRender();
  }

  function center(node) {
    state.cam.x = node.x;
    state.cam.y = node.y;
    state.cam.k = Math.max(state.cam.k, 0.8);
    state.userCamera = true;
  }

  function select(node) {
    center(node);
    pin(node);
    const rect = canvas.getBoundingClientRect();
    if (state.w) showTip(node, rect.left + state.w / 2, rect.top + state.h / 2);
  }

  // Alternativa textual ao canvas: montada só quando a lista é aberta.
  function renderList() {
    if (!listEl) return;
    const body = listEl.querySelector("[data-list]");
    body.replaceChildren();
    if (!listEl.open || !state.graph) return;
    for (const [kind, heading] of [["artist", text.records], ["institution", text.institutions]]) {
      const nodes = state.nodes.filter((n) => n.kind === kind).sort((a, b) => a.name.localeCompare(b.name, "pt"));
      const title = document.createElement("h3");
      title.textContent = `${heading} (${nodes.length})`;
      const list = document.createElement("ul");
      for (const node of nodes) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = node.name;
        button.addEventListener("click", () => select(node));
        const names = neighborNodes(node.id).map((n) => n.name);
        item.append(button, ": " + (names.join("; ") || text.none));
        list.append(item);
      }
      body.append(title, list);
    }
  }

  function build() {
    state.stale = false;
    const pinned = state.pinned;
    makeNodes();
    state.alpha = 1;
    for (let i = 0; i < 180; i++) tick();
    state.alpha = 0.35;
    state.hover = null;
    state.drag = state.pan = state.pinch = null;
    state.pointers.clear();
    state.userCamera = false;
    hideTip();
    fit();
    pin(state.byId.get(pinned) || null);
    renderList();
  }

  function zoomAt(factor, sx = state.w / 2, sy = state.h / 2) {
    const before = toWorld(sx, sy);
    state.cam.k = Math.min(3.2, Math.max(state.minK, state.cam.k * factor));
    const after = toWorld(sx, sy);
    state.cam.x += before[0] - after[0];
    state.cam.y += before[1] - after[1];
    state.userCamera = true;
    requestRender();
  }

  function reset() {
    state.userCamera = false;
    hideTip();
    pin(null);
    fit();
  }

  const local = (e) => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const pinchState = () => {
    const [a, b] = [...state.pointers.values()];
    return { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };

  function release() {
    if (state.drag) state.drag.fixed = false;
    state.drag = null;
    state.pan = null;
    canvas.classList.remove("dragging");
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button > 0 || !state.graph) return;
    const at = local(e);
    state.pointers.set(e.pointerId, at);
    if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
    if (state.pointers.size > 1) {
      release();
      state.moved = true;
      state.pinch = pinchState();
      return;
    }
    const node = hitNode(at.x, at.y, e.pointerType === "touch");
    state.moved = false;
    state.start = at;
    if (node) {
      state.drag = node;
      node.fixed = true;
    } else state.pan = { ...at };
    canvas.classList.add("dragging");
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!state.graph) return;
    const at = local(e);
    if (state.pointers.has(e.pointerId)) state.pointers.set(e.pointerId, at);
    if (state.pinch && state.pointers.size > 1) {
      const next = pinchState();
      state.cam.x -= (next.x - state.pinch.x) / state.cam.k;
      state.cam.y -= (next.y - state.pinch.y) / state.cam.k;
      zoomAt(next.distance / state.pinch.distance, next.x, next.y);
      state.pinch = next;
      return;
    }
    if (state.drag || state.pan) {
      // Tremor de dedo ou de mouse não transforma um clique em arrasto.
      if (!state.moved && Math.hypot(at.x - state.start.x, at.y - state.start.y) <= (e.pointerType === "touch" ? 8 : 2)) return;
      state.moved = true;
    }
    if (state.drag) {
      [state.drag.x, state.drag.y] = toWorld(at.x, at.y);
      state.drag.vx = state.drag.vy = 0;
      state.alpha = Math.max(state.alpha, 0.25);
      state.userCamera = true;
      showTip(state.drag, e.clientX, e.clientY);
      requestRender();
      return;
    }
    if (state.pan) {
      state.cam.x -= (at.x - state.pan.x) / state.cam.k;
      state.cam.y -= (at.y - state.pan.y) / state.cam.k;
      state.pan = at;
      state.userCamera = true;
      requestRender();
      return;
    }
    const node = hitNode(at.x, at.y);
    state.hover = node ? node.id : null;
    canvas.style.cursor = node ? "pointer" : "grab";
    if (node && !state.pinned) showTip(node, e.clientX, e.clientY);
    else if (!state.pinned) hideTip();
    requestRender();
  });

  function end(e) {
    if (!state.pointers.delete(e.pointerId)) return;
    const pinching = !!state.pinch;
    if (state.pointers.size < 2) state.pinch = null;
    release();
    if (e.type === "pointerup" && !pinching && !state.moved) {
      const at = local(e);
      const node = hitNode(at.x, at.y, e.pointerType === "touch");
      const next = node && state.pinned !== node.id ? node : null;
      pin(next);
      if (next) showTip(next, e.clientX, e.clientY);
      else hideTip();
    }
    requestRender();
  }
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("pointerleave", () => {
    if (state.pointers.size) return;
    state.hover = null;
    if (!state.pinned) hideTip();
    requestRender();
  });

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const at = local(e);
    zoomAt(Math.exp(-e.deltaY * 0.0012), at.x, at.y);
  }, { passive: false });

  canvas.addEventListener("keydown", (e) => {
    const pan = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (pan) {
      state.cam.x += (pan[0] * 60) / state.cam.k;
      state.cam.y += (pan[1] * 60) / state.cam.k;
      state.userCamera = true;
    } else if (e.key === "+" || e.key === "=") zoomAt(1.25);
    else if (e.key === "-") zoomAt(0.8);
    else if (e.key === "0") reset();
    else if (e.key === "Escape") { hideTip(); pin(null); }
    else return;
    e.preventDefault();
    requestRender();
  });

  if (listEl) listEl.addEventListener("toggle", renderList);
  if (window.ResizeObserver) new ResizeObserver(() => state.active && resize()).observe(canvas);
  else window.addEventListener("resize", () => state.active && resize());

  return {
    supported: !!ctx,
    // Guarda os dados; o layout só é calculado com a vista aberta.
    setData({ artists, institutions, links, unmappedIso = [] }) {
      const graph = buildGraph(artists, institutions, links);
      const signature = JSON.stringify([graph.records.map((a) => a.id), graph.edges]);
      if (signature !== state.signature) {
        state.graph = graph;
        state.signature = signature;
        state.unmapped = new Set(unmappedIso);
        state.stale = true;
        if (state.active) {
          build();
          requestRender();
        }
      }
      return { records: graph.records.length, institutions: graph.places.length, edges: graph.edges.length };
    },
    setActive(active) {
      state.active = active;
      if (!active) {
        cancelAnimationFrame(state.raf);
        state.raf = 0;
        release();
        state.pointers.clear();
        state.pinch = null;
        hideTip();
        return;
      }
      if (ctx) resize();
      if (state.graph && state.stale) build();
      else if (!ctx) renderList();
      requestRender();
    },
    // Como na busca original: destaca os nomes e fixa o primeiro resultado.
    setQuery(value) {
      state.query = value.trim().toLowerCase();
      const match = state.query && state.nodes.find((n) => n.name.toLowerCase().includes(state.query));
      if (match) select(match);
      requestRender();
    },
    // key: "a:<id>" ou "i:<id>".
    select(key) {
      const node = state.byId.get(key);
      if (node) select(node);
      else {
        hideTip();
        pin(null);
        if (statusEl) statusEl.textContent = text.missing;
      }
    },
    zoom: (factor) => zoomAt(factor),
    reset,
  };
}
