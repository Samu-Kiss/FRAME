"use client"

import { use, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Download, Save } from "lucide-react"
import { trpc, type RouterOutputs } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import { Button, ErrorNote, MonoChip, QueryState, SectionLabel } from "@/components/ui"
import { useI18n } from "@/lib/i18n"
import { SMPTE, SMPTE_LIST } from "@/lib/theme"
import { ExportReadyNote, exportPendingLabel, useExport } from "@/components/export"

type Resolved = RouterOutputs["slate"]["resolve"]
type FieldCfg = Resolved["config"]["fields"][number]

const BIG_KEYS = ["scene", "shot", "take"]

export default function SlatePage({ params }: { params: Promise<{ id: string; shotId: string }> }) {
  const { id: projectId, shotId } = use(params)
  const resolved = trpc.slate.resolve.useQuery({ projectId, shotId })
  if (!resolved.data) return <QueryState query={resolved} />
  return <SlateEditor key={shotId} projectId={projectId} shotId={shotId} initial={resolved.data} />
}

function SlateEditor({
  projectId, shotId, initial,
}: {
  projectId: string
  shotId: string
  initial: Resolved
}) {
  const { t } = useI18n()
  const [fields, setFields] = useState<FieldCfg[]>(initial.config.fields)
  const [error, setError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [autoValues, setAutoValues] = useState<Record<string, string>>({})

  useEffect(() => {
    const map: Record<string, string> = {}
    initial.fields.forEach((f) => { if (f.valueSource === "auto") map[f.fieldKey] = f.value })
    setAutoValues(map)
  }, [initial])

  const save = trpc.slate.saveConfig.useMutation({
    onSuccess: (data) => {
      setDirty(false)
      const map: Record<string, string> = {}
      data.fields.forEach((f) => { if (f.valueSource === "auto") map[f.fieldKey] = f.value })
      setAutoValues(map)
    },
    onError: (e) => setError(parseApiError(e)),
  })
  const requestExport = useExport({ projectId, onError: setError })

  const patch = (i: number, data: Partial<FieldCfg>) => {
    setFields((f) => f.map((x, idx) => (idx === i ? { ...x, ...data } : x)))
    setDirty(true)
  }

  // Live preview values follow the local (unsaved) config
  const preview = fields
    .filter((f) => f.enabled !== false)
    .map((f) => ({
      ...f,
      value: f.valueSource === "manual" ? (f.manualValue ?? "") : (autoValues[f.fieldKey] ?? "—"),
    }))
  const big = preview.filter((f) => BIG_KEYS.includes(f.fieldKey))
  const rest = preview.filter((f) => !BIG_KEYS.includes(f.fieldKey))

  return (
    <div>
      <Link href={`/projects/${projectId}/shotlist`} className="mb-4 inline-flex items-center gap-1.5 text-xs text-muted hover:text-text">
        <ArrowLeft size={12} aria-hidden="true" /> {t("nav.shotlist")}
      </Link>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-lg font-bold uppercase tracking-[0.15em]">
          {t("slate.title")} — <span className="font-mono text-smpte-cyan">{initial.shotNumber}</span>
        </h1>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost"
            disabled={!dirty || save.isPending}
            onClick={() => save.mutate({ projectId, shotId, config: { enabled: true, layout: initial.config.layout, fields } })}
          >
            <span className="flex items-center gap-1.5"><Save size={12} aria-hidden="true" /> {save.isPending ? t("common.saving") : dirty ? t("slate.saveConfig") : t("common.saved")}</span>
          </Button>
          <Button
            variant="ghost"
            disabled={requestExport.isPending}
            onClick={() => requestExport.mutate({ projectId, type: "SLATE_PDF", entityId: shotId, format: "pdf" })}
          >
            <span className="flex items-center gap-1.5">
              <Download size={12} aria-hidden="true" />{" "}
              {requestExport.isPending && requestExport.variables?.type === "SLATE_PDF"
                ? exportPendingLabel("PDF…", requestExport.progress)
                : "PDF"}
            </span>
          </Button>
          <Button
            disabled={requestExport.isPending}
            onClick={() => requestExport.mutate({ projectId, type: "SLATE_PNG", entityId: shotId, format: "png" })}
          >
            <span className="flex items-center gap-1.5"><Download size={12} aria-hidden="true" /> {requestExport.isPending && requestExport.variables?.type === "SLATE_PNG"
              ? exportPendingLabel(t("slate.rendering"), requestExport.progress)
              : t("slate.pngOverlay")}</span>
          </Button>
        </div>
      </div>

      <ErrorNote message={error} />
      <ExportReadyNote url={requestExport.readyUrl} onDismiss={requestExport.dismissReady} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        {/* Config table */}
        <div className="xl:col-span-2">
          <SectionLabel label={t("slate.fields")} color={SMPTE.green} />
          <div className="space-y-1.5">
            {fields.map((f, i) => (
              <div key={f.fieldKey + i} className="flex items-center gap-2 rounded-[3px] border border-border-dim bg-surface-2 px-3 py-2">
                <input
                  type="checkbox"
                  checked={f.enabled !== false}
                  onChange={(e) => patch(i, { enabled: e.target.checked })}
                  title={t("slate.showOnSlate")}
                  aria-label={t("slate.showField", { name: f.label })}
                />
                <input
                  aria-label={t("slate.fieldLabel")}
                  className="font-mono w-24 rounded-[2px] border border-transparent bg-transparent px-1 py-0.5 text-[10px] uppercase tracking-wider text-muted hover:border-border focus:border-smpte-cyan"
                  value={f.label}
                  onChange={(e) => patch(i, { label: e.target.value })}
                />
                <select
                  aria-label={t("slate.valueSource", { name: f.label })}
                  className="cursor-pointer rounded-[2px] border border-border-dim bg-transparent px-1 py-0.5 text-[10px] text-muted"
                  value={f.valueSource}
                  onChange={(e) => patch(i, { valueSource: e.target.value as "auto" | "manual" })}
                >
                  <option value="auto">{t("slate.auto")}</option>
                  <option value="manual">{t("slate.manual")}</option>
                </select>
                {f.valueSource === "manual" ? (
                  <input
                    aria-label={t("slate.value", { name: f.label })}
                    className="font-mono min-w-0 flex-1 rounded-[2px] border border-border bg-bg-deep px-2 py-0.5 text-[11px] focus:border-smpte-cyan"
                    value={f.manualValue ?? ""}
                    placeholder={t("slate.valuePlaceholder")}
                    onChange={(e) => patch(i, { manualValue: e.target.value })}
                  />
                ) : (
                  <span className="font-mono min-w-0 flex-1 truncate text-right text-[11px] text-text/80">
                    {autoValues[f.fieldKey] ?? "—"}
                  </span>
                )}
              </div>
            ))}
          </div>
          <p className="mt-3 text-[10px] text-muted">{t("slate.hint")}</p>
        </div>

        {/* Live preview */}
        <div className="xl:col-span-3">
          <SectionLabel label={t("slate.preview")} color={SMPTE.cyan} />
          <div className="overflow-hidden rounded-md border border-border" style={{ background: "#0A0A0A" }}>
            <div className="flex" style={{ height: 8 }}>
              {SMPTE_LIST.map((c, i) => <div key={i} style={{ flex: 1, background: c }} />)}
            </div>
            <div className="p-4 sm:p-7">
              <div className="mb-6 flex flex-wrap gap-3">
                {big.map((f) => (
                  <div key={f.fieldKey} className="flex-1 rounded-md border-2 border-[#3A3A3A] px-4 py-3">
                    <div className="font-mono text-[9px] uppercase tracking-[0.25em] text-[#8A8A8A]">{f.label}</div>
                    <div className="font-mono mt-1 text-4xl font-bold text-text">{f.value}</div>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-x-8 gap-y-2.5 sm:grid-cols-2">
                {rest.map((f) => (
                  <div key={f.fieldKey} className="flex items-baseline justify-between border-b border-[#222] pb-1.5">
                    <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#8A8A8A]">{f.label}</span>
                    <span className="font-mono text-sm font-bold text-text">{f.value}</span>
                  </div>
                ))}
              </div>
              <div className="mt-6 flex items-center justify-between">
                <MonoChip color="#4A4A4A">FRAME</MonoChip>
                <MonoChip color="#4A4A4A">PRODUCTION SLATE</MonoChip>
              </div>
            </div>
            <div className="flex" style={{ height: 8 }}>
              {SMPTE_LIST.map((c, i) => <div key={i} style={{ flex: 1, background: c }} />)}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
