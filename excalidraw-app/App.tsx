import {
  Excalidraw,
  TTDDialogTrigger,
  CaptureUpdateAction,
  reconcileElements,
  useEditorInterface,
  ExcalidrawAPIProvider,
  useExcalidrawAPI,
} from "@excalidraw/excalidraw";
import { trackEvent } from "@excalidraw/excalidraw/analytics";
import { getDefaultAppState } from "@excalidraw/excalidraw/appState";
import { CommandPalette } from "@excalidraw/excalidraw/components/CommandPalette/CommandPalette";
import { DEFAULT_CATEGORIES } from "@excalidraw/excalidraw/components/CommandPalette/categories";
import { ErrorDialog } from "@excalidraw/excalidraw/components/ErrorDialog";
import { OverwriteConfirmDialog } from "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirm";
import { openConfirmModal } from "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmState";
import { ShareableLinkDialog } from "@excalidraw/excalidraw/components/ShareableLinkDialog";
import Trans from "@excalidraw/excalidraw/components/Trans";
import {
  APP_NAME,
  EVENT,
  VERSION_TIMEOUT,
  debounce,
  getVersion,
  getFrame,
  isTestEnv,
  preventUnload,
  resolvablePromise,
  isRunningInIframe,
  isDevEnv,
} from "@excalidraw/common";
import polyfill from "@excalidraw/excalidraw/polyfill";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadFromBlob } from "@excalidraw/excalidraw/data/blob";
import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";
import { t } from "@excalidraw/excalidraw/i18n";

import {
  GithubIcon,
  usersIcon,
  share,
} from "@excalidraw/excalidraw/components/icons";
import { isElementLink } from "@excalidraw/element";
import {
  bumpElementVersions,
  restoreAppState,
  restoreElements,
} from "@excalidraw/excalidraw/data/restore";
import { newElementWith } from "@excalidraw/element";
import { isInitializedImageElement } from "@excalidraw/element";
import clsx from "clsx";
import {
  parseLibraryTokensFromUrl,
  useHandleLibrary,
} from "@excalidraw/excalidraw/data/library";

import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";
import type { RestoredDataState } from "@excalidraw/excalidraw/data/restore";
import type {
  FileId,
  NonDeletedExcalidrawElement,
  OrderedExcalidrawElement,
} from "@excalidraw/element/types";
import type {
  AppState,
  ExcalidrawImperativeAPI,
  BinaryFiles,
  ExcalidrawInitialDataState,
  UIAppState,
  ExcalidrawProps,
} from "@excalidraw/excalidraw/types";
import type { ResolutionType } from "@excalidraw/common/utility-types";
import type { ResolvablePromise } from "@excalidraw/common/utils";

import CustomStats from "./CustomStats";
import {
  Provider,
  useAtom,
  useAtomValue,
  useAtomWithInitialValue,
  appJotaiStore,
} from "./app-jotai";
import {
  FIREBASE_STORAGE_PREFIXES,
  STORAGE_KEYS,
  SYNC_BROWSER_TABS_TIMEOUT,
} from "./app_constants";
import { APP_ROUTES } from "./app_routes";
import Collab, {
  collabAPIAtom,
  isCollaboratingAtom,
  isOfflineAtom,
  userToFollowAtom,
} from "./collab/Collab";
import { AppFooter } from "./components/AppFooter";
import { AppMainMenu } from "./components/AppMainMenu";
import { BoardManager } from "./components/BoardManager";
import { AppWelcomeScreen } from "./components/AppWelcomeScreen";
import { TopErrorBoundary } from "./components/TopErrorBoundary";

import {
  exportToBackend,
  getCollaborationLinkData,
  importFromBackend,
  isCollaborationLink,
} from "./data";

import { updateStaleImageStatuses } from "./data/FileManager";
import {
  chooseOneBoardAutosaveFolder,
  exportOneBoardProjectFile,
  getOneBoardAutosaveFolderName,
  importOneBoardProjectFile,
  saveOneBoardProjectToAutosaveFolder,
  createOneBoardProject,
  deleteOneBoardProject,
  duplicateOneBoardProject,
  flushOneBoardProjectSave,
  getActiveOneBoardProjectId,
  getOneBoardProject,
  listOneBoardProjects,
  queueOneBoardProjectSave,
  renameOneBoardProject,
  setActiveOneBoardProjectId,
} from "./data/projectStorage";

import type { OneBoardProjectSummary } from "./data/projectStorage";
import { FileStatusStore } from "./data/fileStatusStore";
import {
  importFromLocalStorage,
  importUsernameFromLocalStorage,
} from "./data/localStorage";

import { loadFilesFromFirebase } from "./data/firebase";
import {
  LibraryIndexedDBAdapter,
  LibraryLocalStorageMigrationAdapter,
  LocalData,
  localStorageQuotaExceededAtom,
} from "./data/LocalData";
import { isBrowserStorageStateNewer } from "./data/tabSync";
import { ShareDialog, shareDialogStateAtom } from "./share/ShareDialog";
import { useHandleAppTheme } from "./useHandleAppTheme";
import { getPreferredLanguage } from "./app-language/language-detector";
import { useAppLangCode } from "./app-language/language-state";
import DebugCanvas, {
  debugRenderer,
  isVisualDebuggerEnabled,
  loadSavedDebugState,
} from "./components/DebugCanvas";
import { useSimulatedCollaborators } from "./debugCollaborators";
import { AIComponents } from "./components/AI";
import { ExcalidrawPlusIframeExport } from "./ExcalidrawPlusIframeExport";
import { fontProviders } from "./data/googleFonts";

import "./index.scss";

import { AppSidebar } from "./components/AppSidebar";

import type { CollabAPI } from "./collab/Collab";

polyfill();

window.EXCALIDRAW_THROTTLE_RENDER = true;

declare global {
  interface BeforeInstallPromptEventChoiceResult {
    outcome: "accepted" | "dismissed";
  }

  interface BeforeInstallPromptEvent extends Event {
    prompt(): Promise<void>;
    userChoice: Promise<BeforeInstallPromptEventChoiceResult>;
  }

  interface WindowEventMap {
    beforeinstallprompt: BeforeInstallPromptEvent;
  }
}

let pwaEvent: BeforeInstallPromptEvent | null = null;

// Adding a listener outside of the component as it may (?) need to be
// subscribed early to catch the event.
//
// Also note that it will fire only if certain heuristics are met (user has
// used the app for some time, etc.)
window.addEventListener(
  "beforeinstallprompt",
  (event: BeforeInstallPromptEvent) => {
    // prevent Chrome <= 67 from automatically showing the prompt
    event.preventDefault();
    // cache for later use
    pwaEvent = event;
  },
);

let isSelfEmbedding = false;

