const STORAGE_KEY = "svoe-library-items";

const categoryDetails = {
  recipes: { label: "Рецепт", icon: "♨", className: "recipes" },
  movies: { label: "Хочу посмотреть", icon: "▹", className: "movies" },
  other: { label: "Заметка", icon: "✳", className: "other" },
};

const starterItems = [
  {
    id: "sample-recipe",
    category: "recipes",
    title: "Паста с томатами и запечённой фетой",
    text: "Запечь фету с томатами черри и чесноком, затем смешать с горячей пастой. Добавить базилик и немного воды от варки.",
    date: "2026-12-17T18:20:00.000Z",
    tag: "На ужин",
  },
  {
    id: "sample-movie",
    category: "movies",
    title: "Perfect Days",
    text: "Фильм Вима Вендерса про тихую повседневность Токио. Посмотреть, когда захочется чего-то спокойного.",
    date: "2026-12-16T13:05:00.000Z",
    tag: "Кино",
  },
  {
    id: "sample-note",
    category: "other",
    title: "Идея для выходных",
    text: "Съездить к воде, взять кофе с собой и оставить телефон в рюкзаке.",
    date: "2026-12-15T10:30:00.000Z",
    tag: "На потом",
  },
];

let items = loadItems();
let activeCategory = "all";
let sortNewestFirst = true;
let pendingImage = "";

const cardGrid = document.querySelector("#card-grid");
const searchInput = document.querySelector("#search-input");
const addDialog = document.querySelector("#add-dialog");
const addForm = document.querySelector("#add-form");
const entryText = document.querySelector("#entry-text");
const entryCategory = document.querySelector("#entry-category");
const entryImage = document.querySelector("#entry-image");

function loadItems() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (error) {
    console.error("Не удалось загрузить сохранённые находки.", error);
  }
  return starterItems;
}

function persistItems() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch (error) {
    console.error("Не удалось сохранить находки в этом браузере.", error);
    window.alert("Не получилось сохранить находку. Возможно, хранилище браузера заполнено.");
    return false;
  }
  return true;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function guessCategory(text) {
  const normalized = text.toLocaleLowerCase("ru");
  if (/(рецепт|ингредиент|приготов|выпек|запечь|варить|жарить|ложк|грамм|мл\b|°c|°с)/i.test(normalized)) {
    return "recipes";
  }
  if (/(фильм|сериал|режисс[её]р|посмотреть|кино|imdb|кинопоиск|трейлер|акт[её]р)/i.test(normalized)) {
    return "movies";
  }
  return "other";
}

function categoryLabel(category) {
  return categoryDetails[category]?.label ?? categoryDetails.other.label;
}

function formatDate(value) {
  return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" }).format(new Date(value));
}

function getVisibleItems() {
  const query = searchInput.value.trim().toLocaleLowerCase("ru");
  return items
    .filter((item) => activeCategory === "all" || item.category === activeCategory)
    .filter((item) => !query || `${item.title} ${item.text} ${item.tag ?? ""}`.toLocaleLowerCase("ru").includes(query))
    .sort((a, b) => sortNewestFirst
      ? new Date(b.date).getTime() - new Date(a.date).getTime()
      : new Date(a.date).getTime() - new Date(b.date).getTime());
}

function renderCard(item) {
  const details = categoryDetails[item.category] ?? categoryDetails.other;
  const description = item.text || "Изображение сохранено — текст можно добавить позже.";
  const image = item.image
    ? `<img class="card-image" src="${item.image}" alt="" />`
    : "";
  const tag = item.tag || (item.category === "movies" ? "Кино" : item.category === "recipes" ? "На потом" : "Заметка");

  return `
    <article class="item-card">
      ${image}
      <div class="card-body">
        <div class="card-topline">
          <span class="category-pill ${details.className}">${details.icon} ${details.label}</span>
          <span class="card-date">${formatDate(item.date)}</span>
        </div>
        <h3>${escapeHtml(item.title)}</h3>
        <p class="card-description">${escapeHtml(description)}</p>
        <div class="card-meta">
          <span class="card-tag">${item.image ? '<span class="attachment-mark">▧ Скриншот · </span>' : ""}${escapeHtml(tag)}</span>
          <button class="open-card" type="button" data-open-item="${escapeHtml(item.id)}">Открыть <span>→</span></button>
        </div>
      </div>
    </article>
  `;
}

