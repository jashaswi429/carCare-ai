import { describe, expect, it } from 'vitest'
import {
  TASK_STATUS,
  buildInsights,
  buildTaskRows,
  recomputeTasksFromHistory,
  sortServiceRecords,
} from '@/services/maintenanceEngine'

/**
 * PHASE 3 unit tests: the schedule must be derivable from service history.
 *
 * `recomputeTasksFromHistory` is the brain behind "add a record -> the schedule
 * advances, delete it -> the schedule falls back". These tests pin that
 * behaviour with a fixed "today" so the results are deterministic.
 */

const TODAY = new Date('2026-06-01T00:00:00Z')

const makeVehicle = (overrides = {}) => ({
  manufacturer: 'Maruti Suzuki',
  fuel_type: 'Petrol',
  current_odometer: 42000,
  avg_daily_km: 40,
  previous_service_date: null,
  previous_service_odometer: null,
  ...overrides,
})

const record = (overrides = {}) => ({
  service_date: '2026-05-15',
  odometer_reading: 41000,
  task_keys: ['engine_oil'],
  created_at: '2026-05-15T10:00:00Z',
  ...overrides,
})

const byKey = (tasks, key) => tasks.find((task) => task.task_key === key)

describe('sortServiceRecords', () => {
  it('orders newest service date first and does not mutate the input', () => {
    const input = [
      { id: 'a', service_date: '2025-01-01' },
      { id: 'b', service_date: '2026-05-15' },
      { id: 'c', service_date: '2025-09-09' },
    ]
    const sorted = sortServiceRecords(input)
    expect(sorted.map((r) => r.id)).toEqual(['b', 'c', 'a'])
    // original untouched
    expect(input.map((r) => r.id)).toEqual(['a', 'b', 'c'])
  })

  it('breaks ties on created_at and sorts undated records last', () => {
    const sorted = sortServiceRecords([
      { id: 'undated', service_date: null, created_at: '2026-01-01T00:00:00Z' },
      { id: 'older', service_date: '2026-05-15', created_at: '2026-05-15T08:00:00Z' },
      { id: 'newer', service_date: '2026-05-15', created_at: '2026-05-15T20:00:00Z' },
    ])
    expect(sorted.map((r) => r.id)).toEqual(['newer', 'older', 'undated'])
  })
})

describe('recomputeTasksFromHistory', () => {
  it('advances a linked task from a service record', () => {
    const vehicle = makeVehicle()
    const tasks = buildTaskRows(vehicle, TODAY)
    const oil = byKey(tasks, 'engine_oil')

    const out = recomputeTasksFromHistory(tasks, [record()], vehicle, TODAY)
    const updated = byKey(out, 'engine_oil')

    expect(updated.last_completed_date).toBe('2026-05-15')
    expect(updated.last_completed_odometer).toBe(41000)
    expect(updated.next_due_odometer).toBe(41000 + oil.recommended_interval_km)
  })

  it('leaves unlinked tasks exactly as they were', () => {
    const vehicle = makeVehicle()
    const tasks = buildTaskRows(vehicle, TODAY)
    const before = byKey(tasks, 'air_filter')

    const out = recomputeTasksFromHistory(tasks, [record()], vehicle, TODAY)
    const after = byKey(out, 'air_filter')

    expect(after.last_completed_date).toBe(before.last_completed_date)
    expect(after.next_due_odometer).toBe(before.next_due_odometer)
    expect(after.next_due_date).toBe(before.next_due_date)
  })

  it('uses the newest matching record when several link the same task', () => {
    const vehicle = makeVehicle()
    const tasks = buildTaskRows(vehicle, TODAY)

    const out = recomputeTasksFromHistory(
      tasks,
      [
        record({ id: 'r1', service_date: '2026-01-10', odometer_reading: 38000 }),
        record({ id: 'r2', service_date: '2026-05-15', odometer_reading: 41000 }),
      ],
      vehicle,
      TODAY,
    )
    const updated = byKey(out, 'engine_oil')
    expect(updated.last_completed_date).toBe('2026-05-15')
    expect(updated.last_completed_odometer).toBe(41000)
  })

  it('reverts to the original schedule when the record is removed (idempotent)', () => {
    const vehicle = makeVehicle()
    const tasks = buildTaskRows(vehicle, TODAY)
    const original = byKey(tasks, 'engine_oil')

    const advanced = recomputeTasksFromHistory(tasks, [record()], vehicle, TODAY)
    expect(byKey(advanced, 'engine_oil').last_completed_odometer).toBe(41000)

    const reverted = recomputeTasksFromHistory(tasks, [], vehicle, TODAY)
    const revertedOil = byKey(reverted, 'engine_oil')
    expect(revertedOil.last_completed_date).toBe(original.last_completed_date)
    expect(revertedOil.next_due_odometer).toBe(original.next_due_odometer)
  })

  it('treats the onboarding "last service" as an implicit completion', () => {
    const vehicle = makeVehicle({
      previous_service_date: '2026-03-01',
      previous_service_odometer: 39000,
    })
    const tasks = buildTaskRows(vehicle, TODAY)

    const out = recomputeTasksFromHistory(tasks, [], vehicle, TODAY)
    const oil = byKey(out, 'engine_oil')
    // Mirrors buildTaskRows: baseline completion is preserved.
    expect(oil.last_completed_date).toBe('2026-03-01')
    expect(oil.last_completed_odometer).toBe(39000)
    expect(oil.next_due_odometer).toBe(39000 + oil.recommended_interval_km)
  })

  it('prefers a later service record over the onboarding baseline', () => {
    const vehicle = makeVehicle({
      previous_service_date: '2026-03-01',
      previous_service_odometer: 39000,
    })
    const tasks = buildTaskRows(vehicle, TODAY)

    const out = recomputeTasksFromHistory(tasks, [record()], vehicle, TODAY)
    expect(byKey(out, 'engine_oil').last_completed_odometer).toBe(41000)
    // A task with no linked record still falls back to the baseline.
    expect(byKey(out, 'air_filter').last_completed_odometer).toBe(39000)
  })

  it('never moves a scheduled task on a plain odometer reading (no history)', () => {
    const vehicle = makeVehicle()
    const tasks = buildTaskRows(vehicle, TODAY)
    const before = byKey(tasks, 'brake_inspection')

    const higherOdometer = makeVehicle({ current_odometer: 60000 })
    const out = recomputeTasksFromHistory(tasks, [], higherOdometer, TODAY)
    const after = byKey(out, 'brake_inspection')

    expect(after.next_due_odometer).toBe(before.next_due_odometer)
    expect(after.last_completed_date).toBe(before.last_completed_date)
  })

  it('always produces a valid status for every task', () => {
    const vehicle = makeVehicle()
    const tasks = buildTaskRows(vehicle, TODAY)
    const out = recomputeTasksFromHistory(tasks, [record()], vehicle, TODAY)

    expect(out.length).toBe(tasks.length)
    for (const task of out) {
      expect(Object.values(TASK_STATUS)).toContain(task.status)
    }
  })
})

describe('buildInsights with service history', () => {
  it('nudges the user to add a last service only when there is no history', () => {
    const vehicle = makeVehicle()
    const tasks = buildTaskRows(vehicle, TODAY)

    const withoutHistory = buildInsights(vehicle, tasks, TODAY, { hasServiceHistory: false })
    expect(withoutHistory.some((i) => /add your last service/i.test(i.title))).toBe(true)

    const withHistory = buildInsights(vehicle, tasks, TODAY, { hasServiceHistory: true })
    expect(withHistory.some((i) => /add your last service/i.test(i.title))).toBe(false)
  })
})
