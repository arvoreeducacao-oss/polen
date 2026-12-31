import { Outlet, useLocation, useParams } from "react-router";
import { FilesTree } from "./files-tree.tsx";
import { treePlaceOf } from "./places.ts";
import { useShownPlace } from "./shown-place.ts";
import "./files.css";

export function FilesLayout() {
  const { pathname } = useLocation();
  const { folderId } = useParams();
  const shown = useShownPlace();
  return (
    <main className="main files-shell">
      <div className="files-split">
        <FilesTree place={treePlaceOf({ pathname, folderId, query: shown.query }, shown)} />
        <Outlet />
      </div>
    </main>
  );
}
