import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProvider } from "@t3tools/contracts/server";
import { ReviewLoopNote } from "@t3tools/contracts/threadPullRequest";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { createModelSelection, solModelVersion } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, Var, useGT } from "gt-react";
import { useId, useState } from "react";

import { useEnvironmentSettings } from "~/hooks/useSettings";
import {
  getAppModelOptionsForInstance,
  resolveAppModelSelectionForInstance,
} from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { readThreadShell, useThreadShell } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  defaultReviewLoopReviewer,
  findReviewLoopLink,
  type ReviewLoopPullRequest,
} from "./reviewLoop.logic";

const EMPTY_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const isReviewLoopNote = Schema.is(ReviewLoopNote);

/** A pick always wins over the default reviewer, which can change while the source thread streams. */
export function ReviewLoopDialog({
  threadRef,
  pullRequest,
  linked,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly pullRequest: Pick<ReviewLoopPullRequest, "repository" | "number" | "url"> & {
    readonly host: string;
  };
  readonly linked: boolean;
  readonly onClose: () => void;
}) {
  const { environmentId } = threadRef;
  const gt = useGT();
  const navigate = useNavigate();
  const thread = useThreadShell(threadRef);
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_PROVIDERS;
  const settings = useEnvironmentSettings(environmentId);
  const allEntries = providerInstanceEntriesFor(providers, settings, null);
  const instanceEntries = allEntries.filter(
    (entry) => entry.enabled && entry.isAvailable && entry.status === "ready",
  );
  const modelOptionsByInstance = new Map(
    instanceEntries.map((entry) => [
      entry.instanceId,
      getAppModelOptionsForInstance(settings, entry),
    ]),
  );
  const sourceSelection = thread?.modelSelection ?? null;
  const resolveDefaultReviewer = () => {
    if (sourceSelection === null) return null;
    const seed = defaultReviewLoopReviewer({
      source: sourceSelection,
      sourceDriver:
        allEntries.find((entry) => entry.instanceId === sourceSelection.instanceId)?.driverKind ??
        null,
      readyInstances: instanceEntries.map((entry) => ({
        instanceId: entry.instanceId,
        driverKind: entry.driverKind,
        models: modelOptionsByInstance.get(entry.instanceId) ?? [],
      })),
    });
    if (seed === null) return null;
    const model = resolveAppModelSelectionForInstance(
      seed.instanceId,
      settings,
      providers,
      seed.selection?.model ?? null,
    );
    return model === null
      ? seed.selection
      : createModelSelection(seed.instanceId, model, seed.selection?.options);
  };
  const defaultReviewer = resolveDefaultReviewer();
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  const reviewer = picked ?? defaultReviewer;
  const reviewerEntry =
    reviewer === null
      ? undefined
      : instanceEntries.find((entry) => entry.instanceId === reviewer.instanceId);
  const [note, setNote] = useState("");
  const trimmedNote = note.trim();
  const noteValid = trimmedNote === "" || isReviewLoopNote(trimmedNote);
  const [allowFive, setAllowFive] = useState(false);
  const [starting, setStarting] = useState(false);
  const noteId = useId();
  const reviewLoop = useOrchestrationCommand(threadEnvironment.reviewLoop, {
    reportFailure: false,
  });

  const openReviewThread = () => {
    const source = readThreadShell(threadRef);
    const loop =
      source === null
        ? undefined
        : findReviewLoopLink(source.pullRequests, pullRequest)?.reviewLoop;
    if (loop?.role !== "author") return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, loop.reviewThreadId)),
    });
  };

  const start = async () => {
    if (reviewer === null || !noteValid || starting) return;
    setStarting(true);
    const result = await reviewLoop({
      environmentId,
      input: {
        threadId: threadRef.threadId,
        host: pullRequest.host,
        repository: pullRequest.repository,
        number: pullRequest.number,
        request: {
          type: "start",
          reviewer,
          budget: allowFive ? 5 : 3,
          ...(trimmedNote === "" ? {} : { note: trimmedNote }),
          ...(linked ? {} : { link: { url: pullRequest.url, source: "manual" } }),
        },
      },
    });
    setStarting(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Could not start the review loop`,
          description: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }
    onClose();
    const toastId = toastManager.add({
      type: "success",
      title: gt`Review loop started`,
      actionProps: {
        children: gt`Open review thread`,
        onClick: () => {
          toastManager.close(toastId);
          openReviewThread();
        },
      },
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !starting) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>
              Review loop for #<Var>{pullRequest.number}</Var>
            </T>
          </DialogTitle>
          <DialogDescription>
            <T>
              A second model reviews your local checkout of this pull request. This thread's agent
              answers each review. Nothing is pushed until the reviewer approves. Then the agent
              pushes once and notes the review in the pull request. You get a notification when the
              loop ends or needs you.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4">
            <div className="grid gap-1.5">
              <Label>
                <T>Reviewer</T>
              </Label>
              {reviewer === null ? (
                <p className="text-sm text-muted-foreground">
                  <T>No provider is ready to review.</T>
                </p>
              ) : (
                <div className="flex min-w-0 items-center gap-1.5">
                  <ProviderModelPicker
                    environmentId={environmentId}
                    isComposerOwned={false}
                    activeInstanceId={reviewer.instanceId}
                    model={reviewer.model}
                    lockedProvider={null}
                    instanceEntries={instanceEntries}
                    modelOptionsByInstance={modelOptionsByInstance}
                    triggerClassName="min-w-0 max-w-none flex-1 text-foreground/90 hover:text-foreground"
                    disabled={starting}
                    onInstanceModelChange={(instanceId, model) => {
                      setPicked(createModelSelection(instanceId, model));
                    }}
                  />
                  {reviewerEntry === undefined ? null : (
                    <TraitsPicker
                      provider={reviewerEntry.driverKind}
                      instanceId={reviewer.instanceId}
                      models={reviewerEntry.models}
                      model={reviewer.model}
                      modelOptions={reviewer.options ?? []}
                      allowPromptInjectedEffort={false}
                      disabled={starting}
                      onModelOptionsChange={(options) => {
                        setPicked(
                          createModelSelection(reviewer.instanceId, reviewer.model, options),
                        );
                      }}
                    />
                  )}
                </div>
              )}
              {defaultReviewer !== null && solModelVersion(defaultReviewer.model) !== null ? (
                <p className="text-xs text-muted-foreground">
                  <T>Defaults to the latest GPT Sol.</T>
                </p>
              ) : null}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={noteId}>
                <T>Notes for the reviewer (optional)</T>
              </Label>
              <Textarea
                id={noteId}
                value={note}
                aria-invalid={!noteValid}
                disabled={starting}
                onChange={(event) => setNote(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                <T>The reviewer gets your note word for word with the first review.</T>
              </p>
            </div>
            <div className="grid gap-1.5">
              <Label>
                <Checkbox
                  checked={allowFive}
                  disabled={starting}
                  onCheckedChange={(checked) => setAllowFive(checked === true)}
                />
                <T>Allow up to 5 reviews</T>
              </Label>
              <p className="text-xs text-muted-foreground">
                <T>
                  A loop runs up to 3 reviews. It goes to 5 by itself while a security, permissions,
                  auth, data-loss, or concurrency finding stays open.
                </T>
              </p>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={starting} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={starting || reviewer === null || !noteValid}
            onClick={() => void start()}
          >
            {starting ? gt`Starting...` : gt`Start loop`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
