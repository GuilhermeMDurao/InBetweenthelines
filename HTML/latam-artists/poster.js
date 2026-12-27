/* Static SVG poster. The same SVG is exported as a single vector PDF page. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const NS = "http://www.w3.org/2000/svg";
  const PAPERS = { a0:[1189,841], a1:[841,594], a2:[594,420], a3:[420,297], a4:[297,210] };
  const WIDTH = 1260, GRAPH_X = 60, GRAPH_Y = 100;
  const params = new URLSearchParams(location.search);
  const selected = new Set();
  let data, artists = [], artistById, positions, institutionPositions, fontPromise, exporting = false;

  function normalize(value) {
    return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  }
  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function status(message, error = false) {
    $("export-status").textContent = message;
    $("export-status").dataset.error = String(error);
  }
  function chosenArtists() { return artists.filter((artist) => selected.has(artist.id)); }

  function syncAddress() {
    const next = new URLSearchParams();
    if (selected.size) next.set("artists", chosenArtists().map((artist) => artist.id).join(","));
    next.set("paper", $("paper-size").value);
    const title = $("poster-title").value.trim();
    if (title && title !== "In Between the Lines") next.set("title", title);
    if ($("poster-confirmed").checked) next.set("confirmed", "1");
    if ($("poster-means").checked) next.set("means", "1");
    history.replaceState(null, "", location.pathname + "?" + next.toString());
  }
  function renderPicker() {
    const query = normalize($("poster-search").value);
    const matches = artists.filter((artist) => normalize(artist.name + " " + artist.country + " " + countryLabel(primaryCountry(artist))).includes(query));
    const fragment = document.createDocumentFragment();
    for (const artist of matches) {
      const label = element("label", undefined, "artist-option");
      const checkbox = element("input");
      checkbox.type = "checkbox";
      checkbox.checked = selected.has(artist.id);
      checkbox.dataset.artist = artist.id;
      checkbox.setAttribute("aria-label", artist.name);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selected.add(artist.id); else selected.delete(artist.id);
        update();
      });
      const text = element("span", artist.name);
      text.append(element("small", countryLabel(artist.country)));
      label.append(checkbox, text);
      fragment.append(label);
    }
    if (!matches.length) fragment.append(element("p", "Nenhum artista encontrado.", "hint"));
    $("artist-picker").replaceChildren(fragment);
    $("result-count").textContent = `${matches.length} de ${artists.length} artistas`;
  }
  function renderSelection() {
    $("selection-count").textContent = `${selected.size} ${selected.size === 1 ? "artista selecionado" : "artistas selecionados"}`;
    $("clear-artists").disabled = !selected.size;
    $("export-pdf").disabled = exporting || !selected.size;
    const chips = chosenArtists().map((artist) => {
      const button = element("button", artist.name + " ×");
      button.type = "button";
      button.setAttribute("aria-label", "Remover " + artist.name);
      button.addEventListener("click", () => { selected.delete(artist.id); update(); });
      return button;
    });
    $("selected-artists").replaceChildren(...chips);
  }

  function renderPoster() {
    const chosen = chosenArtists();
    const onlyConfirmed = $("poster-confirmed").checked;
    const links = data.links.filter((link) => !onlyConfirmed || link.verificacao === "confirmado");
    const byArtist = buildIndexes(links).byArtist;
    const selectedInstitutions = new Set();
    const edges = [], seen = new Set();
    for (const artist of chosen) {
      for (const link of byArtist.get(artist.id) || []) {
        const key = artist.id + "|" + link.institutionId;
        if (seen.has(key) || !institutionPositions.has(link.institutionId)) continue;
        seen.add(key);
        selectedInstitutions.add(link.institutionId);
        edges.push([positions.get(artist.id), institutionPositions.get(link.institutionId)]);
      }
    }
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("xmlns", NS);
    svg.setAttribute("width", WIDTH);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `Mapa completo com ${chosen.length} artistas destacados`);
    svg.setAttribute("font-family", "NotoSans");
    svg.setAttribute("font-size", "11");
    svg.setAttribute("fill", "#111");
    function add(tag, attributes = {}, text, parent = svg) {
      const node = document.createElementNS(NS, tag);
      for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
      if (text !== undefined) node.textContent = text;
      parent.append(node);
      return node;
    }
    const background = add("rect", { width:WIDTH, height:892, fill:"#fff" });
    add("path", { d:"M60 34H82M60 54H82", stroke:"#111", "stroke-width":1.4, fill:"none" });
    add("path", { d:"M60 44H82", stroke:"#ff2222", "stroke-width":1.4, "stroke-dasharray":"1.5 2.5", fill:"none" });
    const title = $("poster-title").value.trim() || "In Between the Lines";
    add("text", { x:100, y:54, "font-size":Math.min(25, 1000 / Math.max(title.length * .56, 1)) }, title);
    add("text", { x:60, y:80, "font-size":10, fill:"#666" },
      `${artists.length} records · ${chosen.length} selected · ${edges.length} highlighted links${onlyConfirmed ? " · confirmed links only" : ""}`);
    const graph = add("g", { transform:`translate(${GRAPH_X} ${GRAPH_Y})` });
    for (const [top,bottom] of [[Y_NORTH_TOP,Y_NORTH_BOTTOM],[Y_SOUTH_TOP,Y_SOUTH_BOTTOM]]) {
      for (const y of railYs(top,bottom,4)) add("line", { x1:LABEL_W, y1:y, x2:MAP_WIDTH-PAD_R, y2:y, stroke:"#ccc", "stroke-width":.7, "stroke-dasharray":"4 5" }, undefined, graph);
    }
    add("text", { x:0,y:(Y_NORTH_TOP+Y_NORTH_BOTTOM)/2+4 }, "Global North Institutions", graph);
    add("text", { x:0,y:(Y_ARTISTS_TOP+Y_ARTISTS_BOTTOM)/2 }, "Artists", graph);
    add("text", { x:0,y:(Y_SOUTH_TOP+Y_SOUTH_BOTTOM)/2+4 }, "Global South Institutions", graph);
    const connectedPositions = (id) => [...new Set((byArtist.get(id) || []).map((link) => link.institutionId))].map((id) => institutionPositions.get(id)).filter(Boolean);
    const meanY = (points) => points.reduce((sum,p) => sum+p.y,0)/points.length;
    const means = artists.map((artist) => connectedPositions(artist.id)).filter((points) => points.length).map(meanY).sort((a,b) => a-b);
    if (means.length) {
      const mid = means.length >> 1;
      const median = means.length % 2 ? means[mid] : (means[mid-1]+means[mid])/2;
      add("line", { x1:LABEL_W,y1:median,x2:MAP_WIDTH-PAD_R,y2:median,stroke:"#e11","stroke-width":1,"stroke-dasharray":"5 4" }, undefined, graph);
      add("text", { x:MAP_WIDTH-PAD_R,y:median-6,"text-anchor":"end","font-size":10,fill:"#e11" }, `Overall median · n = ${means.length}`, graph);
    }
    if ($("poster-means").checked) for (const artist of chosen) {
      const points = connectedPositions(artist.id);
      if (!points.length) continue;
      const y = meanY(points);
      add("line", { x1:LABEL_W,y1:y,x2:MAP_WIDTH-PAD_R,y2:y,stroke:"#e11","stroke-width":.8,"stroke-dasharray":"5 4" }, undefined, graph);
    }
    // Context first, continuous connections above it, then the selected nodes.
    const contextLayer = add("g", {"data-layer":"context"}, undefined, graph);
    const linkLayer = add("g", {"data-layer":"connections"}, undefined, graph);
    const selectedLayer = add("g", {"data-layer":"selected"}, undefined, graph);
    for (const [artist, institution] of edges) {
      const ends = connectionEndpoints(artist, institution, NODE/2, INST/2);
      if (!ends) continue;
      add("line", { x1:ends.start.x,y1:ends.start.y,x2:ends.end.x,y2:ends.end.y,stroke:"#111","stroke-width":.8,"stroke-opacity":.65,"stroke-linecap":"butt","data-artist":artist.item.id,"data-institution":institution.item.id }, undefined, linkLayer);
    }
    for (const p of institutionPositions.values()) {
      const on = selectedInstitutions.has(p.item.id);
      add("rect", { x:p.x-INST/2,y:p.y-INST/2,width:INST,height:INST,fill:"#fff",stroke:on?"#111":"#d6d6d6","stroke-width":on?1.2:.8,"data-institution":p.item.id }, undefined, on?selectedLayer:contextLayer);
    }
    for (const p of positions.values()) {
      const on = selected.has(p.item.id);
      add("circle", { cx:p.x,cy:p.y,r:NODE/2,fill:p.item.sem_vinculo_registrado?"#b54a24":"#fff",stroke:on?"#111":"#d6d6d6","stroke-width":on?1.5:1,"fill-opacity":on||!chosen.length?1:.65,"data-artist":p.item.id }, undefined, on?selectedLayer:contextLayer);
    }
    const labels = [];
    chosen.forEach((artist,index) => {
      const p = positions.get(artist.id), x = p.x+7, width=String(index+1).length*6;
      let y = p.y-9;
      while (labels.some((other) => Math.abs(other.y-y)<12 && x<other.x+other.width && other.x<x+width)) y-=12;
      labels.push({x,y,width});
      if (y<p.y-9) add("line", { x1:p.x,y1:p.y-NODE/2,x2:x,y2:y+2,stroke:"#111","stroke-width":.5 }, undefined, graph);
      add("text", { x,y,"font-size":9,"data-selected-artist":artist.id }, String(index+1), graph);
    });
    add("line", { x1:60,y1:780,x2:WIDTH-60,y2:780,stroke:"#ccc","stroke-width":.8 });
    add("text", { x:60,y:802,"font-size":10 }, chosen.length ? "SELECTED RECORDS" : "SELECT ARTISTS TO HIGHLIGHT THEIR RECORDED LINKS");
    let y = 824;
    for (let first=0;first<chosen.length;first+=3) {
      let rowHeight=18;
      chosen.slice(first,first+3).forEach((artist,column) => {
        const text = `${first+column+1}. ${artist.name}`;
        const words = text.split(/\s+/), lines=[];
        let current="";
        for (const word of words) {
          if (current && (current+" "+word).length>48) { lines.push(current); current=word; }
          else current += (current?" ":"")+word;
        }
        if (current) lines.push(current);
        lines.forEach((line,index) => add("text", {x:60+column*380,y:y+index*13,"font-size":10},line));
        rowHeight=Math.max(rowHeight,lines.length*13+5);
      });
      y+=rowHeight;
    }
    y=Math.max(854,y+18);
    add("text", {x:60,y,"font-size":8.5,fill:"#666"}, "Lines show recorded institutional links, not collaboration. Orange marks records without an institutional link.");
    add("text", {x:60,y:y+15,"font-size":8.5,fill:"#666"}, "International and unassigned institutions share the upper area. " + ($("poster-means").checked ? "Red dashed lines: mean position of each selection's linked institutions." : "All roles and dates are pooled."));
    const contentHeight=Math.max(892,y+40);
    background.setAttribute("height",contentHeight);
    const [paperWidth,paperHeight]=PAPERS[$("paper-size").value];
    const pageHeight=WIDTH*paperHeight/paperWidth;
    const margin=12*WIDTH/paperWidth;
    const scale=Math.min((WIDTH-2*margin)/WIDTH,(pageHeight-2*margin)/contentHeight);
    const artwork=document.createElementNS(NS,"g");
    artwork.setAttribute("data-layer","artwork");
    artwork.setAttribute("transform",`translate(${(WIDTH-WIDTH*scale)/2} ${(pageHeight-contentHeight*scale)/2}) scale(${scale})`);
    artwork.append(...Array.from(svg.children));
    svg.append(artwork);
    const pageBackground=add("rect",{width:WIDTH,height:pageHeight,fill:"#fff"});
    svg.prepend(pageBackground);
    svg.setAttribute("height",pageHeight);
    svg.setAttribute("viewBox",`0 0 ${WIDTH} ${pageHeight}`);
    $("poster-paper").replaceChildren(svg);
    $("paper-label").textContent=$("paper-size").value.toUpperCase()+" · paisagem";
  }

  function update() {
    if (!data) return;
    renderPicker(); renderSelection(); renderPoster(); syncAddress();
    status(selected.size ? "Pronto para exportar. O PDF manterá o mapa completo e os artistas destacados." : "Selecione artistas para habilitar a exportação.");
  }
  async function fontBase64() {
    if (!fontPromise) fontPromise = fetch("fonts/NotoSans-Regular.ttf").then(async (response) => {
      if (!response.ok) throw new Error("Não foi possível carregar a fonte do PDF.");
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary="";
      for (let i=0;i<bytes.length;i+=32768) binary += String.fromCharCode(...bytes.subarray(i,i+32768));
      return btoa(binary);
    }).catch((error) => { fontPromise=null; throw error; });
    return fontPromise;
  }
  $("export-pdf").addEventListener("click", async () => {
    if (exporting || !selected.size) return;
    exporting=true; renderSelection(); status("Gerando PDF vetorial…");
    const snapshot=$("poster-paper").querySelector("svg").cloneNode(true);
    const format=$("paper-size").value, [width,height]=PAPERS[format];
    try {
      if (!window.jspdf?.jsPDF || !window.jspdf.jsPDF.API.svg) throw new Error("As bibliotecas de PDF não carregaram. Recarregue a página.");
      const doc=new window.jspdf.jsPDF({orientation:"landscape",unit:"mm",format:[width,height],compress:true});
      doc.addFileToVFS("NotoSans-Regular.ttf",await fontBase64());
      doc.addFont("NotoSans-Regular.ttf","NotoSans","normal");
      doc.setFont("NotoSans","normal");
      await document.fonts.ready;
      doc.setProperties({title:$("poster-title").value.trim()||"In Between the Lines",creator:"In Between the Lines",subject:"Selected artists in the complete institutional map"});
      await doc.svg(snapshot,{x:0,y:0,width,height});
      await doc.save(`in-between-the-lines-poster-${format}.pdf`,{returnPromise:true});
      status("PDF exportado. A seleção continua disponível nesta página.");
    } catch (error) { status("Não foi possível exportar: "+error.message,true); }
    finally { exporting=false; renderSelection(); }
  });
  $("poster-search").addEventListener("input",renderPicker);
  $("clear-artists").addEventListener("click",() => {selected.clear();update();});
  for (const id of ["paper-size","poster-confirmed","poster-means"]) $(id).addEventListener("change",update);
  $("poster-title").addEventListener("input",update);

  if (PAPERS[params.get("paper")]) $("paper-size").value=params.get("paper");
  if (params.get("title")) $("poster-title").value=params.get("title").slice(0,100);
  $("poster-confirmed").checked=params.get("confirmed")==="1";
  $("poster-means").checked=params.get("means")==="1";
  loadData("artist-institutions-v8","localGraph").then((loaded) => {
    data=loaded;
    artists=[...data.artists].sort((a,b) => a.name.localeCompare(b.name,"pt"));
    artistById=new Map(artists.map((artist) => [artist.id,artist]));
    for (const id of (params.get("artists")||"").split(",")) if (artistById.has(id)) selected.add(id);
    positions=new Map(placeArtists(data.artists,MAP_WIDTH).placed.map((p) => [p.item.id,p]));
    institutionPositions=new Map([
      ...placeInstitutions(data.institutions.norte,MAP_WIDTH,Y_NORTH_TOP,Y_NORTH_BOTTOM).placed,
      ...placeInstitutions(data.institutions.sul,MAP_WIDTH,Y_SOUTH_TOP,Y_SOUTH_BOTTOM).placed,
    ].map((p) => [p.item.id,p]));
    update();
  }).catch((error) => { $("selection-count").textContent="Dados indisponíveis."; status("Não foi possível carregar o mapa: "+error.message,true); });
})();
