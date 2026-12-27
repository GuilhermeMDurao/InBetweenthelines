// The List uses the same primary navigation and menu rendering as the map.
const listHeader = (() => {
  const byId = (id) => document.getElementById(id);
  const artistInput = byId("search-artist");
  const institutionInput = byId("search-institution");
  let selectedArtist = "";

  function matches(record) {
    const artistQuery = normalizeSearch(artistInput.value);
    const institutionQuery = normalizeSearch(institutionInput.value);
    return (selectedArtist ? record.id === selectedArtist : normalizeSearch(record.nome).includes(artistQuery)) &&
      (!institutionQuery || record.vinculos.some((link) => normalizeSearch(link.inst).includes(institutionQuery)));
  }

  function setup(records, refresh) {
    const countrySelect = byId("fp");
    const countryTrigger = byId("country-trigger");
    const countryMenu = byId("country-menu");
    const countryPanel = byId("country-panel");
    const countries = [...new Set(records.flatMap((a) => countryTokens(a.pais)))]
      .sort((a, b) => countryLabel(a).localeCompare(countryLabel(b), "en"));
    countrySelect.replaceChildren(...["", ...countries].map((value) => new Option(value ? countryLabel(value) : "All Countries", value)));
    countryPanel.replaceChildren(...["", ...countries].map((value) => menuItemEl({
      value, label:value ? countryLabel(value) : "All Countries", mark:value ? countryLabel(value)[0] : "—", selected:!value,
    })));
    countrySelect.onchange = () => {
      countryTrigger.textContent = countrySelect.value ? countryLabel(countrySelect.value) : "All Countries";
      for (const item of countryPanel.querySelectorAll(".menu-item")) item.classList.toggle("is-selected", item.dataset.value === countrySelect.value);
      refresh();
    };
    countryTrigger.addEventListener("click", () => {
      if (countryMenu.classList.contains("is-open")) closeAllMenus(); else openMenu(countryMenu);
    });
    countryPanel.addEventListener("click", (event) => {
      const item = event.target.closest(".menu-item");
      if (!item) return;
      countrySelect.value = item.dataset.value;
      countrySelect.dispatchEvent(new Event("change"));
      closeAllMenus();
    });

    const artists = records.map((a) => ({id:a.id, name:a.nome, country:a.pais})).sort((a, b) => a.name.localeCompare(b.name, "pt"));
    const institutions = [...new Set(records.flatMap((a) => a.vinculos.map((link) => link.inst)).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, "pt")).map((name) => ({id:name, name}));

    function searchMenu(input, menuId, panelId, items, isArtist) {
      const menu = byId(menuId), panel = byId(panelId);
      function populate() {
        fillSearchPanel(panel, filterItems(items, input.value, (item) => item.name), {
          getLabel:(item) => item.name, getMark:(item) => item.name[0], getId:(item) => item.id,
          getMeta:(item) => item.country ? countryLabel(item.country) : "",
        });
      }
      function commit(item) {
        input.value = item.dataset.value;
        if (isArtist) selectedArtist = item.dataset.id;
        closeAllMenus();
        refresh();
        if (isArtist) {
          const record = [...document.querySelectorAll("#lista details")].find((el) => el.dataset.id === selectedArtist);
          if (record) record.open = true;
        }
      }
      input.addEventListener("focus", () => { populate(); openMenu(menu); });
      input.addEventListener("input", () => {
        if (isArtist) selectedArtist = "";
        populate(); openMenu(menu); refresh();
      });
      panel.addEventListener("click", (event) => {
        const item = event.target.closest(".menu-item[data-id]");
        if (item) commit(item);
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Escape") { closeAllMenus(); input.blur(); }
        if (event.key === "Enter") {
          event.preventDefault();
          const item = panel.querySelector(".menu-item[data-id]");
          if (item) commit(item);
        }
      });
    }
    searchMenu(artistInput, "artist-menu", "artist-panel", artists, true);
    searchMenu(institutionInput, "institution-menu", "institution-panel", institutions, false);
    document.addEventListener("click", (event) => { if (!event.target.closest(".menu")) closeAllMenus(); });
    document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeAllMenus(); });
  }

  const about = byId("info-btn"), modal = byId("info-modal");
  function showAbout(open) {
    modal.hidden = !open;
    modal.classList.toggle("is-open", open);
    about.setAttribute("aria-expanded", String(open));
    if (open) { closeAllMenus(); modal.querySelector(".info-modal-dialog").focus(); } else about.focus();
  }
  about.addEventListener("click", () => showAbout(modal.hidden));
  modal.addEventListener("click", (event) => { if (event.target.closest("[data-close-info]")) showAbout(false); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !modal.hidden) showAbout(false); });
  return {setup, matches};
})();
