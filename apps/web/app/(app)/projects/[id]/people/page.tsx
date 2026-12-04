"use client"

import { use, useMemo, useState } from "react"
import Link from "next/link"
import { Pencil, Plus, Trash2, Users, KanbanSquare } from "lucide-react"
import { trpc } from "@/lib/trpc"
import {
  Avatar, Button, Card, EmptyState, ErrorNote, IconButton, MonoChip, QueryState, Select, revealOnHover,
} from "@/components/ui"
import { useI18n } from "@/lib/i18n"
import { useProjectAccess } from "@/lib/permissions"
import { TaskBoard, NewTaskModal } from "@/components/tasks"
import { PersonModal, useDeletePerson, type EditablePerson } from "@/components/person-form"
import { DEPARTMENT_COLOR, TASK_PRIORITY, SMPTE, enumLabel } from "@/lib/theme"

const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"]

export default function PeoplePage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params)
  const { t } = useI18n()
  const [view, setView] = useState<"people" | "board">("people")
  const [taskModal, setTaskModal] = useState(false)
  const [personModal, setPersonModal] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { can } = useProjectAccess(projectId)
  const canEditPeople = can("canEditPeople")

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-lg font-bold uppercase tracking-[0.15em]">{t("nav.people")}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label={t("common.view")} className="flex overflow-hidden rounded-[3px] border border-border">
            <button
              className={`flex cursor-pointer items-center gap-1.5 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] ${view === "people" ? "bg-surface text-text" : "text-muted"}`}
              aria-pressed={view === "people"}
              onClick={() => setView("people")}
            >
              <Users size={12} aria-hidden="true" /> {t("people.people")}
            </button>
            <button
              className={`flex cursor-pointer items-center gap-1.5 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] ${view === "board" ? "bg-surface text-text" : "text-muted"}`}
              aria-pressed={view === "board"}
              onClick={() => setView("board")}
            >
              <KanbanSquare size={12} aria-hidden="true" /> {t("people.taskBoard")}
            </button>
          </div>
          <Button variant="ghost" onClick={() => setTaskModal(true)}>
            <span className="flex items-center gap-1.5"><Plus size={12} aria-hidden="true" /> {t("people.task")}</span>
          </Button>
          {canEditPeople ? (
            <Button onClick={() => setPersonModal(true)}>
              <span className="flex items-center gap-1.5"><Plus size={12} aria-hidden="true" /> {t("people.person")}</span>
            </Button>
          ) : null}
        </div>
      </div>

      <ErrorNote message={error} />

      {view === "people" ? (
        <PeopleList projectId={projectId} canEdit={canEditPeople} onError={setError} />
      ) : (
        <ProjectTaskBoard projectId={projectId} onError={setError} />
      )}

      <NewTaskModal projectId={projectId} open={taskModal} onClose={() => setTaskModal(false)} />
      <PersonModal projectId={projectId} open={personModal} onClose={() => setPersonModal(false)} />
    </div>
  )
}

/* ── People directory ─────────────────────────────────────────── */

