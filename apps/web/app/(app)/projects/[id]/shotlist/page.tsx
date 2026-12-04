"use client"

import { use, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Plus, Table2, LayoutGrid, ChevronDown, ChevronRight, Trash2, Download, Bookmark, Clapperboard, Pencil,
} from "lucide-react"
import { useI18n } from "@/lib/i18n"
import { trpc } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import {
  Button, EmptyState, ErrorNote, Field, IconButton, Input, Modal, MonoChip, QueryState, Select,
  StatusBadge, Avatar, Textarea, SectionLabel, useConfirm, revealOnHover,
} from "@/components/ui"
import { CommentThread } from "@/components/comments"
import { ExportReadyNote, exportPendingLabel, useExport } from "@/components/export"
import { SHOT_STATUS, SMPTE, enumLabel } from "@/lib/theme"
import { toRichText, fromRichText } from "@/lib/richtext"

const FRAME_SIZES = ["ECU", "CU", "MCU", "MS", "MLS", "LS", "ELS", "AERIAL", "POV", "OTS", "TWO_SHOT", "INSERT", "OTHER"]
const STATUSES = Object.keys(SHOT_STATUS)
const DAYLIGHTS = ["DAWN", "MORNING", "MIDDAY", "AFTERNOON", "SUNSET", "NIGHT", "DEEP_NIGHT", "STUDIO"]

type Tree = NonNullable<ReturnType<typeof useTree>["data"]>
type Act = Tree[number]
type Scene = Act["scenes"][number]
type Shot = Scene["shots"][number]

function useTree(projectId: string) {
  return trpc.structure.tree.useQuery({ projectId })
}

