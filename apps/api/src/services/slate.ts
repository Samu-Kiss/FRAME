import { prisma } from "@frame/db"
import { notFound } from "./errors.js"

// SlateConfig resolver (§4.11): auto fields pull from the linked data,
// manual fields echo what the user typed. Pure data — the PDF/PNG/preview
// renderers all consume the same resolved list.

export type SlateFieldKey =
  | "production" | "director" | "dop" | "date" | "scene" | "shot" | "take"
  | "roll" | "camera" | "lens" | "filter" | "fps" | "format" | "custom"

export interface SlateFieldConfig {
  fieldKey: SlateFieldKey
  label: string
  valueSource: "auto" | "manual"
  autoRef?: string
  manualValue?: string
  enabled?: boolean
}

export interface SlateConfig {
  enabled: boolean
  layout: "standard" | "minimal" | "custom"
  fields: SlateFieldConfig[]
}

export interface ResolvedSlateField {
  fieldKey: string
  label: string
  value: string
  valueSource: "auto" | "manual"
  enabled: boolean
}

// Standard slate (§4.11 table) — the default when a shot has no config yet.
export const DEFAULT_SLATE_CONFIG: SlateConfig = {
  enabled: true,
  layout: "standard",
  fields: [
    { fieldKey: "production", label: "Production", valueSource: "auto", enabled: true },
    { fieldKey: "director", label: "Director", valueSource: "auto", enabled: true },
    { fieldKey: "dop", label: "D.O.P.", valueSource: "auto", enabled: true },
    { fieldKey: "date", label: "Date", valueSource: "auto", enabled: true },
    { fieldKey: "scene", label: "Scene", valueSource: "auto", enabled: true },
    { fieldKey: "shot", label: "Shot", valueSource: "auto", enabled: true },
    { fieldKey: "take", label: "Take", valueSource: "auto", enabled: true },
    { fieldKey: "roll", label: "Roll", valueSource: "manual", manualValue: "A001", enabled: true },
    { fieldKey: "camera", label: "Camera", valueSource: "auto", enabled: true },
    { fieldKey: "lens", label: "Lens", valueSource: "auto", enabled: true },
    { fieldKey: "fps", label: "FPS", valueSource: "manual", manualValue: "24", enabled: true },
    { fieldKey: "format", label: "Format", valueSource: "manual", manualValue: "UHD", enabled: false },
    { fieldKey: "filter", label: "Filter", valueSource: "manual", manualValue: "", enabled: false },
  ],
}

export async function resolveSlate(projectId: string, shotId: string) {
  const shot = await prisma.shot.findUnique({
    where: { id: shotId },
    include: {
      scene: { select: { number: true, projectId: true } },
      equipment: { include: { equipment: { select: { name: true, type: true } } } },
    },
  })
  if (!shot || shot.projectId !== projectId) throw notFound("shot")

  // Calendar dates are stored as UTC midnight: "today" starts at UTC 00:00.
  const now = new Date()
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

  const [project, persons, nextDay, shotDays] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { title: true } }),
    prisma.person.findMany({
      where: { projectId, department: { in: ["DIRECTION", "PHOTOGRAPHY"] } },
      select: { name: true, role: true, department: true },
    }),
    prisma.productionDay.findFirst({
      where: { projectId, date: { gte: today } },
      orderBy: { date: "asc" },
      select: { date: true },
    }),
    // the production day(s) this shot is scheduled on
    prisma.productionDay.findMany({
      where: { projectId, scheduleBlocks: { some: { shots: { some: { shotId } } } } },
      orderBy: { date: "asc" },
      select: { date: true },
    }),
  ])

  if (!project) throw notFound("project")

  const director = persons.find((p) => p.department === "DIRECTION" && /director\b/i.test(p.role) && !/asist|assist/i.test(p.role))
  const dop = persons.find((p) => p.department === "PHOTOGRAPHY" && /(fotograf|photo|d\.?o\.?p|dp\b)/i.test(p.role))
  const camera = shot.equipment.map((e) => e.equipment).find((e) => e.type === "CAMERA")
  // DATE: the shot's own shoot day (next upcoming one, else the last one it
  // was scheduled on), then the project's next shoot day, then today.
  const shotDay = shotDays.find((d) => d.date >= today) ?? shotDays[shotDays.length - 1]
  const slateDate = (shotDay?.date ?? nextDay?.date ?? now).toISOString().slice(0, 10)

  const AUTO_VALUES: Record<string, string> = {
    production: project.title,
    director: director?.name ?? "—",
    dop: dop?.name ?? "—",
    date: slateDate,
    scene: shot.scene.number,
    shot: shot.shotNumber,
    take: String((shot.takes ?? 0) + 1),
    camera: camera?.name ?? "—",
    lens: shot.lensSize ?? "—",
  }

  const stored = (shot.slateConfig as SlateConfig | null) ?? null
  const config: SlateConfig = stored?.fields?.length ? { ...DEFAULT_SLATE_CONFIG, ...stored } : DEFAULT_SLATE_CONFIG

  const fields: ResolvedSlateField[] = config.fields.map((f) => ({
    fieldKey: f.fieldKey,
    label: f.label,
    valueSource: f.valueSource,
    enabled: f.enabled ?? true,
    value:
      f.valueSource === "manual"
        ? (f.manualValue ?? "")
        : (AUTO_VALUES[f.autoRef ?? f.fieldKey] ?? AUTO_VALUES[f.fieldKey] ?? "—"),
  }))

  return { config, fields, shotNumber: shot.shotNumber, projectTitle: project.title }
}
