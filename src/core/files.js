const DB_NAME = "xueji-study-trace-files";
const DB_STORE = "files";
const memoryFiles = new Map();
let fileDbPromise = null;

function openFileDb() {
  if (!("indexedDB" in window)) {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  if (fileDbPromise) return fileDbPromise;
  fileDbPromise = new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      fileDbPromise = null;
      reject(new Error("File database timeout"));
    }, 2500);
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      window.clearTimeout(timeout);
      resolve(request.result);
    };
    request.onerror = () => {
      window.clearTimeout(timeout);
      fileDbPromise = null;
      reject(request.error || new Error("File database error"));
    };
  });
  return fileDbPromise;
}

export async function putFileBlob(id, blob) {
  memoryFiles.set(id, blob);
  try {
    const db = await openFileDb();
    const operation = new Promise((resolve, reject) => {
      const transaction = db.transaction(DB_STORE, "readwrite");
      transaction.objectStore(DB_STORE).put({ id, blob });
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    await Promise.race([
      operation,
      new Promise((resolve) => window.setTimeout(resolve, 4000))
    ]);
  } catch (error) {
    console.warn("Using in-memory file fallback", error);
  }
}

export async function getFileBlob(id) {
  try {
    const db = await openFileDb();
    const result = await new Promise((resolve, reject) => {
      const transaction = db.transaction(DB_STORE, "readonly");
      const request = transaction.objectStore(DB_STORE).get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
    if (result?.blob) return result.blob;
  } catch (error) {
    console.warn("Reading from in-memory file fallback", error);
  }
  return memoryFiles.get(id) || null;
}

export async function deleteFileBlob(id) {
  memoryFiles.delete(id);
  try {
    const db = await openFileDb();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(DB_STORE, "readwrite");
      transaction.objectStore(DB_STORE).delete(id);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
  } catch (error) {
    console.warn("Could not delete persisted file", error);
  }
}

export async function clearFileStore() {
  memoryFiles.clear();
  try {
    const db = await openFileDb();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(DB_STORE, "readwrite");
      transaction.objectStore(DB_STORE).clear();
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
  } catch (error) {
    console.warn("Could not clear persisted files", error);
  }
}
