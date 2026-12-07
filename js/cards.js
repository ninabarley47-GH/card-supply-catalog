import { bindImageReference, ensureImageReferenceOriginal, clearImageReferenceObjectUrls, inheritImageReferenceState } from './image-references.js';
import { createCardContextBar } from './library.js';
import { detailNavigation } from './detail-navigation.js';
import { getLocalDateValue } from './ui.js';
import { loadSavedStampDieSets, normalizeStampDieSetIds, normalizeCardNotes, deleteCard, loadCatalogSetting, loadGlobalTagCatalog, loadSavedCards, saveCard, saveCatalogSetting, saveOwner } from './storage.js';
import { loadDefaultOwnerId } from './settings.js';
import { refreshOwnerFilter, initializeOwnerPicker, notifyOwnerRegistryUpdated, refreshOwnerOptions, resolveOwnerPicker, setOwnerPickerValue } from './owner-picker.js';
import { isActiveOwner } from './owners.js';
import {
  clearGlobalTagFilter,
  createGlobalTagFilterIndex,
  getGlobalTagSearchNames,
  matchesGlobalTagFilters,
  matchesHolidayFilter,
  readGlobalTagFilter,
  renderGlobalTagFilter,
  resolveHolidayFilterIdentity,
  synchronizeGlobalTagFilterChange
} from './global-tag-filter.js';
import {
  clearSelectedCardImage,
  chooseCardImageFromLibrary,
  createCardImageFromFile,
  getCardDetailImageSource,
  getCardImageSelectionMode,
  getCardLibraryImageSource,
  loadCardImageFromLibraryPath,
  scanUncatalogedCardImages,
  hydrateCardImageSources,
  prepareCardImageForSave
} from './card-images.js';
import { createTagPicker, resolveItemTagIds } from './tag-picker.js';
import { attachUncatalogedLibraryFinder, isCardImagePathCataloged } from './uncataloged-library.js';
import { createKeyedElementRenderer } from './keyed-library-render.js';
import { beginSearchTiming, endSearchTiming, reportSearchStartup } from './search-performance.js';

const CARD_SIZE_PRESETS = {
  'a2-portrait': { label: 'A2 Portrait — 4.25 × 5.5 inches', width: 4.25, height: 5.5 },
  'a2-landscape': { label: 'A2 Landscape — 5.5 × 4.25 inches', width: 5.5, height: 4.25 },
  square: { label: 'Square — 6 × 6 inches', width: 6, height: 6 },
  'mini-slimline': { label: 'Mini Slimline — 3.25 × 6.25 inches', width: 3.25, height: 6.25 },
  slimline: { label: 'Slimline — 3.5 × 8.5 inches', width: 3.5, height: 8.5 },
  custom: { label: 'Custom', width: '', height: '' }
};
const ADD_CARD_LAST_OWNER_SETTING_ID = 'addCardLastOwnerId';
const cardTileRenderers = new WeakMap();

