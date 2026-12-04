"use client"

import { use, useCallback, useEffect, useRef, useState } from "react"
import { Download, RotateCw, Sparkles, Wand2 } from "lucide-react"
import { useEditor, EditorContent } from "@tiptap/react"
import Document from "@tiptap/extension-document"
import Text from "@tiptap/extension-text"
import History from "@tiptap/extension-history"
import { trpc } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import { useDocumentTitle, useI18n } from "@/lib/i18n"
import { Button, Card, ErrorNote, Modal, MonoChip, QueryState, SectionLabel, Spinner } from "@/components/ui"
import { ScreenplayBlock, SCREENPLAY_TYPES, type ScreenplayType } from "@/lib/screenplay"
import { GREY, SMPTE, enumLabel } from "@/lib/theme"
import { ExportProgress, ExportReadyNote, exportPendingLabel, useExport } from "@/components/export"

const ScriptDoc = Document.extend({ content: "screenplayBlock+" })

/** Debounce between the last keystroke and the autosave. */
const SAVE_DELAY_MS = 1200

type SaveState = "saved" | "saving" | "dirty" | "error"

export default function ScriptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params)
  const { t } = useI18n()
  useDocumentTitle(t("nav.script"))
  const script = trpc.script.get.useQuery({ projectId })

  // The editor mounts only once the content is here — no setContent race.
  if (!script.data) return <QueryState query={script} />
  return <ScriptEditor key={script.data.id} projectId={projectId} initialContent={script.data.content} />
}

