const photos = {};
const pages = ["home", "choice", "terminal", "fair", "dip", "photos", "preferences", "lifestyle", "results", "recommendations", "market"];
const journey = document.querySelector("#journey");
const privacyConsent = document.querySelector("#privacy-consent");
const error = document.querySelector("#form-error");
let reportReady = false;
let profileReady = false;
let profileSnapshot = null;
let revision = 0;
let mode = null;
let marketEntry = "recommendations";
let productIndex = 0;
let productAnimations = [];
let photoAnalysis = null;
const deckIndex = { preferences: 0, lifestyle: 0 };

const styles = {
  minimal: { label: "简约松弛" },
  romantic: { label: "浪漫精致" },
  bold: { label: "个性吸睛" }
};
const labels = {
  energy: { quiet: "独处充电", social: "朋友相聚", unknown: "不确定" },
  pace: { planned: "喜欢计划", spontaneous: "随心而行", unknown: "看情况" },
  occasion: { daily: "日常通勤", special: "特别时刻", social: "聚会出游", unknown: "未确定" },
  outfit: { minimal: "简单舒适", romantic: "柔和细腻", bold: "个性亮点", unknown: "说不准" },
  category: { ring: "戒指", necklace: "项链", earrings: "耳饰", unknown: "类型未确定" },
  budget: { low: "¥5,000 内", mid: "¥5,000–10,000", high: "¥10,000 以上", unknown: "预算未确定" },
  metal: { silver: "银白色", gold: "暖金色", rose: "玫瑰金", unknown: "金属色未确定" }
};
const ringShapeLabels = { round: "圆形轮廓", elongated: "纵向轮廓", geometric: "几何轮廓" };
const products = [
  { category: "ring", name: "微光 · 纤细钻戒", english: "THE DELICATE DIAMOND", price: 3680, image: "/assets/jewelry/delicate-ring.webp", description: "纤细金色戒臂托起一颗清透白钻，轻盈线条让光芒成为主角。", audience: "喜欢低调闪耀、希望日常自在搭配的人。", styles: ["minimal", "romantic"], occasions: ["daily", "special"], metals: ["gold"], scales: ["delicate"] },
  { category: "ring", name: "晨星 · 玫瑰光环钻戒", english: "THE ROSE HALO", price: 6880, image: "/assets/jewelry/rose-halo-ring.webp", description: "圆形白钻与细密钻石光环相映，玫瑰金戒臂带来柔和暖意。", audience: "喜欢温柔光泽与细腻装饰，适合纪念时刻的人。", styles: ["romantic"], occasions: ["special", "daily"], metals: ["rose"], scales: ["balanced"], shapes: ["round"] },
  { category: "ring", name: "水光 · 梨形钻戒", english: "THE PEAR HALO", price: 7680, image: "/assets/jewelry/pear-ring.webp", description: "梨形白钻与层叠光环形成流动感，银白色调清亮。", audience: "喜欢柔和曲线与醒目细节，想为特别时刻留一束光的人。", styles: ["romantic", "bold"], occasions: ["special", "social"], metals: ["silver"], scales: ["statement"], shapes: ["elongated"] },
  { category: "ring", name: "暖昼 · 金色钻戒", english: "THE GOLDEN LIGHT", price: 8980, image: "/assets/jewelry/gold-princess-ring.webp", description: "暖金色戒臂托起方形白钻，利落轮廓与温暖光泽相遇。", audience: "偏爱暖金色与清晰线条，喜欢现代简约风格的人。", styles: ["minimal", "bold"], occasions: ["daily", "special"], metals: ["gold"], scales: ["delicate", "balanced"], shapes: ["geometric"] },
  { category: "necklace", name: "星点 · 钻石项链", english: "THE LITTLE SPARK", price: 4280, image: "/assets/jewelry/solitaire-necklace.webp", description: "金色细链与单颗圆形白钻轻落颈间，呈现柔和、轻盈的光点。", audience: "偏爱温柔简约、想为通勤穿搭增添细节的人。", styles: ["minimal", "romantic"], occasions: ["daily", "special"], scales: ["delicate"] },
  { category: "earrings", name: "晨露 · 钻石耳饰", english: "THE LIGHT STUDS", price: 2880, image: "/assets/jewelry/diamond-studs.webp", description: "成对圆形白钻点亮耳畔，银白色底托轻巧，不喧宾夺主。", audience: "喜欢轻巧点缀、在日常与聚会间自在切换的人。", styles: ["minimal", "bold"], occasions: ["daily", "social"], scales: ["delicate"] },
  { category: "ring", name: "轨迹 · 造型钻戒", english: "THE SIGNATURE RING", price: 12800, image: "/assets/jewelry/geometric-ring.webp", description: "方形白钻与建筑感暖金色宽戒臂相映，呈现醒目的现代感。", audience: "喜欢有辨识度的设计、愿意用细节表达个性的人。", styles: ["bold", "romantic"], occasions: ["special", "social"], metals: ["gold"], scales: ["statement"], shapes: ["geometric"] },
  { category: "necklace", name: "心语 · 钻石吊坠", english: "THE SOFT PENDANT", price: 7280, image: "/assets/jewelry/halo-necklace.webp", description: "圆形白钻与细密光环相映，玫瑰金细链留住值得纪念的闪耀。", audience: "偏爱浪漫细节、为特别时刻寻找心意的人。", styles: ["romantic", "bold"], occasions: ["special", "social"], scales: ["balanced"] },
  { category: "earrings", name: "流光 · 线条耳饰", english: "THE GLOW EARRINGS", price: 5980, image: "/assets/jewelry/diamond-drops.webp", description: "三颗白钻沿银白色线条垂落，成对耳饰为造型带来灵动的节奏。", audience: "喜欢现代线条、想为聚会造型加入亮点的人。", styles: ["bold", "minimal"], occasions: ["social", "special"], scales: ["balanced", "statement"] }
];

