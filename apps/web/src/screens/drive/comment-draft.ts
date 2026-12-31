import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from "react";
import {
  DriveCommentImageType,
  maxDriveCommentChars,
  maxDriveCommentImageBytes,
  maxDriveCommentImages,
  type DriveMe,
  type DriveMentionablePerson,
} from "@polen/shared";
import { useMentionable } from "./api.ts";
import { insertMention, mentionAt, mentionedIds, type MentionMatch, type PickedMention } from "./mentions.ts";

export const commentImageTypes: readonly string[] = DriveCommentImageType.options;

export type PickedImage = { file: File; url: string };

export function acceptedImages(files: readonly File[], already: number): { accepted: File[]; refused: boolean } {
  const fitting = files.filter(
    (file) => commentImageTypes.includes(file.type) && file.size <= maxDriveCommentImageBytes,
  );
  const accepted = fitting.slice(0, Math.max(0, maxDriveCommentImages - already));
  return { accepted, refused: accepted.length < files.length };
}

export type CommentDraftInput = {
  itemId: string;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  initialText?: string;
  initialMentions?: PickedMention[];
  attach?: boolean;
  returnBreaksLine?: boolean;
  onSend: (body: string, mentions: string[], images: File[]) => Promise<boolean>;
  onCancel?: () => void;
};

export function useCommentDraft({
  itemId,
  inputRef,
  initialText = "",
  initialMentions = [],
  attach = false,
  returnBreaksLine = false,
  onSend,
  onCancel,
}: CommentDraftInput) {
  const [images, setImages] = useState<PickedImage[]>([]);
  const [refused, setRefused] = useState(false);
  const imagesRef = useRef(images);
  imagesRef.current = images;
  useEffect(() => () => imagesRef.current.forEach((image) => URL.revokeObjectURL(image.url)), []);
  const addImages = (files: readonly File[]) => {
    const { accepted, refused: skipped } = acceptedImages(files, images.length);
    setRefused(skipped);
    if (accepted.length === 0) return;
    setImages((current) => [...current, ...accepted.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  };
  const removeImage = (index: number) => {
    setRefused(false);
    setImages((current) => {
      const gone = current[index];
      if (gone) URL.revokeObjectURL(gone.url);
      return current.filter((_, at) => at !== index);
    });
  };
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!attach) return;
    const pasted = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/"));
    if (pasted.length === 0) return;
    event.preventDefault();
    addImages(pasted);
  };
  const ownRef = useRef<HTMLTextAreaElement | null>(null);
  const field = inputRef ?? ownRef;
  const [text, setText] = useState(initialText);
  const [busy, setBusy] = useState(false);
  const [match, setMatch] = useState<MentionMatch | null>(null);
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<PickedMention[]>(initialMentions);
  const people = useMentionable(itemId, match?.query ?? null);
  const options: DriveMentionablePerson[] = match ? (people.data?.people ?? []) : [];
  const open = match !== null && people.data !== undefined;
  const follow = (value: string, caret: number) => {
    const next = mentionAt(value, caret);
    setMatch(next);
    if (next?.query !== match?.query) setActive(0);
  };
  const change = (value: string, caret: number) => {
    setText(value);
    follow(value, caret);
  };
  const append = (more: string) =>
    setText((current) =>
      `${current}${current && !/\s$/.test(current) ? " " : ""}${more}`.slice(0, maxDriveCommentChars),
    );
  const stopMention = () => setMatch(null);
  const pick = (person: DriveMe) => {
    const element = field.current;
    if (!element || !match) return;
    const name = person.name ?? person.email;
    const next = insertMention(text, element.selectionStart, match, name);
    setText(next.text);
    setPicked((current) => [...current.filter((item) => item.id !== person.id), { id: person.id, name }]);
    setMatch(null);
    requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(next.caret, next.caret);
    });
  };
  const empty = !text.trim() && images.length === 0;
  const send = async () => {
    const body = text.trim();
    if (empty || busy) return;
    setBusy(true);
    if (
      await onSend(
        body,
        mentionedIds(body, picked),
        images.map((image) => image.file),
      )
    ) {
      setText("");
      setPicked([]);
      setMatch(null);
      images.forEach((image) => URL.revokeObjectURL(image.url));
      setImages([]);
      setRefused(false);
    }
    setBusy(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open && options.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((current) => (current + step + options.length) % options.length);
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && !event.nativeEvent.isComposing) {
        event.preventDefault();
        const person = options[active];
        if (person) pick(person);
        return;
      }
    }
    if (event.key === "Escape" && match) {
      event.preventDefault();
      setMatch(null);
      return;
    }
    if (event.key === "Enter" && !returnBreaksLine && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
    if (event.key === "Escape" && onCancel) onCancel();
  };
  return {
    field,
    text,
    images,
    refused,
    busy,
    empty,
    full: images.length >= maxDriveCommentImages,
    open,
    options,
    active,
    change,
    follow,
    append,
    stopMention,
    pick,
    send,
    addImages,
    removeImage,
    onPaste,
    onKeyDown,
  };
}