export async function initializeCardLibrary({ paperPacks = [], owners = [] } = {}) {
  const initializationStartedAt = beginSearchTiming();
  const gallery = document.querySelector('[data-card-library]');
  const toolbar = gallery?.closest('#cards')?.querySelector('.library-toolbar');
  const addCardButtons = [...document.querySelectorAll('[data-add-card-open]')];
  const addCardButton = addCardButtons[0];
  const resultCount = toolbar?.querySelector('[data-card-library-result-count]');

  if (!gallery || !toolbar || !addCardButton) {
    return;
  }

  const detailView = createCardDetailView();
  const tagCatalogLoadStartedAt = beginSearchTiming();
  let tagCatalog = await loadGlobalTagCatalog();
  endSearchTiming('Card tag catalog loaded', tagCatalogLoadStartedAt);
  const addCardView = createAddCardView({ owners, tagCatalog });
  const cards = [];
  let cardsReady = false;
  let pendingUncatalogedCardPath = '';
  addCardView.releaseRetiredImage = card => {
    if (card && !cards.includes(card)) clearImageReferenceObjectUrls(card);
  };
  const filterForm = document.querySelector('[data-card-library-filter-form]');
  const searchInput = document.querySelector('[data-card-library-search]');
  const favoritesButton = document.querySelector('[data-card-library-favorites]');
  const ownerFilter = document.querySelector('[data-card-library-owner]');
  const holidayFilter = document.querySelector('[data-card-library-holiday]');
  const statusFilter = document.querySelector('[data-card-library-status]');
  const sortControl = document.querySelector('[data-card-library-sort]');
  const clearFiltersButton = document.querySelector('[data-card-library-clear]');
  const tagFilter = document.querySelector('[data-card-library-tag-filters]');
  const clearTagsButton = document.querySelector('[data-card-library-clear-tags]');
  const toggleTagsButton = document.querySelector('[data-card-library-toggle-tags]');
  const paperPackNamesById = new Map(paperPacks.map((paperPack) => [paperPack.id, paperPack.name]));
  let tagFilterIndex = createGlobalTagFilterIndex(tagCatalog);
  let holidayIdentity = resolveHolidayFilterIdentity(tagCatalog);
  let searchTextById = new Map();

  function refreshSearchIndex() {
    tagFilterIndex = createGlobalTagFilterIndex(tagCatalog);
    holidayIdentity = resolveHolidayFilterIdentity(tagCatalog);
    searchTextById = new Map(cards.map((card) => [
      card.id,
      getCardSearchValues(card, { paperPackNamesById, tagCatalog, tagFilterIndex })
    ]));
  }

  function refreshFilterOptions() {
    renderGlobalTagFilter(tagFilter, tagCatalog, { inputPrefix: 'card-library', optionsDataAttribute: 'cardTagFilterOptions', items: cards });
  }
  let activeTile = null;
  detailNavigation.register('card', {
    library: 'cards',
    exists: (id) => Boolean(findCard(cards, id)),
    open: (id) => {
      activeTile = [...gallery.querySelectorAll('[data-card-id]')].find((tile) => tile.dataset.cardId === id) || null;
      openCardDetail(detailView, findCard(cards, id), cards, paperPacks);
    },
    hide: () => hideCardDetail(detailView),
    setBack: (visible) => { detailView.back.hidden = !visible; detailView.back.textContent = '\u2190 Back'; },
    restoreFocus: () => { (activeTile?.isConnected ? activeTile : addCardButton).focus(); }
  });

  refreshOwnerFilter(ownerFilter, owners);
  const defaultOwnerLoadStartedAt = beginSearchTiming();
  const defaultOwnerId = await loadDefaultOwnerId().catch(() => '');
  endSearchTiming('Card default owner loaded', defaultOwnerLoadStartedAt);
  if (ownerFilter && owners.some((owner) => isActiveOwner(owner) && owner.id === defaultOwnerId)) {
    ownerFilter.value = defaultOwnerId;
  }

  const renderCurrent = () => {
    if (!cardsReady) return;
    const renderStartedAt = beginSearchTiming();

    const selectedTags = readGlobalTagFilter(tagFilter);
    const favoritesOnly = favoritesButton?.getAttribute('aria-pressed') === 'true';
    const hasActiveFilters = Boolean(
      searchInput?.value.trim() || favoritesOnly || ownerFilter?.value || holidayFilter?.value ||
      statusFilter?.value || hasGlobalTagFilterSelection(selectedTags)
    );
    const visibleCards = filterAndSortCards(cards, {
      query: searchInput?.value,
      favoritesOnly,
      ownerId: ownerFilter?.value,
      holiday: holidayFilter?.value,
      status: statusFilter?.value,
      selectedTags,
      sortOrder: sortControl?.value,
      paperPackNamesById,
      tagCatalog,
      tagFilterIndex,
      holidayIdentity,
      searchTextById
    });

    renderCardLibrary(gallery, visibleCards, cards.length, paperPackNamesById, stampNames.getNames());
    updateCardLibraryResultCount(resultCount, visibleCards.length, cards.length);
    updateCardQuickFilterStates({ favoritesButton, ownerFilter, holidayFilter, statusFilter });

    if (clearFiltersButton) {
      clearFiltersButton.hidden = !hasActiveFilters;
    }

    if (clearTagsButton) {
      clearTagsButton.hidden = !hasGlobalTagFilterSelection(selectedTags);
    }
    endSearchTiming('Cards filter and render', renderStartedAt, {
      queryLength: String(searchInput?.value || '').length,
      results: visibleCards.length,
      total: cards.length
    });
  };

  const stampNames = createCardStampNameLookup(renderCurrent);

  // Keep the shell loading message until the initial records and images resolve.
  document.body.append(detailView.overlay, addCardView.overlay);
  loadAvailablePaperPacks(addCardView, paperPacks);

  const reloadCards = async () => {
    const recordLoadStartedAt = beginSearchTiming();
    const savedCards = await loadSavedCards();
    endSearchTiming('Card records loaded', recordLoadStartedAt, { records: savedCards.length });
    const imageHydrationStartedAt = beginSearchTiming();
    await hydrateCardImageSources(savedCards, { preferThumbnail: true });
    endSearchTiming('Card image hydration', imageHydrationStartedAt, { records: savedCards.length });
    sortCards(savedCards);
    const previousCards = [...cards];
    cards.splice(0, cards.length, ...savedCards);
    cardsReady = true;
    refreshSearchIndex();
    refreshFilterOptions();
    renderCurrent();
    if (!detailView.overlay.hidden) {
      const selected = findCard(cards, detailView.overlay.dataset.selectedCardId);
      if (selected) detailView.body.replaceChildren(createCardDetailContent(selected, cards.indexOf(selected), paperPacks));
    }
    previousCards.filter(card => card !== addCardView.existingCard).forEach(clearImageReferenceObjectUrls);
    document.dispatchEvent(new CustomEvent('catalog:cards-updated'));
  };

  document.addEventListener('catalog:card-image-library-selected', async () => {
    await hydrateCardImageSources(cards, { preferThumbnail: true });
    renderCurrent();
  });

  document.addEventListener('catalog:cards-restored', async () => {
    try {
      await reloadCards();
    } catch (error) {
      renderCardLibraryError(gallery);
    }
  });

  document.addEventListener('catalog:global-tags-updated', async () => {
    tagCatalog = await loadGlobalTagCatalog();
    addCardView.tagCatalog = tagCatalog;
    addCardView.tagPicker.setCatalog(tagCatalog);
    await reloadCards();
  });

  addCardButtons.forEach(addButton => addButton.addEventListener('click', async () => {
    const uncatalogedPath = pendingUncatalogedCardPath;
    pendingUncatalogedCardPath = '';
    const [defaultOwnerId, lastOwnerId] = await Promise.all([
      loadDefaultOwnerId().catch(() => ''),
      loadCatalogSetting(ADD_CARD_LAST_OWNER_SETTING_ID).catch(() => '')
    ]);
    loadAvailablePaperPacks(addCardView, paperPacks);
    await openAddCardView(addCardView, selectNewCardOwnerId(defaultOwnerId, lastOwnerId, owners));
    if (uncatalogedPath) {
      const result = await loadCardImageFromLibraryPath(uncatalogedPath);
      if (result.image) {
        addCardView.selectedImage = result.image;
        renderSelectedCardImage(addCardView);
      } else {
        addCardView.imageMessage.textContent = 'The selected image is no longer available in the Card image folder.';
      }
    }
  }));
  attachUncatalogedLibraryFinder({
    screen: gallery.closest('#cards'),
    button: document.querySelector('[data-find-uncataloged-cards]'),
    title: 'Cards',
    addButton: gallery.closest('#cards')?.querySelector('[data-add-card-open]'),
    addLabel: 'Add to Card Library',
    refreshEvent: ['catalog:card-saved', 'catalog:cards-updated'],
    onAddItem: async item => {
      const latestCards = await loadSavedCards();
      if (isCardImagePathCataloged([...cards, ...latestCards], item.path)) {
        await reloadCards();
        return false;
      }
      pendingUncatalogedCardPath = item.path;
      return true;
    },
    scan: () => scanUncatalogedCardImages(cards)
  });
  searchInput?.addEventListener('input', renderCurrent);
  favoritesButton?.addEventListener('click', () => {
    favoritesButton.setAttribute(
      'aria-pressed',
      String(favoritesButton.getAttribute('aria-pressed') !== 'true')
    );
    renderCurrent();
  });
  ownerFilter?.addEventListener('change', renderCurrent);
  holidayFilter?.addEventListener('change', renderCurrent);
  statusFilter?.addEventListener('change', renderCurrent);
  tagFilter?.addEventListener('change', (event) => {
    synchronizeGlobalTagFilterChange(event.target, tagFilter);
    renderCurrent();
  });
  sortControl?.addEventListener('change', renderCurrent);
  filterForm?.addEventListener('submit', (event) => event.preventDefault());
  clearFiltersButton?.addEventListener('click', () => {
    searchInput.value = '';
    favoritesButton?.setAttribute('aria-pressed', 'false');
    if (ownerFilter) ownerFilter.value = '';
    if (holidayFilter) holidayFilter.value = '';
    if (statusFilter) statusFilter.value = '';
    clearGlobalTagFilter(tagFilter);
    renderCurrent();
    searchInput.focus();
  });
  document.addEventListener('catalog:owners-updated', () => {
    refreshOwnerFilter(ownerFilter, owners);
    renderCurrent();
  });
  clearTagsButton?.addEventListener('click', () => {
    clearGlobalTagFilter(tagFilter);
    renderCurrent();
  });
  toggleTagsButton?.addEventListener('click', () => {
    const options = tagFilter?.querySelector('[data-card-tag-filter-options]');

    if (!options) {
      return;
    }

    const isExpanded = toggleTagsButton.getAttribute('aria-expanded') === 'true';
    toggleTagsButton.setAttribute('aria-expanded', String(!isExpanded));
    options.hidden = isExpanded;
  });
  addCardView.close.addEventListener('click', () => closeAddCardView(addCardView, addCardButton));
  addCardView.cancel.addEventListener('click', () => closeAddCardView(addCardView, addCardButton));
  addCardView.overlay.addEventListener('click', (event) => {
    if (event.target === addCardView.overlay) {
      closeAddCardView(addCardView, addCardButton);
    }
  });

  gallery.addEventListener('click', async (event) => {
    const clearRecent = event.target.closest('[data-clear-recently-added]');
    if (clearRecent) {
      event.preventDefault();
      event.stopPropagation();
      await clearCardRecentlyAddedStatus(clearRecent.dataset.clearRecentlyAdded, cards, renderCurrent);
      return;
    }
    const editButton = event.target.closest('[data-edit-card]');

    if (editButton) {
      event.preventDefault();
      event.stopPropagation();
      const card = findCard(cards, editButton.dataset.editCard);

      if (card) {
        loadAvailablePaperPacks(addCardView, paperPacks);
        openEditCardView(addCardView, card);
      }
      return;
    }

    const favoriteButton = event.target.closest('[data-toggle-card-favorite]');

    if (favoriteButton) {
      event.stopPropagation();
      await toggleCardFavorite(
        findCard(cards, favoriteButton.dataset.toggleCardFavorite),
        cards,
        favoriteButton,
        renderCurrent
      );
      return;
    }

    const tile = event.target.closest('[data-card-id]');

    if (tile) {
      detailNavigation.open('card', tile.dataset.cardId);
      activeTile = tile;
    }
  });

  gallery.addEventListener('keydown', (event) => {
    if (event.target.closest('[data-toggle-card-favorite], [data-edit-card], [data-clear-recently-added]')) {
      return;
    }

    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }

    const tile = event.target.closest('[data-card-id]');

    if (tile) {
      event.preventDefault();
      detailNavigation.open('card', tile.dataset.cardId);
      activeTile = tile;
    }
  });

  detailView.close.addEventListener('click', () => closeCardDetail());
  detailView.overlay.addEventListener('click', (event) => {
    if (event.target === detailView.overlay) {
      closeCardDetail();
    }
  });

  document.addEventListener('card:detail-request', (event) => {
    detailNavigation.open('card', event.detail?.cardId, { related: true });
  });
  detailView.back.addEventListener('click', (event) => {
    event.stopPropagation();
    detailNavigation.back();
  });
  detailView.panel.addEventListener('click', async (event) => {
    const favoriteButton = event.target.closest('[data-toggle-card-favorite]');
    if (favoriteButton) {
      event.stopPropagation();
      const card = findCard(cards, favoriteButton.dataset.toggleCardFavorite);
      await toggleCardFavorite(card, cards, favoriteButton, () => {
        renderCurrent();
        favoriteButton.replaceWith(createCardFavoriteButton(findCard(cards, card.id)));
      }, detailView.panel);
      return;
    }

    const stampDieLink = event.target.closest('[data-card-detail-stamp-die-set]');
    if (stampDieLink) {
      event.stopPropagation();
      detailNavigation.open('stamp', stampDieLink.dataset.cardDetailStampDieSet, { related: true });
      return;
    }
    const paperPackLink = event.target.closest('[data-card-detail-paper-pack]');

    if (paperPackLink) {
      event.stopPropagation();
      detailNavigation.open('paper', paperPackLink.dataset.cardDetailPaperPack, { related: true });

      return;
    }

    const deleteButton = event.target.closest('[data-delete-card]');

    if (deleteButton) {
      const card = findCard(cards, deleteButton.dataset.deleteCard);

      if (card && deleteSelectedCard(card, cards, detailView, activeTile, renderCurrent)) {
        activeTile = null;
      }

      return;
    }

    const editButton = event.target.closest('[data-edit-card]');

    if (!editButton) {
      return;
    }

    const card = findCard(cards, editButton.dataset.editCard);

    if (card) {
      closeCardDetail();
      loadAvailablePaperPacks(addCardView, paperPacks);
      openEditCardView(addCardView, card);
    }
  });

  addCardView.form.addEventListener('submit', async () => {
    const isNewCard = !addCardView.existingCard;
    const owner = resolveOwnerPicker(addCardView.owner, addCardView.newOwner, owners);
    if (!owner) return;
    const card = createCardRecord(addCardView);
    card.ownerId = owner.id;
    addCardView.save.disabled = true;

    try {
      const usedStandardImageInput = addCardView.selectedImage?.imageSelectionStrategy === 'standard-file-input';
      if (isNewCard && addCardView.selectedImage?.imagePath) {
        const latestCards = await loadSavedCards();
        if (isCardImagePathCataloged([...cards, ...latestCards], addCardView.selectedImage.imagePath)) {
          addCardView.imageMessage.textContent = 'This image is already represented in the Card Library. Choose another image.';
          await reloadCards();
          return;
        }
      }
      const existingOwnerIndex = owners.findIndex((candidate) => candidate.id === owner.id);
      if (existingOwnerIndex < 0 || !isActiveOwner(owners[existingOwnerIndex])) {
        await saveOwner(owner);
        if (existingOwnerIndex >= 0) owners.splice(existingOwnerIndex, 1, owner);
        else owners.push(owner);
        refreshOwnerOptions(owners);
        notifyOwnerRegistryUpdated();
      }
      const imageResult = await prepareCardImageForSave(card, addCardView.selectedImage);
      await saveCard(imageResult.card);
      await hydrateCardImageSources([imageResult.card], { preferThumbnail: true });
      const existingCardIndex = cards.findIndex((candidate) => candidate.id === imageResult.card.id);

      if (existingCardIndex >= 0) {
        clearImageReferenceObjectUrls(cards[existingCardIndex]);
        cards.splice(existingCardIndex, 1, imageResult.card);
      } else {
        cards.push(imageResult.card);
      }
      sortCards(cards);
      refreshSearchIndex();
      refreshFilterOptions();
      renderCurrent();
      document.dispatchEvent(new CustomEvent('catalog:card-saved'));
      if (isNewCard && card.ownerId) {
        saveCatalogSetting(ADD_CARD_LAST_OWNER_SETTING_ID, card.ownerId).catch(() => {});
      }
      closeAddCardView(addCardView, addCardButton);
      if (isNewCard) {
        window.location.hash = 'cards';
      }

      if (imageResult.usedFallback && !usedStandardImageInput) {
        window.alert('The card was saved, but its image was kept in browser storage because the Card image folder was unavailable.');
      }
    } catch (error) {
      window.alert('The card could not be saved.');
    } finally {
      addCardView.save.disabled = false;
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !addCardView.overlay.hidden) {
      closeAddCardView(addCardView, addCardButton);
      return;
    }

    if (event.key === 'Escape' && !detailView.overlay.hidden) {
      closeCardDetail();
    }
  });

  endSearchTiming('Card filter handlers ready', initializationStartedAt);
  reportSearchStartup('Card filter handlers ready', { records: cards.length });
  void (async () => {
    try {
      await stampNames.refresh(false);
      await reloadCards();
    } catch (error) {
      renderCardLibraryError(gallery);
    }
  })();

  return cards;
}