function showPage() {
  let page = location.hash.slice(1) || "home";
  if (page === "insights") {
    location.replace("#results");
    return;
  }
  if (!pages.includes(page)) page = "home";
  if (page !== "home" && !privacyConsent.checked) {
    location.replace("#home");
    return;
  }
  if (!["home", "choice"].includes(page) && !mode) {
    location.replace("#choice");
    return;
  }
  if (["terminal", "fair", "dip"].includes(page) && mode !== "his") {
    location.replace("#photos");
    return;
  }
  if (page === "results" && !profileReady) {
    location.replace("#lifestyle");
    return;
  }
  if (["recommendations", "terminal", "fair", "dip", "market"].includes(page) && !reportReady) {
    location.replace(profileReady ? "#results" : "#lifestyle");
    return;
  }
  if (page === "recommendations" && mode === "his") {
    location.replace("#terminal");
    return;
  }
  document.querySelectorAll("[data-page]").forEach((section) => {
    section.hidden = section.dataset.page !== page;
  });
  document.body.dataset.mode = ["home", "choice"].includes(page) ? "" : mode;
  document.querySelector("#terminal-ticker").hidden = mode !== "his" || !reportReady || ["home", "choice"].includes(page);
  document.querySelector("#switch-mode").hidden = !mode || ["home", "choice"].includes(page);
  document.querySelector("#photos-back").href = "#choice";
  const resultsNext = document.querySelector("#results-next");
  resultsNext.href = mode === "his" ? "#terminal" : "#recommendations";
  resultsNext.removeAttribute("aria-disabled");
  resultsNext.firstChild.textContent = mode === "his" ? "查看推荐与行情 " : "看看推荐首饰 ";
  document.querySelector(mode === "his" ? "#terminal-product-slot" : "#recommendation-product-slot").append(document.querySelector("#product-display"));
  updateProduct();
  document.querySelector("#market-back").href = `#${marketEntry === "terminal" && mode === "his" ? "terminal" : "recommendations"}`;
  updateDeck("preferences");
  updateDeck("lifestyle");
  window.scrollTo(0, 0);
  document.title = `${{ home: "找到属于你的光", choice: "选择体验", terminal: "钻石行情终端", fair: "报价参考分", dip: "下跌提醒", photos: "分享照片", preferences: "珠宝偏好", lifestyle: "认识你", results: "你的风格画像", recommendations: "推荐首饰", market: "价格走势" }[page]} | ÉCLAT`;
}

