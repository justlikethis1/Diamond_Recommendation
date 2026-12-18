const pages = ["home", "discover", "moodboard", "gemid", "recommendations", "inventory"];
const removedPages = ["choice", "find", "terminal", "photos", "preferences", "lifestyle", "results", "market", "fair", "dip", "insights"];
const consent = document.querySelector("#privacy-consent");
const reservationDemoEnabled = document.body.dataset.reservations === "visible";
const styles = { minimal: "Minimal", romantic: "Romantic", bold: "Bold", unknown: "Any style" };
const categories = { ring: "Ring", necklace: "Necklace", earrings: "Earrings", bracelet: "Bracelet", unknown: "Any type" };
const occasions = { daily: "Everyday", special: "Milestone", social: "Party", unknown: "Any occasion" };
const metals = { gold: "Warm gold", rose: "Rose gold", silver: "Silver", unknown: "Any metal colour" };
const textures = { smooth: "Smooth", organic: "Organic curves", geometric: "Geometric lines", unknown: "Not enough clues" };
let state = null;
let selected = [];
let index = 0;
let reportReady = false;
let revision = 0;
let busy = false;
let exposure = null;
let pollBusy = false;
let consentUpdateInProgress = false;
let pendingWrites = 0;
let mutationVersion = 0;
let dashboardRequestVersion = 0;
let aiGeneration = 0;
let currentPage = "home";
let lastDashboard = null;
let lastStock = null;
let insightProductId = null;
let stockRequestVersion = 0;
const aiStockTags = {};
const inventoryUnchecked = new Set();
let inventoryDefaultsApplied = false;
const aiCache = new Map();
const aiPending = new Map();

