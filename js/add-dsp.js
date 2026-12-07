import { ensureImageReferenceOriginal } from './image-references.js';
import {
  addPatternImageFiles,
  choosePatternImagesFromLibrary,
  createPatternSlots,
  getImageEntriesFromPatterns,
  loadPatternImagesForPaperPackName
} from "./images.js";
import { addCatalogSchemaVersion } from "./schema.js";
import { loadCatalogSetting, loadGlobalTagCatalog, saveCatalogSetting, saveOwner } from "./storage.js";
import { createLegacyOwnerId, getOwnerNameKey, isActiveOwner } from "./owners.js";
import { loadDefaultOwnerId } from "./settings.js";
import { initializeOwnerPicker, notifyOwnerRegistryUpdated, refreshOwnerOptions, setOwnerPickerValue } from "./owner-picker.js";
import { supportsDirectoryPicker, supportsOpenFilePicker } from "./browser-capabilities.js";
import { createTagPicker, projectTagNames, resolveItemTagIds } from "./tag-picker.js";
import { normalizeOptionalProductMetadata } from './product-metadata.js';
import { getProductNameKey } from './tag-utils.js';

const ADD_DSP_DEFAULTS_SETTING_ID = "addDspDefaults";

export function initializeAddDspWorkflow(colorsById, paperPacks = [], owners = []) {
  const panel = document.querySelector("[data-add-dsp-panel]");
  const form = document.querySelector("[data-add-dsp-form]");
  const message = document.querySelector("[data-add-dsp-message]");
  const title = document.querySelector("[data-add-dsp-title]");
  const summary = document.querySelector("[data-add-dsp-summary]");
  const submitButton = document.querySelector("[data-add-dsp-submit]");
  const openButtons = [...document.querySelectorAll("[data-add-dsp-open]")];
  const closeButtons = [...document.querySelectorAll("[data-add-dsp-close]")];
  const imageInputs = [...document.querySelectorAll("[data-pattern-image-input]")];
  const libraryPickerButton = document.querySelector("[data-pattern-library-picker]");
  const patternImageHelp = document.querySelector("[data-pattern-image-help]");
  const imagePreviewList = document.querySelector("[data-image-preview-list]");
  const imagePreviewCount = document.querySelector("[data-image-preview-count]");
  const tagPickerMount = document.querySelector("[data-paper-tag-picker]");
  const selectedImages = [];
  const formState = {
    editingPaperPack: null,
    autoLoadedPaperPackId: "",
    isLoadingLibraryImages: false,
    addDspDefaults: null,
    tagPicker: null
  };

  if (!panel || !form) {
    return;
  }

  if (libraryPickerButton) {
    libraryPickerButton.hidden = !shouldShowPatternLibraryPicker(window);
  }

  if (patternImageHelp) {
    patternImageHelp.textContent = getPatternImageHelpText(window);
  }

  initializeOwnerPicker(form.elements.ownerId, form.elements.owner, owners);

  const emptyTagCatalog = { schemaVersion: 1, tags: [], categories: [] };
  const tagPicker = createTagPicker({ label: "Paper Tags", productType: "paper", catalog: emptyTagCatalog });
  formState.tagPicker = tagPicker;
  formState.tagCatalog = emptyTagCatalog;
  tagPickerMount?.replaceChildren(tagPicker.element);
  const loadPaperTags = async () => {
    const catalog = await loadGlobalTagCatalog();
    formState.tagCatalog = catalog;
    tagPicker.setCatalog(catalog);
  };
  let paperTagsReady = loadPaperTags();
  document.addEventListener("catalog:global-tags-updated", () => { paperTagsReady = loadPaperTags(); });

  const defaultsReady = loadCatalogSetting(ADD_DSP_DEFAULTS_SETTING_ID)
    .then((defaults) => {
      formState.addDspDefaults = normalizeAddDspDefaults(defaults);
    })
    .catch(() => {
      formState.addDspDefaults = null;
    });

  message?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-add-missing-color]");

    if (!button) {
      return;
    }

    panel.hidden = true;

    document.dispatchEvent(
      new CustomEvent("color:add-request", {
        detail: {
          colorName: button.dataset.addMissingColor,
          source: "add-dsp"
        }
      })
    );
  });

  document.addEventListener("color:saved", (event) => {
    if (event.detail?.source === "add-dsp") {
      panel.hidden = false;
      renderFormMessage(message, `${event.detail.color.name} was added. You can continue saving this paper pack.`, "success");
    }
  });

  document.addEventListener("color:add-cancelled", (event) => {
    if (event.detail?.source === "add-dsp") {
      panel.hidden = false;
    }
  });

  for (const button of openButtons) {
    button.addEventListener("click", async () => {
      const [, , defaultOwnerId] = await Promise.all([
        defaultsReady,
        paperTagsReady,
        loadDefaultOwnerId().catch(() => "")
      ]);
      openAddDspPanel(panel, form, selectedImages, imagePreviewList, imagePreviewCount, {
        title,
        summary,
        submitButton,
        formState,
        defaultOwnerId,
        owners
      });
    });
  }

  for (const button of closeButtons) {
    button.addEventListener("click", () =>
      closeAddDspPanel(panel, form, message, selectedImages, imagePreviewList, imagePreviewCount, {
        title,
        summary,
        submitButton,
        formState
      })
    );
  }

  for (const input of imageInputs) {
    input.addEventListener("change", async () => {
      await addImagesFromInput([...input.files], selectedImages, message);
      input.value = "";
      renderImagePreviews(selectedImages, imagePreviewList, imagePreviewCount);
    });
  }

  form.elements.name?.addEventListener("change", () =>
    autoLoadImagesForCurrentPaperPackName(form, selectedImages, imagePreviewList, imagePreviewCount, message, formState)
  );

  form.elements.name?.addEventListener("blur", () =>
    autoLoadImagesForCurrentPaperPackName(form, selectedImages, imagePreviewList, imagePreviewCount, message, formState)
  );

  libraryPickerButton?.addEventListener("click", async () => {
    const result = await choosePatternImagesFromLibrary();

    if (!result.ok) {
      renderFormMessage(message, result.message, "error");
      return;
    }

    selectedImages.push(...result.images);
    renderImagePreviews(selectedImages, imagePreviewList, imagePreviewCount);
    renderFormMessage(message, getLibraryImageSelectionMessage(result.images), result.images.length > 0 ? "success" : "");
  });

  if (imagePreviewList) {
    imagePreviewList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-image-action]");

      if (!button) {
        return;
      }

      updateSelectedImageOrder(selectedImages, button.dataset.imageAction, Number(button.dataset.imageIndex));
      renderImagePreviews(selectedImages, imagePreviewList, imagePreviewCount);
    });

    imagePreviewList.addEventListener("change", async (event) => {
      const input = event.target.closest("[data-image-replace-input]");

      if (!input) {
        return;
      }

      await replaceSelectedImageFile([...input.files], selectedImages, Number(input.dataset.imageIndex), message);
      input.value = "";
      renderImagePreviews(selectedImages, imagePreviewList, imagePreviewCount);
    });
  }

  document.addEventListener("paper-pack:edit-request", async (event) => {
    const paperPack = event.detail?.paperPack;

    if (!paperPack) {
      return;
    }

    try {
      await paperTagsReady;
      await Promise.all((paperPack.patterns || []).map(ensureImageReferenceOriginal));
      openEditDspPanel(panel, form, paperPack, colorsById, selectedImages, imagePreviewList, imagePreviewCount, {
        title, summary, submitButton, formState
      });
    } catch (error) {
      renderFormMessage(message, error.message || "The Paper tags could not be loaded.", "error");
    }
  });

  document.addEventListener("paper-pack:add-from-library", async (event) => {
    const paperPackName = cleanText(event.detail?.paperPackName);

    if (!paperPackName) {
      return;
    }

    const [, , defaultOwnerId] = await Promise.all([
      defaultsReady,
      paperTagsReady,
      loadDefaultOwnerId().catch(() => "")
    ]);
    openAddDspPanel(panel, form, selectedImages, imagePreviewList, imagePreviewCount, {
      title,
      summary,
      submitButton,
      formState,
      defaultOwnerId,
      owners
    });
    form.elements.name.value = paperPackName;
    await autoLoadImagesForCurrentPaperPackName(
      form,
      selectedImages,
      imagePreviewList,
      imagePreviewCount,
      message,
      formState
    );
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await paperTagsReady;

    const result = buildPaperPackFromForm(
      new FormData(form),
      colorsById,
      selectedImages,
      formState.editingPaperPack,
      tagPicker.getSelectedTagIds(),
      owners,
      formState.tagCatalog
    );

    if (!result.ok) {
      if (result.code === "missing-colors") {
        renderMissingColorMessage(message, result.missing);
      } else {
        renderFormMessage(message, result.message, "error");
      }

      return;
    }

    const duplicateResult = validatePaperPackDuplicate(result.paperPack, paperPacks, formState.editingPaperPack);

    if (!duplicateResult.ok) {
      renderFormMessage(message, duplicateResult.message, "error");
      return;
    }

    if (duplicateResult.requiresConfirmation && !window.confirm(duplicateResult.message)) {
      renderFormMessage(message, "Save cancelled. No catalog changes were made.", "");
      return;
    }

    const owner = owners.find((candidate) => isActiveOwner(candidate) && candidate.id === result.paperPack.ownerId) || {
      id: result.paperPack.ownerId,
      name: result.paperPack.owner
    };

    const existingOwnerIndex = owners.findIndex((candidate) => candidate.id === owner.id);
    if (existingOwnerIndex < 0 || !isActiveOwner(owners[existingOwnerIndex])) {
      await saveOwner(owner);
      if (existingOwnerIndex >= 0) owners.splice(existingOwnerIndex, 1, owner);
      else owners.push(owner);
      refreshOwnerOptions(owners);
      notifyOwnerRegistryUpdated();
    }

    const saveDetail = {
      paperPack: result.paperPack,
      mode: formState.editingPaperPack ? "edit" : "add"
    };
    const defaultsToSave = createAddDspDefaults(result.paperPack);

    submitButton.disabled = true;
    renderFormMessage(message, `Saving ${result.paperPack.name}...`, "");

    document.dispatchEvent(
      new CustomEvent("paper-pack:save", {
        detail: saveDetail
      })
    );

    try {
      const saveResult = await waitForPaperPackPersistence(saveDetail.saveComplete);

      if (!saveResult.ok) {
        renderFormMessage(message, saveResult.message, "error");
        return;
      }

      if (saveDetail.mode === "add") {
        formState.addDspDefaults = defaultsToSave;
        saveCatalogSetting(ADD_DSP_DEFAULTS_SETTING_ID, defaultsToSave).catch(() => {
          // The paper pack is already saved; defaults are a non-critical convenience.
        });
      }

      if (saveResult.warning) {
        window.alert(saveResult.warning);
      }

      renderFormMessage(message, `${result.paperPack.name} was saved.`, "success");
      form.reset();
      closeAddDspPanel(panel, form, message, selectedImages, imagePreviewList, imagePreviewCount, {
        title,
        summary,
        submitButton,
        formState
      });
      window.location.hash = "library";
    } finally {
      submitButton.disabled = false;
    }
  });
}