export function createAddCardView({ owners = [], tagCatalog, loadStampDieSets = loadSavedStampDieSets } = {}) {
  const overlay = document.createElement('div');
  overlay.className = 'card-add-overlay';
  overlay.hidden = true;

  const panel = document.createElement('aside');
  panel.className = 'card-add-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'card-add-title');

  const header = document.createElement('header');
  header.className = 'card-add-header';
  const title = document.createElement('h3');
  title.id = 'card-add-title';
  title.textContent = 'Add Card';

  const close = document.createElement('button');
  close.className = 'card-add-close';
  close.type = 'button';
  close.setAttribute('aria-label', 'Close Add Card');
  close.textContent = String.fromCodePoint(215);
  header.append(title, close);

  const form = document.createElement('form');
  form.className = 'card-add-form';
  form.addEventListener('submit', (event) => event.preventDefault());

  const content = document.createElement('div');
  content.className = 'card-add-form-content';

  const layout = document.createElement('div');
  layout.className = 'card-add-form-layout';
  const imagePicker = createCardImagePicker();

  const controls = document.createElement('div');
  controls.className = 'card-add-controls';
  const dateCreated = document.createElement('input');
  dateCreated.type = 'date';
  dateCreated.name = 'dateCreated';
  const status = document.createElement('select');
  status.name = 'status';
  status.append(new Option('Available', 'available'), new Option('Sent', 'sent'));
  const owner = document.createElement('select');
  owner.name = 'ownerId';
  owner.required = true;
  const newOwner = document.createElement('input');
  newOwner.type = 'text';
  newOwner.name = 'owner';
  newOwner.placeholder = 'New owner name';
  initializeOwnerPicker(owner, newOwner, owners);
  const sizePreset = document.createElement('select');
  sizePreset.name = 'cardSize';
  Object.entries(CARD_SIZE_PRESETS).forEach(([value, preset]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = preset.label;
    sizePreset.append(option);
  });

  const dimensions = document.createElement('div');
  dimensions.className = 'card-add-dimensions';
  const width = createDimensionInput('width');
  const height = createDimensionInput('height');
  const favorite = document.createElement('input');
  favorite.type = 'checkbox';
  favorite.name = 'favorite';
  const recentlyAdded = document.createElement('input');
  recentlyAdded.type = 'checkbox';
  recentlyAdded.name = 'recentlyAdded';
  recentlyAdded.defaultChecked = true;
  const statusFields = document.createElement('div');
  statusFields.className = 'form-checkbox-row';
  statusFields.append(createFavoriteField(favorite), createFavoriteField(recentlyAdded, 'Recently Added'));
  dimensions.append(
    createAddCardField('Width (inches)', width),
    createAddCardField('Height (inches)', height)
  );
  controls.append(
    createAddCardField('Date Created', dateCreated),
    createAddCardField('Owner', owner, newOwner),
    createAddCardField('Status', status),
    createAddCardField('Card Size', sizePreset),
    dimensions,
    statusFields
  );
  const tagPicker = createTagPicker({
    label: 'Tags',
    productType: 'card',
    catalog: tagCatalog
  });
  controls.append(tagPicker.element);
  const paperPackPicker = createPaperPackPicker();
  controls.append(paperPackPicker.section);
  const stampDiePicker = createPaperPackPicker({
    heading: 'Stamps & Dies Used', search: 'Search stamp & die sets by name',
    results: 'Stamp & die set search results', selected: 'Selected stamp & die sets'
  });
  const legacyStampReview = document.createElement('div');
  legacyStampReview.className = 'card-legacy-stamp-review';
  stampDiePicker.section.append(legacyStampReview);
  controls.append(stampDiePicker.section);
  const notes = document.createElement('textarea');
  notes.name = 'notes';
  notes.rows = 4;
  controls.append(createAddCardField('Notes', notes));
  layout.append(imagePicker.container, controls);
  content.append(layout);

  const actions = document.createElement('div');
  actions.className = 'card-add-actions';
  const cancel = document.createElement('button');
  cancel.className = 'button';
  cancel.type = 'button';
  cancel.textContent = 'Cancel';
  const save = document.createElement('button');
  save.className = 'button button-primary';
  save.type = 'submit';
  save.textContent = 'Save';
  actions.append(cancel, save);
  form.append(content, actions);
  panel.append(header, form);
  overlay.append(panel);

  const addCardView = {
    overlay,
    panel,
    form,
    title,
    close,
    cancel,
    save,
    owners,
    dateCreated,
    notes,
    status,
    owner,
    newOwner,
    sizePreset,
    width,
    height,
    favorite,
    recentlyAdded,
    // Unresolved legacy names are reviewed through the existing Set lookup.
    stampSets: [],
    tagCatalog,
    tagPicker,
    imageChooseButton: imagePicker.choose,
    imagePreview: imagePicker.preview,
    imagePlaceholder: imagePicker.placeholder,
    imageMessage: imagePicker.message,
    selectedImage: null,
    existingCard: null,
    existingImageSource: '',
    paperPackSearch: paperPackPicker.search,
    paperPackResults: paperPackPicker.results,
    paperPackSelected: paperPackPicker.selected,
    paperPackStatus: paperPackPicker.status,
    stampDiePicker,
    legacyStampReview,
    resolvingLegacyStampName: null,
    loadStampDieSets,
    availableStampDieSets: [],
    stampDieSetIds: [],
    stampDieLoadSession: 0,
    availablePaperPacks: [],
    paperPackIds: []
  };
  stampDiePicker.search.addEventListener('input', () => renderStampDiePicker(addCardView));
  stampDiePicker.results.addEventListener('click', (event) => {
    const button = event.target.closest('[data-add-stamp-die-set]');
    const id = button?.dataset.addStampDieSet;
    if (addCardView.save.disabled || !id ||
        !addCardView.availableStampDieSets.some((set) => set.id === id)) return;
    const legacyName = addCardView.resolvingLegacyStampName;
    if ((button.dataset.resolvesLegacyStampName || null) !== legacyName) return;
    if (!legacyName && addCardView.stampDieSetIds.includes(id)) return;
    if (!addCardView.stampDieSetIds.includes(id)) addCardView.stampDieSetIds.push(id);
    if (legacyName) {
      addCardView.stampSets = addCardView.stampSets.filter((name) => name !== legacyName);
      addCardView.resolvingLegacyStampName = null;
    }
    stampDiePicker.search.value = '';
    renderStampDiePicker(addCardView);
    stampDiePicker.search.focus();
  });
  legacyStampReview.addEventListener('click', (event) => {
    if (addCardView.save.disabled) return;
    const find = event.target.closest('[data-resolve-legacy-stamp]');
    const discard = event.target.closest('[data-discard-legacy-stamp]');
    const cancel = event.target.closest('[data-cancel-legacy-stamp]');
    if (find && !addCardView.stampDieLoading && !addCardView.stampDieLoadError) {
      const name = find.dataset.resolveLegacyStamp;
      if (!addCardView.stampSets.includes(name)) return;
      addCardView.resolvingLegacyStampName = name;
      stampDiePicker.search.value = name;
    } else if (discard) {
      const name = discard.dataset.discardLegacyStamp;
      addCardView.stampSets = addCardView.stampSets.filter((candidate) => candidate !== name);
      if (addCardView.resolvingLegacyStampName === name) {
        addCardView.resolvingLegacyStampName = null;
        stampDiePicker.search.value = '';
      }
    } else if (cancel) {
      addCardView.resolvingLegacyStampName = null;
      stampDiePicker.search.value = '';
    } else return;
    renderStampDiePicker(addCardView);
    if (find || cancel) stampDiePicker.search.focus();
  });
  stampDiePicker.selected.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-stamp-die-set]');
    if (!button) return;
    addCardView.stampDieSetIds = addCardView.stampDieSetIds.filter((id) => id !== button.dataset.removeStampDieSet);
    renderStampDiePicker(addCardView);
  });
  sizePreset.addEventListener('change', () => applyCardSizePreset(addCardView));
  imagePicker.choose.addEventListener('click', async () => {
    if (imagePicker.selectionMode === 'standard-file-input') {
      imagePicker.fileInput.click();
      return;
    }

    const result = await chooseCardImageFromLibrary();

    if (result.image) {
      clearSelectedCardImage(addCardView.selectedImage);
      addCardView.selectedImage = result.image;
      renderSelectedCardImage(addCardView);
    }

    imagePicker.message.textContent = result.message || result.image?.name || '';
  });
  imagePicker.fileInput.addEventListener('change', async () => {
    const [file] = imagePicker.fileInput.files || [];
    imagePicker.fileInput.value = '';

    if (!file) return;

    const result = await createCardImageFromFile(file, window);

    if (result.image) {
      clearSelectedCardImage(addCardView.selectedImage);
      addCardView.selectedImage = result.image;
      renderSelectedCardImage(addCardView);
    }

    imagePicker.message.textContent = result.message || result.image?.name || '';
  });
  paperPackPicker.search.addEventListener('input', () => renderPaperPackSearchResults(addCardView));
  paperPackPicker.results.addEventListener('click', (event) => {
    const button = event.target.closest('[data-add-paper-pack]');

    if (button) {
      addTemporaryPaperPack(addCardView, button.dataset.addPaperPack);
    }
  });
  paperPackPicker.selected.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-paper-pack]');

    if (button) {
      removeTemporaryPaperPack(addCardView, button.dataset.removePaperPack);
    }
  });
  resetAddCardForm(addCardView);
  return addCardView;
}

