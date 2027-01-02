const PAGE_SIZE = 24;

let allProducts = [];
let filteredItems = [];
let renderedCount = 0;
let activeModalItem = null;
let toastTimer = null;
let catalogMeta = null;

let currentFilters = {
  size: '',
  pcd: '',
  j: '',
  category: '',
  search: '',
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

async function init() {
  try {
    allProducts = buildCatalog(await loadProducts());

    document.getElementById('modelCount').textContent = new Set(allProducts.map((item) => item.model)).size;
    document.getElementById('specCount').textContent = allProducts.length;

    renderFilterButtons();
    readFiltersFromUrl();
    syncFilterControls();
    initUIEvents();
    initInfiniteScroll();
    applyFilters();
    showSourceStatus();
  } catch (error) {
    console.error('型錄載入失敗:', error);
    showLoadError();
  } finally {
    document.getElementById('loader')?.classList.add('hidden');
  }
}

async function loadProducts() {
  try {
    const response = await fetch('/api/catalog', { cache: 'no-cache' });
    if (!response.ok) throw new Error(`本機型錄 API HTTP ${response.status}`);
    const payload = await response.json();
    if (!Array.isArray(payload.products)) throw new Error('商品 API 格式錯誤');
    catalogMeta = payload.meta || null;
    return payload.products;
  } catch (catalogError) {
    console.warn('本機圖片索引暫時無法載入，改用專案內的基礎型錄。', catalogError);
    const fallbackResponse = await fetch('./data/products.json', { cache: 'no-cache' });
    if (!fallbackResponse.ok) throw new Error(`Fallback HTTP ${fallbackResponse.status}`);
    const products = await fallbackResponse.json();
    if (!Array.isArray(products)) throw new Error('商品資料格式錯誤');
    catalogMeta = {
      source: 'static-fallback',
      warnings: ['本機圖片索引暫時無法載入，目前顯示基礎型錄。'],
    };
    return products;
  }
}

function styleKey(product) {
  return JSON.stringify([product.model, product.look, product.category]);
}

function buildCatalog(products) {
  const groups = new Map();

  products.forEach((product) => {
    const key = styleKey(product);
    if (!groups.has(key)) {
      groups.set(key, { model: product.model, imageUrl: '', products: new Map() });
    }

    const group = groups.get(key);
    if (!group.imageUrl && product.imageUrl) group.imageUrl = product.imageUrl;

    const { spec } = product;
    const specKey = JSON.stringify([spec['吋'], spec['孔徑'], spec['J值'], spec['ET值'], spec['中心孔']]);
    const existing = group.products.get(specKey);
    if (!existing || (!existing.imageUrl && product.imageUrl)) {
      group.products.set(specKey, product);
    }
  });

  // 同款相鄰排列，每個規格保留自己的圖片，缺圖才沿用同款照片。
  return [...groups.values()]
    .sort((a, b) => a.model.localeCompare(b.model, 'zh-Hant', { numeric: true }))
    .flatMap((group) => {
      const items = [...group.products.values()].sort(compareSpecs);
      // 同款圖卡共用完整規格表，不受列表篩選或分頁影響。
      const styleSpecs = items.map((item) => item.spec);
      return items.map((product) => ({
        ...product,
        imageUrl: product.imageUrl || group.imageUrl,
        styleSpecs,
      }));
    });
}

function compareSpecs({ spec: a }, { spec: b }) {
  return (
    Number(a['吋']) - Number(b['吋']) ||
    a['孔徑'].localeCompare(b['孔徑'], 'zh-Hant', { numeric: true }) ||
    Number(a['J值']) - Number(b['J值']) ||
    Number(a['ET值']) - Number(b['ET值']) ||
    Number(a['中心孔']) - Number(b['中心孔'])
  );
}

function renderFilterButtons() {
  const sizes = uniqueSorted(allProducts.map((item) => item.spec?.['吋']), true);
  const jValues = uniqueSorted(
    allProducts.map((item) => normalizeNumericFilterValue(item.spec?.['J值'])),
    true,
  );
  const pcds = uniqueSorted(allProducts.map((item) => item.spec?.['孔徑']));
  const categories = ['鑄造', '旋壓', '鍛造'].filter((category) => (
    allProducts.some((item) => item.category === category)
  ));

  renderChips('filterSizes', sizes, 'size', (value) => `${value} 吋`);
  renderChips('filterJValues', jValues, 'j', (value) => `${value}J`);
  renderChips('filterPCD', pcds, 'pcd');
  renderChips('filterCategories', categories, 'category');
}

function renderChips(containerId, values, type, labeler = (value) => value) {
  const container = document.getElementById(containerId);
  if (!container) return;

  values.forEach((value) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip';
    button.dataset.type = type;
    button.dataset.value = value;
    button.textContent = labeler(value);
    container.appendChild(button);
  });
}

