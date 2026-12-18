const categoryDetails = {
  recipes: { label: "Рецепт", icon: "♨", className: "recipes" },
  movies: { label: "Хочу посмотреть", icon: "▹", className: "movies" },
  other: { label: "Заметка", icon: "✳", className: "other" },
};

const LEGACY_STORAGE_KEY = "svoe-library-items";
const authScreen = document.querySelector("#auth-screen");
const appShell = document.querySelector("#app-shell");
const authForm = document.querySelector("#auth-form");
const authMessage = document.querySelector("#auth-message");
const authSubmit = document.querySelector("#auth-submit");
const searchInput = document.querySelector("#search-input");
const cardGrid = document.querySelector("#card-grid");
const addDialog = document.querySelector("#add-dialog");
const addForm = document.querySelector("#add-form");
const entryText = document.querySelector("#entry-text");
const entryImage = document.querySelector("#entry-image");
const analyzeButton = document.querySelector("#analyze-button");
const saveButton = document.querySelector("#save-button");
const aiStatus = document.querySelector("#ai-status");
const aiPreview = document.querySelector("#ai-preview");
const detailDialog = document.querySelector("#detail-dialog");

let client;
let currentUser;
let items = [];
let activeCategory = "all";
let sortNewestFirst = true;
let preparedCard;
let pendingImageData;
let editingItemId;
let removeExistingImage = false;
let loadSequence = 0;

function isConfigured() {
  return window.SUPABASE_URL
    && window.SUPABASE_ANON_KEY
    && !window.SUPABASE_URL.includes("YOUR-PROJECT")
    && !window.SUPABASE_ANON_KEY.includes("YOUR_SUPABASE");
}

function showAuthMessage(message, isError = true) {
  authMessage.textContent = message;
  authMessage.classList.toggle("message-error", isError);
}

function showApp(user) {
  currentUser = user;
  authScreen.classList.add("hidden");
  appShell.classList.remove("hidden");
  document.querySelector("#load-status").classList.add("hidden");
  void refreshItems();
}

function showLogin() {
  currentUser = undefined;
  items = [];
  appShell.classList.add("hidden");
  authScreen.classList.remove("hidden");
  cardGrid.replaceChildren();
  render();
}

async function refreshItems() {
  if (!currentUser || !client) return;
  const sequence = ++loadSequence;
  const status = document.querySelector("#load-status");
  status.textContent = "Загружаю библиотеку из облака…";
  status.classList.remove("hidden");

  let data;
  let error;
  try {
    ({ data, error } = await client
      .from("items")
      .select("id, category, title, summary, source_text, detail_sections, tags, source_url, image_path, created_at")
      .eq("user_id", currentUser.id)
      .order("created_at", { ascending: false }));
  } catch (requestError) {
    if (sequence !== loadSequence) return;
    console.error("Could not load cloud library:", requestError);
    status.textContent = "Не удалось связаться с облаком. Проверь подключение и повтори загрузку.";
    return;
  }

  if (sequence !== loadSequence) return;
  if (error) {
    console.error("Could not load cloud library:", error);
    status.textContent = "Не удалось загрузить библиотеку. Проверьте подключение и настройки Supabase.";
    return;
  }

  const rows = data ?? [];
  let migrationMessage = "";
  try {
    const hasLegacyItems = localStorage.getItem(LEGACY_STORAGE_KEY) !== null;
    await migrateLegacyItems();
    if (sequence !== loadSequence) return;
    if (hasLegacyItems) {
      ({ data, error } = await client
        .from("items")
        .select("id, category, title, summary, source_text, detail_sections, tags, source_url, image_path, created_at")
        .eq("user_id", currentUser.id)
        .order("created_at", { ascending: false }));
      if (error) throw error;
    }
  } catch (migrationError) {
    console.error("Could not migrate browser-saved cards:", migrationError);
    migrationMessage = "Облачные карточки загружены, но не все старые находки удалось перенести. Исходные данные оставлены в этом браузере; повтори загрузку позже.";
    try {
      ({ data, error } = await client
        .from("items")
        .select("id, category, title, summary, source_text, detail_sections, tags, source_url, image_path, created_at")
        .eq("user_id", currentUser.id)
        .order("created_at", { ascending: false }));
      if (error) throw error;
    } catch (reloadError) {
      console.error("Could not reload items after migration:", reloadError);
      data = rows;
    }
  }

  const currentRows = data ?? rows;
  const signedImages = await Promise.all(currentRows.map(async (row) => {
    if (!row.image_path) return [row.id, ""];
    try {
      const { data: signed, error: signedError } = await client.storage
        .from("item-images")
        .createSignedUrl(row.image_path, 3600);
      if (signedError) {
        console.error("Could not create a private image link:", signedError);
        return [row.id, ""];
      }
      return [row.id, signed.signedUrl];
    } catch (signedError) {
      console.error("Could not create a private image link:", signedError);
      return [row.id, ""];
    }
  }));
  if (sequence !== loadSequence) return;
  const imageUrls = new Map(signedImages);

  items = currentRows.map((row) => ({
    id: row.id,
    category: row.category,
    title: row.title,
    text: row.source_text,
    summary: row.summary,
    details: Array.isArray(row.detail_sections) ? row.detail_sections : [],
    tags: Array.isArray(row.tags) ? row.tags : [],
    sourceUrl: row.source_url ?? "",
    imagePath: row.image_path ?? "",
    image: imageUrls.get(row.id) ?? "",
    date: row.created_at,
  }));
  if (migrationMessage) {
    status.textContent = migrationMessage;
    status.classList.remove("hidden");
  } else {
    status.classList.add("hidden");
  }
  render();
}