export function openAddCardView(addCardView, ownerId = '') {
  resetAddCardForm(addCardView);
  setOwnerPickerValue(addCardView.owner, addCardView.newOwner, ownerId, '', addCardView.owners);
  addCardView.overlay.hidden = false;
  addCardView.close.focus();
  return loadAvailableStampDieSets(addCardView);
}

export function openEditCardView(addCardView, card) {
  resetAddCardForm(addCardView);
  addCardView.existingCard = card;
  addCardView.title.textContent = 'Edit Card';
  addCardView.save.textContent = 'Save Changes';
  addCardView.dateCreated.value = card.dateCreated;
  addCardView.notes.value = normalizeCardNotes(card.notes);
  addCardView.status.value = card.status;
  setOwnerPickerValue(addCardView.owner, addCardView.newOwner, card.ownerId, '', addCardView.owners);
  addCardView.sizePreset.value = getCardSizePreset(card.size);
  applyCardSizePreset(addCardView);
  addCardView.width.value = card.size.width;
  addCardView.height.value = card.size.height;
  addCardView.favorite.checked = card.favorite;
  addCardView.recentlyAdded.checked = card.recentlyAdded === true;
  addCardView.stampSets = [...(card.stampSets || [])];
  addCardView.tagPicker.setSelectedTagIds(resolveItemTagIds(card, addCardView.tagCatalog, 'card', 'tags'));
  addCardView.paperPackIds = [...(card.paperPackIds || [])];
  addCardView.stampDieSetIds = normalizeStampDieSetIds(card.stampDieSetIds);
  addCardView.existingImageSource = getCardDetailImageSource(card);
  ensureImageReferenceOriginal(card).then(source => {
    if (source && addCardView.existingCard === card && !addCardView.overlay.hidden) {
      addCardView.existingImageSource = source;
      renderSelectedCardImage(addCardView);
    }
  });
  addCardView.imageMessage.textContent = card.imageName || '';
  renderSelectedPaperPacks(addCardView);
  renderPaperPackSearchResults(addCardView);
  renderSelectedCardImage(addCardView);
  addCardView.overlay.hidden = false;
  addCardView.close.focus();
  return loadAvailableStampDieSets(addCardView);
}

function closeAddCardView(addCardView, addCardButton) {
  if (addCardView.overlay.hidden) {
    return;
  }

  addCardView.overlay.hidden = true;
  resetAddCardForm(addCardView);
  addCardButton.focus();
}

function createAddCardField(labelText, control, secondaryControl = null) {
  const label = document.createElement('label');
  label.className = 'card-add-field';
  const text = document.createElement('span');
  text.textContent = labelText;
  label.append(text, control);
  if (secondaryControl) label.append(secondaryControl);
  return label;
}

function createFavoriteField(control, labelText = 'Favorite') {
  const label = document.createElement('label');
  label.className = 'card-add-favorite-field';
  const text = document.createElement('span');
  text.textContent = labelText;
  label.append(control, text);
  return label;
}

function createCardImagePicker() {
  const container = document.createElement('section');
  container.className = 'card-add-image-picker';
  const previewFrame = document.createElement('div');
  previewFrame.className = 'card-add-image-preview-frame';
  const preview = document.createElement('img');
  preview.className = 'card-add-image-preview';
  preview.alt = 'Selected card preview';
  preview.hidden = true;
  const placeholder = document.createElement('p');
  placeholder.className = 'card-add-image-placeholder';
  placeholder.textContent = 'No image selected';
  previewFrame.append(preview, placeholder);

  const choose = document.createElement('button');
  choose.className = 'button';
  choose.type = 'button';
  choose.textContent = 'Choose Card Image';
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.jpg,.jpeg,.png,.webp,.gif,image/jpeg,image/png,image/webp,image/gif';
  fileInput.className = 'visually-hidden';
  const selectionMode = getCardImageSelectionMode(window);
  choose.disabled = selectionMode === 'unavailable';
  const message = document.createElement('p');
  message.className = 'card-add-image-message';
  message.setAttribute('aria-live', 'polite');
  container.append(previewFrame, choose, fileInput, message);

  return { container, choose, fileInput, message, placeholder, preview, selectionMode };
}

function renderSelectedCardImage(addCardView) {
  const imageSource = addCardView.selectedImage?.previewSrc || addCardView.existingImageSource;
  const hasImage = Boolean(imageSource);
  addCardView.imagePreview.hidden = !hasImage;
  addCardView.imagePlaceholder.hidden = hasImage;
  addCardView.imagePreview.src = hasImage ? imageSource : '';

  if (addCardView.selectedImage) {
    addCardView.imageMessage.textContent = addCardView.selectedImage.name;
  }
}

