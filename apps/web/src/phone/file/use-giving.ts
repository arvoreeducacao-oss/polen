import { useState } from "react";
import { giveFile, needsNewTap } from "../../lib/give-file.ts";
import { feel } from "../touch.ts";

export type Giving = { id: string } & (
  { way: "file"; make: () => Promise<File> } | { way: "print"; print: () => Promise<void> }
);

type Making = { id: string; step: "making" | "ready" | "failed"; made: File | null };

export function useGiving(onGiven: () => void) {
  const [making, setMaking] = useState<Making | null>(null);
  const give = async (id: string, made: File) => {
    const given = await giveFile(made);
    if (given === "failed") {
      feel("wrong");
      setMaking({ id, step: "failed", made: null });
      return;
    }
    if (given === "dismissed") return setMaking(null);
    feel("done");
    onGiven();
  };
  const run = async (choice: Giving) => {
    const { id } = choice;
    if (making?.id === id && making.made) return give(id, making.made);
    setMaking({ id, step: "making", made: null });
    try {
      if (choice.way === "print") {
        await choice.print();
        return onGiven();
      }
      const made = await choice.make();
      if (needsNewTap(made)) return setMaking({ id, step: "ready", made });
      await give(id, made);
    } catch {
      feel("wrong");
      setMaking({ id, step: "failed", made: null });
    }
  };
  return { making, run };
}
