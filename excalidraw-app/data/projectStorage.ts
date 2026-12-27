import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";

import type { AppState, BinaryFiles } from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement } from "@excalidraw/element/types";

type DirectoryHandle = {
  name?: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{
    createWritable(): Promise<{
      write(data: string | Blob): Promise<void>;
      close(): Promise<void>;
    }>;
  }>;
  queryPermission?(descriptor: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: "readwrite" }): Promise<PermissionState>;
  removeEntry?(name: string): Promise<void>;
};

const DB_NAME = "oneboard-project-storage";
const STORE_NAME = "settings";
const FOLDER_KEY = "autosave-folder";
const ONEBOARD_FILE_FORMAT = "oneboard-project";
const ONEBOARD_FILE_VERSION = 1;

const openSettingsDB = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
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

const requestFolderPermission = async (folder: DirectoryHandle) => {
  let permission = await folder.queryPermission?.({ mode: "readwrite" });
  if (permission !== "granted") {
    permission = await folder.requestPermission?.({ mode: "readwrite" });
  }
  if (permission && permission !== "granted") {
    throw new Error("OneBoard needs permission to write to your autosave folder. Choose the folder again from the menu.");
  }
};

const safeFileName = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[\\\\/:*?"<>|]/g, "-")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 70) || "Untitled board";

const getProjectFileName = (id: string, name: string) =>
  `${safeFileName(name)}-${id.slice(0, 8)}.oneboard`;

const writeProjectToFolder = async (
  folder: DirectoryHandle,
  id: string,
  name: string,
  scene: string,
) => {
  await requestFolderPermission(folder);
  const fileHandle = await folder.getFileHandle(
    getProjectFileName(id, name),
    { create: true },
  );
  const writable = await fileHandle.createWritable();
  const portableProject = {
    format: ONEBOARD_FILE_FORMAT,
    version: ONEBOARD_FILE_VERSION,
    name,
    exportedAt: new Date().toISOString(),
    scene,
  };
  await writable.write(
    new Blob([JSON.stringify(portableProject)], {
      type: "application/vnd.oneboard.project+json",
    }),
  );
  await writable.close();
};

export const chooseOneBoardAutosaveFolder = async () => {
  const picker = (window as any).showDirectoryPicker;
  if (!picker) {
    throw new Error("Folder autosave requires a supported Chromium-based browser on desktop, such as Chrome or Edge.");
  }
  const handle = (await picker({ mode: "readwrite" })) as DirectoryHandle;
  await requestFolderPermission(handle);
  const db = await openSettingsDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const request = db.transaction(STORE_NAME, "readwrite")
        .objectStore(STORE_NAME).put(handle, FOLDER_KEY);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
  return handle.name || "Selected folder";
};

export const getOneBoardAutosaveFolderName = async () => {
  const folder = await getFolder();
  return folder?.name || null;
};

let pendingSave: ReturnType<typeof setTimeout> | null = null;
let latestSnapshot: {
  id: string | null;
  name: string;
  elements: readonly OrderedExcalidrawElement[];
  appState: AppState;
  files: BinaryFiles;
} | null = null;
let writing = false;

export const autosaveOneBoardProject = (
  id: string | null,
  name: string,
  elements: readonly OrderedExcalidrawElement[],
  appState: AppState,
  files: BinaryFiles,
) => {
  latestSnapshot = { id, name, elements, appState, files };
  if (pendingSave) clearTimeout(pendingSave);
  pendingSave = setTimeout(async () => {
    if (writing || !latestSnapshot) return;
    writing = true;
    const snapshot = latestSnapshot;
    try {
      const folder = await getFolder();
      if (!folder || !snapshot.id) return;
      const project = serializeAsJSON(
        snapshot.elements,
        snapshot.appState,
        snapshot.files,
        "local",
      );
      await writeProjectToFolder(folder, snapshot.id, snapshot.name, project);
    } catch (error) {
      console.error("OneBoard folder autosave failed:", error);
    } finally {
      writing = false;
      if (latestSnapshot !== snapshot) {
        autosaveOneBoardProject(
          latestSnapshot!.id,
          latestSnapshot!.name,
          latestSnapshot!.elements,
          latestSnapshot!.appState,
          latestSnapshot!.files,
        );
      }
    }
  }, 1500);
};


// -----------------------------------------------------------------------------
// Multi-board project storage (kept in the same IndexedDB settings store).
// Each board owns an independent serialized Excalidraw scene.
// -----------------------------------------------------------------------------

export type OneBoardProjectSummary = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
};

export type OneBoardProjectRecord = OneBoardProjectSummary & {
  scene: string;
};

const BOARDS_INDEX_KEY = "boards:index";
const ACTIVE_BOARD_KEY = "boards:active";
const BOARD_RECORD_PREFIX = "board:";