export function shouldShowPatternLibraryPicker(environment = globalThis) {
  return supportsOpenFilePicker(environment);
}

export function getPatternImageHelpText(environment = globalThis) {
  return supportsDirectoryPicker(environment)
    ? "If an image library folder is selected in Settings, images load automatically from a folder matching the paper pack name. Use these controls only as a fallback."
    : "Choose one or more images from this device. They will be stored with this browser's catalog.";
}

export async function waitForPaperPackPersistence(saveComplete) {
  try {
    const saveResult = await saveComplete;

    return saveResult?.ok
      ? saveResult
      : {
          ok: false,
          message: saveResult?.message || "The paper pack could not be saved in this browser."
        };
  } catch {
    return {
      ok: false,
      message: "The paper pack could not be saved in this browser."
    };
  }
}

function openAddDspPanel(panel, form, selectedImages, imagePreviewList, imagePreviewCount, controls) {
  resetAddDspForm(form, selectedImages, imagePreviewList, imagePreviewCount, controls);
  applyAddDspDefaults(form, controls.formState.addDspDefaults, controls.owners);
  applyDefaultOwner(form, controls.defaultOwnerId, controls.owners);
  panel.hidden = false;
  panel.querySelector("input, select, textarea, button")?.focus();
}

function createAddDspDefaults(paperPack) {
  return {
    owner: paperPack.owner,
    ownerId: paperPack.ownerId,
    releaseYear: paperPack.releaseYear,
    availability: paperPack.availability,
    refillAvailable: paperPack.refillAvailable
  };
}