async function migrateLegacyItems() {
  const saved = localStorage.getItem(LEGACY_STORAGE_KEY);
  if (!saved) return;
  let legacyItems;
  try {
    legacyItems = JSON.parse(saved);
  } catch (error) {
    console.error("Previous browser data is not valid JSON:", error);
    throw new Error("Старые локальные данные повреждены; исходное хранилище оставлено без изменений.");
  }
  if (!Array.isArray(legacyItems)) {
    throw new Error("Формат старых локальных данных не распознан; исходные данные сохранены.");
  }

  for (const [index, item] of legacyItems.entries()) {
    if (!item || String(item.id ?? "").startsWith("sample-")) continue;
    const legacyId = String(item.id ?? `legacy-${index}`);
    const { data: existing, error: lookupError } = await client
      .from("items")
      .select("id")
      .eq("user_id", currentUser.id)
      .eq("legacy_id", legacyId)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (existing) continue;

    let imagePath = "";
    try {
      if (typeof item.image === "string" && item.image.startsWith("data:image/")) {
        const imageBlob = await fetch(item.image).then((response) => response.blob());
        if (imageBlob.size > 2 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(imageBlob.type)) {
          throw new Error(`Скриншот старой карточки «${item.title ?? "без названия"}» имеет неподдерживаемый тип или размер.`);
        }
        const file = new File([imageBlob], "legacy-image", { type: imageBlob.type });
        imagePath = await uploadImage(file);
      }

      const sourceText = typeof item.text === "string" ? item.text : "";
      const sourceUrl = sourceText.match(/https?:\/\/\S+/i)?.[0] ?? "";
      const { error: insertError } = await client.from("items").insert({
        user_id: currentUser.id,
        legacy_id: legacyId,
        category: categoryDetails[item.category] ? item.category : "other",
        title: String(item.title || "Сохранённая находка").slice(0, 120),
        summary: sourceText.slice(0, 500),
        source_text: sourceText,
        detail_sections: [],
        tags: typeof item.tag === "string" && item.tag ? [item.tag.slice(0, 40)] : [],
        source_url: sourceUrl,
        image_path: imagePath || null,
        ...(Number.isFinite(Date.parse(item.date)) ? { created_at: new Date(item.date).toISOString() } : {}),
      });
      if (insertError) throw insertError;
    } catch (error) {
      if (imagePath) {
        const { error: cleanupError } = await client.storage.from("item-images").remove([imagePath]);
        if (cleanupError) console.error("Could not clean up an unused migrated image:", cleanupError);
      }
      throw error;
    }
  }

  localStorage.removeItem(LEGACY_STORAGE_KEY);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function formatDate(value) {
  return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" }).format(new Date(value));
}

function matchesSearch(item, query) {
  const detailText = item.details.map((detail) => `${detail.label} ${detail.value}`).join(" ");
  return `${item.title} ${item.text} ${item.summary} ${detailText} ${(item.tags ?? []).join(" ")}`
    .toLocaleLowerCase("ru")
    .includes(query);
}

function getVisibleItems() {
  const query = searchInput.value.trim().toLocaleLowerCase("ru");
  return items
    .filter((item) => activeCategory === "all" || item.category === activeCategory)
    .filter((item) => !query || matchesSearch(item, query))
    .sort((a, b) => sortNewestFirst
      ? new Date(b.date).getTime() - new Date(a.date).getTime()
      : new Date(a.date).getTime() - new Date(b.date).getTime());
}

function renderCard(item) {
  const details = categoryDetails[item.category] ?? categoryDetails.other;
  const image = item.image ? `<img class="card-image" src="${escapeHtml(item.image)}" alt="" />` : "";
  const tags = item.tags.length
    ? item.tags.map((tag) => `<span class="card-tag">${escapeHtml(tag)}</span>`).join(" · ")
    : "Сохранено в облако";
  const sections = item.details.slice(0, 3).map((detail) => `
    <li><b>${escapeHtml(detail.label)}</b>${detail.value ? ` — ${escapeHtml(detail.value)}` : ""}</li>
  `).join("");
  const actions = `
    <button class="open-card" type="button" data-edit-item="${escapeHtml(item.id)}" aria-label="Редактировать ${escapeHtml(item.title)}">Изменить</button>
    <button class="delete-card" type="button" data-delete-item="${escapeHtml(item.id)}" aria-label="Удалить ${escapeHtml(item.title)}">Удалить</button>
  `;

  return `
    <article class="item-card">
      ${image}
      <div class="card-body">
        <div class="card-topline">
          <span class="category-pill ${details.className}">${details.icon} ${details.label}</span>
          <span class="card-date">${formatDate(item.date)}</span>
        </div>
        <h3>${escapeHtml(item.title)}</h3>
        <p class="card-description">${escapeHtml(item.summary || item.text || "Сохранённая находка.")}</p>
        ${sections ? `<ul class="item-details">${sections}</ul>` : ""}
        <div class="card-meta">
          <span class="card-tag">${item.image ? '<span class="attachment-mark">▧ Скриншот · </span>' : ""}${tags}</span>
          <div class="card-actions">${actions}<button class="open-card" type="button" data-open-item="${escapeHtml(item.id)}">Открыть <span>→</span></button></div>
        </div>
      </div>
    </article>
  `;
}

function render() {
  if (!searchInput || !cardGrid) return;
  const visibleItems = getVisibleItems();
  cardGrid.innerHTML = visibleItems.map(renderCard).join("");
  cardGrid.classList.toggle("hidden", visibleItems.length === 0);
  document.querySelector("#empty-state").classList.toggle("hidden", visibleItems.length > 0);

  const counts = {
    all: items.length,
    recipes: items.filter((item) => item.category === "recipes").length,
    movies: items.filter((item) => item.category === "movies").length,
    other: items.filter((item) => item.category === "other").length,
  };
  document.querySelector("#all-count").textContent = counts.all;
  document.querySelector("#recipes-count").textContent = counts.recipes;
  document.querySelector("#movies-count").textContent = counts.movies;
  document.querySelector("#other-count").textContent = counts.other;
  document.querySelector("#stat-total").textContent = counts.all;
  document.querySelector("#stat-recipes").textContent = counts.recipes;
  document.querySelector("#stat-movies").textContent = counts.movies;

  const labels = { all: "Все находки", recipes: "Рецепты", movies: "Фильмы", other: "Другое" };
  const currentLabel = labels[activeCategory];
  document.querySelector("#crumb-category").textContent = currentLabel;
  document.querySelector("#list-title").textContent = activeCategory === "all" ? "Недавно добавлено" : currentLabel;
  document.querySelector("#list-description").textContent = activeCategory === "all"
    ? "Твои сохранённые находки, всегда под рукой."
    : `Все сохранённые материалы в категории «${currentLabel.toLocaleLowerCase("ru")}».`;
  document.querySelector("#page-title").textContent = activeCategory === "all"
    ? "Всё, что хочется сохранить."
    : `${currentLabel} — в одном месте.`;
  document.querySelector("#empty-title").textContent = searchInput.value.trim() ? "Ничего не нашлось" : "Пока здесь пусто";
  document.querySelector("#empty-description").textContent = searchInput.value.trim()
    ? "Попробуй изменить запрос или выбрать другую категорию."
    : "Сохрани первую находку — и она будет ждать тебя здесь.";
  document.querySelector("#empty-add").classList.toggle("hidden", Boolean(searchInput.value.trim()));
}

function resetDraft() {
  addForm.reset();
  preparedCard = undefined;
  pendingImageData = undefined;
  editingItemId = undefined;
  removeExistingImage = false;
  document.querySelector("#entry-text").readOnly = false;
  document.querySelector("#dialog-title").textContent = "Сохраним это.";
  document.querySelector("#dialog-eyebrow").textContent = "НОВАЯ НАХОДКА";
  document.querySelector("#file-name").textContent = "Прикрепить скриншот";
  document.querySelector("#image-preview-wrap").classList.add("hidden");
  aiPreview.classList.add("hidden");
  saveButton.classList.add("hidden");
  saveButton.innerHTML = "Сохранить в облако <span>→</span>";
  analyzeButton.classList.remove("hidden");
  analyzeButton.disabled = false;
  aiStatus.textContent = "Для обработки текстов и изображений используется Gemini. Перед сохранением можно поправить результат.";
  aiStatus.classList.remove("status-error");
}

function openAddDialog() {
  resetDraft();
  addDialog.showModal();
  entryText.focus();
}

function updateCardPreview() {
  if (!preparedCard) return;
  const details = categoryDetails[document.querySelector("#preview-category").value] ?? categoryDetails.other;
  const title = document.querySelector("#preview-title").value.trim() || "Новая находка";
  const summary = document.querySelector("#preview-summary").value.trim();
  const tags = parseTags(document.querySelector("#preview-tags").value);
  const sections = parseDetailLines(document.querySelector("#preview-details").value);
  const pill = document.querySelector("#preview-pill");
  pill.className = `category-pill ${details.className}`;
  pill.textContent = `${details.icon} ${details.label}`;
  document.querySelector("#preview-card-title").textContent = title;
  document.querySelector("#preview-card-summary").textContent = summary;
  document.querySelector("#preview-card-tags").textContent = tags.join(" · ");
  document.querySelector("#preview-card-details").innerHTML = sections.map((section) => (
    `<li><b>${escapeHtml(section.label)}</b>${section.value ? ` — ${escapeHtml(section.value)}` : ""}</li>`
  )).join("");
}

function parseTags(value) {
  return [...new Set(value.split(/[,\n]/).map((tag) => tag.trim()).filter(Boolean))]
    .slice(0, 5)
    .map((tag) => tag.slice(0, 40));
}

function parseDetailLines(value) {
  return value.split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const separator = line.match(/\s+[—–:]\s+/);
      if (!separator || separator.index === undefined) return { label: line.slice(0, 80), value: "" };
      return {
        label: line.slice(0, separator.index).trim().slice(0, 80),
        value: line.slice(separator.index + separator[0].length).trim().slice(0, 1000),
      };
    })
    .slice(0, 12);
}