function notify(message) { document.querySelector("#system-notice").textContent = message; }
function exposureId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID().replaceAll("-", "");
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function money(value) { return `HK$${Number(value).toLocaleString("en-US", { maximumFractionDigits: 0 })}`; }
function lotCode(product) { return product.lot_id || ("LOT-" + String(product.id).split("-").pop().toUpperCase()); }
function unitsText(value) { return `${Number(value).toLocaleString("en-US")} unit${Number(value) === 1 ? "" : "s"}`; }
function buyerStatus(product) {
  if (product.quantity >= product.case_size) return ["activated", "Minimum reached"];
  if (product.case_size && product.quantity / product.case_size >= 0.5) return ["building", "Near minimum order"];
  if (product.quantity > 0) return ["building", "Early interest"];
  return ["new", "Newly listed"];
}
function buyerLotStatus(info, product) {
  const units = Math.max(info ? info.reserved_units || 0 : 0, product?.quantity || 0);
  const size = product?.case_size || 0;
  if (size && units >= size) return ["activated", "Minimum reached"];
  if (size && units / size >= 0.5) return ["building", "Near minimum order"];
  if (units > 0 || (info && (info.views || info.likes || info.saves))) return ["building", "Early interest"];
  return ["new", "Newly listed"];
}
function supplierStatus(status, label) {
  return ({ stagnant: "No recorded interest", building: "Receiving interest", activated: "Minimum reached" })[status] || label;
}
function orderProgressText(units, target) {
  const left = Math.max(0, target - units);
  if (units >= target) return `Minimum order reached: ${units} of ${target} units reserved. The supplier must approve the lot before any sale.`;
  return `${units} of ${target} units reserved. ${left} more unit${left === 1 ? "" : "s"} needed to reach the minimum order.`;
}
function statusChip(status, label) {
  const chip = document.createElement("span"); chip.className = `status-chip ${status}`; chip.textContent = label; return chip;
}
function sourceLabel() { return reservationDemoEnabled ? "Sample product / sample terms" : "Design mock-up"; }
async function api(url, payload, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const write = payload && url.startsWith("/api/commerce/");
  if (write) { pendingWrites += 1; mutationVersion += 1; }
  try {
    const response = await fetch(url, { method: payload ? "POST" : "GET", signal: controller.signal,
      ...(payload ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : {}) });
    if (!response.headers.get("Content-Type")?.includes("application/json")) throw new Error(`The server did not return JSON (HTTP ${response.status}).`);
    const result = await response.json();
    if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : `Request failed (HTTP ${response.status}).`);
    return result;
  } catch (problem) {
    if (problem.name === "AbortError") throw new Error("The request timed out. Try again.");
    throw problem;
  } finally {
    clearTimeout(timer);
    if (write) { pendingWrites -= 1; mutationVersion += 1; }
  }
}
function featureLabel(key) {
  const [field, value] = key.split(":");
  return ({ style: styles, metal: metals, texture: textures, occasion: occasions })[field]?.[value] || value;
}
const identityTitles = {
  minimal: ["Minimal style preference", "Clean lines · Simple shapes · Everyday ease"],
  romantic: ["Romantic style preference", "Soft shapes · Fine detail · Warm tones"],
  bold: ["Bold style preference", "Strong forms · Mixed tones · Statement looks"]
};
const metalSwatches = {
  gold: [["Warm gold", "#A58B64"], ["Champagne", "#D8C7AB"], ["Paper", "#FFFDF9"]],
  silver: [["Cool silver", "#B9BDB4"], ["Muted olive", "#89917A"], ["Porcelain", "#F6F2EA"]],
  rose: [["Soft rose", "#A96F72"], ["Blush", "#D9B7B5"], ["Paper", "#FFFDF9"]]
};
function gemIdentityCode() {
  try {
    let code = localStorage.getItem("gemdrop_gem_id");
    if (!code) { code = "GD-" + Math.random().toString(36).slice(2, 6).toUpperCase(); localStorage.setItem("gemdrop_gem_id", code); }
    return code;
  } catch { return "GD-SAMPLE"; }
}
function renderPalette(containerId, entries) {
  const box = document.querySelector(`#${containerId}`); if (!box) return;
  const style = entries.find(([key]) => key.startsWith("style:"));
  const seen = new Set(); const swatches = [];
  for (const [key] of entries.filter(([tag]) => tag.startsWith("metal:"))) {
    const metal = key.split(":")[1];
    (metalSwatches[metal] || []).forEach(([label, colour]) => {
      if (!seen.has(colour)) { seen.add(colour); swatches.push([label, colour]); }
    });
  }
  if (!swatches.length) {
    const styleKey = style ? style[0].split(":")[1] : null;
    const fallback = {
      minimal: [["Champagne", "#A58B64"], ["Porcelain", "#F6F2EA"], ["Paper", "#FFFDF9"]],
      romantic: [["Muted berry", "#A96F72"], ["Champagne", "#A58B64"], ["Paper", "#FFFDF9"]],
      bold: [["Charcoal", "#292B28"], ["Muted olive", "#89917A"], ["Champagne", "#A58B64"]]
    }[styleKey] || [["Porcelain", "#F6F2EA"], ["Charcoal", "#292B28"], ["Champagne", "#A58B64"]];
    fallback.forEach(([label, colour]) => swatches.push([label, colour]));
  }
  box.replaceChildren(...swatches.slice(0, 5).map(([label, colour]) => {
    const chip = document.createElement("span"); chip.className = "swatch"; chip.title = label;
    const dot = document.createElement("i"); dot.style.background = colour; const text = document.createElement("b"); text.textContent = label;
    chip.append(dot, text); return chip;
  }));
}
function moodboardProducts() {
  const ids = new Set([...(state.moodboard?.saved || []), ...(state.moodboard?.liked || [])]);
  return state.products.filter((product) => ids.has(product.id) || product.reserved);
}
function renderMoodboard() {
  const grid = document.querySelector("#moodboard-grid"); if (!grid || !state) return;
  const palette = document.querySelector("#moodboard-palette"); if (palette) palette.replaceChildren();
  const items = reservationDemoEnabled ? state.products.filter((product) => product.reserved) : [];
  document.querySelector("#moodboard-empty").hidden = items.length > 0;
  grid.replaceChildren(...items.map((product) => {
    const [statusKey, statusLabel] = buyerStatus(product);
    const tile = document.createElement("article"); tile.className = "moodboard-tile lot-tile"; tile.dataset.productId = product.id;
    const image = document.createElement("img"); image.src = product.image; image.alt = product.name;
    const body = document.createElement("div"); body.className = "moodboard-tile-body";
    const code = document.createElement("span"); code.className = "mono lot-code"; code.textContent = lotCode(product);
    const name = document.createElement("strong"); name.textContent = product.name;
    const tags = document.createElement("small"); tags.textContent = `${categories[product.category] || product.category} · ${styles[product.styles?.[0]] || "—"} · ${metals[product.metals?.[0]] || "—"}`;
    const progress = document.createElement("small"); progress.className = "mono";     progress.textContent = `${product.quantity} of ${product.case_size} units reserved · ${money(product.current_price)} per unit (sample)`;
    const actions = document.createElement("div"); actions.className = "moodboard-actions";
    const cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "text-button"; cancel.textContent = "Cancel reservation";
    cancel.addEventListener("click", async () => {
      try { applyState(await api("/api/commerce/reserve", { product_id: product.id, active: false })); notify("Reservation cancelled. The units are free for other retailers."); }
      catch (problem) { notify(problem.message); }
    });
    actions.append(statusChip(statusKey, statusLabel), cancel);
    body.append(code, name, tags, progress, actions); tile.append(image, body); return tile;
  }));
}
function renderGemId() {
  const entries = Object.entries(state.taste.weights).filter(([, weight]) => weight > 0).sort((a, b) => b[1] - a[1]);
  document.querySelector("#gemid-summary").textContent = entries.length
    ? `${state.taste.signal_count} taste signal${state.taste.signal_count === 1 ? "" : "s"}. You pick more often: ${entries.slice(0, 6).map(([key]) => featureLabel(key)).join(", ")}. Style is not one thing.`
    : state.taste.signal_count
      ? `${state.taste.signal_count} taste signal${state.taste.signal_count === 1 ? "" : "s"} recorded, but no clear positive taste yet. Keep liking or saving other designs.`
      : "No taste signals yet. Like or save designs in Browse Lots. This card updates with each choice.";
  document.querySelector("#gemid-tags").replaceChildren(...entries.map(([key, weight]) => {
    const item = document.createElement("span"); item.textContent = `${featureLabel(key)} · ${weight}`; return item;
  }));
  const reserved = reservationDemoEnabled ? state.products.filter((product) => product.reserved) : [];
  document.querySelector("#my-reservations").replaceChildren(...reserved.map((product) => {
    const tile = document.createElement("a"); tile.className = "reservation-tile"; tile.href = "#moodboard";
    const image = document.createElement("img"); image.src = product.image; image.alt = product.name;
    const title = document.createElement("strong"); title.textContent = `${lotCode(product)} · ${product.name}`;
    const info = document.createElement("span");     info.textContent = `${product.quantity} of ${product.case_size} units reserved · ${money(product.current_price)} per unit for now · Open reservations ↗`;
    tile.append(image, title, info); return tile;
  }));
  if (!reserved.length) document.querySelector("#my-reservations").textContent = "No demo reservations yet. Open a lot in Browse Lots and reserve units.";
  const codeBox = document.querySelector("#gemid-code"); if (codeBox) codeBox.textContent = gemIdentityCode();
  const styleEntry = entries.find(([key]) => key.startsWith("style:"));
  const styleKey = styleEntry ? styleEntry[0].split(":")[1] : null;
  const identity = identityTitles[styleKey];
  document.querySelector("#gemid-title").textContent = identity ? identity[0] : state.taste.signal_count ? "Preferences in progress" : "Your shop profile is forming";
  const subtitle = entries.length ? entries.slice(0, 3).map(([key]) => featureLabel(key)).join(" · ") : "Like or save a few designs to reveal your visual direction.";
  document.querySelector("#gemid-subtitle").textContent = identity ? `${identity[1]} · ${subtitle}` : subtitle;
  renderPalette("gemid-palette", entries);
  const refs = moodboardProducts().slice(0, 4);
  const refBox = document.querySelector("#gemid-refs");
  refBox.replaceChildren(...refs.map((product) => { const image = document.createElement("img"); image.src = product.image; image.alt = product.name; return image; }));
  if (!refs.length) refBox.textContent = "Your liked and saved designs appear here.";
  updateAIViews();
}
function renderDrops(container, products, interactive) {
  container.replaceChildren(...state.themes.filter((theme) => products.some((product) => product.styles[0] === theme.id)).map((theme) => {
    const members = products.filter((product) => product.styles[0] === theme.id);
    const card = document.createElement("article");
    card.className = `drop-card drop-${theme.id}`;
    card.dataset.dropId = theme.id;
    card.innerHTML = '<div class="drop-collage"></div><div class="drop-card-copy"><span class="eyebrow"></span><h2></h2><p></p><small></small><div class="drop-card-bottom"><span></span></div></div>';
    members.slice(0, 3).forEach((product) => {
      const image = document.createElement("img"); image.src = product.image; image.alt = product.name; card.querySelector(".drop-collage").append(image);
    });
    card.querySelector(".eyebrow").textContent = `${theme.subtitle} / ${members.length} lots`;
    card.querySelector("h2").textContent = theme.name;
    card.querySelector("p").textContent = theme.copy;
    card.querySelector("small").textContent = `Rule grouping · fixed sample tags · ${theme.audience}`;
    card.querySelector(".drop-card-bottom span").textContent = reservationDemoEnabled
      ? `${members.reduce((sum, product) => sum + product.quantity, 0)} units reserved` : `${members.length} lots`;
    if (interactive) {
      const button = document.createElement("button"); button.className = "text-button"; button.type = "button"; button.dataset.drop = theme.id; button.textContent = "Open lot group ↗";
      button.addEventListener("click", () => {
        const items = members.map((product) => ({ ...product, reasons: [`Part of ${theme.name}`, `Main style: ${styles[theme.id]}`] }));
        reportReady = true; renderSelection(items);
        document.querySelector("#recommendation-title").textContent = `${theme.name} · ${theme.subtitle}`;
        document.querySelector("#recommendation-summary").textContent = theme.copy;
        location.hash = "recommendations";
      });
      card.querySelector(".drop-card-bottom").append(button);
    }
    return card;
  }));
}
function stockLot(product) { return lastStock?.lots?.find((lot) => lot.id === product.id) || null; }
function renderInventory() {
  const box = document.querySelector("#inventory-products"); if (!box || !state) return;
  document.querySelector("#inventory-count").textContent = `Inventory / ${state.products.length} lots`;
  if (!inventoryDefaultsApplied && state.products.length) {
    state.products.slice(9).forEach((product) => inventoryUnchecked.add(product.id));
    inventoryDefaultsApplied = true;
  }
  box.replaceChildren(...state.products.map((product) => {
    const info = stockLot(product);
    const [statusKey, statusLabel] = info ? [info.status, supplierStatus(info.status, info.status_label)] : buyerStatus(product);
    const item = document.createElement("label"); item.className = "inventory-item lot-card"; item.dataset.productId = product.id;
    item.innerHTML = '<input type="checkbox" checked><img alt=""><div class="inventory-body"><span class="mono lot-code"></span><span class="lot-name"></span><small class="lot-tags"></small><div class="lot-meta"><span class="mono lot-stock"></span><span class="mono lot-target"></span><span class="mono lot-price"></span></div><div class="case-bar"><i></i></div><div class="lot-status-row"><small class="mono lot-reserved"></small></div></div>';
    const input = item.querySelector("input"); input.value = product.id; input.checked = !inventoryUnchecked.has(product.id);
    const image = item.querySelector("img"); image.src = product.image; image.alt = product.name;
    item.querySelector(".lot-code").textContent = lotCode(product);
    item.querySelector(".lot-name").textContent = product.name;
    item.querySelector(".lot-tags").textContent = `${categories[product.category] || product.category} · ${styles[product.styles?.[0]] || "—"} · ${product.metals?.map((value) => metals[value] || value).join(" / ") || "—"}`;
    item.querySelector(".lot-stock").textContent = info && info.stock_quantity !== null ? `Available stock ${info.stock_quantity} units` : "Available stock: Data required";
    item.querySelector(".lot-target").textContent = `Minimum order ${product.case_size} units`;
    item.querySelector(".lot-price").textContent = `${money(product.current_price ?? product.price)} per unit (sample)`;
    const units = info ? info.reserved_units : product.quantity;
    item.querySelector(".case-bar i").style.width = `${Math.min(100, units / product.case_size * 100)}%`;
    item.querySelector(".lot-reserved").textContent = `${units} of ${product.case_size} units reserved`;
    item.querySelector(".lot-status-row").prepend(statusChip(statusKey, statusLabel));
    item.addEventListener("click", (event) => {
      if (event.target === input) return;
      insightProductId = product.id; renderProductInsight(); showStudioSection("intelligence");
      document.querySelector("#product-insight").scrollIntoView({ behavior: "instant", block: "start" });
    });
    return item;
  }));
  document.querySelector("#inventory-source").textContent = lastStock ? "DEMO DATA · sample lots and sample prices" : "Fixed sample data · counts start at zero";
  renderProductInsight();
}
function renderBrowseSummary() {
  const box = document.querySelector("#browse-summary"); if (!box || !state) return;
  const lots = state.products.map((product) => ({ product, info: stockLot(product) }));
  const available = lots.length;
  const near = lots.filter(({ info }) => info && info.pct >= 50).length;
  const newly = lots.filter(({ info }) => !info || (!info.reserved_units && !info.views && !info.likes && !info.saves)).length;
  const items = [["Available lots", available], ["Lots near minimum order", near], ["Newly listed lots", newly]];
  box.replaceChildren(...items.map(([label, value]) => {
    const item = document.createElement("div"); item.className = "summary-item";
    const strong = document.createElement("strong"); strong.className = "mono"; strong.textContent = value;
    const span = document.createElement("span"); span.textContent = label;
    item.append(strong, span); return item;
  }));
}
function renderBrowseWall() {
  const wall = document.querySelector("#browse-wall"); if (!wall || !state) return;
  renderBrowseSummary();
  const category = document.querySelector("#filter-category")?.value || "all";
  const style = document.querySelector("#filter-style")?.value || "all";
  const maxPrice = document.querySelector("#filter-price")?.value || "all";
  const maxSize = document.querySelector("#filter-size")?.value || "all";
  const lots = state.products.filter((product) => {
    const info = stockLot(product);
    return (category === "all" || product.category === category) &&
      (style === "all" || (product.styles || []).includes(style)) &&
      (maxPrice === "all" || product.price <= Number(maxPrice)) &&
      (maxSize === "all" || (info && info.stock_quantity !== null && info.stock_quantity <= Number(maxSize)));
  });
  document.querySelector("#browse-empty").hidden = lots.length > 0;
  document.querySelector("#browse-count").textContent = `${lots.length} of ${state.products.length} lots`;
  wall.replaceChildren(...lots.map((product) => {
    const info = stockLot(product);
    const [statusKey, statusLabel] = buyerLotStatus(info, product);
    const units = info ? info.reserved_units : product.quantity;
    const pct = Math.min(100, Math.round(100 * units / product.case_size));
    const left = Math.max(0, product.case_size - units);
    const card = document.createElement("article"); card.className = "lot-wall-card"; card.dataset.productId = product.id; card.dataset.status = statusKey;
    card.innerHTML = '<div class="lot-wall-photo"><img alt=""><span class="mono lot-code"></span></div><div class="lot-wall-body"><div class="lot-wall-top"><h3 class="lot-name"></h3><span class="lot-status-slot"></span></div><small class="lot-tags"></small><div class="lot-figures"><div><span>Wholesale per unit</span><b class="mono lot-price"></b></div><div><span>Available stock</span><b class="mono lot-stock"></b></div><div><span>Minimum order</span><b class="mono lot-target"></b></div></div><div class="case-bar"><i></i></div><div class="lot-progress-row"><span class="mono lot-progress"></span></div><p class="lot-progress-note"></p><button class="button button-dark lot-open" type="button">View lot details</button></div>';
    card.querySelector("img").src = product.image; card.querySelector("img").alt = product.name;
    card.querySelector(".lot-code").textContent = lotCode(product);
    card.querySelector(".lot-name").textContent = product.name;
    card.querySelector(".lot-tags").textContent = `${categories[product.category] || product.category} · ${(product.styles || []).map((value) => styles[value] || value).join(" / ")} · ${(product.metals || []).map((value) => metals[value] || value).join(" / ")}`;
    card.querySelector(".lot-price").textContent = money(product.current_price ?? product.price);
    card.querySelector(".lot-target").textContent = `${product.case_size} units`;
    card.querySelector(".lot-stock").textContent = info && info.stock_quantity !== null ? `${info.stock_quantity} units` : "Data required";
    card.querySelector(".case-bar i").style.width = `${pct}%`;
    card.querySelector(".lot-progress").textContent = `${units} of ${product.case_size} units reserved`;
    card.querySelector(".lot-progress-note").textContent = left ? `${left} more unit${left === 1 ? "" : "s"} needed to reach the minimum order.` : "Minimum order reached for now.";
    card.querySelector(".lot-status-slot").replaceChildren(statusChip(statusKey, statusLabel));
    card.querySelector(".lot-open").addEventListener("click", () => openLot(product));
    return card;
  }));
}
function triggerActivation(product) {
  if (!product) return;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const panel = document.querySelector(".case-panel"), meter = document.querySelector("#case-meter");
    if (panel) { panel.classList.remove("just-activated"); void panel.offsetWidth; panel.classList.add("just-activated"); }
    if (meter) { meter.classList.remove("just-filled"); void meter.offsetWidth; meter.classList.add("just-filled"); }
  }
  notify(`Minimum order reached. ${product.quantity} of ${product.case_size} units reserved. Reservation only: no payment collected. Supplier approval is the next step.`);
}
function openLot(product) {
  reportReady = true;
  renderSelection([{ ...product, reasons: ["Opened from Browse Lots", "Wholesale sample lot"] }]);
  document.querySelector("#recommendation-title").textContent = `${lotCode(product)} · ${product.name}`;
  document.querySelector("#recommendation-summary").textContent = `${categories[product.category] || product.category} · ${money(product.current_price ?? product.price)} per wholesale unit (sample) · minimum order ${product.case_size} units shared across retailers. Reserve units to join this lot.`;
  location.hash = "recommendations";
}
function applyState(next) {
  if (!next || !Array.isArray(next.products) || !Array.isArray(next.themes) || !next.taste ||
      !next.taste.weights || typeof next.taste.weights !== "object" || Array.isArray(next.taste.weights) ||
      !Number.isSafeInteger(next.taste.signal_count) || next.taste.signal_count < 0 ||
      typeof next.consent !== "boolean" || !Number.isSafeInteger(next.revision) || next.revision < 1) throw new Error("The catalogue response is not valid.");
  if (state && next.revision < state.revision) { console.warn("Discarded outdated catalogue response."); return; }
  const oldState = state;
  const changed = state && state.revision !== next.revision;
  const revoked = state?.consent && !next.consent;
  const keepDeck = reportReady && currentPage === "recommendations" && !revoked;
  if (!state || state.consent !== next.consent) consent.checked = next.consent;
  state = next;
  updateConsentControls();
  if (changed || revoked) {
    aiCache.clear(); aiGeneration += 1;
    for (const kind of ["stock", "profile"]) {
      const status = document.querySelector(`#ai-${kind}-status`); if (status) status.textContent = "";
    }
    if (!keepDeck) { reportReady = false; selected = []; }
    exposure = null; revision += 1;
    if (changed) {
      document.querySelector("#inventory-output").hidden = true;
      renderInventory();
    }
    if (revoked && !["home", "inventory"].includes(currentPage)) location.hash = "home";
    else if (keepDeck) {
      selected = selected.map((item) => {
        const fresh = next.products.find((product) => product.id === item.id);
        return fresh ? { ...fresh, reasons: item.reasons } : item;
      });
    } else if (currentPage === "recommendations") location.hash = "discover";
  }
  document.querySelector("#start-button").innerHTML = "Enter Retailer Desk <span>↗</span>";
  renderGemId(); renderMoodboard(); renderBrowseWall(); updateProductControls();
  const activeNow = activeProduct(), before = oldState?.products.find((product) => product.id === activeNow?.id);
  if (activeNow && before && before.quantity < activeNow.case_size && activeNow.quantity >= activeNow.case_size &&
      currentPage === "recommendations" && activeNow.id === activeProduct()?.id) triggerActivation(activeNow);
}
function updateConsentControls() {
  consent.disabled = !state || consentUpdateInProgress;
  document.querySelector("#start-button").disabled = !state || consentUpdateInProgress;
  const withdraw = document.querySelector("#withdraw-consent");
  withdraw.hidden = !state?.consent;
  withdraw.disabled = consentUpdateInProgress;
}
function showPage() {
  if (!state) return;
  if (!location.hash || location.hash === "#") { location.replace("#inventory"); return; }
  let page = location.hash.slice(1);
  if (removedPages.includes(page)) { location.replace(state.consent ? "#discover" : "#home"); return; }
  if (!pages.includes(page)) { location.replace("#home"); return; }
  if (!["home", "inventory"].includes(page) && !state.consent) {
    notify("Tick the consent box on the home page first to open this page.");
    location.replace("#home");
    return;
  }
  if (page === "recommendations" && !reportReady) { location.replace("#discover"); return; }
  if (currentPage !== page) exposure = null;
  currentPage = page;
  document.querySelectorAll("[data-page]").forEach((section) => { section.hidden = section.dataset.page !== page; });
  document.body.dataset.mode = ["discover", "recommendations"].includes(page) ? "discover" : "";
  document.querySelectorAll(".main-nav a").forEach((link) => link.classList.toggle("is-current", link.getAttribute("href") === `#${page}`));
  document.querySelector("#gemid-back").href = "#discover";
  document.querySelector("#recommendations-back").href = "#discover";
  const display = document.querySelector("#product-display");
  display.hidden = page !== "recommendations";
  if (page === "recommendations") document.querySelector("#recommendation-product-slot").append(display);
  updateProductControls(); updateAIViews();
  if (page === "inventory") {
    refreshDashboard();
    loadSupplierIntelligence();
    showStudioSection("overview");
  } else if (page === "discover" || page === "recommendations") {
    loadStock();
    if (state.consent) loadRetailerClusters();
  }
  const heading = document.querySelector(`[data-page="${page}"] h1`);
  if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  document.title = `${{ home: "Retailer desk", discover: "Browse Lots", moodboard: "My Reservations", inventory: "Supplier Dashboard", gemid: "Shop Profile", recommendations: "Lot detail" }[page]} | GEMDROP`;
}
const exposureObserver = new IntersectionObserver((entries) => {
  if (entries.some((entry) => entry.isIntersecting && entry.target.dataset.stackPosition === "0")) ensureShown();
}, { threshold: 0.25 });
function activeProduct() { return state?.products.find((product) => product.id === selected[index]?.id); }
async function ensureShown() {
  const product = activeProduct();
  if (!product || currentPage !== "recommendations") return false;
  if (exposure?.productId === product.id) return exposure.promise;
  const task = { productId: product.id, id: exposureId(), promise: null, decision: null, saved: false };
  exposure = task;
  task.promise = api("/api/commerce/events", { product_id: product.id, exposure_id: task.id, type: "shown" })
    .then(() => true).catch((problem) => {
      if (exposure === task) { notify(`Could not record the view: ${problem.message}`); exposure = null; }
      else console.warn("Discarded exposure error after leaving the card:", problem.message);
      return false;
    });
  return task.promise;
}
function isCurrentExposure(task) {
  return task && exposure === task && activeProduct()?.id === task.productId &&
    currentPage === "recommendations" && state?.consent && !consentUpdateInProgress;
}
function updateProductControls() {
  const cards = [...document.querySelectorAll("#products article")];
  cards.forEach((card, position) => {
    const stack = (position - index + cards.length) % cards.length;
    card.dataset.stackPosition = stack; card.hidden = stack !== 0;
    card.setAttribute("aria-hidden", stack === 0 ? "false" : "true");
  });
  const product = activeProduct();
  document.querySelectorAll("[data-interest]").forEach((button) => {
    button.disabled = busy || !product || !state?.consent ||
      (button.dataset.interest === "saved" ? exposure?.saved === true : Boolean(exposure?.decision));
  });
  const reserve = document.querySelector("#reserve-product");
  reserve.disabled = !reservationDemoEnabled || busy || !product || (product.expired && !product.reserved);
  reserve.textContent = product?.reserved ? "Cancel reservation" : "Reserve units";
  const qty = document.querySelector("#reserve-quantity");
  if (qty) {
    if (product && qty.dataset.productId !== product.id) { qty.value = "1"; qty.dataset.productId = product.id; }
    qty.disabled = !reservationDemoEnabled || busy || !product || Boolean(product?.reserved);
    qty.max = String(product ? product.case_size : 1);
  }
  const activated = Boolean(product && product.quantity >= product.case_size);
  document.querySelector("#reservation-progress").textContent = product
    ? `${orderProgressText(product.quantity, product.case_size)} ${sourceLabel(product)}` : "No lot to reserve";
  const pct = product ? Math.min(100, Math.round(100 * product.quantity / product.case_size)) : 0;
  const meter = document.querySelector("#case-meter");
  if (meter) {
    meter.setAttribute("aria-valuenow", String(pct));
    meter.classList.toggle("is-activated", activated);
    document.querySelector("#case-meter-fill").style.width = `${pct}%`;
    document.querySelector("#case-meter-value").textContent = product ? `${product.quantity} of ${product.case_size} units reserved · ${pct}%` : "0 of 0 units reserved";
    const leftToOrder = product ? Math.max(0, product.case_size - product.quantity) : 0;
    document.querySelector("#case-remaining").textContent = !product ? "" : activated ? "Minimum order reached · supplier approval is the next step" : `${leftToOrder} more unit${leftToOrder === 1 ? "" : "s"} needed to reach the minimum order.`;
    const chip = document.querySelector("#case-status-chip");
    if (chip && product) { const [statusKey, statusLabel] = buyerLotStatus(stockLot(product), product); chip.className = `status-chip ${statusKey}`; chip.textContent = statusLabel; }
  }
  const banner = document.querySelector("#activation-banner");
  if (banner) {
    banner.hidden = !activated;
    if (activated && product) {
      banner.innerHTML = "";
      const title = document.createElement("strong"); title.textContent = "MINIMUM ORDER REACHED.";
      const score = document.createElement("span"); score.className = "mono"; score.textContent = `${product.quantity} of ${product.case_size} units reserved.`;
      const note = document.createElement("small"); note.textContent = "This is a reservation threshold, not a payment. No money was collected and no goods have shipped. The supplier must approve the lot before any sale.";
      banner.append(title, score, note);
    }
  }
  const tiersBox = document.querySelector("#price-tiers");
  if (!product) { tiersBox.replaceChildren(); }
  else {
    const tiers = product.tiers || [];
    const next = tiers.find((tier) => tier.quantity > product.quantity) || tiers[tiers.length - 1];
    const full = product.quantity >= product.case_size;
    const needed = full || !next ? 0 : Math.max(0, next.quantity - product.quantity);
    const stage = document.createElement("div"); stage.className = "capsule-stage";
    const title = document.createElement("span"); title.className = "capsule-stage-title";
    title.textContent = full || !next
      ? `Minimum order reached · all ${product.case_size} units reserved`
      : `Order progress · ${needed} more unit${needed === 1 ? "" : "s"} needed to reach the minimum order`;
    const barLabel = document.createElement("span"); barLabel.className = "capsule-bar-label";
    barLabel.textContent = "Units reserved";
    const track = document.createElement("div"); track.className = "capsule-bar";
    const fill = document.createElement("i");
    fill.style.width = `${Math.min(100, next ? product.quantity / next.quantity * 100 : 100)}%`;
    track.append(fill);
    const ladder = document.createElement("span"); ladder.className = "capsule-ladder";
    ladder.textContent = tiers.map((tier) => `${tier.quantity} units: ${tier.label}`).join(" · ");
    stage.append(title, barLabel, track, ladder);
    tiersBox.replaceChildren(stage);
  }
  const deadlineLine = document.querySelector("#supplier-deadline");
  deadlineLine.textContent = ""; deadlineLine.hidden = true;
  const windowBox = document.querySelector("#drop-window");
  windowBox.hidden = true; windowBox.textContent = "";
  if (product) {
    if (cards[index]) {
      const card = cards[index];
      const price = card.querySelector(".product-bottom strong"); if (price) price.textContent = money(product.current_price ?? product.price);
      const [cardStatus, cardStatusLabel] = buyerLotStatus(stockLot(product), product);
      card.dataset.status = cardStatus;
      const cardReserved = card.querySelector(".lot-reserved"); if (cardReserved) cardReserved.textContent = `${product.quantity} of ${product.case_size}`;
      const cardStatusEl = card.querySelector(".lot-status"); if (cardStatusEl) cardStatusEl.textContent = cardStatusLabel;
      const cardBar = card.querySelector(".case-bar i"); if (cardBar) cardBar.style.width = `${Math.min(100, Math.round(100 * product.quantity / product.case_size))}%`;
    }
    document.querySelector("#catalog-source").textContent = reservationDemoEnabled
      ? `${sourceLabel(product)}. The wholesale price is a demo sample; a reservation is free and is not a paid order. No payment, no locked price, no shipping.`
      : "Images are licensed stock. Products and HKD prices are demo samples. They do not show a real sale or the real material.";
  }
  exposureObserver.disconnect();
  if (cards[index] && currentPage === "recommendations") exposureObserver.observe(cards[index]);
}
function renderSelection(items) {
  selected = items; index = 0; exposure = null;
  document.querySelector("#product-empty").hidden = items.length > 0;
  document.querySelector("#product-empty").textContent = "No design in stock fits these filters. Go back and change the budget or type. We do not show over-budget designs.";
  document.querySelector("#reservation-feedback").textContent = "Free reservations can be cancelled; one per anonymous browser per design. Interest signals and reservations are recorded separately.";
  document.querySelector("#products").replaceChildren(...items.map((product) => {
    const card = document.createElement("article"); card.dataset.productId = product.id; card.dataset.category = product.category; card.dataset.price = product.price;
    const info = stockLot(product);
    const units = info ? info.reserved_units : product.quantity;
    card.innerHTML = '<div class="product-image" role="img"><span class="product-badge mono"></span></div><div class="product-info"><span class="product-type mono"></span><h3></h3><span class="product-grouped"></span><div class="lot-evidence"><div><span>Available stock</span><b class="mono lot-stock"></b></div><div><span>Minimum order</span><b class="mono lot-target"></b></div><div><span>Units reserved</span><b class="mono lot-reserved"></b></div><div><span>Status</span><b class="mono lot-status"></b></div></div><div class="case-bar"><i></i></div><div class="product-description"><span class="product-detail-label">Lot description</span><p class="design-description"></p><span class="product-detail-label">Retailer note</span><p class="design-audience"></p><span class="product-reason"></span></div><div class="product-bottom"><strong></strong><span>Wholesale per unit (sample)</span></div></div>';
    card.querySelector(".product-image").style.backgroundImage = `url("${product.image}")`; card.querySelector(".product-image").setAttribute("aria-label", product.name);
    card.querySelector(".product-badge").textContent = lotCode(product);
    card.querySelector(".product-type").textContent = `${product.english || product.name} · SAMPLE LOT`;
    card.querySelector("h3").textContent = product.name;
    card.querySelector(".product-grouped").textContent = `Lot tags: ${styles[product.styles?.[0]] || "Any style"} · ${metals[product.metals?.[0]] || "Any metal"} · ${occasions[product.occasions?.[0]] || "Any occasion"}`;
    card.querySelector(".lot-stock").textContent = info && info.stock_quantity !== null ? `${info.stock_quantity} units` : (product.stock_quantity != null ? `${product.stock_quantity} units` : "Data required");
    card.querySelector(".lot-target").textContent = `${product.case_size} units`;
    card.querySelector(".lot-reserved").textContent = `${units} of ${product.case_size}`;
    const [statusKey] = info ? [info.status] : buyerStatus(product);
    card.querySelector(".lot-status").textContent = info ? supplierStatus(info.status, info.status_label) : buyerStatus(product)[1];
    card.querySelector(".case-bar i").style.width = `${Math.min(100, 100 * units / product.case_size)}%`;
    card.querySelector(".design-description").textContent = product.description; card.querySelector(".design-audience").textContent = product.audience;
    card.querySelector(".product-reason").textContent = `Match reason: ${product.reasons.join(", ")}`;
    card.querySelector(".product-bottom strong").textContent = money(product.current_price ?? product.price);
    card.querySelector(".product-bottom span").textContent = "Wholesale per unit (sample)";
    card.dataset.status = statusKey;
    return card;
  }));
  updateProductControls();
}
async function interest(kind) {
  if (busy) return;
  const product = activeProduct(); if (!product) return;
  const shown = ensureShown(), task = exposure;
  busy = true; updateProductControls();
  try {
    if (!await shown || !isCurrentExposure(task)) return;
    if (kind === "saved" ? task.saved : task.decision) { notify("This choice is already recorded. Open another design or use a control you have not used."); return; }
    const result = await api("/api/commerce/events", { product_id: product.id, exposure_id: task.id, type: kind });
    if (!isCurrentExposure(task)) return;
    if (!result?.taste?.weights || typeof result.taste.weights !== "object" ||
        !Number.isSafeInteger(result.taste.signal_count)) throw new Error("The taste response has an invalid format. Refresh and check.");
    if (kind === "saved") task.saved = true; else task.decision = kind;
    state.taste = result.taste; renderGemId();
    notify(kind === "saved" ? "Saved. Your design taste is updated." : kind === "right" ? "Liked. Taste stats are updated." : "Skipped. Taste stats are updated.");
  } catch (problem) {
    if (isCurrentExposure(task)) notify(problem.message);
    else console.warn("Discarded interest error after leaving the card:", problem.message);
  }
  finally { busy = false; updateProductControls(); }
}
const tagLabels = { style: styles, metal: metals, occasion: occasions };
function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
function insightText(metric, medianSaves) {
  if (!metric || !metric.shown) return "No recorded views yet. Open the lot in Browse Lots to record retailer interest.";
  const base = `${metric.shown} view${metric.shown === 1 ? "" : "s"}, ${metric.right} like${metric.right === 1 ? "" : "s"}, ${metric.saved} save${metric.saved === 1 ? "" : "s"}, ${metric.reserved} unit${metric.reserved === 1 ? "" : "s"} reserved.`;
  if (metric.shown < 8) return `${base} Early signal, small sample: fewer than 8 views.`;
  if (metric.saved > medianSaves) return `${base} This lot has received more saves than the median lot in the same sample collection.`;
  if (metric.want_rate !== null && metric.want_rate >= 0.5) return `${base} Half or more of the views became likes in this sample.`;
  return `${base} Interest is in line with the rest of the sample collection.`;
}
function renderProductInsight() {
  const box = document.querySelector("#product-insight"); if (!box || !state) return;
  const product = state.products.find((item) => item.id === insightProductId) || state.products[0];
  if (!product) return;
  const metric = lastDashboard?.products.find((item) => item.id === product.id);
  const info = stockLot(product);
  const medianSaves = median((lastDashboard?.products || []).map((item) => item.saved));
  box.replaceChildren();
  const image = document.createElement("img"); image.src = product.image; image.alt = product.name; image.className = "insight-image";
  const eyebrow = document.createElement("span"); eyebrow.className = "eyebrow"; eyebrow.textContent = "LOT INSIGHTS / SUPPLIER DETAIL";
  const title = document.createElement("h2"); title.textContent = `${lotCode(product)} · ${product.name}`;
  const attrs = document.createElement("p"); attrs.className = "insight-attrs"; attrs.textContent = `${categories[product.category] || product.category} · ${styles[product.styles?.[0]] || "—"} · ${metals[product.metals?.[0]] || "—"} · ${occasions[product.occasions?.[0]] || "—"} · ${textures[product.texture] || "—"}`;
  const head = document.createElement("div"); head.className = "insight-head"; head.append(image, eyebrow, title, attrs);
  const units = metric ? metric.reserved : product.quantity;
  const [statusKey, rawStatusLabel] = info ? [info.status, info.status_label] : buyerStatus(product);
  const statusLabel = info ? supplierStatus(info.status, rawStatusLabel) : rawStatusLabel;
  const list = document.createElement("dl"); list.className = "insight-metrics";
  [["Wholesale / unit (sample)", money(product.price)], ["Available stock", info && info.stock_quantity !== null ? `${info.stock_quantity} units` : "Data required"],
    ["Stock age", info && info.stock_age_days !== null && info.stock_age_days !== undefined ? `${info.stock_age_days} days` : "Data required"],
    ["Minimum order", `${product.case_size} units`], ["Units reserved", `${units} of ${product.case_size} units`],
    ["Retailers reserving", info ? info.shops : "—"], ["Order progress", info ? (info.pct >= 100 ? "Minimum reached" : `${info.pct}% of minimum order`) : "No reservations yet"],
    ["Views / likes / saves", metric ? `${metric.shown} / ${metric.right} / ${metric.saved}` : "—"],
    ["Want rate", metric?.want_rate == null ? "—" : `${(metric.want_rate * 100).toFixed(1)}%`],
    ["Sample reservation value", info ? `${money(info.sample_reservation_value)} (sample price, not cash received)` : "—"]].forEach(([label, value]) => {
    const wrap = document.createElement("div"); const dt = document.createElement("dt"); dt.textContent = label; const dd = document.createElement("dd"); dd.textContent = value; wrap.append(dt, dd); list.append(wrap);
  });
  const statusLine = document.createElement("div"); statusLine.className = "insight-status"; statusLine.append(statusChip(statusKey, statusLabel));
  const bar = document.createElement("div"); bar.className = "case-bar"; const fill = document.createElement("i"); fill.style.width = `${Math.min(100, 100 * units / product.case_size)}%`; bar.append(fill); statusLine.append(bar);
  const reading = document.createElement("p"); reading.className = "insight-reading"; reading.textContent = (info?.why_flagged || "") + " " + insightText(metric, medianSaves);
  box.append(head, statusLine, list, reading);
  const history = info?.history || [];
  const historyTitle = document.createElement("span"); historyTitle.className = "eyebrow"; historyTitle.textContent = "INTEREST OVER TIME · RECORDED EVENTS BY DAY";
  box.append(historyTitle);
  if (history.length) {
    const chart = document.createElement("div"); chart.className = "history-bars";
    const max = Math.max(1, ...history.map((day) => day.shown + day.right + day.saved + day.reserved));
    history.slice(-12).forEach((day) => {
      const col = document.createElement("div"); col.className = "history-col"; col.title = `${day.date}: ${day.shown} views, ${day.right} likes, ${day.saved} saves, ${day.reserved} reserved, ${day.cancelled} cancelled`;
      const barWrap = document.createElement("span"); barWrap.className = "history-bar";
      [["reserved", "seg-reserved"], ["saved", "seg-saved"], ["right", "seg-right"], ["shown", "seg-shown"]].forEach(([key, cls]) => {
        if (!day[key]) return;
        const seg = document.createElement("i"); seg.className = cls; seg.style.height = `${Math.max(6, 100 * day[key] / max)}%`; barWrap.append(seg);
      });
      const label = document.createElement("small"); label.className = "mono"; label.textContent = day.date.slice(5);
      col.append(barWrap, label); chart.append(col);
    });
    box.append(chart);
  } else {
    const none = document.createElement("p"); none.className = "catalog-note"; none.textContent = "No recorded events on this lot yet. Open it in Browse Lots and view, like, save or reserve to start the sample."; box.append(none);
  }
  const aiItem = aiStockTags[product.id];
  if (aiItem) {
    const ai = document.createElement("p"); ai.className = "catalog-note";
    ai.textContent = `AI-generated image tags (optional model): ${styles[aiItem.style]} · ${metals[aiItem.metal]} · ${textures[aiItem.texture]} · ${occasions[aiItem.occasion]} — ${aiItem.summary}`;
    box.append(ai);
  }
}
function renderAudience(result) {
  const box = document.querySelector("#audience-insights"); if (!box || !state) return;
  const totals = {};
  for (const metric of result.products) {
    const product = state.products.find((item) => item.id === metric.id); if (!product) continue;
    const keys = [...(product.styles || []).map((value) => `style:${value}`), ...(product.metals || []).map((value) => `metal:${value}`), ...(product.occasions || []).map((value) => `occasion:${value}`)];
    for (const key of keys) {
      const row = totals[key] || (totals[key] = { key, shown: 0, right: 0, saved: 0, designs: new Set() });
      row.shown += metric.shown; row.right += metric.right; row.saved += metric.saved; row.designs.add(metric.id);
    }
  }
  const rows = Object.values(totals).filter((row) => row.shown > 0 || row.right > 0 || row.saved > 0).sort((a, b) => (b.right + b.saved) - (a.right + a.saved));
  const max = Math.max(1, ...rows.map((row) => row.right + row.saved));
  const note = document.querySelector("#audience-note");
  const totalViews = result.products.reduce((sum, item) => sum + item.shown, 0);
  const active = rows.reduce((maxCount, row) => Math.max(maxCount, row.designs.size), 0);
  note.textContent = rows.length
    ? `Sample size: ${totalViews} recorded exposures across at most ${active} designs in this demo collection. Early signal only, not an estimate of the Hong Kong jewellery market.`
    : "No recorded consumer activity yet. Insights appear after visitors view, like or save designs in Discover.";
  box.replaceChildren(...rows.slice(0, 8).map((row) => {
    const card = document.createElement("article"); card.className = "insight-card";
    const [field] = row.key.split(":");
    const kind = document.createElement("span"); kind.className = "eyebrow"; kind.textContent = { style: "STYLE DIRECTION", metal: "METAL TONE", occasion: "OCCASION" }[field] || field;
    const title = document.createElement("strong"); title.textContent = featureLabel(row.key);
    const bar = document.createElement("div"); bar.className = "insight-bar"; const fill = document.createElement("i"); fill.style.width = `${Math.round((row.right + row.saved) / max * 100)}%`; bar.append(fill);
    const text = document.createElement("small"); text.textContent = `${row.shown} views · ${row.right} likes · ${row.saved} saves · ${row.designs.size} design${row.designs.size === 1 ? "" : "s"}`;
    card.append(kind, title, bar, text); return card;
  }));
}
function renderDemandSignals(result) {
  const box = document.querySelector("#demand-signals"); if (!box || !state || !result) return;
  const medianSaves = median(result.products.map((item) => item.saved));
  box.replaceChildren(...result.products.map((metric) => {
    const product = state.products.find((item) => item.id === metric.id);
    const info = product ? stockLot(product) : null;
    const [statusKey, statusLabel] = info ? [info.status, supplierStatus(info.status, info.status_label)] : (metric.reserved >= metric.case_size ? ["activated", "Minimum reached"] : metric.reserved > 0 ? ["building", "Receiving interest"] : ["stagnant", "No recorded interest"]);
    const card = document.createElement("article"); card.className = `signal-card status-${statusKey}`;
    const head = document.createElement("div"); head.className = "signal-head";
    const title = document.createElement("strong"); title.textContent = product ? `${lotCode(product)} · ${metric.name}` : metric.name;
    head.append(title, statusChip(statusKey, statusLabel));
    const badge = document.createElement("span"); badge.className = metric.overlooked ? "overlooked-badge" : "signal-tag";
    badge.textContent = metric.overlooked ? "Overlooked — higher want rate than expected" : metric.small_sample ? "Early signal, small sample" : "Recorded sample signal";
    const line = document.createElement("p"); line.textContent = insightText(metric, medianSaves);
    card.append(head, badge, line);
    if (product) { const tags = document.createElement("small"); tags.textContent = `${styles[product.styles?.[0]] || "—"} · ${metals[product.metals?.[0]] || "—"} · ${occasions[product.occasions?.[0]] || "—"}`; card.append(tags); }
    if (info) {
      const why = document.createElement("details"); why.className = "why-flagged";
      const summary = document.createElement("summary"); summary.textContent = "Why flagged?";
      const body = document.createElement("p"); body.textContent = info.why_flagged;
      why.append(summary, body); card.append(why);
    }
    return card;
  }));
}
function metricCard(label, value, note, tone = "") {
  const card = document.createElement("article"); card.className = `kpi ${tone}`;
  const tag = document.createElement("span"); tag.className = "kpi-label"; tag.textContent = label;
  const strong = document.createElement("strong"); strong.className = "kpi-value mono"; strong.textContent = value;
  const small = document.createElement("small"); small.textContent = note;
  card.append(tag, strong, small); return card;
}
function renderStock() {
  if (!lastStock || !state) return;
  const totals = lastStock.totals;
  const kpis = document.querySelector("#stock-kpis");
  const interested = lastStock.lots.filter((lot) => lot.views || lot.likes || lot.saves || lot.reserved_units).length;
  const activeLots = totals.lots_total - totals.lots_stagnant;
  const nearMinimum = totals.lots_near_activation + totals.lots_activated;
  if (kpis) kpis.replaceChildren(
    metricCard("Active lots", String(activeLots), `of ${totals.lots_total} sample lots with recorded interest or reservations`, activeLots ? "tone-building" : ""),
    metricCard("Lots receiving buyer interest", String(interested), "At least one view, like, save or reservation", interested ? "tone-building" : ""),
    metricCard("Lots near minimum order", String(nearMinimum), "50% or more of the minimum order reserved", nearMinimum ? "tone-activated" : "tone-stagnant"));
  document.querySelector("#inventory-source").textContent = "DEMO DATA · sample lots and sample prices";
  renderDemandDetected(); renderSupplierReservations();
}
function renderDemandDetected() {
  const box = document.querySelector("#demand-detected"); if (!box || !state || !lastStock) return;
  const lot = lastStock.lots.find((item) => item.id === lastStock.highlighted);
  if (!lot) {
    box.replaceChildren();
    const empty = document.createElement("div"); empty.className = "demand-empty";
    empty.innerHTML = "<strong>No demand signal yet on the sample floor.</strong><p>Open a lot in Browse Lots. A view, like, save or reservation starts the sample. Nothing is flagged until real events are recorded.</p>";
    box.append(empty); return;
  }
  box.replaceChildren();
  const card = document.createElement("article"); card.className = `demand-card status-${lot.status}`; card.dataset.productId = lot.id;
  card.innerHTML = '<div class="demand-photo"><img alt=""><span class="mono lot-code"></span><span class="demand-flag"></span></div><div class="demand-body"><div class="demand-top"><div><span class="eyebrow"></span><h3 class="lot-name"></h3><small class="lot-tags"></small></div><span class="demand-status-slot"></span></div><div class="demand-figures"><div><span>Available stock</span><b class="mono f-stock"></b></div><div><span>Stock age</span><b class="mono f-age"></b></div><div><span>Minimum order</span><b class="mono f-target"></b></div><div><span>Wholesale / unit</span><b class="mono f-price"></b></div><div><span>Units reserved</span><b class="mono f-reserved"></b></div><div><span>Order progress</span><b class="mono f-pct"></b></div></div><div class="case-meter demand-meter"><i></i></div><p class="demand-why"></p><div class="demand-actions"><button type="button" class="button button-dark demand-intel">Open Lot Insights ↗</button><span class="mono muted"></span></div></div>';
  card.querySelector("img").src = lot.image; card.querySelector("img").alt = lot.name;
  card.querySelector(".lot-code").textContent = lot.lot_id;
  card.querySelector(".demand-flag").textContent = lastStock.highlight_kind === "overlooked" ? "OVERLOOKED LOT" : "DEMAND DETECTED";
  card.querySelector(".eyebrow").textContent = lastStock.highlight_kind === "overlooked" ? "LOT WITH HIGHER INTEREST THAN EXPECTED" : "LOT WITH THE STRONGEST RECORDED INTEREST";
  card.querySelector(".lot-name").textContent = lot.name;
  card.querySelector(".lot-tags").textContent = `${categories[lot.category] || lot.category} · ${(lot.styles || []).map((value) => styles[value] || value).join(" / ")} · ${(lot.metals || []).map((value) => metals[value] || value).join(" / ")} · ${(lot.occasions || []).map((value) => occasions[value] || value).join(" / ")}`;
  card.querySelector(".demand-status-slot").replaceChildren(statusChip(lot.status, supplierStatus(lot.status, lot.status_label)));
  card.querySelector(".f-stock").textContent = lot.stock_quantity === null ? "Data required" : `${lot.stock_quantity} units`;
  card.querySelector(".f-age").textContent = lot.stock_age_days === null || lot.stock_age_days === undefined ? "Data required" : `${lot.stock_age_days} days`;
  card.querySelector(".f-target").textContent = `${lot.case_size} units`;
  card.querySelector(".f-price").textContent = `${money(lot.wholesale_price)} (sample)`;
  card.querySelector(".f-reserved").textContent = `${lot.reserved_units} of ${lot.case_size} units · ${lot.shops} retailer${lot.shops === 1 ? "" : "s"}`;
  card.querySelector(".f-pct").textContent = `${lot.pct}%`;
  card.querySelector(".demand-meter i").style.width = `${lot.pct}%`;
  card.querySelector(".demand-meter").classList.toggle("is-activated", lot.status === "activated");
  card.querySelector(".demand-why").textContent = lot.why_flagged;
  card.querySelector(".demand-actions span").textContent = `${lot.views} views · ${lot.likes} likes · ${lot.saves} saves · ${lot.reserved_units} units reserved`;
  card.querySelector(".demand-intel").addEventListener("click", () => {
    insightProductId = lot.id; renderProductInsight();
    document.querySelector("#product-insight").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  box.append(card);
}
function renderSupplierReservations() {
  const box = document.querySelector("#supplier-reservations"); if (!box || !lastStock) return;
  const active = lastStock.lots.filter((lot) => lot.reserved_units > 0);
  if (!active.length) {
    box.replaceChildren();
    const empty = document.createElement("p"); empty.className = "demand-empty"; empty.textContent = "No reservations yet. When a shop reserves units in Browse Lots, the lot total and case progress appear here."; box.append(empty);
  } else {
    const table = document.createElement("table"); table.className = "res-table";
    table.innerHTML = "<thead><tr><th>Lot</th><th>Units reserved</th><th>Retailers</th><th>Order progress</th><th>Status</th><th>Sample reservation value</th></tr></thead><tbody></tbody>";
    active.forEach((lot) => {
      const row = document.createElement("tr"); row.dataset.productId = lot.id;
      row.innerHTML = '<td><span class="mono"></span><b class="lot-name"></b></td><td class="mono r-units"></td><td class="mono r-shops"></td><td><div class="case-bar"><i></i></div><span class="mono r-pct"></span></td><td class="r-status"></td><td class="mono r-value"></td>';
      row.querySelector(".lot-name").textContent = lot.name; row.querySelector(".mono").textContent = lot.lot_id;
      row.querySelector(".r-units").textContent = `${lot.reserved_units} of ${lot.case_size} units`;
      row.querySelector(".r-shops").textContent = String(lot.shops);
      row.querySelector(".case-bar i").style.width = `${lot.pct}%`;
      row.querySelector(".r-pct").textContent = `${lot.pct}%`;
      row.querySelector(".r-status").replaceChildren(statusChip(lot.status, supplierStatus(lot.status, lot.status_label)));
      row.querySelector(".r-value").textContent = `${money(lot.sample_reservation_value)} (sample, not cash received)`;
      table.querySelector("tbody").append(row);
    });
    box.replaceChildren(table);
  }
  const activity = document.querySelector("#reservation-activity"); if (!activity) return;
  const rows = lastStock.reservation_activity || [];
  if (!rows.length) { activity.replaceChildren(); const none = document.createElement("p"); none.className = "catalog-note"; none.textContent = "No reservation events recorded yet."; activity.append(none); return; }
  const list = document.createElement("div"); list.className = "activity-rows";
  rows.forEach((item) => {
    const row = document.createElement("div"); row.className = "activity-row";
    const time = document.createElement("span"); time.className = "mono"; time.textContent = String(item.created || "").replace("T", " ").slice(0, 19);
    const lot = document.createElement("span"); lot.textContent = `${item.lot_id} · ${item.name}`;
    const kind = document.createElement("b"); kind.className = item.type === "cancelled" ? "tone-stagnant" : "tone-activated"; kind.textContent = item.type === "cancelled" ? "Reservation cancelled" : "Units reserved";
    row.append(time, lot, kind); list.append(row);
  });
  activity.replaceChildren(list);
}
async function loadStock() {
  const requestVersion = ++stockRequestVersion;
  try {
    const stock = await api("/api/commerce/stock");
    if (requestVersion !== stockRequestVersion || !state || !stock || !Array.isArray(stock.lots) || !stock.totals) return;
    lastStock = stock;
    renderStock(); renderInventory(); renderBrowseWall(); renderProductInsight(); renderDemandSignals(lastDashboard);
    const period = stock.totals;
    const note = document.querySelector("#signal-period");
    if (note) note.textContent = period.first_event_at
      ? `Sample size: ${period.views} views, ${period.likes} likes, ${period.saves} saves and ${period.reservations_forming} reserved units from recorded demo activity between ${period.first_event_at} and ${period.last_event_at} (UTC). Not market-wide demand.`
      : "No recorded demo activity yet. Sample size is zero; nothing is flagged.";
  } catch (problem) { console.warn("Stock view not loaded:", problem.message); }
}
async function refreshDashboard() {
  const requestVersion = ++dashboardRequestVersion, actionVersion = mutationVersion;
  try {
    const result = await api("/api/commerce/dashboard");
    if (requestVersion !== dashboardRequestVersion || actionVersion !== mutationVersion || pendingWrites) return;
    const totalViews = result.products.reduce((sum, item) => sum + item.shown, 0);
    const totalLikes = result.products.reduce((sum, item) => sum + item.right, 0);
    const totalSaves = result.products.reduce((sum, item) => sum + item.saved, 0);
    const totals = [["Views", totalViews], ["Likes", totalLikes],
      reservationDemoEnabled ? ["Reservations", result.reserved] : ["Saves", totalSaves]];
    document.querySelector("#dashboard-totals").replaceChildren(...totals.map(([label, value]) => {
      const box = document.createElement("div"); box.className = "dashboard-total";
      const strong = document.createElement("strong"); strong.textContent = value;
      const span = document.createElement("span"); span.textContent = label;
      box.append(strong, span); return box;
    }));
    const overlooked = result.products.filter((product) => product.overlooked);
    document.querySelector("#overlooked-summary").textContent = overlooked.length
      ? `${overlooked.length} piece${overlooked.length === 1 ? "" : "s"} the supplier did not expect to sell ${overlooked.length === 1 ? "is" : "are"} in the top 3 by want rate: ${overlooked.map((product) => product.name).join(", ")}. Early signal, not a prediction.`
      : `No overlooked piece yet. A piece needs at least ${result.min_views} views to count.`;
    document.querySelector("#dashboard-rows").replaceChildren(...result.products.map((product) => {
      const row = document.createElement("tr"); row.dataset.productId = product.id;
      const nameCell = document.createElement("td"); nameCell.textContent = product.name + " (sample)";
      if (product.overlooked) {
        const badge = document.createElement("span"); badge.className = "overlooked-badge";
        badge.textContent = "Overlooked — higher want rate than expected"; nameCell.append(badge);
      }
      const wantCell = document.createElement("td");
      wantCell.textContent = product.want_rate === null ? "—" : `${(product.want_rate * 100).toFixed(1)}%`;
      if (product.small_sample) {
        const small = document.createElement("span"); small.className = "small-sample";
        small.textContent = "early signal, small sample"; wantCell.append(small);
      }
      row.append(nameCell);
      [product.shown, product.right, wantCell, product.saved].forEach((value) => {
        if (typeof value === "object") { row.append(value); return; }
        const cell = document.createElement("td"); cell.textContent = value; row.append(cell);
      });
      if (reservationDemoEnabled) {
        const reservedCell = document.createElement("td"); reservedCell.textContent = `${product.reserved} / ${product.case_size}`;
        const bar = document.createElement("span"); bar.className = "case-bar";
        const fill = document.createElement("i"); fill.style.width = `${Math.min(100, product.reserved / product.case_size * 100)}%`;
        bar.append(fill); reservedCell.append(bar); row.append(reservedCell);
        const stageCell = document.createElement("td"); stageCell.textContent = product.stage;
        const priceCell = document.createElement("td"); priceCell.textContent = money(product.current_price);
        row.append(stageCell, priceCell);
      }
      return row;
    }));
    document.querySelector("#dashboard-error").textContent = "";
    lastDashboard = result;
    renderAudience(result); renderDemandSignals(result); renderProductInsight();
    loadStock();
  } catch (problem) {
    if (requestVersion === dashboardRequestVersion && actionVersion === mutationVersion && !pendingWrites)
      document.querySelector("#dashboard-error").textContent = `Sync failed: ${problem.message}`;
    else console.warn("Discarded outdated dashboard error:", problem.message);
  }
}
function exactObject(value, fields) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
}
function validText(value, limit) {
  return typeof value === "string" && value.trim().length > 0 && Array.from(value.trim()).length <= limit;
}
document.querySelector("#start-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (consentUpdateInProgress) return;
  if (!consent.checked) { notify("Read the privacy notice and agree first."); return; }
  consentUpdateInProgress = true; updateConsentControls();
  try {
    applyState(await api("/api/commerce/consent", { accepted: true })); notify("");
    location.hash = "discover";
  } catch (problem) { notify(problem.message); }
  finally { consentUpdateInProgress = false; updateConsentControls(); }
});
consent.addEventListener("change", () => notify(""));
document.querySelector("#privacy-info").addEventListener("click", (event) => {
  const notice = document.querySelector("#privacy-notice");
  notice.hidden = !notice.hidden;
  event.currentTarget.setAttribute("aria-expanded", String(!notice.hidden));
});
document.querySelector("#withdraw-consent").addEventListener("click", async () => {
  if (!state?.consent || consentUpdateInProgress) return;
  consentUpdateInProgress = true; updateConsentControls();
  try {
    const next = await api("/api/commerce/consent", { accepted: false });
    applyState(next); notify("Consent withdrawn. This browser's taste is cleared."); showPage();
  } catch (problem) { notify(`Withdrawal not confirmed: ${problem.message} Try again or refresh to check.`); }
  finally { consentUpdateInProgress = false; updateConsentControls(); }
});
document.querySelectorAll("[data-interest]").forEach((button) => button.addEventListener("click", () => interest(button.dataset.interest)));
document.querySelector("#reserve-product").addEventListener("click", async () => {
  if (!reservationDemoEnabled) { notify("This feature is not open yet."); return; }
  const product = activeProduct(); if (busy || !product) return;
  const wasReserved = product.reserved;
  let units = 1;
  if (!wasReserved) {
    units = Number(document.querySelector("#reserve-quantity")?.value || 1);
    if (!Number.isSafeInteger(units) || units < 1 || units > product.case_size) {
      notify(`Enter a whole number of units from 1 to ${product.case_size}.`); return;
    }
    if (units > Math.max(0, product.case_size - product.quantity)) {
      notify(`Only ${Math.max(0, product.case_size - product.quantity)} units can still join this lot.`); return;
    }
  }
  busy = true; updateProductControls();
  const shown = wasReserved ? null : ensureShown(), task = exposure, generation = aiGeneration;
  try {
    if (!wasReserved && (!await shown || !isCurrentExposure(task))) return;
    const next = await api("/api/commerce/reserve", wasReserved
      ? { product_id: product.id, active: false }
      : { product_id: product.id, active: true, exposure_id: task?.id, quantity: units });
    if (generation !== aiGeneration || !state?.consent || consentUpdateInProgress) return;
    applyState(next);
    const fresh = state.products.find((item) => item.id === product.id);
    const reached = fresh && fresh.quantity >= fresh.case_size;
    document.querySelector("#reservation-feedback").textContent = wasReserved
      ? `${lotCode(product)} · ${product.name}: reservation cancelled. Its units are free for other retailers.`
      : `${lotCode(product)} · ${product.name}: ${unitsText(units)} reserved. ${reached ? "Minimum order reached; supplier approval is the next step." : `${Math.max(0, fresh ? fresh.case_size - fresh.quantity : 0)} more units needed to reach the minimum order.`} A reservation is not a payment. No payment, no confirmed sale, no shipping.`;
  } catch (problem) { notify(problem.message); }
  finally { busy = false; updateProductControls(); }
});
document.querySelector("#inventory-select-all").addEventListener("click", () => {
  const inputs = [...document.querySelectorAll("#inventory-products input")]; const anyChecked = inputs.some((input) => input.checked);
  inputs.forEach((input, index) => {
    input.checked = !anyChecked && index < 9;
    if (input.checked) inventoryUnchecked.delete(input.value); else inventoryUnchecked.add(input.value);
  });
  document.querySelector("#inventory-output").hidden = true; document.querySelector("#inventory-error").textContent = "";
  document.querySelector("#ai-stock-status").textContent = !anyChecked && inputs.length > 9 ? "Select all ticks the first 9 designs, because the model reads up to 9 at one time." : "";
  updateAIViews();
});
document.querySelector("#inventory-products").addEventListener("change", (event) => {
  const input = event.target.closest('input[type="checkbox"]');
  if (input) { if (input.checked) inventoryUnchecked.delete(input.value); else inventoryUnchecked.add(input.value); }
  document.querySelector("#inventory-output").hidden = true; document.querySelector("#inventory-error").textContent = ""; updateAIViews();
});
function aiSnapshot(kind) {
  if (kind === "stock") {
    const ids = [...document.querySelectorAll("#inventory-products input:checked")].map((input) => input.value);
    return { key: JSON.stringify([state.revision, ids]), payload: { ids } };
  }
  return { key: JSON.stringify(state.taste), payload: {} };
}
function aiDescription(kind, analysis) {
  if (kind === "stock") return "Model visual tags · sample terms and themes unchanged\n" + analysis.items.map((item) =>
    `${state.products.find((product) => product.id === item.id)?.name || item.id}\n${styles[item.style]} / ${metals[item.metal]} / ${textures[item.texture]} / ${occasions[item.occasion]}\n${item.summary}`).join("\n\n");
  return `Model taste card · a summary of choices, not a personality test\n${analysis.title}\n${analysis.summary}\n` +
    analysis.evidence.map((item) => `${featureLabel(item.tag)}: ${item.reason}`).join("\n");
}
function learnerText(data) {
  if (!data.decisions) return "No swipes yet. Like, save or skip a few designs first.";
  const lines = [`Trained on ${data.decisions} ${data.decisions === 1 ? "swipe" : "swipes"} in this browser.`];
  if (data.graded >= 3) lines.push(`Called ${data.hits} of ${data.graded} right. Each guess came before the swipe.`);
  else lines.push("Not enough swipes to grade it yet. Keep going.");
  if (data.last) {
    const past = data.last.guess >= 65 ? "expected a like" : data.last.guess <= 35 ? "expected a skip" : "was unsure";
    lines.push(`Last: ${data.last.design} — the model ${past}, and you ${data.last.liked ? "liked" : "skipped"} it.`);
  }
  if (data.weights.length) lines.push(`What it weighs most: ${data.weights.map((item) => `${item.label} ${item.value > 0 ? "+" : ""}${item.value}`).join(", ")}.`);
  lines.push("Starts empty and learns from your swipes. No sales or demand claim.");
  return lines.join("\n");
}
document.querySelector("#learner-run").addEventListener("click", async (event) => {
  const button = event.currentTarget, status = document.querySelector("#learner-status"), output = document.querySelector("#learner-result");
  button.disabled = true; status.textContent = "Reading your swipes.";
  try {
    const response = await fetch("/api/learner", { headers: { Accept: "application/json" } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "The learner did not answer.");
    output.textContent = learnerText(body);
    status.textContent = "Guesses come from a short training run on your own swipes. Demo of the loop, not a trained product model.";
  } catch (problem) {
    output.textContent = ""; status.textContent = problem.message || "The learner did not answer.";
  } finally { button.disabled = false; }
});
function validAIResult(result, kind, snapshot) {
  if (!exactObject(result, ["schema_version", "source", "kind", "analysis"]) ||
      result.schema_version !== 1 || result.source !== "model" || result.kind !== kind) return false;
  const value = result.analysis;
  if (kind === "profile") {
    return exactObject(value, ["title", "summary", "style", "evidence"]) &&
      validText(value.title, 32) && validText(value.summary, 200) && Object.hasOwn(styles, value.style) &&
      (value.style === "unknown" || state.taste.weights[`style:${value.style}`] > 0) &&
      Array.isArray(value.evidence) && value.evidence.length >= 1 && value.evidence.length <= 5 &&
      value.evidence.every((item) => exactObject(item, ["tag", "reason"]) &&
        typeof item.tag === "string" && Object.hasOwn(state.taste.weights, item.tag) && validText(item.reason, 90)) &&
      new Set(value.evidence.map((item) => item.tag)).size === value.evidence.length;
  }
  const key = "items";
  if (!exactObject(value, [key]) || !Array.isArray(value[key]) || value[key].length !== snapshot.payload.ids.length) return false;
  const validItems = value[key].every((item) => {
    if (!exactObject(item, ["id", "style", "metal", "texture", "occasion", "summary"]) ||
        !snapshot.payload.ids.includes(item.id)) return false;
    return Object.hasOwn(styles, item.style) && Object.hasOwn(metals, item.metal) &&
      Object.hasOwn(textures, item.texture) && Object.hasOwn(occasions, item.occasion) && validText(item.summary, 80);
  });
  return validItems && new Set(value[key].map((item) => item.id)).size === value[key].length;
}
function updateAIViews() {
  if (!state) return;
  for (const kind of ["stock", "profile"]) {
    const snapshot = aiSnapshot(kind);
    const cached = aiCache.get(`${kind}:${snapshot.key}`);
    const resultBox = document.querySelector(`#ai-${kind}-result`); if (resultBox) resultBox.textContent = cached ? aiDescription(kind, cached.analysis) : "";
    const statusBox = document.querySelector(`#ai-${kind}-status`);
    if (statusBox && !cached && aiPending.get(kind) !== snapshot.key && [...aiCache.keys()].some((key) => key.startsWith(`${kind}:`))) {
      statusBox.textContent = "Your choice changed. The old result is not used for this analysis; request again if you want.";
    }
  }
}
document.querySelectorAll("[data-ai]").forEach((button) => button.addEventListener("click", async () => {
  const kind = button.dataset.ai, status = document.querySelector(`#ai-${kind}-status`);
  if (!document.querySelector(`[data-ai-consent="${kind}"]`).checked) { status.textContent = "Confirm the data upload notice first."; return; }
  const snapshot = aiSnapshot(kind), cacheKey = `${kind}:${snapshot.key}`;
  const generation = aiGeneration;
  if (kind === "stock" && !snapshot.payload.ids.length) { status.textContent = "Choose at least one sample product first."; return; }
  if (kind === "stock" && snapshot.payload.ids.length > 9) { status.textContent = `The model reads up to 9 designs at one time. You chose ${snapshot.payload.ids.length}. Clear some first.`; return; }
  if (kind === "profile" && !state.taste.signal_count) { status.textContent = "Like, skip or save designs in Browse Lots first."; return; }
  button.disabled = true; aiPending.set(kind, snapshot.key);
  status.textContent = "Analysing. Wait up to 45 seconds. You can keep browsing.";
  try {
    const result = aiCache.get(cacheKey) || await api(`/api/ai/${kind}`, { ...snapshot.payload, consent: true }, 45000);
    if (generation !== aiGeneration || kind !== "stock" && !state?.consent) return;
    if (aiSnapshot(kind).key !== snapshot.key) { status.textContent = "Your choice changed. This result is not used; analyse again with the new filters."; return; }
    if (!validAIResult(result, kind, snapshot)) throw new Error("The model result has an invalid structure. Try again.");
    aiCache.set(cacheKey, result);
    if (kind === "stock") result.analysis.items.forEach((item) => { aiStockTags[item.id] = item; });
    document.querySelector(`#ai-${kind}-result`).textContent = aiDescription(kind, result.analysis);
    status.textContent = "The model result passed the schema check. For reference only. The same data is not requested again.";
  } catch (problem) {
    if (generation === aiGeneration && aiSnapshot(kind).key === snapshot.key)
      status.textContent = `Analysis not finished: ${problem.message} ${kind === "stock" ? "The tag list did not change. Try again." : "Your taste card did not change. Try again."}`;
    else console.warn("Discarded outdated AI error:", problem.message);
  }
  finally { button.disabled = false; aiPending.delete(kind); }
}));
document.querySelector("#generate-drops").addEventListener("click", () => {
  const ids = [...document.querySelectorAll("#inventory-products input:checked")].map((input) => input.value);
  if (!ids.length) { document.querySelector("#inventory-error").textContent = "Choose at least one design."; return; }
  const products = state.products.filter((product) => ids.includes(product.id));
  renderDrops(document.querySelector("#inventory-drops"), products, false);
  const collectionName = (document.querySelector("#collection-name")?.value || "").trim() || "Sample collection";
  document.querySelector("#inventory-json").textContent = JSON.stringify({ schema_version: 1, source: "existing_tags_rule_grouping", collection_name: collectionName, inventory_count: products.length,
    drops: state.themes.map((theme) => ({ id: theme.id, name: theme.name, product_ids: products.filter((product) => product.styles[0] === theme.id).map((product) => product.id) })).filter((drop) => drop.product_ids.length) }, null, 2);
  document.querySelector("#inventory-output").hidden = false;
});
for (const id of ["filter-category", "filter-style", "filter-price", "filter-size"]) {
  document.querySelector(`#${id}`)?.addEventListener("change", renderBrowseWall);
}
document.querySelector("#filter-reset")?.addEventListener("click", () => {
  for (const id of ["filter-category", "filter-style", "filter-price", "filter-size"]) {
    const field = document.querySelector(`#${id}`); if (field) field.value = "all";
  }
  renderBrowseWall();
});
document.querySelector("#refresh-dashboard").addEventListener("click", refreshDashboard);
function showStudioSection(name) {
  const buttons = [...document.querySelectorAll("[data-studio-nav]")];
  const target = buttons.some((item) => item.dataset.studioNav === name) ? name : "overview";
  buttons.forEach((item) => item.classList.toggle("is-active", item.dataset.studioNav === target));
  document.querySelectorAll(".studio-section[data-studio-section]").forEach((section) => { section.hidden = section.dataset.studioSection !== target; });
}
document.querySelectorAll("[data-studio-nav]").forEach((button) => button.addEventListener("click", () => {
  showStudioSection(button.dataset.studioNav);
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
}));
document.querySelectorAll("[data-goto-studio]").forEach((button) => button.addEventListener("click", () => {
  showStudioSection(button.dataset.gotoStudio);
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
}));
document.querySelector("#gemid-matches")?.addEventListener("click", () => { location.hash = "discover"; });
document.querySelector("#gemid-share")?.addEventListener("click", async () => {
  const text = `My GEMDROP identity: ${document.querySelector("#gemid-title").textContent} — ${document.querySelector("#gemid-subtitle").textContent} (${gemIdentityCode()})`;
  try {
    if (navigator.share) { await navigator.share({ title: "My GEM ID · GEMDROP", text }); notify("Share is open."); }
    else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); notify("GEM ID text copied."); }
    else notify("Share is not available in this browser. Take a screenshot of your GEM ID card.");
  } catch (problem) {
    notify(problem.name === "AbortError" ? "Share cancelled." : `Share is not available: ${problem.message}`);
  }
});
document.querySelector("#upload-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget, status = document.querySelector("#upload-status");
  const button = form.querySelector('button[type="submit"]');
  const data = new FormData(form);
  const passcode = String(data.get("passcode") || "").trim(); data.delete("passcode");
  button.disabled = true; status.textContent = "Tagging the photo with the model. Wait up to 35 seconds.";
  try {
    const response = await fetch("/api/supplier/upload", { method: "POST", body: data,
      headers: passcode ? { "X-Supplier-Passcode": passcode } : {} });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : `Upload failed (HTTP ${response.status}).`);
    const product = result.product;
    const aiNote = result.intelligence?.visual_description ? ` Structured product intelligence saved: ${result.intelligence.visual_description}` : " The photo call did not return structured product intelligence.";
    status.textContent = `“${product.name}” is added to inventory lots. AI-generated image tags and detected style: ${styles[product.styles[0]]} · ${metals[product.metals[0]]} · ${occasions[product.occasions[0]]}.${aiNote}`;
    form.reset();
    applyState(await api("/api/commerce/state"));
    await refreshDashboard();
    await loadSupplierIntelligence();
  } catch (problem) {
    status.textContent = `Upload not finished: ${problem.message}`;
  } finally { button.disabled = false; }
});
document.querySelector("#reset-demo").addEventListener("click", async (event) => {
  const button = event.currentTarget; button.disabled = true;
  try {
    applyState(await api("/api/commerce/reset", { confirm: true })); exposure = null; lastStock = null; lastIntelligence = null;
    await refreshDashboard(); await loadSupplierIntelligence(); await loadRetailerClusters(); notify("Demo data is reset.");
  } catch (problem) { notify(`Reset failed: ${problem.message}`); }
  finally { button.disabled = false; }
});
let lastIntelligence = null;
let ownRequestsCache = [];