function createDimensionInput(name) {
  const input = document.createElement('input');
  input.type = 'number';
  input.name = name;
  input.min = '0.25';
  input.step = '0.25';
  input.inputMode = 'decimal';
  return input;
}

export function createPaperPackPicker(labels = {
  heading: 'Paper Packs Used', search: 'Search paper packs by name',
  results: 'Paper pack search results', selected: 'Selected paper packs'
}) {
  const section = document.createElement('section');
  section.className = 'card-add-paper-packs';
  const heading = document.createElement('h4');
  heading.textContent = labels.heading;
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = labels.search;
  search.setAttribute('aria-label', labels.search);
  const status = document.createElement('p');
  status.className = 'card-add-paper-pack-status';
  status.setAttribute('aria-live', 'polite');
  const results = document.createElement('ul');
  results.className = 'card-add-paper-pack-results';
  results.setAttribute('aria-label', labels.results);
  const selected = document.createElement('ul');
  selected.className = 'card-add-selected-packs';
  selected.setAttribute('aria-label', labels.selected);
  section.append(heading, search, status, results, selected);
  return { section, search, status, results, selected };
}

function loadAvailablePaperPacks(addCardView, paperPacks) {
  addCardView.availablePaperPacks = paperPacks
    .filter((paperPack) => paperPack.id && paperPack.name)
    .sort((first, second) => first.name.localeCompare(second.name));
  renderPaperPackSearchResults(addCardView);
}

function renderPaperPackSearchResults(addCardView) {
  const query = addCardView.paperPackSearch.value.trim().toLowerCase();
  addCardView.paperPackResults.replaceChildren();

  if (!query) {
    addCardView.paperPackStatus.textContent = 'Type to search paper packs.';
    return;
  }

  const matches = addCardView.availablePaperPacks.filter((paperPack) =>
    paperPack.name.toLowerCase().includes(query) && !addCardView.paperPackIds.includes(paperPack.id)
  );
  addCardView.paperPackStatus.textContent = matches.length === 0 ? 'No matching paper packs.' : '';

  matches.forEach((paperPack) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.addPaperPack = paperPack.id;
    button.textContent = paperPack.name;
    item.append(button);
    addCardView.paperPackResults.append(item);
  });
}

function addTemporaryPaperPack(addCardView, paperPackId) {
  if (!paperPackId || addCardView.paperPackIds.includes(paperPackId)) {
    return;
  }

  addCardView.paperPackIds.push(paperPackId);
  addCardView.paperPackSearch.value = '';
  renderSelectedPaperPacks(addCardView);
  renderPaperPackSearchResults(addCardView);
  addCardView.paperPackSearch.focus();
}

function removeTemporaryPaperPack(addCardView, paperPackId) {
  addCardView.paperPackIds = addCardView.paperPackIds.filter((id) => id !== paperPackId);
  renderSelectedPaperPacks(addCardView);
  renderPaperPackSearchResults(addCardView);
}

function renderSelectedPaperPacks(addCardView) {
  addCardView.paperPackSelected.replaceChildren();

  addCardView.paperPackIds.forEach((paperPackId) => {
    const paperPack = addCardView.availablePaperPacks.find((candidate) => candidate.id === paperPackId);

    if (!paperPack) {
      return;
    }

    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = paperPack.name;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.dataset.removePaperPack = paperPack.id;
    remove.setAttribute('aria-label', `Remove ${paperPack.name}`);
    remove.textContent = String.fromCodePoint(215);
    item.append(name, remove);
    addCardView.paperPackSelected.append(item);
  });
}

async function loadAvailableStampDieSets(view) {
  const session = view.stampDieLoadSession;
  view.stampDieLoading = true;
  view.stampDieLoadError = false;
  renderStampDiePicker(view);
  try {
    const sets = await view.loadStampDieSets();
    if (session !== view.stampDieLoadSession) return;
    view.availableStampDieSets = sets.filter((set) => set.id && set.name)
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    if (session !== view.stampDieLoadSession) return;
    view.stampDieLoadError = true;
  }
  if (session !== view.stampDieLoadSession) return;
  view.stampDieLoading = false;
  renderStampDiePicker(view);
}

function renderStampDiePicker(view) {
  const { search, status, results, selected } = view.stampDiePicker;
  results.replaceChildren();
  selected.replaceChildren();
  renderLegacyStampReview(view);
  const setsById = new Map(view.availableStampDieSets.map((set) => [set.id, set]));
  for (const id of view.stampDieSetIds) {
    const set = setsById.get(id);
    // Missing Sets stay in the draft IDs, just as missing Paper Pack selections do.
    if (!set) continue;
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = set.name;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.dataset.removeStampDieSet = id;
    remove.setAttribute('aria-label', `Remove ${set.name}`);
    remove.textContent = String.fromCodePoint(215);
    item.append(name, remove);
    selected.append(item);
  }
  search.disabled = view.stampDieLoading || view.stampDieLoadError;
  if (view.stampDieLoading || view.stampDieLoadError) {
    status.textContent = view.stampDieLoading ? 'Loading stamp & die sets?'
      : 'Stamp & die sets could not be loaded. Reopen this form to retry. Saved selections will be preserved.';
    return;
  }
  const query = search.value.trim().toLowerCase();
  if (!query) {
    status.textContent = view.resolvingLegacyStampName
      ? `Search for the Set to link to "${view.resolvingLegacyStampName}".`
      : 'Type to search stamp & die sets.';
    return;
  }
  const matches = view.availableStampDieSets.filter((set) =>
    set.name.toLowerCase().includes(query) && (view.resolvingLegacyStampName || !view.stampDieSetIds.includes(set.id)));
  status.textContent = view.resolvingLegacyStampName
    ? `Choose a Set to replace "${view.resolvingLegacyStampName}".${matches.length ? '' : ' No matches; try a different search or leave this name for later.'}`
    : matches.length ? '' : 'No matching stamp & die sets.';
  for (const set of matches) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.addStampDieSet = set.id;
    button.textContent = set.name;
    if (view.resolvingLegacyStampName) {
      button.dataset.resolvesLegacyStampName = view.resolvingLegacyStampName;
      const owner = view.owners.find((entry) => entry.id === set.ownerId)?.name || 'Owner not recorded';
      button.textContent = `${set.name} (${set.releaseYear || 'Year unknown'}; ${owner})`;
      button.setAttribute('aria-label', `Link ${view.resolvingLegacyStampName} to ${button.textContent}`);
    }
    item.append(button);
    results.append(item);
  }
}

function renderLegacyStampReview(view) {
  const container = view.legacyStampReview;
  container.replaceChildren();
  if (!view.stampSets.length) return;
  const heading = document.createElement('h5');
  heading.textContent = 'Unresolved Stamp Set names';
  const help = document.createElement('p');
  help.className = 'card-add-paper-pack-status';
  help.textContent = 'These saved names could not be matched automatically. Link each to a Set, discard the old name, or leave it for later. Changes apply when you save.';
  const list = document.createElement('ul');
  list.className = 'card-add-selected-packs';
  for (const name of view.stampSets) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = name;
    const resolve = document.createElement('button');
    resolve.type = 'button';
    resolve.dataset.resolveLegacyStamp = name;
    resolve.textContent = 'Find Set';
    resolve.setAttribute('aria-label', `Find a Set for ${name}`);
    resolve.disabled = view.stampDieLoading || view.stampDieLoadError;
    const discard = document.createElement('button');
    discard.type = 'button';
    discard.dataset.discardLegacyStamp = name;
    discard.textContent = 'Discard name';
    discard.setAttribute('aria-label', `Discard legacy name ${name}`);
    item.append(label, resolve, discard);
    if (view.resolvingLegacyStampName === name) {
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.dataset.cancelLegacyStamp = '';
      cancel.textContent = 'Cancel linking';
      item.append(cancel);
    }
    list.append(item);
  }
  container.append(heading, help, list);
}

function resetAddCardForm(addCardView) {
  addCardView.resolvingLegacyStampName = null;
  addCardView.stampSets = [];
  addCardView.stampDieLoadSession += 1;
  addCardView.stampDieSetIds = [];
  addCardView.availableStampDieSets = [];
  addCardView.stampDieLoading = false;
  addCardView.stampDieLoadError = false;
  addCardView.stampDiePicker.search.value = '';
  renderStampDiePicker(addCardView);
  clearSelectedCardImage(addCardView.selectedImage);
  addCardView.form.reset();
  addCardView.recentlyAdded.checked = true;
  addCardView.dateCreated.value = getLocalDateValue();
  addCardView.notes.value = '';
  addCardView.status.value = 'available';
  addCardView.sizePreset.value = 'a2-portrait';
  addCardView.paperPackIds = [];
  addCardView.tagPicker.reset();
  addCardView.stampSets = [];
  addCardView.selectedImage = null;
  addCardView.releaseRetiredImage?.(addCardView.existingCard);
  addCardView.existingCard = null;
  addCardView.existingImageSource = '';
  addCardView.title.textContent = 'Add Card';
  addCardView.save.textContent = 'Save';
  addCardView.imageMessage.textContent = '';
  addCardView.paperPackSearch.value = '';
  applyCardSizePreset(addCardView);
  renderSelectedPaperPacks(addCardView);
  renderPaperPackSearchResults(addCardView);
  renderSelectedCardImage(addCardView);
}

