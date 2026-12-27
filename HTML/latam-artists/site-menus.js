// Menu rendering and search shared by the map and record list.
function menuItemEl({ value, label, mark, markClass = "", meta = "", selected = false, id = "" }) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "menu-item" + (selected ? " is-selected" : "");
  btn.dataset.value = value;
  if (id) btn.dataset.id = id;
  btn.setAttribute("role", "option");

  const markEl = document.createElement("span");
  markEl.className = "menu-item-mark" + (markClass ? ` ${markClass}` : "");
  markEl.textContent = mark || (label[0] || "?").toUpperCase();
  btn.appendChild(markEl);

  const labelEl = document.createElement("span");
  labelEl.className = "menu-item-label";
  labelEl.textContent = label;
  btn.appendChild(labelEl);

  if (meta) {
    const metaEl = document.createElement("span");
    metaEl.className = "menu-item-meta";
    metaEl.textContent = meta;
    btn.appendChild(metaEl);
  }
  return btn;
}

function menuSepEl() {
  const sep = document.createElement("div");
  sep.className = "menu-sep";
  sep.setAttribute("role", "separator");
  return sep;
}

function normalizeSearch(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function closeAllMenus(except = null) {
  for (const menu of document.querySelectorAll(".menu.is-open")) {
    if (except && menu === except) continue;
    menu.classList.remove("is-open");
    const t = menu.querySelector(".menu-trigger");
    if (t) t.setAttribute("aria-expanded", "false");
  }
}

function openMenu(menu) {
  closeAllMenus(menu);
  menu.classList.add("is-open");
  const t = menu.querySelector(".menu-trigger");
  if (t) t.setAttribute("aria-expanded", "true");
}

function filterItems(items, query, getLabel) {
  const q = normalizeSearch(query);
  if (!q) return items;
  return items
    .map((it) => {
      const label = normalizeSearch(getLabel(it));
      const name = normalizeSearch(it.name);
      let score = 0;
      if (name === q || label === q) score = 3;
      else if (name.startsWith(q) || label.startsWith(q)) score = 2;
      else if (name.includes(q) || label.includes(q)) score = 1;
      return { it, score };
    })
    .filter((x) => x.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score || a.it.name.localeCompare(b.it.name, "pt")
    )
    .map((x) => x.it);
}

function fillSearchPanel(panel, items, { getLabel, getMark, getMeta, getId }) {
  panel.innerHTML = "";
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "menu-empty";
    empty.textContent = "No results";
    panel.appendChild(empty);
    return;
  }
  items.forEach((it, i) => {
    if (i > 0 && i % 8 === 0) panel.appendChild(menuSepEl());
    panel.appendChild(
      menuItemEl({
        value: getLabel(it),
        label: getLabel(it),
        mark: getMark(it),
        meta: getMeta ? getMeta(it) : "",
        id: getId(it),
      })
    );
  });
}