function updatePreparedCard(card) {
  preparedCard = card;
  document.querySelector("#preview-category").value = card.category;
  document.querySelector("#preview-title").value = card.title;
  document.querySelector("#preview-summary").value = card.summary;
  document.querySelector("#preview-tags").value = card.tags.join(", ");
  document.querySelector("#preview-details").value = card.details
    .map((detail) => `${detail.label} — ${detail.value}`)
    .join("\n");
  aiPreview.classList.remove("hidden");
  analyzeButton.classList.add("hidden");
  saveButton.classList.remove("hidden");
  updateCardPreview();
}

async function prepareCard() {
  const text = entryText.value.trim();
  if (!text && !entryImage.files?.length) {
    aiStatus.textContent = "Добавь текст, ссылку или изображение.";
    aiStatus.classList.add("status-error");
    return;
  }

  analyzeButton.disabled = true;
  aiStatus.textContent = "ИИ изучает материал и оформляет карточку…";
  aiStatus.classList.remove("status-error");

  try {
    const { data, error } = await client.functions.invoke("process-item", {
      body: {
        text,
        ...(pendingImageData ? { image: pendingImageData } : {}),
      },
    });
    if (error) throw new Error(await getFunctionError(error));
    if (!data || !categoryDetails[data.category] || typeof data.title !== "string") {
      throw new Error("ИИ вернул карточку в неизвестном формате.");
    }
    updatePreparedCard({
      category: data.category,
      title: data.title,
      summary: typeof data.summary === "string" ? data.summary : "",
      details: Array.isArray(data.details) ? data.details : [],
      tags: Array.isArray(data.tags) ? data.tags : [],
      sourceUrl: typeof data.source_url === "string" ? data.source_url : "",
    });
    aiStatus.textContent = "Проверь карточку ниже, при необходимости поправь и сохрани.";
  } catch (error) {
    console.error("Could not prepare item:", error);
    aiStatus.textContent = error.message || "Не удалось подготовить карточку. Попробуй ещё раз.";
    aiStatus.classList.add("status-error");
    analyzeButton.disabled = false;
  }
}

