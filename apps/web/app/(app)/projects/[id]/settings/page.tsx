"use client"

import { use, useState } from "react"
import { Plus, Trash2, ShieldCheck } from "lucide-react"
import { trpc } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import { READ_ONLY_PERMISSIONS, FULL_PERMISSIONS, type PermissionSet } from "@frame/validators"
import {
  Avatar, Button, Card, ErrorNote, Field, IconButton, Input, Modal, MonoChip, QueryState, SectionLabel, Select, useConfirm,
} from "@/components/ui"
import { useDocumentTitle, useI18n } from "@/lib/i18n"
import { GREY, PROJECT_STATUS, SMPTE, enumLabel } from "@/lib/theme"

const PROJECT_TYPES = ["COMMERCIAL", "MUSIC_VIDEO", "SHORT_FILM", "FEATURE_FILM", "DOCUMENTARY", "CONTENT", "OTHER"]
const PROJECT_STATUSES = Object.keys(PROJECT_STATUS)

const PERMISSION_KEYS: (keyof PermissionSet)[] = [
  "canEditScript", "canEditShotlist", "canEditCameraData", "canEditSchedule", "canEditPeople",
  "canEditLocations", "canEditStyling", "canEditProps", "canExport", "canManageMembers",
]

export default function SettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params)
  const utils = trpc.useUtils()
  const { t } = useI18n()
  useDocumentTitle(t("nav.settings"))
  const confirm = useConfirm()
  const project = trpc.project.get.useQuery({ projectId })
  const me = trpc.me.useQuery()
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ email: "", projectRole: "", admin: false })
  const [perms, setPerms] = useState<PermissionSet>({ ...FULL_PERMISSIONS, canManageMembers: false, isAdmin: false })

  const invalidate = () => utils.project.get.invalidate({ projectId })
  const onError = (e: unknown) => setError(parseApiError(e))
  const addMember = trpc.project.addMember.useMutation({
    onSuccess: () => { invalidate(); setOpen(false); setError(null) },
    onError,
  })
  const removeMember = trpc.project.removeMember.useMutation({ onSuccess: invalidate, onError })
  const archive = trpc.project.archive.useMutation({
    onSuccess: () => { invalidate(); utils.project.list.invalidate() },
    onError,
  })

  if (!project.data) return <QueryState query={project} />
  const p = project.data
  const granular = me.data?.limits.granularPermissions ?? false

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="font-display mb-6 text-lg font-bold uppercase tracking-[0.15em]">{t("nav.settings")}</h1>

      <ProjectDetails key={p.id} project={p} canEdit={p.myPermissions.isAdmin} />

      <div className="mb-4 flex items-center justify-between">
        <SectionLabel label={`${t("settings.members")} · ${p.members.length}`} color={SMPTE.yellow} />
        {p.myPermissions.canManageMembers || p.myPermissions.isAdmin ? (
          <Button onClick={() => setOpen(true)}>
            <span className="flex items-center gap-1.5"><Plus size={12} aria-hidden="true" /> {t("settings.member")}</span>
          </Button>
        ) : null}
      </div>

      <ErrorNote message={error} />

      <Card className="!p-0">
        <ul className="divide-y divide-border-dim">
          {p.members.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap sm:px-5">
              <Avatar name={m.user.name} size={30} />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium">{m.user.name}</p>
                <p className="truncate text-[11px] text-muted">{m.user.email} · {m.projectRole}</p>
              </div>
              {m.isAdmin ? (
                <MonoChip color={SMPTE.white}><span className="flex items-center gap-1"><ShieldCheck size={10} aria-hidden="true" /> {t("settings.admin")}</span></MonoChip>
              ) : (
                <MonoChip color={GREY}>{t("settings.collaborator")}</MonoChip>
              )}
              {(p.myPermissions.canManageMembers || p.myPermissions.isAdmin) && m.userId !== p.ownerId ? (
                <IconButton
                  label={t("settings.removeMember", { name: m.user.name })}
                  className="hover:!text-smpte-red"
                  onClick={async () => {
                    if (await confirm({ title: t("settings.confirmRemove", { name: m.user.name }), message: t("settings.confirmRemoveMsg"), confirmLabel: t("common.remove") })) {
                      removeMember.mutate({ projectId, memberId: m.id })
                    }
                  }}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </IconButton>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      {!granular ? (
        <p className="mt-3 text-[11px] text-muted">{t("settings.granularNote")}</p>
      ) : null}

      {p.myPermissions.isAdmin && p.status !== "ARCHIVED" ? (
        <div className="mt-10">
          <SectionLabel label={t("settings.danger")} color={SMPTE.red} />
          <Card className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium">{t("settings.archiveTitle")}</p>
              <p className="text-[11px] text-muted">{t("settings.archiveHint")}</p>
            </div>
            <Button
              variant="danger"
              onClick={async () => {
                if (await confirm({ title: t("settings.confirmArchive"), message: t("settings.archiveHint"), confirmLabel: t("settings.archive") })) {
                  archive.mutate({ projectId })
                }
              }}
            >
              {t("settings.archive")}
            </Button>
          </Card>
        </div>
      ) : null}

      <Modal title={t("settings.addMember")} open={open} onClose={() => setOpen(false)}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            addMember.mutate({
              projectId,
              email: form.email,
              projectRole: form.projectRole,
              permissions: form.admin ? FULL_PERMISSIONS : granular ? { ...perms, isAdmin: false } : { ...READ_ONLY_PERMISSIONS },
            })
          }}
        >
          <Field label={t("settings.userEmail")}>
            <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required autoFocus />
          </Field>
          <Field label={t("settings.projectRole")}>
            <Input value={form.projectRole} onChange={(e) => setForm({ ...form, projectRole: e.target.value })} required placeholder={t("settings.projectRolePlaceholder")} />
          </Field>
          <Field label={t("settings.accessLevel")}>
            <Select value={form.admin ? "admin" : "collab"} onChange={(e) => setForm({ ...form, admin: e.target.value === "admin" })}>
              <option value="collab">{t("settings.collaboratorOpt")}</option>
              <option value="admin">{t("settings.adminOpt")}</option>
            </Select>
          </Field>
          {granular && !form.admin ? (
            <div className="grid grid-cols-2 gap-1.5">
              {PERMISSION_KEYS.map((key) => (
                <label key={key} className="flex items-center gap-2 text-[11px] text-muted">
                  <input
                    type="checkbox"
                    checked={perms[key]}
                    onChange={(e) => setPerms({ ...perms, [key]: e.target.checked })}
                  />
                  {t(`perm.${key}`)}
                </label>
              ))}
            </div>
          ) : null}
          <ErrorNote message={error} />
          <Button type="submit" disabled={addMember.isPending} className="w-full">{t("settings.addMember")}</Button>
        </form>
      </Modal>
    </div>
  )
}