function normalizeAddDspDefaults(defaults) {
  if (!defaults || typeof defaults !== "object") {
    return null;
  }

  const owner = cleanText(defaults.owner);
  const releaseYear = Number.parseInt(defaults.releaseYear, 10);

  if (!owner || !Number.isInteger(releaseYear) || releaseYear < 1990 || releaseYear > 2100) {
    return null;
  }

  return {
    owner,
    ownerId: cleanText(defaults.ownerId),
    releaseYear,
    availability: ["available", "not-bought", "used-up"].includes(defaults.availability)
      ? defaults.availability
      : "available",
    refillAvailable:
      defaults.refillAvailable === true || defaults.refillAvailable === false
        ? defaults.refillAvailable
        : null
  };
}

function applyAddDspDefaults(form, defaults, owners = []) {
  if (!defaults) {
    return;
  }

  setOwnerPickerValue(form.elements.ownerId, form.elements.owner, defaults.ownerId, defaults.owner, owners);
  form.elements.releaseYear.value = `${defaults.releaseYear}`;
  form.elements.availability.value = defaults.availability;
  form.elements.refillAvailable.value = formatOptionalBoolean(defaults.refillAvailable);
}

export function applyDefaultOwner(form, defaultOwnerId, owners = []) {
  const defaultOwner = owners.find((owner) => isActiveOwner(owner) && owner.id === defaultOwnerId);
  if (defaultOwner) {
    if (form.elements.ownerId) {
      setOwnerPickerValue(form.elements.ownerId, form.elements.owner, defaultOwner.id, defaultOwner.name, owners);
    } else {
      form.elements.owner.value = defaultOwner.name;
    }
  }
}

