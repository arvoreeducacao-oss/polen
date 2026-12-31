import { Outlet, type RouteObject } from "react-router";
import { PhoneDriveScreen } from "../../phone/drive/drive-screen.tsx";
import { PhoneFolderScreen } from "../../phone/drive/folder-screen.tsx";
import { PhoneTrashScreen } from "../../phone/drive/trash-screen.tsx";
import { PhoneLocalFile } from "../../phone/item/local-screen.tsx";
import { usePhoneScreens } from "../../phone/phone-screens.ts";
import { DriveFolderScreen } from "../drive/drive-screens.tsx";
import { DriveTrashScreen } from "../drive/trash.tsx";
import { FilePage } from "./file-page.tsx";
import { FilesLayout } from "./files-layout.tsx";
import { FilesScreen } from "./files-screen.tsx";

function FilesArea() {
  return usePhoneScreens() ? <Outlet /> : <FilesLayout />;
}

function FilesRoute() {
  return usePhoneScreens() ? <PhoneDriveScreen /> : <FilesScreen />;
}

function FolderRoute() {
  return usePhoneScreens() ? <PhoneFolderScreen /> : <DriveFolderScreen />;
}

function TrashRoute() {
  return usePhoneScreens() ? <PhoneTrashScreen /> : <DriveTrashScreen />;
}

function FileRoute() {
  return usePhoneScreens() ? <PhoneLocalFile /> : <FilePage />;
}

export const filesRoutes: RouteObject[] = [
  {
    element: <FilesArea />,
    children: [
      { path: "files", element: <FilesRoute /> },
      { path: "drive/f/:folderId", element: <FolderRoute /> },
      { path: "drive/trash", element: <TrashRoute /> },
    ],
  },
  { path: "files/:fileId", element: <FileRoute /> },
];
