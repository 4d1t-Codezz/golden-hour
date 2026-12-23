// Keeps the player's chosen songs between visits, in this browser or app only. Storage may be
// missing, blocked or full: the songs then last until the page is closed.
const DATABASE = 'golden-hour-music';
const STORE = 'songs';

const finished = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function openStore(mode) {
  const request = indexedDB.open(DATABASE, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE, { autoIncrement: true });
  const database = await finished(request);
  const transaction = database.transaction(STORE, mode);
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  }).finally(() => database.close());
  return { store: transaction.objectStore(STORE), done };
}

export async function loadSongs() {
  try {
    const { store, done } = await openStore('readonly');
    const files = await finished(store.getAll());
    await done;
    return files;
  } catch {
    return [];
  }
}

/** Replaces the saved songs. Resolves to false when they could not be kept. */
export async function saveSongs(files) {
  try {
    const { store, done } = await openStore('readwrite');
    store.clear();
    for (const file of files) store.add(file);
    await done;
    return true;
  } catch {
    return false;
  }
}
