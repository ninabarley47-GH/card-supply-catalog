import { getGlobalTagNameKey, validateGlobalTagCatalog } from './global-tag-catalog.js';

export function createGlobalTagFilterModel(catalog) {
  assertCatalog(catalog);
  const tags = sortByName(catalog.tags);
  const categories = sortByName(catalog.categories)
    .map((category) => ({
      ...category,
      tags: tags.filter((tag) => tag.type !== 'tool' && tag.categoryIds.includes(category.id))
    }))
    .filter((category) => category.tags.length > 0);
  return { tags, categories };
}

export function createGlobalTagFilterIndex(catalog) {
  const model = createGlobalTagFilterModel(catalog);
  return {
    tagIds: new Set(model.tags.map((tag) => tag.id)),
    namesById: new Map(model.tags.map((tag) => [tag.id, tag.name])),
    categoriesById: new Map(model.categories.map((category) => [
      category.id,
      new Set(category.tags.map((tag) => tag.id))
    ]))
  };
}

// Presentation is usage-based; matching still uses the complete canonical catalog.
export function getRelevantTagFilterOptions(items, catalog) {
  const usedIds = new Set(items.flatMap((item) => item.tagIds || []));
  const model = createGlobalTagFilterModel(catalog);
  return {
    tags: model.tags.filter((tag) => usedIds.has(tag.id) && (tag.type === 'tool' || tag.categoryIds.length === 0)),
    categories: model.categories.map((category) => ({
      ...category, tags: category.tags.filter((tag) => usedIds.has(tag.id))
    })).filter((category) => category.tags.length > 0)
  };
}

const renderedFilterModels = new WeakMap();

export function matchesGlobalTagFilters(itemTagIds = [], filters = {}, catalog, index) {
  const filterIndex = index || createGlobalTagFilterIndex(catalog);
  const assigned = new Set(itemTagIds || []);
  const individualTagIds = [...new Set(filters.individualTagIds || [])];
  if (individualTagIds.some((tagId) => !filterIndex.tagIds.has(tagId))) return false;
  if (!individualTagIds.every((tagId) => assigned.has(tagId))) return false;

  return (filters.categories || []).every((selection) => {
    const memberIds = filterIndex.categoriesById.get(selection.categoryId);
    if (!memberIds) return false;
    const requestedIds = [...new Set(selection.memberTagIds || [])];
    const eligibleIds = requestedIds.length ? requestedIds.filter((tagId) => memberIds.has(tagId)) : [...memberIds];
    return eligibleIds.some((tagId) => assigned.has(tagId));
  });
}

export function getGlobalTagSearchNames(itemTagIds = [], catalog, index) {
  if (!index) assertCatalog(catalog);
  const namesById = index?.namesById || new Map(catalog.tags.map((tag) => [tag.id, tag.name]));
  return [...new Set(itemTagIds || [])].map((tagId) => namesById.get(tagId)).filter(Boolean);
}

export function resolveHolidayFilterIdentity(catalog) {
  assertCatalog(catalog);
  const holidayTag = catalog.tags.find((tag) => getGlobalTagNameKey(tag.name) === 'holiday');
  const holidayCategory = catalog.categories.find((category) => ['holiday', 'holidays'].includes(getGlobalTagNameKey(category.name)));
  return holidayTag
    ? { tagId: holidayTag.id, categoryId: '' }
    : { tagId: '', categoryId: holidayCategory?.id || '' };
}

export function matchesHolidayFilter(itemTagIds = [], mode = '', identity = {}, catalog, index) {
  if (!mode) return true;
  const constraints = {
    individualTagIds: identity.tagId ? [identity.tagId] : [],
    categories: identity.categoryId ? [{ categoryId: identity.categoryId, memberTagIds: [] }] : []
  };
  const hasIdentity = constraints.individualTagIds.length || constraints.categories.length;
  const hasHoliday = Boolean(hasIdentity) && matchesGlobalTagFilters(itemTagIds, constraints, catalog, index);
  return mode === 'exclude' ? !hasHoliday : hasHoliday;
}