function openEditDspPanel(panel, form, paperPack, colorsById, selectedImages, imagePreviewList, imagePreviewCount, controls) {
  resetAddDspForm(form, selectedImages, imagePreviewList, imagePreviewCount, controls);
  controls.formState.editingPaperPack = paperPack;
  controls.title.textContent = "Edit Paper";
  controls.summary.textContent = "Update this paper pack.";
  controls.submitButton.textContent = "Save Changes";

  fillPaperPackForm(form, paperPack, colorsById, controls.owners);
  controls.formState.tagPicker?.setSelectedTagIds(resolveItemTagIds(paperPack, controls.formState.tagCatalog, "paper", "keywords"));
  form.elements.recentlyAdded.checked = paperPack.recentlyAdded === true;
  selectedImages.push(...getImageEntriesFromPatterns(paperPack.patterns));
  renderImagePreviews(selectedImages, imagePreviewList, imagePreviewCount);

  panel.hidden = false;
  panel.querySelector("input, select, textarea, button")?.focus();
}

function closeAddDspPanel(panel, form, message, selectedImages, imagePreviewList, imagePreviewCount, controls) {
  panel.hidden = true;
  resetAddDspForm(form, selectedImages, imagePreviewList, imagePreviewCount, controls);
  renderFormMessage(message, "", "");
}