const readSettingValue = async <T,>(key: string): Promise<T | undefined> => {
  const db = await openSettingsDB();
  try {
    const value = await new Promise<T | undefined>((resolve, reject) => {
      const request = db
        .transaction(STORE_NAME, "readonly")
        .objectStore(STORE_NAME)
        .get(key);
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error);
    });
    return value;
  } finally {
    db.close();
  }
};

const writeSettingValue = async (key: string, value: unknown) => {
  const db = await openSettingsDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
};

const createProjectId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `board-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export const listOneBoardProjects = async (): Promise<
  OneBoardProjectSummary[]
> => {
  const projects =
    (await readSettingValue<OneBoardProjectSummary[]>(BOARDS_INDEX_KEY)) || [];
  return projects
    .map(({ id, name, createdAt, updatedAt }) => ({
      id,
      name,
      createdAt,
      updatedAt,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
};

export const getOneBoardProject = async (
  id: string,
): Promise<OneBoardProjectRecord | null> =>
  (await readSettingValue<OneBoardProjectRecord>(
    `${BOARD_RECORD_PREFIX}${id}`,
  )) || null;

export const getActiveOneBoardProjectId = () =>
  readSettingValue<string>(ACTIVE_BOARD_KEY);

export const setActiveOneBoardProjectId = (id: string) =>
  writeSettingValue(ACTIVE_BOARD_KEY, id);

export const createOneBoardProject = async (
  name: string,
  scene: string,
): Promise<OneBoardProjectSummary> => {
  const now = Date.now();
  const project: OneBoardProjectRecord = {
    id: createProjectId(),
    name: name.trim() || "Untitled board",
    createdAt: now,
    updatedAt: now,
    scene,
  };
  const projects = await listOneBoardProjects();
  await writeSettingValue(`${BOARD_RECORD_PREFIX}${project.id}`, project);
  await writeSettingValue(BOARDS_INDEX_KEY, [
    {
      id: project.id,
      name: project.name,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    },
    ...projects.filter((item) => item.id !== project.id),
  ]);
  try {
    const folder = await getFolder();
    if (folder) {
      await writeProjectToFolder(folder, project.id, project.name, scene);
    }
  } catch (error) {
    console.error("OneBoard could not create the folder backup; the browser copy is safe:", error);
  }
  return {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
};

export const saveOneBoardProject = async (id: string, scene: string) => {
  const project = await getOneBoardProject(id);
  if (!project) return;
  project.scene = scene;
  project.updatedAt = Date.now();
  await writeSettingValue(`${BOARD_RECORD_PREFIX}${id}`, project);
  const projects = await listOneBoardProjects();
  await writeSettingValue(
    BOARDS_INDEX_KEY,
    projects.map((item) =>
      item.id === id ? { ...item, updatedAt: project.updatedAt } : item,
    ),
  );
  // The browser database remains the primary recovery copy. Folder writes are
  // an additional portable backup and must never block the local autosave.
  try {
    const folder = await getFolder();
    if (folder) await writeProjectToFolder(folder, id, project.name, scene);
  } catch (error) {
    console.error("OneBoard folder backup failed; the browser copy is safe:", error);
  }
};

type BoardSaveSnapshot = {
  elements: readonly OrderedExcalidrawElement[];
  appState: AppState;
  files: BinaryFiles;
};

const pendingBoardSaves = new Map<
  string,
  { snapshot: BoardSaveSnapshot; timer: ReturnType<typeof setTimeout> }
>();

export const queueOneBoardProjectSave = (
  id: string,
  elements: readonly OrderedExcalidrawElement[],
  appState: AppState,
  files: BinaryFiles,
) => {
  const pending = pendingBoardSaves.get(id);
  if (pending) clearTimeout(pending.timer);
  const snapshot = { elements, appState, files };
  const timer = setTimeout(() => {
    pendingBoardSaves.delete(id);
    const serialized = serializeAsJSON(
      snapshot.elements,
      snapshot.appState,
      snapshot.files,
      "local",
    );
    saveOneBoardProject(id, serialized).catch((error) => {
      console.error("OneBoard board autosave failed:", error);
    });
  }, 900);
  pendingBoardSaves.set(id, { snapshot, timer });
};

export const flushOneBoardProjectSave = async (
  id: string,
  scene?: string,
) => {
  const pending = pendingBoardSaves.get(id);
  if (pending) {
    clearTimeout(pending.timer);
    pendingBoardSaves.delete(id);
  }
  const serialized =
    scene ??
    (pending
      ? serializeAsJSON(
          pending.snapshot.elements,
          pending.snapshot.appState,
          pending.snapshot.files,
          "local",
        )
      : undefined);
  if (serialized !== undefined) {
    await saveOneBoardProject(id, serialized);
  }
};

export const renameOneBoardProject = async (id: string, name: string) => {
  const cleanName = name.trim();
  if (!cleanName) {
    throw new Error("Board name cannot be empty.");
  }
  const project = await getOneBoardProject(id);
  if (!project) throw new Error("This board no longer exists.");
  const previousName = project.name;
  project.name = cleanName;
  project.updatedAt = Date.now();
  await writeSettingValue(`${BOARD_RECORD_PREFIX}${id}`, project);
  const projects = await listOneBoardProjects();
  await writeSettingValue(
    BOARDS_INDEX_KEY,
    projects.map((item) =>
      item.id === id
        ? { ...item, name: cleanName, updatedAt: project.updatedAt }
        : item,
    ),
  );
  try {
    const folder = await getFolder();
    if (folder) {
      await requestFolderPermission(folder);
      if (folder.removeEntry && previousName !== cleanName) {
        await folder.removeEntry(getProjectFileName(id, previousName)).catch(() => {});
      }
      await writeProjectToFolder(folder, id, project.name, project.scene);
    }
  } catch (error) {
    console.error("OneBoard could not update the folder backup; the browser copy is safe:", error);
  }
};

export const duplicateOneBoardProject = async (id: string) => {
  const original = await getOneBoardProject(id);
  if (!original) throw new Error("This board no longer exists.");
  return createOneBoardProject(`${original.name} copy`, original.scene);
};



// Portable project files contain the complete serialized scene and embedded files.
// They can be moved to another device and imported without a cloud account.
export const exportOneBoardProjectFile = async (id: string) => {
  const project = await getOneBoardProject(id);
  if (!project) throw new Error("This board no longer exists.");
  const payload = {
    format: ONEBOARD_FILE_FORMAT,
    version: ONEBOARD_FILE_VERSION,
    name: project.name,
    exportedAt: new Date().toISOString(),
    scene: project.scene,
  };
  return {
    fileName: getProjectFileName(project.id, project.name),
    blob: new Blob([JSON.stringify(payload)], {
      type: "application/vnd.oneboard.project+json",
    }),
  };
};

export const importOneBoardProjectFile = async (file: File) => {
  if (!file.name.toLowerCase().endsWith(".oneboard")) {
    throw new Error("Choose a OneBoard project file (.oneboard).");
  }
  const text = await file.text();
  let payload: any;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid OneBoard project data.");
  }
  if (
    payload?.format !== ONEBOARD_FILE_FORMAT ||
    payload?.version !== ONEBOARD_FILE_VERSION ||
    typeof payload?.scene !== "string" ||
    typeof payload?.name !== "string"
  ) {
    throw new Error("This OneBoard file is unsupported or damaged.");
  }
  let scene: any;
  try {
    scene = JSON.parse(payload.scene);
  } catch {
    throw new Error("The project scene inside this file is damaged.");
  }
  if (
    !scene ||
    !Array.isArray(scene.elements) ||
    typeof scene.appState !== "object" ||
    !scene.appState
  ) {
    throw new Error("This file does not contain a valid OneBoard canvas.");
  }
  const name = payload.name.trim().slice(0, 80) || "Imported board";
  return createOneBoardProject(name, payload.scene);
};

export const saveOneBoardProjectToAutosaveFolder = async (id: string) => {
  const folder = await getFolder();
  if (!folder) {
    throw new Error("Choose an autosave folder first from the OneBoard menu.");
  }
  const project = await getOneBoardProject(id);
  if (!project) throw new Error("This board no longer exists.");
  await writeProjectToFolder(folder, project.id, project.name, project.scene);
  return folder.name || "selected folder";
};

export const deleteOneBoardProject = async (id: string) => {
  const projects = await listOneBoardProjects();
  const projectToDelete = await getOneBoardProject(id);
  if (projects.length <= 1) {
    throw new Error("Keep at least one board in your workspace.");
  }
  const db = await openSettingsDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      store.delete(`${BOARD_RECORD_PREFIX}${id}`);
      store.put(projects.filter((item) => item.id !== id), BOARDS_INDEX_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
  const activeId = await getActiveOneBoardProjectId();
  if (activeId === id) {
    await writeSettingValue(ACTIVE_BOARD_KEY, projects.find((p) => p.id !== id)!.id);
  }
  try {
    const folder = await getFolder();
    if (folder && projectToDelete?.name && folder.removeEntry) {
      await folder.removeEntry(getProjectFileName(id, projectToDelete.name)).catch(() => {});
    }
  } catch (error) {
    console.error("OneBoard could not remove the deleted board's folder backup:", error);
  }
};