export default function ShotlistPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params)
  const utils = trpc.useUtils()
  const { t, tp } = useI18n()
  const confirm = useConfirm()
  const tree = useTree(projectId)
  const invalidate = () => utils.structure.tree.invalidate({ projectId })

  const [view, setView] = useState<"table" | "cards">("table")
  // Cards read better than the wide table on phones.
  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setView("cards")
  }, [])
  const [versionOpen, setVersionOpen] = useState(false)
  const [versionName, setVersionName] = useState("")
  const [fAct, setFAct] = useState("")
  const [fStatus, setFStatus] = useState("")
  const [fLocation, setFLocation] = useState("")
  const [fPerson, setFPerson] = useState("")
  const [search, setSearch] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [modal, setModal] = useState<
    | { kind: "act" }
    | { kind: "scene"; actId: string }
    | { kind: "shot"; scene: Scene }
    | null
  >(null)
  const [editing, setEditing] = useState<{ kind: "act"; act: Act } | { kind: "scene"; scene: Scene } | null>(null)

  const onError = (e: unknown) => setError(parseApiError(e))
  const updateShot = trpc.structure.updateShot.useMutation({ onSuccess: invalidate, onError })
  const deleteShot = trpc.structure.deleteShot.useMutation({ onSuccess: invalidate, onError })
  const deleteAct = trpc.structure.deleteAct.useMutation({ onSuccess: invalidate, onError })
  const deleteScene = trpc.structure.deleteScene.useMutation({ onSuccess: invalidate, onError })

  const confirmDeleteAct = async (actId: string) => {
    const act = tree.data?.find((a) => a.id === actId)
    if (!act) return
    const shots = act.scenes.reduce((n, s) => n + s.shots.length, 0)
    const ok = await confirm({
      title: t("shotlist.confirmDeleteAct", { n: act.number }),
      message: t("shotlist.confirmDeleteActMsg", {
        scenes: tp("count.scenes", act.scenes.length),
        shots: tp("count.shots", shots),
      }),
    })
    if (ok) deleteAct.mutate({ projectId, actId })
  }
  const confirmDeleteScene = async (scene: Scene) => {
    const full = tree.data?.flatMap((a) => a.scenes).find((s) => s.id === scene.id) ?? scene
    const ok = await confirm({
      title: t("shotlist.confirmDeleteScene", { n: scene.number }),
      message: t("shotlist.confirmDeleteSceneMsg", { shots: tp("count.shots", full.shots.length) }),
    })
    if (ok) deleteScene.mutate({ projectId, sceneId: scene.id })
  }
  const requestExport = useExport({ projectId, onError: setError })
  const nameVersion = trpc.changelog.nameVersion.useMutation({
    onSuccess: () => { setError(null); setVersionOpen(false); setVersionName("") },
    onError,
  })

  const locations = useMemo(() => {
    const map = new Map<string, string>()
    tree.data?.forEach((a) => a.scenes.forEach((s) => s.location && map.set(s.location.id, s.location.name)))
    return [...map.entries()]
  }, [tree.data])

  const people = useMemo(() => {
    const map = new Map<string, string>()
    tree.data?.forEach((a) =>
      a.scenes.forEach((s) => s.shots.forEach((sh) => sh.people.forEach((p) => map.set(p.person.id, p.person.name))))
    )
    return [...map.entries()]
  }, [tree.data])

  const filtered = useMemo(() => {
    if (!tree.data) return []
    return tree.data
      .filter((a) => !fAct || a.id === fAct)
      .map((a) => ({
        ...a,
        scenes: a.scenes
          .map((s) => ({
            ...s,
            shots: s.shots.filter((sh) => {
              if (fStatus && sh.status !== fStatus) return false
              if (fLocation && s.location?.id !== fLocation) return false
              if (fPerson && !sh.people.some((p) => p.person.id === fPerson)) return false
              if (search) {
                const q = search.toLowerCase()
                const text = `${sh.shotNumber} ${sh.shotName} ${fromRichText(sh.description)}`.toLowerCase()
                if (!text.includes(q)) return false
              }
              return true
            }),
          }))
          .filter((s) => s.shots.length > 0 || (!fStatus && !fPerson && !search && (!fLocation || s.location?.id === fLocation))),
      }))
      .filter((a) => a.scenes.length > 0)
  }, [tree.data, fAct, fStatus, fLocation, fPerson, search])

  const hasFilters = Boolean(fAct || fStatus || fLocation || fPerson || search)
  const clearFilters = () => { setFAct(""); setFStatus(""); setFLocation(""); setFPerson(""); setSearch("") }

  if (!tree.data) return <QueryState query={tree} />

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-lg font-bold uppercase tracking-[0.15em]">{t("nav.shotlist")}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            title={t("shotlist.nameVersionHint")}
            onClick={() => setVersionOpen(true)}
          >
            <span className="flex items-center gap-1.5"><Bookmark size={12} aria-hidden="true" /> {t("shotlist.nameVersion")}</span>
          </Button>
          <Button
            variant="ghost"
            disabled={requestExport.isPending}
            onClick={() => requestExport.mutate({ projectId, type: "SHOT_LIST", format: "pdf" })}
          >
            <span className="flex items-center gap-1.5">
              <Download size={12} aria-hidden="true" />{" "}
              {requestExport.isPending && requestExport.variables?.format === "pdf"
                ? exportPendingLabel("PDF…", requestExport.progress)
                : "PDF"}
            </span>
          </Button>
          <Button
            variant="ghost"
            disabled={requestExport.isPending}
            onClick={() => requestExport.mutate({ projectId, type: "SHOT_LIST", format: "csv" })}
          >
            <span className="flex items-center gap-1.5">
              <Download size={12} aria-hidden="true" />{" "}
              {requestExport.isPending && requestExport.variables?.format === "csv"
                ? exportPendingLabel("CSV…", requestExport.progress)
                : "CSV"}
            </span>
          </Button>
          <div role="group" aria-label={t("common.view")} className="flex overflow-hidden rounded-[3px] border border-border">
            <button
              className={`cursor-pointer px-2.5 py-1.5 ${view === "table" ? "bg-surface text-text" : "text-muted"}`}
              onClick={() => setView("table")}
              aria-pressed={view === "table"}
              aria-label={t("view.table")}
              title={t("view.table")}
            >
              <Table2 size={13} aria-hidden="true" />
            </button>
            <button
              className={`cursor-pointer px-2.5 py-1.5 ${view === "cards" ? "bg-surface text-text" : "text-muted"}`}
              onClick={() => setView("cards")}
              aria-pressed={view === "cards"}
              aria-label={t("view.cards")}
              title={t("view.cards")}
            >
              <LayoutGrid size={13} aria-hidden="true" />
            </button>
          </div>
          <Button onClick={() => setModal({ kind: "act" })}>
            <span className="flex items-center gap-1.5"><Plus size={12} aria-hidden="true" /> {t("shotlist.act")}</span>
          </Button>
        </div>
      </div>

      {/* Filters (§1.8: act, status, location, person) */}
      <div className="mb-5 flex flex-wrap gap-2">
        <Select aria-label={t("filter.act")} value={fAct} onChange={(e) => setFAct(e.target.value)} className="!w-40">
          <option value="">{t("filter.allActs")}</option>
          {tree.data.map((a) => (
            <option key={a.id} value={a.id}>{t("shotlist.actN", { n: a.number })}{a.title ? ` — ${a.title}` : ""}</option>
          ))}
        </Select>
        <Select aria-label={t("filter.status")} value={fStatus} onChange={(e) => setFStatus(e.target.value)} className="!w-40">
          <option value="">{t("filter.allStatuses")}</option>
          {STATUSES.map((s) => <option key={s} value={s}>{SHOT_STATUS[s]!.label}</option>)}
        </Select>
        <Select aria-label={t("filter.location")} value={fLocation} onChange={(e) => setFLocation(e.target.value)} className="!w-44">
          <option value="">{t("filter.allLocations")}</option>
          {locations.map(([lid, name]) => <option key={lid} value={lid}>{name}</option>)}
        </Select>
        <Select aria-label={t("filter.person")} value={fPerson} onChange={(e) => setFPerson(e.target.value)} className="!w-40">
          <option value="">{t("filter.allPeople")}</option>
          {people.map(([pid, name]) => <option key={pid} value={pid}>{name}</option>)}
        </Select>
        <Input type="search" aria-label={t("shotlist.search")} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("shotlist.searchPlaceholder")} className="!w-52" />
        {hasFilters ? (
          <Button variant="ghost" onClick={clearFilters}>{t("filter.clear")}</Button>
        ) : null}
      </div>

      <ErrorNote message={error} />
      <ExportReadyNote url={requestExport.readyUrl} onDismiss={requestExport.dismissReady} />

      {!tree.data.length ? (
        <EmptyState
          title={t("shotlist.empty")}
          hint={t("shotlist.emptyHint")}
          action={<Button onClick={() => setModal({ kind: "act" })}>{t("shotlist.addAct")}</Button>}
        />
      ) : hasFilters && filtered.every((a) => a.scenes.every((s) => s.shots.length === 0)) ? (
        <EmptyState
          title={t("shotlist.noMatch")}
          hint={t("shotlist.noMatchHint")}
          action={<Button variant="ghost" onClick={clearFilters}>{t("filter.clear")}</Button>}
        />
      ) : (
        filtered.map((act) => (
          <div key={act.id} className="mb-8">
            <div className="mb-3 flex items-center justify-between border-b border-border pb-2">
              <div className="group flex items-center gap-2">
                <h2 className="font-display text-sm font-bold uppercase tracking-[0.1em]">
                  {t("shotlist.actN", { n: act.number })}
                  {act.title ? <span className="ml-2 font-normal text-muted">{act.title}</span> : null}
                </h2>
                <div className={`flex items-center gap-1 ${revealOnHover}`}>
                  <IconButton
                    label={t("shotlist.editAct", { n: act.number })}
                    className="p-1"
                    onClick={() => {
                      const full = tree.data?.find((a) => a.id === act.id)
                      if (full) setEditing({ kind: "act", act: full })
                    }}
                  >
                    <Pencil size={12} aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={t("shotlist.deleteAct", { n: act.number })}
                    className="p-1 hover:!text-smpte-red"
                    onClick={() => void confirmDeleteAct(act.id)}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                  </IconButton>
                </div>
              </div>
              <Button variant="ghost" onClick={() => setModal({ kind: "scene", actId: act.id })}>
                <span className="flex items-center gap-1.5"><Plus size={11} aria-hidden="true" /> {t("shotlist.scene")}</span>
              </Button>
            </div>
            {act.scenes.map((scene) => (
              <SceneBlock
                key={scene.id}
                scene={scene}
                view={view}
                projectId={projectId}
                onAddShot={() => setModal({ kind: "shot", scene })}
                onEditScene={() => setEditing({ kind: "scene", scene })}
                onDeleteScene={() => void confirmDeleteScene(scene)}
                onUpdateShot={(shotId, data) => updateShot.mutate({ projectId, shotId, data })}
                onDeleteShot={async (shot) => {
                  if (await confirm({ title: t("shotlist.confirmDeleteShot", { name: shot.shotNumber }), message: t("confirm.irreversible") })) {
                    deleteShot.mutate({ projectId, shotId: shot.id })
                  }
                }}
              />
            ))}
          </div>
        ))
      )}

      <CreateModals projectId={projectId} modal={modal} close={() => setModal(null)} onDone={invalidate} />
      {editing ? (
        <EditStructureModal projectId={projectId} target={editing} onClose={() => setEditing(null)} onDone={invalidate} />
      ) : null}

      <Modal title={t("shotlist.nameVersion")} open={versionOpen} onClose={() => setVersionOpen(false)}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (versionName.trim()) {
              nameVersion.mutate({ projectId, entityType: "Shotlist", entityId: projectId, namedVersion: versionName.trim() })
            }
          }}
        >
          <p className="text-[11px] text-muted">{t("shotlist.nameVersionHint")}</p>
          <Field label={t("field.name")}>
            <Input value={versionName} onChange={(e) => setVersionName(e.target.value)} required autoFocus placeholder={t("shotlist.versionPlaceholder")} />
          </Field>
          <Button type="submit" className="w-full" disabled={nameVersion.isPending}>{t("common.save")}</Button>
        </form>
      </Modal>
    </div>
  )
}

