import { migrateLegacyCardStampSets } from './storage.js';
import { initializeStampDieLibrary } from './stamp-die-library.js';
import { initializeCardLibrary } from './cards.js';
import { initializeLibraryShell, setCardsForPaperPackDetails } from './library.js';
import { initializePwaInstall } from './pwa.js';
import { initializeVersionDisplay } from './version.js';
import { beginSearchTiming, endSearchTiming } from './search-performance.js';

initializePwaInstall();
initializeVersionDisplay();

const { paperPacks, owners } = await initializeLibraryShell();

void initializeOtherLibraries({ paperPacks, owners }).catch((error) => {
  console.error('Card and Stamp Set libraries could not be initialized.', error);
});

async function initializeOtherLibraries({ paperPacks, owners }) {
  const otherLibrariesStartedAt = beginSearchTiming();
  const migrationStartedAt = beginSearchTiming();
  try {
    await migrateLegacyCardStampSets();
  } catch {
    window.alert('Legacy Stamp Set names could not be converted. Existing Card data was kept; reload to retry.');
  }
  endSearchTiming('Legacy Card/Stamp migration', migrationStartedAt);

  const cardsStartedAt = beginSearchTiming();
  const cards = await initializeCardLibrary({ paperPacks, owners });
  endSearchTiming('Card setup returned', cardsStartedAt, { records: cards?.length || 0 });
  setCardsForPaperPackDetails(cards);
  const stampSetsStartedAt = beginSearchTiming();
  await initializeStampDieLibrary({ owners, cards });
  endSearchTiming('Stamp Set setup returned', stampSetsStartedAt);
  endSearchTiming('Other library startup complete', otherLibrariesStartedAt);
}