function uniqueSorted(values, numeric = false) {
  const unique = [...new Set(values.filter(Boolean))];
  return unique.sort((a, b) => numeric
    ? Number(a) - Number(b)
    : a.localeCompare(b, 'zh-Hant', { numeric: true }));
}

function normalizeNumericFilterValue(value) {
  const numericValue = Number(value);
  return Number.isFinite(numericValue)
    ? String(numericValue)
    : String(value ?? '').trim();
}

function readFiltersFromUrl() {
  const params = new URLSearchParams(window.location.search);
  currentFilters = {
    size: params.get('size') || '',
    j: params.get('j') || '',
    pcd: params.get('pcd') || '',
    category: params.get('category') || '',
    search: params.get('search') || '',
  };
}

function syncFilterControls() {
  const searchInput = document.getElementById('searchInput');
  if (searchInput) searchInput.value = currentFilters.search;

  document.querySelectorAll('.chip').forEach((chip) => {
    chip.classList.toggle('active', currentFilters[chip.dataset.type] === chip.dataset.value);
  });
}

function applyFilters() {
  filteredItems = allProducts.filter((item) => {
    const searchTarget = `${item.model} ${item.look} ${item.category}`.toLowerCase();
    const matchesSearch = !currentFilters.search || searchTarget.includes(currentFilters.search.toLowerCase());
    const matchesCategory = !currentFilters.category || item.category === currentFilters.category;
    const { spec } = item;
    return matchesSearch && matchesCategory &&
      (!currentFilters.size || spec['吋'] === currentFilters.size) &&
      (!currentFilters.j || normalizeNumericFilterValue(spec['J值']) === currentFilters.j) &&
      (!currentFilters.pcd || spec['孔徑'] === currentFilters.pcd);
  });

  renderedCount = 0;
  document.getElementById('grid')?.replaceChildren();

  const styleCount = new Set(filteredItems.map(styleKey)).size;
  const resultCounter = document.getElementById('resultCounter');
  if (resultCounter) resultCounter.textContent = `共 ${styleCount} 款 / ${filteredItems.length} 種規格`;

  const emptyState = document.getElementById('emptyState');
  emptyState?.classList.toggle('hidden', filteredItems.length > 0);

  renderActiveFilters();
  updateFilterBadge();
  updateUrl();
  revealNextPage();
}

function revealNextPage() {
  if (renderedCount >= filteredItems.length) return;

  const page = filteredItems.slice(renderedCount, renderedCount + PAGE_SIZE);
  const fragment = document.createDocumentFragment();
  page.forEach((item) => fragment.appendChild(createProductCard(item)));
  document.getElementById('grid')?.appendChild(fragment);
  renderedCount += page.length;
}

function createProductCard(item) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'product-card';
  const { spec } = item;
  card.setAttribute('aria-label', `查看 ${item.model} ${item.look || ''} 規格，${formatSpec(spec)}`);

  const media = document.createElement('div');
  media.className = 'product-card__media';

  const badge = document.createElement('span');
  badge.className = 'product-card__badge';
  badge.textContent = item.category || '鋁圈';
  media.appendChild(badge);
  setProductImage(media, getProductImageSource(item), `${item.model} ${item.look || ''}`, item.model);

  const body = document.createElement('div');
  body.className = 'product-card__body';
  body.innerHTML = `
    <div class="product-card__heading">
      <h2>${escapeHtml(item.model)}</h2>
    </div>
    <p class="product-card__finish">${escapeHtml(item.look || '表面處理待確認')}</p>
    <div class="product-card__specs">
      <small>吋數</small><small>PCD</small><small>J 值</small><small>ET</small><small>中心孔</small>
      <strong>${escapeHtml(spec['吋'])}″</strong>
      <strong>${escapeHtml(spec['孔徑'])}</strong>
      <strong>${escapeHtml(spec['J值'])}J</strong>
      <strong>${escapeHtml(spec['ET值'])}</strong>
      <strong>${escapeHtml(spec['中心孔'])} <span>mm</span></strong>
    </div>
  `;

  card.append(media, body);
  card.addEventListener('click', () => openModal(item));
  return card;
}

