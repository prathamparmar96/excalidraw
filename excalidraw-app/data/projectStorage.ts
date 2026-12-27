import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";

import type { AppState, BinaryFiles } from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement } from "@excalidraw/element/types";

type DirectoryHandle = {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{
    createWritable(): Promise<{
      write(data: string | Blob): Promise<void>;
      close(): Promise<void>;
    }>;
  }>;
  queryPermission?(descriptor: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: "readwrite" }): Promise<PermissionState>;
};

const DB_NAME = "oneboard-project-storage";
const STORE_NAME = "settings";
const FOLDER_KEY = "autosave-folder";
const PROJECT_FILE = "OneBoard-Autosave.oneboard";

const openSettingsDB = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const getFolder = async (): Promise<DirectoryHandle | null> => {
  const db = await openSettingsDB();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readonly")
      .objectStore(STORE_NAME).get(FOLDER_KEY);
    request.onsuccess = () => {
      db.close();
      resolve(request.result ?? null);
    };
    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
};

export const chooseOneBoardAutosaveFolder = async () => {
  const picker = (window as any).showDirectoryPicker;
  if (!picker) {
    throw new Error("Folder autosave requires a supported Chromium-based browser on desktop.");
  }
  const handle = (await picker({ mode: "readwrite" })) as DirectoryHandle;
  const permission = await handle.requestPermission?.({ mode: "readwrite" });
  if (permission && permission !== "granted") {
    throw new Error("OneBoard was not granted permission to write to this folder.");
  }
  const db = await openSettingsDB();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readwrite")
      .objectStore(STORE_NAME).put(handle, FOLDER_KEY);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
  db.close();
  return true;
};

let pendingSave: ReturnType<typeof setTimeout> | null = null;
let latestSnapshot: {
  elements: readonly OrderedExcalidrawElement[];
  appState: AppState;
  files: BinaryFiles;
} | null = null;
let writing = false;

export const autosaveOneBoardProject = (
  elements: readonly OrderedExcalidrawElement[],
  appState: AppState,
  files: BinaryFiles,
) => {
  latestSnapshot = { elements, appState, files };
  if (pendingSave) clearTimeout(pendingSave);
  pendingSave = setTimeout(async () => {
    if (writing || !latestSnapshot) return;
    writing = true;
    const snapshot = latestSnapshot;
    try {
      const folder = await getFolder();
      if (!folder) return;
      let permission = await folder.queryPermission?.({ mode: "readwrite" });
      if (permission !== "granted") {
        permission = await folder.requestPermission?.({ mode: "readwrite" });
      }
      if (permission && permission !== "granted") return;
      const fileHandle = await folder.getFileHandle(PROJECT_FILE, { create: true });
      const writable = await fileHandle.createWritable();
      const project = serializeAsJSON(
        snapshot.elements,
        snapshot.appState,
        snapshot.files,
        "local",
      );
      await writable.write(new Blob([project], { type: "application/json" }));
      await writable.close();
    } catch (error) {
      console.error("OneBoard autosave failed:", error);
    } finally {
      writing = false;
      if (latestSnapshot !== snapshot) {
        autosaveOneBoardProject(
          latestSnapshot!.elements,
          latestSnapshot!.appState,
          latestSnapshot!.files,
        );
      }
    }
  }, 1500);
};
