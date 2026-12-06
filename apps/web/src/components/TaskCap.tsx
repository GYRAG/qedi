import { useState } from "react";
import type { Category } from "@qedi/shared";
import { api, ApiError, type RuleView } from "../api";
import { gel, time } from "../format";
import { categoryName, t } from "../strings";
import { TASK_HOURS, currentTask, parseGel, taskInput, type TaskHours } from "../task";
import { Button, ErrorText, Icon, useAction, useNow } from "./ui";

/**
 * The customer's cap for the task they give the agent, above the message box. It narrows the active
 * rule (POST /api/tasks), so it needs no passkey. What's left comes from the bank (GET /api/rules).
 */
export function TaskCap({ rule, onChange }: { rule: RuleView | undefined; onChange: () => void }) {
  const now = useNow(30_000);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [hours, setHours] = useState<TaskHours>(3);
  const [picked, setPicked] = useState<Category[]>([]);
  const action = useAction();
  const c = t.chat.task;

  // Without an active key the chat already says to set up a rule first.
  if (rule?.key?.status !== "active") return null;
  const task = currentTask(rule.task, now);
  const allowed = rule.rule.categories;
  const max = parseGel(amount);

  const submit = () =>
    action.run(async () => {
      if (max === null) throw new Error(c.badAmount);
      try {
        await api.setTask(taskInput(max, hours, picked, allowed, Date.now()));
      } catch (err) {
        if (err instanceof ApiError && err.code === "NO_ACTIVE_KEY") throw new Error(c.noKey);
        throw err;
      }
      setOpen(false);
      setAmount("");
      setPicked([]);
      onChange();
    });

  if (!open) {
    return (
      <div className="task-cap">
        {task ? (
          <p className="task-cap-line">
            <Icon name="tag" size="sm" />
            <span>
              <b>{c.active(gel(task.remaining_tetri), gel(task.max_tetri))}</b>
              <span className="q-hint">
                {" · "}
                {c.until(time(task.expires_at))}
                {task.categories && ` · ${c.only(task.categories.map((x) => categoryName[x]).join(", "))}`}
              </span>
            </span>
          </p>
        ) : null}
        <Button tone="quiet" icon={task ? undefined : "plus"} className="task-cap-toggle" onClick={() => setOpen(true)}>
          {task ? c.change : c.add}
        </Button>
      </div>
    );
  }

  return (
    <form
      className="task-cap task-cap-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="task-cap-heading">{c.heading}</p>
      <p className="q-hint">{c.note}</p>
      <div className="task-cap-row">
        <label className="q-field">
          <span>{c.amount}</span>
          <input
            className="q-input"
            inputMode="decimal"
            autoComplete="off"
            required
            value={amount}
            placeholder={c.amountPlaceholder}
            aria-invalid={amount !== "" && max === null ? true : undefined}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <fieldset className="task-cap-hours">
          <legend>{c.hours}</legend>
          {TASK_HOURS.map((h) => (
            <label key={h} className="console-radio">
              <input type="radio" name="task-hours" checked={hours === h} onChange={() => setHours(h)} />
              {c.hour(h)}
            </label>
          ))}
        </fieldset>
      </div>
      {allowed.length > 1 && (
        <fieldset className="task-cap-categories">
          <legend>{c.categories}</legend>
          {allowed.map((x) => (
            <label key={x} className="console-radio">
              <input
                type="checkbox"
                checked={picked.includes(x)}
                onChange={(e) => setPicked((list) => (e.target.checked ? [...list, x] : list.filter((y) => y !== x)))}
              />
              {categoryName[x]}
            </label>
          ))}
        </fieldset>
      )}
      {task && <p className="q-hint">{c.replaces}</p>}
      <div className="chat-actions">
        <Button tone="quiet" disabled={action.busy} onClick={() => setOpen(false)}>
          {c.cancel}
        </Button>
        <Button tone="action" type="submit" busy={action.busy} disabled={max === null}>
          {c.set}
        </Button>
      </div>
      <ErrorText error={action.error} />
    </form>
  );
}