function updateDeck(page) {
  const section = document.querySelector(`[data-page="${page}"]`);
  const questions = [...section.querySelectorAll(".question-card fieldset")];
  const controls = section.querySelector(".deck-controls");
  controls.hidden = false;
  questions.forEach((question, index) => { question.hidden = index !== deckIndex[page]; });
  controls.querySelector("[data-deck-status]").textContent = `${deckIndex[page] + 1} / ${questions.length}${mode === "her" ? " · 左右滑动切换" : " · 逐题选择"}`;
  controls.querySelector('[data-deck-action="previous"]').disabled = deckIndex[page] === 0;
  controls.querySelector('[data-deck-action="next"]').disabled = deckIndex[page] === questions.length - 1;
  section.querySelector(".deck-finish").hidden = deckIndex[page] !== questions.length - 1;
}

function moveDeck(page, direction) {
  const count = document.querySelectorAll(`[data-page="${page}"] .question-card fieldset`).length;
  deckIndex[page] = Math.max(0, Math.min(count - 1, deckIndex[page] + direction));
  updateDeck(page);
}

window.addEventListener("hashchange", showPage);
showPage();

document.querySelector("#start-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (privacyConsent.checked) location.hash = "choice";
});
document.querySelectorAll("[data-mode-choice]").forEach((button) => {
  button.addEventListener("click", () => {
    if (mode !== button.dataset.modeChoice) {
      mode = button.dataset.modeChoice;
      reportReady = false;
      profileReady = false;
      revision += 1;
      deckIndex.preferences = 0;
      deckIndex.lifestyle = 0;
    }
    location.hash = "photos";
  });
});
document.querySelectorAll("[data-market-entry]").forEach((link) => {
  link.addEventListener("click", () => { marketEntry = link.dataset.marketEntry; });
});
privacyConsent.addEventListener("change", () => {
  reportReady = false;
  profileReady = false;
  revision += 1;
  if (!privacyConsent.checked) invalidatePhotoAnalysis();
});

journey.addEventListener("change", () => { reportReady = false; profileReady = false; revision += 1; });
for (const page of ["preferences", "lifestyle"]) {
  const section = document.querySelector(`[data-page="${page}"]`);
  section.querySelectorAll("[data-deck-action]").forEach((button) => {
    button.addEventListener("click", () => moveDeck(page, button.dataset.deckAction === "next" ? 1 : -1));
  });
  const card = section.querySelector(".question-card");
  card.addEventListener("change", (event) => {
    if (mode === "her" && event.target.matches('input[type="radio"]')) moveDeck(page, 1);
  });
  let start = null;
  let suppressClick = false;
  card.addEventListener("pointerdown", (event) => {
    if (mode === "her") start = { x: event.clientX, y: event.clientY };
  });
  card.addEventListener("pointerup", (event) => {
    if (!start || mode !== "her") return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    start = null;
    if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy)) {
      suppressClick = true;
      moveDeck(page, dx < 0 ? 1 : -1);
      setTimeout(() => { suppressClick = false; }, 0);
    }
  });
  card.addEventListener("pointercancel", () => { start = null; });
  card.addEventListener("click", (event) => {
    if (suppressClick) { event.preventDefault(); event.stopPropagation(); }
  }, true);
}

const referencePrice = 3957;
const previousPrice = 3987;
const offerPrice = document.querySelector("#offer-price");
offerPrice.addEventListener("input", () => {
  const score = document.querySelector("#fair-score");
  const explanation = document.querySelector("#score-explanation");
  if (!offerPrice.value) {
    score.textContent = "— / 100";
    explanation.textContent = "填写报价后，与下方快照比较。";
    return;
  }
  const value = Number(offerPrice.value);
  if (!Number.isFinite(value) || value < 1 || value > 1000000) {
    score.textContent = "— / 100";
    explanation.textContent = "请输入 1 至 1,000,000 美元的有效报价。";
    return;
  }
  const difference = (value / referencePrice - 1) * 100;
  const points = Math.max(0, Math.min(100, Math.round(50 - difference / 2)));
  score.textContent = `${points} / 100`;
  const comparison = difference === 0 ? "报价与参考价相同" : `报价较参考价${difference < 0 ? "低" : "高"} ${Math.abs(difference).toFixed(1)}%`;
  explanation.textContent = `${comparison}；参考价得 50 分，低 1% 加 0.5 分（限 0–100）。`;
});
const dipThreshold = document.querySelector("#dip-threshold");
function updateDip() {
  const change = (previousPrice - referencePrice) / previousPrice * 100;
  const triggered = change >= Number(dipThreshold.value);
  document.querySelector("#dip-status").textContent = triggered ? "阈值已达到" : "阈值未达到";
  document.querySelector("#dip-explanation").textContent = `12 月快照较 11 月下降约 ${change.toFixed(2)}%，仅作历史快照比较。`;
}
dipThreshold.addEventListener("change", updateDip);
updateDip();

