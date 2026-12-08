import type { TimestampFormat } from "@t3tools/contracts/settings";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../i18n/messages";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../timestampFormat";

/**
 * Header label and hover text for a side-thread message, matching the agent
 * timeline: time only today, the day once the message is older.
 */
export function sideThreadMessageTimestamp(
  message: { readonly createdAt: string; readonly editedAt?: string | undefined },
  timestampFormat: TimestampFormat,
  nowMs: number = Date.now(),
  resolve: MessageResolver = m,
): { readonly label: string; readonly title: string } {
  const label = formatDayAwareTimestamp(
    message.createdAt,
    timestampFormat,
    nowMs,
    undefined,
    resolve,
  );
  const title = formatChatTimestampTooltip(message.createdAt, timestampFormat, resolve);
  if (!message.editedAt) return { label, title };
  const editedAt = formatChatTimestampTooltip(message.editedAt, timestampFormat, resolve);
  return {
    label: resolve(msg("{time} · edited", { time: label })),
    title: resolve(msg("{sentAt} (edited {editedAt})", { sentAt: title, editedAt })),
  };
}
