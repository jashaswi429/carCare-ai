import { describe, expect, it } from 'vitest'
import {
  EMPTY_SERVICE_RECORD,
  MAX_COST,
  MAX_ODOMETER,
  recordTotal,
  toServiceRecordForm,
  toServiceRecordPayload,
  validateServiceRecord,
} from '@/services/serviceRecords'

/**
 * PHASE 3 unit tests for the shared service-record form helpers.
 * These same functions are used by the form AND the data layer, so they are the
 * first line of defence before the database CHECK constraints ever run.
 */

const TODAY = new Date('2026-06-01T00:00:00Z')

const validForm = (overrides = {}) => ({
  ...EMPTY_SERVICE_RECORD,
  service_date: '2026-05-01',
  ...overrides,
})

describe('validateServiceRecord', () => {
  it('accepts a minimal valid record (only the date is required)', () => {
    expect(validateServiceRecord(validForm(), TODAY)).toEqual({})
  })

  it('requires a service date', () => {
    expect(validateServiceRecord(validForm({ service_date: '' }), TODAY).service_date).toBeTruthy()
  })

  it('rejects a future service date', () => {
    expect(
      validateServiceRecord(validForm({ service_date: '2026-07-01' }), TODAY).service_date,
    ).toBeTruthy()
  })

  it('accepts the service date equal to today', () => {
    expect(validateServiceRecord(validForm({ service_date: '2026-06-01' }), TODAY).service_date).toBeUndefined()
  })

  it('rejects a negative odometer reading', () => {
    expect(
      validateServiceRecord(validForm({ odometer_reading: '-1' }), TODAY).odometer_reading,
    ).toBeTruthy()
  })

  it(`rejects an odometer above the realistic maximum (${MAX_ODOMETER})`, () => {
    expect(
      validateServiceRecord(validForm({ odometer_reading: String(MAX_ODOMETER + 1) }), TODAY)
        .odometer_reading,
    ).toBeTruthy()
  })

  it('rejects negative and oversized costs', () => {
    expect(validateServiceRecord(validForm({ labour_cost: '-5' }), TODAY).labour_cost).toBeTruthy()
    expect(validateServiceRecord(validForm({ total_cost: '-5' }), TODAY).total_cost).toBeTruthy()
    expect(
      validateServiceRecord(validForm({ total_cost: String(MAX_COST + 1) }), TODAY).total_cost,
    ).toBeTruthy()
  })

  it('accepts a zero cost', () => {
    const errors = validateServiceRecord(validForm({ total_cost: '0' }), TODAY)
    expect(errors.total_cost).toBeUndefined()
  })

  it('requires the invoice link to be an absolute http(s) URL', () => {
    expect(
      validateServiceRecord(validForm({ invoice_url: 'javascript:alert(1)' }), TODAY).invoice_url,
    ).toBeTruthy()
    expect(
      validateServiceRecord(validForm({ invoice_url: 'www.example.com/bill.pdf' }), TODAY).invoice_url,
    ).toBeTruthy()
    expect(
      validateServiceRecord(validForm({ invoice_url: 'https://example.com/bill.pdf' }), TODAY).invoice_url,
    ).toBeUndefined()
  })

  it('caps long free-text fields', () => {
    expect(validateServiceRecord(validForm({ workshop_name: 'x'.repeat(201) }), TODAY).workshop_name).toBeTruthy()
    expect(
      validateServiceRecord(validForm({ service_description: 'x'.repeat(2001) }), TODAY).service_description,
    ).toBeTruthy()
    expect(validateServiceRecord(validForm({ parts_replaced: 'x'.repeat(2001) }), TODAY).parts_replaced).toBeTruthy()
    expect(validateServiceRecord(validForm({ notes: 'x'.repeat(2001) }), TODAY).notes).toBeTruthy()
  })
})

describe('toServiceRecordPayload', () => {
  it('trims text and converts empty values to null', () => {
    const payload = toServiceRecordPayload(
      validForm({ workshop_name: '  Highway Motors  ', service_description: '   ', notes: '' }),
    )
    expect(payload.workshop_name).toBe('Highway Motors')
    expect(payload.service_description).toBeNull()
    expect(payload.notes).toBeNull()
  })

  it('converts numeric strings to numbers and blanks to null', () => {
    const payload = toServiceRecordPayload(validForm({ odometer_reading: '41000', labour_cost: '', total_cost: '5000' }))
    expect(payload.odometer_reading).toBe(41000)
    expect(payload.labour_cost).toBeNull()
    expect(payload.total_cost).toBe(5000)
  })

  it('caps the linked maintenance items at 50', () => {
    const keys = Array.from({ length: 80 }, (_, i) => `k${i}`)
    expect(toServiceRecordPayload(validForm({ task_keys: keys })).task_keys).toHaveLength(50)
  })

  it('defaults missing task_keys to an empty array (never undefined)', () => {
    expect(toServiceRecordPayload(validForm({ task_keys: undefined })).task_keys).toEqual([])
    expect(toServiceRecordPayload(validForm({ task_keys: 'engine_oil' })).task_keys).toEqual([])
  })
})

describe('toServiceRecordForm', () => {
  it('round-trips a stored record back into editable values', () => {
    const stored = {
      id: 'r1',
      vehicle_id: 'v1',
      service_date: '2026-05-01',
      odometer_reading: 41000,
      workshop_name: 'Highway Motors',
      total_cost: 5000,
      task_keys: ['engine_oil'],
    }
    const form = toServiceRecordForm(stored)
    expect(form.service_date).toBe('2026-05-01')
    expect(form.workshop_name).toBe('Highway Motors')
    expect(form.task_keys).toEqual(['engine_oil'])
    // A copy is returned, so editing the form cannot mutate the stored record.
    form.task_keys.push('air_filter')
    expect(stored.task_keys).toEqual(['engine_oil'])
  })

  it('tolerates a record with nulls', () => {
    const form = toServiceRecordForm({ service_date: '2026-05-01' })
    expect(form.workshop_name).toBe('')
    expect(form.task_keys).toEqual([])
  })
})

describe('recordTotal', () => {
  it('prefers the total, falls back to labour, then to zero', () => {
    expect(recordTotal({ total_cost: 5000, labour_cost: 1500 })).toBe(5000)
    expect(recordTotal({ total_cost: null, labour_cost: 1500 })).toBe(1500)
    expect(recordTotal({})).toBe(0)
  })
})