function updateProduct() {
  productAnimations.forEach((animation) => animation.cancel());
  productAnimations = [];
  document.querySelectorAll("#products .is-leaving").forEach((card) => card.classList.remove("is-leaving"));
  const cards = [...document.querySelectorAll("#products article")];
  if (!cards.length) {
    document.querySelector("#product-status").textContent = "0 / 0";
    document.querySelector("#product-prev").disabled = true;
    document.querySelector("#product-next").disabled = true;
    return;
  }
  cards.forEach((card, index) => {
    const position = (index - productIndex + cards.length) % cards.length;
    card.hidden = mode !== "her" && position !== 0;
    card.dataset.stackPosition = position;
    card.setAttribute("aria-hidden", position !== 0 ? "true" : "false");
  });
  document.querySelector("#product-status").textContent = `${productIndex + 1} / ${cards.length}`;
  document.querySelector("#product-prev").disabled = productIndex === 0;
  document.querySelector("#product-next").disabled = productIndex >= cards.length - 1;
}
function moveProduct(direction, dragX = 0) {
  const cards = [...document.querySelectorAll("#products article")];
  const nextIndex = Math.max(0, Math.min(cards.length - 1, productIndex + direction));
  if (nextIndex === productIndex || !cards.length) return;
  const outgoing = cards[productIndex];
  productIndex = nextIndex;
  updateProduct();
  if (mode !== "her" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const incoming = cards[productIndex];
  outgoing.classList.add("is-leaving");
  const exit = outgoing.animate([
    { transform: `translateX(${dragX}px) rotate(${dragX / 30}deg)`, opacity: 1 },
    { transform: `translateX(${direction * -110}%) rotate(${direction * -8}deg)`, opacity: 0 }
  ], { duration: 360, easing: "cubic-bezier(.22,.7,.25,1)" });
  exit.onfinish = () => outgoing.classList.remove("is-leaving");
  const enter = incoming.animate([
    { transform: `translateX(${direction * 18}px) scale(.97)`, opacity: .8 },
    { transform: "translateX(0) scale(1)", opacity: 1 }
  ], { duration: 360, easing: "cubic-bezier(.22,.7,.25,1)" });
  productAnimations = [exit, enter];
}
document.querySelector("#product-prev").addEventListener("click", () => moveProduct(-1));
document.querySelector("#product-next").addEventListener("click", () => moveProduct(1));
let productSwipeStart = null;
const productDeck = document.querySelector("#products");
productDeck.addEventListener("pointerdown", (event) => {
  if (mode !== "her" || !event.isPrimary || event.button !== 0 || productDeck.children.length < 2) return;
  if (productAnimations.length) updateProduct();
  const card = productDeck.querySelector('[data-stack-position="0"]');
  if (!card) return;
  productSwipeStart = { x: event.clientX, y: event.clientY, pointerId: event.pointerId, card, dragging: false };
  productDeck.setPointerCapture(event.pointerId);
});
productDeck.addEventListener("pointermove", (event) => {
  if (!productSwipeStart || event.pointerId !== productSwipeStart.pointerId) return;
  const dx = event.clientX - productSwipeStart.x;
  const dy = event.clientY - productSwipeStart.y;
  if (!productSwipeStart.dragging && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
    productSwipeStart.dragging = true;
    productSwipeStart.card.classList.add("is-dragging");
  }
  if (productSwipeStart.dragging) {
    const offset = Math.max(-180, Math.min(180, dx));
    productSwipeStart.card.style.setProperty("--drag-x", `${offset}px`);
    productSwipeStart.card.style.setProperty("--drag-rotation", `${offset / 30}deg`);
  }
});
productDeck.addEventListener("pointerup", (event) => {
  if (!productSwipeStart || event.pointerId !== productSwipeStart.pointerId) return;
  const dx = event.clientX - productSwipeStart.x;
  const dy = event.clientY - productSwipeStart.y;
  const { card, dragging } = productSwipeStart;
  productSwipeStart = null;
  card.classList.remove("is-dragging");
  card.style.removeProperty("--drag-x");
  card.style.removeProperty("--drag-rotation");
  if (dragging && Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy)) moveProduct(dx < 0 ? 1 : -1, Math.max(-180, Math.min(180, dx)));
});
function cancelProductSwipe(event) {
  if (!productSwipeStart || event.pointerId !== productSwipeStart.pointerId) return;
  productSwipeStart.card.classList.remove("is-dragging");
  productSwipeStart.card.style.removeProperty("--drag-x");
  productSwipeStart.card.style.removeProperty("--drag-rotation");
  productSwipeStart = null;
}
productDeck.addEventListener("pointercancel", cancelProductSwipe);
productDeck.addEventListener("lostpointercapture", cancelProductSwipe);

