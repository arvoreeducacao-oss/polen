import { CheckIcon, DotsThreeIcon, PlusIcon } from "@phosphor-icons/react";
import { PencilSimpleIcon, TrashIcon } from "../../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router";
import {
  agentThemeLink,
  type AgentSubject,
  type AgentTheme,
  type AgentThemeDraft,
  type AgentThemeProposal,
} from "@polen/shared";
import { MenuRow, PointerMenu, menuPointOf, type MenuPoint } from "../../../components/pointer-menu.tsx";
import { MessageTime } from "../../../components/message-view.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { usePhoneWidth } from "../../../lib/layout.tsx";
import { personalAgentApi, personalAgentKeys, useAgentMutation } from "./api.ts";
import { ThemeDialog, type ThemeFields } from "./theme-dialog.tsx";

type RemovedTheme = { id: string; name: string };

function removedThemeOf(state: unknown): RemovedTheme | null {
  if (!state || typeof state !== "object" || !("removedTheme" in state)) return null;
  const theme = state.removedTheme;
  if (!theme || typeof theme !== "object" || !("id" in theme) || !("name" in theme)) return null;
  return typeof theme.id === "string" && typeof theme.name === "string" ? { id: theme.id, name: theme.name } : null;
}

export function useThemeActions(theme: AgentTheme) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const phone = usePhoneWidth();
  const refresh = () => client.invalidateQueries({ queryKey: personalAgentKeys.all });
  const leave = async () => {
    navigate(phone ? "/agents/me/subjects" : "/agents", {
      replace: true,
      state: { removedTheme: { id: theme.id, name: theme.name } },
    });
    await refresh();
  };
  return {
    save: async (fields: ThemeFields) => {
      await personalAgentApi.updateTheme(theme.id, fields);
      await refresh();
    },
    leave,
    remove: async () => {
      await personalAgentApi.removeTheme(theme.id);
      await leave();
    },
  };
}

export function EditTheme({ theme, onClose }: { theme: AgentTheme; onClose: () => void }) {
  const { t } = useI18n();
  const actions = useThemeActions(theme);
  return (
    <ThemeDialog
      theme={theme}
      removeLabel={t("personalAgent.theme.remove")}
      onSave={async (fields) => {
        await actions.save(fields);
        onClose();
      }}
      onRemove={async () => {
        await actions.remove();
        onClose();
      }}
      onClose={onClose}
    />
  );
}

export const newThemeEmoji = "🗂️";