function resetAddDspForm(form, selectedImages, imagePreviewList, imagePreviewCount, controls) {
  form?.reset();
  controls.formState.tagPicker?.reset();
  selectedImages.splice(0, selectedImages.length);
  renderImagePreviews(selectedImages, imagePreviewList, imagePreviewCount);
  controls.formState.editingPaperPack = null;
  if (form?.elements.recentlyAdded) form.elements.recentlyAdded.checked = true;
  controls.formState.autoLoadedPaperPackId = "";
  controls.formState.isLoadingLibraryImages = false;
  controls.title.textContent = "Add Paper";
  controls.summary.textContent = "Save a new paper pack to this catalog.";
  controls.submitButton.textContent = "Save Paper Pack";
}

export function buildPaperPackFromForm(formData, colorsById, selectedImages = [], editingPaperPack = null, selectedTagIds = [], owners = [], tagCatalog = null) {
  const name = cleanText(formData.get("name"));
  const selectedOwnerId = cleanText(formData.get("ownerId"));
  const selectedOwner = owners.find((candidate) => isActiveOwner(candidate) && candidate.id === selectedOwnerId);
  const owner = selectedOwner?.name || cleanText(formData.get("owner"));
  const ownerRecord = selectedOwner || owners.find((candidate) => isActiveOwner(candidate) && getOwnerNameKey(candidate.name) === getOwnerNameKey(owner));
  const keepsExistingOwner = editingPaperPack?.ownerId && getOwnerNameKey(editingPaperPack.owner) === getOwnerNameKey(owner);
  const ownerId = ownerRecord?.id || (keepsExistingOwner ? editingPaperPack.ownerId : createLegacyOwnerId(owner));
  const releaseYear = Number.parseInt(formData.get("releaseYear"), 10);
  const patternCount = Number.parseInt(formData.get("patternCount"), 10);
  const colorResult = resolveColorIds(parseList(formData.get("colors")), colorsById);
  const tagIds = [...new Set(selectedTagIds)];
  const keywords = tagCatalog ? projectTagNames(tagCatalog, tagIds, "paper") : [];
  const brand = normalizeOptionalProductMetadata(formData.has('brand') ? formData.get('brand') : editingPaperPack?.brand, 'Brand');
  const purchasedFrom = normalizeOptionalProductMetadata(formData.has('purchasedFrom') ? formData.get('purchasedFrom') : editingPaperPack?.purchasedFrom, 'Purchased From');

  if (!name || !owner || Number.isNaN(releaseYear) || !Number.isInteger(patternCount) || patternCount < 1) {
    return {
      ok: false,
      message: "Name, owner, release year, and pattern count are required."
    };
  }

  if (colorResult.missing.length > 0) {
    return {
      ok: false,
      code: "missing-colors",
      missing: colorResult.missing,
      message: "One or more colors are missing from the catalog."
    };
  }

  if (colorResult.colorIds.length === 0) {
    return {
      ok: false,
      message: "At least one color is required."
    };
  }

  if (selectedImages.length > patternCount) {
    return {
      ok: false,
      message: "Pattern count must be at least the number of selected images."
    };
  }

  const patterns = createPatternSlots(patternCount, selectedImages, editingPaperPack?.patterns);
  const createdAt = editingPaperPack ? editingPaperPack.createdAt : new Date().toISOString();

  return {
    ok: true,
    paperPack: addCatalogSchemaVersion({
      id: editingPaperPack?.id || createId(name),
      ...(createdAt === undefined ? {} : { createdAt }),
      name,
      owner,
      ownerId,
      releaseYear,
      patternCount,
      availability: formData.get("availability") || "available",
      refillAvailable: parseOptionalBoolean(formData.get("refillAvailable")),
      recentlyAdded: formData.get("recentlyAdded") === "on",
      favorite: formData.has("favorite") ? formData.get("favorite") === "on" : editingPaperPack?.favorite === true,
      ...(brand === undefined ? {} : { brand }),
      ...(purchasedFrom === undefined ? {} : { purchasedFrom }),
      tagIds,
      keywords,
      colors: colorResult.colorIds,
      patterns
    })
  };
}

