const pages = ["home", "choice", "discover", "find", "recommendations", "terminal", "gemid", "inventory", "photos", "preferences", "lifestyle", "results"];
const consent = document.querySelector("#privacy-consent");
const reservationDemoEnabled = document.body.dataset.reservations === "visible";
const styles = { minimal: "简约", romantic: "浪漫", bold: "个性", unknown: "尚未分类" };
const categories = { ring: "戒指", necklace: "项链", earrings: "耳饰", bracelet: "手链", unknown: "类型不限" };
const occasions = { daily: "日常通勤", special: "纪念时刻", social: "聚会出游", unknown: "场合不限" };
const metals = { gold: "暖金色", rose: "玫瑰金", silver: "银白色", unknown: "金属色不限" };
const textures = { smooth: "光洁", organic: "有机曲线", geometric: "几何线条", unknown: "线索不足" };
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
let aiGeneration = 0;
let currentPage = "home";
let findContext = null;
const aiCache = new Map();
const aiPending = new Map();
const photos = {};
const deckIndex = { preferences: 0, lifestyle: 0 };

function notify(message) { document.querySelector("#system-notice").textContent = message; }
function money(value) { return `$${Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 })}`; }
function displayPrice(product) { return reservationDemoEnabled ? product.current_price : product.price; }
function sourceLabel() { return reservationDemoEnabled ? "样例商品 / 样例条款" : "设计示意"; }
async function api(url, payload, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const write = payload && url.startsWith("/api/commerce/");
  if (write) { pendingWrites += 1; mutationVersion += 1; }
  try {
    const response = await fetch(url, { method: payload ? "POST" : "GET", signal: controller.signal,
      ...(payload ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : {}) });
    if (!response.headers.get("Content-Type")?.includes("application/json")) throw new Error(`服务返回非 JSON 数据（HTTP ${response.status}）。`);
    const result = await response.json();
    if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : `请求失败（HTTP ${response.status}）。`);
    return result;
  } catch (problem) {
    if (problem.name === "AbortError") throw new Error("请求超时，请重试。");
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
function renderGemId() {
  const entries = Object.entries(state.taste.weights).filter(([, weight]) => weight > 0).sort((a, b) => b[1] - a[1]);
  document.querySelector("#gemid-summary").textContent = entries.length
    ? `${state.taste.signal_count} 次偏好信号中，你更常选择：${entries.slice(0, 6).map(([key]) => featureLabel(key)).join("、")}。风格可以不止一种。`
    : state.taste.signal_count
      ? `${state.taste.signal_count} 次偏好信号已记录，暂未形成明确的正向偏好。可以继续喜欢或收藏其他设计。`
      : "还没有偏好信号。去 Discover 喜欢或收藏几件设计，这张卡会随选择更新。";
  document.querySelector("#gemid-tags").replaceChildren(...entries.map(([key, weight]) => {
    const item = document.createElement("span"); item.textContent = `${featureLabel(key)} · ${weight}`; return item;
  }));
  const reserved = reservationDemoEnabled ? state.products.filter((product) => product.reserved) : [];
  document.querySelector("#my-reservations").replaceChildren(...reserved.map((product) => {
    const tile = document.createElement("a"); tile.className = "reservation-tile"; tile.href = invitationUrl(product);
    const image = document.createElement("img"); image.src = product.image; image.alt = product.name;
    const title = document.createElement("strong"); title.textContent = product.name;
    const info = document.createElement("span"); info.textContent = `${product.quantity} / ${product.case_size} 份 · 暂定 ${money(product.current_price)} · 继续查看 ↗`;
    tile.append(image, title, info); return tile;
  }));
  if (!reserved.length) document.querySelector("#my-reservations").textContent = "还没有演示预订。找到喜欢的设计后，可以免费预订并邀请朋友。";
  updateAIViews();
}
function invitationUrl(product) {
  const url = new URL("/", location.origin);
  url.searchParams.set("item", product.id); url.hash = "home"; return url.href;
}
function invitedProduct() { return reservationDemoEnabled ? state?.products.find((product) => product.id === new URL(location.href).searchParams.get("item")) : null; }
function openInvitation(product) {
  setMode("discover"); recommendationEntry = "discover"; reportReady = true;
  renderSelection([{ ...product, reasons: ["朋友邀请的同款设计", "按同一 SKU 共同预订"] }]);
  document.querySelector("#recommendation-title").textContent = product.name;
  document.querySelector("#recommendation-summary").textContent = "朋友的邀请已经送到。免费演示预订，同款人数达到样例箱规后解锁价格；未付款、未发货。";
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
    card.querySelector(".eyebrow").textContent = `${theme.subtitle} / ${members.length} 款`;
    card.querySelector("h2").textContent = theme.name;
    card.querySelector("p").textContent = theme.copy;
    card.querySelector("small").textContent = `规则分组 · 固定样例标签 · ${theme.audience}`;
    card.querySelector(".drop-card-bottom span").textContent = reservationDemoEnabled
      ? `${members.reduce((sum, product) => sum + product.quantity, 0)} 份共享预订` : `${members.length} 款设计`;
    if (interactive) {
      const button = document.createElement("button"); button.className = "text-button"; button.type = "button"; button.dataset.drop = theme.id; button.textContent = "探索这一 Drop ↗";
      button.addEventListener("click", () => {
        cancelAnalysis(); profile = null; recommendationEntry = "discover"; reportReady = true;
        renderSelection(members.map((product) => ({ ...product, reasons: [`属于 ${theme.name}`, `主风格：${styles[theme.id]}`] })));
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
  document.querySelector("#inventory-count").textContent = `当前库存 / ${state.products.length} 款`;
  document.querySelector("#inventory-products").replaceChildren(...state.products.map((product) => {
    const item = document.createElement("label"); item.className = "inventory-item";
    item.innerHTML = '<input type="checkbox" checked><img><span></span><small></small>';
    item.querySelector("input").value = product.id;
    item.querySelector("img").src = product.image; item.querySelector("img").alt = product.name;
    item.querySelector("span").textContent = product.name;
    item.querySelector("small").textContent = `${styles[product.styles[0]]} · 固定标签 · ${sourceLabel(product)}`;
    return item;
  }));
  document.querySelector("#inventory-source").textContent = "固定样例数据 · 计数从零开始";
}
function applyState(next) {
  if (!next || !Array.isArray(next.products) || !Array.isArray(next.themes) || !next.taste ||
      !next.taste.weights || typeof next.taste.weights !== "object" || Array.isArray(next.taste.weights) ||
      !Number.isSafeInteger(next.taste.signal_count) || next.taste.signal_count < 0 ||
      typeof next.consent !== "boolean" || !Number.isSafeInteger(next.revision) || next.revision < 1) throw new Error("商品目录响应格式无效。");
  if (state && next.revision < state.revision) { console.warn("Discarded outdated catalogue response."); return; }
  const changed = state && state.revision !== next.revision;
  const revoked = state?.consent && !next.consent;
  if (!state || state.consent !== next.consent) consent.checked = next.consent;
  state = next;
  updateConsentControls();
  if (changed || revoked) {
    aiCache.clear(); aiGeneration += 1; findContext = null;
    for (const kind of ["stock", "profile", "match"]) document.querySelector(`#ai-${kind}-status`).textContent = "";
    reportReady = false; profile = null; selected = []; exposure = null; cancelAnalysis(); revision += 1;
    if (revoked) clearPhotoUploads();
    if (changed) {
      document.querySelector("#inventory-output").hidden = true;
      renderInventory(); renderDrops(document.querySelector("#discover-drops"), next.products, true);
    }
    if (revoked && !["home", "inventory"].includes(currentPage)) location.hash = "home";
    else if (["recommendations", "terminal", "results"].includes(currentPage)) location.hash = mode === "find" ? "find" : "discover";
  }
  if (!changed) {
    document.querySelectorAll("#discover-drops [data-drop-id]").forEach((card) => {
      const count = next.products.filter((product) => product.styles[0] === card.dataset.dropId).reduce((sum, product) => sum + product.quantity, 0);
      card.querySelector(".drop-card-bottom span").textContent = reservationDemoEnabled ? `${count} 份共享预订`
        : `${next.products.filter((product) => product.styles[0] === card.dataset.dropId).length} 款设计`;
    });
  }
  const invited = invitedProduct(), notice = document.querySelector("#invite-notice");
  const hasInvitation = reservationDemoEnabled && new URL(location.href).searchParams.has("item");
  notice.hidden = !hasInvitation;
  if (hasInvitation) notice.textContent = invited
    ? `朋友邀请你一起预订「${invited.name}」：当前 ${invited.quantity} / ${invited.case_size} 份，暂定 ${money(invited.current_price)}。确认说明后即可查看。`
    : "邀请中的设计不存在，请核对链接；你仍可以正常浏览其他样例设计。";
  document.querySelector("#start-button").innerHTML = invited ? "查看朋友的邀请 <span>↗</span>" : "选择我的体验 <span>↗</span>";
  renderGemId(); updateProductControls();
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
  let page = location.hash.slice(1) || "home";
  if (["market", "fair", "dip"].includes(page)) { location.replace(mode === "find" && reportReady ? "#terminal" : "#choice"); return; }
  if (page === "insights") { location.replace("#results"); return; }
  if (!pages.includes(page)) { location.replace("#home"); return; }
  if (!["home", "inventory"].includes(page) && !state.consent) { location.replace("#home"); return; }
  if (!["home", "inventory", "choice"].includes(page) && !mode) { location.replace("#choice"); return; }
  if (["find", "discover"].includes(page) && page !== mode) setMode(page);
  if (page === "results" && !profile) { location.replace("#lifestyle"); return; }
  if (["recommendations", "terminal"].includes(page) && !reportReady) { location.replace(profile ? "#results" : mode === "find" ? "#find" : "#discover"); return; }
  if (page === "recommendations" && mode === "find") { location.replace("#terminal"); return; }
  if (page === "terminal" && mode !== "find") { location.replace("#recommendations"); return; }
  if (currentPage !== page) exposure = null;
  if (page === "photos") findContext = null;
  currentPage = page;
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
  document.title = `${{ home: "让好设计被看见", choice: "选择购物意图", discover: "Discover", find: "Find", inventory: "供应商工作台", gemid: "GEM ID", terminal: "匹配设计", recommendations: "主题设计", photos: "可选照片", preferences: "珠宝偏好", lifestyle: "生活场景", results: "匹配报告" }[page]} | GEMDROP`;
}
const exposureObserver = new IntersectionObserver((entries) => {
  if (entries.some((entry) => entry.isIntersecting && entry.target.dataset.stackPosition === "0")) ensureShown();
}, { threshold: 0.25 });
function activeProduct() { return state?.products.find((product) => product.id === selected[index]?.id); }
async function ensureShown() {
  const product = activeProduct();
  if (!product || !["recommendations", "terminal"].includes(currentPage)) return false;
  if (exposure?.productId === product.id) return exposure.promise;
  const task = { productId: product.id, id: crypto.randomUUID().replaceAll("-", ""), promise: null, decision: null, saved: false };
  exposure = task;
  task.promise = api("/api/commerce/events", { product_id: product.id, exposure_id: task.id, type: "shown" })
    .then(() => true).catch((problem) => {
      if (exposure === task) { notify(`曝光记录失败：${problem.message}`); exposure = null; }
      else console.warn("Discarded exposure error after leaving the card:", problem.message);
      return false;
    });
  return task.promise;
}
function isCurrentExposure(task) {
  return task && exposure === task && activeProduct()?.id === task.productId &&
    ["recommendations", "terminal"].includes(currentPage) && state?.consent && !consentUpdateInProgress;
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
  reserve.textContent = product?.reserved ? "取消预订" : "免费预订";
  document.querySelector("#invite-friends").disabled = !reservationDemoEnabled || !product || busy;
  document.querySelector("#reservation-progress").textContent = product
    ? `${product.quantity} / ${product.case_size} 份 · ${product.quantity >= product.case_size ? "足够至少一箱" : "等待整箱"} · ${sourceLabel(product)}` : "没有可预订的设计";
  document.querySelector("#price-tiers").replaceChildren(...(product?.tiers || []).map((tier) => {
    const tag = document.createElement("span"); tag.textContent = `${tier.quantity} 份 → ${money(tier.price)}`; return tag;
  }));
  document.querySelector("#supplier-deadline").textContent = product?.deadline
    ? `${product.expired ? "已截止" : "供应商截止"}：${new Date(product.deadline).toLocaleString("zh-CN")}`
    : "供应商未提供截止时间 · 不设置倒计时";
  if (product) {
    const card = cards[index]; card.querySelector(".product-bottom strong").textContent = money(displayPrice(product));
    document.querySelector("#catalog-source").textContent = reservationDemoEnabled
      ? `${sourceLabel(product)}。当前价格按人数暂定，可随取消回升；未付款、未锁价、未发货。`
      : "图片为授权素材，商品与美元价格均为演示示意，不代表实际销售或真实材质。";
  }
  exposureObserver.disconnect();
  if (cards[index] && ["recommendations", "terminal"].includes(currentPage)) exposureObserver.observe(cards[index]);
}
function renderSelection(items) {
  selected = items; index = 0; exposure = null;
  document.querySelector("#product-empty").hidden = items.length > 0;
  document.querySelector("#product-empty").textContent = "当前库存没有符合条件的设计，请返回调整预算或类型。不使用超预算兜底。";
  document.querySelector("#reservation-feedback").textContent = "免费预订可取消；每个匿名浏览器每款一份。兴趣信号与预订分开记录。";
  document.querySelector("#products").replaceChildren(...items.map((product) => {
    const card = document.createElement("article"); card.dataset.productId = product.id; card.dataset.category = product.category; card.dataset.price = product.price;
    card.innerHTML = '<div class="product-image" role="img"><span class="product-badge"></span></div><div class="product-info"><span class="product-type"></span><h3></h3><div class="product-description"><span class="product-detail-label">设计美感</span><p class="design-description"></p><span class="product-detail-label">搭配方向</span><p class="design-audience"></p><span class="product-reason"></span></div><div class="product-bottom"><strong></strong><span>当前暂定价格</span></div></div>';
    card.querySelector(".product-image").style.backgroundImage = `url("${product.image}")`; card.querySelector(".product-image").setAttribute("aria-label", product.name);
    card.querySelector(".product-badge").textContent = "DEMO DESIGN";
    card.querySelector(".product-type").textContent = product.english; card.querySelector("h3").textContent = product.name;
    card.querySelector(".design-description").textContent = product.description; card.querySelector(".design-audience").textContent = product.audience;
    card.querySelector(".product-reason").textContent = `匹配依据：${product.reasons.join("、")}`;
    card.querySelector(".product-bottom strong").textContent = money(displayPrice(product));
    card.querySelector(".product-bottom span").textContent = reservationDemoEnabled ? "当前暂定价格" : "示意价格";
    return card;
  }));
  updateProductControls();
}
function updateSelectionReasons(items) {
  selected = items;
  document.querySelectorAll("#products article").forEach((card) => {
    const product = items.find((item) => item.id === card.dataset.productId);
    if (product) card.querySelector(".product-reason").textContent = `匹配依据：${product.reasons.join("、")}`;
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
  if (old) { old.style.removeProperty("--drag-x"); old.style.removeProperty("--drag-rotation"); old.classList.remove("is-dragging"); }
}
async function interest(kind, advance = true, dragX = 0) {
  if (busy) return;
  const product = activeProduct(); if (!product) return;
  const shown = ensureShown(), task = exposure;
  busy = true; updateProductControls();
  try {
    if (!await shown || !isCurrentExposure(task)) return;
    if (kind === "saved" ? task.saved : task.decision) { notify("这次选择已记录，请查看其他设计或使用尚未记录的操作。"); return; }
    const result = await api("/api/commerce/events", { product_id: product.id, exposure_id: task.id, type: kind });
    if (!isCurrentExposure(task)) return;
    if (!result?.taste?.weights || typeof result.taste.weights !== "object" ||
        !Number.isSafeInteger(result.taste.signal_count)) throw new Error("偏好记录响应格式无效，请刷新核对。");
    if (kind === "saved") task.saved = true; else task.decision = kind;
    state.taste = result.taste; renderGemId();
    notify(kind === "saved" ? "收藏已记录，设计偏好已更新。" : kind === "right" ? "喜欢已记录，偏好统计已更新。" : "跳过已记录，偏好统计已更新。");
    if (advance && activeProduct()?.id === product.id && exposure === task) moveProduct(1, dragX);
  } catch (problem) {
    if (isCurrentExposure(task)) notify(problem.message);
    else console.warn("Discarded interest error after leaving the card:", problem.message);
  }
  finally { busy = false; updateProductControls(); }
}
function rank(answers, vision = null) {
  const style = answers.style !== "unknown" ? answers.style : answers.outfit || "unknown";
  const budgetLimit = { low: 40, mid: 70, high: 100 }[answers.budget];
  return state.products.filter((product) => (answers.category === "unknown" || product.category === answers.category) &&
    (answers.maxBudget === undefined || product.price <= answers.maxBudget) &&
    (budgetLimit === undefined || product.price <= budgetLimit))
    .map((product, order) => {
      let score = 0; const reasons = [];
      if (answers.category !== "unknown") reasons.push(`所选${categories[answers.category]}`);
      if (answers.maxBudget !== undefined || answers.budget && answers.budget !== "unknown") reasons.push("示意价格符合预算");
      if (product.styles.includes(style) && style !== "unknown") { score += 3; reasons.push(`呼应${styles[style]}偏好`); }
      if (product.occasions.includes(answers.occasion) && answers.occasion !== "unknown") { score += 2; reasons.push(`适合${occasions[answers.occasion]}`); }
      if (product.metals.includes(answers.metal) && answers.metal !== "unknown") { score += 4; reasons.push(`呼应${metals[answers.metal]}`); }
      const productFeatures = features(product);
      const preferences = productFeatures.filter((key) => state.taste.weights[key] > 0);
      score += productFeatures.reduce((sum, key) => sum + Math.max(-1, Math.min(1, state.taste.weights[key] || 0)), 0) / productFeatures.length / 4;
      if (preferences.length) reasons.push(`你较常选择${preferences.slice(0, 3).map(featureLabel).join("、")}`);
      if (vision) {
        if (vision.style !== "unknown" && product.styles.includes(vision.style)) { score += 1 / 12; reasons.push("呼应确认的照片风格线索"); }
        if (vision.design_scale !== "unknown" && product.scales.includes(vision.design_scale)) { score += 1 / 12; reasons.push("呼应确认的搭配分量"); }
        if (vision.ring_shape !== "unknown" && product.shapes?.includes(vision.ring_shape)) { score += 1 / 12; reasons.push("呼应确认的戒指轮廓灵感"); }
      }
      if (!reasons.length) reasons.push("自由探索当前库存");
      return { ...product, score, order, reasons };
    }).sort((a, b) => b.score - a.score || a.order - b.order);
}
function parseFind() {
  const answers = { ...Object.fromEntries(new FormData(document.querySelector("#find-form"))), metal: "unknown", outfit: "unknown" };
  const query = document.querySelector("#find-query").value.trim();
  if (/人民币|港币|港元|欧元|英镑|日元|HK\s*\$|[¥￥€£₹]|(?<!美)元|\b(?:cny|rmb|hkd|eur|gbp|jpy)\b/i.test(query)) throw new Error("当前库存只接受美元预算，不自动换算其他货币。");
  const budgetQuery = query.replace(/\d{1,3}(?:,\d{3})+(?!\d)/g, (number) => number.replaceAll(",", ""));
  const matches = [...budgetQuery.matchAll(/(?:预算|上限|budget)\s*[:：]?\s*(?:USD\s*|\$\s*)?([+-]?\d+(?:\.\d+)?)(?![\d.,a-z+-]|\s*[万千])/gi),
    ...budgetQuery.matchAll(/(?:\$|\bUSD)\s*([+-]?\d+(?:\.\d+)?)(?![\d.,a-z+-]|\s*[万千])/gi),
    ...budgetQuery.matchAll(/(?<![\d.,a-z+-])([+-]?\d+(?:\.\d+)?)(?![\d.,a-z+-])\s*(?:美元|\bUSD\b)/gi)];
  const budgets = new Set(matches.map((match) => Number(match[1])));
  if (budgets.size > 1) throw new Error("检测到不同预算，请只保留一个上限。");
  if (!budgets.size && /预算|上限|budget|\$|美元|\busd/i.test(query)) throw new Error("无法识别文本预算，请使用「预算50美元」或下方选项。");
  answers.maxBudget = budgets.size ? [...budgets][0] : Number(answers.maxBudget);
  if (!Number.isSafeInteger(answers.maxBudget) || answers.maxBudget < 1 || answers.maxBudget > 1000000) throw new Error("预算必须是 1–1,000,000 美元的整数。");
  for (const [field, patterns] of [
    ["category", [["ring", /戒指|钻戒|\brings?\b/i], ["necklace", /项链|吊坠|necklace/i], ["earrings", /耳饰|耳环|耳钉|earrings?/i], ["bracelet", /手链|手镯|bracelets?/i]]],
    ["style", [["minimal", /简约|极简|minimal/i], ["romantic", /浪漫|温柔|romantic/i], ["bold", /个性|醒目|\bbold\b/i]]],
    ["occasion", [["special", /生日|纪念|求婚|婚礼|birthday|anniversary/i], ["daily", /日常|通勤|daily/i], ["social", /聚会|出游|party/i]]]
  ]) {
    const found = patterns.filter(([, expression]) => expression.test(query));
    if (found.length > 1) throw new Error(`检测到多个${{ category: "首饰类型", style: "风格", occasion: "场合" }[field]}，请只保留一个或使用选项。`);
    if (found.length) answers[field] = found[0][0];
  }
  return answers;
}
async function refreshDashboard() {
  const requestVersion = ++dashboardRequestVersion, actionVersion = mutationVersion;
  try {
    const result = await api("/api/commerce/dashboard");
    if (requestVersion !== dashboardRequestVersion || actionVersion !== mutationVersion || pendingWrites) return;
    document.querySelector("#dashboard-totals").textContent = reservationDemoEnabled
      ? `当前演示预订 ${result.reserved} 份 · 未收款、未确认销售`
      : `曝光 ${result.products.reduce((sum, item) => sum + item.shown, 0)} 次 · 喜欢 ${result.products.reduce((sum, item) => sum + item.right, 0)} 次 · 收藏 ${result.products.reduce((sum, item) => sum + item.saved, 0)} 次`;
    document.querySelector("#dashboard-rows").replaceChildren(...result.products.map((product) => {
      const row = document.createElement("tr"); row.dataset.productId = product.id;
      const values = [product.name + "（样例）", product.shown, product.right,
        product.want_rate === null ? "—" : `${(product.want_rate * 100).toFixed(1)}%`, product.saved];
      if (reservationDemoEnabled) values.push(product.reserved,
        `${product.reserved}/${product.case_size}${product.threshold_reached ? " · 至少一箱" : ""}`);
      values.forEach((value) => { const cell = document.createElement("td"); cell.textContent = value; row.append(cell); });
      return row;
    }));
    document.querySelector("#dashboard-error").textContent = "";
  } catch (problem) {
    if (requestVersion === dashboardRequestVersion && actionVersion === mutationVersion && !pendingWrites)
      document.querySelector("#dashboard-error").textContent = `同步失败：${problem.message}`;
    else console.warn("Discarded outdated dashboard error:", problem.message);
  }
}
const questions = {
  preferences: [
    ["category", "想找哪种首饰？", categories], ["style", "喜欢哪种风格？", styles],
    ["metal", "喜欢什么金属色？", metals], ["budget", "最高预算是多少？", { low: "$40", mid: "$70", high: "$100", unknown: "预算不限" }]
  ],
  lifestyle: [
    ["energy", "休息日更喜欢？", { quiet: "独处充电", social: "朋友相聚", unknown: "不确定" }],
    ["pace", "面对新的计划？", { planned: "提前安排", spontaneous: "随心调整", unknown: "看情况" }],
    ["occasion", "希望陪伴什么场合？", occasions], ["outfit", "日常穿搭更接近？", styles]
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
  if (vision.style !== "unknown") labels.push(`穿搭风格：${styles[vision.style]}`);
  if (vision.design_scale !== "unknown") labels.push(`设计分量：${{ delicate: "轻巧", balanced: "适中", statement: "醒目" }[vision.design_scale]}`);
  if (vision.ring_shape !== "unknown") labels.push(`戒指轮廓：${{ round: "圆形", elongated: "纵向", geometric: "几何" }[vision.ring_shape]}`);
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
    link.removeAttribute("aria-disabled"); link.textContent = "查看匹配设计 →";
  }
  document.querySelector("#questionnaire-only").hidden = !analysis || analysis.status === "ready";
  document.querySelectorAll(".photo-analysis-status").forEach((box) => {
    box.hidden = !analysis; if (!analysis) return;
    box.dataset.analysisState = analysis.status;
    const elapsed = Date.now() - analysis.started;
    const message = analysis.status === "error" ? `照片分析失败：${analysis.error}` : analysis.status === "ready" ? "照片分析与结构校验已完成。" :
      elapsed >= 25000 ? "照片分析比预期慢，仍在等待；最多约45秒。可先阅读报告。" : elapsed >= 10000 ? "大模型正在处理照片，请稍等；可继续答题。" : "照片正在后台分析，请稍等；可继续答题或阅读报告。";
    if (box.querySelector("span").textContent !== message) box.querySelector("span").textContent = message;
    box.querySelector("button").hidden = analysis.status !== "error";
  });
}
function startAnalysis(retry = false) {
  const kinds = Object.keys(photos); if (!kinds.length) return null;
  if (!state?.consent || consentUpdateInProgress) {
    notify(consentUpdateInProgress ? "正在更新授权，请稍后再开始照片分析。" : "请先确认数据使用说明。");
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
      if (!response.headers.get("Content-Type")?.includes("application/json")) throw new Error(`服务返回非 JSON 数据（HTTP ${response.status}）。`);
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : "照片分析失败，请重试。");
      if (!validPhotoResult(result, kinds)) throw new Error("照片分析结果格式无效，请重试。");
      task.status = "ready"; task.result = result;
    } catch (problem) {
      task.status = "error"; task.error = task.timedOut ? "等待超过45秒，已停止等待。可重试或清除照片仅用问卷匹配。" : problem.name === "AbortError" ? "分析已取消。" : problem.message || "网络错误，请重试。";
    } finally { clearTimeout(timer); if (analysis === task) updateAnalysisStatus(); }
    return task;
  })();
  return task;
}
function renderProfile(answers, vision) {
  const style = answers.style !== "unknown" ? answers.style : answers.outfit;
  const budget = answers.budget === "unknown" ? "不限" : { low: "≤ $40", mid: "≤ $70", high: "≤ $100" }[answers.budget];
  if (mode === "find") document.querySelector("#find-summary").textContent =
    `问卷条件：${categories[answers.category]} · 预算${budget}（示意价格） · ${styles[style]} · ${occasions[answers.occasion]}。`;
  document.querySelector("#profile-title").textContent = style === "unknown" ? "自由探索中" : `${styles[style]}设计偏好`;
  document.querySelector("#profile-description").textContent = `你选择了${categories[answers.category]}，偏好${styles[style]}风格、${metals[answers.metal]}。这些是你填写的偏好，不是对性格的推断。`;
  document.querySelector("#profile-rhythm").textContent = `${answers.energy === "quiet" ? "你选择了独处充电。" : answers.energy === "social" ? "你选择了朋友相聚。" : "生活节奏可以保持开放。"} ${answers.pace === "planned" ? "新计划倾向提前安排。" : answers.pace === "spontaneous" ? "新计划倾向随心调整。" : "计划方式按当下需要选择。"} `;
  document.querySelector("#profile-inspiration").textContent = `佩戴场合：${occasions[answers.occasion]}。轻巧设计适合自在切换，醒目设计可成为造型重点；最终仍由你选择。`;
  const rows = [["问卷场合", occasions[answers.occasion]], ["预算上限", budget]];
  for (const kind of ["hand", "face", "body"]) rows.push([{ hand: "手部", face: "面部", body: "全身" }[kind], vision?.observations[kind] || (photos[kind] ? !analysis ? "仅用问卷，未采用照片线索" : analysis.status === "error" ? "分析失败，请重试或仅用问卷" : "分析中，请稍等" : "未上传")]);
  rows.push(["风格对照", !vision ? "尚无照片风格线索" : vision.style === "unknown" || style === "unknown" ? "线索不足，不做判断" : vision.style === style ? "问卷与照片可见风格一致" : "两者不同，风格匹配优先参考问卷"]);
  rows.push(["搭配灵感", vision?.suggestion || "照片仅作参考，未完成分析时不会进入照片推荐"]);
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
  if (!consent.checked) { notify("请先阅读并同意隐私说明。"); return; }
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
    applyState(next); notify("已撤回授权，本浏览器的偏好记录已清除。"); showPage();
  } catch (problem) { notify(`撤回结果未确认：${problem.message} 请稍后重试或刷新核对。`); }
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
    document.querySelector("#find-summary").textContent = `确认条件：${categories[answers.category]} · 预算 ≤ ${money(answers.maxBudget)}（按示意价格） · ${styles[answers.style]} · ${occasions[answers.occasion]}。找到 ${ranked.length} 款，展示前 ${Math.min(3, ranked.length)} 款。`;
    location.hash = "terminal";
  } catch (problem) { error.textContent = problem.message; }
});
document.querySelector("#product-prev").addEventListener("click", () => moveProduct(-1));
document.querySelector("#product-next").addEventListener("click", () => moveProduct(1));
document.querySelectorAll("[data-interest]").forEach((button) => button.addEventListener("click", () => interest(button.dataset.interest, button.dataset.interest !== "saved")));
document.querySelector("#reserve-product").addEventListener("click", async () => {
  if (!reservationDemoEnabled) { notify("该功能暂未开放。"); return; }
  const product = activeProduct(); if (busy || !product) return;
  busy = true; updateProductControls();
  const wasReserved = product.reserved;
  const shown = wasReserved ? null : ensureShown(), task = exposure, generation = aiGeneration;
  try {
    if (!wasReserved && (!await shown || !isCurrentExposure(task))) return;
    const next = await api("/api/commerce/reserve", { product_id: product.id, active: !wasReserved, exposure_id: task?.id });
    if (generation !== aiGeneration || !state?.consent || consentUpdateInProgress) return;
    applyState(next);
    document.querySelector("#reservation-feedback").textContent = `${product.name}：${wasReserved ? "已取消" : "已预订"}。免费可取消，未付款、未确认销售、未发货。`;
  } catch (problem) { notify(problem.message); }
  finally { busy = false; updateProductControls(); }
});
document.querySelector("#invite-friends").addEventListener("click", async () => {
  if (!reservationDemoEnabled) { notify("该功能暂未开放。"); return; }
  const product = activeProduct(); if (!product) return;
  const url = invitationUrl(product);
  const text = `一起看看「${product.name}」吧！\n当前 ${product.quantity} / ${product.case_size} 份，暂定 ${money(product.current_price)}。共同预订同款，达到人数解锁样例价格。\n免费演示预订，不付款、不发货。\n${url}`;
  const box = document.querySelector("#invite-text"); box.value = text; box.hidden = false;
  try {
    if (navigator.share) {
      await navigator.share({ title: "GEMDROP · 邀请你一起预订", text: text.slice(0, text.lastIndexOf("\n")), url });
      notify("已打开系统分享，请选择要邀请的朋友。");
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text); notify("邀请文案与同款链接已复制。本机链接仅能在同一台电脑打开。");
    } else { box.focus(); box.select(); notify("请复制下方邀请文案与链接。本机链接仅能在同一台电脑打开。"); }
  } catch (problem) {
    notify(problem.name === "AbortError" ? "已取消分享，仍可复制下方邀请文案。" : `分享不可用：${problem.message}。请复制下方邀请文案。`);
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
  }
});
function clearDrag() {
  if (!drag) return; drag.card.classList.remove("is-dragging"); drag.card.style.removeProperty("--drag-x"); drag.card.style.removeProperty("--drag-rotation"); drag = null;
}
deck.addEventListener("pointerup", (event) => {
  if (!drag || drag.pointer !== event.pointerId) return;
  const dx = event.clientX - drag.x, horizontal = drag.horizontal; clearDrag();
  if (horizontal && Math.abs(dx) >= 60) interest(dx > 0 ? "right" : "passed", true, Math.max(-180, Math.min(180, dx)));
});
deck.addEventListener("pointercancel", clearDrag); deck.addEventListener("lostpointercapture", clearDrag);
document.querySelector("#inventory-select-all").addEventListener("click", () => {
  const inputs = [...document.querySelectorAll("#inventory-products input")]; const checked = !inputs.every((input) => input.checked);
  inputs.forEach((input) => { input.checked = checked; }); document.querySelector("#inventory-output").hidden = true; document.querySelector("#inventory-error").textContent = "";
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
  if (kind === "stock") return "大模型视觉标签 · 不覆盖样例条款或主题\n" + analysis.items.map((item) =>
    `${state.products.find((product) => product.id === item.id)?.name || item.id}\n${styles[item.style]} / ${metals[item.metal]} / ${textures[item.texture]} / ${occasions[item.occasion]}\n${item.summary}`).join("\n\n");
  if (kind === "profile") return `大模型偏好画像 · 选择摘要，不是人格测评\n${analysis.title}\n${analysis.summary}\n` +
    analysis.evidence.map((item) => `${featureLabel(item.tag)}：${item.reason}`).join("\n");
  return "大模型匹配参考 · 不改变规则排序\n" + analysis.matches.map((item) =>
    `${state.products.find((product) => product.id === item.id)?.name || item.id}：${item.reason}`).join("\n\n");
}
function validAIResult(result, kind, snapshot) {
  if (!exactObject(result, ["schema_version", "source", "kind", "analysis"]) ||
      result.schema_version !== 1 || result.source !== "model" || result.kind !== kind) return false;
  const value = result.analysis;
  if (kind === "profile") {
    return exactObject(value, ["title", "summary", "style", "evidence"]) &&
      validText(value.title, 24) && validText(value.summary, 160) && Object.hasOwn(styles, value.style) &&
      (value.style === "unknown" || state.taste.weights[`style:${value.style}`] > 0) &&
      Array.isArray(value.evidence) && value.evidence.length >= 1 && value.evidence.length <= 5 &&
      value.evidence.every((item) => exactObject(item, ["tag", "reason"]) &&
        typeof item.tag === "string" && Object.hasOwn(state.taste.weights, item.tag) && validText(item.reason, 60)) &&
      new Set(value.evidence.map((item) => item.tag)).size === value.evidence.length;
  }
  const key = kind === "stock" ? "items" : "matches";
  if (!exactObject(value, [key]) || !Array.isArray(value[key]) || value[key].length !== snapshot.payload.ids.length) return false;
  const validItems = value[key].every((item) => {
    if (!exactObject(item, kind === "stock" ? ["id", "style", "metal", "texture", "occasion", "summary"] : ["id", "reason"]) ||
        !snapshot.payload.ids.includes(item.id)) return false;
    return kind === "stock" ? Object.hasOwn(styles, item.style) && Object.hasOwn(metals, item.metal) &&
      Object.hasOwn(textures, item.texture) && Object.hasOwn(occasions, item.occasion) && validText(item.summary, 80) : validText(item.reason, 90);
  });
  return validItems && new Set(value[key].map((item) => item.id)).size === value[key].length;
}
function updateAIViews() {
  if (!state) return;
  for (const kind of ["stock", "profile", "match"]) {
    const snapshot = aiSnapshot(kind);
    const cached = aiCache.get(`${kind}:${snapshot.key}`);
    document.querySelector(`#ai-${kind}-result`).textContent = cached ? aiDescription(kind, cached.analysis) : "";
    if (kind === "match" && !cached && selected.some((product) => product.reasons.some((reason) => reason.startsWith("大模型参考：")))) {
      updateSelectionReasons(selected.map((product) => ({
        ...product, reasons: product.reasons.filter((reason) => !reason.startsWith("大模型参考："))
      })));
    }
    if (!cached && aiPending.get(kind) !== snapshot.key && [...aiCache.keys()].some((key) => key.startsWith(`${kind}:`))) {
      document.querySelector(`#ai-${kind}-status`).textContent = "选择已更新，旧结果不再用于本次分析；可按需重新请求。";
    }
  }
}
document.querySelectorAll("[data-ai]").forEach((button) => button.addEventListener("click", async () => {
  const kind = button.dataset.ai, status = document.querySelector(`#ai-${kind}-status`);
  if (!document.querySelector(`[data-ai-consent="${kind}"]`).checked) { status.textContent = "请先确认本次数据上传说明。"; return; }
  const snapshot = aiSnapshot(kind), cacheKey = `${kind}:${snapshot.key}`;
  const generation = aiGeneration;
  if (kind === "stock" && !snapshot.payload.ids.length) { status.textContent = "请先选择至少一款样例商品。"; return; }
  if (kind === "profile" && !state.taste.signal_count) { status.textContent = "请先在 Discover 喜欢、跳过或收藏设计。"; return; }
  if (kind === "match" && (!snapshot.payload || !snapshot.payload.ids.length)) { status.textContent = "请先在 Find 输入明确条件并找到候选。"; return; }
  button.disabled = true; aiPending.set(kind, snapshot.key);
  status.textContent = "正在分析，最多等待45秒；你可以继续浏览和查看推荐。";
  try {
    const result = aiCache.get(cacheKey) || await api(`/api/ai/${kind}`, { ...snapshot.payload, consent: true }, 45000);
    if (generation !== aiGeneration || kind !== "stock" && !state?.consent) return;
    if (aiSnapshot(kind).key !== snapshot.key) { status.textContent = "选择已变化，本次结果不再采用；请按新条件重新分析。"; return; }
    if (!validAIResult(result, kind, snapshot)) throw new Error("大模型结果结构无效，请重试。");
    if (kind === "match") {
      result.analysis.matches = snapshot.payload.ids.map((id) => result.analysis.matches.find((item) => item.id === id));
    }
    const description = aiDescription(kind, result.analysis);
    if (kind === "match") {
      const matches = result.analysis.matches;
      if (currentPage === "terminal") {
        const items = selected.map((product) => {
          const item = matches.find((match) => match.id === product.id);
          return { ...product, reasons: [...product.reasons.filter((reason) => !reason.startsWith("大模型参考：")), `大模型参考：${item.reason}`] };
        });
        updateSelectionReasons(items);
      }
    }
    aiCache.set(cacheKey, result);
    document.querySelector(`#ai-${kind}-result`).textContent = description;
    status.textContent = "大模型结果已通过结构校验，仅供参考。同一组数据再次查看不会重复请求。";
  } catch (problem) {
    if (generation === aiGeneration && aiSnapshot(kind).key === snapshot.key)
      status.textContent = `分析未完成：${problem.message} 仍可继续浏览和使用基础推荐，请稍后重试。`;
    else console.warn("Discarded outdated AI error:", problem.message);
  }
  finally { button.disabled = false; aiPending.delete(kind); }
}));
document.querySelector("#generate-drops").addEventListener("click", () => {
  const ids = [...document.querySelectorAll("#inventory-products input:checked")].map((input) => input.value);
  if (!ids.length) { document.querySelector("#inventory-error").textContent = "请至少选择一款设计。"; return; }
  const products = state.products.filter((product) => ids.includes(product.id));
  renderDrops(document.querySelector("#inventory-drops"), products, false);
  document.querySelector("#inventory-json").textContent = JSON.stringify({ schema_version: 1, source: "existing_tags_rule_grouping", inventory_count: products.length,
    drops: state.themes.map((theme) => ({ id: theme.id, name: theme.name, product_ids: products.filter((product) => product.styles[0] === theme.id).map((product) => product.id) })).filter((drop) => drop.product_ids.length) }, null, 2);
  document.querySelector("#inventory-output").hidden = false;
});
document.querySelector("#refresh-dashboard").addEventListener("click", refreshDashboard);
document.querySelector("#reset-demo").addEventListener("click", async (event) => {
  const button = event.currentTarget; button.disabled = true;
  try {
    applyState(await api("/api/commerce/reset", { confirm: true })); exposure = null;
    await refreshDashboard(); notify("演示数据已重置。");
  } catch (problem) { notify(`重置失败：${problem.message}`); }
  finally { button.disabled = false; }
});
document.querySelector("#photos-next").addEventListener("click", () => startAnalysis());
document.querySelectorAll("[data-photo]").forEach((input) => input.addEventListener("change", () => {
  const file = input.files[0]; if (!file) return;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) { document.querySelector("#photo-error").textContent = "请选择不超过8MB的 JPG、PNG 或 WebP；之前的照片仍保留。"; input.value = ""; return; }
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
  notify("已停止等待，本次匹配仅使用问卷与演示偏好，不采用照片线索。");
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
  const task = analysis, snapshot = profile; link.setAttribute("aria-disabled", "true"); link.textContent = "请稍等，照片分析中…";
  await task.promise;
  if (analysis !== task || profile !== snapshot || currentPage !== "results") return;
  if (reportReady) location.hash = mode === "find" ? "terminal" : "recommendations";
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
      notify(`商品信息更新失败：${problem.message}；当前显示可能已过时。`);
    else console.warn("Discarded outdated catalogue error:", problem.message);
  }
  finally { pollBusy = false; }
}, 3000);
async function initialize() {
  updateConsentControls();
  try {
    applyState(await api("/api/commerce/state")); renderInventory(); renderDrops(document.querySelector("#discover-drops"), state.products, true);
    updateConsentControls(); notify(""); showPage();
  } catch (problem) { notify(`无法加载商品目录：${problem.message} 请稍后刷新页面。`); }
}
initialize();