function getProductImageSource(item) {
  if (item.imageUrl) return item.imageUrl;
  const size = item.spec['吋'];
  return item.image && size
    ? `./public/images/wheels/${encodeURIComponent(size)}/${encodeURIComponent(item.image)}`
    : '';
}

function setProductImage(container, imageSource, alt, model) {
  container.querySelectorAll('img, .product-card__placeholder').forEach((element) => element.remove());

  if (!imageSource) {
    appendPlaceholder(container, model);
    return;
  }

  const image = document.createElement('img');
  image.loading = 'lazy';
  image.alt = alt;
  image.src = imageSource;
  image.addEventListener('error', () => {
    image.remove();
    appendPlaceholder(container, model);
  }, { once: true });
  container.appendChild(image);
}

function appendPlaceholder(container, model) {
  if (container.querySelector('.product-card__placeholder')) return;
  const placeholder = document.createElement('div');
  placeholder.className = 'product-card__placeholder';
  const title = document.createElement('strong');
  title.textContent = model;
  const label = document.createElement('span');
  label.textContent = 'IMAGE PENDING';
  placeholder.append(title, label);
  container.appendChild(placeholder);
}

function openModal(item) {
  activeModalItem = item;
  const modal = document.getElementById('detailModal');
  if (!modal) return;

  document.getElementById('modalCategory').textContent = item.category || 'ALLOY WHEEL';
  document.getElementById('modalTitle').textContent = item.model;
  document.getElementById('modalSubtitle').textContent = item.look || '表面處理待確認';

  const modalMedia = document.getElementById('modalMedia');
  setProductImage(modalMedia, getProductImageSource(item), `${item.model} ${item.look || ''}`, item.model);

  document.getElementById('modalVariantCount').textContent = `共 ${item.styleSpecs.length} 種`;
  const tbody = document.getElementById('modalVariants');
  const rows = item.styleSpecs.map((spec) => {
    const row = document.createElement('tr');
    if (spec === item.spec) row.setAttribute('aria-current', 'true');
    row.innerHTML = `
      <td>${escapeHtml(spec['吋'])}"</td>
      <td>${escapeHtml(spec['孔徑'])}</td>
      <td>${escapeHtml(spec['J值'])}J</td>
      <td>ET ${escapeHtml(spec['ET值'])}</td>
      <td>${escapeHtml(spec['中心孔'])}</td>
    `;
    return row;
  });
  tbody.replaceChildren(...rows);

  modal.showModal();

  // 只捲動規格表，讓長表格中的詢價列也能直接看見。
  const selected = tbody.querySelector('[aria-current="true"]');
  const viewport = tbody.closest('.variant-table-wrap');
  viewport.scrollTop = selected.offsetTop - (viewport.clientHeight - selected.offsetHeight) / 2;
}

function formatSpec(spec) {
  return `${spec['吋']}吋 / PCD ${spec['孔徑']} / ${spec['J值']}J / ET ${spec['ET值']} / 中心孔 ${spec['中心孔']} mm`;
}

async function copyInquiryInformation() {
  if (!activeModalItem) return;

  const text = [
    '北德文鋁圈｜門市詢價',
    `型號：${activeModalItem.model}`,
    `表面處理：${activeModalItem.look || '待確認'}`,
    `製程：${activeModalItem.category || '待確認'}`,
    `詢價規格：${formatSpec(activeModalItem.spec)}`,
    '',
    '車型／年份：（請填寫）',
    '現有輪胎規格：（請填寫）',
  ].join('\n');

  try {
    await navigator.clipboard.writeText(text);
  } catch {
    fallbackCopy(text);
  }
  showToast('已複製詢價資訊');
}

function fallbackCopy(text) {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
}

function showToast(message) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
}