function updatePhotoAnalysisStatus() {
  document.querySelectorAll(".photo-analysis-status").forEach((status) => {
    status.hidden = !photoAnalysis;
    if (!photoAnalysis) return;
    const message = {
      pending: location.hash === "#results"
        ? "照片正在分析，请稍等。你可以先阅读问卷画像。"
        : "照片正在后台分析，你可以继续答题。",
      ready: "照片分析已完成，将结合问卷生成推荐。",
      error: `照片分析失败：${photoAnalysis.error}`
    }[photoAnalysis.state];
    status.querySelector("span").textContent = message;
    status.querySelector("button").hidden = photoAnalysis.state !== "error";
  });
}

function invalidatePhotoAnalysis() {
  if (photoAnalysis?.state === "pending") photoAnalysis.controller.abort();
  photoAnalysis = null;
  updatePhotoAnalysisStatus();
}

function validPhotoResult(result, selectedPhotos) {
  if (!result || typeof result !== "object" || result.schema_version !== 1 ||
      !["minimal", "romantic", "bold", "unknown"].includes(result.style) ||
      !["delicate", "balanced", "statement", "unknown"].includes(result.design_scale) ||
      !["round", "elongated", "geometric", "unknown"].includes(result.ring_shape) ||
      typeof result.suggestion !== "string" || !result.suggestion.trim() ||
      !result.observations || typeof result.observations !== "object") return false;
  const uploaded = new Set(selectedPhotos.map(([kind]) => kind));
  if (!uploaded.has("hand") && result.ring_shape !== "unknown") return false;
  if (!uploaded.has("face") && !uploaded.has("body") && result.style !== "unknown") return false;
  return ["hand", "face", "body"].every((kind) =>
    uploaded.has(kind)
      ? typeof result.observations[kind] === "string" && result.observations[kind].trim().length > 0
      : result.observations[kind] === null
  );
}

