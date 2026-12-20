import { Badge, Button, Card, EmptyState } from '@/components/ui/Primitives'
import { Icon } from '@/components/ui/Icons'
import { formatDate, formatINR, formatNumber } from '@/lib/utils'
import { recordTotal, hasRecordedCost } from '@/services/serviceRecords'

/** Human label for a linked maintenance item, falling back to the raw key. */
const labelForKey = (key, lookup) => lookup[key] ?? key.replace(/_/g, ' ')

export function ServiceRecordRow({ record, tasks = [], onEdit, onDelete, busy = false }) {
  const lookup = Object.fromEntries((tasks ?? []).map((task) => [task.task_key, task.task_name]))
  const linkedKeys = Array.isArray(record.task_keys) ? record.task_keys : []
  const total = recordTotal(record)
  const hasTotal = hasRecordedCost(record)

  return (
    <div className="border-b border-slate-100 px-5 py-4 last:border-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-ink-800">{formatDate(record.service_date)}</h3>
            {record.workshop_name ? (
              <span className="text-sm text-slate-500">· {record.workshop_name}</span>
            ) : null}
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
            {record.odometer_reading != null ? (
              <span className="flex items-center gap-1.5">
                <Icon name="gauge" className="h-3.5 w-3.5" />
                {formatNumber(record.odometer_reading)} km
              </span>
            ) : null}
            {hasTotal ? (
              <span className="flex items-center gap-1.5">
                <Icon name="wallet" className="h-3.5 w-3.5" />
                {formatINR(total)}
              </span>
            ) : null}
            {record.invoice_url ? (
              <a
                href={record.invoice_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 font-medium text-brand-600 hover:text-brand-700"
              >
                <Icon name="invoice" className="h-3.5 w-3.5" />
                Invoice
              </a>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onEdit ? (
            <Button variant="ghost" size="sm" icon="edit" onClick={() => onEdit(record)} disabled={busy}>
              Edit
            </Button>
          ) : null}
          {onDelete ? (
            <Button variant="ghost" size="sm" icon="trash" onClick={() => onDelete(record)} disabled={busy}>
              Delete
            </Button>
          ) : null}
        </div>
      </div>

      {record.service_description ? (
        <p className="mt-2.5 text-sm leading-relaxed text-slate-600">{record.service_description}</p>
      ) : null}

      {record.parts_replaced ? (
        <p className="mt-1.5 text-xs text-slate-500">
          <span className="font-medium text-slate-600">Parts:</span> {record.parts_replaced}
        </p>
      ) : null}

      {linkedKeys.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {linkedKeys.map((key) => (
            <Badge key={key} tone="brand" icon="check">
              {labelForKey(key, lookup)}
            </Badge>
          ))}
        </div>
      ) : null}

      {record.notes ? (
        <p className="mt-2.5 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
          {record.notes}
        </p>
      ) : null}
    </div>
  )
}

export function ServiceRecordList({
  records = [],
  tasks = [],
  onEdit,
  onDelete,
  busyId = null,
  emptyHint,
  plain = false,
}) {
  if (records.length === 0) {
    return (
      <EmptyState
        icon="wrench"
        title="No service records yet"
        description={
          emptyHint ??
          'Add your first visit - the date, odometer and what was done - and the maintenance schedule will update itself.'
        }
      />
    )
  }

  const rows = records.map((record) => (
    <ServiceRecordRow
      key={record.id}
      record={record}
      tasks={tasks}
      onEdit={onEdit}
      onDelete={onDelete}
      busy={busyId === record.id}
    />
  ))

  if (plain) return <div>{rows}</div>
  return <Card className="overflow-hidden">{rows}</Card>
}