if (window.self !== window.top) {
  try {
    const parentUrl = new URL(document.referrer);
    const currentUrl = new URL(window.location.href);
    if (parentUrl.origin === currentUrl.origin) {
      isSelfEmbedding = true;
    }
  } catch (error) {
    // ignore
  }
}

const shareableLinkConfirmDialog = {
  title: t("overwriteConfirm.modal.shareableLink.title"),
  description: (
    <Trans
      i18nKey="overwriteConfirm.modal.shareableLink.description"
      bold={(text) => <strong>{text}</strong>}
      br={() => <br />}
    />
  ),
  actionLabel: t("overwriteConfirm.modal.shareableLink.button"),
  color: "danger",
} as const;

const initializeScene = async (opts: {
  collabAPI: CollabAPI | null;
  excalidrawAPI: ExcalidrawImperativeAPI;
}): Promise<
  { scene: ExcalidrawInitialDataState | null } & (
    | { isExternalScene: true; id: string; key: string }
    | { isExternalScene: false; id?: null; key?: null }
  )
> => {
  const searchParams = new URLSearchParams(window.location.search);
  const id = searchParams.get("id");
  const jsonBackendMatch = window.location.hash.match(
    /^#json=([a-zA-Z0-9_-]+),([a-zA-Z0-9_-]+)$/,
  );
  const externalUrlMatch = window.location.hash.match(/^#url=(.*)$/);

  const localDataState = importFromLocalStorage();

  let scene: Omit<
    RestoredDataState,
    // we're not storing files in the scene database/localStorage, and instead
    // fetch them async from a different store
    "files"
  > & {
    scrollToContent?: boolean;
  } = {
    elements: restoreElements(localDataState?.elements, null, {
      repairBindings: true,
      deleteInvisibleElements: true,
    }),
    appState: restoreAppState(localDataState?.appState, null),
  };

  let roomLinkData = getCollaborationLinkData(window.location.href);
  const isExternalScene = !!(id || jsonBackendMatch || roomLinkData);
  if (isExternalScene) {
    if (
      // don't prompt if scene is empty
      !scene.elements.length ||
      // don't prompt for collab scenes because we don't override local storage
      roomLinkData ||
      // otherwise, prompt whether user wants to override current scene
      (await openConfirmModal(shareableLinkConfirmDialog))
    ) {
      if (jsonBackendMatch) {
        const imported = await importFromBackend(
          jsonBackendMatch[1],
          jsonBackendMatch[2],
        );

        scene = {
          elements: bumpElementVersions(
            restoreElements(imported.elements, null, {
              repairBindings: true,
              deleteInvisibleElements: true,
            }),
            localDataState?.elements,
          ),
          appState: restoreAppState(
            imported.appState,
            // local appState when importing from backend to ensure we restore
            // localStorage user settings which we do not persist on server.
            localDataState?.appState,
          ),
        };
      }
      scene.scrollToContent = true;
      if (!roomLinkData) {
        window.history.replaceState({}, APP_NAME, window.location.origin);
      }
    } else {
      // https://github.com/excalidraw/excalidraw/issues/1919
      if (document.hidden) {
        return new Promise((resolve, reject) => {
          window.addEventListener(
            "focus",
            () => initializeScene(opts).then(resolve).catch(reject),
            {
              once: true,
            },
          );
        });
      }

      roomLinkData = null;
      window.history.replaceState({}, APP_NAME, window.location.origin);
    }
  } else if (externalUrlMatch) {
    window.history.replaceState({}, APP_NAME, window.location.origin);

    const url = externalUrlMatch[1];
    try {
      const request = await fetch(window.decodeURIComponent(url));
      const data = await loadFromBlob(await request.blob(), null, null);
      if (
        !scene.elements.length ||
        (await openConfirmModal(shareableLinkConfirmDialog))
      ) {
        return { scene: data, isExternalScene };
      }
    } catch (error: any) {
      return {
        scene: {
          appState: {
            errorMessage: t("alerts.invalidSceneUrl"),
          },
        },
        isExternalScene,
      };
    }
  }

  if (roomLinkData && opts.collabAPI) {
    const { excalidrawAPI } = opts;

    const scene = await opts.collabAPI.startCollaboration(roomLinkData);

    return {
      // when collaborating, the state may have already been updated at this
      // point (we may have received updates from other clients), so reconcile
      // elements and appState with existing state
      scene: {
        ...scene,
        appState: {
          ...restoreAppState(
            {
              ...scene?.appState,
              theme: localDataState?.appState?.theme || scene?.appState?.theme,
            },
            excalidrawAPI.getAppState(),
          ),
          // necessary if we're invoking from a hashchange handler which doesn't
          // go through App.initializeScene() that resets this flag
          isLoading: false,
        },
        elements: reconcileElements(
          scene?.elements || [],
          excalidrawAPI.getSceneElementsIncludingDeleted() as RemoteExcalidrawElement[],
          excalidrawAPI.getAppState(),
        ),
      },
      isExternalScene: true,
      id: roomLinkData.roomId,
      key: roomLinkData.roomKey,
    };
  } else if (scene) {
    return isExternalScene && jsonBackendMatch
      ? {
          scene,
          isExternalScene,
          id: jsonBackendMatch[1],
          key: jsonBackendMatch[2],
        }
      : { scene, isExternalScene: false };
  }
  return { scene: null, isExternalScene: false };
};

const ExcalidrawWrapper = () => {
  const excalidrawAPI = useExcalidrawAPI();

  const [errorMessage, setErrorMessage] = useState("");
  const isCollabDisabled = isRunningInIframe();

  const { editorTheme, appTheme, setAppTheme } = useHandleAppTheme();

  const [langCode, setLangCode] = useAppLangCode();

  const editorInterface = useEditorInterface();

  // initial state
  // ---------------------------------------------------------------------------

  const initialStatePromiseRef = useRef<{
    promise: ResolvablePromise<ExcalidrawInitialDataState | null>;
  }>({ promise: null! });
  const initialSceneWasExternalRef = useRef(false);
  if (!initialStatePromiseRef.current.promise) {
    initialStatePromiseRef.current.promise =
      resolvablePromise<ExcalidrawInitialDataState | null>();
  }

  const debugCanvasRef = useRef<HTMLCanvasElement>(null);

  const [projects, setProjects] = useState<OneBoardProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [isBoardManagerOpen, setIsBoardManagerOpen] = useState(false);
  const [autosaveFolderName, setAutosaveFolderName] = useState<string | null>(null);
  const activeProjectIdRef = useRef<string | null>(null);
  const isSwitchingProjectRef = useRef(false);
  const projectsInitializedRef = useRef(false);
  const editorInitializedRef = useRef(false);
  const initializeProjectsRef = useRef<(() => Promise<void>) | null>(null);
  const isCollaboratingRef = useRef(isCollaborating);
  isCollaboratingRef.current = isCollaborating;

  useEffect(() => {
    getOneBoardAutosaveFolderName()
      .then(setAutosaveFolderName)
      .catch((error) => console.error("Could not read OneBoard autosave folder:", error));
  }, []);

  const getCurrentBoardSnapshot = useCallback(() => {
    if (!excalidrawAPI) return null;
    return serializeAsJSON(
      excalidrawAPI.getSceneElementsIncludingDeleted(),
      excalidrawAPI.getAppState(),
      excalidrawAPI.getFiles(),
      "local",
    );
  }, [excalidrawAPI]);

  const saveActiveBoard = useCallback(async () => {
    const id = activeProjectIdRef.current;
    const snapshot = getCurrentBoardSnapshot();
    if (id && snapshot) {
      await flushOneBoardProjectSave(id, snapshot);
    }
  }, [getCurrentBoardSnapshot]);

  const refreshProjects = useCallback(async () => {
    setProjects(await listOneBoardProjects());
  }, []);

  const activateBoard = useCallback(
    async (id: string, saveCurrent = true) => {
      if (!excalidrawAPI || excalidrawAPI.isDestroyed) return;
      if (saveCurrent) await saveActiveBoard();

      const project = await getOneBoardProject(id);
      if (!project) {
        throw new Error("This board could not be found in local storage.");
      }

      const parsed = JSON.parse(project.scene) as {
        elements?: OrderedExcalidrawElement[];
        appState?: Partial<AppState>;
        files?: BinaryFiles;
      };

      isSwitchingProjectRef.current = true;
      excalidrawAPI.resetScene();
      const files = Object.values(parsed.files || {});
      if (files.length) excalidrawAPI.addFiles(files);
      excalidrawAPI.updateScene({
        elements: parsed.elements || [],
        appState: {
          ...(parsed.appState || {}),
          name: project.name,
        },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      excalidrawAPI.history.clear();

      activeProjectIdRef.current = id;
      setActiveProjectId(id);
      await setActiveOneBoardProjectId(id);
      await refreshProjects();
      window.setTimeout(() => {
        isSwitchingProjectRef.current = false;
      }, 120);
    },
    [excalidrawAPI, refreshProjects, saveActiveBoard],
  );

  useEffect(() => {
    if (!excalidrawAPI || projectsInitializedRef.current) return;
    let cancelled = false;

    const initializeProjects = async () => {
      if (
        cancelled ||
        excalidrawAPI.isDestroyed ||
        isCollaboratingRef.current
      ) {
        return;
      }
      projectsInitializedRef.current = true;
      try {
        let storedProjects = await listOneBoardProjects();
        if (cancelled || isCollaboratingRef.current) {
          projectsInitializedRef.current = false;
          return;
        }

        if (storedProjects.length === 0 || initialSceneWasExternalRef.current) {
          const currentScene = serializeAsJSON(
            excalidrawAPI.getSceneElementsIncludingDeleted(),
            excalidrawAPI.getAppState(),
            excalidrawAPI.getFiles(),
            "local",
          );
          const initialName =
            excalidrawAPI.getAppState().name?.trim() ||
            (initialSceneWasExternalRef.current ? "Imported board" : "My first board");
          const created = await createOneBoardProject(initialName, currentScene);
          if (cancelled || isCollaboratingRef.current) {
            projectsInitializedRef.current = false;
            return;
          }
          await setActiveOneBoardProjectId(created.id);
          activeProjectIdRef.current = created.id;
          setActiveProjectId(created.id);
          storedProjects = await listOneBoardProjects();
          setProjects(storedProjects);
        } else {
          const savedActiveId = await getActiveOneBoardProjectId();
          if (cancelled || isCollaboratingRef.current) {
            projectsInitializedRef.current = false;
            return;
          }
          const firstProject =
            storedProjects.find((project) => project.id === savedActiveId) ||
            storedProjects[0];
          await activateBoard(firstProject.id, false);
        }
      } catch (error: any) {
        projectsInitializedRef.current = false;
        setErrorMessage(
          error?.message || "OneBoard could not load your local boards.",
        );
      }
    };

    initializeProjectsRef.current = initializeProjects;

    // Initialize only after Excalidraw has finished applying initialData
    // (local recovery, imported scenes, or incoming collaboration state).
    const unsubscribe = excalidrawAPI.onEvent("editor:initialize", () => {
      editorInitializedRef.current = true;
      if (!isCollaboratingRef.current) {
        void initializeProjects();
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [excalidrawAPI, activateBoard]);

  useEffect(() => {
    if (
      !isCollaborating &&
      editorInitializedRef.current &&
      !projectsInitializedRef.current
    ) {
      void initializeProjectsRef.current?.();
    }
  }, [isCollaborating]);

  const handleCreateBoard = useCallback(async () => {
    if (!excalidrawAPI) return;
    try {
      await saveActiveBoard();
      const name = "Untitled board";
      const newAppState = { ...getDefaultAppState(), name, theme: editorTheme };
      const blankScene = serializeAsJSON([], newAppState, {}, "local");
      const created = await createOneBoardProject(name, blankScene);

      isSwitchingProjectRef.current = true;
      excalidrawAPI.resetScene();
      excalidrawAPI.updateScene({
        appState: { name },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      excalidrawAPI.history.clear();

      await setActiveOneBoardProjectId(created.id);
      activeProjectIdRef.current = created.id;
      setActiveProjectId(created.id);
      await refreshProjects();
      setIsBoardManagerOpen(false);
      window.setTimeout(() => {
        isSwitchingProjectRef.current = false;
      }, 120);
    } catch (error: any) {
      isSwitchingProjectRef.current = false;
      setErrorMessage(error?.message || "Could not create a new board.");
    }
  }, [excalidrawAPI, editorTheme, refreshProjects, saveActiveBoard]);

  const handleOpenBoard = useCallback(
    async (id: string) => {
      try {
        await activateBoard(id);
        setIsBoardManagerOpen(false);
      } catch (error: any) {
        setErrorMessage(error?.message || "Could not open this board.");
      }
    },
    [activateBoard],
  );

  const handleRenameBoard = useCallback(
    async (id: string, name: string) => {
      try {
        await renameOneBoardProject(id, name);
        if (id === activeProjectIdRef.current && excalidrawAPI) {
          excalidrawAPI.updateScene({
            appState: { name },
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          const snapshot = getCurrentBoardSnapshot();
          if (snapshot) await flushOneBoardProjectSave(id, snapshot);
        }
        await refreshProjects();
      } catch (error: any) {
        setErrorMessage(error?.message || "Could not rename this board.");
      }
    },
    [excalidrawAPI, getCurrentBoardSnapshot, refreshProjects],
  );

  const handleDuplicateBoard = useCallback(
    async (id: string) => {
      try {
        if (id === activeProjectIdRef.current) await saveActiveBoard();
        await duplicateOneBoardProject(id);
        await refreshProjects();
      } catch (error: any) {
        setErrorMessage(error?.message || "Could not duplicate this board.");
      }
    },
    [refreshProjects, saveActiveBoard],
  );

  const handleExportBoard = useCallback(async (id: string) => {
    try {
      if (id === activeProjectIdRef.current) await saveActiveBoard();
      const { blob, fileName } = await exportOneBoardProjectFile(id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error: any) {
      setErrorMessage(error?.message || "Could not export this board.");
    }
  }, [saveActiveBoard]);

  const handleImportBoard = useCallback(async (file: File) => {
    try {
      const imported = await importOneBoardProjectFile(file);
      await refreshProjects();
      await activateBoard(imported.id);
      setIsBoardManagerOpen(false);
    } catch (error: any) {
      setErrorMessage(error?.message || "Could not import this OneBoard file.");
    }
  }, [activateBoard, refreshProjects]);

  const handleDeleteBoard = useCallback(
    async (id: string) => {
      try {
        if (id === activeProjectIdRef.current) await saveActiveBoard();
        await deleteOneBoardProject(id);
        const storedProjects = await listOneBoardProjects();
        setProjects(storedProjects);
        if (id === activeProjectIdRef.current) {
          activeProjectIdRef.current = null;
          const nextProject = storedProjects[0];
          if (nextProject) await activateBoard(nextProject.id, false);
        }
      } catch (error: any) {
        setErrorMessage(error?.message || "Could not delete this board.");
      }
    },
    [activateBoard, saveActiveBoard],
  );

  // Persist the final scene when a live collaboration session ends.
  useEffect(() => {
    if (isCollaborating || !activeProjectIdRef.current) return;
    const id = activeProjectIdRef.current;
    const snapshot = getCurrentBoardSnapshot();
    if (snapshot) {
      void flushOneBoardProjectSave(id, snapshot).catch((error) => {
        console.error("Could not save the board after collaboration.", error);
      });
    }
  }, [isCollaborating, getCurrentBoardSnapshot]);


  // OneBoard toolbar controls: drag, hide/show, and remember user preferences.
  useEffect(() => {
    const POSITION_KEY = "oneboard-toolbar-position";
    const HIDDEN_KEY = "oneboard-toolbar-hidden";
    let activeToolbar: HTMLElement | null = null;
    let showButton: HTMLButtonElement | null = null;
    let observer: MutationObserver | null = null;
    let pointerMove: ((event: PointerEvent) => void) | null = null;
    let pointerUp: (() => void) | null = null;

    const attachToolbarControls = () => {
      const toolbar = document.querySelector<HTMLElement>(
        ".oneboard-app .App-toolbar",
      );
      if (!toolbar || toolbar.dataset.oneboardControls === "ready") {
        return;
      }

      toolbar.dataset.oneboardControls = "ready";
      activeToolbar = toolbar;

      const originalRect = toolbar.getBoundingClientRect();
      let isFloating = false;
      let currentPosition = {
        left: originalRect.left,
        top: originalRect.top,
      };
      let dragOffsetX = 0;
      let dragOffsetY = 0;

      const clampPosition = (left: number, top: number) => ({
        left: Math.max(8, Math.min(window.innerWidth - toolbar.offsetWidth - 8, left)),
        top: Math.max(8, Math.min(window.innerHeight - toolbar.offsetHeight - 8, top)),
      });

      const applyFloatingPosition = (left: number, top: number) => {
        currentPosition = clampPosition(left, top);
        Object.assign(toolbar.style, {
          position: "fixed",
          left: `${currentPosition.left}px`,
          top: `${currentPosition.top}px`,
          right: "auto",
          bottom: "auto",
          margin: "0",
          transform: "none",
        });
        isFloating = true;
      };

      const savePosition = () => {
        try {
          localStorage.setItem(POSITION_KEY, JSON.stringify(currentPosition));
        } catch (error) {
          console.warn("OneBoard could not remember the toolbar position.", error);
        }
      };

      try {
        const storedPosition = localStorage.getItem(POSITION_KEY);
        if (storedPosition) {
          const parsed = JSON.parse(storedPosition) as {
            left?: number;
            top?: number;
          };
          if (
            typeof parsed.left === "number" &&
            Number.isFinite(parsed.left) &&
            typeof parsed.top === "number" &&
            Number.isFinite(parsed.top)
          ) {
            applyFloatingPosition(parsed.left, parsed.top);
          }
        }
      } catch (error) {
        console.warn("OneBoard could not restore the toolbar position.", error);
      }

      const styleButton = (button: HTMLButtonElement) => {
        Object.assign(button.style, {
          position: "absolute",
          zIndex: "20",
          width: "28px",
          height: "28px",
          padding: "0",
          border: "1px solid var(--color-border-outline-variant, #777)",
          borderRadius: "8px",
          background: "var(--color-surface-high, #fff)",
          color: "var(--color-on-surface, currentColor)",
          cursor: "pointer",
          display: "grid",
          placeItems: "center",
          fontSize: "16px",
          lineHeight: "1",
          boxShadow: "0 2px 0 rgba(0,0,0,.22)",
        });
      };

      const dragHandle = document.createElement("button");
      dragHandle.type = "button";
      dragHandle.className = "oneboard-toolbar-drag-handle";
      dragHandle.title = "Drag to move toolbar";
      dragHandle.setAttribute("aria-label", "Move toolbar");
      dragHandle.textContent = "⠿";
      styleButton(dragHandle);
      Object.assign(dragHandle.style, {
        left: "-34px",
        top: "4px",
        cursor: "grab",
        touchAction: "none",
      });

      const hideButton = document.createElement("button");
      hideButton.type = "button";
      hideButton.className = "oneboard-toolbar-hide";
      hideButton.title = "Hide toolbar";
      hideButton.setAttribute("aria-label", "Hide toolbar");
      hideButton.textContent = "×";
      styleButton(hideButton);
      Object.assign(hideButton.style, {
        right: "-34px",
        top: "4px",
      });

      if (!isFloating) {
        toolbar.style.position = "relative";
      }
      toolbar.append(dragHandle, hideButton);

      const ensureShowButton = () => {
        if (showButton) return;
        showButton = document.createElement("button");
        showButton.type = "button";
        showButton.className = "oneboard-toolbar-show";
        showButton.textContent = "Show toolbar";
        showButton.setAttribute("aria-label", "Show toolbar");
        const showPosition = clampPosition(currentPosition.left, currentPosition.top);
        Object.assign(showButton.style, {
          position: "fixed",
          zIndex: "1000",
          left: `${showPosition.left}px`,
          top: `${showPosition.top}px`,
          padding: "8px 12px",
          border: "1px solid var(--color-border-outline-variant, #777)",
          borderRadius: "10px",
          background: "var(--color-surface-high, #fff)",
          color: "var(--color-on-surface, #222)",
          cursor: "pointer",
          boxShadow: "0 3px 0 rgba(0,0,0,.22)",
          font: "600 13px var(--ui-font, sans-serif)",
        });
        showButton.addEventListener("click", () => {
          toolbar.style.display = "";
          try {
            localStorage.removeItem(HIDDEN_KEY);
          } catch (error) {
            console.warn("OneBoard could not remember the toolbar visibility.", error);
          }
          showButton?.remove();
          showButton = null;
        });
        document.body.appendChild(showButton);
      };

      hideButton.addEventListener("click", () => {
        savePosition();
        toolbar.style.display = "none";
        try {
          localStorage.setItem(HIDDEN_KEY, "true");
        } catch (error) {
          console.warn("OneBoard could not remember the toolbar visibility.", error);
        }
        ensureShowButton();
      });

      dragHandle.addEventListener("pointerdown", (event: PointerEvent) => {
        event.preventDefault();
        const rect = toolbar.getBoundingClientRect();
        if (!isFloating) {
          applyFloatingPosition(rect.left, rect.top);
        }
        dragOffsetX = event.clientX - rect.left;
        dragOffsetY = event.clientY - rect.top;
        dragHandle.setPointerCapture(event.pointerId);
        dragHandle.style.cursor = "grabbing";

        pointerMove = (moveEvent: PointerEvent) => {
          applyFloatingPosition(
            moveEvent.clientX - dragOffsetX,
            moveEvent.clientY - dragOffsetY,
          );
        };
        pointerUp = () => {
          dragHandle.style.cursor = "grab";
          savePosition();
          if (pointerMove) window.removeEventListener("pointermove", pointerMove);
          if (pointerUp) {
            window.removeEventListener("pointerup", pointerUp);
            window.removeEventListener("pointercancel", pointerUp);
          }
          pointerMove = null;
          pointerUp = null;
        };
        window.addEventListener("pointermove", pointerMove);
        window.addEventListener("pointerup", pointerUp, { once: true });
        window.addEventListener("pointercancel", pointerUp, { once: true });
      });

      try {
        if (localStorage.getItem(HIDDEN_KEY) === "true") {
          toolbar.style.display = "none";
          ensureShowButton();
        }
      } catch (error) {
        console.warn("OneBoard could not restore the toolbar visibility.", error);
      }
    };

    attachToolbarControls();
    observer = new MutationObserver(attachToolbarControls);
    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      observer?.disconnect();
      if (pointerMove) window.removeEventListener("pointermove", pointerMove);
      if (pointerUp) {
        window.removeEventListener("pointerup", pointerUp);
        window.removeEventListener("pointercancel", pointerUp);
      }
      showButton?.remove();
      if (activeToolbar) {
        delete activeToolbar.dataset.oneboardControls;
        activeToolbar.querySelector(".oneboard-toolbar-drag-handle")?.remove();
        activeToolbar.querySelector(".oneboard-toolbar-hide")?.remove();
        activeToolbar.style.position = "";
        activeToolbar.style.left = "";
        activeToolbar.style.top = "";
        activeToolbar.style.right = "";
        activeToolbar.style.bottom = "";
        activeToolbar.style.margin = "";
        activeToolbar.style.transform = "";
        activeToolbar.style.display = "";
      }
    };
  }, []);

  useEffect(() => {
    trackEvent("load", "frame", getFrame());
    // Delayed so that the app has a time to load the latest SW
    setTimeout(() => {
      trackEvent("load", "version", getVersion());
    }, VERSION_TIMEOUT);
  }, []);

  const [, setShareDialogState] = useAtom(shareDialogStateAtom);
  const [collabAPI] = useAtom(collabAPIAtom);
  const [isCollaborating] = useAtomWithInitialValue(isCollaboratingAtom, () => {
    return isCollaborationLink(window.location.href);
  });
  const userToFollow = useAtomValue(userToFollowAtom);

  const viewportStatusFrame = useMemo(
    () =>
      userToFollow
        ? {
            border: "var(--color-primary-hover)",
            label: {
              label: (
                <>
                  Following{" "}
                  <span
                    style={{
                      display: "block",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      maxWidth: 100,
                    }}
                    title={userToFollow.username}
                  >
                    {userToFollow.username}
                  </span>
                </>
              ),
              onClose: () => collabAPI?.setUserToFollow(null),
            },
          }
        : null,
    [userToFollow, collabAPI],
  );

  useHandleLibrary({
    excalidrawAPI,
    adapter: LibraryIndexedDBAdapter,
    // TODO maybe remove this in several months (shipped: 24-03-11)
    migrationAdapter: LibraryLocalStorageMigrationAdapter,
  });

  const [, forceRefresh] = useState(false);

  useEffect(() => {
    if (isDevEnv()) {
      const debugState = loadSavedDebugState();

      if (debugState.enabled && !window.visualDebug) {
        window.visualDebug = {
          data: [],
        };
      } else {
        delete window.visualDebug;
      }
      forceRefresh((prev) => !prev);
    }
  }, [excalidrawAPI]);

  // ?collaborators=<N> — populate the canvas with N static fake
  // collaborators for exercising avatar/UserList UI without a real
  // collab room
  useSimulatedCollaborators(excalidrawAPI);

  // ---------------------------------------------------------------------------
  // Hoisted loadImages
  // ---------------------------------------------------------------------------
  const loadImages = useCallback(
    (data: ResolutionType<typeof initializeScene>, isInitialLoad = false) => {
      if (!data.scene || !excalidrawAPI) {
        return;
      }

      if (collabAPI?.isCollaborating()) {
        if (data.scene.elements) {
          collabAPI
            .fetchImageFilesFromFirebase({
              elements: data.scene.elements,
              forceFetchFiles: true,
            })
            .then(({ loadedFiles, erroredFiles }) => {
              excalidrawAPI.addFiles(loadedFiles);
              updateStaleImageStatuses({
                excalidrawAPI,
                erroredFiles,
                elements: excalidrawAPI.getSceneElementsIncludingDeleted(),
              });
            });
        }
      } else {
        const fileIds =
          data.scene.elements?.reduce((acc, element) => {
            if (isInitializedImageElement(element)) {
              return acc.concat(element.fileId);
            }
            return acc;
          }, [] as FileId[]) || [];

        if (data.isExternalScene) {
          if (fileIds.length) {
            // Direct Firebase call (not through FileManager), so track manually
            FileStatusStore.updateStatuses(
              fileIds.map((id) => [id, "loading"]),
            );
          }
          loadFilesFromFirebase(
            `${FIREBASE_STORAGE_PREFIXES.shareLinkFiles}/${data.id}`,
            data.key,
            fileIds,
          ).then(({ loadedFiles, erroredFiles }) => {
            excalidrawAPI.addFiles(loadedFiles);
            updateStaleImageStatuses({
              excalidrawAPI,
              erroredFiles,
              elements: excalidrawAPI.getSceneElementsIncludingDeleted(),
            });
            FileStatusStore.updateStatuses([
              ...loadedFiles.map((f) => [f.id, "loaded"] as [FileId, "loaded"]),
              ...[...erroredFiles.keys()].map(
                (id) => [id, "error"] as [FileId, "error"],
              ),
            ]);
          });
        } else if (isInitialLoad) {
          if (fileIds.length) {
            LocalData.fileStorage
              .getFiles(fileIds)
              .then(async ({ loadedFiles, erroredFiles }) => {
                if (loadedFiles.length) {
                  excalidrawAPI.addFiles(loadedFiles);
                }
                updateStaleImageStatuses({
                  excalidrawAPI,
                  erroredFiles,
                  elements: excalidrawAPI.getSceneElementsIncludingDeleted(),
                });
              });
          }
          // on fresh load, clear unused files from IDB (from previous
          // session)
          LocalData.fileStorage.clearObsoleteFiles({
            currentFileIds: fileIds,
          });
        }
      }
    },
    [collabAPI, excalidrawAPI],
  );

  useEffect(() => {
    if (!excalidrawAPI || (!isCollabDisabled && !collabAPI)) {
      return;
    }

    initializeScene({ collabAPI, excalidrawAPI }).then(async (data) => {
      initialSceneWasExternalRef.current = data.isExternalScene && !!data.scene;
      loadImages(data, /* isInitialLoad */ true);
      initialStatePromiseRef.current.promise.resolve(data.scene);
    });

    const onHashChange = async (event: HashChangeEvent) => {
      event.preventDefault();
      const libraryUrlTokens = parseLibraryTokensFromUrl();
      if (!libraryUrlTokens) {
        if (
          collabAPI?.isCollaborating() &&
          !isCollaborationLink(window.location.href)
        ) {
          collabAPI.stopCollaboration(false);
        }
        excalidrawAPI.updateScene({ appState: { isLoading: true } });

        initializeScene({ collabAPI, excalidrawAPI }).then((data) => {
          loadImages(data);
          if (data.scene) {
            excalidrawAPI.updateScene({
              elements: restoreElements(data.scene.elements, null, {
                repairBindings: true,
              }),
              appState: restoreAppState(data.scene.appState, null),
              captureUpdate: CaptureUpdateAction.IMMEDIATELY,
            });
          }
        });
      }
    };

    const syncData = debounce(() => {
      if (isTestEnv()) {
        return;
      }
      if (
        !document.hidden &&
        ((collabAPI && !collabAPI.isCollaborating()) || isCollabDisabled)
      ) {
        // don't sync if local state is newer or identical to browser state
        if (isBrowserStorageStateNewer(STORAGE_KEYS.VERSION_DATA_STATE)) {
          const localDataState = importFromLocalStorage();
          const username = importUsernameFromLocalStorage();
          setLangCode(getPreferredLanguage());
          excalidrawAPI.updateScene({
            ...localDataState,
            // a text edit goes on through the sync: its editor takes the
            // synced text, or closes if the text is gone
            appState: localDataState.appState && {
              ...localDataState.appState,
              editingTextElement:
                excalidrawAPI.getAppState().editingTextElement,
            },
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          LibraryIndexedDBAdapter.load().then((data) => {
            if (data) {
              excalidrawAPI.updateLibrary({
                libraryItems: data.libraryItems,
              });
            }
          });
          collabAPI?.setUsername(username || "");
        }

        if (isBrowserStorageStateNewer(STORAGE_KEYS.VERSION_FILES)) {
          const elements = excalidrawAPI.getSceneElementsIncludingDeleted();
          const currFiles = excalidrawAPI.getFiles();
          const fileIds =
            elements?.reduce((acc, element) => {
              if (
                isInitializedImageElement(element) &&
                // only load and update images that aren't already loaded
                !currFiles[element.fileId]
              ) {
                return acc.concat(element.fileId);
              }
              return acc;
            }, [] as FileId[]) || [];
          if (fileIds.length) {
            LocalData.fileStorage
              .getFiles(fileIds)
              .then(({ loadedFiles, erroredFiles }) => {
                if (loadedFiles.length) {
                  excalidrawAPI.addFiles(loadedFiles);
                }
                updateStaleImageStatuses({
                  excalidrawAPI,
                  erroredFiles,
                  elements: excalidrawAPI.getSceneElementsIncludingDeleted(),
                });
              });
          }
        }
      }
    }, SYNC_BROWSER_TABS_TIMEOUT);

    const onUnload = () => {
      LocalData.flushSave();
    };

    const visibilityChange = (event: FocusEvent | Event) => {
      if (event.type === EVENT.BLUR || document.hidden) {
        LocalData.flushSave();
      }
      if (
        event.type === EVENT.VISIBILITY_CHANGE ||
        event.type === EVENT.FOCUS
      ) {
        syncData();
      }
    };

    window.addEventListener(EVENT.HASHCHANGE, onHashChange, false);
    window.addEventListener(EVENT.UNLOAD, onUnload, false);
    window.addEventListener(EVENT.BLUR, visibilityChange, false);
    document.addEventListener(EVENT.VISIBILITY_CHANGE, visibilityChange, false);
    window.addEventListener(EVENT.FOCUS, visibilityChange, false);
    return () => {
      window.removeEventListener(EVENT.HASHCHANGE, onHashChange, false);
      window.removeEventListener(EVENT.UNLOAD, onUnload, false);
      window.removeEventListener(EVENT.BLUR, visibilityChange, false);
      window.removeEventListener(EVENT.FOCUS, visibilityChange, false);
      document.removeEventListener(
        EVENT.VISIBILITY_CHANGE,
        visibilityChange,
        false,
      );
    };
  }, [isCollabDisabled, collabAPI, excalidrawAPI, setLangCode, loadImages]);

  useEffect(() => {
    const unloadHandler = (event: BeforeUnloadEvent) => {
      LocalData.flushSave();

      if (
        excalidrawAPI &&
        LocalData.fileStorage.shouldPreventUnload(
          excalidrawAPI.getSceneElements(),
        )
      ) {
        if (import.meta.env.VITE_APP_DISABLE_PREVENT_UNLOAD !== "true") {
          preventUnload(event);
        } else {
          console.warn(
            "preventing unload disabled (VITE_APP_DISABLE_PREVENT_UNLOAD)",
          );
        }
      }
    };
    window.addEventListener(EVENT.BEFORE_UNLOAD, unloadHandler);
    return () => {
      window.removeEventListener(EVENT.BEFORE_UNLOAD, unloadHandler);
    };
  }, [excalidrawAPI]);

  const onChange = (
    elements: readonly OrderedExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
  ) => {
    if (
      activeProjectIdRef.current &&
      !isSwitchingProjectRef.current &&
      !isCollaborating
    ) {
      queueOneBoardProjectSave(
        activeProjectIdRef.current,
        elements,
        appState,
        files,
      );
    }
    if (collabAPI?.isCollaborating()) {
      collabAPI.syncElements(elements);
    }

    // this check is redundant, but since this is a hot path, it's best
    // not to evaludate the nested expression every time
    if (!LocalData.isSavePaused()) {
      LocalData.save(elements, appState, files, () => {
        if (excalidrawAPI) {
          let didChange = false;

          const elements = excalidrawAPI
            .getSceneElementsIncludingDeleted()
            .map((element) => {
              if (
                LocalData.fileStorage.shouldUpdateImageElementStatus(element)
              ) {
                const newElement = newElementWith(element, { status: "saved" });
                if (newElement !== element) {
                  didChange = true;
                }
                return newElement;
              }
              return element;
            });

          if (didChange) {
            excalidrawAPI.updateScene({
              elements,
              captureUpdate: CaptureUpdateAction.NEVER,
            });
          }
        }
      });
    }

    // Render the debug scene if the debug canvas is available
    if (debugCanvasRef.current && excalidrawAPI) {
      debugRenderer(
        debugCanvasRef.current,
        appState,
        elements,
        window.devicePixelRatio,
      );
    }
  };

  const [latestShareableLink, setLatestShareableLink] = useState<string | null>(
    null,
  );

  const onExportToBackend = async (
    exportedElements: readonly NonDeletedExcalidrawElement[],
    appState: Partial<AppState>,
    files: BinaryFiles,
  ) => {
    if (exportedElements.length === 0) {
      throw new Error(t("alerts.cannotExportEmptyCanvas"));
    }
    try {
      const { url, errorMessage } = await exportToBackend(
        exportedElements,
        {
          ...appState,
          viewBackgroundColor: appState.exportBackground
            ? appState.viewBackgroundColor
            : getDefaultAppState().viewBackgroundColor,
        },
        files,
      );

      if (errorMessage) {
        throw new Error(errorMessage);
      }

      if (url) {
        setLatestShareableLink(url);
      }
    } catch (error: any) {
      if (error.name !== "AbortError") {
        const { width, height } = appState;
        console.error(error, {
          width,
          height,
          devicePixelRatio: window.devicePixelRatio,
        });
        throw new Error(error.message);
      }
    }
  };

  const renderCustomStats = (
    elements: readonly NonDeletedExcalidrawElement[],
    appState: UIAppState,
  ) => {
    return (
      <CustomStats
        setToast={(message) => excalidrawAPI!.setToast({ message })}
        appState={appState}
        elements={elements}
      />
    );
  };

  const isOffline = useAtomValue(isOfflineAtom);
  const isCollabAvailable =
    !isCollabDisabled && (!isOffline || isCollaborating);

  useEffect(() => {
    if (!isCollabAvailable) {
      setShareDialogState({ isOpen: false });
    }
  }, [isCollabAvailable, setShareDialogState]);

  const localStorageQuotaExceeded = useAtomValue(localStorageQuotaExceededAtom);

  const onCollabDialogOpen = useCallback(
    () => setShareDialogState({ isOpen: true, type: "collaborationOnly" }),
    [setShareDialogState],
  );

  // ---------------------------------------------------------------------------
  // onExport — intercepts file save to wait for pending image loads
  // ---------------------------------------------------------------------------
  const onExport: Required<ExcalidrawProps>["onExport"] = useCallback(
    async function* () {
      let snapshot = FileStatusStore.getSnapshot();
      const { pending, total } = FileStatusStore.getPendingCount(
        snapshot.value,
      );
      if (pending === 0) {
        return;
      }

      // Yield initial progress
      yield {
        type: "progress",
        progress: (total - pending) / total,
        message: `Loading images (${total - pending}/${total})...`,
      };

      // Wait for all pending images to finish
      while (true) {
        snapshot = await FileStatusStore.pull(snapshot.version);
        const { pending: nowPending, total: nowTotal } =
          FileStatusStore.getPendingCount(snapshot.value);

        yield {
          type: "progress",
          progress: (nowTotal - nowPending) / nowTotal,
          message: `Loading images (${nowTotal - nowPending}/${nowTotal})...`,
        };

        if (nowPending === 0) {
          await new Promise((r) => setTimeout(r, 500));
          yield {
            type: "progress",
            message: `Preparing export...`,
          };
          return;
        }
      }
    },
    [],
  );

  // const onExport = () => {
  //   return new Promise((r) => setTimeout(r, 2500));
  //   // console.log("onExport");
  // };

  // browsers generally prevent infinite self-embedding, there are
  // cases where it still happens, and while we disallow self-embedding
  // by not whitelisting our own origin, this serves as an additional guard
  if (isSelfEmbedding) {
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          height: "100%",
        }}
      >
        <h1>I'm not a pretzel!</h1>
      </div>
    );
  }



  return (
    <div
      style={{ height: "100%" }}
      className={clsx("excalidraw-app", "oneboard-app", {
        "is-collaborating": isCollaborating,
      })}
    >
      <Excalidraw
        fontProviders={fontProviders}
        viewportStatusFrame={viewportStatusFrame}
        userToFollow={userToFollow}
        onChange={onChange}
        onExport={onExport}
        initialData={initialStatePromiseRef.current.promise}
        isCollaborating={isCollaborating}
        onPointerUpdate={collabAPI?.onPointerUpdate}
        UIOptions={{
          canvasActions: {
            toggleTheme: true,
            export: {
              onExportToBackend,

            },
          },
        }}
        langCode={langCode}
        renderCustomStats={renderCustomStats}
        detectScroll={false}
        handleKeyboardGlobally={true}
        autoFocus={true}
        theme={editorTheme}
        onThemeChange={setAppTheme}
        onLinkOpen={(element, event) => {
          if (element.link && isElementLink(element.link)) {
            event.preventDefault();
            excalidrawAPI?.setViewport({
              target: element.link,
              fit: "scale-down",
              animation: true,
            });
          }
        }}
      >
        <AppMainMenu
          onCollabDialogOpen={onCollabDialogOpen}
          isCollaborating={isCollaborating}
          isCollabEnabled={isCollabAvailable}
          theme={appTheme}
          refresh={() => forceRefresh((prev) => !prev)}
          onOpenBoards={async () => {
            try {
              await saveActiveBoard();
              await refreshProjects();
              setIsBoardManagerOpen(true);
            } catch (error: any) {
              setErrorMessage(error?.message || "Could not open your boards.");
            }
          }}
          projectCount={projects.length}
          autosaveFolderName={autosaveFolderName}
          onChooseAutosaveFolder={async () => {
            try {
              const selectedFolder = await chooseOneBoardAutosaveFolder();
              setAutosaveFolderName(selectedFolder);
              await saveActiveBoard();
              const savedBoards = await listOneBoardProjects();
              await Promise.all(
                savedBoards.map((board) =>
                  saveOneBoardProjectToAutosaveFolder(board.id),
                ),
              );
              setErrorMessage("Autosave folder selected. Every board now has its own .oneboard file in that folder.");
            } catch (error: any) {
              setErrorMessage(error?.message || "Could not select or write to the autosave folder.");
            }
          }}
        />
        <AppWelcomeScreen
          onCollabDialogOpen={onCollabDialogOpen}
          isCollabEnabled={isCollabAvailable}
        />
        <OverwriteConfirmDialog>
          <OverwriteConfirmDialog.Actions.ExportToImage />
          <OverwriteConfirmDialog.Actions.SaveToDisk />
        </OverwriteConfirmDialog>
        <AppFooter onChange={() => excalidrawAPI?.refresh()} />
        {excalidrawAPI && <AIComponents excalidrawAPI={excalidrawAPI} />}

        <TTDDialogTrigger />
        {isCollaborating && isOffline && (
          <div className="alertalert--warning">
            {t("alerts.collabOfflineWarning")}
          </div>
        )}
        {localStorageQuotaExceeded && (
          <div className="alert alert--danger">
            {t("alerts.localStorageQuotaExceeded")}
          </div>
        )}
        {latestShareableLink && (
          <ShareableLinkDialog
            link={latestShareableLink}
            onCloseRequest={() => setLatestShareableLink(null)}
            setErrorMessage={setErrorMessage}
          />
        )}
        {excalidrawAPI && !isCollabDisabled && (
          <Collab excalidrawAPI={excalidrawAPI} />
        )}

        <ShareDialog
          collabAPI={collabAPI}
          onExportToBackend={async () => {
            if (excalidrawAPI) {
              try {
                await onExportToBackend(
                  excalidrawAPI.getSceneElements(),
                  excalidrawAPI.getAppState(),
                  excalidrawAPI.getFiles(),
                );
              } catch (error: any) {
                setErrorMessage(error.message);
              }
            }
          }}
        />

        <AppSidebar />

        {errorMessage && (
          <ErrorDialog onClose={() => setErrorMessage("")}>
            {errorMessage}
          </ErrorDialog>
        )}

        <CommandPalette
          customCommandPaletteItems={[
            {
              label: t("labels.liveCollaboration"),
              category: DEFAULT_CATEGORIES.app,
              predicate: isCollabAvailable,
              keywords: [
                "team",
                "multiplayer",
                "share",
                "public",
                "session",
                "invite",
              ],
              icon: usersIcon,
              perform: () => {
                setShareDialogState({
                  isOpen: true,
                  type: "collaborationOnly",
                });
              },
            },
            {
              label: t("roomDialog.button_stopSession"),
              category: DEFAULT_CATEGORIES.app,
              predicate: () => !!collabAPI?.isCollaborating(),
              keywords: [
                "stop",
                "session",
                "end",
                "leave",
                "close",
                "exit",
                "collaboration",
              ],
              perform: () => {
                if (collabAPI) {
                  collabAPI.stopCollaboration();
                  if (!collabAPI.isCollaborating()) {
                    setShareDialogState({ isOpen: false });
                  }
                }
              },
            },
            {
              label: t("labels.share"),
              category: DEFAULT_CATEGORIES.app,
              predicate: isCollabAvailable,
              icon: share,
              keywords: [
                "link",
                "shareable",
                "readonly",
                "export",
                "publish",
                "snapshot",
                "url",
                "collaborate",
                "invite",
              ],
              perform: async () => {
                setShareDialogState({ isOpen: true, type: "share" });
              },
            },
            {
              label: "OneBoard on GitHub",
              icon: GithubIcon,
              category: DEFAULT_CATEGORIES.links,
              predicate: true,
              keywords: [
                "source",
                "code",
                "issues",
                "bugs",
                "requests",
                "report",
                "features",
                "community",
              ],
              perform: () => {
                window.open(
                  "https://github.com/prathamparmar96/excalidraw",
                  "_blank",
                  "noopener noreferrer",
                );
              },
            },
            {
              label: t("labels.installPWA"),
              category: DEFAULT_CATEGORIES.app,
              predicate: () => !!pwaEvent,
              perform: () => {
                if (pwaEvent) {
                  pwaEvent.prompt();
                  pwaEvent.userChoice.then(() => {
                    // event cannot be reused, but we'll hopefully
                    // grab new one as the event should be fired again
                    pwaEvent = null;
                  });
                }
              },
            },
          ]}
        />
        {isVisualDebuggerEnabled() && excalidrawAPI && (
          <DebugCanvas
            appState={excalidrawAPI.getAppState()}
            scale={window.devicePixelRatio}
            ref={debugCanvasRef}
          />
        )}
      </Excalidraw>
      <BoardManager
        open={isBoardManagerOpen}
        projects={projects}
        activeProjectId={activeProjectId}
        isDark={editorTheme === "dark"}
        onClose={() => setIsBoardManagerOpen(false)}
        onCreate={handleCreateBoard}
        onOpen={handleOpenBoard}
        onRename={handleRenameBoard}
        onDuplicate={handleDuplicateBoard}
        onDelete={handleDeleteBoard}
        onExport={handleExportBoard}
        onImport={handleImportBoard}
      />
    </div>
  );
};

const ExcalidrawApp = () => {
  const isCloudExportWindow =
    window.location.pathname === APP_ROUTES.excalidrawPlusExport;
  if (isCloudExportWindow) {
    return <ExcalidrawPlusIframeExport />;
  }

  return (
    <TopErrorBoundary>
      <Provider store={appJotaiStore}>
        <ExcalidrawAPIProvider>
          <ExcalidrawWrapper />
        </ExcalidrawAPIProvider>
      </Provider>
    </TopErrorBoundary>
  );
};

export default ExcalidrawApp;