function startPhotoAnalysis(retry = false) {
  const selectedPhotos = Object.entries(photos);
  if (!selectedPhotos.length || !privacyConsent.checked) return null;
  if (photoAnalysis && !(retry && photoAnalysis.state === "error")) return photoAnalysis;

  const controller = new AbortController();
  const task = { controller, state: "pending", error: null, promise: null };
  photoAnalysis = task;
  updatePhotoAnalysisStatus();
  task.promise = (async () => {
    try {
      const body = new FormData();
      selectedPhotos.forEach(([kind, photo]) => body.append(kind, photo.file));
      body.append("consent", "yes");
      const response = await fetch("/api/analyze-photos", { method: "POST", body, signal: controller.signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "照片分析失败，请重试。");
      if (!validPhotoResult(result, selectedPhotos)) throw new Error("照片分析结果格式无效，请重试。");
      task.state = "ready";
      return { result };
    } catch (problem) {
      task.state = "error";
      task.error = problem instanceof TypeError ? "无法连接照片分析服务，请检查网络。"
        : problem instanceof Error && problem.name !== "AbortError" ? problem.message
        : "照片分析已取消，请重新开始。";
      return { error: task.error };
    } finally {
      if (photoAnalysis === task) updatePhotoAnalysisStatus();
    }
  })();
  return task;
}

document.querySelector("#photos-next").addEventListener("click", () => { startPhotoAnalysis(); });
document.querySelectorAll(".retry-photo-analysis").forEach((button) => {
  button.addEventListener("click", () => {
    error.textContent = "";
    const task = startPhotoAnalysis(true);
    if (task && profileReady && profileSnapshot) finishPhotoReport(task, profileSnapshot);
  });
});
document.querySelectorAll("[data-photo]").forEach((input) => {
  input.addEventListener("change", () => {
    const type = input.dataset.photo;
    const file = input.files[0];
    if (!file) return;
    const photoError = document.querySelector("#photo-error");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
      photoError.textContent = "请选择不超过 8 MB 的 JPG、PNG 或 WebP 图片。之前的照片（如有）仍然保留。";
      input.value = "";
      return;
    }
    photoError.textContent = "";
    invalidatePhotoAnalysis();
    if (photos[type]?.url) URL.revokeObjectURL(photos[type].url);
    photos[type] = { file, url: URL.createObjectURL(file) };
    const tile = document.querySelector(`#upload-${type}`);
    tile.style.backgroundImage = `url("${photos[type].url}")`;
    tile.classList.add("has-image");
  });
});

document.querySelector("#clear-photos").addEventListener("click", () => {
  invalidatePhotoAnalysis();
  document.querySelectorAll("[data-photo]").forEach((input) => {
    const type = input.dataset.photo;
    if (photos[type]?.url) URL.revokeObjectURL(photos[type].url);
    delete photos[type];
    input.value = "";
    const tile = document.querySelector(`#upload-${type}`);
    tile.style.backgroundImage = "";
    tile.classList.remove("has-image");
  });
  reportReady = false;
  profileReady = false;
  revision += 1;
  document.querySelector("#photo-error").textContent = "";
});

function inBudget(product, budget) {
  if (budget === "low") return product.price <= 5000;
  if (budget === "mid") return product.price > 5000 && product.price <= 10000;
  if (budget === "high") return product.price > 10000;
  return false;
}