function applyCardSizePreset(addCardView) {
  const preset = CARD_SIZE_PRESETS[addCardView.sizePreset.value];
  const isCustom = addCardView.sizePreset.value === 'custom';
  addCardView.width.readOnly = !isCustom;
  addCardView.height.readOnly = !isCustom;
  addCardView.width.value = preset.width;
  addCardView.height.value = preset.height;
}


export function createCardRecord(addCardView) {
  const timestamp = new Date().toISOString();
  const existingCard = addCardView.existingCard;
  const selectedTags = addCardView.tagPicker.getSelectedTags();

  return {
    ...(existingCard || {}),
    ...(addCardView.recentlyAdded
      ? { recentlyAdded: addCardView.recentlyAdded.checked }
      : existingCard
        ? (Object.hasOwn(existingCard, 'recentlyAdded') ? { recentlyAdded: existingCard.recentlyAdded } : {})
        : { recentlyAdded: true }),
    id: existingCard?.id || createCardId(timestamp),
    status: addCardView.status.value === 'sent' ? 'sent' : 'available',
    dateCreated: addCardView.dateCreated.value,
    notes: normalizeCardNotes(addCardView.notes.value),
    size: {
      preset: addCardView.sizePreset.value,
      width: Number(addCardView.width.value),
      height: Number(addCardView.height.value)
    },
    tagIds: selectedTags.map((tag) => tag.id),
    tags: selectedTags.map((tag) => tag.name),
    stampSets: [...addCardView.stampSets],
    paperPackIds: [...addCardView.paperPackIds],
    stampDieSetIds: normalizeStampDieSetIds(addCardView.stampDieSetIds ?? existingCard?.stampDieSetIds),
    colorIds: [...(existingCard?.colorIds || [])],
    favorite: addCardView.favorite.checked,
    createdAt: existingCard?.createdAt || timestamp,
    updatedAt: timestamp
  };
}

export function selectNewCardOwnerId(defaultOwnerId, lastOwnerId, owners = []) {
  const ownerIds = new Set(owners.filter(isActiveOwner).map((owner) => owner.id));
  if (ownerIds.has(defaultOwnerId)) return defaultOwnerId;
  if (ownerIds.has(lastOwnerId)) return lastOwnerId;
  return '';
}

function getCardSizePreset(size) {
  if (size?.preset && CARD_SIZE_PRESETS[size.preset]) {
    return size.preset;
  }

  const matchingPreset = Object.entries(CARD_SIZE_PRESETS).find(([, preset]) =>
    preset.width === size?.width && preset.height === size?.height
  );
  return matchingPreset?.[0] || 'custom';
}

function createCardId(createdAt) {
  const randomPart = globalThis.crypto?.randomUUID?.();
  return randomPart
    ? `card-${randomPart}`
    : `card-${createdAt.replace(/\D/g, '')}-${Math.random().toString(36).slice(2, 10)}`;
}

export function filterAndSortCards(cards, options = {}) {
  const query = String(options.query || '').trim().toLocaleLowerCase();
  const filteredCards = cards.filter((card) => {
    if (options.favoritesOnly && !card.favorite) {
      return false;
    }

    if (options.ownerId && card.ownerId !== options.ownerId) {
      return false;
    }

    if (options.status && card.status !== options.status) {
      return false;
    }

    if (!matchesHolidayFilter(
      card.tagIds || [],
      options.holiday,
      options.holidayIdentity || resolveHolidayFilterIdentity(options.tagCatalog),
      options.tagCatalog,
      options.tagFilterIndex
    )) {
      return false;
    }

    if (!matchesGlobalTagFilters(card.tagIds || [], options.selectedTags, options.tagCatalog, options.tagFilterIndex)) {
      return false;
    }

    if (!query) {
      return true;
    }

    const searchableValues = options.searchTextById?.get(card.id) ??
      getCardSearchValues(card, options);

    return searchableValues.some((value) => String(value || '').toLocaleLowerCase().includes(query));
  });

  return sortCards(filteredCards, options.sortOrder);
}

function getCardSearchValues(card, options = {}) {
  return [
    ...getGlobalTagSearchNames(card.tagIds || [], options.tagCatalog, options.tagFilterIndex),
    ...(card.stampSets || []),
    ...(card.paperPackIds || []).map((paperPackId) => options.paperPackNamesById?.get(paperPackId)),
    card.dateCreated
  ].map((value) => String(value || '').toLocaleLowerCase());
}

function updateCardQuickFilterStates({ favoritesButton, ownerFilter, holidayFilter, statusFilter }) {
  const favoritesOnly = favoritesButton?.getAttribute('aria-pressed') === 'true';
  const favoritesIcon = favoritesButton?.querySelector('.card-library-favorites-icon');
  if (favoritesIcon) favoritesIcon.textContent = favoritesOnly ? '♥' : '♡';

  for (const control of [ownerFilter, holidayFilter, statusFilter]) {
    control?.closest('.card-library-quick-filter')?.classList.toggle('is-active', Boolean(control.value));
  }
}

function hasGlobalTagFilterSelection(selection = {}) {
  return (selection.individualTagIds || []).length > 0 || (selection.categories || []).length > 0;
}

function sortCards(cards, sortOrder = 'recently-added') {
  const direction = sortOrder === 'date-asc' ? 1 : -1;

  return cards.sort((first, second) => {
    if (sortOrder === 'recently-added') {
      const recentComparison = Number(second.recentlyAdded === true) - Number(first.recentlyAdded === true);
      if (recentComparison) return recentComparison;
      if (first.recentlyAdded === true && second.recentlyAdded === true) {
        const timestampComparison = compareCreatedAtDescending(first.createdAt, second.createdAt);
        if (timestampComparison) return timestampComparison;
      }
      // Cards have no title, so their non-recent fallback remains newest date first.
      return String(second.dateCreated || '').localeCompare(String(first.dateCreated || '')) ||
        compareCreatedAtDescending(first.createdAt, second.createdAt);
    }

    if (sortOrder === 'favorite-desc') {
      const favoriteComparison = Number(Boolean(second.favorite)) - Number(Boolean(first.favorite));

      if (favoriteComparison) {
        return favoriteComparison;
      }
    }

    return String(first.dateCreated).localeCompare(String(second.dateCreated)) * direction ||
      String(first.createdAt || '').localeCompare(String(second.createdAt || '')) * direction;
  });
}

function compareCreatedAtDescending(firstValue, secondValue) {
  const firstTimestamp = Date.parse(firstValue || '');
  const secondTimestamp = Date.parse(secondValue || '');
  const firstIsValid = Number.isFinite(firstTimestamp);
  const secondIsValid = Number.isFinite(secondTimestamp);
  if (firstIsValid !== secondIsValid) return firstIsValid ? -1 : 1;
  if (!firstIsValid || firstTimestamp === secondTimestamp) return 0;
  return secondTimestamp - firstTimestamp;
}

function renderCardLibrary(gallery, cards, totalCount = cards.length, paperPackNamesById = new Map(), stampDieSetNamesById = null) {
  let renderTiles = cardTileRenderers.get(gallery);
  if (!renderTiles) {
    renderTiles = createKeyedElementRenderer();
    cardTileRenderers.set(gallery, renderTiles);
  }
  const tiles = renderTiles(cards, {
    keyOf: (card) => card.id,
    identityOf: (card) => [card, getCardLibraryImageSource(card), paperPackNamesById, stampDieSetNamesById],
    create: (card, index) => createCardTile(card, index, paperPackNamesById, stampDieSetNamesById),
    update: (tile, card, index) => {
      const image = tile.querySelector('.card-library-placeholder');
      if (!image) return;
      image.className = `card-library-placeholder card-library-placeholder-${getCardPlaceholderNumber(index)}`;
      applyCardMockupSize(image, card);
    }
  });

  if (cards.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'card-library-empty';
    empty.textContent = totalCount > 0
      ? 'No cards match the current filters.'
      : 'No cards have been added yet.';
    gallery.replaceChildren(empty);
    return;
  }

  gallery.replaceChildren(...tiles);
}

function updateCardLibraryResultCount(resultCount, visibleCount, totalCount) {
  if (!resultCount) {
    return;
  }

  const cardLabel = totalCount === 1 ? 'card' : 'cards';
  resultCount.textContent = `Showing ${visibleCount} of ${totalCount} ${cardLabel}`;
}

