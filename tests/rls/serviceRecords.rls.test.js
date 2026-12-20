import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asClient, createTestDb } from './support/pglite'

/**
 * REAL DATABASE RLS INTEGRATION TEST for PHASE 3 service history.
 *
 * Boots an actual PostgreSQL engine (PGlite) and applies the real
 * `supabase/schema.sql`, then exercises `public.service_records` as the
 * `authenticated` / `anon` roles - the PostgREST path an attacker would use.
 *
 * The policy (`service_records_all_own`) derives ownership from the parent
 * vehicle, so these tests prove a signed-in user can only touch records that
 * belong to their own vehicles, and that no client other than the owner can
 * read, insert, update or delete them.
 */

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'

describe('RLS integration (real PostgreSQL): public.service_records is owner-isolated', () => {
  let db
  let vehicleA
  let vehicleB
  let recordA
  let recordB

  const seedVehicle = async (userId) => {
    const res = await db.query(
      `insert into public.vehicles (user_id, manufacturer, model, manufacturing_year,
                                    fuel_type, transmission, current_odometer, avg_daily_km)
       values ($1, 'Maruti Suzuki', 'Swift', 2020, 'Petrol', 'Manual', 42000, 40)
       returning id`,
      [userId],
    )
    return res.rows[0].id
  }

  beforeAll(async () => {
    db = await createTestDb()
    await db.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [
      USER_A,
      'a@example.test',
      USER_B,
      'b@example.test',
    ])

    vehicleA = await seedVehicle(USER_A)
    vehicleB = await seedVehicle(USER_B)

    recordA = (
      await db.query(
        `insert into public.service_records (vehicle_id, service_date, odometer_reading)
         values ($1, '2025-01-15', 40000) returning id`,
        [vehicleA],
      )
    ).rows[0].id
    recordB = (
      await db.query(
        `insert into public.service_records (vehicle_id, service_date, odometer_reading)
         values ($1, '2025-01-15', 30000) returning id`,
        [vehicleB],
      )
    ).rows[0].id
  })

  afterAll(async () => {
    await db?.close()
  })

  // --- structural assertions on the policy itself --------------------------

  it('RLS is enabled on public.service_records', async () => {
    const res = await db.query(
      `select relrowsecurity from pg_class where oid = 'public.service_records'::regclass`,
    )
    expect(res.rows[0].relrowsecurity).toBe(true)
  })

  it('public.service_records is governed by the owner-derived ALL policy', async () => {
    const res = await db.query(
      `select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'service_records'`,
    )
    expect(res.rows).toEqual([{ policyname: 'service_records_all_own', cmd: 'ALL' }])
  })

  // --- required scenarios --------------------------------------------------

  it('authorized: User A reads their own record', async () => {
    const res = await asClient(db, { userId: USER_A }, `select id, odometer_reading from public.service_records`)
    expect(res.rows).toHaveLength(1)
    expect(res.rows[0].id).toBe(recordA)
  })

  it("User A cannot read User B's record", async () => {
    const all = await asClient(db, { userId: USER_A }, `select id from public.service_records`)
    expect(all.rows.map((row) => row.id)).not.toContain(recordB)

    const targeted = await asClient(db, { userId: USER_A }, `select id from public.service_records where id = $1`, [
      recordB,
    ])
    expect(targeted.rows).toHaveLength(0)
  })

  it('User A can insert a record for their own vehicle', async () => {
    const res = await asClient(
      db,
      { userId: USER_A },
      `insert into public.service_records (vehicle_id, service_date, workshop_name)
       values ($1, '2025-02-01', 'Highway Motors') returning id, vehicle_id`,
      [vehicleA],
    )
    expect(res.rows).toHaveLength(1)
    expect(res.rows[0].vehicle_id).toBe(vehicleA)
  })

  it("User A cannot insert a record for User B's vehicle", async () => {
    await expect(
      asClient(
        db,
        { userId: USER_A },
        `insert into public.service_records (vehicle_id, service_date) values ($1, '2025-02-01')`,
        [vehicleB],
      ),
    ).rejects.toThrow(/row-level security/i)
  })

  it("User A cannot update User B's record", async () => {
    const res = await asClient(
      db,
      { userId: USER_A },
      `update public.service_records set workshop_name = 'Tampered' where id = $1 returning id`,
      [recordB],
    )
    expect(res.rows).toHaveLength(0)

    const persisted = await db.query(`select workshop_name from public.service_records where id = $1`, [recordB])
    expect(persisted.rows[0].workshop_name).toBeNull()
  })

  it("User A cannot delete User B's record", async () => {
    const res = await asClient(db, { userId: USER_A }, `delete from public.service_records where id = $1 returning id`, [
      recordB,
    ])
    expect(res.rows).toHaveLength(0)

    const persisted = await db.query(`select count(*)::int as n from public.service_records where id = $1`, [recordB])
    expect(persisted.rows[0].n).toBe(1)
  })

  it('an anonymous client cannot read any service record', async () => {
    const res = await asClient(db, { userId: null, role: 'anon' }, `select id from public.service_records`)
    expect(res.rows).toHaveLength(0)
  })

  // --- the Phase 3 column and its guard ------------------------------------

  it('stores the linked maintenance items (task_keys)', async () => {
    const res = await asClient(
      db,
      { userId: USER_A },
      `insert into public.service_records (vehicle_id, service_date, task_keys)
       values ($1, '2025-03-01', array['engine_oil','oil_filter']) returning task_keys`,
      [vehicleA],
    )
    expect(res.rows[0].task_keys).toEqual(['engine_oil', 'oil_filter'])
  })

  it('accepts up to 50 linked items but rejects 51 (service_records_task_keys_len)', async () => {
    const ok = await asClient(
      db,
      { userId: USER_A },
      `insert into public.service_records (vehicle_id, service_date, task_keys)
       values ($1, '2025-03-02', array_fill('k'::text, array[50])) returning array_length(task_keys, 1) as n`,
      [vehicleA],
    )
    expect(ok.rows[0].n).toBe(50)

    await expect(
      asClient(
        db,
        { userId: USER_A },
        `insert into public.service_records (vehicle_id, service_date, task_keys)
         values ($1, '2025-03-03', array_fill('k'::text, array[51]))`,
        [vehicleA],
      ),
    ).rejects.toThrow(/service_records_task_keys_len/)
  })

  // --- the trusted server-side path must still work ------------------------

  it('a trusted server-side delete still succeeds (cascade / admin path)', async () => {
    const res = await db.query(`delete from public.service_records where id = $1 returning id`, [recordB])
    expect(res.rows).toHaveLength(1)
  })
})