function renderResults(answers, vision) {
  const energyCode = { quiet: "Q", social: "S", unknown: "?" }[answers.energy];
  const paceCode = { planned: "P", spontaneous: "F", unknown: "?" }[answers.pace];
  const typeNames = {
    QP: "安静而有序", QF: "自在的慢生活", SP: "热情而有序", SF: "随心的探索者"
  };
  const typeKey = energyCode + paceCode;
  const style = answers.style !== "unknown" ? answers.style : answers.outfit;
  document.querySelector("#profile-code").textContent = `${energyCode} / ${paceCode}`;
  document.querySelector("#profile-title").textContent = typeNames[typeKey] || "自由探索中";
  const energyText = { quiet: "你倾向于在独处中充电", social: "你喜欢和朋友一起探索", unknown: "你的相处方式还在探索中" }[answers.energy];
  const paceText = { planned: "也喜欢为生活留一份计划", spontaneous: "也享受顺其自然的节奏", unknown: "生活节奏可以随时由你定义" }[answers.pace];
  document.querySelector("#profile-description").textContent = `${energyText}，${paceText}。这份小画像只是一种灵感，不必被它定义。`;
  const rhythm = {
    quiet: "你选择了独处充电，或许更享受留给自己的安静时刻。",
    social: "你选择了与朋友探索，相聚和新体验是你休息日的一种可能。",
    unknown: "你还没有确定偏好的休息方式，可以自在尝试不同节奏。"
  };
  const pace = {
    planned: "面对新计划，你更倾向提前安排。",
    spontaneous: "面对新计划，你更倾向随心调整。",
    unknown: "生活节奏没有固定答案，按当下的心情选择就好。"
  };
  const inspiration = {
    minimal: "根据你的风格或穿搭回答，可以试试线条干净、轻盈的钻石设计。",
    romantic: "根据你的风格或穿搭回答，可以留意柔和轮廓和细腻的钻石点缀。",
    bold: "根据你的风格或穿搭回答，可以探索有辨识度的造型和更醒目的光芒。",
    unknown: "风格尚未确定，可以从不同轮廓中慢慢发现喜欢的细节。"
  };
  const occasion = {
    daily: "日常通勤时，可以优先考虑舒适、容易搭配的款式。",
    special: "特别时刻可以尝试更有仪式感的设计。",
    social: "聚会出游时，可以用一件亮点首饰呼应穿搭。",
    unknown: "佩戴场景不限，适合按心情自由切换。"
  };
  document.querySelector("#profile-rhythm").textContent = `${rhythm[answers.energy]} ${pace[answers.pace]}`;
  document.querySelector("#profile-inspiration").textContent = `${inspiration[style] || inspiration.unknown} ${occasion[answers.occasion]}`;
  document.querySelector("#detail-occasion").textContent = labels.occasion[answers.occasion];
  document.querySelector("#detail-outfit").textContent = labels.outfit[answers.outfit];
  document.querySelector("#detail-style").textContent = `${styles[answers.style]?.label || "风格未确定"} · ${labels.metal[answers.metal]}`;
  document.querySelector("#detail-preferences").textContent = `${labels.category[answers.category]} · ${labels.budget[answers.budget]}`;
  for (const kind of ["hand", "face", "body"]) {
    document.querySelector(`#detail-${kind}`).textContent = vision?.observations[kind] || (photos[kind] ? (photoAnalysis?.state === "error" ? "分析失败，请重试" : "分析中，请稍等") : "未上传");
  }
  const comparison = document.querySelector("#detail-style-comparison");
  if (!vision) {
    comparison.textContent = Object.keys(photos).length
      ? (photoAnalysis?.state === "error" ? "照片分析失败，暂无法对照" : "照片分析中，请稍等")
      : "未上传照片，无法对照";
  } else if (vision.style === "unknown" || style === "unknown") {
    comparison.textContent = "照片或问卷风格线索不足，暂无法对照";
  } else {
    const source = answers.style !== "unknown" ? "问卷偏好" : "问卷穿搭";
    comparison.textContent = `${source}：${styles[style].label}；照片：${styles[vision.style].label}。${style === vision.style ? "两者一致。" : "两者不同，风格匹配优先参考问卷。"}照片线索仅供参考。`;
  }
  document.querySelector("#detail-suggestion").textContent = vision
    ? `${vision.suggestion}${ringShapeLabels[vision.ring_shape] ? ` · 可尝试${ringShapeLabels[vision.ring_shape]}戒指` : ""}`
    : Object.keys(photos).length ? (photoAnalysis?.state === "error" ? "分析失败，请重试" : "照片分析中，请稍等") : "未上传照片，仅根据问卷匹配";

  const candidates = products.filter((product) =>
    (answers.category === "unknown" || product.category === answers.category) &&
    (answers.budget === "unknown" || inBudget(product, answers.budget))
  );
  const ranked = candidates.map((product, index) => {
    let score = 0;
    const reasons = [];
    if (answers.category !== "unknown") reasons.push(`所选${labels.category[answers.category]}`);
    if (answers.budget !== "unknown") reasons.push("符合所选预算");
    if (product.styles.includes(style)) { score += 3; reasons.push(`呼应${styles[style].label}风格`); }
    if (product.occasions.includes(answers.occasion)) { score += 2; reasons.push(`适合${labels.occasion[answers.occasion]}`); }
    if (answers.metal !== "unknown" && product.metals?.includes(answers.metal)) {
      score += 4;
      reasons.push(`呼应${labels.metal[answers.metal]}偏好`);
    }
    if (vision && vision.design_scale !== "unknown" && product.scales?.includes(vision.design_scale)) {
      score += 2;
      reasons.push("呼应照片搭配灵感");
    }
    if (vision && vision.ring_shape !== "unknown" && product.shapes?.includes(vision.ring_shape)) {
      score += 3;
      reasons.push(`呼应照片建议的${ringShapeLabels[vision.ring_shape]}`);
    }
    if (vision && vision.style !== "unknown" && product.styles.includes(vision.style)) {
      score += 1;
      reasons.push("呼应照片中的穿搭风格");
    }
    return { ...product, score, reasons, index };
  }).sort((a, b) => b.score - a.score || a.index - b.index);
  const chosen = answers.category === "unknown"
    ? ranked.filter((product, index) => ranked.findIndex((item) => item.category === product.category) === index).slice(0, 3)
    : ranked.slice(0, 3);
  const selection = [answers.category !== "unknown" ? labels.category[answers.category] : "多种首饰", answers.budget !== "unknown" ? labels.budget[answers.budget] : "预算不限"].join(" · ");
  document.querySelector("#recommendation-summary").textContent = `${selection}，结合问卷${vision ? "与照片搭配线索" : ""}排序。左右滑动逐款查看。`;
  const empty = document.querySelector("#product-empty");
  empty.hidden = chosen.length > 0;
  empty.textContent = chosen.length ? "" : `示意库暂无符合「${selection}」的款式，请调整类型或预算后重新生成。`;
  document.querySelector("#products").replaceChildren(...chosen.map((product, index) => {
    const article = document.createElement("article");
    article.dataset.category = product.category;
    article.dataset.price = product.price;
    const reason = product.reasons.length ? product.reasons.join("、") : "探索不同的佩戴可能";
    article.innerHTML = `<div class="product-image"><span class="product-badge">${index === 0 ? "YOUR FIRST PICK" : "FOR YOUR MOMENT"}</span></div><div class="product-info"><span class="product-type">${product.english}</span><h3>${product.name}</h3><div class="product-description"><span class="product-detail-label">设计美感</span>${product.description}<span class="product-detail-label">适合人群</span>${product.audience}<span class="product-reason">推荐理由：${reason}</span></div><div class="product-bottom"><strong>¥${product.price.toLocaleString("zh-CN")}</strong><span>示意价格</span></div></div>`;
    article.querySelector(".product-image").style.backgroundImage = `url("${product.image}")`;
    return article;
  }));
  productIndex = 0;
  updateProduct();
}