function render() {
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

function openAddDialog() {
  addForm.reset();
  pendingImage = "";
  document.querySelector("#file-name").textContent = "Прикрепить скриншот";
  document.querySelector("#image-preview-wrap").classList.add("hidden");
  addDialog.showModal();
  entryText.focus();
}

function showDetails(id) {
  const item = items.find((entry) => entry.id === id);
  if (!item) return;
  const details = categoryDetails[item.category] ?? categoryDetails.other;
  const sourceMatch = item.text.match(/https?:\/\/\S+/i);
  document.querySelector("#detail-body").innerHTML = `
    <span class="category-pill ${details.className}">${details.icon} ${details.label}</span>
    <h2>${escapeHtml(item.title)}</h2>
    <p class="card-date">${formatDate(item.date)}</p>
    <div class="detail-text">${escapeHtml(item.text || "Только скриншот — текста пока нет.")}</div>
    ${sourceMatch ? `<a class="detail-source" href="${escapeHtml(sourceMatch[0])}" target="_blank" rel="noreferrer">Открыть источник ↗</a>` : ""}
    ${item.image ? `<img class="detail-image" src="${item.image}" alt="Сохранённый скриншот" />` : ""}
  `;
  document.querySelector("#detail-dialog").showModal();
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
document.querySelector("#close-detail").addEventListener("click", () => document.querySelector("#detail-dialog").close());
searchInput.addEventListener("input", render);

document.querySelector("#sort-button").addEventListener("click", (event) => {
  sortNewestFirst = !sortNewestFirst;
  event.currentTarget.innerHTML = sortNewestFirst ? "Сначала новые <span>⌄</span>" : "Сначала старые <span>⌃</span>";
  render();
});

cardGrid.addEventListener("click", (event) => {
  const button = event.target.closest("[data-open-item]");
  if (button) showDetails(button.dataset.openItem);
});

entryImage.addEventListener("change", () => {
  const file = entryImage.files?.[0];
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    window.alert("Можно прикрепить только изображение.");
    entryImage.value = "";
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    window.alert("Для прототипа размер изображения ограничен 2 МБ.");
    entryImage.value = "";
    return;
  }
  const reader = new FileReader();
  reader.addEventListener("load", () => {
    pendingImage = String(reader.result);
    document.querySelector("#image-preview").src = pendingImage;
    document.querySelector("#image-preview-wrap").classList.remove("hidden");
    document.querySelector("#file-name").textContent = file.name;
  });
  reader.addEventListener("error", () => window.alert("Не удалось прочитать изображение."));
  reader.readAsDataURL(file);
});

document.querySelector("#remove-image").addEventListener("click", () => {
  pendingImage = "";
  entryImage.value = "";
  document.querySelector("#image-preview-wrap").classList.add("hidden");
  document.querySelector("#file-name").textContent = "Прикрепить скриншот";
});

addForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = entryText.value.trim();
  if (!text && !pendingImage) {
    entryText.focus();
    return;
  }

  const category = entryCategory.value === "auto"
    ? guessCategory(text)
    : entryCategory.value;
  const titleLine = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  const title = titleLine
    ? titleLine.replace(/^#+\s*/, "").slice(0, 90)
    : category === "movies" ? "Фильм на потом" : category === "recipes" ? "Новый рецепт" : "Сохранённый скриншот";
  const newItem = {
    id: crypto.randomUUID(),
    category,
    title,
    text,
    date: new Date().toISOString(),
    tag: category === "movies" ? "Хочу посмотреть" : category === "recipes" ? "Новый рецепт" : "Заметка",
    ...(pendingImage ? { image: pendingImage } : {}),
  };

  items = [newItem, ...items];
  if (!persistItems()) {
    items = items.filter((item) => item.id !== newItem.id);
    return;
  }
  activeCategory = "all";
  document.querySelectorAll(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.category === "all"));
  searchInput.value = "";
  addDialog.close();
  render();
});

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    searchInput.focus();
  }
});

render();
