"use client"

import { useEffect, useState } from "react"
import { trpc } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import { Button, ErrorNote, Field, Input, Modal, Select, useConfirm } from "@/components/ui"
import { useI18n } from "@/lib/i18n"
import { enumLabel } from "@/lib/theme"

export const DEPARTMENTS = [
  "DIRECTION", "PRODUCTION", "PHOTOGRAPHY", "ART", "MAKEUP_HAIR", "WARDROBE", "SOUND", "POST", "TALENT", "CLIENT", "OTHER",
]
const PERSON_TYPES = ["CREW", "TALENT", "POST_CREW", "CLIENT"]
const CREW_TYPES = ["HEAD_OF_DEPARTMENT", "OPERATOR", "ASSISTANT"]

/** The fields of a person the form edits (a persons.list or persons.get row fits). */
export interface EditablePerson {
  id: string
  name: string
  email: string | null
  phone: string | null
  role: string
  department: string
  type: string
  callTime: string | null
  talent?: { characterName: string | null } | null
  crew?: { crewType: string } | null
  client?: { companyName: string } | null
}

const EMPTY = {
  name: "", email: "", phone: "", role: "", department: "PRODUCTION", type: "CREW",
  callTime: "", crewType: "OPERATOR", characterName: "", companyName: "",
}

function formFrom(p: EditablePerson | null | undefined) {
  if (!p) return EMPTY
  return {
    name: p.name,
    email: p.email ?? "",
    phone: p.phone ?? "",
    role: p.role,
    department: p.department,
    type: p.type,
    callTime: p.callTime ?? "",
    crewType: p.crew?.crewType ?? "OPERATOR",
    characterName: p.talent?.characterName ?? "",
    companyName: p.client?.companyName ?? "",
  }
}

/**
 * Create a person (no `person`) or edit one. The person type is fixed once
 * created; its type-specific details (crew type, character, company) stay editable.
 */
export function PersonModal({
  projectId,
  open,
  onClose,
  person,
}: {
  projectId: string
  open: boolean
  onClose: () => void
  person?: EditablePerson | null
}) {
  const utils = trpc.useUtils()
  const { t } = useI18n()
  const editing = !!person
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState(() => formFrom(person))

  // reopening (or switching person) starts from that person's current values
  useEffect(() => {
    if (open) {
      setForm(formFrom(person))
      setError(null)
    }
  }, [open, person])

  const done = () => {
    utils.persons.list.invalidate({ projectId })
    if (person) utils.persons.get.invalidate({ projectId, personId: person.id })
    setError(null)
    onClose()
  }
  const onError = (e: unknown) => setError(parseApiError(e))
  const create = trpc.persons.create.useMutation({ onSuccess: done, onError })
  const update = trpc.persons.update.useMutation({ onSuccess: done, onError })
  const pending = create.isPending || update.isPending

  const submit = () => {
    const details = {
      crew: form.type === "CREW" ? { crewType: form.crewType as never } : undefined,
      talent: form.type === "TALENT" ? { characterName: form.characterName || null } : undefined,
      client: form.type === "CLIENT" ? { companyName: form.companyName || "—" } : undefined,
    }
    if (person) {
      update.mutate({
        projectId,
        personId: person.id,
        data: {
          name: form.name,
          email: form.email || null,
          phone: form.phone || null,
          role: form.role,
          department: form.department as never,
          callTime: form.callTime || null,
        },
        ...details,
      })
    } else {
      create.mutate({
        projectId,
        name: form.name,
        email: form.email || null,
        phone: form.phone || null,
        role: form.role,
        department: form.department as never,
        callTime: form.callTime || null,
        type: form.type as never,
        postCrew: form.type === "POST_CREW" ? {} : undefined,
        ...details,
      })
    }
  }

  return (
    <Modal title={editing ? t("people.editTitle", { name: person!.name }) : t("people.newTitle")} open={open} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <Field label={t("field.name")}>
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("field.type")}>
            <Select value={form.type} disabled={editing} onChange={(e) => setForm({ ...form, type: e.target.value })}>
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
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("people.emailOptional")}>
            <Input type="email" autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label={t("people.phoneOptional")}>
            <Input type="tel" autoComplete="off" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
        </div>
        <Field label={t("people.callTimeOptional")}>
          <Input type="time" value={form.callTime} onChange={(e) => setForm({ ...form, callTime: e.target.value })} />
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
        <Button type="submit" disabled={pending} className="w-full">
          {pending ? t("common.saving") : editing ? t("common.saveChanges") : t("people.submit")}
        </Button>
      </form>
    </Modal>
  )
}

/** Confirm + delete a person. Resolves true when deleted. */
export function useDeletePerson(projectId: string, onError: (message: string) => void) {
  const utils = trpc.useUtils()
  const { t } = useI18n()
  const confirm = useConfirm()
  const del = trpc.persons.delete.useMutation()
  return async (person: { id: string; name: string }): Promise<boolean> => {
    const ok = await confirm({
      title: t("people.confirmDelete", { name: person.name }),
      message: t("people.confirmDeleteMsg"),
    })
    if (!ok) return false
    try {
      await del.mutateAsync({ projectId, personId: person.id })
      utils.persons.list.invalidate({ projectId })
      utils.tasks.list.invalidate()
      return true
    } catch (e) {
      onError(parseApiError(e))
      return false
    }
  }
}
