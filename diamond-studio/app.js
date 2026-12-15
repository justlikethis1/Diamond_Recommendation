const pages = ["home", "choice", "discover", "moodboard", "find", "recommendations", "terminal", "gemid", "inventory", "photos", "preferences", "lifestyle", "results"];
const consent = document.querySelector("#privacy-consent");
const reservationDemoEnabled = document.body.dataset.reservations === "visible";
const styles = { minimal: "Minimal", romantic: "Romantic", bold: "Bold", unknown: "Any style" };
const categories = { ring: "Ring", necklace: "Necklace", earrings: "Earrings", bracelet: "Bracelet", unknown: "Any type" };
const occasions = { daily: "Everyday", special: "Milestone", social: "Party", unknown: "Any occasion" };
const metals = { gold: "Warm gold", rose: "Rose gold", silver: "Silver", unknown: "Any metal colour" };
const textures = { smooth: "Smooth", organic: "Organic curves", geometric: "Geometric lines", unknown: "Not enough clues" };
let state = null;
let mode = null;
let selected = [];
let index = 0;
let recommendationEntry = "discover";
let reportReady = false;
let profile = null;
let analysis = null;
let revision = 0;
let busy = false;
let exposure = null;
let pollBusy = false;
let consentUpdateInProgress = false;
let pendingWrites = 0;
let mutationVersion = 0;
let dashboardRequestVersion = 0;
let dropTimer = null;
let dropTimerKey = null;
let aiGeneration = 0;
let currentPage = "home";
let findContext = null;
let lastDashboard = null;
let insightProductId = null;
const pinnedMoodboard = new Set();
const aiCache = new Map();
const aiPending = new Map();
const photos = {};
const deckIndex = { preferences: 0, lifestyle: 0 };

