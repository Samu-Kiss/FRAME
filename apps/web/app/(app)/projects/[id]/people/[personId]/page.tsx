"use client"

import { use, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, Pencil, Plus, Trash2 } from "lucide-react"
import { trpc } from "@/lib/trpc"
import { Avatar, Button, Card, ErrorNote, MonoChip, QueryState, Select } from "@/components/ui"
import { useDocumentTitle, useI18n } from "@/lib/i18n"
import { useProjectAccess } from "@/lib/permissions"
import { PersonModal, useDeletePerson } from "@/components/person-form"
import { TaskBoard, NewTaskModal } from "@/components/tasks"
import { CommentThread } from "@/components/comments"
import { DEPARTMENT_COLOR, TASK_PRIORITY, SMPTE, enumLabel } from "@/lib/theme"

const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"]

export default function PersonPage({ params }: { params: Promise<{ id: string; personId: string }> }) {
  const { id: projectId, personId } = use(params)
  const { t, tp } = useI18n()
  const person = trpc.persons.get.useQuery({ projectId, personId })
  const tasks = trpc.tasks.list.useQuery({ projectId, personId })
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [fPriority, setFPriority] = useState("")
  const [editOpen, setEditOpen] = useState(false)
  const router = useRouter()
  const { can } = useProjectAccess(projectId)
  const deletePerson = useDeletePerson(projectId, setError)
  useDocumentTitle(person.data?.name, t("nav.people"))

  const filteredTasks = useMemo(
    () => (tasks.data ?? []).filter((task) => !fPriority || task.priority === fPriority),
    [tasks.data, fPriority]
  )

  if (!person.data) return <QueryState query={person} />
  const p = person.data
  const openCount = (tasks.data ?? []).filter((task) => ["PENDING", "IN_PROGRESS", "BLOCKED"].includes(task.status)).length

  return (
    <div>
      <Link href={`/projects/${projectId}/people`} className="mb-4 inline-flex items-center gap-1.5 text-xs text-muted hover:text-text">
        <ArrowLeft size={12} aria-hidden="true" /> {t("nav.people")}
      </Link>

      <Card className="mb-6 flex flex-wrap items-center gap-5">
        <Avatar name={p.name} size={52} />
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-base font-bold">{p.name}</h1>
          <p className="text-xs text-muted">
            {p.role} · <span style={{ color: DEPARTMENT_COLOR[p.department] }}>{enumLabel(p.department)}</span>
            {p.talent?.characterName ? ` · ${t("people.as", { name: p.talent.characterName })}` : ""}
            {p.client?.companyName ? ` · ${p.client.companyName}` : ""}
          </p>
          <p className="mt-1 text-[11px] text-muted">
            {p.email ?? t("people.noEmail")} · {p.phone ?? t("people.noPhone")}
            {p.talent?.agencyName ? ` · ${p.talent.agencyName}` : ""}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          {can("canEditPeople") ? (
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setEditOpen(true)}>
                <span className="flex items-center gap-1.5"><Pencil size={11} aria-hidden="true" /> {t("common.edit")}</span>
              </Button>
              <Button
                variant="danger"
                onClick={async () => {
                  if (await deletePerson(p)) router.push(`/projects/${projectId}/people`)
                }}
              >
                <span className="flex items-center gap-1.5"><Trash2 size={11} aria-hidden="true" /> {t("common.delete")}</span>
              </Button>
            </div>
          ) : null}
          {p.callTime ? <MonoChip color={SMPTE.yellow}>{t("schedule.call")} {p.callTime}</MonoChip> : null}
          {/* workload indicator (§1.8) */}
          <span
            className="font-mono text-[10px]"
            style={{ color: openCount > 0 ? SMPTE.yellow : SMPTE.green }}
          >
            {tp("count.activeTasks", openCount)}
          </span>
          {p.shotPeople.length ? (
            <span className="font-mono text-[10px] text-muted">
              {tp("count.shots", p.shotPeople.length)}
            </span>
          ) : null}
        </div>
      </Card>

      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-display text-sm font-bold uppercase tracking-[0.12em]">{t("people.taskBoard")}</h2>
        <div className="flex items-center gap-2">
          <Select aria-label={t("filter.priority")} value={fPriority} onChange={(e) => setFPriority(e.target.value)} className="!w-36">
            <option value="">{t("filter.allPriorities")}</option>
            {PRIORITIES.map((pr) => (
              <option key={pr} value={pr}>{TASK_PRIORITY[pr]!.label}</option>
            ))}
          </Select>
          <Button onClick={() => setOpen(true)}>
            <span className="flex items-center gap-1.5"><Plus size={12} aria-hidden="true" /> {t("people.task")}</span>
          </Button>
        </div>
      </div>

      <ErrorNote message={error} />

      <TaskBoard projectId={projectId} tasks={filteredTasks} onError={setError} />

      <div className="mt-8">
        <CommentThread projectId={projectId} entityType="Person" entityId={personId} />
      </div>

      <PersonModal projectId={projectId} open={editOpen} onClose={() => setEditOpen(false)} person={p} />
      <NewTaskModal
        projectId={projectId}
        open={open}
        onClose={() => setOpen(false)}
        fixedOwnerId={personId}
        fixedOwnerName={p.name}
      />
    </div>
  )
}
