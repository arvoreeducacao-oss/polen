import { PlugsConnectedIcon, WaveformIcon } from "@phosphor-icons/react";
import { PictureIcon, ProjectsIcon, ResearchIcon, TemporaryIcon } from "../../components/icons.tsx";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { Composer } from "../../components/composer.tsx";
import { OfflineNotice } from "../../components/offline-notice.tsx";
import { EmptyState } from "../../components/states.tsx";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline, useOfflineCopiesAllowed } from "../../lib/offline.ts";
import { useNoAi } from "../connect/no-ai.tsx";
import { useSessionPlace } from "../code/capabilities.ts";
import { FolderPill, FolderPlusMenu, WhoWorksPicker } from "../code/folder-attach.tsx";
import { FolderDialog } from "../code/folder-dialog.tsx";
import { BringCard } from "./bring-card.tsx";
import { AgentHomeCard } from "../agents/personal/home-card.tsx";
import { HomeTemplates } from "./templates.tsx";
import { HomeComposerSkeleton, HomeHead } from "./home-skeleton.tsx";
import { useNewChat } from "./use-new-chat.ts";
import "./home.css";

export function HomeScreen() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const setup = useNoAi();
  const place = useSessionPlace();
  const [folderDialog, setFolderDialog] = useState(false);
  const offline = useOffline();
  const offlineCopies = useOfflineCopiesAllowed(offline);
  const {
    withoutAi,
    loadingModels,
    picker,
    setPicker,
    incognitoAllowed,
    incognito,
    toggleIncognito,
    work,
    pickFolder,
    insert,
    insertText,
    opening,
    shared,
    moved,
    codeError,
    submit,
  } = useNewChat();

  if (withoutAi) {
    return (
      <main className="main">
        {setup.removed ? (
          <EmptyState icon={<PlugsConnectedIcon size={26} />} title={t("welcome.removedTitle")}>
            <p className="sub2">{t("welcome.removedHelp")}</p>
            <Link className="btn p" to={setup.setupPath}>
              {t("noAi.signInAgain")}
            </Link>
          </EmptyState>
        ) : (
          <EmptyState icon={<PlugsConnectedIcon size={26} />} title={t("home.noAi")}>
            <Link className="btn p" to={setup.setupPath}>
              {t("home.connect")}
            </Link>
          </EmptyState>
        )}
      </main>
    );
  }

  const templates = incognito || offline || work.folder ? null : <HomeTemplates onPick={insertText} />;

  const incognitoButton = !incognitoAllowed ? null : (
    <button
      className={`ib${incognito ? " on" : ""}`}
      aria-label={t("home.incognito")}
      aria-pressed={incognito}
      title={t("home.incognito")}
      onClick={toggleIncognito}
      style={incognito ? { background: "var(--accent-soft)", color: "var(--accent-text)" } : undefined}
    >
      <TemporaryIcon size={18} weight={incognito ? "fill" : "regular"} />
    </button>
  );

  return (
    <main className="main home-main">
      <div className="top">
        <span className="sp" />
        {incognitoButton}
      </div>
      <div className="home-stage">
        <div className="col home-col">
          {offline ? (
            <OfflineNotice>{offlineCopies ? t("offline.banner") : t("offline.bannerBlocked")}</OfflineNotice>
          ) : null}
          {incognito ? <h1 className="home-greeting">{t("home.incognitoOn")}</h1> : <HomeHead />}
          {incognito ? (
            <p className="sub2" style={{ margin: "-10px 0 16px 4px" }}>
              {t("home.incognitoHelp")}
            </p>
          ) : null}
          {offline ? null : (
            <div className="home-composer">
              {loadingModels ? (
                <HomeComposerSkeleton />
              ) : (
                <>
                  <Composer
                    variant="home"
                    placeholder={t("composer.placeholderHome")}
                    picker={picker}
                    onPickerChange={setPicker}
                    onSubmit={submit}
                    autoFocus
                    insert={insert}
                    opening={opening}
                    shared={shared}
                    popSide="bottom"
                    plusMenu={
                      incognito
                        ? undefined
                        : (controls) => (
                            <FolderPlusMenu
                              controls={controls}
                              onPick={pickFolder}
                              onAddFolder={() => setFolderDialog(true)}
                            />
                          )
                    }
                    leading={
                      work.folder ? (
                        <FolderPill
                          folder={work.folder}
                          baseBranch={work.baseBranch}
                          onBranch={work.setBaseBranch}
                          onRemove={work.clear}
                          side="bottom"
                        />
                      ) : null
                    }
                    hideTools={Boolean(work.folder)}
                    pickerSlot={work.folder ? <WhoWorksPicker work={work} placement="down" /> : undefined}
                    ready={work.folder ? Boolean(work.model) : undefined}
                  />
                  <div className="home-tray">
                    <button type="button" className="home-pill" onClick={() => navigate("/research")}>
                      <ResearchIcon size={17} weight="bold" />
                      {t("home.research")}
                    </button>
                    <button type="button" className="home-pill" onClick={() => navigate("/image")}>
                      <PictureIcon size={17} weight="bold" />
                      {t("home.image")}
                    </button>
                    <button type="button" className="home-pill" onClick={() => navigate("/voice")}>
                      <WaveformIcon size={17} weight="bold" />
                      {t("home.talk")}
                    </button>
                    <button type="button" className="home-pill" onClick={() => navigate("/projects")}>
                      <ProjectsIcon size={17} weight="bold" />
                      {t("home.project")}
                    </button>
                  </div>
                  {incognito ? null : (
                    <div className="home-below">
                      <AgentHomeCard />
                      {templates}
                    </div>
                  )}
                  {incognito ? null : <BringCard />}
                </>
              )}
              {moved ? (
                <p className="home-model-moved faint" role="status">
                  {t(moved.reason === "limited" ? "home.modelMoved.limited" : "home.modelMoved.unavailable", {
                    model: moved.label,
                  })}
                </p>
              ) : null}
              {codeError ? (
                <div className="notice error" role="alert" style={{ marginTop: 10 }}>
                  <div className="nx">{t(`code.error.${codeError}` as MessageKey)}</div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
      {folderDialog ? (
        <FolderDialog
          cloud={place === "cloud"}
          onClose={() => setFolderDialog(false)}
          onAdded={(folder) => {
            work.pick(folder);
            setFolderDialog(false);
          }}
        />
      ) : null}
    </main>
  );
}
