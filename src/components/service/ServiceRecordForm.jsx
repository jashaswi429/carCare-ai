import { useState } from 'react'
import { Alert, Button, Card, CardHeader, Field, Input, Textarea } from '@/components/ui/Primitives'
import { Icon } from '@/components/ui/Icons'
import { EMPTY_SERVICE_RECORD, validateServiceRecord } from '@/services/serviceRecords'
import { toISODate } from '@/lib/utils'

const today = () => toISODate(new Date())

/**
 * Form to add or edit a single service record (Phase 3).
 *
 * Mirrors VehicleForm: local validation via the shared `validateServiceRecord`
 * so the browser and the database enforce identical limits, and the caller's
 * `onSubmit` is awaited so the save/error states are real.
 *
 * `tasks` are the vehicle's current maintenance items; ticking one links the
 * record to that item so the schedule is recalculated from this visit.
 */
export function ServiceRecordForm({
  initialValues = EMPTY_SERVICE_RECORD,
  tasks = [],
  onSubmit,
  onCancel,
  submitLabel = 'Save record',
}) {
  const [form, setForm] = useState({ ...EMPTY_SERVICE_RECORD, ...initialValues })
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const update = (key) => (event) => {
    const { value } = event.target
    setForm((current) => ({ ...current, [key]: value }))
  }

  const toggleTask = (taskKey) => () => {
    setForm((current) => {
      const selected = current.task_keys ?? []
      const next = selected.includes(taskKey)
        ? selected.filter((key) => key !== taskKey)
        : [...selected, taskKey]
      return { ...current, task_keys: next }
    })
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setError('')
    const nextErrors = validateServiceRecord(form)
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) {
      setError('Please fix the highlighted fields.')
      return
    }

    setSubmitting(true)
    try {
      await onSubmit(form)
    } catch (cause) {
      setError(cause.message)
    } finally {
      setSubmitting(false)
    }
  }

  const selectedKeys = form.task_keys ?? []

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      {error ? <Alert tone="danger">{error}</Alert> : null}

      <Card>
        <CardHeader
          icon="wrench"
          title="Service details"
          subtitle="What was done, where and at what odometer reading."
        />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Service date" htmlFor="service_date" required error={errors.service_date}>
            <Input
              id="service_date"
              type="date"
              max={today()}
              value={form.service_date}
              onChange={update('service_date')}
              invalid={Boolean(errors.service_date)}
            />
          </Field>

          <Field
            label="Odometer (km)"
            htmlFor="odometer_reading"
            error={errors.odometer_reading}
            hint="The reading shown on the bill at the time of service."
          >
            <Input
              id="odometer_reading"
              type="number"
              min="0"
              inputMode="numeric"
              placeholder="42000"
              value={form.odometer_reading}
              onChange={update('odometer_reading')}
              invalid={Boolean(errors.odometer_reading)}
            />
          </Field>

          <Field label="Workshop / garage" htmlFor="workshop_name" error={errors.workshop_name}>
            <Input
              id="workshop_name"
              placeholder="Highway Motors"
              value={form.workshop_name}
              onChange={update('workshop_name')}
              invalid={Boolean(errors.workshop_name)}
            />
          </Field>

          <div className="sm:col-span-2">
            <Field label="What was done" htmlFor="service_description" error={errors.service_description}>
              <Textarea
                id="service_description"
                rows={3}
                placeholder="e.g. Periodic service - engine oil, oil filter and air filter replaced."
                value={form.service_description}
                onChange={update('service_description')}
              />
            </Field>
          </div>

          <div className="sm:col-span-2">
            <Field label="Parts replaced" htmlFor="parts_replaced" error={errors.parts_replaced}>
              <Textarea
                id="parts_replaced"
                rows={2}
                placeholder="e.g. Engine oil 3.5L, oil filter, air filter, spark plugs x4"
                value={form.parts_replaced}
                onChange={update('parts_replaced')}
              />
            </Field>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader icon="wallet" title="Cost & invoice" subtitle="Optional, but it makes your expense history much more useful." />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Labour cost (₹)" htmlFor="labour_cost" error={errors.labour_cost}>
            <Input
              id="labour_cost"
              type="number"
              min="0"
              inputMode="numeric"
              placeholder="1500"
              value={form.labour_cost}
              onChange={update('labour_cost')}
              invalid={Boolean(errors.labour_cost)}
            />
          </Field>

          <Field
            label="Total bill (₹)"
            htmlFor="total_cost"
            error={errors.total_cost}
            hint="The grand total on the invoice, if shown."
          >
            <Input
              id="total_cost"
              type="number"
              min="0"
              inputMode="numeric"
              placeholder="5000"
              value={form.total_cost}
              onChange={update('total_cost')}
              invalid={Boolean(errors.total_cost)}
            />
          </Field>

          <div className="sm:col-span-2">
            <Field
              label="Invoice link"
              htmlFor="invoice_url"
              error={errors.invoice_url}
              hint="Paste a link to a scanned bill you keep online. Uploading files directly arrives in Phase 4."
            >
              <Input
                id="invoice_url"
                type="url"
                placeholder="https://drive.google.com/…"
                value={form.invoice_url}
                onChange={update('invoice_url')}
                invalid={Boolean(errors.invoice_url)}
              />
            </Field>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          icon="check"
          title="Maintenance items completed"
          subtitle="Tick each tracked item this visit covered, so the schedule can move forward."
        />
        <div className="p-5">
          {tasks.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-slate-500">
              <Icon name="info" className="h-4 w-4 text-slate-400" />
              No maintenance items are tracked for this vehicle yet.
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {tasks.map((task) => {
                const checked = selectedKeys.includes(task.task_key)
                return (
                  <label
                    key={task.task_key}
                    className={
                      'flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-sm transition-colors ' +
                      (checked
                        ? 'border-brand-300 bg-brand-50 text-brand-900'
                        : 'border-slate-200 text-ink-800 hover:bg-slate-50')
                    }
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-brand-600"
                      checked={checked}
                      onChange={toggleTask(task.task_key)}
                    />
                    <span className="leading-snug">{task.task_name}</span>
                  </label>
                )
              })}
            </div>
          )}
          {selectedKeys.length > 0 ? (
            <p className="mt-3 text-xs text-slate-500">
              {selectedKeys.length} item{selectedKeys.length === 1 ? '' : 's'} will be marked as completed on this
              date and rescheduled from here.
            </p>
          ) : null}
        </div>
      </Card>

      <Card>
        <CardHeader icon="info" title="Notes" subtitle="Anything else worth remembering about this visit." />
        <div className="p-5">
          <Field label="Notes" htmlFor="notes" error={errors.notes}>
            <Textarea
              id="notes"
              rows={3}
              placeholder="e.g. Mechanic advised checking the front brake pads at the next visit."
              value={form.notes}
              onChange={update('notes')}
            />
          </Field>
        </div>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" loading={submitting}>
          {submitting ? 'Saving record…' : submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="secondary" size="lg" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  )
}