async function getFunctionError(error) {
  if (error.context instanceof Response) {
    try {
      const body = await error.context.clone().json();
      if (typeof body.error === "string") return body.error;
    } catch (parseError) {
      console.error("Could not parse AI function error response:", parseError);
    }
  }
  return error.message || "Не удалось связаться с функцией ИИ.";
}

async function uploadImage(file) {
  if (!file) return "";
  const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[file.type];
  if (!extension) throw new Error("Поддерживаются только JPEG, PNG и WebP.");
  if (file.size > 2 * 1024 * 1024) throw new Error("Размер изображения должен быть не больше 2 МБ.");

  const path = `${currentUser.id}/${crypto.randomUUID()}.${extension}`;
  const { error } = await client.storage.from("item-images").upload(path, file, {
    contentType: file.type,
    cacheControl: "3600",
    upsert: false,
  });
  if (error) throw error;
  return path;
}

async function savePreparedCard(event) {
  event.preventDefault();
  if (!preparedCard || !currentUser) return;
  saveButton.disabled = true;
  aiStatus.textContent = editingItemId ? "Сохраняю изменения…" : "Сохраняю карточку и изображение в облако…";
  aiStatus.classList.remove("status-error");

  let uploadedImagePath = "";
  try {
    uploadedImagePath = await uploadImage(entryImage.files?.[0]);
    const existingItem = editingItemId ? items.find((item) => item.id === editingItemId) : undefined;
    if (editingItemId && !existingItem) {
      throw new Error("Карточка больше не найдена. Обнови библиотеку и попробуй снова.");
    }
    const imagePath = uploadedImagePath
      || (removeExistingImage ? "" : existingItem?.imagePath ?? "");
    const card = {
      user_id: currentUser.id,
      category: document.querySelector("#preview-category").value,
      title: document.querySelector("#preview-title").value.trim().slice(0, 120),
      summary: document.querySelector("#preview-summary").value.trim().slice(0, 500),
      source_text: entryText.value.trim(),
      detail_sections: parseDetailLines(document.querySelector("#preview-details").value),
      tags: parseTags(document.querySelector("#preview-tags").value),
      source_url: preparedCard.sourceUrl || null,
      image_path: imagePath || null,
    };
    if (!card.title) throw new Error("У карточки должен быть заголовок.");

    const result = editingItemId
      ? await client.from("items").update(card)
        .eq("id", editingItemId)
        .eq("user_id", currentUser.id)
        .select("id")
        .maybeSingle()
      : await client.from("items").insert(card);
    if (result.error) throw result.error;
    if (editingItemId && !result.data) {
      throw new Error("Карточку не удалось обновить. Возможно, она уже удалена.");
    }

    if (existingItem?.imagePath && existingItem.imagePath !== imagePath) {
      const { error: cleanupError } = await client.storage.from("item-images").remove([existingItem.imagePath]);
      if (cleanupError) {
        console.error("Could not remove the replaced image:", cleanupError);
        showLoadStatus("Карточка обновлена, но старый скриншот не удалось удалить из хранилища.");
      }
    }

    if (!editingItemId) {
      activeCategory = "all";
      document.querySelectorAll(".nav-item").forEach((button) => (
        button.classList.toggle("active", button.dataset.category === "all")
      ));
      searchInput.value = "";
    }
    if (detailDialog.open) detailDialog.close();
    addDialog.close();
    await refreshItems();
  } catch (error) {
    console.error("Could not save cloud item:", error);
    if (uploadedImagePath) {
      const { error: cleanupError } = await client.storage.from("item-images").remove([uploadedImagePath]);
      if (cleanupError) console.error("Could not clean up an unused uploaded image:", cleanupError);
    }
    aiStatus.textContent = error.message || "Не получилось сохранить карточку. Попробуй ещё раз.";
    aiStatus.classList.add("status-error");
  } finally {
    saveButton.disabled = false;
  }
}