export function NewTheme() {
  const { t } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="pa-new" aria-haspopup="dialog" onClick={() => setOpen(true)} data-el="new-theme">
        <PlusIcon size={16} weight="bold" aria-hidden="true" />
        {t("personalAgent.theme.new")}
      </button>
      {open ? (
        <ThemeDialog
          theme={{ name: "", emoji: newThemeEmoji, instructions: "" }}
          title={t("personalAgent.theme.new")}
          onSave={async (fields) => {
            const theme = await personalAgentApi.createTheme({ ...fields, subjectIds: [] });
            await client.invalidateQueries({ queryKey: personalAgentKeys.all });
            setOpen(false);
            navigate(agentThemeLink(theme.id));
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

export function ThemeMore({ theme }: { theme: AgentTheme }) {
  const { t } = useI18n();
  const actions = useThemeActions(theme);
  const [point, setPoint] = useState<MenuPoint | null>(null);
  const [editing, setEditing] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        className="ib"
        aria-label={t("personalAgent.theme.more", { name: theme.name })}
        aria-haspopup="menu"
        onClick={(event) => {
          setFailed(false);
          setPoint(point ? null : menuPointOf(event));
        }}
        data-el="theme-more"
      >
        <DotsThreeIcon size={20} weight="bold" />
      </button>
      {point ? (
        <PointerMenu
          point={point}
          side="bottom"
          label={t("personalAgent.theme.more", { name: theme.name })}
          onClose={() => setPoint(null)}
        >
          <MenuRow
            Icon={PencilSimpleIcon}
            label={t("personalAgent.theme.edit")}
            onClick={() => {
              setPoint(null);
              setEditing(true);
            }}
          />
          <MenuRow
            Icon={TrashIcon}
            danger
            label={t("personalAgent.theme.remove")}
            onClick={() =>
              void actions
                .remove()
                .then(() => setPoint(null))
                .catch(() => setFailed(true))
            }
          />
          {failed ? (
            <p className="pointer-menu-error" role="alert">
              {t("personalAgent.theme.failed")}
            </p>
          ) : null}
        </PointerMenu>
      ) : null}
      {editing ? <EditTheme theme={theme} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

export function ThemeRemoved() {
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const restore = useAgentMutation(personalAgentApi.restoreTheme);
  const removed = removedThemeOf(location.state);
  if (!removed) return null;
  return (
    <div className="pa-theme-removed" role="status" data-el="theme-removed">
      <span>{t("personalAgent.theme.removed", { name: removed.name })}</span>
      <button
        type="button"
        className="pa-did-open"
        disabled={restore.isPending}
        onClick={() =>
          restore.mutate(removed.id, {
            onSuccess: () => navigate(location.pathname, { replace: true, state: null }),
          })
        }
      >
        {t("personalAgent.undo")}
      </button>
      {restore.isError ? (
        <span className="help err" role="alert">
          {t("personalAgent.theme.failed")}
        </span>
      ) : null}
    </div>
  );
}

export function useThemeProposal(proposal: AgentThemeProposal, subjects: AgentSubject[]) {
  const client = useQueryClient();
  const [themes, setThemes] = useState<AgentThemeDraft[]>(proposal.themes);
  const answer = useAgentMutation((accept: boolean) =>
    personalAgentApi.answerThemes(proposal.id, accept ? { answer: "accept", themes } : { answer: "decline" }),
  );
  const titles = new Map(subjects.map((subject) => [subject.id, subject.title]));
  return {
    themes,
    pending: answer.isPending,
    failed: answer.isError,
    subjectsOf: (theme: AgentThemeDraft) => theme.subjectIds.flatMap((id) => titles.get(id) || []).join(", "),
    decide: (accept: boolean) =>
      answer
        .mutateAsync(accept)
        .then((state) => {
          client.setQueryData(personalAgentKeys.state, state);
          return true;
        })
        .catch(() => false),
    change: (at: number, fields: ThemeFields) =>
      setThemes((current) => current.map((theme, index) => (index === at ? { ...theme, ...fields } : theme))),
    drop: (at: number) => setThemes((current) => current.filter((_, index) => index !== at)),
  };
}

export function ThemeProposalCard({ proposal, subjects }: { proposal: AgentThemeProposal; subjects: AgentSubject[] }) {
  const { t } = useI18n();
  const { themes, pending, failed, subjectsOf, decide, change, drop } = useThemeProposal(proposal, subjects);
  const [editing, setEditing] = useState<number | null>(null);
  const edited = editing === null ? null : themes[editing];
  return (
    <div className="pa-proposal-wrap">
      <div className="pa-card pa-proposal" role="group" aria-label={t("personalAgent.proposal.label")} data-el="themes">
        {themes.map((theme, index) => (
          <div key={`${proposal.id}-${index}`} className="pa-proposal-row">
            <span className="pa-emoji pa-proposal-emoji" aria-hidden="true">
              {theme.emoji}
            </span>
            <span className="pa-proposal-text">
              <span className="pa-proposal-name">{theme.name}</span>
              <span className="pa-proposal-subjects">{subjectsOf(theme) || t("personalAgent.theme.empty")}</span>
            </span>
            <button
              type="button"
              className="ib"
              aria-label={t("personalAgent.theme.editNamed", { name: theme.name })}
              disabled={pending}
              onClick={() => setEditing(index)}
            >
              <PencilSimpleIcon size={16} weight="bold" />
            </button>
          </div>
        ))}
        {failed ? (
          <p className="help err pa-proposal-error" role="alert">
            {t("personalAgent.theme.failed")}
          </p>
        ) : null}
        <div className="pa-proposal-foot">
          <button
            type="button"
            className="btn g"
            disabled={pending}
            onClick={() => void decide(false)}
            data-el="themes-decline"
          >
            {t("personalAgent.proposal.decline")}
          </button>
          <button
            type="button"
            className="btn p"
            disabled={pending || themes.length === 0}
            onClick={() => void decide(true)}
            data-el="themes-accept"
          >
            {t("personalAgent.proposal.accept")}
          </button>
        </div>
      </div>
      <div className="pa-meta-a">
        <MessageTime iso={proposal.createdAt} className="pa-msg-time" />
      </div>
      {edited && editing !== null ? (
        <ThemeDialog
          theme={edited}
          removeLabel={t("personalAgent.theme.remove")}
          onSave={async (fields) => {
            change(editing, fields);
            setEditing(null);
          }}
          onRemove={async () => {
            drop(editing);
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

export function ThemeSaved({ name, undone, onUndo }: { name: string; undone: boolean; onUndo: () => void }) {
  const { t } = useI18n();
  return (
    <div className="pa-did" data-el="theme-saved">
      <CheckIcon size={15} weight="bold" aria-hidden="true" />
      <b>{t("personalAgent.theme.saved", { name })}</b>
      {undone ? (
        <span className="pa-did-undone">{t("personalAgent.undoneMemory")}</span>
      ) : (
        <button type="button" className="pa-did-open" onClick={onUndo}>
          {t("personalAgent.undo")}
        </button>
      )}
    </div>
  );
}
