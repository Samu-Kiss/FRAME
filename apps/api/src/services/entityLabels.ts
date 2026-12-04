import type { PrismaClientType } from "@frame/db"

/**
 * Display info for changelog rows: a human label (name/title) and, when the
 * entity has a page, the project-relative path to it. Language-neutral —
 * the web app adds the translated entity type. Deleted entities simply get
 * no label.
 */
export interface EntityLabel {
  label: string
  /** e.g. "/people/<id>" — relative to /projects/<projectId> */
  path?: string
  /** For ProductionDay: the ISO date, formatted by the client. */
  date?: string
}

interface EntryRef {
  entityType: string
  entityId: string
}

const ids = (entries: EntryRef[], type: string) => [
  ...new Set(entries.filter((e) => e.entityType === type).map((e) => e.entityId)),
]

/** Batch-resolves labels for a page of changelog entries (one query per entity type present). */
export async function resolveEntityLabels(
  prisma: PrismaClientType,
  projectId: string,
  entries: EntryRef[],
): Promise<Map<string, EntityLabel>> {
  const out = new Map<string, EntityLabel>()
  const key = (type: string, id: string) => `${type}:${id}`
  const has = (type: string) => entries.some((e) => e.entityType === type)
  const where = (type: string) => ({ id: { in: ids(entries, type) }, projectId })

  const jobs: Promise<void>[] = []
  const add = <T>(type: string, load: () => Promise<T[]>, map: (row: T) => [string, EntityLabel]) => {
    if (!has(type)) return
    jobs.push(
      load().then((rows) => {
        for (const row of rows) {
          const [id, label] = map(row)
          out.set(key(type, id), label)
        }
      }),
    )
  }

  add("Project", () => prisma.project.findMany({ where: { id: projectId }, select: { id: true, title: true } }), (r) => [
    r.id,
    { label: r.title, path: "/settings" },
  ])
  add("Act", () => prisma.act.findMany({ where: where("Act"), select: { id: true, number: true, title: true } }), (r) => [
    r.id,
    { label: r.title ? `${r.number} · ${r.title}` : String(r.number), path: "/shotlist" },
  ])
  add("Scene", () => prisma.scene.findMany({ where: where("Scene"), select: { id: true, number: true, title: true } }), (r) => [
    r.id,
    { label: `${r.number} · ${r.title}`, path: "/shotlist" },
  ])
  add("Shot", () => prisma.shot.findMany({ where: where("Shot"), select: { id: true, shotNumber: true, shotName: true } }), (r) => [
    r.id,
    { label: `${r.shotNumber} · ${r.shotName}`, path: "/shotlist" },
  ])
  add("Person", () => prisma.person.findMany({ where: where("Person"), select: { id: true, name: true } }), (r) => [
    r.id,
    { label: r.name, path: `/people/${r.id}` },
  ])
  add("Location", () => prisma.location.findMany({ where: where("Location"), select: { id: true, name: true } }), (r) => [
    r.id,
    { label: r.name, path: "/locations" },
  ])
  add("Prop", () => prisma.prop.findMany({ where: where("Prop"), select: { id: true, name: true } }), (r) => [
    r.id,
    { label: r.name, path: "/props" },
  ])
  add("Styling", () => prisma.styling.findMany({ where: where("Styling"), select: { id: true, lookName: true } }), (r) => [
    r.id,
    { label: r.lookName, path: "/stylings" },
  ])
  add("Equipment", () => prisma.equipment.findMany({ where: where("Equipment"), select: { id: true, name: true } }), (r) => [
    r.id,
    { label: r.name, path: "/equipment" },
  ])
  add(
    "ProductionDay",
    () => prisma.productionDay.findMany({ where: where("ProductionDay"), select: { id: true, date: true } }),
    (r) => [r.id, { label: r.date.toISOString().slice(0, 10), date: r.date.toISOString(), path: `/schedule/${r.id}` }],
  )
  add("Task", () => prisma.task.findMany({ where: where("Task"), select: { id: true, title: true } }), (r) => [
    r.id,
    { label: r.title, path: "/people" },
  ])
  add("BudgetItem", () => prisma.budgetItem.findMany({ where: where("BudgetItem"), select: { id: true, label: true } }), (r) => [
    r.id,
    { label: r.label, path: "/budget" },
  ])
  add(
    "ScheduleBlock",
    () =>
      prisma.scheduleBlock.findMany({
        where: { id: { in: ids(entries, "ScheduleBlock") }, productionDay: { projectId } },
        select: { id: true, label: true, productionDayId: true },
      }),
    (r) => [r.id, { label: r.label, path: `/schedule/${r.productionDayId}` }],
  )

  await Promise.all(jobs)
  return out
}

/** Attaches `entity` (label/path) to each entry. */
export async function withEntityLabels<T extends EntryRef>(
  prisma: PrismaClientType,
  projectId: string,
  entries: T[],
): Promise<(T & { entity: EntityLabel | null })[]> {
  const labels = await resolveEntityLabels(prisma, projectId, entries).catch((err: unknown) => {
    // labels are cosmetic — never fail the feed because of them
    console.error("[changelog] label lookup failed:", err)
    return new Map<string, EntityLabel>()
  })
  return entries.map((e) => ({ ...e, entity: labels.get(`${e.entityType}:${e.entityId}`) ?? null }))
}
