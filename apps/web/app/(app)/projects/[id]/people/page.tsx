"use client"

import { use, useMemo, useState } from "react"
import Link from "next/link"
import { Plus, Users, KanbanSquare } from "lucide-react"
import { trpc } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import {
  Avatar, Button, Card, EmptyState, ErrorNote, Field, Input, Modal, MonoChip, QueryState, Select,
} from "@/components/ui"
import { useI18n } from "@/lib/i18n"
import { TaskBoard, NewTaskModal } from "@/components/tasks"
import { DEPARTMENT_COLOR, TASK_PRIORITY, SMPTE, enumLabel } from "@/lib/theme"

const DEPARTMENTS = [
  "DIRECTION", "PRODUCTION", "PHOTOGRAPHY", "ART", "MAKEUP_HAIR", "WARDROBE", "SOUND", "POST", "TALENT", "CLIENT", "OTHER",
]
const PERSON_TYPES = ["CREW", "TALENT", "POST_CREW", "CLIENT"]
const CREW_TYPES = ["HEAD_OF_DEPARTMENT", "OPERATOR", "ASSISTANT"]
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"]

export default function PeoplePage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params)
  const { t } = useI18n()
  const [view, setView] = useState<"people" | "board">("people")
  const [taskModal, setTaskModal] = useState(false)
  const [personModal, setPersonModal] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
          <Button onClick={() => setPersonModal(true)}>
            <span className="flex items-center gap-1.5"><Plus size={12} aria-hidden="true" /> {t("people.person")}</span>
          </Button>
        </div>
      </div>

      <ErrorNote message={error} />

      {view === "people" ? (
        <PeopleList projectId={projectId} />
      ) : (
        <ProjectTaskBoard projectId={projectId} onError={setError} />
      )}

      <NewTaskModal projectId={projectId} open={taskModal} onClose={() => setTaskModal(false)} />
      <NewPersonModal projectId={projectId} open={personModal} onClose={() => setPersonModal(false)} />
    </div>
  )
}

/* ── People directory ─────────────────────────────────────────── */

function PeopleList({ projectId }: { projectId: string }) {
  const { t, tp } = useI18n()
  const persons = trpc.persons.list.useQuery({ projectId })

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
              <Link key={p.id} href={`/projects/${projectId}/people/${p.id}`}>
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
                        <span className="font-mono text-[10px] text-smpte-red">{tp("count.open", open)}</span>
                      ) : (
                        <span className="font-mono text-[10px] text-muted">{tp("count.open", 0)}</span>
                      )
                    })()}
                  </div>
                </Card>
              </Link>
            ))}
          </div>
        </div>
      ))}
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

/* ── New person modal ─────────────────────────────────────────── */

function NewPersonModal({ projectId, open, onClose }: { projectId: string; open: boolean; onClose: () => void }) {
  const utils = trpc.useUtils()
  const { t } = useI18n()
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({
    name: "", email: "", role: "", department: "PRODUCTION", type: "CREW",
    crewType: "OPERATOR", characterName: "", companyName: "",
  })

  const create = trpc.persons.create.useMutation({
    onSuccess: () => {
      utils.persons.list.invalidate({ projectId })
      setError(null)
      setForm({ name: "", email: "", role: "", department: "PRODUCTION", type: "CREW", crewType: "OPERATOR", characterName: "", companyName: "" })
      onClose()
    },
    onError: (e) => setError(parseApiError(e)),
  })

  return (
    <Modal title={t("people.newTitle")} open={open} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          create.mutate({
            projectId,
            name: form.name,
            email: form.email || null,
            role: form.role,
            department: form.department as never,
            type: form.type as never,
            crew: form.type === "CREW" ? { crewType: form.crewType as never } : undefined,
            talent: form.type === "TALENT" ? { characterName: form.characterName || null } : undefined,
            postCrew: form.type === "POST_CREW" ? {} : undefined,
            client: form.type === "CLIENT" ? { companyName: form.companyName || "—" } : undefined,
          })
        }}
      >
        <Field label={t("field.name")}>
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("field.type")}>
            <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {PERSON_TYPES.map((pt) => <option key={pt} value={pt}>{enumLabel(pt)}</option>)}
            </Select>
          </Field>
          <Field label={t("people.department")}>
            <Select value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })}>
              {DEPARTMENTS.map((d) => <option key={d} value={d}>{enumLabel(d)}</option>)}
            </Select>
          </Field>
        </div>
        <Field label={t("people.role")}>
          <Input value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} required placeholder={t("people.rolePlaceholder")} />
        </Field>
        <Field label={t("people.emailOptional")}>
          <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        {form.type === "CREW" ? (
          <Field label={t("people.crewType")}>
            <Select value={form.crewType} onChange={(e) => setForm({ ...form, crewType: e.target.value })}>
              {CREW_TYPES.map((c) => <option key={c} value={c}>{enumLabel(c)}</option>)}
            </Select>
          </Field>
        ) : null}
        {form.type === "TALENT" ? (
          <Field label={t("people.characterOptional")}>
            <Input value={form.characterName} onChange={(e) => setForm({ ...form, characterName: e.target.value })} />
          </Field>
        ) : null}
        {form.type === "CLIENT" ? (
          <Field label={t("people.company")}>
            <Input value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} required />
          </Field>
        ) : null}
        <ErrorNote message={error} />
        <Button type="submit" disabled={create.isPending} className="w-full">{t("people.submit")}</Button>
      </form>
    </Modal>
  )
}
