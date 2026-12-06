// The customer's cap for one task (POST /api/tasks), set in the chat screen. Pure, so it's tested without a browser.

import type { Category, Tetri } from "@qedi/shared";
import type { TaskInput, TaskView } from "./api/types";

/** How long a cap lasts, in hours: the choices the chat screen offers. */
export const TASK_HOURS = [1, 3, 24] as const;
export type TaskHours = (typeof TASK_HOURS)[number];

/** "60", "42.50", "42,5" or "60 ₾" → tetri. Null unless it's a positive amount with at most two decimals. */
export function parseGel(text: string): Tetri | null {
  const m = /^\s*(\d{1,7})(?:[.,](\d{1,2}))?\s*(?:₾|ლარი|gel)?\s*$/i.exec(text);
  if (!m) return null;
  const tetri = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return tetri > 0 ? tetri : null;
}

/**
 * The body for POST /api/tasks. Categories go only when the customer picked some of the rule's, not all of them:
 * none picked means "whatever the rule allows".
 */
export function taskInput(max_tetri: Tetri, hours: TaskHours, picked: Category[], allowed: Category[], now: number): TaskInput {
  const categories = allowed.filter((c) => picked.includes(c));
  const narrower = categories.length > 0 && categories.length < allowed.length;
  return {
    max_tetri,
    ...(narrower ? { categories } : {}),
    expires_at: new Date(now + hours * 3_600_000).toISOString(),
  };
}

/** The task on the rule, while it lasts. The bank drops an ended one, but the screen may hold an older answer. */
export const currentTask = (task: TaskView | undefined, now: number): TaskView | undefined =>
  task && Date.parse(task.expires_at) > now ? task : undefined;