function showLoadStatus(message) {
  const status = document.querySelector("#load-status");
  status.textContent = message;
  status.classList.remove("hidden");
}

function openEditDialog(id) {
  const item = items.find((entry) => entry.id === id);
  if (!item) return;
  resetDraft();
  editingItemId = item.id;
  document.querySelector("#dialog-title").textContent = "Изменим карточку.";
  document.querySelector("#dialog-eyebrow").textContent = "РЕДАКТИРОВАНИЕ";
  entryText.value = item.text;
  if (item.image) {
    document.querySelector("#image-preview").src = item.image;
    document.querySelector("#image-preview-wrap").classList.remove("hidden");
    document.querySelector("#file-name").textContent = "Сохранённый скриншот";
  }
  updatePreparedCard({
    category: item.category,
    title: item.title,
    summary: item.summary,
    details: item.details,
    tags: item.tags,
    sourceUrl: item.sourceUrl,
  });
  saveButton.innerHTML = "Сохранить изменения <span>→</span>";
  aiStatus.textContent = "Измени поля карточки и сохрани. Скриншот можно оставить, заменить или убрать.";
  detailDialog.close();
  addDialog.showModal();
  document.querySelector("#preview-title").focus();
}

async function deleteItem(id) {
  const item = items.find((entry) => entry.id === id);
  if (!item || !window.confirm(`Удалить карточку «${item.title}»? Это действие нельзя отменить.`)) return;

  const { data, error } = await client.from("items")
    .delete()
    .eq("id", id)
    .eq("user_id", currentUser.id)
    .select("id")
    .maybeSingle();
  if (error) {
    console.error("Could not delete cloud item:", error);
    showLoadStatus("Не удалось удалить карточку. Проверь подключение и попробуй ещё раз.");
    return;
  }
  if (!data) {
    showLoadStatus("Карточка не найдена или уже удалена. Обновляю библиотеку.");
    await refreshItems();
    return;
  }

  detailDialog.close();
  if (item.imagePath) {
    const { error: cleanupError } = await client.storage.from("item-images").remove([item.imagePath]);
    if (cleanupError) {
      console.error("Could not remove deleted item's image:", cleanupError);
      showLoadStatus("Карточка удалена, но её скриншот не удалось убрать из хранилища.");
    }
  }
  await refreshItems();
}

