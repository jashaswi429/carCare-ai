/**
 * Service record form helpers - PHASE 3.
 *
 * Pure, dependency-light functions shared by the form, the page and the data
 * layer so a record is validated and shaped in exactly one place. Limits mirror
 * the CHECK constraints in supabase/schema.sql, so anything the form accepts the
 * database will also accept (and the database is still the final authority).
 */

import { toISODate } from '@/lib/utils'

/** Matches service_records_odometer_range in schema.sql. */
export const MAX_ODOMETER = 2000000

/** numeric(10,2) tops out at 99,999,999.99; keep a sane ceiling below it. */
export const MAX_COST = 100000000

export const EMPTY_SERVICE_RECORD = {
  service_date: '',
  odometer_reading: '',
  workshop_name: '',
  service_description: '',
  parts_replaced: '',
  labour_cost: '',
  total_cost: '',
  invoice_url: '',
  notes: '',
  task_keys: [],
}

const trimOrNull = (value) => {
  const text = typeof value === 'string' ? value.trim() : ''
  return text ? text : null
}

const numberOrNull = (value) => {
  if (value === '' || value == null) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** Convert the form's string values into the exact column shape to persist. */
export function toServiceRecordPayload(form) {
  return {
    service_date: form.service_date || null,
    odometer_reading: numberOrNull(form.odometer_reading),
    workshop_name: trimOrNull(form.workshop_name),
    service_description: trimOrNull(form.service_description),
    parts_replaced: trimOrNull(form.parts_replaced),
    labour_cost: numberOrNull(form.labour_cost),
    total_cost: numberOrNull(form.total_cost),
    invoice_url: trimOrNull(form.invoice_url),
    notes: trimOrNull(form.notes),
    // Only maintenance items the vehicle actually tracks are ever linked.
    task_keys: Array.isArray(form.task_keys) ? form.task_keys.slice(0, 50) : [],
  }
}

/** Turn a stored record back into editable form values. */
export function toServiceRecordForm(record = {}) {
  return {
    service_date: record.service_date ?? '',
    odometer_reading: record.odometer_reading ?? '',
    workshop_name: record.workshop_name ?? '',
    service_description: record.service_description ?? '',
    parts_replaced: record.parts_replaced ?? '',
    labour_cost: record.labour_cost ?? '',
    total_cost: record.total_cost ?? '',
    invoice_url: record.invoice_url ?? '',
    notes: record.notes ?? '',
    task_keys: Array.isArray(record.task_keys) ? [...record.task_keys] : [],
  }
}

const costError = (value) => {
  const cost = Number(value)
  if (!Number.isFinite(cost) || cost < 0) return 'Enter a valid amount.'
  if (cost > MAX_COST) return 'That amount looks too large.'
  return null
}

/** Returns a map of field -> message. Empty object means the form is valid. */
export function validateServiceRecord(form, today = new Date()) {
  const errors = {}

  if (!form.service_date) {
    errors.service_date = 'Choose the date the service was carried out.'
  } else if (form.service_date > toISODate(today)) {
    errors.service_date = 'The service date cannot be in the future.'
  }

  if (form.odometer_reading !== '' && form.odometer_reading != null) {
    const odometer = Number(form.odometer_reading)
    if (!Number.isFinite(odometer) || odometer < 0) {
      errors.odometer_reading = 'Enter the odometer reading in kilometres.'
    } else if (odometer > MAX_ODOMETER) {
      errors.odometer_reading = 'That reading looks unrealistic - please check the value.'
    }
  }

  if (form.labour_cost !== '' && form.labour_cost != null) {
    const error = costError(form.labour_cost)
    if (error) errors.labour_cost = error
  }

  if (form.total_cost !== '' && form.total_cost != null) {
    const error = costError(form.total_cost)
    if (error) errors.total_cost = error
  }

  if ((form.workshop_name ?? '').trim().length > 200) {
    errors.workshop_name = 'Keep the workshop name under 200 characters.'
  }
  if ((form.service_description ?? '').length > 2000) {
    errors.service_description = 'Keep the description under 2,000 characters.'
  }
  if ((form.parts_replaced ?? '').length > 2000) {
    errors.parts_replaced = 'Keep the parts list under 2,000 characters.'
  }
  if ((form.invoice_url ?? '').trim().length > 2048) {
    errors.invoice_url = 'Keep the link under 2,048 characters.'
  }
  const invoiceUrl = (form.invoice_url ?? '').trim()
  if (invoiceUrl && !/^https?:\/\//i.test(invoiceUrl)) {
    errors.invoice_url = 'Enter a full link starting with http:// or https://.'
  }
  if ((form.notes ?? '').length > 2000) {
    errors.notes = 'Keep the notes under 2,000 characters.'
  }

  return errors
}

/**
 * Parse an optional money/number field. `Number(null)` is 0 and `Number('')`
 * is 0, both of which are finite - so a "missing" value must be detected first
 * or every blank field would be counted as a real zero.
 */
const toAmount = (value) => {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** Total that a record represents, used for the cost summary on the page. */
export function recordTotal(record) {
  return toAmount(record?.total_cost) ?? toAmount(record?.labour_cost) ?? 0
}

/** True when the record carries any user-entered cost at all. */
export function hasRecordedCost(record) {
  return toAmount(record?.total_cost) !== null || toAmount(record?.labour_cost) !== null
}
