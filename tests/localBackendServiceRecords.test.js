// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localBackend } from '@/data/localBackend'

/**
 * PHASE 3 tests for the Local Demo backend's service-history methods.
 *
 * Local Demo Mode enforces ownership in JavaScript (there is no RLS in a
 * browser), so these tests prove the demo behaves like Supabase for a second
 * signed-in user: nobody can read or write another owner's service records.
 */

const USER_A = 'user-a'
const USER_B = 'user-b'

const account = (id, email) => ({
  id,
  email,
  full_name: id,
  password: btoa('secret'),
  created_at: new Date().toISOString(),
})

const signIn = (id) =>
  window.localStorage.setItem('acc.session', JSON.stringify({ userId: id, createdAt: new Date().toISOString() }))

const vehiclePayload = () => ({
  manufacturer: 'Maruti Suzuki',
  model: 'Swift',
  manufacturing_year: 2020,
  fuel_type: 'Petrol',
  transmission: 'Manual',
  current_odometer: 42000,
  avg_daily_km: 40,
})

const makeVehicle = (tasks = []) =>
  localBackend.db.createVehicle({ vehicle: vehiclePayload(), tasks })

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem('acc.users', JSON.stringify([account(USER_A, 'a@example.test'), account(USER_B, 'b@example.test')]))
  signIn(USER_A)
})

afterEach(() => {
  window.localStorage.clear()
})

describe('localBackend service records (owner)', () => {
  it('creates, lists, updates and deletes a record', async () => {
    const { vehicle } = await makeVehicle()

    const created = await localBackend.db.createServiceRecord({
      vehicle_id: vehicle.id,
      service_date: '2025-01-15',
      odometer_reading: 40000,
      task_keys: ['engine_oil'],
    })
    expect(created.id).toBeTruthy()
    expect(created.vehicle_id).toBe(vehicle.id)
    expect(created.task_keys).toEqual(['engine_oil'])

    const list = await localBackend.db.listServiceRecords(vehicle.id)
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe(created.id)

    const updated = await localBackend.db.updateServiceRecord(created.id, { workshop_name: 'Highway Motors' })
    expect(updated.workshop_name).toBe('Highway Motors')

    await localBackend.db.deleteServiceRecord(created.id)
    expect(await localBackend.db.listServiceRecords(vehicle.id)).toHaveLength(0)
  })

  it('cannot repoint a record to another vehicle or change its identity', async () => {
    const { vehicle } = await makeVehicle()
    const other = (await makeVehicle()).vehicle
    const created = await localBackend.db.createServiceRecord({ vehicle_id: vehicle.id, service_date: '2025-01-15' })

    const updated = await localBackend.db.updateServiceRecord(created.id, {
      vehicle_id: other.id,
      id: 'hacked',
      created_at: '1990-01-01T00:00:00Z',
    })
    expect(updated.id).toBe(created.id)
    expect(updated.vehicle_id).toBe(vehicle.id)
    expect(updated.created_at).toBe(created.created_at)
  })

  it('returns records newest-first', async () => {
    const { vehicle } = await makeVehicle()
    await localBackend.db.createServiceRecord({ vehicle_id: vehicle.id, service_date: '2025-01-15' })
    await localBackend.db.createServiceRecord({ vehicle_id: vehicle.id, service_date: '2026-05-15' })
    await localBackend.db.createServiceRecord({ vehicle_id: vehicle.id, service_date: '2025-09-09' })

    const list = await localBackend.db.listServiceRecords(vehicle.id)
    expect(list.map((r) => r.service_date)).toEqual(['2026-05-15', '2025-09-09', '2025-01-15'])
  })

  it('deletes a vehicle together with its service history', async () => {
    const { vehicle } = await makeVehicle()
    await localBackend.db.createServiceRecord({ vehicle_id: vehicle.id, service_date: '2025-01-15' })

    await localBackend.db.deleteVehicle(vehicle.id)

    const raw = JSON.parse(window.localStorage.getItem('acc.serviceRecords') ?? '[]')
    expect(raw).toHaveLength(0)
  })
})

describe('localBackend service records (second user isolation)', () => {
  it("blocks user B from reading or writing user A's records", async () => {
    const { vehicle } = await makeVehicle()
    const created = await localBackend.db.createServiceRecord({ vehicle_id: vehicle.id, service_date: '2025-01-15' })

    signIn(USER_B)

    await expect(localBackend.db.listServiceRecords(vehicle.id)).rejects.toThrow(/access/i)
    await expect(
      localBackend.db.createServiceRecord({ vehicle_id: vehicle.id, service_date: '2025-02-01' }),
    ).rejects.toThrow(/access/i)
    await expect(
      localBackend.db.updateServiceRecord(created.id, { workshop_name: 'X' }),
    ).rejects.toThrow(/access/i)
    await expect(localBackend.db.deleteServiceRecord(created.id)).rejects.toThrow(/access/i)

    // The failed delete must not have removed anything.
    signIn(USER_A)
    const stillThere = await localBackend.db.listServiceRecords(vehicle.id)
    expect(stillThere).toHaveLength(1)
  })
})

describe('localBackend syncMaintenanceTasks', () => {
  it('persists the recalculated schedule, not only the status', async () => {
    const { vehicle, tasks } = await makeVehicle([
      { task_key: 'engine_oil', task_name: 'Engine oil replacement', status: 'ok' },
    ])

    await localBackend.db.syncMaintenanceTasks([
      {
        id: tasks[0].id,
        status: 'overdue',
        last_completed_date: '2026-05-01',
        last_completed_odometer: 41000,
        next_due_date: '2027-05-01',
        next_due_odometer: 51000,
      },
    ])

    const reloaded = await localBackend.db.listMaintenanceTasks(vehicle.id)
    expect(reloaded[0].status).toBe('overdue')
    expect(reloaded[0].last_completed_odometer).toBe(41000)
    expect(reloaded[0].next_due_odometer).toBe(51000)
    // Identity fields must survive the merge.
    expect(reloaded[0].task_key).toBe('engine_oil')
    expect(reloaded[0].vehicle_id).toBe(vehicle.id)
  })
})