function showDetails(id) {
  const item = items.find((entry) => entry.id === id);
  if (!item) return;
  const details = categoryDetails[item.category] ?? categoryDetails.other;
  const sections = item.details.map((section) => `
    <li><b>${escapeHtml(section.label)}</b>${section.value ? ` — ${escapeHtml(section.value)}` : ""}</li>
  `).join("");
  const sourceUrl = /^https?:\/\//i.test(item.sourceUrl) ? item.sourceUrl : "";
  document.querySelector("#detail-body").innerHTML = `
    <span class="category-pill ${details.className}">${details.icon} ${details.label}</span>
    <h2>${escapeHtml(item.title)}</h2>
    <p class="card-date">${formatDate(item.date)}</p>
    <p class="detail-summary">${escapeHtml(item.summary)}</p>
    ${sections ? `<ul class="detail-sections">${sections}</ul>` : ""}
    ${item.text ? `<details class="original-text"><summary>Исходный материал</summary><div class="detail-text">${escapeHtml(item.text)}</div></details>` : ""}
    ${sourceUrl ? `<a class="detail-source" href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">Открыть источник ↗</a>` : ""}
    ${item.image ? `<img class="detail-image" src="${escapeHtml(item.image)}" alt="Сохранённый скриншот" />` : ""}
  `;
  detailDialog.showModal();
}

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => {
    activeCategory = button.dataset.category;
    document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item === button));
    render();
  });
});

document.querySelector("#open-add").addEventListener("click", openAddDialog);
document.querySelector("#empty-add").addEventListener("click", openAddDialog);
document.querySelector("#close-dialog").addEventListener("click", () => addDialog.close());
document.querySelector("#cancel-dialog").addEventListener("click", () => addDialog.close());
document.querySelector("#close-detail").addEventListener("click", () => detailDialog.close());
document.querySelector("#sign-out").addEventListener("click", async () => {
  const { error } = await client.auth.signOut();
  if (error) {
    console.error("Could not sign out:", error);
    document.querySelector("#load-status").textContent = "Не удалось выйти из аккаунта. Попробуй ещё раз.";
    document.querySelector("#load-status").classList.remove("hidden");
  }
});
searchInput.addEventListener("input", render);
analyzeButton.addEventListener("click", prepareCard);
addForm.addEventListener("submit", savePreparedCard);

for (const selector of ["#preview-category", "#preview-title", "#preview-summary", "#preview-tags", "#preview-details"]) {
  document.querySelector(selector).addEventListener("input", updateCardPreview);
  document.querySelector(selector).addEventListener("change", updateCardPreview);
}

document.querySelector("#sort-button").addEventListener("click", (event) => {
  sortNewestFirst = !sortNewestFirst;
  event.currentTarget.innerHTML = sortNewestFirst ? "Сначала новые <span>⌄</span>" : "Сначала старые <span>⌃</span>";
  render();
});

cardGrid.addEventListener("click", (event) => {
  const button = event.target.closest("[data-open-item]");
  const editButton = event.target.closest("[data-edit-item]");
  const deleteButton = event.target.closest("[data-delete-item]");
  if (editButton) openEditDialog(editButton.dataset.editItem);
  else if (deleteButton) void deleteItem(deleteButton.dataset.deleteItem);
  else if (button) showDetails(button.dataset.openItem);
});

document.querySelector("#detail-body").addEventListener("click", (event) => {
  const editButton = event.target.closest("[data-edit-item]");
  const deleteButton = event.target.closest("[data-delete-item]");
  if (editButton) openEditDialog(editButton.dataset.editItem);
  else if (deleteButton) void deleteItem(deleteButton.dataset.deleteItem);
});

entryImage.addEventListener("change", () => {
  const file = entryImage.files?.[0];
  if (!file) return;
  pendingImageData = undefined;
  invalidatePreparedCard();
  document.querySelector("#image-preview-wrap").classList.add("hidden");
  document.querySelector("#file-name").textContent = "Прикрепить скриншот";
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    aiStatus.textContent = "Поддерживаются только изображения JPEG, PNG и WebP.";
    aiStatus.classList.add("status-error");
    entryImage.value = "";
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    aiStatus.textContent = "Размер изображения должен быть не больше 2 МБ.";
    aiStatus.classList.add("status-error");
    entryImage.value = "";
    return;
  }
  removeExistingImage = false;

  const reader = new FileReader();
  pendingImageData = undefined;
  analyzeButton.disabled = true;
  reader.addEventListener("load", () => {
    const dataUrl = String(reader.result);
    const commaIndex = dataUrl.indexOf(",");
    pendingImageData = {
      mimeType: file.type,
      data: dataUrl.slice(commaIndex + 1),
    };
    document.querySelector("#image-preview").src = dataUrl;
    document.querySelector("#image-preview-wrap").classList.remove("hidden");
    document.querySelector("#file-name").textContent = file.name;
    aiStatus.classList.remove("status-error");
    analyzeButton.disabled = false;
  });
  reader.addEventListener("error", () => {
    aiStatus.textContent = "Не удалось прочитать изображение.";
    aiStatus.classList.add("status-error");
    analyzeButton.disabled = false;
  });
  reader.readAsDataURL(file);
});

document.querySelector("#remove-image").addEventListener("click", () => {
  pendingImageData = undefined;
  removeExistingImage = Boolean(editingItemId);
  entryImage.value = "";
  document.querySelector("#image-preview-wrap").classList.add("hidden");
  document.querySelector("#file-name").textContent = "Прикрепить скриншот";
  if (!editingItemId) invalidatePreparedCard();
});

function invalidatePreparedCard() {
  if (!preparedCard) return;
  preparedCard = undefined;
  aiPreview.classList.add("hidden");
  saveButton.classList.add("hidden");
  analyzeButton.classList.remove("hidden");
  analyzeButton.disabled = false;
  aiStatus.textContent = "Материал изменился. Подготовь карточку ещё раз.";
}

entryText.addEventListener("input", invalidatePreparedCard);

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!client) return;
  authSubmit.disabled = true;
  showAuthMessage("Выполняю вход…", false);

  const email = document.querySelector("#auth-email").value.trim();
  const password = document.querySelector("#auth-password").value;
  let result;
  try {
    result = await client.auth.signInWithPassword({ email, password });
  } catch (error) {
    console.error("Authentication request failed:", error);
    authSubmit.disabled = false;
    showAuthMessage("Не удалось связаться с сервером. Проверь подключение и повтори вход.");
    return;
  }

  authSubmit.disabled = false;
  if (result.error) {
    console.error("Authentication failed:", result.error);
    showAuthMessage(result.error.message);
    return;
  }
  if (result.data.user) showApp(result.data.user);
});

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && currentUser) {
    event.preventDefault();
    searchInput.focus();
  }
});

if (!isConfigured()) {
  showAuthMessage("Подключи Supabase: добавь URL проекта и публичный anon key в supabase-config.js.", false);
  authSubmit.disabled = true;
} else if (!window.supabase?.createClient) {
  showAuthMessage("Не удалось загрузить клиент Supabase. Проверь подключение к интернету и обнови страницу.");
  authSubmit.disabled = true;
} else {
  client = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
  client.auth.onAuthStateChange((_event, session) => {
    window.setTimeout(() => {
      if (session?.user) showApp(session.user);
      else showLogin();
    }, 0);
  });

  client.auth.getSession().then(({ data, error }) => {
    if (error) {
      console.error("Could not restore auth session:", error);
      showAuthMessage("Не удалось восстановить сессию. Войди снова.");
      return;
    }
    if (data.session?.user) showApp(data.session.user);
    else showLogin();
  });
}