function child(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function listBlock(className, items) {
  const list = child("ul", className);
  (items || []).forEach((item) => list.append(child("li", null, item)));
  return list;
}

function clusterCompatibilityLabel(value) {
  return ({ similar: "Similar product", related: "Related product", potential_alternative: "Potential alternative", compatible: "Compatible supply", incompatible: "Incompatible — not a substitute", not_suitable: "Not suitable" })[value] || "Not assessed";
}

function productProgressLabel(product) {
  const units = product.confirmed_units ?? 0;
  const moq = product.moq ?? 0;
  const left = Math.max(0, moq - units);
  return units >= moq && moq ? `Minimum order reached: ${units} of ${moq} units reserved` : `${units} of ${moq} units reserved · ${left} more unit${left === 1 ? "" : "s"} needed`;
}

function renderClusterCard(cluster, retailerMode) {
  const card = child("article", "cluster-card");
  const head = child("div", "cluster-head");
  const titleWrap = child("div");
  titleWrap.append(child("span", "eyebrow", "DEMAND CLUSTER"));
  titleWrap.append(child("h3", null, cluster.name));
  head.append(titleWrap, statusChip(cluster.confidence === "high" ? "activated" : cluster.confidence === "low" ? "new" : "building", `AI confidence: ${cluster.confidence}`));
  card.append(head);
  const chars = child("div", "tag-row");
  (cluster.characteristics || []).forEach((item) => chars.append(child("span", "tag-chip", item)));
  card.append(chars);
  const summary = cluster.signal_summary || {};
  const stats = child("div", "cluster-stats");
  [["Retailers", cluster.retailer_count], ["Views", summary.views || 0], ["Likes", summary.likes || 0],
   ["Saves", summary.saves || 0], ["Reservations", `${summary.reservations || 0} retailer${summary.reservations === 1 ? "" : "s"}`],
   ["Units reserved", summary.reserved_units || 0], ["Explicit requests", summary.unmet_requests || 0]].forEach(([label, value]) => {
    const stat = child("div", "cluster-stat");
    stat.append(child("strong", "mono", value), child("span", null, label));
    stats.append(stat);
  });
  card.append(stats);
  card.append(child("small", "cluster-suppliers", `Suppliers: ${(cluster.suppliers || []).join(", ") || "—"} · Signal types stay separate; views, likes and saves are not orders.`));
  const productList = child("div", "cluster-products");
  (cluster.products || []).forEach((product) => {
    const box = child("article", "cluster-product");
    box.dataset.productId = product.id;
    const image = child("img"); image.src = product.image; image.alt = product.name; image.loading = "lazy";
    const body = child("div", "cluster-product-body");
    const top = child("div", "cluster-product-top");
    top.append(child("span", "mono lot-code", product.lot_id), child("strong", null, product.name));
    body.append(top);
    body.append(child("small", "muted", `${product.supplier_name} · ${categories[product.category] || product.category} · ${money(product.price)} per unit (sample)`));
    body.append(child("small", "mono", `Available stock: ${product.available_quantity === null || product.available_quantity === undefined ? "Data required" : `${product.available_quantity} units`} · Minimum order: ${product.moq} units`));
    const progress = child("div", "cluster-progress");
    const pct = product.moq ? Math.min(100, Math.round(100 * (product.confirmed_units || 0) / product.moq)) : 0;
    const bar = child("div", "case-bar"); const fill = child("i"); fill.style.width = `${pct}%`; bar.append(fill);
    progress.append(bar, child("small", "mono", productProgressLabel(product)));
    body.append(progress);
    const relation = product.relationship;
    const relationshipLine = child("p", "cluster-relationship", relation
      ? `${clusterCompatibilityLabel(relation.relationship)} · similarity ${Math.round((relation.similarity_score || 0) * 100)}% (model estimate). ${relation.explanation}`
      : "No product relationship estimate stored for this pair yet. Treat it as related supply until the model assesses it.");
    body.append(relationshipLine);
    if (retailerMode) {
      const incompatible = relation && relation.relationship === "incompatible";
      const actions = child("div", "cluster-approval");
      if (product.my_approval) {
        actions.append(statusChip(product.my_approval.decision === "approved" ? "activated" : "new", product.my_approval.decision === "approved" ? "You approved this alternative" : "You rejected this alternative"));
        const remove = child("button", "text-button", "Remove my choice");
        remove.type = "button";
        remove.addEventListener("click", () => approveAlternative(product.id, "clear", null));
        actions.append(remove);
      }
      if (incompatible) {
        actions.append(child("small", "muted", "Not a substitute. This product cannot replace the requested design."));
      } else {
        ["approved", "rejected"].forEach((decision) => {
          const button = child("button", decision === "approved" ? "button button-dark" : "text-button", decision === "approved" ? "Approve alternative" : "Reject alternative");
          button.type = "button";
          button.addEventListener("click", () => approveAlternative(product.id, decision, ownRequestsCache[0]?.id ?? null));
          actions.append(button);
        });
      }
      body.append(actions);
    } else if (product.approved_retailers || product.rejected_retailers) {
      body.append(child("small", "mono muted", `Retailer alternative approvals: ${product.approved_retailers || 0} approved · ${product.rejected_retailers || 0} rejected`));
    }
    box.append(image, body);
    productList.append(box);
  });
  card.append(productList);
  if ((cluster.requests || []).length) {
    const requestBox = child("div", "cluster-requests");
    requestBox.append(child("span", "eyebrow", "EXPLICIT UNMET REQUESTS"));
    cluster.requests.forEach((request) => {
      requestBox.append(child("p", null, `${request.requested_category} · ${(request.requested_attributes || []).join(", ") || "no attributes given"}${request.target_price ? ` · target ${money(request.target_price)}` : ""}${request.desired_quantity ? ` · ${request.desired_quantity} units` : ""} — ${request.description}`));
    });
    card.append(requestBox);
  }
  if ((cluster.evidence || []).length) {
    const evidence = child("details", "cluster-evidence");
    evidence.open = true;
    evidence.append(child("summary", null, "Supporting evidence (backend verified)"));
    evidence.append(listBlock("evidence-list", cluster.evidence));
    card.append(evidence);
  }
  if ((cluster.limitations || []).length) {
    const limits = child("details", "cluster-evidence");
    limits.append(child("summary", null, "Limitations and uncertainty"));
    limits.append(listBlock("evidence-list", cluster.limitations));
    card.append(limits);
  }
  return card;
}

function renderSupplierIntelligence() {
  if (!lastIntelligence) return;
  const overview = lastIntelligence.market_overview || {};
  const overviewBox = document.querySelector("#market-overview");
  if (overviewBox) overviewBox.replaceChildren(
    metricCard("Active demand clusters", String(overview.active_clusters ?? 0), "Verified clusters from the latest demand analysis"),
    metricCard("Retailers contributing signals", String(overview.contributing_retailers ?? 0), "Unique sample retailers with a view, like, save, reservation or request"),
    metricCard("Explicit product requests", String(overview.explicit_requests ?? 0), "Recorded unmet design requests, not orders"),
    metricCard("Confirmed reservations", String(overview.confirmed_reservations ?? 0), `${overview.reserved_units ?? 0} units reserved · reservations are not payments`),
    metricCard("Products approaching MOQ", String(overview.products_approaching_moq ?? 0), "50% or more of the minimum order reserved"));
  const clustersBox = document.querySelector("#demand-clusters");
  if (clustersBox) {
    clustersBox.replaceChildren(...(lastIntelligence.clusters || []).map((cluster) => renderClusterCard(cluster, false)));
    const empty = document.querySelector("#demand-clusters-empty");
    if (empty) empty.hidden = (lastIntelligence.clusters || []).length > 0;
  }
  const relationBox = document.querySelector("#relationship-list");
  if (relationBox) {
    const rows = lastIntelligence.relationships || [];
    if (!rows.length) relationBox.replaceChildren(child("p", "catalog-note", "No product relationship analysis stored yet."));
    else relationBox.replaceChildren(...rows.map((row) => {
      const item = child("p", "relationship-row");
      item.textContent = `${row.product_a_name} ↔ ${row.product_b_name}: ${clusterCompatibilityLabel(row.relationship)} · similarity ${Math.round((row.similarity_score || 0) * 100)}% · ${row.confidence} confidence. ${row.explanation}`;
      return item;
    }));
  }
  const opportunityBox = document.querySelector("#supply-opportunities");
  const opportunities = lastIntelligence.opportunities || [];
  if (opportunityBox) {
    opportunityBox.replaceChildren(...opportunities.map((item) => renderOpportunityCard(item)));
    const empty = document.querySelector("#supply-opportunities-empty");
    if (empty) empty.hidden = opportunities.length > 0;
  }
  renderSupplierInsights(lastIntelligence.insights);
}

function renderOpportunityCard(item) {
  const card = child("article", `opportunity-card ${item.recommended ? "" : "is-excluded"}`.trim());
  card.dataset.productId = item.product_id;
  const image = child("img"); image.src = item.image; image.alt = item.name; image.loading = "lazy";
  const body = child("div", "opportunity-body");
  const head = child("div", "cluster-product-top");
  head.append(child("span", "mono lot-code", item.lot_id), child("strong", null, item.name));
  const badge = statusChip(item.recommended ? "activated" : "new", clusterCompatibilityLabel(item.compatibility));
  head.append(badge);
  body.append(head);
  body.append(child("small", "muted", `${item.supplier_name} · Cluster: ${item.cluster_name} · ${item.confidence} confidence`));
  body.append(child("p", "cluster-relationship", item.explanation));
  const figures = child("div", "opportunity-figures");
  [["Available stock", item.available_quantity === null || item.available_quantity === undefined ? "Data required" : `${item.available_quantity} units`],
   ["Minimum order", `${item.moq} units`], ["Confirmed reservations", `${item.confirmed_quantity} units`],
   ["Remaining to MOQ", `${item.remaining_quantity} units`], ["Interested retailers", item.interested_retailers],
   ["Approved alternatives", item.approved_retailers]].forEach(([label, value]) => {
    const figure = child("div"); figure.append(child("span", null, label), child("b", "mono", value)); figures.append(figure);
  });
  body.append(figures);
  body.append(child("p", "catalog-note", item.demand_summary));
  const statusLine = child("div", "opportunity-actions");
  const statusLabel = ({ open: "Open opportunity", reservations_started: "Reservations started", approaching_moq: "Approaching MOQ", minimum_reached: "Minimum order reached", not_a_substitute: "Not a substitute" })[item.opportunity_status] || item.opportunity_status;
  statusLine.append(statusChip(item.opportunity_status === "minimum_reached" ? "activated" : "building", statusLabel));
  if (item.opportunity_status !== "not_a_substitute") {
    const reviewed = item.supplier_response === "reviewed";
    const button = child("button", "text-button", reviewed ? "Reopen opportunity" : "Mark opportunity reviewed");
    button.type = "button";
    button.addEventListener("click", () => respondToOpportunity(item.id, reviewed ? "open" : "reviewed"));
    statusLine.append(button);
  }
  body.append(statusLine);
  card.append(image, body);
  return card;
}

function renderSupplierInsights(insights) {
  const box = document.querySelector("#supplier-insights"); if (!box) return;
  if (!insights) {
    box.replaceChildren(child("p", "catalog-note", "No supplier insight yet. Run step 4 after analysing clusters and supply opportunities."));
    return;
  }
  box.replaceChildren();
  box.append(child("span", "eyebrow", "AI-GENERATED SUPPLIER INSIGHT · EVIDENCE CHECKED"));
  box.append(child("h3", null, insights.headline));
  box.append(child("p", "insight-text", insights.insight));
  if ((insights.supporting_evidence || []).length) {
    box.append(child("span", "eyebrow", "VERIFIED SUPPORTING EVIDENCE"));
    box.append(listBlock("evidence-list", insights.supporting_evidence));
  }
  if ((insights.opportunities || []).length) box.append(child("p", "insight-action", `Opportunities: ${insights.opportunities.join(" · ")}`));
  if ((insights.limitations || []).length) box.append(child("p", "catalog-note", `Limitations: ${insights.limitations.join(" ")}`));
  box.append(child("p", "insight-action", `Recommended next action: ${insights.recommended_next_action}`));
}

async function loadSupplierIntelligence() {
  try {
    const data = await api("/api/commerce/supplier-intelligence");
    if (!data || !data.market_overview) return;
    lastIntelligence = data;
    renderSupplierIntelligence();
  } catch (problem) {
    const status = document.querySelector("#intel-status");
    if (status) status.textContent = `Market intelligence not loaded: ${problem.message}`;
  }
}

async function runIntelligence(endpoint, label) {
  const status = document.querySelector("#intel-status");
  const refresh = Boolean(document.querySelector("#intel-refresh")?.checked);
  if (status) status.textContent = `${label}. This can take up to a minute. No numbers change until the output passes validation.`;
  try {
    const result = await api(endpoint, { refresh }, 65000);
    if (status) status.textContent = result.cached
      ? `${label}: returned the cached valid analysis because the underlying records did not change. Tick refresh to call the model again.`
      : `${label}: model output passed validation and is saved. ${result.note || ""}`;
    await loadSupplierIntelligence();
    if (endpoint !== "/api/ai/product-relationships") await loadRetailerClusters();
  } catch (problem) {
    if (status) status.textContent = `${label} not finished: ${problem.message}`;
  }
}

async function respondToOpportunity(identifier, action) {
  try {
    await api("/api/commerce/supply-opportunities/respond", { opportunity_id: identifier, action });
    notify(action === "reviewed" ? "Opportunity marked reviewed." : "Opportunity reopened.");
    await loadSupplierIntelligence();
  } catch (problem) { notify(problem.message); }
}

function renderRetailerClusters(data) {
  const box = document.querySelector("#retailer-clusters"); if (!box) return;
  const clusters = data?.clusters || [];
  ownRequestsCache = data?.own_requests || ownRequestsCache;
  box.replaceChildren(...clusters.map((cluster) => renderClusterCard(cluster, true)));
  const empty = document.querySelector("#retailer-cluster-empty");
  if (empty) empty.hidden = clusters.length > 0;
  const requestBox = document.querySelector("#my-requests");
  if (requestBox) {
    const requests = ownRequestsCache || [];
    if (!requests.length) requestBox.replaceChildren(child("p", "catalog-note", "No product requests from this browser yet."));
    else requestBox.replaceChildren(...requests.map((request) => child("p", "request-row", `Request #${request.id} · ${request.requested_category} · ${(request.requested_attributes || []).join(", ") || "no attributes"}${request.target_price ? ` · target ${money(request.target_price)}` : ""}${request.desired_quantity ? ` · ${request.desired_quantity} units` : ""} — ${request.description}`)));
  }
}

async function loadRetailerClusters() {
  try {
    const data = await api("/api/commerce/demand-clusters");
    renderRetailerClusters(data);
  } catch (problem) { console.warn("Demand clusters not loaded:", problem.message); }
}

async function approveAlternative(productId, decision, requestId) {
  try {
    const result = await api("/api/commerce/alternatives/approve", { product_id: productId, decision, request_id: requestId });
    renderRetailerClusters(result);
    notify(decision === "clear" ? "Alternative choice removed. Your reservation stays on the product you selected." : decision === "approved" ? "Alternative approved. Your reservation stays on the product you selected." : "Alternative rejected. Your reservation stays on the product you selected.");
    if (currentPage === "inventory") await loadSupplierIntelligence();
  } catch (problem) { notify(problem.message); }
}

for (const [identifier, endpoint, label] of [
  ["analyse-relationships", "/api/ai/product-relationships", "Product relationship analysis"],
  ["analyse-clusters", "/api/ai/demand-clusters/analyse", "Demand cluster analysis"],
  ["analyse-opportunities", "/api/ai/supply-opportunities/analyse", "Supply opportunity analysis"],
  ["analyse-insights", "/api/ai/supplier-insights", "Supplier insight generation"],
]) {
  document.querySelector(`#${identifier}`)?.addEventListener("click", () => runIntelligence(endpoint, label));
}

document.querySelector("#load-demo-scenario")?.addEventListener("click", async (event) => {
  const button = event.currentTarget, status = document.querySelector("#intel-status");
  button.disabled = true;
  if (status) status.textContent = "Loading five sample retailers, sample activity and one unmet request.";
  try {
    const result = await api("/api/commerce/demo/scenario", { confirm: true });
    applyState(result.catalogue); exposure = null; lastStock = null; lastIntelligence = null;
    await refreshDashboard(); await loadSupplierIntelligence(); await loadRetailerClusters();
    notify("Demo scenario loaded: 3 sample suppliers, 13 sample lots, 5 sample retailers. DEMO DATA.");
    if (status) status.textContent = "Demo scenario loaded. Run steps 1 to 4 to analyse the market.";
  } catch (problem) {
    if (status) status.textContent = `Demo scenario not loaded: ${problem.message}`;
  } finally { button.disabled = false; }
});

document.querySelector("#request-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget, status = document.querySelector("#request-status");
  const data = new FormData(form);
  const payload = {
    requested_category: String(data.get("requested_category") || "earrings"),
    requested_attributes: String(data.get("requested_attributes") || "").split(",").map((item) => item.trim()).filter(Boolean),
    description: String(data.get("description") || "").trim(),
  };
  const price = String(data.get("target_price") || "").trim();
  const quantity = String(data.get("desired_quantity") || "").trim();
  if (price) payload.target_price = Number(price);
  if (quantity) payload.desired_quantity = Number(quantity);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true; status.textContent = "Sending your request.";
  try {
    await api("/api/commerce/demand-requests", payload);
    form.reset(); status.textContent = "Request recorded as explicit unmet demand. It is not a reservation or an order.";
    await loadRetailerClusters();
    notify("Product request recorded. It joins the demand analysis as explicit unmet demand.");
  } catch (problem) { status.textContent = `Request not sent: ${problem.message}`; }
  finally { button.disabled = false; }
});

window.addEventListener("hashchange", () => showPage());
setInterval(async () => {
  if (!state || pollBusy || pendingWrites || consentUpdateInProgress || document.hidden) return;
  pollBusy = true; const actionVersion = mutationVersion;
  try {
    const next = await api("/api/commerce/state");
    if (actionVersion !== mutationVersion || pendingWrites || consentUpdateInProgress) return;
    applyState(next); if (currentPage === "inventory") await refreshDashboard();
  }
  catch (problem) {
    if (actionVersion === mutationVersion && !pendingWrites && !consentUpdateInProgress)
      notify(`Could not refresh the catalogue: ${problem.message}; what you see may be out of date.`);
    else console.warn("Discarded outdated catalogue error:", problem.message);
  }
  finally { pollBusy = false; }
}, 1500);
async function initialize() {
  updateConsentControls();
  try {
    applyState(await api("/api/commerce/state"));
    renderInventory();
    updateConsentControls(); notify(""); showPage();
  } catch (problem) { notify(`Could not load the catalogue: ${problem.message} Refresh the page later.`); }
}
initialize();