function notify(message) { document.querySelector("#system-notice").textContent = message; }
function exposureId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID().replaceAll("-", "");
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function money(value) { return `HK$${Number(value).toLocaleString("en-US", { maximumFractionDigits: 0 })}`; }
function displayPrice(product) { return reservationDemoEnabled ? product.current_price : product.price; }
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
function features(product) {
  return [...product.styles.map((value) => `style:${value}`), ...(product.metals || []).map((value) => `metal:${value}`),
    `texture:${product.texture || "unknown"}`, ...product.occasions.map((value) => `occasion:${value}`)];
}
function featureLabel(key) {
  const [field, value] = key.split(":");
  return ({ style: styles, metal: metals, texture: textures, occasion: occasions })[field]?.[value] || value;
}
const identityTitles = {
  minimal: ["THE QUIET MINIMALIST", "Light lines · Clear points · Everyday ease"],
  romantic: ["THE SOFT ROMANTIC", "Soft shapes · Fine detail · Warm tones"],
  bold: ["THE MODERN SCULPTOR", "Organic forms · Mixed tones · Statement silhouettes"]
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
function positiveEntries() {
  return Object.entries(state.taste.weights).filter(([, weight]) => weight > 0).sort((a, b) => b[1] - a[1]);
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
  const entries = positiveEntries();
  renderPalette("moodboard-palette", entries);
  const items = moodboardProducts().sort((a, b) => Number(pinnedMoodboard.has(b.id)) - Number(pinnedMoodboard.has(a.id)));
  document.querySelector("#moodboard-empty").hidden = items.length > 0;
  const liked = new Set(state.moodboard?.liked || []), saved = new Set(state.moodboard?.saved || []);
  grid.replaceChildren(...items.map((product) => {
    const tile = document.createElement("article"); tile.className = "moodboard-tile"; tile.dataset.productId = product.id;
    const image = document.createElement("img"); image.src = product.image; image.alt = product.name;
    const body = document.createElement("div"); body.className = "moodboard-tile-body";
    const name = document.createElement("strong"); name.textContent = product.name;
    const tags = document.createElement("small"); tags.textContent = `${styles[product.styles?.[0]] || "—"} · ${metals[product.metals?.[0]] || "—"} · ${occasions[product.occasions?.[0]] || "—"}`;
    const badges = document.createElement("span"); badges.className = "moodboard-badges";
    [saved.has(product.id) ? "Saved" : "", liked.has(product.id) ? "Liked" : "", product.reserved ? "Reserved" : ""].filter(Boolean).forEach((label) => {
      const badge = document.createElement("i"); badge.textContent = label; badges.append(badge);
    });
    const actions = document.createElement("div"); actions.className = "moodboard-actions";
    const pin = document.createElement("button"); pin.type = "button"; pin.className = "text-button";
    pin.textContent = pinnedMoodboard.has(product.id) ? "Unpin" : "Pin";
    pin.addEventListener("click", () => { if (pinnedMoodboard.has(product.id)) pinnedMoodboard.delete(product.id); else pinnedMoodboard.add(product.id); renderMoodboard(); });
    actions.append(pin);
    if (product.reserved) {
      const cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "text-button"; cancel.textContent = "Cancel reservation";
      cancel.addEventListener("click", async () => {
        try { applyState(await api("/api/commerce/reserve", { product_id: product.id, active: false })); notify("Reservation cancelled."); }
        catch (problem) { notify(problem.message); }
      });
      actions.append(cancel);
    }
    body.append(name, tags, badges, actions); tile.append(image, body); return tile;
  }));
}
function renderGemId() {
  const entries = Object.entries(state.taste.weights).filter(([, weight]) => weight > 0).sort((a, b) => b[1] - a[1]);
  document.querySelector("#gemid-summary").textContent = entries.length
    ? `${state.taste.signal_count} taste signal${state.taste.signal_count === 1 ? "" : "s"}. You pick more often: ${entries.slice(0, 6).map(([key]) => featureLabel(key)).join(", ")}. Style is not one thing.`
    : state.taste.signal_count
      ? `${state.taste.signal_count} taste signal${state.taste.signal_count === 1 ? "" : "s"} recorded, but no clear positive taste yet. Keep liking or saving other designs.`
      : "No taste signals yet. Like or save designs in the Capsule Lab. This card updates with each choice.";
  document.querySelector("#gemid-tags").replaceChildren(...entries.map(([key, weight]) => {
    const item = document.createElement("span"); item.textContent = `${featureLabel(key)} · ${weight}`; return item;
  }));
  const reserved = reservationDemoEnabled ? state.products.filter((product) => product.reserved) : [];
  document.querySelector("#my-reservations").replaceChildren(...reserved.map((product) => {
    const tile = document.createElement("a"); tile.className = "reservation-tile"; tile.href = invitationUrl(product);
    const image = document.createElement("img"); image.src = product.image; image.alt = product.name;
    const title = document.createElement("strong"); title.textContent = product.name;
    const info = document.createElement("span"); info.textContent = `${product.quantity} / ${product.case_size} · ${money(product.current_price)} for now · View again ↗`;
    tile.append(image, title, info); return tile;
  }));
  if (!reserved.length) document.querySelector("#my-reservations").textContent = "No demo reservations yet. Find a design you like, reserve it for free and invite friends.";
  const codeBox = document.querySelector("#gemid-code"); if (codeBox) codeBox.textContent = gemIdentityCode();
  const styleEntry = entries.find(([key]) => key.startsWith("style:"));
  const styleKey = styleEntry ? styleEntry[0].split(":")[1] : null;
  const identity = identityTitles[styleKey];
  document.querySelector("#gemid-title").textContent = identity ? identity[0] : state.taste.signal_count ? "A STYLE IN PROGRESS" : "YOUR GEM ID IS FORMING";
  const subtitle = entries.length ? entries.slice(0, 3).map(([key]) => featureLabel(key)).join(" · ") : "Like or save a few designs to reveal your visual direction.";
  document.querySelector("#gemid-subtitle").textContent = identity ? `${identity[1]} · ${subtitle}` : subtitle;
  renderPalette("gemid-palette", entries);
  const refs = moodboardProducts().slice(0, 4);
  const refBox = document.querySelector("#gemid-refs");
  refBox.replaceChildren(...refs.map((product) => { const image = document.createElement("img"); image.src = product.image; image.alt = product.name; return image; }));
  if (!refs.length) refBox.textContent = "Your liked and saved designs appear here.";
  updateAIViews();
}
function invitationUrl(product) {
  const url = new URL("/", location.origin);
  url.searchParams.set("item", product.id); url.hash = "home"; return url.href;
}
function invitedProduct() { return reservationDemoEnabled ? state?.products.find((product) => product.id === new URL(location.href).searchParams.get("item")) : null; }
function openInvitation(product) {
  setMode("discover"); recommendationEntry = "discover"; reportReady = true;
  renderSelection([{ ...product, reasons: ["The same design from a friend", "Reserve the same SKU together"] }]);
  document.querySelector("#recommendation-title").textContent = product.name;
  document.querySelector("#recommendation-summary").textContent = "Your friend's invite is here. Free reservation. The capsule activates at the case size; no payment, no shipping.";
  location.hash = "recommendations";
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
    card.querySelector(".eyebrow").textContent = `${theme.subtitle} / ${members.length} designs`;
    card.querySelector("h2").textContent = theme.name;
    card.querySelector("p").textContent = theme.copy;
    card.querySelector("small").textContent = `Rule grouping · fixed sample tags · ${theme.audience}`;
    card.querySelector(".drop-card-bottom span").textContent = reservationDemoEnabled
      ? `${members.reduce((sum, product) => sum + product.quantity, 0)} reservations` : `${members.length} designs`;
    if (interactive) {
      const button = document.createElement("button"); button.className = "text-button"; button.type = "button"; button.dataset.drop = theme.id; button.textContent = "View capsule ↗";
      button.addEventListener("click", () => {
        cancelAnalysis(); profile = null; recommendationEntry = "discover"; reportReady = true;
        renderSelection(members.map((product) => ({ ...product, reasons: [`Part of ${theme.name}`, `Main style: ${styles[theme.id]}`] })));
        document.querySelector("#recommendation-title").textContent = `${theme.name} · ${theme.subtitle}`;
        document.querySelector("#recommendation-summary").textContent = theme.copy;
        location.hash = "recommendations";
      });
      card.querySelector(".drop-card-bottom").append(button);
    }
    return card;
  }));
}
function renderInventory() {
  document.querySelector("#inventory-count").textContent = `Current stock / ${state.products.length} items`;
  document.querySelector("#inventory-products").replaceChildren(...state.products.map((product) => {
    const item = document.createElement("label"); item.className = "inventory-item";
    item.innerHTML = '<input type="checkbox" checked><img><span></span><small></small>';
    item.querySelector("input").value = product.id;
    item.querySelector("img").src = product.image; item.querySelector("img").alt = product.name;
    item.querySelector("span").textContent = product.name;
    item.querySelector("small").textContent = `${styles[product.styles[0]]} · fixed tags · ${sourceLabel(product)}`;
    item.addEventListener("click", () => { insightProductId = product.id; renderProductInsight(); });
    return item;
  }));
  document.querySelector("#inventory-source").textContent = "Fixed sample data · counts start at zero";
}
function applyState(next) {
  if (!next || !Array.isArray(next.products) || !Array.isArray(next.themes) || !next.taste ||
      !next.taste.weights || typeof next.taste.weights !== "object" || Array.isArray(next.taste.weights) ||
      !Number.isSafeInteger(next.taste.signal_count) || next.taste.signal_count < 0 ||
      typeof next.consent !== "boolean" || !Number.isSafeInteger(next.revision) || next.revision < 1) throw new Error("The catalogue response is not valid.");
  if (state && next.revision < state.revision) { console.warn("Discarded outdated catalogue response."); return; }
  const changed = state && state.revision !== next.revision;
  const revoked = state?.consent && !next.consent;
  const keepDeck = reportReady && ["recommendations", "terminal"].includes(currentPage) && !revoked;
  if (!state || state.consent !== next.consent) consent.checked = next.consent;
  state = next;
  updateConsentControls();
  if (changed || revoked) {
    aiCache.clear(); aiGeneration += 1;
    for (const kind of ["stock", "profile", "match"]) document.querySelector(`#ai-${kind}-status`).textContent = "";
    if (!keepDeck) { reportReady = false; profile = null; selected = []; findContext = null; }
    exposure = null; cancelAnalysis(); revision += 1;
    if (revoked) clearPhotoUploads();
    if (changed) {
      document.querySelector("#inventory-output").hidden = true;
      renderInventory(); renderDrops(document.querySelector("#discover-drops"), next.products, true);
    }
    if (revoked && !["home", "inventory"].includes(currentPage)) location.hash = "home";
    else if (keepDeck) {
      selected = selected.map((item) => {
        const fresh = next.products.find((product) => product.id === item.id);
        return fresh ? { ...fresh, reasons: item.reasons } : item;
      });
      document.querySelectorAll("#products article").forEach((card) => {
        const product = selected.find((item) => item.id === card.dataset.productId);
        if (product) card.querySelector(".product-bottom strong").textContent = money(product.price);
      });
    }
    else if (["recommendations", "terminal", "results"].includes(currentPage)) location.hash = mode === "find" ? "find" : "discover";
  }
  if (!changed) {
    document.querySelectorAll("#discover-drops [data-drop-id]").forEach((card) => {
      const count = next.products.filter((product) => product.styles[0] === card.dataset.dropId).reduce((sum, product) => sum + product.quantity, 0);
      card.querySelector(".drop-card-bottom span").textContent = reservationDemoEnabled       ? `${count} reservations`
        : `${next.products.filter((product) => product.styles[0] === card.dataset.dropId).length} designs`;
    });
  }
  const invited = invitedProduct(), notice = document.querySelector("#invite-notice");
  const hasInvitation = reservationDemoEnabled && new URL(location.href).searchParams.has("item");
  notice.hidden = !hasInvitation;
  if (hasInvitation) notice.textContent = invited
    ? `A friend invited you to reserve “${invited.name}”: ${invited.quantity} / ${invited.case_size} now, ${money(invited.current_price)} for now. Agree below to see it.`
    : "The design in this invite does not exist. Check the link. You can still browse the other samples.";
  document.querySelector("#start-button").innerHTML = invited ? "See the invite <span>↗</span>" : "Start Discovering <span>↗</span>";
  renderGemId(); renderMoodboard(); updateProductControls();
}
function updateConsentControls() {
  consent.disabled = !state || consentUpdateInProgress;
  document.querySelector("#start-button").disabled = !state || consentUpdateInProgress;
  const withdraw = document.querySelector("#withdraw-consent");
  withdraw.hidden = !state?.consent;
  withdraw.disabled = consentUpdateInProgress;
}
function setMode(nextMode) {
  findContext = null;
  mode = nextMode; profile = null; reportReady = false; selected = []; exposure = null; cancelAnalysis(); revision += 1;
  deckIndex.preferences = 0; deckIndex.lifestyle = 0;
}
function showPage() {
  if (!state) return;
  if (!location.hash || location.hash === "#") { location.replace(location.pathname.replace(/\/+$/, "").endsWith("/supplier") ? "#inventory" : "#home"); return; }
  let page = location.hash.slice(1);
  // The photo step is out of the demo path. Old links go back to the current view.
  if (page === "photos") { location.replace(state.consent ? (mode === "find" ? "#find" : mode === "discover" ? "#discover" : "#choice") : "#inventory"); return; }
  if (["market", "fair", "dip"].includes(page)) { location.replace(mode === "find" && reportReady ? "#terminal" : "#choice"); return; }
  if (page === "insights") { location.replace("#results"); return; }
  if (!pages.includes(page)) { location.replace("#home"); return; }
  if (!["home", "inventory"].includes(page) && !state.consent) {
    notify(page === "discover" ? "Tick the consent box on the home page, then press Start Discovering." : "Tick the consent box on the home page first to open this page.");
    location.replace("#home");
    return;
  }
  if (!["home", "inventory", "choice", "moodboard", "gemid"].includes(page) && !mode) { location.replace("#choice"); return; }
  if (["find", "discover"].includes(page) && page !== mode) setMode(page);
  if (page === "results" && !profile) { location.replace("#lifestyle"); return; }
  if (["recommendations", "terminal"].includes(page) && !reportReady) { location.replace(profile ? "#results" : mode === "find" ? "#find" : "#discover"); return; }
  if (page === "recommendations" && mode === "find") { location.replace("#terminal"); return; }
  if (page === "terminal" && mode !== "find") { location.replace("#recommendations"); return; }
  if (currentPage !== page) exposure = null;
  if (page === "photos") findContext = null;
  currentPage = page;
  hideDeckEnd();
  document.querySelectorAll("[data-page]").forEach((section) => { section.hidden = section.dataset.page !== page; });
  document.body.dataset.mode = ["home", "choice", "inventory"].includes(page) ? "" : mode;
  document.querySelector("#switch-mode").hidden = !mode || ["home", "choice", "inventory"].includes(page);
  document.querySelector("#gemid-back").href = mode === "find" ? "#find" : "#discover";
  document.querySelector("#photos-back").href = mode === "find" ? "#find" : "#discover";
  document.querySelector("#recommendations-back").href = recommendationEntry === "results" ? "#results" : "#discover";
  document.querySelector("#terminal-back").href = recommendationEntry === "results" ? "#results" : "#find";
  document.querySelector("#results-next").href = mode === "find" ? "#terminal" : "#recommendations";
  const display = document.querySelector("#product-display");
  display.hidden = !["recommendations", "terminal"].includes(page);
  document.querySelector(mode === "find" ? "#terminal-product-slot" : "#recommendation-product-slot").append(display);
  updateDeck("preferences"); updateDeck("lifestyle"); updateProductControls(); updateAnalysisStatus(); updateAIViews();
  if (page === "inventory") refreshDashboard();
  const heading = document.querySelector(`[data-page="${page}"] h1`);
  if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  window.scrollTo(0, 0);
      document.title = `${{     home: "Discover jewellery that feels like you", choice: "Choose intent", discover: "Discover", moodboard: "Moodboard", find: "Find",     inventory: "Supplier Studio", gemid: "GEM ID", terminal: "Matched designs", recommendations: "Designs for you", photos: "Optional photos", preferences: "Jewellery taste", lifestyle: "Your life", results: "Match report" }[page]} | GEMDROP`;
}
const exposureObserver = new IntersectionObserver((entries) => {
  if (entries.some((entry) => entry.isIntersecting && entry.target.dataset.stackPosition === "0")) ensureShown();
}, { threshold: 0.25 });
function activeProduct() { return state?.products.find((product) => product.id === selected[index]?.id); }
async function ensureShown() {
  const product = activeProduct();
  if (!product || !["recommendations", "terminal"].includes(currentPage)) return false;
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
    ["recommendations", "terminal"].includes(currentPage) && state?.consent && !consentUpdateInProgress;
}
function showDeckEnd() {
  const panel = document.querySelector("#deck-end");
  if (!panel || mode !== "discover" || currentPage !== "recommendations") return;
  panel.hidden = false;
  document.querySelector("#deck-end-browse").focus({ preventScroll: true });
}
function hideDeckEnd() {
  const panel = document.querySelector("#deck-end");
  if (panel && !panel.hidden) panel.hidden = true;
}
function updateProductControls() {
  const cards = [...document.querySelectorAll("#products article")];
  cards.forEach((card, position) => {
    const stack = (position - index + cards.length) % cards.length;
    card.dataset.stackPosition = stack; card.hidden = mode !== "discover" && stack !== 0;
    card.setAttribute("aria-hidden", stack === 0 ? "false" : "true");
  });
  document.querySelector("#product-status").textContent = `${cards.length ? index + 1 : 0} / ${cards.length}`;
  document.querySelector("#product-prev").disabled = busy || !cards.length || index === 0;
  document.querySelector("#product-next").disabled = busy || !cards.length || index === cards.length - 1;
  const product = activeProduct();
  document.querySelectorAll("[data-interest]").forEach((button) => {
    button.disabled = busy || !product || !state?.consent ||
      (button.dataset.interest === "saved" ? exposure?.saved === true : Boolean(exposure?.decision));
  });
  const reserve = document.querySelector("#reserve-product");
  reserve.disabled = !reservationDemoEnabled || busy || !product || (product.expired && !product.reserved);
  reserve.textContent = product?.reserved ? "Cancel reservation" : "Like and Reserve";
  document.querySelector("#invite-friends").disabled = !reservationDemoEnabled || !product || busy;
  document.querySelector("#reservation-progress").textContent = product
    ? `${product.quantity} / ${product.case_size} reservations · ${product.quantity >= product.case_size ? "Threshold met" : "Threshold not met"} · ${sourceLabel(product)}` : "No design to reserve";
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
      ? `Current Stage: ${tiers[tiers.length - 1]?.label || "Full lot cleared"} · all ${product.case_size} reserved`
      : `Current Stage: ${next.label} · ${needed} reservation${needed === 1 ? "" : "s"} needed`;
    const barLabel = document.createElement("span"); barLabel.className = "capsule-bar-label";
    barLabel.textContent = "Reservations to activate batch";
    const track = document.createElement("div"); track.className = "capsule-bar";
    const fill = document.createElement("i");
    fill.style.width = `${Math.min(100, next ? product.quantity / next.quantity * 100 : 100)}%`;
    track.append(fill);
    const ladder = document.createElement("span"); ladder.className = "capsule-ladder";
    ladder.textContent = tiers.map((tier) => `${tier.label} at ${tier.quantity}`).join(" · ");
    stage.append(title, barLabel, track, ladder);
    tiersBox.replaceChildren(stage);
  }
  // No countdown and no deadline clock in the demo path.
  const deadlineLine = document.querySelector("#supplier-deadline");
  deadlineLine.textContent = ""; deadlineLine.hidden = true;
  const windowBox = document.querySelector("#drop-window");
  windowBox.hidden = true; windowBox.textContent = "";
  if (product) {
    const card = cards[index]; card.querySelector(".product-bottom strong").textContent = money(product.price);
    document.querySelector("#catalog-source").textContent = reservationDemoEnabled
      ? `${sourceLabel(product)}. The capsule price is a demo sample; a reservation is free and is not a paid order. No payment, no locked price, no shipping.`
      : "Images are licensed stock. Products and HKD prices are demo samples. They do not show a real sale or the real material.";
  }
  exposureObserver.disconnect();
  if (cards[index] && ["recommendations", "terminal"].includes(currentPage)) exposureObserver.observe(cards[index]);
}
function renderSelection(items) {
  selected = items; index = 0; exposure = null;
  document.querySelector("#product-empty").hidden = items.length > 0;
  document.querySelector("#product-empty").textContent = "No design in stock fits these filters. Go back and change the budget or type. We do not show over-budget designs.";
  document.querySelector("#reservation-feedback").textContent = "Free reservations can be cancelled; one per anonymous browser per design. Interest signals and reservations are recorded separately.";
  document.querySelector("#products").replaceChildren(...items.map((product) => {
    const card = document.createElement("article"); card.dataset.productId = product.id; card.dataset.category = product.category; card.dataset.price = product.price;
    card.innerHTML = '<div class="product-image" role="img"><span class="product-badge"></span><span class="swipe-stamp stamp-like">LIKE</span><span class="swipe-stamp stamp-pass">SKIP</span></div><div class="product-info"><span class="product-type"></span><h3></h3><span class="product-grouped"></span><div class="product-description"><span class="product-detail-label">Design look</span><p class="design-description"></p><span class="product-detail-label">Styling direction</span><p class="design-audience"></p><span class="product-reason"></span></div><div class="product-bottom"><strong></strong><span>Capsule price</span></div></div>';
    card.querySelector(".product-image").style.backgroundImage = `url("${product.image}")`; card.querySelector(".product-image").setAttribute("aria-label", product.name);
    card.querySelector(".product-badge").textContent = "CAPSULE";
    card.querySelector(".product-type").textContent = product.english; card.querySelector("h3").textContent = product.name;
    card.querySelector(".product-grouped").textContent = `AI Grouped by: ${styles[product.styles?.[0]] || "Any style"} · ${metals[product.metals?.[0]] || "Any metal"} · ${occasions[product.occasions?.[0]] || "Any occasion"}`;
    card.querySelector(".design-description").textContent = product.description; card.querySelector(".design-audience").textContent = product.audience;
    card.querySelector(".product-reason").textContent = `Match reason: ${product.reasons.join(", ")}`;
    card.querySelector(".product-bottom strong").textContent = money(product.price);
    card.querySelector(".product-bottom span").textContent = "Capsule price";
    return card;
  }));
  updateProductControls();
}
function updateSelectionReasons(items) {
  selected = items;
  document.querySelectorAll("#products article").forEach((card) => {
    const product = items.find((item) => item.id === card.dataset.productId);
    if (product) card.querySelector(".product-reason").textContent = `Match reason: ${product.reasons.join(", ")}`;
  });
}
function moveProduct(direction, dragX = 0) {
  const next = Math.max(0, Math.min(selected.length - 1, index + direction));
  if (next === index) return;
  const old = document.querySelector('#products article[data-stack-position="0"]');
  index = next; exposure = null; updateProductControls();
  const card = document.querySelector('#products article[data-stack-position="0"]');
  if (mode === "discover" && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    card.animate([{ transform: `translateX(${dragX || direction * 24}px) scale(.97)`, opacity: .6 }, { transform: "none", opacity: 1 }], { duration: 300, easing: "ease-out" });
  }
  if (old) { old.style.removeProperty("--drag-x"); old.style.removeProperty("--drag-rotation"); old.classList.remove("is-dragging", "is-liking", "is-passing"); }
}
async function interest(kind, advance = true, dragX = 0) {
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
    if (advance && activeProduct()?.id === product.id && exposure === task) {
      const lastCard = index === selected.length - 1;
      moveProduct(1, dragX);
      if (lastCard) showDeckEnd();
    }
  } catch (problem) {
    if (isCurrentExposure(task)) notify(problem.message);
    else console.warn("Discarded interest error after leaving the card:", problem.message);
  }
  finally { busy = false; updateProductControls(); }
}
function rank(answers, vision = null) {
  const style = answers.style !== "unknown" ? answers.style : answers.outfit || "unknown";
  const budgetLimit = { low: 150, mid: 300, high: 500 }[answers.budget];
  return state.products.filter((product) => (answers.category === "unknown" || product.category === answers.category) &&
    (answers.maxBudget === undefined || product.price <= answers.maxBudget) &&
    (budgetLimit === undefined || product.price <= budgetLimit))
    .map((product, order) => {
      let score = 0; const reasons = [];
      if (answers.category !== "unknown") reasons.push(`Chosen type: ${categories[answers.category]}`);
      if (answers.maxBudget !== undefined || answers.budget && answers.budget !== "unknown") reasons.push("Sample price fits the budget");
      if (product.styles.includes(style) && style !== "unknown") { score += 3; reasons.push(`Matches ${styles[style]} taste`); }
      if (product.occasions.includes(answers.occasion) && answers.occasion !== "unknown") { score += 2; reasons.push(`Fits ${occasions[answers.occasion]}`); }
      if (product.metals.includes(answers.metal) && answers.metal !== "unknown") { score += 4; reasons.push(`Matches ${metals[answers.metal]}`); }
      const productFeatures = features(product);
      const preferences = productFeatures.filter((key) => state.taste.weights[key] > 0);
      score += productFeatures.reduce((sum, key) => sum + Math.max(-1, Math.min(1, state.taste.weights[key] || 0)), 0) / productFeatures.length / 4;
      if (preferences.length) reasons.push(`You often pick ${preferences.slice(0, 3).map(featureLabel).join(", ")}`);
      if (vision) {
        if (vision.style !== "unknown" && product.styles.includes(vision.style)) { score += 1 / 12; reasons.push("Matches the confirmed photo style clue"); }
        if (vision.design_scale !== "unknown" && product.scales.includes(vision.design_scale)) { score += 1 / 12; reasons.push("Matches the confirmed styling scale"); }
        if (vision.ring_shape !== "unknown" && product.shapes?.includes(vision.ring_shape)) { score += 1 / 12; reasons.push("Matches the confirmed ring outline clue"); }
      }
      if (!reasons.length) reasons.push("Free browse of current stock");
      return { ...product, score, order, reasons };
    }).sort((a, b) => b.score - a.score || a.order - b.order);
}
function parseFind() {
  const answers = { ...Object.fromEntries(new FormData(document.querySelector("#find-form"))), metal: "unknown", outfit: "unknown" };
  const query = document.querySelector("#find-query").value.trim().replace(/HK\s*\$|HKD|港币|港元/gi, "$");
  if (/人民币|欧元|英镑|日元|[¥￥€£₹]|(?<!美)元|\b(?:cny|rmb|eur|gbp|jpy)\b/i.test(query)) throw new Error("Stock prices are in HKD only. We do not convert other currencies.");
  const budgetQuery = query.replace(/\d{1,3}(?:,\d{3})+(?!\d)/g, (number) => number.replaceAll(",", ""));
  const matches = [...budgetQuery.matchAll(/(?:预算|上限|budget)\s*[:：]?\s*(?:USD\s*|\$\s*)?([+-]?\d+(?:\.\d+)?)(?![a-z+-]|\d|[.,]\d|\s*[万千])/gi),
    ...budgetQuery.matchAll(/(?:\$|\bUSD)\s*([+-]?\d+(?:\.\d+)?)(?![a-z+-]|\d|[.,]\d|\s*[万千])/gi),
    ...budgetQuery.matchAll(/(?<![\d.,a-z+-])([+-]?\d+(?:\.\d+)?)(?![a-z+-]|\d|[.,]\d)\s*(?:美元|\bUSD\b|\$)/gi)];
  const budgets = new Set(matches.map((match) => Number(match[1])));
  if (budgets.size > 1) throw new Error("More than one budget found. Keep one cap.");
  if (!budgets.size && /预算|上限|budget|\$|美元|\busd|hkd/i.test(query)) throw new Error("Cannot read the budget. Use “budget 300” or the fields below.");
  answers.maxBudget = budgets.size ? [...budgets][0] : Number(answers.maxBudget);
  if (!Number.isSafeInteger(answers.maxBudget) || answers.maxBudget < 1 || answers.maxBudget > 1000000) throw new Error("Budget must be a whole number from 1 to 1,000,000 HKD.");
  for (const [field, patterns] of [
    ["category", [["ring", /戒指|钻戒|\brings?\b/i], ["necklace", /项链|吊坠|necklace/i], ["earrings", /耳饰|耳环|耳钉|earrings?/i], ["bracelet", /手链|手镯|bracelets?/i]]],
    ["style", [["minimal", /简约|极简|minimal/i], ["romantic", /浪漫|温柔|romantic/i], ["bold", /个性|醒目|\bbold\b/i]]],
    ["occasion", [["special", /生日|纪念|求婚|婚礼|birthday|anniversary/i], ["daily", /日常|通勤|daily/i], ["social", /聚会|出游|party/i]]]
  ]) {
    const found = patterns.filter(([, expression]) => expression.test(query));
    if (found.length > 1) throw new Error(`More than one ${{ category: "type", style: "style", occasion: "occasion" }[field]} found. Keep one or use the fields.`);
    if (found.length) answers[field] = found[0][0];
  }
  return answers;
}
function renderDropWindow(product) {
  const box = document.querySelector("#drop-window");
  if (!box) return;
  const info = product?.drop_window;
  const stop = () => { if (dropTimer) clearInterval(dropTimer); dropTimer = null; dropTimerKey = null; };
  const deadline = document.querySelector("#supplier-deadline");
  if (!info) { stop(); box.hidden = true; box.textContent = ""; if (deadline && !product?.deadline) deadline.hidden = false; return; }
  box.hidden = false;
  // One countdown only. The empty supplier-deadline line would read as a contradiction.
  if (deadline) deadline.hidden = true;
  const paint = () => {
    const left = new Date(info.closes_at).getTime() - Date.now();
    if (!(left > 0)) {
      stop();
      box.textContent = "This timed drop has closed. The price goes back to the normal tier.";
      return;
    }
    const hours = Math.floor(left / 3600000), minutes = Math.floor(left / 60000) % 60, seconds = Math.floor(left / 1000) % 60;
    const clock = hours ? `${hours} h ${String(minutes).padStart(2, "0")} m` : `${minutes} m ${String(seconds).padStart(2, "0")} s`;
    box.textContent = `Timed drop: ${money(info.price)} when ${info.tier_quantity} or more people reserve. Closes in ${clock}. After that the price goes back up.`;
  };
  paint();
  const key = `${product.id}|${info.closes_at}`;
  if (dropTimerKey !== key) {
    if (dropTimer) clearInterval(dropTimer);
    dropTimerKey = key; dropTimer = setInterval(paint, 1000);
  }
}
function renderDropTiming(products) {
  const body = document.querySelector("#drop-timing-rows");
  if (!body) return;
  body.replaceChildren(...products.map((item) => {
    const row = document.createElement("tr");
    const name = document.createElement("td"); name.textContent = item.name;
    const signal = document.createElement("td"); const badge = document.createElement("span");
    badge.className = `drop-signal ${item.decision}`;
    badge.textContent = item.decision === "drop" ? "Drop now" : item.decision === "full" ? "Case full" : "Wait";
    signal.append(badge);
    const why = document.createElement("td"); why.textContent = item.reason;
    const windowCell = document.createElement("td");
    if (item.window) {
      const note = document.createElement("span"); note.className = "drop-window-note";
      const hours = Math.max(1, Math.ceil((new Date(item.window.closes_at).getTime() - Date.now()) / 3600000));
      note.textContent = `${money(item.window.price)} · ${hours} h left${item.window.manual ? " · opened by hand" : " · rule said drop"}`;
      const close = document.createElement("button"); close.type = "button"; close.className = "text-button";
      close.textContent = "Close now";
      close.addEventListener("click", () => changeDropWindow(item.id, "close", close));
      windowCell.append(note, close);
    } else {
      const open = document.createElement("button"); open.type = "button"; open.className = "text-button";
      open.textContent = item.can_open ? "Open 24 h drop" : "No lower tier";
      open.disabled = !item.can_open;
      open.addEventListener("click", () => changeDropWindow(item.id, "open", open));
      windowCell.append(open);
    }
    row.append(name, signal, why, windowCell); return row;
  }));
}
async function changeDropWindow(productId, action, button) {
  const note = document.querySelector("#drop-timing-error");
  button.disabled = true; note.textContent = "";
  try {
    const result = await api("/api/commerce/drops", { product_id: productId, action });
    renderDropTiming(result.products);
    if (currentPage === "inventory") refreshDashboard();
    notify(action === "open"
      ? "The timed drop is open. Customers see the lower price and a real countdown."
      : "The timed drop is closed. The price is back to the normal tier.");
  } catch (problem) { note.textContent = problem.message; }
  finally { button.disabled = false; }
}
async function refreshDropTiming() {
  const body = document.querySelector("#drop-timing-rows"), note = document.querySelector("#drop-timing-error");
  if (!body) return;
  try {
    const result = await api("/api/commerce/drops");
    renderDropTiming(result.products);
    note.textContent = "";
  } catch (problem) { note.textContent = problem.message; }
}
const tagLabels = { style: styles, metal: metals, occasion: occasions };
function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
function insightText(metric, medianSaves) {
  if (!metric || !metric.shown) return "No recorded exposures yet. Open a design in the consumer experience to start the sample.";
  const base = `${metric.shown} exposure${metric.shown === 1 ? "" : "s"}, ${metric.right} like${metric.right === 1 ? "" : "s"}, ${metric.saved} save${metric.saved === 1 ? "" : "s"}, ${metric.reserved} reservation${metric.reserved === 1 ? "" : "s"}.`;
  if (metric.shown < 8) return `${base} Early signal, small sample: fewer than 8 exposures.`;
  if (metric.saved > medianSaves) return `${base} This design has received more saves than the median product in the same sample collection.`;
  if (metric.want_rate !== null && metric.want_rate >= 0.5) return `${base} Half or more of the views became likes in this sample.`;
  return `${base} Interest is in line with the rest of the sample collection.`;
}
function renderProductInsight() {
  const box = document.querySelector("#product-insight"); if (!box || !state) return;
  const product = state.products.find((item) => item.id === insightProductId) || state.products[0];
  if (!product) return;
  const metric = lastDashboard?.products.find((item) => item.id === product.id);
  const medianSaves = median((lastDashboard?.products || []).map((item) => item.saved));
  box.replaceChildren();
  const image = document.createElement("img"); image.src = product.image; image.alt = product.name; image.className = "insight-image";
  const eyebrow = document.createElement("span"); eyebrow.className = "eyebrow"; eyebrow.textContent = "PRODUCT DEMAND INSIGHT";
  const title = document.createElement("h2"); title.textContent = product.name;
  const attrs = document.createElement("p"); attrs.className = "insight-attrs"; attrs.textContent = `${categories[product.category] || product.category} · ${styles[product.styles?.[0]] || "—"} · ${metals[product.metals?.[0]] || "—"} · ${occasions[product.occasions?.[0]] || "—"} · ${textures[product.texture] || "—"}`;
  const price = document.createElement("p"); price.className = "catalog-note"; price.textContent = `Sample price ${money(product.price)} · case size ${product.case_size} · stage ${metric?.stage || "Threshold not met"}`;
  const list = document.createElement("dl"); list.className = "insight-metrics";
  [["Exposures", metric ? metric.shown : "—"], ["Likes", metric ? metric.right : "—"], ["Saves", metric ? metric.saved : "—"],
    ["Want rate", metric?.want_rate == null ? "—" : `${(metric.want_rate * 100).toFixed(1)}%`], ["Reservations", metric ? `${metric.reserved} / ${metric.case_size}` : "—"]].forEach(([label, value]) => {
    const wrap = document.createElement("div"); const dt = document.createElement("dt"); dt.textContent = label; const dd = document.createElement("dd"); dd.textContent = value; wrap.append(dt, dd); list.append(wrap);
  });
  const reading = document.createElement("p"); reading.className = "insight-reading"; reading.textContent = insightText(metric, medianSaves);
  box.append(image, eyebrow, title, attrs, price, list, reading);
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
  const box = document.querySelector("#demand-signals"); if (!box || !state) return;
  const medianSaves = median(result.products.map((item) => item.saved));
  box.replaceChildren(...result.products.map((metric) => {
    const product = state.products.find((item) => item.id === metric.id);
    const card = document.createElement("article"); card.className = "signal-card";
    const title = document.createElement("strong"); title.textContent = metric.name;
    const badge = document.createElement("span"); badge.className = metric.overlooked ? "overlooked-badge" : "signal-tag";
    badge.textContent = metric.overlooked ? "Overlooked — higher want rate than expected" : metric.small_sample ? "Early signal, small sample" : "Sample signal";
    const line = document.createElement("p"); line.textContent = insightText(metric, medianSaves);
    card.append(title, badge, line);
    if (product) { const tags = document.createElement("small"); tags.textContent = `${styles[product.styles?.[0]] || "—"} · ${metals[product.metals?.[0]] || "—"} · ${occasions[product.occasions?.[0]] || "—"}`; card.append(tags); }
    return card;
  }));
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
  } catch (problem) {
    if (requestVersion === dashboardRequestVersion && actionVersion === mutationVersion && !pendingWrites)
      document.querySelector("#dashboard-error").textContent = `Sync failed: ${problem.message}`;
    else console.warn("Discarded outdated dashboard error:", problem.message);
  }
}
const questions = {
  preferences: [
    ["category", "Which jewellery type?", categories], ["style", "Which style do you like?", styles],
    ["metal", "Which metal colour?", metals], ["budget", "Highest budget?", { low: "HK$150", mid: "HK$300", high: "HK$500", unknown: "No limit" }]
  ],
  lifestyle: [
    ["energy", "On a day off, you prefer?", { quiet: "Time alone", social: "Time with friends", unknown: "Not sure" }],
    ["pace", "A new plan comes up?", { planned: "Plan ahead", spontaneous: "Go with it", unknown: "Depends" }],
    ["occasion", "Which occasion is it for?", occasions], ["outfit", "Your everyday outfit is closer to?", styles]
  ]
};
for (const page of Object.keys(questions)) {
  const section = document.querySelector(`[data-page="${page}"]`);
  section.querySelector(".question-card").replaceChildren(...questions[page].map(([name, title, options]) => {
    const fieldset = document.createElement("fieldset"); const legend = document.createElement("legend"); legend.textContent = title; fieldset.append(legend);
    const choices = document.createElement("div"); choices.className = "choices";
    for (const [value, label] of Object.entries(options)) {
      const option = document.createElement("label"); const input = document.createElement("input"); input.type = "radio"; input.name = name; input.value = value; input.checked = value === "unknown";
      const span = document.createElement("span"); span.textContent = label; option.append(input, span); choices.append(option);
    }
    fieldset.append(choices); return fieldset;
  }));
  section.querySelectorAll("[data-deck-action]").forEach((button) => button.addEventListener("click", () => {
    deckIndex[page] = Math.max(0, Math.min(3, deckIndex[page] + (button.dataset.deckAction === "next" ? 1 : -1))); updateDeck(page);
  }));
  section.querySelector(".question-card").addEventListener("change", () => { if (mode === "discover") { deckIndex[page] = Math.min(3, deckIndex[page] + 1); updateDeck(page); } });
}
function updateDeck(page) {
  const section = document.querySelector(`[data-page="${page}"]`);
  section.querySelectorAll("fieldset").forEach((fieldset, position) => { fieldset.hidden = position !== deckIndex[page]; });
  section.querySelector("[data-deck-status]").textContent = `${deckIndex[page] + 1} / 4`;
  section.querySelector('[data-deck-action="previous"]').disabled = deckIndex[page] === 0;
  section.querySelector('[data-deck-action="next"]').disabled = deckIndex[page] === 3;
  section.querySelector(".deck-finish").hidden = deckIndex[page] !== 3;
}
function cancelAnalysis() {
  if (analysis?.status === "pending") analysis.controller.abort();
  document.querySelector("#photo-confirm").checked = false;
  document.querySelector("#photo-choice").hidden = true;
  analysis = null; updateAnalysisStatus();
}
function showPhotoChoice(vision) {
  const labels = [];
  if (vision.style !== "unknown") labels.push(`Style: ${styles[vision.style]}`);
  if (vision.design_scale !== "unknown") labels.push(`Styling scale: ${{ delicate: "light", balanced: "medium", statement: "bold" }[vision.design_scale]}`);
  if (vision.ring_shape !== "unknown") labels.push(`Ring outline: ${{ round: "round", elongated: "long", geometric: "geometric" }[vision.ring_shape]}`);
  document.querySelector("#photo-confirm").checked = false;
  document.querySelector("#photo-choice").hidden = !labels.length;
  document.querySelector("#photo-clues").textContent = labels.join(" · ");
}
function exactObject(value, fields) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
}
function validText(value, limit) {
  return typeof value === "string" && value.trim().length > 0 && Array.from(value.trim()).length <= limit;
}
function validPhotoResult(result, kinds) {
  return exactObject(result, ["schema_version", "observations", "style", "design_scale", "ring_shape", "suggestion"]) && result.schema_version === 1 &&
    Object.keys(styles).includes(result.style) && ["delicate", "balanced", "statement", "unknown"].includes(result.design_scale) &&
    ["round", "elongated", "geometric", "unknown"].includes(result.ring_shape) && validText(result.suggestion, 60) &&
    exactObject(result.observations, ["hand", "face", "body"]) && (kinds.includes("hand") || result.ring_shape === "unknown") &&
    (kinds.includes("face") || kinds.includes("body") || result.style === "unknown") &&
    ["hand", "face", "body"].every((kind) => kinds.includes(kind) ? validText(result.observations[kind], 60) : result.observations[kind] === null);
}
function updateAnalysisStatus() {
  if (analysis?.status !== "pending") {
    const link = document.querySelector("#results-next");
    link.removeAttribute("aria-disabled"); link.textContent = "See matched designs →";
  }
  document.querySelector("#questionnaire-only").hidden = !analysis || analysis.status === "ready";
  document.querySelectorAll(".photo-analysis-status").forEach((box) => {
    box.hidden = !analysis; if (!analysis) return;
    box.dataset.analysisState = analysis.status;
    const elapsed = Date.now() - analysis.started;
    const message = analysis.status === "error" ? `Photo analysis failed: ${analysis.error}` : analysis.status === "ready" ? "Photo analysis and schema check are done." :
      elapsed >= 25000 ? "Photo analysis is slower than expected; still waiting, up to about 45 seconds. You can read the report." : elapsed >= 10000 ? "The model is working on the photos. You can keep answering." : "Photos are analysed in the background. You can keep answering or read the report.";
    if (box.querySelector("span").textContent !== message) box.querySelector("span").textContent = message;
    box.querySelector("button").hidden = analysis.status !== "error";
  });
}
function startAnalysis(retry = false) {
  const kinds = Object.keys(photos); if (!kinds.length) return null;
  if (!state?.consent || consentUpdateInProgress) {
    notify(consentUpdateInProgress ? "Consent is updating. Start the photo analysis in a moment." : "Confirm the data notice first.");
    return null;
  }
  if (analysis && !(retry && analysis.status === "error")) return analysis;
  const task = { controller: new AbortController(), started: Date.now(), status: "pending", result: null, error: null, promise: null, timedOut: false };
  analysis = task; updateAnalysisStatus();
  const timer = setTimeout(() => { task.timedOut = true; task.controller.abort(); }, 45000);
  task.promise = (async () => {
    try {
      const body = new FormData(); kinds.forEach((kind) => body.append(kind, photos[kind].file)); body.append("consent", "yes");
      const response = await fetch("/api/analyze-photos", { method: "POST", body, signal: task.controller.signal });
      if (!response.headers.get("Content-Type")?.includes("application/json")) throw new Error(`The server did not return JSON (HTTP ${response.status}).`);
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : "Photo analysis failed. Try again.");
      if (!validPhotoResult(result, kinds)) throw new Error("Photo analysis returned an invalid format. Try again.");
      task.status = "ready"; task.result = result;
    } catch (problem) {
      task.status = "error"; task.error = task.timedOut ? "Waited over 45 seconds and stopped. Retry, or clear photos and use answers only." : problem.name === "AbortError" ? "Analysis cancelled." : problem.message || "Network error. Try again.";
    } finally { clearTimeout(timer); if (analysis === task) updateAnalysisStatus(); }
    return task;
  })();
  return task;
}
function renderProfile(answers, vision) {
  const style = answers.style !== "unknown" ? answers.style : answers.outfit;
  const budget = answers.budget === "unknown" ? "No limit" : { low: "≤ HK$150", mid: "≤ HK$300", high: "≤ HK$500" }[answers.budget];
  if (mode === "find") document.querySelector("#find-summary").textContent =
    `Brief: ${categories[answers.category]} · budget ${budget} (sample price) · ${styles[style]} · ${occasions[answers.occasion]}.`;
  document.querySelector("#profile-title").textContent = style === "unknown" ? "Still exploring freely" : `${styles[style]} taste`;
  document.querySelector("#profile-description").textContent = `You chose ${categories[answers.category]}. You prefer ${styles[style]} style and ${metals[answers.metal]}. These are your answers, not a claim about your personality.`;
  document.querySelector("#profile-rhythm").textContent = `${answers.energy === "quiet" ? "You chose time alone." : answers.energy === "social" ? "You chose time with friends." : "Your pace can stay open."} ${answers.pace === "planned" ? "You tend to plan ahead." : answers.pace === "spontaneous" ? "You tend to go with the moment." : "You plan as the day needs."} `;
  document.querySelector("#profile-inspiration").textContent = `Occasions: ${occasions[answers.occasion]}. Delicate designs move easily; bolder designs lead a look. The choice stays yours.`;
  const rows = [["Occasion", occasions[answers.occasion]], ["Budget cap", budget]];
  for (const kind of ["hand", "face", "body"]) rows.push([{ hand: "Hand", face: "Face", body: "Full body" }[kind], vision?.observations[kind] || (photos[kind] ? !analysis ? "Answers only, photo clues not used" : analysis.status === "error" ? "Analysis failed. Retry or use answers only" : "Analysing, please wait" : "Not uploaded")]);
  rows.push(["Style check", !vision ? "No photo style clue yet" : vision.style === "unknown" || style === "unknown" ? "Not enough clues to judge" : vision.style === style ? "Answers and visible style agree" : "They differ; answers lead the style match"]);
  rows.push(["Styling idea", vision?.suggestion || "Photos are a reference only. No photo clues are used until analysis is done"]);
  document.querySelector("#profile-observations").replaceChildren(...rows.map(([label, value]) => {
    const row = document.createElement("div"); row.className = "detail-row"; const span = document.createElement("span"); span.textContent = label; const strong = document.createElement("strong"); strong.textContent = value; row.append(span, strong); return row;
  }));
}
async function finishProfile(task, snapshot) {
  await task.promise;
  if (analysis !== task || profile !== snapshot || revision !== snapshot.revision) return;
  renderProfile(snapshot.answers, task.result);
  if (task.status === "ready") {
    showPhotoChoice(task.result);
    renderSelection(rank(snapshot.answers).slice(0, 3)); reportReady = true;
  }
}
document.querySelector("#photo-confirm").addEventListener("change", (event) => {
  if (!profile || analysis?.status !== "ready" || !reportReady) return;
  renderSelection(rank(profile.answers, event.currentTarget.checked ? analysis.result : null).slice(0, 3));
});
document.querySelector("#start-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (consentUpdateInProgress) return;
  if (!consent.checked) { notify("Read the privacy notice and agree first."); return; }
  consentUpdateInProgress = true; updateConsentControls();
  try {
    applyState(await api("/api/commerce/consent", { accepted: true })); notify("");
    const product = invitedProduct(); if (product) openInvitation(product); else location.hash = "choice";
  }
  catch (problem) { notify(problem.message); }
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
document.querySelectorAll("[data-mode-choice]").forEach((button) => button.addEventListener("click", () => {
  setMode(button.dataset.modeChoice); location.hash = mode;
}));
document.querySelector("#find-form").addEventListener("submit", (event) => {
  event.preventDefault(); const error = document.querySelector("#find-error"); error.textContent = "";
  try {
    const answers = parseFind(); const ranked = rank(answers);
    cancelAnalysis(); profile = null; recommendationEntry = "find"; reportReady = true;
    renderSelection(ranked.slice(0, 3));
    findContext = { answers: Object.fromEntries(["category", "maxBudget", "style", "occasion"].map((key) => [key, answers[key]])),
      ids: selected.map((product) => product.id) };
    document.querySelector("#find-summary").textContent = `Brief: ${categories[answers.category]} · budget ≤ ${money(answers.maxBudget)} (sample price) · ${styles[answers.style]} · ${occasions[answers.occasion]}. Found ${ranked.length} designs; showing the first ${Math.min(3, ranked.length)}.`;
    location.hash = "terminal";
  } catch (problem) { error.textContent = problem.message; }
});
document.querySelector("#product-prev").addEventListener("click", () => moveProduct(-1));
document.querySelector("#product-next").addEventListener("click", () => moveProduct(1));
document.querySelectorAll("[data-interest]").forEach((button) => button.addEventListener("click", () => interest(button.dataset.interest, button.dataset.interest !== "saved")));
document.querySelector("#reserve-product").addEventListener("click", async () => {
  if (!reservationDemoEnabled) { notify("This feature is not open yet."); return; }
  const product = activeProduct(); if (busy || !product) return;
  busy = true; updateProductControls();
  const wasReserved = product.reserved;
  const shown = wasReserved ? null : ensureShown(), task = exposure, generation = aiGeneration;
  try {
    if (!wasReserved && (!await shown || !isCurrentExposure(task))) return;
    const next = await api("/api/commerce/reserve", { product_id: product.id, active: !wasReserved, exposure_id: task?.id });
    if (generation !== aiGeneration || !state?.consent || consentUpdateInProgress) return;
    applyState(next);
    document.querySelector("#reservation-feedback").textContent = `${product.name}: ${wasReserved ? "cancelled" : "reserved"}. Free to cancel. No payment, no confirmed sale, no shipping.`;
  } catch (problem) { notify(problem.message); }
  finally { busy = false; updateProductControls(); }
});
document.querySelector("#invite-friends").addEventListener("click", async () => {
  if (!reservationDemoEnabled) { notify("This feature is not open yet."); return; }
  const product = activeProduct(); if (!product) return;
  const url = invitationUrl(product);
  const text = `Come and see “${product.name}”!\n${product.quantity} / ${product.case_size} now, ${money(product.current_price)} for now. Reserve the same design together; the capsule activates at the case size.\nFree reservation, not a paid order. No payment, no shipping.\n${url}`;
  const box = document.querySelector("#invite-text"); box.value = text; box.hidden = false;
  try {
    if (navigator.share) {
      await navigator.share({ title: "GEMDROP · Reserve with me", text: text.slice(0, text.lastIndexOf("\n")), url });
      notify("Share is open. Choose a friend to invite.");
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text); notify("Invite text and link copied. Send it to a friend.");
    } else { box.focus(); box.select(); notify("Copy the invite text and link below."); }
  } catch (problem) {
    notify(problem.name === "AbortError" ? "Share cancelled. You can still copy the invite below." : `Share is not available: ${problem.message}. Copy the invite text below.`);
    box.focus(); box.select();
  }
});
let drag = null;
const deck = document.querySelector("#products");
deck.addEventListener("pointerdown", (event) => {
  if (mode !== "discover" || busy || !event.isPrimary || event.button !== 0 || !selected.length) return;
  drag = { x: event.clientX, y: event.clientY, pointer: event.pointerId, card: deck.querySelector('[data-stack-position="0"]'), horizontal: false };
  deck.setPointerCapture(event.pointerId);
});
deck.addEventListener("pointermove", (event) => {
  if (!drag || event.pointerId !== drag.pointer) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) drag.horizontal = true;
  if (drag.horizontal) {
    drag.card.classList.add("is-dragging"); drag.card.style.setProperty("--drag-x", `${Math.max(-180, Math.min(180, dx))}px`); drag.card.style.setProperty("--drag-rotation", `${dx / 30}deg`);
    drag.card.classList.toggle("is-liking", dx > 40); drag.card.classList.toggle("is-passing", dx < -40);
  }
});
function clearDrag() {
  if (!drag) return; drag.card.classList.remove("is-dragging", "is-liking", "is-passing"); drag.card.style.removeProperty("--drag-x"); drag.card.style.removeProperty("--drag-rotation"); drag = null;
}
deck.addEventListener("pointerup", (event) => {
  if (!drag || drag.pointer !== event.pointerId) return;
  const dx = event.clientX - drag.x, horizontal = drag.horizontal; clearDrag();
  if (horizontal && Math.abs(dx) >= 60) interest(dx > 0 ? "right" : "passed", true, Math.max(-180, Math.min(180, dx)));
});
deck.addEventListener("pointercancel", clearDrag); deck.addEventListener("lostpointercapture", clearDrag);
document.querySelector("#inventory-select-all").addEventListener("click", () => {
  const inputs = [...document.querySelectorAll("#inventory-products input")]; const checked = !inputs.every((input) => input.checked);
  inputs.forEach((input, index) => { input.checked = checked && index < 9; }); document.querySelector("#inventory-output").hidden = true; document.querySelector("#inventory-error").textContent = "";
  document.querySelector("#ai-stock-status").textContent = checked && inputs.length > 9 ? "Select all ticks the first 9 designs, because the model reads up to 9 at one time." : "";
  updateAIViews();
});
document.querySelector("#inventory-products").addEventListener("change", () => {
  document.querySelector("#inventory-output").hidden = true; document.querySelector("#inventory-error").textContent = ""; updateAIViews();
});
function aiSnapshot(kind) {
  if (kind === "stock") {
    const ids = [...document.querySelectorAll("#inventory-products input:checked")].map((input) => input.value);
    return { key: JSON.stringify([state.revision, ids]), payload: { ids } };
  }
  if (kind === "profile") return { key: JSON.stringify(state.taste), payload: {} };
  return { key: JSON.stringify([findContext, state.taste]), payload: findContext };
}
function aiDescription(kind, analysis) {
  if (kind === "stock") return "Model visual tags · sample terms and themes unchanged\n" + analysis.items.map((item) =>
    `${state.products.find((product) => product.id === item.id)?.name || item.id}\n${styles[item.style]} / ${metals[item.metal]} / ${textures[item.texture]} / ${occasions[item.occasion]}\n${item.summary}`).join("\n\n");
  if (kind === "profile") return `Model taste card · a summary of choices, not a personality test\n${analysis.title}\n${analysis.summary}\n` +
    analysis.evidence.map((item) => `${featureLabel(item.tag)}: ${item.reason}`).join("\n");
  return "Model match note · rules still set the order\n" + analysis.matches.map((item) =>
    `${state.products.find((product) => product.id === item.id)?.name || item.id}：${item.reason}`).join("\n\n");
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
  const key = kind === "stock" ? "items" : "matches";
  if (!exactObject(value, [key]) || !Array.isArray(value[key]) || value[key].length !== snapshot.payload.ids.length) return false;
  const validItems = value[key].every((item) => {
    if (!exactObject(item, kind === "stock" ? ["id", "style", "metal", "texture", "occasion", "summary"] : ["id", "reason"]) ||
        !snapshot.payload.ids.includes(item.id)) return false;
    return kind === "stock" ? Object.hasOwn(styles, item.style) && Object.hasOwn(metals, item.metal) &&
      Object.hasOwn(textures, item.texture) && Object.hasOwn(occasions, item.occasion) && validText(item.summary, 80) : validText(item.reason, 120);
  });
  return validItems && new Set(value[key].map((item) => item.id)).size === value[key].length;
}
function updateAIViews() {
  if (!state) return;
  for (const kind of ["stock", "profile", "match"]) {
    const snapshot = aiSnapshot(kind);
    const cached = aiCache.get(`${kind}:${snapshot.key}`);
    document.querySelector(`#ai-${kind}-result`).textContent = cached ? aiDescription(kind, cached.analysis) : "";
    if (kind === "match" && !cached && selected.some((product) => product.reasons.some((reason) => reason.startsWith("Model note: ")))) {
      updateSelectionReasons(selected.map((product) => ({
        ...product, reasons: product.reasons.filter((reason) => !reason.startsWith("Model note: "))
      })));
    }
    if (!cached && aiPending.get(kind) !== snapshot.key && [...aiCache.keys()].some((key) => key.startsWith(`${kind}:`))) {
      document.querySelector(`#ai-${kind}-status`).textContent = "Your choice changed. The old result is not used for this analysis; request again if you want.";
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
  if (kind === "profile" && !state.taste.signal_count) { status.textContent = "Like, skip or save designs in the Capsule Lab first."; return; }
  if (kind === "match" && (!snapshot.payload || !snapshot.payload.ids.length)) { status.textContent = "Enter a clear brief in Find and get candidates first."; return; }
  button.disabled = true; aiPending.set(kind, snapshot.key);
  status.textContent = "Analysing. Wait up to 45 seconds. You can keep browsing.";
  try {
    const result = aiCache.get(cacheKey) || await api(`/api/ai/${kind}`, { ...snapshot.payload, consent: true }, 45000);
    if (generation !== aiGeneration || kind !== "stock" && !state?.consent) return;
    if (aiSnapshot(kind).key !== snapshot.key) { status.textContent = "Your choice changed. This result is not used; analyse again with the new filters."; return; }
    if (!validAIResult(result, kind, snapshot)) throw new Error("The model result has an invalid structure. Try again.");
    if (kind === "match") {
      result.analysis.matches = snapshot.payload.ids.map((id) => result.analysis.matches.find((item) => item.id === id));
    }
    const description = aiDescription(kind, result.analysis);
    if (kind === "match") {
      const matches = result.analysis.matches;
      if (currentPage === "terminal") {
        const items = selected.map((product) => {
          const item = matches.find((match) => match.id === product.id);
          return { ...product, reasons: [...product.reasons.filter((reason) => !reason.startsWith("Model note: ")), `Model note: ${item.reason}`] };
        });
        updateSelectionReasons(items);
      }
    }
    aiCache.set(cacheKey, result);
    document.querySelector(`#ai-${kind}-result`).textContent = description;
    status.textContent = "The model result passed the schema check. For reference only. The same data is not requested again.";
  } catch (problem) {
    if (generation === aiGeneration && aiSnapshot(kind).key === snapshot.key)
      status.textContent = `Analysis not finished: ${problem.message} ${kind === "stock" ? "The tag list did not change. Try again." : kind === "profile" ? "Your taste card did not change. Try again." : "You can keep browsing with the basic matches; try again later."}`;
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
document.querySelector("#refresh-dashboard").addEventListener("click", refreshDashboard);
document.querySelector("#refresh-drops").addEventListener("click", refreshDropTiming);
document.querySelectorAll("[data-studio-nav]").forEach((button) => button.addEventListener("click", () => {
  document.querySelectorAll("[data-studio-nav]").forEach((item) => item.classList.toggle("is-active", item === button));
  const section = document.querySelector(`[data-studio-section="${button.dataset.studioNav}"]`);
  if (section) section.scrollIntoView({ behavior: "smooth", block: "start" });
}));
document.querySelector("#gemid-matches")?.addEventListener("click", () => {
  location.hash = mode === "find" && reportReady ? "terminal" : mode === "discover" && reportReady ? "recommendations" : mode === "find" ? "find" : "discover";
});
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
    status.textContent = `“${product.name}” is tagged as ${styles[product.styles[0]]} · ${metals[product.metals[0]]} · ${occasions[product.occasions[0]]} and added to the stock list.`;
    form.reset();
    applyState(await api("/api/commerce/state"));
    await refreshDashboard();
  } catch (problem) {
    status.textContent = `Upload not finished: ${problem.message}`;
  } finally { button.disabled = false; }
});
document.querySelector("#reset-demo").addEventListener("click", async (event) => {
  const button = event.currentTarget; button.disabled = true;
  try {
    applyState(await api("/api/commerce/reset", { confirm: true })); exposure = null;
    await refreshDashboard(); notify("Demo data is reset.");
  } catch (problem) { notify(`Reset failed: ${problem.message}`); }
  finally { button.disabled = false; }
});
document.querySelector("#photos-next").addEventListener("click", () => startAnalysis());
document.querySelectorAll("[data-photo]").forEach((input) => input.addEventListener("change", () => {
  const file = input.files[0]; if (!file) return;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) { document.querySelector("#photo-error").textContent = "Choose a JPG, PNG or WebP file up to 8MB. Your earlier photo is kept."; input.value = ""; return; }
  cancelAnalysis(); revision += 1; profile = null; reportReady = false;
  const kind = input.dataset.photo; if (photos[kind]) URL.revokeObjectURL(photos[kind].url);
  photos[kind] = { file, url: URL.createObjectURL(file) };
  const tile = document.querySelector(`#upload-${kind}`); tile.style.backgroundImage = `url("${photos[kind].url}")`; tile.classList.add("has-image"); document.querySelector("#photo-error").textContent = "";
}));
function clearPhotoUploads() {
  document.querySelectorAll("[data-photo]").forEach((input) => { const kind = input.dataset.photo; if (photos[kind]) URL.revokeObjectURL(photos[kind].url); delete photos[kind]; input.value = ""; const tile = document.querySelector(`#upload-${kind}`); tile.classList.remove("has-image"); tile.style.backgroundImage = ""; });
  document.querySelector("#photo-error").textContent = "";
}
document.querySelector("#clear-photos").addEventListener("click", () => {
  cancelAnalysis(); revision += 1; profile = null; reportReady = false; clearPhotoUploads();
});
document.querySelectorAll(".retry-photo-analysis").forEach((button) => button.addEventListener("click", () => { const task = startAnalysis(true); if (task && profile) finishProfile(task, profile); }));
document.querySelector("#questionnaire-only").addEventListener("click", () => {
  if (!profile) return;
  cancelAnalysis(); renderProfile(profile.answers, null);
  renderSelection(rank(profile.answers).slice(0, 3)); reportReady = true;
  notify("Stopped waiting. This match uses only your answers and demo taste, not photo clues.");
});
document.querySelector("#journey").addEventListener("change", () => { revision += 1; reportReady = false; profile = null; });
document.querySelector("#journey").addEventListener("submit", (event) => {
  findContext = null;
  event.preventDefault(); const answers = Object.fromEntries(new FormData(event.currentTarget)); const task = startAnalysis();
  document.querySelector("#photo-confirm").checked = false;
  document.querySelector("#photo-choice").hidden = true;
  profile = { answers, revision }; recommendationEntry = "results"; reportReady = !task;
  renderProfile(answers, null); if (!task) renderSelection(rank(answers).slice(0, 3));
  location.hash = "results"; if (task) finishProfile(task, profile);
});
document.querySelector("#results-next").addEventListener("click", async (event) => {
  if (reportReady) return;
  event.preventDefault(); if (!analysis || analysis.status === "error" || !profile) { updateAnalysisStatus(); return; }
  const link = event.currentTarget; if (link.getAttribute("aria-disabled") === "true") return;
  const task = analysis, snapshot = profile; link.setAttribute("aria-disabled", "true"); link.textContent = "Please wait, photos are being analysed…";
  await task.promise;
  if (analysis !== task || profile !== snapshot || currentPage !== "results") return;
  if (reportReady) location.hash = mode === "find" ? "terminal" : "recommendations";
});
document.querySelector("#deck-end-close").addEventListener("click", () => {
  hideDeckEnd();
  document.querySelector("#product-status").focus({ preventScroll: true });
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !document.querySelector("#deck-end").hidden) hideDeckEnd();
});
window.addEventListener("hashchange", () => { clearDrag(); showPage(); });
setInterval(() => { if (analysis?.status === "pending") updateAnalysisStatus(); }, 1000);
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
    applyState(await api("/api/commerce/state")); renderInventory(); renderDrops(document.querySelector("#discover-drops"), state.products, true);
    updateConsentControls(); notify(""); showPage();
  } catch (problem) { notify(`Could not load the catalogue: ${problem.message} Refresh the page later.`); }
}
initialize();
