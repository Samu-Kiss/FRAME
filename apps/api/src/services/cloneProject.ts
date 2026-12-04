import { randomUUID } from "node:crypto"
import { Prisma, prisma as defaultPrisma, withoutChangelog, type PrismaClientType } from "@frame/db"
import { FULL_PERMISSIONS } from "@frame/validators"

// Deep-clones a project's entire content graph into a new project owned by
// `ownerId` (§4.1 creationSource). Everything runs in ONE repeatable-read
// transaction: the source graph is read inside it (consistent snapshot even
// while collaborators keep editing), and rows are written with createMany
// using ids generated here, so the whole clone is a few dozen round trips
// regardless of project size.
//
// Not copied: assets / storage objects (moodboard items lose their assetId),
// Person.userId logins (cloned people are contacts), comments, changelog,
// exports, notifications, members other than the new owner.

type IdMap = Map<string, string>
type Db = PrismaClientType

export interface CloneOptions {
  sourceProjectId: string
  ownerId: string
  ownerName: string
  newTitle: string
  /** Stored verbatim on the new project — the caller decides. */
  creationSource: string
  /** Defaults to the source id when creationSource is "cloned_project". */
  clonedFromId?: string | null
}

/** cuid-shaped id, generated client-side so createMany can be used with a remap table. */
export const newId = () => `c${randomUUID().replace(/-/g, "").slice(0, 24)}`

/** Nullable JSON columns need DbNull rather than a bare null in writes. */
const json = (v: unknown) => (v === null || v === undefined ? Prisma.DbNull : (v as Prisma.InputJsonValue))

/** Maps every source id in `rows` to a fresh id. */
function remap<T extends { id: string }>(rows: T[], map: IdMap = new Map()): IdMap {
  for (const r of rows) map.set(r.id, newId())
  return map
}

const has = <T>(v: T | null | undefined): v is T => v !== null && v !== undefined

const TX_OPTIONS = {
  timeout: 60_000,
  maxWait: 10_000,
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
}

async function readSource(t: Db, projectId: string) {
  return t.project.findUniqueOrThrow({
    where: { id: projectId },
    include: {
      acts: true,
      persons: { include: { talent: true, crew: true, postCrew: true, client: true } },
      locations: true,
      props: true,
      stylings: { include: { garments: true, accessories: true, scenes: { select: { id: true } } } },
      equipment: { include: { assignedTo: true } },
      productionDays: {
        include: {
          locations: true,
          scheduleBlocks: { include: { shots: true } },
          crewCalls: true,
          talentCalls: true,
        },
      },
      script: true,
      moodboard: { include: { items: true } },
      tasks: { include: { assignees: true } },
      budgetItems: true,
    },
  })
}