/* ── Scene section with shot rows / cards ─────────────────────── */

function SceneBlock({
  scene, view, projectId, onAddShot, onEditScene, onDeleteScene, onUpdateShot, onDeleteShot,
}: {
  scene: Scene
  view: "table" | "cards"
  projectId: string
  onAddShot: () => void
  onEditScene: () => void
  onDeleteScene: () => void
  onUpdateShot: (shotId: string, data: Record<string, unknown>) => void
  onDeleteShot: (shot: Shot) => void
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState<string | null>(null)

  return (
    <div className="mb-5 rounded-md border border-border-dim bg-surface-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-dim px-4 py-2.5">
        <MonoChip color={SMPTE.white}>{t("common.sceneShort")} {scene.number}</MonoChip>
        <span className="font-display text-xs font-semibold">{scene.title}</span>
        <span className="text-[11px] text-muted">
          {scene.location?.name ?? t("shotlist.noLocation")} · {enumLabel(scene.daylight)}
          {scene.estimatedDuration ? ` · ~${scene.estimatedDuration} min` : ""}
        </span>
        <div className="group ml-auto flex items-center gap-2">
          <StatusBadge status={SHOT_STATUS[scene.status]} />
          <div className={`flex items-center gap-1 ${revealOnHover}`}>
            <IconButton label={t("shotlist.editScene", { n: scene.number })} className="p-0.5" onClick={onEditScene}>
              <Pencil size={12} aria-hidden="true" />
            </IconButton>
            <IconButton
              label={t("shotlist.deleteScene", { n: scene.number })}
              className="p-0.5 hover:!text-smpte-red"
              onClick={onDeleteScene}
            >
              <Trash2 size={12} aria-hidden="true" />
            </IconButton>
          </div>
          <IconButton label={t("shotlist.addShotTo", { n: scene.number })} onClick={onAddShot}>
            <Plus size={14} aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      {scene.shots.length === 0 ? (
        <p className="px-4 py-4 text-center text-[11px] text-muted">{t("shotlist.noShots")}</p>
      ) : view === "table" ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-xs">
            <thead>
              <tr className="border-b border-border-dim text-left">
                {[t("shotlist.col.details"), t("shotlist.col.shot"), t("shotlist.col.size"), t("shotlist.col.lens"), t("shotlist.col.movement"), t("shotlist.col.description"), t("shotlist.col.people"), t("shotlist.col.equipment"), t("shotlist.col.status"), t("common.actions")].map((h, i) => (
                  <th key={i} scope="col" className="font-mono px-3 py-2 text-[9px] font-medium uppercase tracking-[0.12em] text-muted">
                    {i === 0 || i === 9 ? <span className="sr-only">{h}</span> : h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {scene.shots.map((shot) => (
                <ShotRow
                  key={shot.id}
                  shot={shot}
                  projectId={projectId}
                  expanded={expanded === shot.id}
                  toggle={() => setExpanded(expanded === shot.id ? null : shot.id)}
                  onUpdate={(data) => onUpdateShot(shot.id, data)}
                  onDelete={() => onDeleteShot(shot)}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-2 xl:grid-cols-3">
          {scene.shots.map((shot) => (
            <div key={shot.id} className="rounded-md border border-border bg-surface p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <MonoChip color={SMPTE.cyan}>{shot.shotNumber}</MonoChip>
                <div className="flex items-center gap-2">
                  <StatusBadge status={SHOT_STATUS[shot.status]} />
                  <IconButton label={t("shotlist.deleteShot", { name: shot.shotNumber })} className="hover:!text-smpte-red" onClick={() => onDeleteShot(shot)}>
                    <Trash2 size={12} />
                  </IconButton>
                </div>
              </div>
              <p className="font-display mb-1 text-xs font-semibold">{shot.shotName}</p>
              <p className="mb-3 line-clamp-3 text-[11px] leading-relaxed text-muted">
                {fromRichText(shot.description) || "—"}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                {shot.frameSize ? <MonoChip>{shot.frameSize}</MonoChip> : null}
                {shot.lensSize ? <MonoChip>{shot.lensSize}</MonoChip> : null}
                {shot.cameraMovements.map((m) => (
                  <MonoChip key={m} color={SMPTE.blue}>{enumLabel(m)}</MonoChip>
                ))}
              </div>
              {shot.people.length ? (
                <div className="mt-3 flex gap-1">
                  {shot.people.map((p) => <Avatar key={p.person.id} name={p.person.name} />)}
                </div>
              ) : null}
              <Link
                href={`/projects/${projectId}/slate/${shot.id}`}
                className="font-mono mt-3 inline-flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-smpte-green hover:underline"
              >
                <Clapperboard size={11} aria-hidden="true" /> {t("slate.title")}
              </Link>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const inlineSelect =
  "cursor-pointer rounded-[2px] border border-transparent bg-transparent px-1 py-0.5 text-xs text-text hover:border-border focus:border-smpte-cyan"

function ShotRow({
  shot, projectId, expanded, toggle, onUpdate, onDelete,
}: {
  shot: Shot
  projectId: string
  expanded: boolean
  toggle: () => void
  onUpdate: (data: Record<string, unknown>) => void
  onDelete: () => void
}) {
  const { t } = useI18n()
  const [desc, setDesc] = useState<string | null>(null)
  const [lens, setLens] = useState<string | null>(null)

  return (
    <>
      <tr className="border-b border-border-dim/60 align-middle hover:bg-surface">
        <td className="w-6 px-3 py-2">
          <IconButton
            label={t(expanded ? "shotlist.collapse" : "shotlist.expand", { name: shot.shotNumber })}
            aria-expanded={expanded}
            onClick={toggle}
          >
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </IconButton>
        </td>
        <td className="px-3 py-2">
          <span className="font-mono text-[11px] font-medium" style={{ color: SMPTE.cyan }}>
            {shot.shotNumber}
          </span>
        </td>
        <td className="px-3 py-2">
          <select
            aria-label={t("shotlist.frameSizeOf", { name: shot.shotNumber })}
            className={`font-mono ${inlineSelect}`}
            value={shot.frameSize ?? ""}
            onChange={(e) => onUpdate({ frameSize: e.target.value || null })}
          >
            <option value="">—</option>
            {FRAME_SIZES.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </td>
        <td className="px-3 py-2">
          <input
            aria-label={t("shotlist.lensOf", { name: shot.shotNumber })}
            className={`font-mono w-20 ${inlineSelect}`}
            value={lens ?? shot.lensSize ?? ""}
            placeholder="—"
            onChange={(e) => setLens(e.target.value)}
            onBlur={() => {
              if (lens !== null && lens !== (shot.lensSize ?? "")) onUpdate({ lensSize: lens || null })
              setLens(null)
            }}
          />
        </td>
        <td className="px-3 py-2 text-[11px] text-muted">
          {shot.cameraMovements.map((m) => enumLabel(m)).join(", ") || "—"}
        </td>
        <td className="max-w-72 px-3 py-2">
          <span className="line-clamp-2 text-[11px] leading-snug text-text/85">
            {fromRichText(shot.description) || shot.shotName}
          </span>
        </td>
        <td className="px-3 py-2">
          <div className="flex gap-1">
            {shot.people.length ? shot.people.map((p) => <Avatar key={p.person.id} name={p.person.name} />) : <span className="text-muted">—</span>}
          </div>
        </td>
        <td className="px-3 py-2 text-[10px] text-muted">
          {shot.equipment.map((e) => e.equipment.name).join(", ") || "—"}
        </td>
        <td className="px-3 py-2">
          <select
            aria-label={t("shotlist.statusOf", { name: shot.shotNumber })}
            className={inlineSelect}
            value={shot.status}
            onChange={(e) => onUpdate({ status: e.target.value, filmed: e.target.value === "FILMED" || e.target.value === "APPROVED" })}
            style={{ color: SHOT_STATUS[shot.status]?.color }}
          >
            {STATUSES.map((s) => <option key={s} value={s}>{SHOT_STATUS[s]!.label}</option>)}
          </select>
        </td>
        <td className="px-3 py-2">
          <IconButton label={t("shotlist.deleteShot", { name: shot.shotNumber })} className="hover:!text-smpte-red" onClick={onDelete}>
            <Trash2 size={12} />
          </IconButton>
        </td>
      </tr>
      {expanded ? (
        <tr className="border-b border-border-dim/60 bg-bg-deep/60">
          <td colSpan={10} className="px-6 py-4">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div>
                <SectionLabel label={t("field.description")} />
                <Textarea
                  value={desc ?? fromRichText(shot.description)}
                  onChange={(e) => setDesc(e.target.value)}
                  onBlur={() => {
                    if (desc !== null && desc !== fromRichText(shot.description)) {
                      onUpdate({ description: toRichText(desc) })
                    }
                    setDesc(null)
                  }}
                  aria-label={t("field.description")}
                  placeholder={t("shotlist.descPlaceholder")}
                />
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <SectionLabel label={t("shotlist.production")} color={SMPTE.yellow} />
                  <Link
                    href={`/projects/${projectId}/slate/${shot.id}`}
                    className="font-mono flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-smpte-green hover:underline"
                  >
                    <Clapperboard size={11} aria-hidden="true" /> {t("slate.title")}
                  </Link>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <label className="flex items-center gap-2">
                    <span className="text-muted">{t("shotlist.estDuration")}</span>
                    <input
                      type="number"
                      className={`font-mono w-16 ${inlineSelect} border-border`}
                      defaultValue={shot.estimatedDuration ?? ""}
                      onBlur={(e) => {
                        const v = e.target.value === "" ? null : Number(e.target.value)
                        if (v !== shot.estimatedDuration) onUpdate({ estimatedDuration: v })
                      }}
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="text-muted">{t("shotlist.takes")}</span>
                    <input
                      type="number"
                      className={`font-mono w-14 ${inlineSelect} border-border`}
                      defaultValue={shot.takes ?? ""}
                      onBlur={(e) => {
                        const v = e.target.value === "" ? null : Number(e.target.value)
                        if (v !== shot.takes) onUpdate({ takes: v })
                      }}
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="text-muted">{t("shotlist.selectedTake")}</span>
                    <input
                      type="number"
                      className={`font-mono w-14 ${inlineSelect} border-border`}
                      defaultValue={shot.selectedTake ?? ""}
                      onBlur={(e) => {
                        const v = e.target.value === "" ? null : Number(e.target.value)
                        if (v !== shot.selectedTake) onUpdate({ selectedTake: v })
                      }}
                    />
                  </label>
                </div>
                {shot.props.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {shot.props.map((p) => <MonoChip key={p.prop.id} color={SMPTE.magenta}>{p.prop.name}</MonoChip>)}
                  </div>
                ) : null}
              </div>
            </div>
            <div className="mt-5 border-t border-border-dim pt-4">
              <CommentThread projectId={projectId} entityType="Shot" entityId={shot.id} />
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
}

/* ── Create modals (act / scene / shot) ───────────────────────── */

function CreateModals({
  projectId, modal, close, onDone,
}: {
  projectId: string
  modal: { kind: "act" } | { kind: "scene"; actId: string } | { kind: "shot"; scene: Scene } | null
  close: () => void
  onDone: () => void
}) {
  const { t } = useI18n()
  const [error, setError] = useState<string | null>(null)
  const opts = {
    onSuccess: () => { onDone(); close(); setError(null) },
    onError: (e: unknown) => setError(parseApiError(e)),
  }
  const createAct = trpc.structure.createAct.useMutation(opts)
  const createScene = trpc.structure.createScene.useMutation(opts)
  const createShot = trpc.structure.createShot.useMutation(opts)
  const locations = trpc.locations.list.useQuery({ projectId }, { enabled: modal?.kind === "scene" })

  const [num, setNum] = useState("")
  const [title, setTitle] = useState("")
  const [daylight, setDaylight] = useState("MORNING")
  const [locationId, setLocationId] = useState("")
  const [frameSize, setFrameSize] = useState("")
  const [desc, setDesc] = useState("")

  const reset = () => { setNum(""); setTitle(""); setDesc(""); setFrameSize(""); setLocationId("") }

  if (!modal) return null
  return (
    <Modal
      title={modal.kind === "act" ? t("shotlist.newAct") : modal.kind === "scene" ? t("shotlist.newScene") : t("shotlist.newShot", { n: modal.scene.number })}
      open
      onClose={() => { close(); reset() }}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (modal.kind === "act") {
            createAct.mutate({ projectId, number: Number(num), title: title || undefined })
          } else if (modal.kind === "scene") {
            createScene.mutate({
              projectId, actId: modal.actId, number: num, title,
              daylight: daylight as never, locationId: locationId || null,
            })
          } else {
            createShot.mutate({
              projectId, sceneId: modal.scene.id,
              shotNumber: num || `${modal.scene.number}-${String(modal.scene.shots.length + 1).padStart(2, "0")}`,
              shotName: title,
              frameSize: (frameSize || undefined) as never,
              description: desc ? (toRichText(desc) ?? undefined) : undefined,
            })
          }
          reset()
        }}
      >
        <Field label={modal.kind === "act" ? t("shotlist.actNumber") : modal.kind === "scene" ? t("shotlist.sceneNumber") : t("shotlist.shotNumber")}>
          <Input
            value={num}
            onChange={(e) => setNum(e.target.value)}
            required={modal.kind !== "shot"}
            type={modal.kind === "act" ? "number" : "text"}
            placeholder={modal.kind === "shot" ? t("shotlist.auto") : ""}
            autoFocus
          />
        </Field>
        <Field label={modal.kind === "shot" ? t("shotlist.shotName") : t("field.title")}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} required={modal.kind !== "act"} />
        </Field>
        {modal.kind === "scene" ? (
          <>
            <Field label={t("shotlist.daylight")}>
              <Select value={daylight} onChange={(e) => setDaylight(e.target.value)}>
                {DAYLIGHTS.map((d) => <option key={d} value={d}>{enumLabel(d)}</option>)}
              </Select>
            </Field>
            <Field label={t("shotlist.location")}>
              <Select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                <option value="">{t("shotlist.noLocation")}</option>
                {locations.data?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
            </Field>
          </>
        ) : null}
        {modal.kind === "shot" ? (
          <>
            <Field label={t("shotlist.frameSize")}>
              <Select value={frameSize} onChange={(e) => setFrameSize(e.target.value)}>
                <option value="">—</option>
                {FRAME_SIZES.map((f) => <option key={f} value={f}>{f}</option>)}
              </Select>
            </Field>
            <Field label={t("field.description")}>
              <Textarea value={desc} onChange={(e) => setDesc(e.target.value)} />
            </Field>
          </>
        ) : null}
        <ErrorNote message={error} />
        <Button type="submit" className="w-full" disabled={createAct.isPending || createScene.isPending || createShot.isPending}>
          {t("common.create")}
        </Button>
      </form>
    </Modal>
  )
}

/* ── Edit act / scene ─────────────────────────────────────────── */

function EditStructureModal({
  projectId, target, onClose, onDone,
}: {
  projectId: string
  target: { kind: "act"; act: Act } | { kind: "scene"; scene: Scene }
  onClose: () => void
  onDone: () => void
}) {
  const { t } = useI18n()
  const [error, setError] = useState<string | null>(null)
  const opts = {
    onSuccess: () => { onDone(); onClose() },
    onError: (e: unknown) => setError(parseApiError(e)),
  }
  const updateAct = trpc.structure.updateAct.useMutation(opts)
  const updateScene = trpc.structure.updateScene.useMutation(opts)
  const isScene = target.kind === "scene"
  const locations = trpc.locations.list.useQuery({ projectId }, { enabled: isScene })

  const [num, setNum] = useState(target.kind === "act" ? String(target.act.number) : target.scene.number)
  const [title, setTitle] = useState(target.kind === "act" ? (target.act.title ?? "") : target.scene.title)
  const [daylight, setDaylight] = useState<string>(target.kind === "scene" ? target.scene.daylight : "MORNING")
  const [locationId, setLocationId] = useState(target.kind === "scene" ? (target.scene.location?.id ?? "") : "")
  const [duration, setDuration] = useState(
    target.kind === "scene" && target.scene.estimatedDuration != null ? String(target.scene.estimatedDuration) : ""
  )
  const pending = updateAct.isPending || updateScene.isPending

  return (
    <Modal
      title={
        target.kind === "act"
          ? t("shotlist.editAct", { n: target.act.number })
          : t("shotlist.editScene", { n: target.scene.number })
      }
      open
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (target.kind === "act") {
            updateAct.mutate({ projectId, actId: target.act.id, data: { number: Number(num), title: title || null } })
          } else {
            updateScene.mutate({
              projectId,
              sceneId: target.scene.id,
              data: {
                number: num,
                title,
                daylight: daylight as never,
                locationId: locationId || null,
                estimatedDuration: duration === "" ? null : Number(duration),
              },
            })
          }
        }}
      >
        <Field label={isScene ? t("shotlist.sceneNumber") : t("shotlist.actNumber")}>
          <Input
            value={num}
            onChange={(e) => setNum(e.target.value)}
            required
            type={isScene ? "text" : "number"}
            min={isScene ? undefined : 1}
            autoFocus
          />
        </Field>
        <Field label={t("field.title")}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} required={isScene} />
        </Field>
        {isScene ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("shotlist.daylight")}>
                <Select value={daylight} onChange={(e) => setDaylight(e.target.value)}>
                  {DAYLIGHTS.map((d) => <option key={d} value={d}>{enumLabel(d)}</option>)}
                </Select>
              </Field>
              <Field label={t("shotlist.estMinutes")}>
                <Input type="number" min={0} value={duration} onChange={(e) => setDuration(e.target.value)} />
              </Field>
            </div>
            <Field label={t("shotlist.location")}>
              <Select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                <option value="">{t("shotlist.noLocation")}</option>
                {locations.data?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
            </Field>
          </>
        ) : null}
        <ErrorNote message={error} />
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? t("common.saving") : t("common.saveChanges")}
        </Button>
      </form>
    </Modal>
  )
}
