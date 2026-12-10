import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react";
import { CalendarClockIcon } from "lucide-react";
import { useState } from "react";

import {
  PULL_REQUEST_STATE_PRESENTATION,
  PullRequestGlyph,
} from "../components/pullRequest/pullRequestIcons";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "../lib/utils";
import { isGoogleOwnedByCurrentAccount } from "../sidebarThreadAffiliation";
import { useProjects } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useUiStateStore } from "../uiStateStore";
import { usePullRequestResolutionState as usePullRequestResolution } from "../state/sourceControlActions";
import { CollaborationAvatar } from "./CollaborationAvatar";
import { useGoogleTeam } from "./googleTeam";
import { TeammatesOnline } from "./TeammatesOnline";

export function useCollaborationSidebarThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  projects: ReadonlyArray<EnvironmentProject>,
) {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const team = useGoogleTeam(environmentId);
  const overrides = useUiStateStore((state) => state.threadAffiliationOverrideByThreadKey);
  const [filter, setFilter] = useState<"all" | "mine" | "other">("all");
  const filtered =
    filter === "all"
      ? threads
      : threads.filter((thread) => {
          const override =
            overrides[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))];
          const project = projects.find(
            (entry) =>
              entry.environmentId === thread.environmentId && entry.id === thread.projectId,
          );
          const mine =
            override !== undefined
              ? override === "mine"
              : isGoogleOwnedByCurrentAccount({
                  createdBy: thread.collaborationCreatedBy,
                  fallbackCreatedBy: project?.createdBy,
                  environmentId: thread.environmentId,
                  primaryEnvironmentId: environmentId,
                  currentGoogleSubject: team.current?.subject ?? null,
                });
          return filter === "mine" ? mine : !mine;
        });
  const controls = (
    <>
      <TeammatesOnline />
      <div className="flex gap-1 px-3 py-1" aria-label={gt`Thread ownership`}>
        {(
          [
            ["all", gt({ context: "sidebar filter, threads of everyone" })`All`],
            ["mine", gt({ context: "sidebar filter, threads I own" })`Mine`],
            ["other", gt({ context: "sidebar filter, threads other people own" })`Others`],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            className={cn(
              "rounded px-2 py-1 text-xs",
              filter === value
                ? "bg-sidebar-row-selected text-sidebar-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>
    </>
  );
  return { threads: filtered, controls };
}

export function CollaborationThreadOwner({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const setAffiliation = useUiStateStore((state) => state.setThreadAffiliation);
  const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const override = useUiStateStore((state) => state.threadAffiliationOverrideByThreadKey[key]);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="inline-flex shrink-0 align-middle"
            aria-label={gt`Thread owner and grouping`}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
          />
        }
      >
        {thread.collaborationCreatedBy ? (
          <CollaborationAvatar user={thread.collaborationCreatedBy} size="xs" />
        ) : (
          <span className="text-3xs text-muted-foreground">
            {override === "other"
              ? gt({ context: "thread owned by the team, not by me" })`Team`
              : "·"}
          </span>
        )}
      </PopoverTrigger>
      <PopoverPopup className="w-48" onClick={(event) => event.stopPropagation()}>
        <p className="mb-1 truncate text-xs text-muted-foreground">
          {thread.collaborationCreatedBy?.displayName ?? gt`Legacy thread`}
        </p>
        {(
          [
            ["mine", gt`Show in Mine`],
            ["other", gt`Show in Others`],
            [null, gt`Use original ownership`],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className="block w-full rounded px-2 py-1 text-left text-xs hover:bg-accent"
            onClick={() => {
              setAffiliation(key, value);
              setOpen(false);
            }}
          >
            {label}
          </button>
        ))}
      </PopoverPopup>
    </Popover>
  );
}

export function ReviewThreadBadge({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const projects = useProjects();
  const project = projects.find(
    (entry) => entry.environmentId === thread.environmentId && entry.id === thread.projectId,
  );
  const result = usePullRequestResolution({
    environmentId: thread.environmentId,
    cwd: thread.worktreePath ?? project?.workspaceRoot ?? null,
    reference: thread.reviewPullRequestNumber ? `#${thread.reviewPullRequestNumber}` : null,
  });
  const pr = result.data?.pullRequest;
  const presentation = pr ? PULL_REQUEST_STATE_PRESENTATION[pr.state] : null;
  const Icon = presentation?.Icon ?? PullRequestGlyph.pullRequest;
  const label = `PR review${thread.reviewPullRequestNumber ? ` #${thread.reviewPullRequestNumber}` : ""}${pr ? ` · ${pr.state}` : ""}`;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex shrink-0" aria-label={label} />}>
        <Icon className={cn("size-3.5", presentation?.toneClassName ?? "text-muted-foreground")} />
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

const SCHEDULED_THREAD_LABEL = "Started by a scheduled task";

export function ScheduledThreadBadge({ thread }: { readonly thread: EnvironmentThreadShell }) {
  if (!thread.scheduledTaskId) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span className="inline-flex shrink-0" aria-label={SCHEDULED_THREAD_LABEL} />}
      >
        <CalendarClockIcon className="size-3.5 text-muted-foreground" />
      </TooltipTrigger>
      <TooltipPopup>{SCHEDULED_THREAD_LABEL}</TooltipPopup>
    </Tooltip>
  );
}