export function renderGlobalTagFilter(container, catalog, { inputPrefix, optionsDataAttribute, items = [] }) {
  if (!container) return;
  const model = getRelevantTagFilterOptions(items, catalog);
  const signature = JSON.stringify([inputPrefix, optionsDataAttribute, model]);
  const existing = container.querySelector('[data-global-tag-filter-options]');
  if (existing && renderedFilterModels.get(container) === signature) return;
  const previous = readGlobalTagFilter(container);
  const hadExisting = Boolean(existing);
  const expandedIds = new Set([...container.querySelectorAll('details[data-filter-category]')]
    .filter((details) => details.open).map((details) => details.dataset.filterCategory));
  const hidden = existing?.hidden || false;
  const options = document.createElement('div');
  options.className = 'global-library-tag-filter';
  options.dataset.globalTagFilterOptions = '';
  options.dataset[optionsDataAttribute] = '';
  options.hidden = hidden;

  if (model.tags.length) options.append(createHeading('Tags'));
  const tags = document.createElement('div');
  tags.className = 'keyword-picker-options library-tag-filter-options';
  tags.append(...model.tags.map((tag) => createOption(tag, `${inputPrefix}-tags`, previous.individualTagIds.includes(tag.id))));
  options.append(tags);

  if (model.categories.length) options.append(createHeading('Categories'));
  if (model.categories.length) {
    const toggleAll = document.createElement('button');
    toggleAll.type = 'button';
    toggleAll.className = 'text-action library-tag-categories-toggle-all';
    toggleAll.dataset.toggleAllFilterCategories = '';
    const allExpanded = !hadExisting || model.categories.every((category) => expandedIds.has(category.id));
    toggleAll.textContent = allExpanded ? '− Collapse all' : '+ Expand all';
    toggleAll.setAttribute('aria-expanded', String(allExpanded));
    options.append(toggleAll);
  }
  for (const category of model.categories) {
    const previousSelection = previous.categories.find((entry) => entry.categoryId === category.id);
    const memberIds = new Set(category.tags.map((tag) => tag.id));
    const remainingMembers = previousSelection?.memberTagIds.filter((id) => memberIds.has(id)) || [];
    // Losing the final refinement clears this constraint; it must not broaden to Any.
    const selection = previousSelection && (!previousSelection.memberTagIds.length || remainingMembers.length)
      ? { ...previousSelection, memberTagIds: remainingMembers } : null;
    const details = document.createElement('details');
    details.className = 'library-tag-category';
    details.dataset.filterCategory = category.id;
    details.open = hadExisting ? expandedIds.has(category.id) : true;
    const summary = document.createElement('summary');
    summary.textContent = `${category.name} (${category.tags.length})`;
    const members = document.createElement('div');
    members.className = 'library-tag-category-members';
    const categoryOption = createOption(
      { id: category.id, name: `Any ${category.name} tag` },
      `${inputPrefix}-categories`,
      Boolean(selection)
    );
    categoryOption.querySelector('input').dataset.filterCategoryId = category.id;
    members.append(categoryOption);
    for (const tag of category.tags) {
      const option = createOption(tag, `${inputPrefix}-category-members`, selection?.memberTagIds.includes(tag.id));
      option.querySelector('input').dataset.filterCategoryMember = category.id;
      members.append(option);
    }
    details.append(summary, members);
    options.append(details);
  }
  existing?.remove();
  container.append(options);
  const toggleAll = options.querySelector('[data-toggle-all-filter-categories]');
  const synchronizeToggleAll = () => {
    if (!toggleAll) return;
    const details = options.querySelectorAll('details[data-filter-category]');
    const allExpanded = details.length > 0 && details.every((section) => section.open);
    toggleAll.setAttribute('aria-expanded', String(allExpanded));
    toggleAll.textContent = allExpanded ? '− Collapse all' : '+ Expand all';
  };
  for (const details of options.querySelectorAll('details[data-filter-category]')) {
    details.addEventListener('toggle', synchronizeToggleAll);
  }
  toggleAll?.addEventListener('click', (event) => {
    const expand = event.currentTarget.getAttribute('aria-expanded') !== 'true';
    for (const details of options.querySelectorAll('details[data-filter-category]')) details.open = expand;
    synchronizeToggleAll();
  });
  renderedFilterModels.set(container, signature);
}

export function readGlobalTagFilter(container) {
  if (!container) return { individualTagIds: [], categories: [] };
  const individualTagIds = checkedValues(container, 'input[data-global-tag-id]:checked:not([data-filter-category-member]):not([data-filter-category-id])');
  const categoryIds = checkedValues(container, 'input[data-filter-category-id]:checked');
  const categories = categoryIds.map((categoryId) => ({
    categoryId,
    memberTagIds: checkedValues(container, `input[data-filter-category-member="${categoryId}"]:checked`)
  }));
  return { individualTagIds, categories };
}

export function synchronizeGlobalTagFilterChange(target, container) {
  if (!target?.matches?.('input')) return;
  const memberCategoryId = target.dataset.filterCategoryMember;
  if (memberCategoryId && target.checked) {
    const category = container.querySelector(`input[data-filter-category-id="${memberCategoryId}"]`);
    if (category) category.checked = true;
  }
  const categoryId = target.dataset.filterCategoryId;
  if (categoryId && !target.checked) {
    for (const member of container.querySelectorAll(`input[data-filter-category-member="${categoryId}"]`)) member.checked = false;
  }
}

export function clearGlobalTagFilter(container) {
  for (const input of container?.querySelectorAll('input[data-global-tag-id]:checked') || []) input.checked = false;
}

function createHeading(text) {
  const heading = document.createElement('h4');
  heading.textContent = text;
  return heading;
}

function createOption(tag, name, checked = false) {
  const label = document.createElement('label');
  label.className = 'keyword-option library-tag-option';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.name = name;
  input.value = tag.id;
  input.dataset.globalTagId = tag.id;
  input.checked = checked;
  const text = document.createElement('span');
  text.textContent = tag.name;
  label.append(input, text);
  return label;
}

function checkedValues(container, selector) {
  return [...container.querySelectorAll(selector)].map((input) => input.value);
}

function sortByName(values) {
  return [...values].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

function assertCatalog(catalog) {
  if (!validateGlobalTagCatalog(catalog).ok) throw new TypeError('The global tag catalog is invalid.');
}
