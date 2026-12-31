import { formatBytes } from "../../components/composer.tsx";
import { canGiveFile } from "../../lib/give-file.ts";
import type { EntryCategory } from "../../screens/files/my-files.ts";
import { FileTile } from "../drive/tiles.tsx";
import { GiveRow } from "../file/give-list.tsx";
import type { Giving } from "../file/use-giving.ts";

export function PlainFile({
  name,
  size,
  mediaType,
  category,
  original,
}: {
  name: string;
  size: number;
  mediaType: string;
  category: EntryCategory;
  original: Giving;
}) {
  const gives = canGiveFile(new File([""], name, { type: mediaType }));
  return (
    <div className="ph-plain-file">
      <FileTile file={{ category, local: null }} />
      <p className="ph-item-title">{name}</p>
      <p className="ph-item-line num">{formatBytes(size)}</p>
      {gives ? (
        <div className="ph-group">
          <GiveRow choice={original} onDone={() => undefined} />
        </div>
      ) : null}
    </div>
  );
}