function renderCardLibraryError(gallery) {
  const error = document.createElement('p');
  error.className = 'card-library-empty';
  error.textContent = 'Cards could not be loaded.';
  gallery.replaceChildren(error);
}

function createCardTile(card, index, paperPackNamesById, stampDieSetNamesById) {
  const tile = document.createElement('article');
  tile.className = 'card-library-tile';
  tile.dataset.cardId = card.id;
  tile.setAttribute('role', 'button');
  tile.setAttribute('tabindex', '0');
  tile.setAttribute('aria-haspopup', 'dialog');
  tile.setAttribute('aria-label', `View card created ${card.dateCreated}`);

  const image = document.createElement('div');
  image.className = `card-library-placeholder card-library-placeholder-${getCardPlaceholderNumber(index)}`;
  applyCardMockupSize(image, card);

  const cardImage = createCardImage(card, 'card-library-image', getCardLibraryImageSource(card));

  if (cardImage) {
    cardImage.loading = 'lazy';
    image.append(cardImage);
  } else {
    image.append(createMissingCardImageMessage());
  }

  const favorite = createCardFavoriteButton(card);


  const metadata = createCardLibraryMetadata(card, paperPackNamesById, stampDieSetNamesById);
  const actions = createCardLibraryActions(card);

  const tagList = document.createElement('ul');
  tagList.className = 'card-library-tags';
  tagList.setAttribute('aria-label', 'Card tags');

  card.tags.forEach((tag) => {
    const item = document.createElement('li');
    item.textContent = tag;
    tagList.append(item);
  });

  const titleRow = document.createElement('div');
  titleRow.className = 'card-title-row card-library-title-row';
  titleRow.append(tagList, favorite);
  const contextBar = createCardContextBar({ ...card, name: `card created ${card.dateCreated}` });
  if (contextBar) tile.append(contextBar);
  tile.append(image, titleRow, metadata, actions);
  return tile;
}

function createCardLibraryActions(card) {
  const actions = document.createElement('div');
  const editButton = document.createElement('button');

  actions.className = 'card-library-actions';
  editButton.className = 'card-edit-button card-library-edit-button';
  editButton.type = 'button';
  editButton.dataset.editCard = card.id;
  editButton.textContent = 'Edit';
  editButton.setAttribute('aria-label', `Edit card created ${card.dateCreated}`);
  actions.append(editButton);
  return actions;
}

export function createCardLibraryMetadata(card, paperPackNamesById, stampDieSetNamesById = null) {
  const metadata = document.createElement('dl');
  const dateCreated = formatCardLibraryDate(card.dateCreated);
  const paperPackNames = (card.paperPackIds || [])
    .map((paperPackId) => paperPackNamesById.get(paperPackId))
    .filter(Boolean);

  metadata.className = 'card-library-metadata';
  appendCardLibraryMetadata(metadata, 'Paper Packs', paperPackNames);
  appendCardLibraryMetadata(metadata, 'Stamps & Dies', resolveCardLibraryStampNames(card, stampDieSetNamesById));
  appendCardLibraryCreatedDate(metadata, dateCreated);
  return metadata;
}

function appendCardLibraryCreatedDate(metadata, dateCreated) {
  if (!dateCreated) {
    return;
  }

  const group = document.createElement('div');
  const term = document.createElement('dt');
  const description = document.createElement('dd');

  group.className = 'card-library-created-date';
  term.textContent = 'Created:';
  description.textContent = dateCreated;
  group.append(term, description);
  metadata.append(group);
}

function formatCardLibraryDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());

  if (!match) {
    return '';
  }

  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));

  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  ) {
    return '';
  }

  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC'
  }).format(date);
}

function appendCardLibraryMetadata(metadata, label, values) {
  if (values.length === 0) {
    return;
  }

  const group = document.createElement('div');
  const term = document.createElement('dt');
  const description = document.createElement('dd');

  term.textContent = label;
  description.textContent = values.join(', ');
  group.append(term, description);
  metadata.append(group);
}

async function clearCardRecentlyAddedStatus(cardId, cards, renderCurrent) {
  const index = cards.findIndex(card => card.id === cardId);
  if (index < 0 || cards[index].recentlyAdded !== true) return;
  const updated = { ...cards[index], recentlyAdded: false };
  inheritImageReferenceState(cards[index], updated);
  cards.splice(index, 1, updated);
  renderCurrent();
  try {
    await saveCard(updated);
  } catch {
    window.alert('The Recently Added status was cleared for this session, but the change could not be saved permanently.');
  }
}

function createCardFavoriteButton(card) {
  const favorite = document.createElement('button');
  favorite.className = 'card-library-favorite';
  favorite.type = 'button';
  favorite.dataset.toggleCardFavorite = card.id;
  favorite.dataset.favorite = String(Boolean(card.favorite));
  favorite.setAttribute('aria-label', card.favorite ? 'Remove card from favorites' : 'Add card to favorites');
  favorite.setAttribute('aria-pressed', String(Boolean(card.favorite)));
  favorite.title = card.favorite ? 'Remove from favorites' : 'Add to favorites';
  favorite.textContent = '♥';
  return favorite;
}

async function toggleCardFavorite(card, cards, button, renderCurrent, focusRoot = document) {
  if (button.disabled || !card) {
    return;
  }

  const updatedCard = {
    ...card,
    favorite: !card.favorite,
    updatedAt: new Date().toISOString()
  };

  button.disabled = true;

  try {
    await saveCard(updatedCard);
    const cardIndex = cards.indexOf(card);

    if (cardIndex >= 0) {
      inheritImageReferenceState(card, updatedCard);
      cards.splice(cardIndex, 1, updatedCard);
    }

    renderCurrent();
    focusRoot.querySelector(`[data-toggle-card-favorite="${CSS.escape(card.id)}"]`)?.focus();
  } catch (error) {
    button.disabled = false;
    window.alert('The favorite status could not be saved.');
  }
}

function findCard(cards, cardId) {
  return cards.find((card) => card.id === cardId);
}

function createCardDetailView() {
  const overlay = document.createElement('div');
  overlay.className = 'card-detail-overlay';
  overlay.hidden = true;

  const panel = document.createElement('aside');
  panel.className = 'card-detail-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'card-detail-title');

  const header = document.createElement('header');
  header.className = 'card-detail-header';

  const heading = document.createElement('div');
  const back = document.createElement('button');
  back.className = 'card-detail-back';
  back.type = 'button';
  back.hidden = true;
  const eyebrow = document.createElement('p');
  eyebrow.className = 'eyebrow';
  eyebrow.textContent = 'Card Library';
  const title = document.createElement('h3');
  title.id = 'card-detail-title';
  title.textContent = 'Card Details';
  const titleRow = document.createElement('div');
  titleRow.className = 'card-title-row detail-title-row';
  titleRow.append(title);
  heading.append(back, eyebrow, titleRow);

  const close = document.createElement('button');
  close.className = 'card-detail-close';
  close.type = 'button';
  close.setAttribute('aria-label', 'Close card details');
  close.textContent = '×';

  const body = document.createElement('div');
  body.className = 'card-detail-body';
  header.append(heading, close);
  panel.append(header, body);
  overlay.append(panel);

  return { overlay, panel, close, back, body, title, titleRow };
}

function openCardDetail(detailView, card, cards, paperPacks) {
  if (!card) {
    return;
  }

  detailView.titleRow.replaceChildren(detailView.title, createCardFavoriteButton(card));
  const cardIndex = cards.indexOf(card);
  detailView.body.replaceChildren(createCardDetailContent(card, cardIndex, paperPacks));
  detailView.overlay.dataset.selectedCardId = card.id;
  detailView.overlay.hidden = false;
  detailView.close.focus();
}

function closeCardDetail() {
  detailNavigation.close('card');
}

function hideCardDetail(detailView) {
  detailView.overlay.hidden = true;
  detailView.body.replaceChildren();
  delete detailView.overlay.dataset.selectedCardId;
}

function createCardDetailContent(card, index, paperPacks) {
  const content = document.createElement('div');
  content.className = 'card-detail-content';

  const image = document.createElement('div');
  image.className = `card-detail-placeholder card-library-placeholder-${getCardPlaceholderNumber(index)}`;
  applyCardMockupSize(image, card);
  const cardImage = createCardImage(
    card,
    'card-detail-image',
    getCardDetailImageSource(card),
    getCardLibraryImageSource(card)
  );
  image.append(cardImage || createMissingCardImageMessage());

  const metadata = document.createElement('div');
  metadata.className = 'card-detail-metadata';
  metadata.append(
    createCardFacts(card),
    createCardDetailRelationshipMetadata(card, paperPacks),
    createChipSection('Tags', card.tags),
    createChipSection('Colors', card.colorIds)
  );
  const notesSection = createCardNotesSection(card.notes);
  if (notesSection) metadata.append(notesSection);
  metadata.append(createCardDetailActions(card));

  content.append(image, metadata);
  return content;
}