export function validatePaperPackDuplicate(paperPack, paperPacks, editingPaperPack = null) {
  const normalizedName = normalizeLookupValue(getProductNameKey(paperPack.name));
  const existingById = paperPacks.find((existingPack) => existingPack.id === paperPack.id);
  const existingByName = paperPacks.find(
    (existingPack) => normalizeLookupValue(getProductNameKey(existingPack.name)) === normalizedName
  );
  const isEditingSamePack = editingPaperPack && existingById?.id === editingPaperPack.id;
  const nameBelongsToSamePack = editingPaperPack && existingByName?.id === editingPaperPack.id;

  if (existingById && !isEditingSamePack) {
    return {
      ok: false,
      requiresConfirmation: false,
      message: `A paper pack with the ID "${paperPack.id}" already exists. Change the paper pack name before saving.`
    };
  }

  if (existingByName && !nameBelongsToSamePack) {
    return {
      ok: false,
      requiresConfirmation: false,
      message: `A paper pack named "${paperPack.name}" already exists. Use a unique paper pack name before saving.`
    };
  }

  if (editingPaperPack && paperPack.name !== editingPaperPack.name) {
    return {
      ok: true,
      requiresConfirmation: true,
      message: `Save changes to "${editingPaperPack.name}" as "${paperPack.name}"? This updates the existing catalog record.`
    };
  }

  return {
    ok: true,
    requiresConfirmation: false,
    message: ""
  };
}
function fillPaperPackForm(form, paperPack, colorsById, owners = []) {
  form.elements.name.value = paperPack.name || "";
  setOwnerPickerValue(form.elements.ownerId, form.elements.owner, paperPack.ownerId, paperPack.owner, owners);
  form.elements.brand.value = paperPack.brand || "";
  form.elements.purchasedFrom.value = paperPack.purchasedFrom || "";
  form.elements.releaseYear.value = paperPack.releaseYear || "";
  form.elements.patternCount.value = paperPack.patternCount || 1;
  form.elements.availability.value = paperPack.availability || "available";
  form.elements.refillAvailable.value = formatOptionalBoolean(paperPack.refillAvailable);
  form.elements.favorite.checked = paperPack.favorite === true;
  form.elements.colors.value = (paperPack.colors || [])
    .map((colorId) => colorsById[colorId]?.name || colorId)
    .join(", ");

}

async function addSelectedImageFiles(files, selectedImages) {
  const imageEntries = await addPatternImageFiles(files);

  selectedImages.push(...imageEntries);
}

async function autoLoadImagesForCurrentPaperPackName(
  form,
  selectedImages,
  imagePreviewList,
  imagePreviewCount,
  message,
  formState
) {
  const paperPackName = cleanText(form.elements.name?.value);
  const paperPackId = createId(paperPackName);

  if (
    !paperPackName ||
    !paperPackId ||
    !supportsDirectoryPicker(window) ||
    formState.editingPaperPack ||
    formState.isLoadingLibraryImages ||
    selectedImages.length > 0 ||
    formState.autoLoadedPaperPackId === paperPackId
  ) {
    return;
  }

  const patternCountAtStart = form.elements.patternCount?.value;
  formState.isLoadingLibraryImages = true;
  renderFormMessage(message, `Looking for images in the image library for ${paperPackName}...`, "");

  try {
    const result = await loadPatternImagesForPaperPackName(paperPackName);

    if (!result.ok) {
      renderFormMessage(message, result.message, "error");
      return;
    }

    formState.autoLoadedPaperPackId = paperPackId;
    // Do not replace a count the user typed while the folder lookup was pending.
    if (form.elements.patternCount?.value === patternCountAtStart) {
      updatePatternCountForAutoLoadedImages(form, result.images.length);
    }

    if (result.images.length === 0) {
      renderFormMessage(message, result.message, "");
      return;
    }

    selectedImages.push(...result.images);
    renderImagePreviews(selectedImages, imagePreviewList, imagePreviewCount);
    renderFormMessage(message, result.message, "success");
  } catch (error) {
    renderFormMessage(message, `Images for ${paperPackName} could not be loaded automatically.`, "error");
  } finally {
    formState.isLoadingLibraryImages = false;
  }
}

