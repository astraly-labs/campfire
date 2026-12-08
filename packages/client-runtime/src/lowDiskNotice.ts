import type { ServerLowDiskVolume } from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

const GIB = 1024 ** 3;

export interface LowDiskNotice {
  readonly title: string;
  readonly description: string;
  /** Folders behind the warning, for a tooltip or a selectable detail. */
  readonly paths: ReadonlyArray<string>;
}

function freeSpace(volume: ServerLowDiskVolume, resolve: MFunctionType): string {
  const gib = Math.floor(volume.freeBytes / GIB);
  if (volume.role === "state") {
    return gib < 1
      ? resolve(msg("less than 1 GB left where Campfire keeps its data"))
      : resolve(msg("{gib} GB left where Campfire keeps its data", { gib }));
  }
  return gib < 1
    ? resolve(msg("less than 1 GB left where worktrees are created"))
    : resolve(msg("{gib} GB left where worktrees are created", { gib }));
}

/** The warning web and mobile show while the server reports low disk space. */
export function lowDiskNotice(
  volumes: ReadonlyArray<ServerLowDiskVolume> | undefined,
  resolve: MFunctionType = mFallback,
): LowDiskNotice | null {
  if (volumes === undefined || volumes.length === 0) return null;
  const summary = volumes.map((volume) => freeSpace(volume, resolve)).join("; ");
  const places = `${summary.charAt(0).toUpperCase()}${summary.slice(1)}`;
  return {
    title: resolve(msg("Low disk space on this server")),
    description: volumes.some((volume) => volume.role === "state")
      ? resolve(msg("{places}. Free some space or messages may fail to save.", { places }))
      : resolve(
          msg("{places}. Free some space or new worktrees may fail to be created.", { places }),
        ),
    paths: volumes.map((volume) => volume.path),
  };
}