export function createCardNotesSection(notes) {
  const text = normalizeCardNotes(notes);
  if (!text) return null;
  const section = document.createElement('section');
  section.className = 'card-detail-section card-detail-notes';
  const heading = document.createElement('h4');
  heading.textContent = 'Notes';
  const body = document.createElement('p');
  body.textContent = text;
  section.append(heading, body);
  return section;
}

export function resolvePaperPackDisplayNames(paperPackIds = [], paperPacks = []) {
  const namesById = new Map(paperPacks.map((paperPack) => [paperPack.id, paperPack.name]));
  return paperPackIds.map((paperPackId) => namesById.get(paperPackId) || paperPackId);
}

export function resolvePaperPackReferences(paperPackIds = [], paperPacks = []) {
  const paperPacksById = new Map(paperPacks.map((paperPack) => [paperPack.id, paperPack]));
  return paperPackIds.map((paperPackId) => {
    const paperPack = paperPacksById.get(paperPackId);
    return {
      id: paperPackId,
      label: paperPack?.name || paperPackId,
      resolved: Boolean(paperPack)
    };
  });
}

function createCardDetailActions(card) {
  const actions = document.createElement('div');
  actions.className = 'card-detail-actions';
  const edit = document.createElement('button');
  edit.className = 'button';
  edit.type = 'button';
  edit.dataset.editCard = card.id;
  edit.textContent = 'Edit Card';

  const deleteButton = document.createElement('button');
  deleteButton.className = 'button button-danger';
  deleteButton.type = 'button';
  deleteButton.dataset.deleteCard = card.id;
  deleteButton.textContent = 'Delete Card';

  const heading = document.createElement('h4');
  heading.textContent = 'Actions';
  const row = document.createElement('div');
  row.className = 'detail-action-row';
  row.append(edit, deleteButton);
  actions.className = 'card-detail-section detail-actions';
  actions.append(heading, row);
  return actions;
}

function deleteSelectedCard(card, cards, detailView, activeTile, renderCurrent) {
  const shouldDelete = window.confirm('Delete this Card from the catalog?');

  if (!shouldDelete) {
    return false;
  }

  deleteCard(card.id).catch(() => {
    window.alert('The Card was removed from this session, but the browser could not save the deletion permanently.');
  });

  const cardIndex = cards.findIndex((candidate) => candidate.id === card.id);

  if (cardIndex !== -1) {
    clearImageReferenceObjectUrls(cards[cardIndex]);
    cards.splice(cardIndex, 1);
  }

  renderCurrent();
  closeCardDetail();
  return true;
}

function applyCardMockupSize(element, card) {
  const aspectRatio = card.size.width / card.size.height;
  let mockupWidth = '58%';

  if (aspectRatio > 1) {
    mockupWidth = '78%';
  } else if (aspectRatio === 1) {
    mockupWidth = '68%';
  } else if (aspectRatio < 0.75) {
    mockupWidth = '52%';
  }

  element.style.setProperty('--card-width', card.size.width);
  element.style.setProperty('--card-height', card.size.height);
  element.style.setProperty('--card-mockup-width', mockupWidth);
}

function createCardImage(card, className, imagePath, fallbackPath = null) {
  if (!imagePath) {
    return null;
  }

  const image = document.createElement('img');
  image.className = className;
  image.src = imagePath;
  image.alt = `Handmade card, ${card.size.width} by ${card.size.height} inches`;
  image.decoding = 'async';

  bindImageReference(image, card, { fullQuality: className === 'card-detail-image' });

  return image;
}

function getCardPlaceholderNumber(index) {
  return (Math.max(0, index) % 4) + 1;
}

function createMissingCardImageMessage() {
  const message = document.createElement('span');
  message.className = 'card-image-missing';
  message.textContent = 'No image yet';
  return message;
}

function createCardFacts(card) {
  const facts = document.createElement('dl');
  facts.className = 'card-detail-facts';
  appendFact(facts, 'Date created', card.dateCreated);
  appendFact(facts, 'Card size', `${card.size.width} × ${card.size.height} inches`);
  appendFact(facts, 'Status', card.status === 'sent' ? 'Sent' : 'Available');
  return facts;
}

function appendFact(list, label, value) {
  const group = document.createElement('div');
  const term = document.createElement('dt');
  const description = document.createElement('dd');
  term.textContent = label;
  description.textContent = value;
  group.append(term, description);
  list.append(group);
}

function createChipSection(label, values) {
  const section = document.createElement('section');
  section.className = 'card-detail-section';
  const heading = document.createElement('h4');
  heading.textContent = label;
  section.append(heading);

  if (values.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'card-detail-empty';
    empty.textContent = 'None';
    section.append(empty);
    return section;
  }

  const list = document.createElement('ul');
  list.className = 'card-detail-chips';
  values.forEach((value) => {
    const item = document.createElement('li');
    item.textContent = value;
    list.append(item);
  });
  section.append(list);
  return section;
}

function createCardDetailRelationshipMetadata(card, paperPacks) {
  const metadata = document.createElement('dl');
  metadata.className = 'card-library-metadata card-detail-relationship-metadata';
  appendPaperPackDetailMetadata(
    metadata,
    'Paper Packs',
    resolvePaperPackReferences(card.paperPackIds, paperPacks)
  );
  appendCardLibraryMetadata(metadata, 'Stamp Sets', card.stampSets || []);
  appendCardStampDieRelationships(metadata, card);
  return metadata;
}

function appendPaperPackDetailMetadata(metadata, label, references, linkKey = 'cardDetailPaperPack') {
  if (references.length === 0) {
    return;
  }

  const group = document.createElement('div');
  const term = document.createElement('dt');
  const description = document.createElement('dd');
  term.textContent = label;

  references.forEach((reference, index) => {
    if (index > 0) {
      description.append(', ');
    }

    if (!reference.resolved) {
      description.append(reference.label);
      return;
    }

    const button = document.createElement('button');
    button.className = 'card-detail-metadata-link';
    button.type = 'button';
    button.dataset[linkKey] = reference.id;
    button.setAttribute('aria-label', `Open ${reference.label}`);
    button.textContent = reference.label;
    description.append(button);
  });

  group.append(term, description);
  metadata.append(group);
  return group;
}


export async function appendCardStampDieRelationships(metadata, card, loadSets = loadSavedStampDieSets) {
  const ids = normalizeStampDieSetIds(card.stampDieSetIds);
  if (!ids.length) return;
  const pending = appendPaperPackDetailMetadata(metadata, 'Stamps & Dies', [
    { label: 'Loading stamp & die sets?', resolved: false }
  ]);
  let references;
  try {
    const sets = await loadSets();
    const namesById = new Map(sets.map((set) => [set.id, set.name]));
    references = ids.map((id) => ({
      id, label: namesById.get(id) || 'Missing Stamp & Die Set', resolved: Boolean(namesById.get(id))
    }));
  } catch {
    references = [{ label: 'Stamp & Die Sets could not be loaded. Reopen Card Detail to retry.', resolved: false }];
  }
  pending.remove();
  appendPaperPackDetailMetadata(metadata, 'Stamps & Dies', references, 'cardDetailStampDieSet');
}


// One lookup per Library, refreshed by catalog events rather than one read per Card tile.
export function createCardStampNameLookup(onChange, loadSets = loadSavedStampDieSets, eventTarget = document) {
  let names = null;
  let revision = 0;
  async function refresh(render = true) {
    const request = ++revision;
    let next = null;
    try {
      const sets = await loadSets();
      next = new Map(sets.map((set) => [set.id, set.name]));
    } catch { /* Unknown catalog availability is not evidence that a Set was deleted. */ }
    if (request !== revision) return;
    names = next;
    if (render) onChange();
  }
  for (const event of ['catalog:stamp-die-set-saved', 'catalog:stamp-sets-restored']) {
    eventTarget.addEventListener(event, () => refresh());
  }
  return { getNames: () => names, refresh };
}

function resolveCardLibraryStampNames(card, namesById) {
  const labels = [];
  const seen = new Set();
  const addName = (name) => {
    if (typeof name !== 'string' || !name.trim()) return;
    const key = name.trim().toLocaleLowerCase();
    if (!seen.has(key)) { labels.push(name.trim()); seen.add(key); }
  };
  for (const id of normalizeStampDieSetIds(card.stampDieSetIds)) {
    const name = namesById?.get(id);
    if (name) addName(name);
    else labels.push(namesById ? 'Missing Stamp & Die Set' : 'Stamp & Die Set names unavailable');
  }
  for (const name of Array.isArray(card.stampSets) ? card.stampSets : []) addName(name);
  return labels;
}