function updatePatternCountForAutoLoadedImages(form, imageCount) {
  const patternCountControl = form.elements.patternCount;

  if (!patternCountControl) {
    return;
  }

  patternCountControl.value = `${imageCount > 0 ? imageCount : 12}`;
}

async function addImagesFromInput(files, selectedImages, message) {
  try {
    await addSelectedImageFiles(files, selectedImages);
    renderFormMessage(message, "", "");
  } catch (error) {
    renderFormMessage(message, "One or more images could not be loaded.", "error");
  }
}

function updateSelectedImageOrder(selectedImages, action, index) {
  if (!Number.isInteger(index) || index < 0 || index >= selectedImages.length) {
    return;
  }

  if (action === "remove") {
    selectedImages.splice(index, 1);
    return;
  }

  if (action === "move-up" && index > 0) {
    [selectedImages[index - 1], selectedImages[index]] = [selectedImages[index], selectedImages[index - 1]];
    return;
  }

  if (action === "move-down" && index < selectedImages.length - 1) {
    [selectedImages[index], selectedImages[index + 1]] = [selectedImages[index + 1], selectedImages[index]];
  }
}

async function replaceSelectedImageFile(files, selectedImages, index, message) {
  if (!Number.isInteger(index) || index < 0 || index >= selectedImages.length || files.length === 0) {
    return;
  }

  try {
    const [replacement] = await addPatternImageFiles(files);

    if (!replacement) {
      renderFormMessage(message, "Choose an image file to replace this pattern.", "error");
      return;
    }

    selectedImages.splice(index, 1, replacement);
    renderFormMessage(message, "Pattern image replaced. Save changes to update the catalog.", "success");
  } catch (error) {
    renderFormMessage(message, "The replacement image could not be loaded.", "error");
  }
}
function renderImagePreviews(selectedImages, imagePreviewList, imagePreviewCount) {
  if (!imagePreviewList) {
    return;
  }

  imagePreviewList.replaceChildren(
    ...selectedImages.map((image, index) => {
      const item = document.createElement("li");
      item.className = "image-preview-item";

      const preview = createImagePreviewMedia(image, index);

      const details = document.createElement("div");
      details.className = "image-preview-details";

      const name = document.createElement("span");
      name.className = "image-preview-name";
      name.textContent = image.name;

      const storage = document.createElement("span");
      storage.className = "image-preview-storage";
      storage.textContent = getImageStorageLabel(image);

      details.append(name, storage);

      const controls = document.createElement("div");
      controls.className = "image-preview-controls";

      const moveUp = createImageActionButton("move-up", index, "Up", index === 0);
      const moveDown = createImageActionButton("move-down", index, "Down", index === selectedImages.length - 1);
      const replace = createImageReplaceControl(index, image.missing);
      const remove = createImageActionButton("remove", index, "Remove", false);

      controls.append(moveUp, moveDown, replace, remove);
      item.append(preview, details, controls);

      return item;
    })
  );

  if (imagePreviewCount) {
    imagePreviewCount.textContent =
      selectedImages.length === 0
        ? "No pattern images selected."
        : `${selectedImages.length} pattern image${selectedImages.length === 1 ? "" : "s"} selected.`;
  }
}

function createImagePreviewMedia(image, index) {
  if (image.src) {
    const preview = document.createElement("img");
    preview.src = image.src;
    preview.alt = image.name;

    return preview;
  }

  const placeholder = document.createElement("span");
  placeholder.className = "image-preview-placeholder";
  placeholder.textContent = `${index + 1}`;
  placeholder.setAttribute("aria-label", `${image.name} is missing`);

  return placeholder;
}