function ScriptEditor({
  projectId,
  initialContent,
}: {
  projectId: string
  initialContent: unknown
}) {
  const { t } = useI18n()
  const utils = trpc.useUtils()
  const [error, setError] = useState<string | null>(null)
  const [saved, setSavedState] = useState<SaveState>("saved")
  const savedRef = useRef<SaveState>("saved")
  const setSaved = (s: SaveState) => {
    savedRef.current = s
    setSavedState(s)
  }
  const [activeType, setActiveType] = useState<ScreenplayType>("sceneHeading")
  const [breakdownOpen, setBreakdownOpen] = useState(false)
  const [aiBreakdownOpen, setAiBreakdownOpen] = useState(false)
  // AI breakdown is offered when the API has a key AND the owner's plan includes
  // it; with a key but no plan access we show a disabled Pro upsell instead.
  const capabilities = trpc.breakdown.capabilities.useQuery({ projectId }, { staleTime: 5 * 60_000 })
  const aiAvailable = capabilities.data?.ai ?? false
  const aiUpsell = !!capabilities.data?.aiConfigured && !capabilities.data.aiPlanAllowed

  /* ── Autosave ──
     Edits are debounced; the pending save is FLUSHED (not dropped) on
     unmount (route change), on pagehide, and after a failure via Retry.
     `seq` ties a response to the latest edit so a slow save can't mark
     newer edits as saved. */
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<Record<string, unknown> | null>(null)
  const seq = useRef(0)
  const mounted = useRef(true)

  const persist = useCallback(
    (content: Record<string, unknown>) => {
      const mySeq = ++seq.current
      if (mounted.current) setSaved("saving")
      utils.client.script.update
        .mutate({ projectId, content })
        .then(() => {
          // keep the cached script in step, so remounting the page shows these edits
          utils.script.get.setData({ projectId }, (old) => (old ? { ...old, content: content as never } : old))
          if (!mounted.current || mySeq !== seq.current || pending.current) return
          setError(null)
          setSaved("saved")
        })
        .catch((e: unknown) => {
          if (!mounted.current || mySeq !== seq.current) return
          // keep the content so Retry (or the next edit) re-sends it
          if (!pending.current) pending.current = content
          setError(parseApiError(e))
          setSaved("error")
        })
    },
    [projectId, utils] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const flush = useCallback(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    const content = pending.current
    if (!content) return
    pending.current = null
    persist(content)
  }, [persist])

  const requestExport = useExport({ projectId, onError: setError })

  const editor = useEditor({
    extensions: [ScriptDoc, Text, History, ScreenplayBlock],
    content: initialContent as never,
    immediatelyRender: false,
    onUpdate({ editor }) {
      pending.current = editor.getJSON() as Record<string, unknown>
      setSaved("dirty")
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(flush, SAVE_DELAY_MS)
    },
    onSelectionUpdate({ editor }) {
      const type = editor.state.selection.$from.parent.attrs.blockType as ScreenplayType | undefined
      if (type) setActiveType(type)
    },
  })

  useEffect(() => {
    mounted.current = true
    // Leaving the tab/page: send what's pending right away. Closing with
    // unsaved or in-flight changes asks for confirmation.
    const onPageHide = () => flush()
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (savedRef.current === "saved") return
      flush()
      e.preventDefault()
      e.returnValue = ""
    }
    window.addEventListener("pagehide", onPageHide)
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => {
      window.removeEventListener("pagehide", onPageHide)
      window.removeEventListener("beforeunload", onBeforeUnload)
      // unmount (in-app navigation): flush, don't drop, the pending save
      mounted.current = false
      flush()
    }
  }, [flush])

  const retry = () => {
    const content = pending.current ?? (editor?.getJSON() as Record<string, unknown> | undefined)
    if (!content) return
    pending.current = content
    flush()
  }

  const statusColor =
    saved === "saved" ? SMPTE.green : saved === "saving" ? SMPTE.yellow : saved === "dirty" ? SMPTE.yellow : SMPTE.red

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-lg font-bold uppercase tracking-[0.15em]">{t("nav.script")}</h1>
          <span role="status" className="font-mono text-[10px] uppercase tracking-wider" style={{ color: statusColor }}>
            {saved === "saved"
              ? t("common.saved")
              : saved === "saving"
                ? t("common.saving")
                : saved === "dirty"
                  ? t("script.unsaved")
                  : t("script.saveFailed")}
          </span>
          {saved === "error" ? (
            <button
              type="button"
              onClick={retry}
              className="font-mono flex cursor-pointer items-center gap-1 text-[10px] uppercase tracking-wider text-smpte-cyan hover:underline"
            >
              <RotateCw size={10} aria-hidden="true" /> {t("common.retry")}
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={() => setBreakdownOpen(true)}>
            <span className="flex items-center gap-1.5"><Wand2 size={12} aria-hidden="true" /> {t("script.autoBreakdown")}</span>
          </Button>
          {aiAvailable ? (
            <Button variant="ghost" onClick={() => setAiBreakdownOpen(true)}>
              <span className="flex items-center gap-1.5"><Sparkles size={12} aria-hidden="true" /> {t("script.aiBreakdown")}</span>
            </Button>
          ) : aiUpsell ? (
            <span title={t("script.aiProHint")}>
              <Button variant="ghost" disabled aria-describedby="ai-pro-hint">
                <span className="flex items-center gap-1.5"><Sparkles size={12} aria-hidden="true" /> {t("script.aiBreakdownPro")}</span>
              </Button>
              <span id="ai-pro-hint" className="sr-only">{t("script.aiProHint")}</span>
            </span>
          ) : null}
          <Button
            variant="ghost"
            disabled={requestExport.isPending}
            onClick={() => requestExport.mutate({ projectId, type: "SCRIPT", format: "pdf" })}
          >
            <span className="flex items-center gap-1.5">
              <Download size={12} aria-hidden="true" />{" "}
              {requestExport.isPending ? exportPendingLabel(t("common.generating"), requestExport.progress) : t("script.pdf")}
            </span>
          </Button>
          {requestExport.isPending ? (
            <ExportProgress label={t("export.generatingName", { name: t("script.pdf") })} progress={requestExport.progress} />
          ) : null}
        </div>
      </div>

      <BreakdownModal projectId={projectId} mode="rules" open={breakdownOpen} onClose={() => setBreakdownOpen(false)} />
      {aiAvailable ? (
        <BreakdownModal projectId={projectId} mode="ai" open={aiBreakdownOpen} onClose={() => setAiBreakdownOpen(false)} />
      ) : null}

      {/* Block type toolbar — Tab cycles, Ctrl+1..6 jumps */}
      <div className="mb-4 flex flex-wrap gap-1.5" role="toolbar" aria-label={t("script.blockType")}>
        {SCREENPLAY_TYPES.map((type, i) => (
          <button
            key={type}
            type="button"
            aria-pressed={activeType === type}
            className={`font-mono cursor-pointer rounded-[3px] border px-2.5 py-1 text-[10px] uppercase tracking-wider transition-colors ${
              activeType === type
                ? "border-smpte-cyan/60 bg-smpte-cyan/10 text-smpte-cyan"
                : "border-border text-muted hover:border-muted hover:text-text"
            }`}
            title={`Ctrl+${i + 1}`}
            onClick={() => {
              editor?.chain().focus().setScreenplayType(type).run()
              setActiveType(type)
            }}
          >
            {t(`screenplay.${type}`)}
          </button>
        ))}
        <span className="font-mono ml-auto self-center text-[9px] text-muted">{t("script.keyHint")}</span>
      </div>

      <ErrorNote message={error} />
      <ExportReadyNote url={requestExport.readyUrl} onDismiss={requestExport.dismissReady} />

      <div className="screenplay rounded-md border border-border bg-bg-deep px-4 py-8 sm:px-10">
        <EditorContent editor={editor} aria-label={t("nav.script")} />
      </div>
    </div>
  )
}

