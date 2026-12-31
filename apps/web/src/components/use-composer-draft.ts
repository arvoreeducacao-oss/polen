import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  canThink,
  effortOfLevel,
  isAuto,
  levelOfEffort,
  levelsFor,
  type MessageOrigin,
  type ThinkingLevel,
} from "@polen/shared";
import { api } from "../lib/api.ts";
import { useComputerState } from "../lib/computer.ts";
import { holdPage, useHeldPage } from "../lib/held-page.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useModels } from "../lib/queries.ts";
import { appendDictation } from "../screens/work/voice/dictation.ts";
import { attachmentRefusal, refusalText, uploadFailureText } from "./attachment-refusals.tsx";
import type { PickerValue } from "./model-picker.tsx";
import { useDismiss, usePresence } from "./presence.ts";
import { skillOptionId, useSkillChoices } from "./skill-menu.tsx";
import {
  filterSkillChoices,
  insertSkill,
  removeSlash,
  slashAt,
  type SkillChoice,
  type SlashMatch,
} from "./skill-slash.ts";

export type ComposerAttachment = { id: string; name: string; mime: string; size: number };
export type ComposerTools = { webSearch: boolean; research: boolean };

export type ComposerOpening = { id: number; dictate: boolean };

export type ComposerShared = { id: number; text: string; files: File[] };

export type ComposerSubmit = {
  text: string;
  origin: MessageOrigin;
  attachments: ComposerAttachment[];
  tools: ComposerTools;
};

export type ComposerDraftInput = {
  picker: PickerValue;
  onPickerChange: (value: PickerValue) => void;
  onSubmit: (submit: ComposerSubmit) => Promise<void> | void;
  running?: boolean;
  queuesWhileRunning?: boolean;
  initialText?: string;
  insert?: { id: number; text: string } | null;
  opening?: ComposerOpening | null;
  shared?: ComposerShared | null;
  ready?: boolean;
  returnBreaksLine?: boolean;
};

const maxComposerHeight = 260;

export function withInserted(current: string, text: string, previous: string | null): string {
  return !current.trim() || current === previous ? text : `${current.trimEnd()}\n\n${text}`;
}

