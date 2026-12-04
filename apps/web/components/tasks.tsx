"use client"

import { useState } from "react"
import { Trash2, UserPlus } from "lucide-react"
import { trpc, type RouterOutputs } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import {
  Avatar, Button, ErrorNote, Field, IconButton, Input, Modal, MonoChip, Select, StatusBadge, Textarea,
  revealOnHover, useConfirm,
} from "@/components/ui"
import { DATE_SHORT_UTC, formatDate, useI18n } from "@/lib/i18n"
import { GREY, TASK_PRIORITY, TASK_STATUS, SMPTE, enumLabel } from "@/lib/theme"
import { toRichText, fromRichText } from "@/lib/richtext"

export type TaskItem = RouterOutputs["tasks"]["list"][number]
export type PersonItem = RouterOutputs["persons"]["list"][number]

const KANBAN_COLUMNS = ["PENDING", "IN_PROGRESS", "BLOCKED", "DONE"] as const
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"]

/* ── Due dates are calendar dates ──
   The form stores "YYYY-MM-DD" as UTC midnight. Reading it back in local
   time shifts it a day earlier west of UTC, so both display and the overdue
   check work on the UTC calendar date. */

/** "YYYY-MM-DD" of a stored due date (UTC calendar date). */
export function dueDateKey(dueDate: string | Date): string {
  return new Date(dueDate).toISOString().slice(0, 10)
}