/* ── Auto-breakdown: parse the script into draft scenes + characters ── */

const ELEMENT_KEYS = ["props", "wardrobe", "vehicles", "sfx", "makeup", "extras"] as const

function BreakdownModal({
  projectId,
  mode,
  open,
  onClose,
}: {
  projectId: string
  mode: "rules" | "ai"
  open: boolean
  onClose: () => void
}) {
  const { t, tp } = useI18n()
  const utils = trpc.useUtils()
  const isAi = mode === "ai"
  // Rules: a cheap query. AI: a mutation (slow + billed) — run once when the
  // modal first opens, kept until the user explicitly re-runs it or applies it.
  const rulesPreview = trpc.breakdown.preview.useQuery({ projectId }, { enabled: open && !isAi })
  const aiPreview = trpc.breakdown.previewAi.useMutation()
  const runAi = aiPreview.mutate
  const aiStarted = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [createScenes, setCreateScenes] = useState(true)
  const [createCharacters, setCreateCharacters] = useState(true)
  const [done, setDone] = useState<{ scenesCreated: number; charactersCreated: number } | null>(null)

  // (Re)opening starts fresh: no stale "done" screen, error or checkbox state.
  useEffect(() => {
    if (!open) return
    setDone(null)
    setError(null)
    setCreateScenes(true)
    setCreateCharacters(true)
  }, [open])

  useEffect(() => {
    if (isAi && open && !aiStarted.current) {
      aiStarted.current = true
      runAi({ projectId })
    }
  }, [isAi, open, projectId, runAi])

  const preview = isAi
    ? {
        data: aiPreview.data,
        error: aiPreview.error,
        isLoading: aiPreview.isPending || aiPreview.isIdle,
        isRefetching: false,
        refetch: () => runAi({ projectId }),
      }
    : {
        data: rulesPreview.data,
        error: rulesPreview.error,
        isLoading: rulesPreview.isLoading,
        isRefetching: rulesPreview.isRefetching,
        refetch: () => void rulesPreview.refetch(),
      }
  const aiFellBack = isAi && preview.data?.source === "rules"
  const previewError = preview.error ? parseApiError(preview.error) : null

  const apply = trpc.breakdown.applyBreakdown.useMutation({
    onSuccess: (r) => {
      setDone(r)
      utils.structure.tree.invalidate({ projectId })
      utils.persons.list.invalidate({ projectId })
      // the preview's "exists" flags are stale now: refresh on next open
      utils.breakdown.preview.invalidate({ projectId })
      aiStarted.current = false
    },
    onError: (e) => setError(parseApiError(e)),
  })

  const scenes = preview.data?.scenes ?? []
  const characters = preview.data?.characters ?? []
  const newScenes = scenes.filter((s) => !s.exists).length
  const newChars = characters.filter((c) => !c.exists).length
  const nothingToCreate = (createScenes ? newScenes : 0) + (createCharacters ? newChars : 0) === 0

  return (
    <Modal title={isAi ? t("script.aiBreakdown") : t("script.autoBreakdown")} open={open} onClose={onClose} wide>
      {done ? (
        <div className="space-y-4 text-center" role="status">
          <p className="font-display text-sm font-bold" style={{ color: SMPTE.green }}>
            {t("breakdown.created", {
              scenes: tp("count.scenes", done.scenesCreated),
              characters: tp("count.characters", done.charactersCreated),
            })}
          </p>
          <p className="text-[11px] text-muted">{t("breakdown.findThem")}</p>
          <Button onClick={onClose} className="w-full">{t("breakdown.done")}</Button>
        </div>
      ) : preview.isLoading || preview.isRefetching ? (
        <div>
          <Spinner />
          {isAi ? <p className="-mt-14 pb-6 text-center text-[11px] text-muted">{t("breakdown.aiWorking")}</p> : null}
        </div>
      ) : previewError ? (
        <div className="space-y-3">
          <ErrorNote message={previewError} />
          <Button variant="ghost" onClick={() => preview.refetch()}>{t("common.retry")}</Button>
        </div>
      ) : scenes.length === 0 && characters.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted">
          {t("breakdown.noHeadings")} <span className="font-mono text-smpte-cyan">INT. ROOFTOP - NIGHT</span>
        </p>
      ) : (
        <div className="space-y-5">
          {isAi && !aiFellBack ? (
            <div className="flex items-start justify-between gap-3">
              <p className="text-[11px] text-muted">{t("breakdown.aiIntro")}</p>
              <Button variant="ghost" className="shrink-0" onClick={() => preview.refetch()}>
                {t("breakdown.rerun")}
              </Button>
            </div>
          ) : (
            <p className="text-[11px] text-muted">{t("breakdown.rulesIntro")}</p>
          )}
          {aiFellBack ? (
            <p className="rounded-[3px] border border-smpte-yellow/40 bg-smpte-yellow/10 px-3 py-2 text-xs text-smpte-yellow">
              {t("breakdown.aiFallback")}
            </p>
          ) : null}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <SectionLabel
                label={t("breakdown.scenesHeader", { total: scenes.length, count: newScenes })}
                color={SMPTE.blue}
              />
              <div className="max-h-52 space-y-1 overflow-y-auto">
                {scenes.map((s, i) => (
                  <Card key={i} className="!p-2.5">
                    <div className="flex items-center gap-2">
                      {s.intExt ? <MonoChip color={SMPTE.cyan}>{s.intExt}</MonoChip> : null}
                      <span className="font-display text-[11px] font-semibold">{s.location}</span>
                      <MonoChip color={GREY}>{enumLabel(s.daylight)}</MonoChip>
                      {s.exists ? (
                        <span className="font-mono ml-auto text-[9px] text-muted">{t("breakdown.exists")}</span>
                      ) : (
                        <span className="font-mono ml-auto text-[9px] text-smpte-green">{t("breakdown.new")}</span>
                      )}
                    </div>
                    {s.characters.length ? (
                      <p className="mt-1 text-[10px] text-muted">{s.characters.join(", ")}</p>
                    ) : null}
                    {ELEMENT_KEYS.map((key) => {
                      const items = s[key]
                      return items?.length ? (
                        <p key={key} className="mt-0.5 text-[10px] text-muted">
                          <span className="font-mono uppercase">{t(`breakdown.el.${key}`)}:</span> {items.join(", ")}
                        </p>
                      ) : null
                    })}
                  </Card>
                ))}
              </div>
            </div>
            <div>
              <SectionLabel
                label={t("breakdown.charactersHeader", { total: characters.length, count: newChars })}
                color={SMPTE.yellow}
              />
              <div className="flex max-h-52 flex-wrap gap-1.5 overflow-y-auto">
                {characters.map((c) => (
                  <MonoChip key={c.name} color={c.exists ? GREY : SMPTE.yellow}>{c.name}</MonoChip>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2 border-t border-border-dim pt-3">
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={createScenes} onChange={(e) => setCreateScenes(e.target.checked)} />
              {tp("breakdown.createScenes", newScenes)}
            </label>
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={createCharacters} onChange={(e) => setCreateCharacters(e.target.checked)} />
              {tp("breakdown.createCharacters", newChars)}
            </label>
          </div>

          <ErrorNote message={error} />
          {nothingToCreate ? <p className="text-[11px] text-muted">{t("breakdown.nothingNew")}</p> : null}
          <Button
            className="w-full"
            disabled={apply.isPending || nothingToCreate}
            onClick={() =>
              apply.mutate(
                preview.data?.source === "ai"
                  ? // apply exactly what was reviewed — no second AI call
                    { projectId, createScenes, createCharacters, mode: "ai", result: preview.data.result }
                  : { projectId, createScenes, createCharacters, mode: "rules" }
              )
            }
          >
            {apply.isPending ? t("breakdown.applying") : t("breakdown.apply")}
          </Button>
        </div>
      )}
    </Modal>
  )
}