export async function cloneProject(opts: CloneOptions, db: Db = defaultPrisma): Promise<{ id: string }> {
  // Suppress per-row changelog for the whole clone (§ bulk op) — we log a
  // single "project created" entry afterwards.
  const created = await withoutChangelog(() =>
    db.$transaction(async (tx) => {
      const t = tx as unknown as Db
      const src = await readSource(t, opts.sourceProjectId)
      const srcId = src.id
      const [scenesSrc, shotsSrc, shotPeople, shotStylings, shotProps, shotEquipment, sceneProps, sceneBoards] = await Promise.all([
        t.scene.findMany({ where: { projectId: srcId } }),
        t.shot.findMany({ where: { projectId: srcId } }),
        t.shotPerson.findMany({ where: { shot: { projectId: srcId } } }),
        t.shotStyling.findMany({ where: { shot: { projectId: srcId } } }),
        t.shotProp.findMany({ where: { shot: { projectId: srcId } } }),
        t.shotEquipment.findMany({ where: { shot: { projectId: srcId } } }),
        t.sceneProp.findMany({ where: { scene: { projectId: srcId } } }),
        t.moodboardBoard.findMany({ where: { scene: { projectId: srcId } }, include: { items: true } }),
      ])

      const project = await t.project.create({
        data: {
          title: opts.newTitle,
          type: src.type,
          client: src.client,
          brand: src.brand,
          description: json(src.description),
          status: "DEVELOPMENT",
          shootDates: json(src.shootDates),
          creationSource: opts.creationSource,
          clonedFromId: opts.clonedFromId !== undefined ? opts.clonedFromId : opts.creationSource === "cloned_project" ? srcId : null,
          ownerId: opts.ownerId,
          members: {
            create: { userId: opts.ownerId, projectRole: "Owner", permissions: FULL_PERMISSIONS, isAdmin: true },
          },
        },
      })
      const pid = project.id

      const persons = remap(src.persons)
      const locations = remap(src.locations)
      const equipment = remap(src.equipment)
      const acts = remap(src.acts)
      const scenes = remap(scenesSrc)
      const shots = remap(shotsSrc)
      const props = remap(src.props)
      const stylings: IdMap = new Map()
      const days = remap(src.productionDays)
      const blocks = remap(src.productionDays.flatMap((d) => d.scheduleBlocks))
      const tasks = remap(src.tasks)
      const scriptId = src.script ? newId() : null

      // ── Persons (+ JTI subtype rows) — userId intentionally dropped ──
      await t.person.createMany({
        data: src.persons.map((p) => ({
          id: persons.get(p.id)!, projectId: pid, name: p.name, email: p.email, phone: p.phone,
          department: p.department, role: p.role, type: p.type, callTime: p.callTime, notes: json(p.notes),
        })),
      })
      const talents = src.persons.filter((p) => p.talent)
      if (talents.length) await t.talent.createMany({ data: talents.map(({ id, talent: x }) => ({ personId: persons.get(id)!, characterName: x!.characterName, agencyName: x!.agencyName, agencyContact: x!.agencyContact, measurements: json(x!.measurements), portfolio: x!.portfolio, availability: json(x!.availability) })) })
      const crews = src.persons.filter((p) => p.crew)
      if (crews.length) await t.crew.createMany({ data: crews.map(({ id, crew: x }) => ({ personId: persons.get(id)!, crewType: x!.crewType, vehicle: x!.vehicle })) })
      const posts = src.persons.filter((p) => p.postCrew)
      if (posts.length) await t.postCrew.createMany({ data: posts.map(({ id, postCrew: x }) => ({ personId: persons.get(id)!, deliverables: x!.deliverables, software: x!.software, availability: json(x!.availability) })) })
      const clients = src.persons.filter((p) => p.client)
      if (clients.length) await t.clientPerson.createMany({ data: clients.map(({ id, client: x }) => ({ personId: persons.get(id)!, companyName: x!.companyName, position: x!.position, approvalRequired: x!.approvalRequired })) })

      // ── Locations, equipment, script ──
      await t.location.createMany({
        data: src.locations.map((l) => ({
          id: locations.get(l.id)!, projectId: pid, name: l.name, type: l.type, address: l.address,
          coordinates: json(l.coordinates), contactName: l.contactName, contactPhone: l.contactPhone,
          permitRequired: l.permitRequired, permitStatus: l.permitStatus,
          scoutingNotes: json(l.scoutingNotes), accessNotes: json(l.accessNotes),
          powerAvailable: l.powerAvailable, amenities: l.amenities, availableDates: json(l.availableDates),
        })),
      })
      await t.equipment.createMany({
        data: src.equipment.map((e) => ({
          id: equipment.get(e.id)!, projectId: pid, name: e.name, type: e.type, brand: e.brand, model: e.model,
          serialNumber: e.serialNumber, rentalSource: e.rentalSource, availableDates: json(e.availableDates), notes: e.notes,
        })),
      })
      if (src.script && scriptId) await t.script.create({ data: { id: scriptId, projectId: pid, content: src.script.content as Prisma.InputJsonValue } })

      // ── Structure: acts → scenes (linked to the cloned script) → shots ──
      await t.act.createMany({
        data: src.acts.map((a) => ({ id: acts.get(a.id)!, projectId: pid, number: a.number, title: a.title, description: json(a.description), order: a.order })),
      })
      await t.scene.createMany({
        data: scenesSrc.filter((s) => acts.has(s.actId)).map((s) => ({
          id: scenes.get(s.id)!, actId: acts.get(s.actId)!, projectId: pid, number: s.number, title: s.title,
          synopsis: json(s.synopsis), daylight: s.daylight, estimatedDuration: s.estimatedDuration, status: s.status,
          notes: json(s.notes), order: s.order,
          locationId: s.locationId ? (locations.get(s.locationId) ?? null) : null,
          scriptId: s.scriptId && scriptId ? scriptId : null,
          scriptRef: json(remapScriptRef(s.scriptRef, scriptId)),
        })),
      })
      await t.shot.createMany({
        data: shotsSrc.filter((s) => scenes.has(s.sceneId)).map((s) => ({
          id: shots.get(s.id)!, sceneId: scenes.get(s.sceneId)!, projectId: pid, shotNumber: s.shotNumber, shotName: s.shotName,
          description: json(s.description), order: s.order,
          frameSize: s.frameSize, lensSize: s.lensSize, cameraMovements: s.cameraMovements, cameraAngle: s.cameraAngle,
          voiceover: json(s.voiceover), soundEffects: s.soundEffects, musicRef: s.musicRef,
          estimatedDuration: s.estimatedDuration, filmed: s.filmed, takes: s.takes, selectedTake: s.selectedTake,
          postNotes: json(s.postNotes), notes: json(s.notes), status: s.status, slateConfig: json(s.slateConfig),
        })),
      })

      // ── Shot ↔ Person ──
      await t.shotPerson.createMany({
        data: shotPeople
          .map((sp) => ({ shotId: shots.get(sp.shotId), personId: persons.get(sp.personId), role: sp.role, action: sp.action, emotion: sp.emotion }))
          .filter((x): x is typeof x & { shotId: string; personId: string } => has(x.shotId) && has(x.personId)),
      })

      // ── Props (+ scene/shot links) ──
      await t.prop.createMany({
        data: src.props.map((p) => ({
          id: props.get(p.id)!, projectId: pid, name: p.name, description: json(p.description), category: p.category,
          quantity: p.quantity, status: p.status, source: p.source, sourceName: p.sourceName, cost: p.cost, notes: json(p.notes),
        })),
      })
      await t.sceneProp.createMany({ data: pairs(sceneProps, "sceneId", scenes, "propId", props) })
      await t.shotProp.createMany({ data: pairs(shotProps, "shotId", shots, "propId", props) })

      // ── Stylings (implicit scene m2m needs nested connect → one create each) ──
      for (const s of src.stylings) {
        const characterId = persons.get(s.characterId)
        if (!characterId) continue
        const id = newId()
        stylings.set(s.id, id)
        await t.styling.create({
          data: {
            id, projectId: pid, characterId, lookName: s.lookName, description: json(s.description),
            hairRef: json(s.hairRef), makeupRef: json(s.makeupRef), notes: json(s.notes),
            scenes: { connect: s.scenes.map((sc) => scenes.get(sc.id)).filter(has).map((sid) => ({ id: sid })) },
          },
        })
      }
      const kept = src.stylings.filter((s) => stylings.has(s.id))
      await t.garment.createMany({ data: kept.flatMap((s) => s.garments.map((g) => ({ stylingId: stylings.get(s.id)!, item: g.item, brand: g.brand, color: g.color, size: g.size, status: g.status }))) })
      await t.accessory.createMany({ data: kept.flatMap((s) => s.accessories.map((a) => ({ stylingId: stylings.get(s.id)!, item: a.item, brand: a.brand, color: a.color, size: a.size, status: a.status }))) })
      await t.shotStyling.createMany({ data: pairs(shotStylings, "shotId", shots, "stylingId", stylings) })

      // ── Equipment junctions (crewId is the Crew subtype's personId) ──
      const crewIds: IdMap = new Map(crews.map((p) => [p.id, persons.get(p.id)!]))
      await t.personEquipment.createMany({ data: pairs(src.equipment.flatMap((e) => e.assignedTo), "crewId", crewIds, "equipmentId", equipment) })
      await t.shotEquipment.createMany({ data: pairs(shotEquipment, "shotId", shots, "equipmentId", equipment) })

      // ── Production days ──
      await t.productionDay.createMany({
        data: src.productionDays.map((d) => ({
          id: days.get(d.id)!, projectId: pid, date: d.date, generalCallTime: d.generalCallTime,
          generalNotes: json(d.generalNotes), status: d.status,
        })),
      })
      await t.productionDayLocation.createMany({
        data: pairs(src.productionDays.flatMap((d) => d.locations), "productionDayId", days, "locationId", locations),
      })
      const srcBlocks = src.productionDays.flatMap((d) => d.scheduleBlocks)
      await t.scheduleBlock.createMany({
        data: srcBlocks.map((b) => ({
          id: blocks.get(b.id)!, productionDayId: days.get(b.productionDayId)!, startTime: b.startTime, endTime: b.endTime, type: b.type,
          label: b.label, parallel: b.parallel, parallelGroupId: b.parallelGroupId,
          locationId: b.locationId ? (locations.get(b.locationId) ?? null) : null, notes: b.notes, order: b.order,
        })),
      })
      await t.scheduleBlockShot.createMany({ data: pairs(srcBlocks.flatMap((b) => b.shots), "scheduleBlockId", blocks, "shotId", shots) })
      await t.crewCall.createMany({
        data: src.productionDays.flatMap((d) => d.crewCalls)
          .map((c) => ({ productionDayId: days.get(c.productionDayId)!, personId: c.personId ? (persons.get(c.personId) ?? null) : null, department: c.department, callTime: c.callTime }))
          // CHECK: exactly one of personId / department
          .filter((c) => (c.personId === null) !== (c.department === null)),
      })
      await t.talentCall.createMany({
        data: src.productionDays.flatMap((d) => d.talentCalls)
          .map((c) => ({ productionDayId: days.get(c.productionDayId)!, personId: persons.get(c.personId), callTime: c.callTime, makeupCallTime: c.makeupCallTime, onSetTime: c.onSetTime, wrapTime: c.wrapTime }))
          .filter((c): c is typeof c & { personId: string } => has(c.personId)),
        skipDuplicates: true,
      })

      // ── Moodboards: project board + scene boards, with items (assetId dropped) ──
      const boards: { srcItems: (typeof sceneBoards)[number]["items"]; id: string }[] = []
      const boardRows: Prisma.MoodboardBoardCreateManyInput[] = []
      if (src.moodboard) {
        const id = newId()
        boardRows.push({ id, projectId: pid, title: src.moodboard.title, layout: src.moodboard.layout })
        boards.push({ id, srcItems: src.moodboard.items })
      }
      for (const b of sceneBoards) {
        const sceneId = b.sceneId ? scenes.get(b.sceneId) : undefined
        if (!sceneId) continue
        const id = newId()
        boardRows.push({ id, sceneId, title: b.title, layout: b.layout })
        boards.push({ id, srcItems: b.items })
      }
      await t.moodboardBoard.createMany({ data: boardRows })
      await t.moodboardItem.createMany({
        data: boards.flatMap((b) => b.srcItems.map((item) => ({
          boardId: b.id, type: item.type, color: item.color, content: item.content, caption: item.caption,
          posX: item.posX, posY: item.posY, width: item.width, height: item.height, order: item.order,
        }))),
      })

      // ── Tasks + assignees (creator = new owner: source creators aren't members) ──
      const linkMaps: Record<string, IdMap> = {
        Shot: shots, Scene: scenes, Act: acts, Person: persons, Location: locations, Prop: props,
        Styling: stylings, Equipment: equipment, ProductionDay: days, ScheduleBlock: blocks,
      }
      await t.task.createMany({
        data: src.tasks.map((task) => {
          const linkedId = task.linkedEntityType && task.linkedEntityId ? linkMaps[task.linkedEntityType]?.get(task.linkedEntityId) : undefined
          return {
            id: tasks.get(task.id)!, projectId: pid,
            personId: task.personId ? (persons.get(task.personId) ?? null) : null,
            title: task.title, description: json(task.description), status: task.status, priority: task.priority, dueDate: task.dueDate,
            linkedEntityType: linkedId ? task.linkedEntityType : null,
            linkedEntityId: linkedId ?? null,
            propId: task.propId ? (props.get(task.propId) ?? null) : null,
            locationId: task.locationId ? (locations.get(task.locationId) ?? null) : null,
            createdById: opts.ownerId,
          }
        }),
      })
      await t.taskAssignee.createMany({ data: pairs(src.tasks.flatMap((x) => x.assignees), "taskId", tasks, "personId", persons) })

      // ── Budget ──
      await t.budgetItem.createMany({
        data: src.budgetItems.map((b) => ({
          projectId: pid, category: b.category, label: b.label, estimated: b.estimated, actual: b.actual,
          quantity: b.quantity, unit: b.unit, notes: b.notes, order: b.order,
        })),
      })

      return { id: pid }
    }, TX_OPTIONS),
  )

  // Single changelog entry marking the new project's creation
  await db.changeEntry.create({
    data: {
      projectId: created.id,
      userId: opts.ownerId,
      entityType: "Project",
      entityId: created.id,
      action: "CREATED",
      note: opts.creationSource === "cloned_project" ? "Cloned from an existing project" : "Created from demo template",
    },
  }).catch(() => {})

  return created
}

/** Remaps both sides of a junction, dropping rows whose either end wasn't cloned. */
function pairs<A extends string, B extends string>(
  rows: Array<Record<A | B, string>>,
  a: A, aMap: IdMap,
  b: B, bMap: IdMap,
): Array<Record<A | B, string>> {
  const out: Array<Record<A | B, string>> = []
  for (const r of rows) {
    const x = aMap.get(r[a]), y = bMap.get(r[b])
    if (x && y) out.push({ [a]: x, [b]: y } as Record<A | B, string>)
  }
  return out
}

/** `{ scriptId, blockId }` → points at the cloned script (blocks are copied verbatim, so blockId stays). */
export function remapScriptRef(ref: unknown, newScriptId: string | null): unknown {
  if (!ref || typeof ref !== "object" || Array.isArray(ref)) return null
  if (!newScriptId) return null
  return { ...(ref as Record<string, unknown>), scriptId: newScriptId }
}