/* ── Project details (title, client, type, status) — admins only ── */

function ProjectDetails({
  project,
  canEdit,
}: {
  project: { id: string; title: string; client: string | null; type: string; status: string }
  canEdit: boolean
}) {
  const { t } = useI18n()
  const utils = trpc.useUtils()
  const initial = { title: project.title, client: project.client ?? "", type: project.type, status: project.status }
  const [form, setForm] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [savedNote, setSavedNote] = useState(false)
  const dirty =
    form.title !== initial.title || form.client !== initial.client || form.type !== initial.type || form.status !== initial.status

  const update = trpc.project.update.useMutation({
    onSuccess: () => {
      setError(null)
      setSavedNote(true)
      utils.project.get.invalidate({ projectId: project.id })
      utils.project.list.invalidate()
    },
    // e.g. un-archiving past the owner's active-project limit
    onError: (e) => setError(parseApiError(e)),
  })

  return (
    <div className="mb-10">
      <SectionLabel label={t("settings.project")} color={SMPTE.cyan} />
      <Card>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            setSavedNote(false)
            update.mutate({
              projectId: project.id,
              data: {
                title: form.title.trim(),
                client: form.client.trim(),
                type: form.type as never,
                status: form.status as never,
              },
            })
          }}
        >
          <fieldset disabled={!canEdit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("field.title")}>
                <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required maxLength={200} />
              </Field>
              <Field label={t("settings.client")}>
                <Input value={form.client} onChange={(e) => setForm({ ...form, client: e.target.value })} maxLength={200} />
              </Field>
              <Field label={t("field.type")}>
                <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  {PROJECT_TYPES.map((ty) => <option key={ty} value={ty}>{enumLabel(ty)}</option>)}
                </Select>
              </Field>
              <Field label={t("settings.status")}>
                <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS[s]!.label}</option>)}
                </Select>
              </Field>
            </div>
          </fieldset>
          {initial.status === "ARCHIVED" && form.status !== "ARCHIVED" ? (
            <p className="text-[11px] text-muted">{t("settings.unarchiveHint")}</p>
          ) : null}
          <ErrorNote message={error} />
          {canEdit ? (
            <div className="flex items-center justify-end gap-3">
              {savedNote && !dirty ? (
                <span role="status" className="font-mono text-[10px] uppercase tracking-wider text-smpte-green">
                  {t("common.saved")}
                </span>
              ) : null}
              <Button type="submit" disabled={!dirty || update.isPending}>
                {update.isPending ? t("common.saving") : t("common.saveChanges")}
              </Button>
            </div>
          ) : (
            <p className="text-[11px] text-muted">{t("settings.adminOnly")}</p>
          )}
        </form>
      </Card>
    </div>
  )
}
