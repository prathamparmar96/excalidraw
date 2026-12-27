import { eyeIcon, LibraryIcon } from "@excalidraw/excalidraw/components/icons";
import { useExcalidrawSetAppState } from "@excalidraw/excalidraw/components/App.context";
import { MainMenu } from "@excalidraw/excalidraw/index";
import React from "react";

import { DEFAULT_SIDEBAR, LIBRARY_SIDEBAR_TAB, isDevEnv } from "@excalidraw/common";

import type { Theme } from "@excalidraw/element/types";

import { LanguageList } from "../app-language/LanguageList";
import { saveDebugState } from "./DebugCanvas";

const LibraryMenuItem = () => {
  const setAppState = useExcalidrawSetAppState();
  return (
    <MainMenu.Item
      icon={LibraryIcon}
      onSelect={() =>
        setAppState({
          openSidebar: {
            name: DEFAULT_SIDEBAR.name,
            tab: LIBRARY_SIDEBAR_TAB,
          },
        })
      }
    >
      Library
    </MainMenu.Item>
  );
};

export const AppMainMenu: React.FC<{
  onCollabDialogOpen: () => any;
  isCollaborating: boolean;
  isCollabEnabled: boolean;
  theme: Theme | "system";
  refresh: () => void;
  onChooseAutosaveFolder: () => void;
  onOpenBoards: () => void;
  projectCount: number;
  autosaveFolderName: string | null;
}> = React.memo((props) => {
  return (
    <MainMenu>
      <MainMenu.DefaultItems.LoadScene />
      <MainMenu.DefaultItems.SaveToActiveFile />
      <MainMenu.DefaultItems.Export />
      <MainMenu.DefaultItems.SaveAsImage />
      <MainMenu.Item
        onSelect={props.onOpenBoards}
        disabled={props.isCollaborating}
        data-testid="oneboard-open-boards"
      >
        Boards &amp; Projects ({props.projectCount})
      </MainMenu.Item>
      <LibraryMenuItem />
      <MainMenu.Separator />
      <MainMenu.Item onSelect={props.onChooseAutosaveFolder}>
        {props.autosaveFolderName
          ? `Autosave folder: ${props.autosaveFolderName}`
          : "Choose autosave folder…"}
      </MainMenu.Item>
      {props.isCollabEnabled && (
        <MainMenu.DefaultItems.LiveCollaborationTrigger
          isCollaborating={props.isCollaborating}
          onSelect={() => props.onCollabDialogOpen()}
        />
      )}
      <MainMenu.DefaultItems.CommandPalette className="highlighted" />
      <MainMenu.DefaultItems.SearchMenu />
      <MainMenu.DefaultItems.Help />
      <MainMenu.DefaultItems.ClearCanvas />
      <MainMenu.Separator />
      {isDevEnv() && (
        <MainMenu.Item
          icon={eyeIcon}
          onSelect={() => {
            if (window.visualDebug) {
              delete window.visualDebug;
              saveDebugState({ enabled: false });
            } else {
              window.visualDebug = { data: [] };
              saveDebugState({ enabled: true });
            }
            props?.refresh();
          }}
        >
          Visual Debug
        </MainMenu.Item>
      )}
      <MainMenu.Separator />
      <MainMenu.DefaultItems.Preferences />
      <MainMenu.DefaultItems.ToggleTheme allowSystemTheme theme={props.theme} />
      <MainMenu.ItemCustom>
        <LanguageList style={{ width: "100%" }} />
      </MainMenu.ItemCustom>
      <MainMenu.DefaultItems.ChangeCanvasBackground />
    </MainMenu>
  );
});
