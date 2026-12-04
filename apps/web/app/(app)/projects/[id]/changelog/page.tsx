"use client"

import { use, useState } from "react"
import { trpc } from "@/lib/trpc"
import { Avatar, Button, Card, MonoChip, Select, EmptyState, QueryState } from "@/components/ui"
import { useI18n } from "@/lib/i18n"
import { SMPTE, enumLabel } from "@/lib/theme"

const ACTION_COLOR: Record<string, string> = {
  CREATED: SMPTE.green,
  UPDATED: SMPTE.yellow,
  DELETED: SMPTE.red,
  RESTORED: SMPTE.cyan,
}

const ENTITY_TYPES = ["Project", "Act", "Scene", "Shot", "Person", "Location", "Prop", "Equipment", "ProductionDay", "Task", "Styling", "Shotlist"]

type Diff = { op: string; path: string; value?: unknown; oldValue?: unknown }[]

export default function ChangelogPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params)
  const { t, tp, fmtDate } = useI18n()
  const [entityType, setEntityType] = useState("")
  const query = trpc.changelog.list.useInfiniteQuery(
    { projectId, entityType: entityType || undefined, limit: 30 },
    { getNextPageParam: (last) => last.nextCursor }
  )

  const entries = query.data?.pages.flatMap((p) => p.entries) ?? []

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-lg font-bold uppercase tracking-[0.15em]">{t("nav.changelog")}</h1>
        <Select
          aria-label={t("changelog.filter")}
          value={entityType}
          onChange={(e) => setEntityType(e.target.value)}
          className="!w-44"
        >
          <option value="">{t("changelog.allEntities")}</option>
          {ENTITY_TYPES.map((et) => <option key={et} value={et}>{enumLabel(et)}</option>)}
        </Select>
      </div>

      {!query.data ? (
        <QueryState query={query} />
      ) : entries.length === 0 ? (
        <EmptyState title={t("changelog.empty")} hint={t("changelog.emptyHint")} />
      ) : (
        <Card className="!p-0">
          <ul className="divide-y divide-border-dim">
            {entries.map((c) => {
              const diff = (c.diff as Diff | null) ?? []
              return (
                <li key={c.id} className="px-4 py-3 sm:px-5">
                  <div className="flex items-center gap-3">
                    <Avatar name={c.user?.name ?? t("common.system")} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs">
                        <span className="font-medium">{c.user?.name ?? t("common.system")}</span>{" "}
                        <span style={{ color: ACTION_COLOR[c.action] }}>{t(`action.${c.action}`)}</span>{" "}
                        <span className="text-muted">{enumLabel(c.entityType)}</span>
                      </p>
                      {c.namedVersion ? (
                        <div className="mt-1"><MonoChip color={SMPTE.white}>◆ {c.namedVersion}</MonoChip></div>
                      ) : null}
                      {c.note ? <p className="mt-1 text-[11px] italic text-muted">“{c.note}”</p> : null}
                    </div>
                    <span className="font-mono shrink-0 text-[10px] text-muted">{fmtDate(c.timestamp)}</span>
                  </div>
                  {diff.length > 0 ? (
                    <div className="mt-2 space-y-0.5 break-all pl-8">
                      {diff.slice(0, 6).map((op, i) => (
                        <p key={i} className="font-mono text-[10px] text-muted">
                          <span className="text-smpte-cyan">{op.path.slice(1)}</span>
                          {"oldValue" in op ? (
                            <>
                              : <span className="text-smpte-red line-through">{shortVal(op.oldValue)}</span>
                              {" → "}
                            </>
                          ) : ": "}
                          <span className="text-smpte-green">{shortVal(op.value)}</span>
                        </p>
                      ))}
                      {diff.length > 6 ? (
                        <p className="font-mono text-[10px] text-muted">{tp("changelog.moreFields", diff.length - 6)}</p>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      {query.hasNextPage ? (
        <div className="mt-4 text-center">
          <Button variant="ghost" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>
            {query.isFetchingNextPage ? t("common.loading") : t("common.loadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function shortVal(v: unknown): string {
  if (v === null || v === undefined) return "—"
  const s = typeof v === "object" ? JSON.stringify(v) : String(v)
  return s.length > 42 ? s.slice(0, 42) + "…" : s
}