function PeopleList({
  projectId,
  canEdit,
  onError,
}: {
  projectId: string
  canEdit: boolean
  onError: (message: string) => void
}) {
  const { t, tp } = useI18n()
  const persons = trpc.persons.list.useQuery({ projectId })
  const [editing, setEditing] = useState<EditablePerson | null>(null)
  const deletePerson = useDeletePerson(projectId, onError)

  const byDepartment = useMemo(() => {
    const groups = new Map<string, NonNullable<typeof persons.data>>()
    persons.data?.forEach((p) => {
      const list = groups.get(p.department) ?? []
      list.push(p)
      groups.set(p.department, list)
    })
    return [...groups.entries()]
  }, [persons.data])

  if (!persons.data) return <QueryState query={persons} />
  if (!persons.data.length) {
    return <EmptyState title={t("people.empty")} hint={t("people.emptyHint")} />
  }

  return (
    <>
      {byDepartment.map(([dept, list]) => (
        <div key={dept} className="mb-6">
          <div className="mb-2 flex items-center gap-2">
            <div style={{ width: 3, height: 13, background: DEPARTMENT_COLOR[dept], borderRadius: 1 }} />
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
              {enumLabel(dept)} · {list.length}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {list.map((p) => (
              <div key={p.id} className="group relative">
              <Link href={`/projects/${projectId}/people/${p.id}`}>
                <Card className="flex h-full items-center gap-3 !p-4 transition-colors hover:border-muted">
                  <Avatar name={p.name} size={34} />
                  <div className="min-w-0 flex-1">
                    <p className="font-display truncate text-xs font-semibold">{p.name}</p>
                    <p className="truncate text-[11px] text-muted">
                      {p.role}
                      {p.talent?.characterName ? ` · ${t("people.as", { name: p.talent.characterName })}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    {p.callTime ? <MonoChip color={SMPTE.yellow}>{p.callTime}</MonoChip> : null}
                    {(() => {
                      const open = p._count.tasks + p._count.taskAssignments
                      return open > 0 ? (
                        <span className="font-mono text-[10px] text-smpte-yellow">{tp("count.open", open)}</span>
                      ) : (
                        <span className="font-mono text-[10px] text-muted">{tp("count.open", 0)}</span>
                      )
                    })()}
                  </div>
                </Card>
              </Link>
              {canEdit ? (
                <div className={`absolute right-2 top-2 flex gap-1 rounded-[3px] bg-surface px-1 py-0.5 ${revealOnHover}`}>
                  <IconButton label={t("people.edit", { name: p.name })} className="p-1" onClick={() => setEditing(p)}>
                    <Pencil size={11} aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={t("people.delete", { name: p.name })}
                    className="p-1 hover:!text-smpte-red"
                    onClick={() => void deletePerson(p)}
                  >
                    <Trash2 size={11} aria-hidden="true" />
                  </IconButton>
                </div>
              ) : null}
              </div>
            ))}
          </div>
        </div>
      ))}
      <PersonModal projectId={projectId} open={!!editing} onClose={() => setEditing(null)} person={editing} />
    </>
  )
}

/* ── Project-wide task board ──────────────────────────────────── */

function ProjectTaskBoard({ projectId, onError }: { projectId: string; onError: (m: string) => void }) {
  const { t } = useI18n()
  const tasks = trpc.tasks.list.useQuery({ projectId })
  const persons = trpc.persons.list.useQuery({ projectId })
  const [fPriority, setFPriority] = useState("")
  const [fPerson, setFPerson] = useState("")

  const filtered = useMemo(
    () =>
      (tasks.data ?? []).filter((task) => {
        if (fPriority && task.priority !== fPriority) return false
        if (fPerson && task.person?.id !== fPerson && !task.assignees.some((a) => a.person.id === fPerson)) return false
        return true
      }),
    [tasks.data, fPriority, fPerson]
  )

  if (!tasks.data) return <QueryState query={tasks} />

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        <Select aria-label={t("filter.person")} value={fPerson} onChange={(e) => setFPerson(e.target.value)} className="!w-48">
          <option value="">{t("filter.everyone")}</option>
          {(persons.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </Select>
        <Select aria-label={t("filter.priority")} value={fPriority} onChange={(e) => setFPriority(e.target.value)} className="!w-40">
          <option value="">{t("filter.allPriorities")}</option>
          {PRIORITIES.map((pr) => (
            <option key={pr} value={pr}>{TASK_PRIORITY[pr]!.label}</option>
          ))}
        </Select>
      </div>
      {!filtered.length ? (
        <EmptyState title={t("tasks.noMatch")} hint={t("tasks.noMatchHint")} />
      ) : (
        <TaskBoard projectId={projectId} tasks={filtered} showOwner onError={onError} />
      )}
    </div>
  )
}