function getImageStorageLabel(image) {
  if (image.missing) {
    return image.imagePath ? `Missing library image: ${image.imagePath}` : "Missing image";
  }

  return image.imagePath ? "Library image" : "Upload fallback";
}

function createImageReplaceControl(index, isMissing = false) {
  const inputId = `dsp-pattern-replace-${index}`;
  const wrapper = document.createElement("span");
  wrapper.className = "image-replace-control";

  const label = document.createElement("label");
  label.className = `image-preview-button${isMissing ? " image-preview-button-urgent" : ""}`;
  label.htmlFor = inputId;
  label.textContent = isMissing ? "Replace Missing" : "Replace";

  const input = document.createElement("input");
  input.id = inputId;
  input.className = "visually-hidden";
  input.type = "file";
  input.accept = "image/*";
  input.dataset.imageReplaceInput = "";
  input.dataset.imageIndex = `${index}`;

  wrapper.append(label, input);

  return wrapper;
}
function getLibraryImageSelectionMessage(images) {
  if (images.length === 0) {
    return "";
  }

  const fallbackCount = images.filter((image) => image.message).length;

  if (fallbackCount > 0) {
    return `${images.length} image${images.length === 1 ? "" : "s"} selected. ${fallbackCount} will be copied on save because they were outside the image library folder.`;
  }

  return `${images.length} library image${images.length === 1 ? "" : "s"} selected.`;
}

function createImageActionButton(action, index, label, disabled) {
  const button = document.createElement("button");
  button.className = "image-preview-button";
  button.type = "button";
  button.textContent = label;
  button.dataset.imageAction = action;
  button.dataset.imageIndex = `${index}`;
  button.disabled = disabled;

  return button;
}

function resolveColorIds(colorInputs, colorsById) {
  const colorsByName = new Map(
    Object.values(colorsById).map((color) => [normalizeLookupValue(color.name), color.id])
  );
  const colorIds = [];
  const missing = [];

  for (const colorInput of colorInputs) {
    const lookupValue = normalizeLookupValue(colorInput);
    const colorId = colorsById[lookupValue] ? lookupValue : colorsByName.get(lookupValue);

    if (!colorId) {
      missing.push(colorInput);
      continue;
    }

    if (!colorIds.includes(colorId)) {
      colorIds.push(colorId);
    }
  }

  return {
    colorIds,
    missing
  };
}

function parseList(value) {
  return String(value || "")
    .split(",")
    .map(cleanText)
    .filter(Boolean);
}

function cleanText(value) {
  return String(value || "").trim();
}

function normalizeLookupValue(value) {
  return cleanText(value).toLowerCase().replace(/\s+/g, "-");
}

function createId(name) {
  return normalizeLookupValue(name)
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function parseOptionalBoolean(value) {
  if (value === "true") {
    return true;
  }

  if (value === "false") {
    return false;
  }

  return null;
}

function formatOptionalBoolean(value) {
  if (value === true) {
    return "true";
  }

  if (value === false) {
    return "false";
  }

  return "";
}

function renderFormMessage(message, text, tone) {
  if (!message) {
    return;
  }

  message.textContent = text;
  message.classList.remove("form-message-with-actions");
  message.dataset.tone = tone;
}

function renderMissingColorMessage(message, missingColors) {
  if (!message) {
    return;
  }

  const intro = document.createElement("p");
  intro.textContent =
    missingColors.length === 1
      ? `${missingColors[0]} is not in the color catalog yet. Would you like to add it now?`
      : "Some colors are not in the color catalog yet. Would you like to add them now?";

  const actions = document.createElement("div");
  actions.className = "missing-color-actions";

  actions.append(
    ...missingColors.map((colorName) => {
      const button = document.createElement("button");
      button.className = "button";
      button.type = "button";
      button.dataset.addMissingColor = colorName;
      button.textContent = `Add ${colorName}`;

      return button;
    })
  );

  message.replaceChildren(intro, actions);
  message.classList.add("form-message-with-actions");
  message.dataset.tone = "error";
}