async function finishPhotoReport(task, snapshot) {
  const result = await task.promise;
  if (!profileReady || revision !== snapshot.revision || photoAnalysis !== task) return;
  if (!result.error) {
    renderResults(snapshot.answers, result.result);
    reportReady = true;
  } else {
    renderResults(snapshot.answers, null);
  }
  updatePhotoAnalysisStatus();
}

journey.addEventListener("submit", (event) => {
  event.preventDefault();
  error.textContent = "";
  const answers = Object.fromEntries(new FormData(journey));
  if (!privacyConsent.checked) {
    error.textContent = "请先返回首页同意隐私说明。";
    return;
  }
  const task = startPhotoAnalysis();
  profileSnapshot = { answers, revision };
  profileReady = true;
  reportReady = !task;
  renderResults(answers, null);
  location.hash = "results";
  updatePhotoAnalysisStatus();
  if (task) finishPhotoReport(task, profileSnapshot);
});

document.querySelector("#results-next").addEventListener("click", async (event) => {
  if (event.currentTarget.getAttribute("aria-disabled") === "true") {
    event.preventDefault();
    return;
  }
  if (reportReady) return;
  event.preventDefault();
  const task = photoAnalysis;
  const snapshot = profileSnapshot;
  if (!task || !snapshot || task.state === "error") {
    updatePhotoAnalysisStatus();
    return;
  }
  const link = event.currentTarget;
  link.setAttribute("aria-disabled", "true");
  link.firstChild.textContent = "请稍等，照片分析中 ";
  await task.promise;
  if (profileSnapshot !== snapshot || photoAnalysis !== task || location.hash !== "#results") return;
  link.removeAttribute("aria-disabled");
  link.firstChild.textContent = mode === "his" ? "查看推荐与行情 " : "看看推荐首饰 ";
  if (reportReady && profileReady) {
    location.hash = mode === "his" ? "terminal" : "recommendations";
  }
});
