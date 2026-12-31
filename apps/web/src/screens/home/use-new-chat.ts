import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { ModelSelection } from "@polen/shared";
import type { ComposerSubmit } from "../../components/composer.tsx";
import { defaultSelection, type PickerValue } from "../../components/model-picker.tsx";
import { ApiError, api } from "../../lib/api.ts";
import { useComputerState } from "../../lib/computer.ts";
import { rememberSentMessages } from "../../lib/conversation-stream.ts";
import { keys, useModels, useNewChatModel } from "../../lib/queries.ts";
import { draftOf } from "../../phone/draft.ts";
import { codeApi, codeKeys } from "../code/api.ts";
import { placeOfFolder, useFolderWork, type FolderChoice } from "../code/folder-attach.tsx";
import { useCompanyMe } from "../company/queries.ts";
import { chosenChatModel } from "../personalize/ai/chat-model.ts";
import { useAiJobs } from "../personalize/api.ts";
import { projectKeys } from "../work/projects/api.ts";
import { useComposeLink } from "./compose-link.ts";

export function useNewChat({
  projectId = null,
  projectModel = null,
  replacesPage = false,
}: { projectId?: string | null; projectModel?: ModelSelection | null; replacesPage?: boolean } = {}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const models = useModels();
  const [picker, setPicker] = useState<PickerValue>({ model: null, effort: null, compareWith: null });
  const [incognitoChosen, setIncognito] = useState(false);
  const company = useCompanyMe();
  const incognitoAllowed = company.data?.policies.privacy.incognito !== false;
  const incognito = incognitoAllowed && incognitoChosen;
  const work = useFolderWork();
  const { state } = useLocation();
  const [insert, setInsert] = useState<{ id: number; text: string } | null>(() => {
    const draft = draftOf(state);
    return draft === null ? null : { id: 1, text: draft };
  });
  const { opening, shared } = useComposeLink();
  const [codeError, setCodeError] = useState<string | null>(null);

  const jobs = useAiJobs();
  const start = useNewChatModel();
  const computer = useComputerState();

  useEffect(() => {
    if (!picker.model && models.data?.models.length && !jobs.isLoading && !start.isFetching) {
      const available = models.data.models;
      const ofProject = available.some(
        ({ connectionId, modelId }) => connectionId === projectModel?.connectionId && modelId === projectModel.modelId,
      );
      const selection = ofProject
        ? projectModel
        : (start.data?.selection ?? chosenChatModel(available, jobs.data) ?? defaultSelection(available));
      setPicker({ model: selection, effort: null, compareWith: null });
    }
  }, [models.data, jobs.data, jobs.isLoading, picker.model, projectModel, start.data, start.isFetching]);

  const moved =
    start.data?.replaced &&
    picker.model?.connectionId === start.data.selection?.connectionId &&
    picker.model?.modelId === start.data.selection?.modelId
      ? start.data.replaced
      : null;

  const submit = async (input: ComposerSubmit) => {
    if (!picker.model) return;
    const { conversation } = await api.createConversation({
      kind: "chat",
      model: picker.model,
      effort: picker.effort ?? undefined,
      incognito,
      ...(projectId && !incognito ? { projectId } : {}),
    });
    navigate(`/c/${conversation.id}`, { replace: replacesPage, state: { pendingText: input.text } });
    try {
      const sent = await api.send(conversation.id, {
        text: input.text,
        origin: input.origin,
        attachmentIds: input.attachments.map((attachment) => attachment.id),
        model: picker.model,
        effort: picker.effort,
        compareWith: picker.compareWith ?? undefined,
        tools: input.tools,
      });
      rememberSentMessages(client, conversation.id, sent);
    } catch (error) {
      navigate(`/c/${conversation.id}`, { replace: true, state: null });
      throw error;
    }
    void client.invalidateQueries({ queryKey: keys.conversations("recent") });
    if (projectId) void client.invalidateQueries({ queryKey: projectKeys.all });
  };

  const startInFolder = async (input: ComposerSubmit) => {
    if (!work.folder || !work.model) return;
    setCodeError(null);
    try {
      const result = await codeApi.createSession({
        folderPath: work.folder.path,
        ...placeOfFolder(work.folder),
        ...(work.folder.isGit && work.baseBranch ? { baseBranch: work.baseBranch } : {}),
        model: work.model,
        ...(work.engine ? { engine: work.engine } : {}),
        permissionMode: work.mode,
        planFirst: work.planFirst,
        text: input.text,
        attachmentIds: input.attachments.map((attachment) => attachment.id),
        ...(projectId ? { projectId } : {}),
      });
      void client.invalidateQueries({ queryKey: codeKeys.sessions });
      void client.invalidateQueries({ queryKey: keys.conversations("recent") });
      if (projectId) void client.invalidateQueries({ queryKey: projectKeys.all });
      navigate(`/c/${result.session.id}`, { replace: replacesPage });
    } catch (caught) {
      setCodeError(caught instanceof ApiError ? caught.code : "unknown");
      throw caught;
    }
  };

  return {
    withoutAi: models.data !== undefined && models.data.models.length === 0,
    loadingModels: models.isLoading && computer !== "starting",
    picker,
    setPicker,
    incognitoAllowed,
    incognito,
    toggleIncognito: () => {
      if (!incognito) work.clear();
      setIncognito(!incognito);
    },
    work,
    pickFolder: (folder: FolderChoice) => {
      setCodeError(null);
      work.pick(folder);
    },
    insert,
    insertText: (text: string) => setInsert((current) => ({ id: (current?.id ?? 0) + 1, text })),
    opening,
    shared,
    moved: work.folder ? null : moved,
    codeError,
    submit: work.folder ? startInFolder : submit,
  };
}

export type NewChat = ReturnType<typeof useNewChat>;