export function useComposerDraft({
  picker,
  onPickerChange,
  onSubmit,
  running = false,
  queuesWhileRunning = false,
  initialText,
  insert = null,
  opening = null,
  shared = null,
  ready,
  returnBreaksLine = false,
}: ComposerDraftInput) {
  const { t } = useI18n();
  const [text, setText] = useState(initialText ?? "");
  const [dictated, setDictated] = useState(false);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [uploading, setUploading] = useState(0);
  const [refused, setRefused] = useState<string[]>([]);
  const [tools, setTools] = useState<ComposerTools>({ webSearch: false, research: false });
  const models = useModels();
  const pickedModel =
    picker.model && !isAuto(picker.model)
      ? models.data?.models.find(
          (option) => option.connectionId === picker.model?.connectionId && option.modelId === picker.model?.modelId,
        )
      : undefined;
  const thinkingShown = !pickedModel || canThink(pickedModel);
  const levels = levelsFor(pickedModel);
  const level = levelOfEffort(picker.effort);
  const shownLevel: ThinkingLevel | null = level && levels.includes(level) ? level : null;
  const pickLevel = (next: ThinkingLevel | null) =>
    onPickerChange({ ...picker, effort: next ? effortOfLevel(next) : null });
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(() => new Set());
  const area = useRef<HTMLTextAreaElement>(null);
  const composerRoot = useRef<HTMLDivElement>(null);
  const skillListId = useId();
  const [slash, setSlash] = useState<SlashMatch | null>(null);
  const [skillMenuClosed, setSkillMenuClosed] = useState(false);
  const [activeSkill, setActiveSkill] = useState(0);
  const [skillNote, setSkillNote] = useState<string | null>(null);
  const skillMenuOpen = slash !== null && !skillMenuClosed;
  const skillMenu = useSkillChoices(slash !== null);
  const visibleSkills = useMemo(
    () => (slash ? filterSkillChoices(skillMenu.choices, slash.query) : []),
    [slash, skillMenu.choices],
  );
  const skillPresence = usePresence(skillMenuOpen);
  const closeSkillMenu = useCallback(() => setSkillMenuClosed(true), []);
  useDismiss(skillMenuOpen, composerRoot, closeSkillMenu);
  const activeSkillIndex = Math.min(activeSkill, Math.max(visibleSkills.length - 1, 0));
  const skillListShown = skillMenuOpen && skillMenu.state === "ready" && visibleSkills.length > 0;

  useEffect(() => {
    if (!skillListShown) return;
    document.getElementById(skillOptionId(skillListId, activeSkillIndex))?.scrollIntoView({ block: "nearest" });
  }, [skillListShown, skillListId, activeSkillIndex]);

  const followSlash = (value: string, caret: number) => {
    const next = slashAt(value, caret);
    if (next?.start !== slash?.start) setSkillMenuClosed(false);
    if (next?.query !== slash?.query) setActiveSkill(0);
    if (next) setSkillNote(null);
    setSlash(next);
  };

  const pickSkill = (choice: SkillChoice) => {
    if (!slash) return;
    const next = choice.alwaysOn ? removeSlash(text, slash) : insertSkill(text, slash, choice.name);
    setText(next.text);
    setSlash(null);
    setSkillNote(choice.alwaysOn ? t("composer.skills.alreadyOn", { name: choice.name }) : null);
    requestAnimationFrame(() => {
      const field = area.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(next.caret, next.caret);
    });
  };

  const inserted = useRef<{ id: number; text: string } | null>(null);
  useEffect(() => {
    const previous = inserted.current;
    if (!insert || insert.id === previous?.id) return;
    inserted.current = insert;
    setText((current) => withInserted(current, insert.text, previous?.text ?? null));
    requestAnimationFrame(() => {
      const field = area.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    });
  }, [insert]);

  const focusField = useCallback(() => area.current?.focus(), []);
  const typing = opening && !opening.dictate ? opening.id : null;
  useEffect(() => {
    if (typing !== null) focusField();
  }, [typing, focusField]);

  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    const previous = element.style.height;
    element.style.transition = "none";
    element.style.height = "auto";
    const next = `${Math.min(element.scrollHeight, maxComposerHeight)}px`;
    element.style.height = previous;
    element.getBoundingClientRect();
    element.style.transition = "";
    element.style.height = next;
  }, [text]);

  const removeAttachment = (id: string) => {
    setLeaving((current) => new Set(current).add(id));
  };

  const dropLeft = (id: string) => {
    setAttachments((current) => current.filter((item) => item.id !== id));
    setLeaving((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  };

  const computer = useComputerState();
  const waitingComputer = computer !== "ready";
  const [queued, setQueued] = useState(false);
  const hasContent = text.trim().length > 0 || attachments.length > 0;
  useHeldPage(hasContent || uploading > 0);
  const blockedByRun = running && !queuesWhileRunning;
  const canSend =
    !blockedByRun && !waitingComputer && uploading === 0 && (ready ?? Boolean(picker.model)) && hasContent;
  const canQueue = !blockedByRun && computer === "starting" && uploading === 0 && hasContent;
  const sendsWhenReady = queued && hasContent && computer !== "unavailable";
  const mode = blockedByRun || sendsWhenReady ? "stop" : hasContent ? "send" : running ? "stop" : "voice";

  const submit = async () => {
    if (!canSend) {
      if (canQueue) setQueued(true);
      return;
    }
    setQueued(false);
    const payload: ComposerSubmit = { text, origin: dictated ? "dictated" : "typed", attachments, tools };
    setText("");
    setDictated(false);
    setSlash(null);
    setSkillNote(null);
    setAttachments([]);
    setLeaving(new Set());
    const release = holdPage();
    try {
      await onSubmit(payload);
    } catch {
      setText((current) => current || payload.text);
      setAttachments((current) => (current.length ? current : payload.attachments));
    } finally {
      release();
    }
  };

  useEffect(() => {
    if (sendsWhenReady && canSend) void submit();
  });

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (skillMenuOpen && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setSkillMenuClosed(true);
      return;
    }
    if (skillListShown && !event.nativeEvent.isComposing) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActiveSkill((activeSkillIndex + step + visibleSkills.length) % visibleSkills.length);
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
        event.preventDefault();
        const choice = visibleSkills[activeSkillIndex];
        if (choice) pickSkill(choice);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey && !returnBreaksLine && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  const addFiles = async (files: FileList | File[]) => {
    setRefused([]);
    for (const file of Array.from(files)) {
      const refusal = await attachmentRefusal(file);
      if (refusal) {
        setRefused((current) => [...current, refusalText(t, file, refusal)]);
        continue;
      }
      setUploading((count) => count + 1);
      try {
        const result = await api.upload(file);
        setAttachments((current) => [...current, result.file]);
      } catch (error) {
        setRefused((current) => [...current, uploadFailureText(t, file, error)]);
      } finally {
        setUploading((count) => count - 1);
      }
    }
  };

  const takeShared = useEffectEvent((content: ComposerShared) => {
    if (content.text) setText((current) => withInserted(current, content.text, null));
    if (content.files.length) void addFiles(content.files);
    focusField();
  });
  const taken = useRef<number | null>(null);
  useEffect(() => {
    if (!shared || shared.id === taken.current) return;
    taken.current = shared.id;
    takeShared(shared);
  }, [shared]);

  const takeDictation = (spoken: string) => {
    setSlash(null);
    if (!text.trim()) setDictated(true);
    setText((current) => appendDictation(current, spoken));
  };

  const changeText = (value: string, caret: number) => {
    setText(value);
    if (!value.trim()) setDictated(false);
    followSlash(value, caret);
  };

  return {
    text,
    setText,
    changeText,
    followSlash,
    onKeyDown,
    area,
    focusField,
    takeDictation,
    composerRoot,
    attachments,
    uploading,
    leaving,
    removeAttachment,
    dropLeft,
    addFiles,
    refused,
    setRefused,
    tools,
    setTools,
    thinkingShown,
    levels,
    shownLevel,
    pickLevel,
    skillListId,
    slash,
    skillMenu,
    visibleSkills,
    skillPresence,
    activeSkillIndex,
    setActiveSkill,
    skillListShown,
    skillNote,
    setSkillNote,
    pickSkill,
    waitingComputer,
    setQueued,
    canSend,
    canQueue,
    sendsWhenReady,
    mode,
    submit,
  };
}

export type ComposerDraft = ReturnType<typeof useComposerDraft>;