/** "YYYY-MM-DD" of the viewer's local today. */
export function localTodayKey(now: Date = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${now.getFullYear()}-${m}-${d}`
}

/** Overdue only once the due calendar day has fully passed for the viewer. */
export function isOverdue(dueDate: string | Date, now: Date = new Date()): boolean {
  return dueDateKey(dueDate) < localTodayKey(now)
}

/** Calendar due date in the UI language, e.g. "Mar 5" / "5 mar". */
export function formatDueDate(dueDate: string | Date): string {
  return formatDate(dueDate, undefined, DATE_SHORT_UTC)
}

/* ── Kanban board (shared by the person profile and the project-wide view) ── */

export function TaskBoard({
  projectId,
  tasks,
  showOwner = false,
  onError,
}: {
  projectId: string
  tasks: TaskItem[]
  showOwner?: boolean
  onError: (message: string) => void
}) {
  const utils = trpc.useUtils()
  const { t: tr } = useI18n()
  const confirm = useConfirm()
  const invalidate = () => {
    utils.tasks.list.invalidate()
    utils.persons.list.invalidate({ projectId })
  }
  const handleError = (e: unknown) => onError(parseApiError(e))
  const updateTask = trpc.tasks.update.useMutation({ onSuccess: invalidate, onError: handleError })
  const deleteTask = trpc.tasks.delete.useMutation({ onSuccess: invalidate, onError: handleError })
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null)

  return (
    <>
    {editingTask ? (
      <EditAssigneesModal projectId={projectId} task={editingTask} onClose={() => setEditingTask(null)} />
    ) : null}
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
      {KANBAN_COLUMNS.map((col) => {
        const colTasks = tasks.filter((t) => t.status === col)
        const style = TASK_STATUS[col]!
        return (
          <div key={col} className="rounded-md border border-border-dim bg-surface-2">
            <div className="flex items-center justify-between border-b border-border-dim px-3 py-2.5">
              <StatusBadge status={style} />
              <span className="font-mono text-[10px] text-muted">{colTasks.length}</span>
            </div>
            <div className="space-y-2 p-2.5">
              {colTasks.map((t) => (
                <div key={t.id} className="group rounded-[3px] border border-border bg-surface p-3">
                  <div className="mb-1.5 flex items-start justify-between gap-2">
                    <p className="text-xs font-medium leading-snug">{t.title}</p>
                    <IconButton
                      label={tr("tasks.delete", { name: t.title })}
                      className={`shrink-0 hover:!text-smpte-red ${revealOnHover}`}
                      onClick={async () => {
                        const ok = await confirm({
                          title: tr("tasks.confirmDelete", { name: t.title }),
                          message: tr("confirm.irreversible"),
                        })
                        if (ok) deleteTask.mutate({ projectId, taskId: t.id })
                      }}
                    >
                      <Trash2 size={11} aria-hidden="true" />
                    </IconButton>
                  </div>
                  {fromRichText(t.description) ? (
                    <p className="mb-2 line-clamp-2 text-[10px] leading-relaxed text-muted">
                      {fromRichText(t.description)}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <MonoChip color={TASK_PRIORITY[t.priority]!.color}>{TASK_PRIORITY[t.priority]!.label}</MonoChip>
                    {t.dueDate ? (
                      <MonoChip color={isOverdue(t.dueDate) && col !== "DONE" ? SMPTE.red : GREY}>
                        {isOverdue(t.dueDate) && col !== "DONE"
                          ? tr("tasks.overdue", { date: formatDueDate(t.dueDate) })
                          : tr("tasks.due", { date: formatDueDate(t.dueDate) })}
                      </MonoChip>
                    ) : null}
                    {t.linkedEntityType ? <MonoChip color={SMPTE.cyan}>{enumLabel(t.linkedEntityType)}</MonoChip> : null}
                  </div>
                  {showOwner && t.person ? (
                    <div className="mt-2 flex items-center gap-1.5">
                      <Avatar name={t.person.name} size={16} />
                      <span className="text-[10px] text-muted">{t.person.name}</span>
                    </div>
                  ) : null}
                  {t.assignees.length ? (
                    <button
                      type="button"
                      className="mt-2 flex cursor-pointer items-center gap-1"
                      aria-label={tr("tasks.editAssignees", { names: t.assignees.map((a) => a.person.name).join(", ") })}
                      title={tr("tasks.editAssignees", { names: t.assignees.map((a) => a.person.name).join(", ") })}
                      onClick={() => setEditingTask(t)}
                    >
                      <span aria-hidden="true" className="font-mono text-[8px] uppercase tracking-wider text-muted">→</span>
                      {t.assignees.map((a) => (
                        <Avatar key={a.person.id} name={a.person.name} size={16} />
                      ))}
                      <UserPlus size={11} aria-hidden="true" className={`ml-1 text-muted ${revealOnHover}`} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`mt-2 flex cursor-pointer items-center gap-1 text-[9px] uppercase tracking-wider text-muted hover:text-text ${revealOnHover}`}
                      aria-label={tr("tasks.assignTo", { name: t.title })}
                      onClick={() => setEditingTask(t)}
                    >
                      <UserPlus size={11} aria-hidden="true" /> {tr("tasks.assign")}
                    </button>
                  )}
                  <select
                    aria-label={tr("tasks.statusOf", { name: t.title })}
                    className="mt-2 w-full cursor-pointer rounded-[2px] border border-border-dim bg-transparent px-1.5 py-1 text-[10px] text-muted focus:border-smpte-cyan"
                    value={t.status}
                    onChange={(e) =>
                      updateTask.mutate({ projectId, taskId: t.id, data: { status: e.target.value as never } })
                    }
                  >
                    {Object.keys(TASK_STATUS).map((s) => (
                      <option key={s} value={s}>{TASK_STATUS[s]!.label}</option>
                    ))}
                  </select>
                </div>
              ))}
              {colTasks.length === 0 ? <p className="py-4 text-center text-[10px] text-muted">{tr("tasks.columnEmpty")}</p> : null}
            </div>
          </div>
        )
      })}
    </div>
    </>
  )
}

/* ── Edit assignees of an existing task ───────────────────────── */

function EditAssigneesModal({
  projectId,
  task,
  onClose,
}: {
  projectId: string
  task: TaskItem
  onClose: () => void
}) {
  const utils = trpc.useUtils()
  const { t } = useI18n()
  const persons = trpc.persons.list.useQuery({ projectId })
  const [error, setError] = useState<string | null>(null)
  const [assigneeIds, setAssigneeIds] = useState<string[]>(task.assignees.map((a) => a.person.id))

  const update = trpc.tasks.update.useMutation({
    onSuccess: () => {
      utils.tasks.list.invalidate()
      utils.persons.list.invalidate({ projectId })
      onClose()
    },
    onError: (e) => setError(parseApiError(e)),
  })

  return (
    <Modal title={t("tasks.assigneesTitle", { name: task.title })} open onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          update.mutate({ projectId, taskId: task.id, data: {}, assigneeIds })
        }}
      >
        {task.person ? (
          <p className="flex items-center gap-2 text-[11px] text-muted">
            <Avatar name={task.person.name} size={16} />
            {t("tasks.ownerNote", { name: task.person.name })}
          </p>
        ) : null}
        <Field label={t("tasks.assignedTo", { count: assigneeIds.length })}>
          <div className="max-h-48 space-y-1 overflow-y-auto rounded-[3px] border border-border bg-surface-2 p-2.5">
            {(persons.data ?? [])
              .filter((pp) => pp.id !== task.person?.id)
              .map((pp) => (
                <label key={pp.id} className="flex cursor-pointer items-center gap-2 text-xs text-muted hover:text-text">
                  <input
                    type="checkbox"
                    checked={assigneeIds.includes(pp.id)}
                    onChange={(e) =>
                      setAssigneeIds(
                        e.target.checked
                          ? [...assigneeIds, pp.id]
                          : assigneeIds.filter((id) => id !== pp.id)
                      )
                    }
                  />
                  <Avatar name={pp.name} size={16} />
                  {pp.name}
                  <span className="text-muted">· {pp.role}</span>
                </label>
              ))}
          </div>
        </Field>
        <ErrorNote message={error} />
        <Button type="submit" disabled={update.isPending} className="w-full">
          {update.isPending ? t("common.saving") : t("tasks.saveAssignees")}
        </Button>
      </form>
    </Modal>
  )
}

/* ── New task modal — owner picker unless one is fixed ────────── */

export function NewTaskModal({
  projectId,
  open,
  onClose,
  fixedOwnerId,
  fixedOwnerName,
}: {
  projectId: string
  open: boolean
  onClose: () => void
  fixedOwnerId?: string
  fixedOwnerName?: string
}) {
  const utils = trpc.useUtils()
  const { t } = useI18n()
  const persons = trpc.persons.list.useQuery({ projectId }, { enabled: open })
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ title: "", description: "", priority: "MEDIUM", dueDate: "" })
  const [ownerId, setOwnerId] = useState<string>("")
  const [assigneeIds, setAssigneeIds] = useState<string[]>([])

  const effectiveOwner = fixedOwnerId ?? (ownerId || null)

  const create = trpc.tasks.create.useMutation({
    onSuccess: () => {
      utils.tasks.list.invalidate()
      utils.persons.list.invalidate({ projectId })
      setForm({ title: "", description: "", priority: "MEDIUM", dueDate: "" })
      setOwnerId("")
      setAssigneeIds([])
      setError(null)
      onClose()
    },
    onError: (e) => setError(parseApiError(e)),
  })

  return (
    <Modal
      title={fixedOwnerName ? t("tasks.newFor", { name: fixedOwnerName }) : t("tasks.new")}
      open={open}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          create.mutate({
            projectId,
            personId: effectiveOwner,
            assigneeIds,
            title: form.title,
            description: form.description ? toRichText(form.description) : undefined,
            priority: form.priority as never,
            // "YYYY-MM-DD" parses as UTC midnight — the calendar date, timezone-free
            dueDate: form.dueDate ? new Date(`${form.dueDate}T00:00:00.000Z`).toISOString() : undefined,
          })
        }}
      >
        <Field label={t("field.title")}>
          <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required autoFocus />
        </Field>
        <Field label={t("field.descriptionOptional")}>
          <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        {!fixedOwnerId ? (
          <Field label={t("tasks.owner")}>
            <Select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
              <option value="">{t("tasks.unassigned")}</option>
              {(persons.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>{p.name} · {p.role}</option>
              ))}
            </Select>
          </Field>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("tasks.priority")}>
            <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {PRIORITIES.map((pr) => <option key={pr} value={pr}>{TASK_PRIORITY[pr]!.label}</option>)}
            </Select>
          </Field>
          <Field label={t("tasks.dueDate")}>
            <Input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
          </Field>
        </div>
        <Field label={t("tasks.alsoAssign", { count: assigneeIds.length })}>
          <div className="max-h-36 space-y-1 overflow-y-auto rounded-[3px] border border-border bg-surface-2 p-2.5">
            {(persons.data ?? [])
              .filter((pp) => pp.id !== effectiveOwner)
              .map((pp) => (
                <label key={pp.id} className="flex cursor-pointer items-center gap-2 text-xs text-muted hover:text-text">
                  <input
                    type="checkbox"
                    checked={assigneeIds.includes(pp.id)}
                    onChange={(e) =>
                      setAssigneeIds(
                        e.target.checked
                          ? [...assigneeIds, pp.id]
                          : assigneeIds.filter((id) => id !== pp.id)
                      )
                    }
                  />
                  <Avatar name={pp.name} size={16} />
                  {pp.name}
                  <span className="text-muted">· {pp.role}</span>
                </label>
              ))}
          </div>
        </Field>
        <ErrorNote message={error} />
        <Button type="submit" disabled={create.isPending} className="w-full">
          {create.isPending ? t("common.creating") : t("tasks.create")}
        </Button>
      </form>
    </Modal>
  )
}