function showSourceStatus() {
  if (!catalogMeta) return;
  const warnings = Array.isArray(catalogMeta.warnings) ? catalogMeta.warnings : [];
  warnings.forEach((warning) => console.warn(warning));

  if (catalogMeta.source === 'static-fallback') {
    showToast('本機圖片索引暫時無法載入，已顯示基礎型錄');
    return;
  }

  if (catalogMeta.stock?.error) {
    showToast('庫存 Excel 暫時無法取得，商品型錄仍可瀏覽');
  }
}

function setDrawer(open) {
  const drawer = document.getElementById('filterDrawer');
  const backdrop = document.getElementById('drawerBackdrop');
  const trigger = document.getElementById('filterTrigger');
  drawer?.classList.toggle('open', open);
  drawer?.setAttribute('aria-hidden', String(!open));
  backdrop?.classList.toggle('hidden', !open);
  trigger?.setAttribute('aria-expanded', String(open));
}

function clearFilters() {
  currentFilters = { size: '', j: '', pcd: '', category: '', search: '' };
  syncFilterControls();
  applyFilters();
}

function renderActiveFilters() {
  const container = document.getElementById('activeFilters');
  if (!container) return;
  container.replaceChildren();

  const labels = {
    search: `搜尋：${currentFilters.search}`,
    size: `${currentFilters.size} 吋`,
    j: `${currentFilters.j}J`,
    pcd: `PCD ${currentFilters.pcd}`,
    category: currentFilters.category,
  };

  Object.entries(currentFilters).forEach(([type, value]) => {
    if (!value) return;
    const tag = document.createElement('span');
    tag.className = 'active-filter';
    tag.append(document.createTextNode(labels[type]));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.setAttribute('aria-label', `移除${labels[type]}條件`);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      currentFilters[type] = '';
      syncFilterControls();
      applyFilters();
    });
    tag.appendChild(remove);
    container.appendChild(tag);
  });
}

function updateFilterBadge() {
  const count = ['size', 'j', 'pcd', 'category'].filter((key) => currentFilters[key]).length;
  const badge = document.getElementById('activeFilterCount');
  if (!badge) return;
  badge.textContent = count;
  badge.classList.toggle('hidden', count === 0);
}

function updateUrl() {
  const params = new URLSearchParams();
  Object.entries(currentFilters).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  const query = params.toString();
  history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
}

function initUIEvents() {
  const modal = document.getElementById('detailModal');

  document.getElementById('filterTrigger')?.addEventListener('click', () => setDrawer(true));
  document.getElementById('filterClose')?.addEventListener('click', () => setDrawer(false));
  document.getElementById('filterApply')?.addEventListener('click', () => setDrawer(false));
  document.getElementById('drawerBackdrop')?.addEventListener('click', () => setDrawer(false));
  document.getElementById('filterClear')?.addEventListener('click', clearFilters);
  document.getElementById('emptyClear')?.addEventListener('click', clearFilters);
  document.getElementById('copyInquiry')?.addEventListener('click', copyInquiryInformation);
  document.querySelector('.modal-close')?.addEventListener('click', () => modal?.close());

  modal?.addEventListener('click', (event) => {
    if (event.target === modal) modal.close();
  });

  document.getElementById('searchInput')?.addEventListener('input', (event) => {
    currentFilters.search = event.target.value.trim();
    applyFilters();
  });

  document.addEventListener('click', (event) => {
    const chip = event.target.closest('.chip');
    if (!chip) return;
    const { type, value } = chip.dataset;
    currentFilters[type] = currentFilters[type] === value ? '' : value;
    syncFilterControls();
    applyFilters();
  });
}

function initInfiniteScroll() {
  const sentinel = document.getElementById('sentinel');
  if (!sentinel || !('IntersectionObserver' in window)) return;
  new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) revealNextPage();
  }, { rootMargin: '500px' }).observe(sentinel);
}

function showLoadError() {
  const resultCounter = document.getElementById('resultCounter');
  if (resultCounter) resultCounter.textContent = '型錄載入失敗';

  const grid = document.getElementById('grid');
  if (!grid) return;
  const error = document.createElement('div');
  error.className = 'empty-state';
  error.innerHTML = '<span>LOAD ERROR</span><h2>無法載入商品型錄</h2><p>請透過網站伺服器開啟頁面，或稍後重新整理。</p>';
  grid.appendChild(error);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
