import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Select,
  SkeletonRows,
  StatCard,
} from '@/components/ui/Primitives'
import { Icon } from '@/components/ui/Icons'
import { formatDate, formatINR, formatNumber, vehicleTitle } from '@/lib/utils'
import { useVehicles } from '@/context/VehiclesContext'
import { EMPTY_SERVICE_RECORD, recordTotal, toServiceRecordForm } from '@/services/serviceRecords'
import { ServiceRecordForm } from '@/components/service/ServiceRecordForm'
import { ServiceRecordList } from '@/components/service/ServiceRecordList'

/**
 * Service history (Phase 3).
 *
 * A chronological record of every workshop visit for the selected vehicle.
 * Adding, editing or deleting a record immediately recalculates that vehicle's
 * maintenance schedule (see VehiclesContext), so the dashboard always reflects
 * the latest history.
 */
export function ServiceHistoryPage() {
  const {
    vehicles,
    activeVehicle,
    activeVehicleId,
    activeRecords,
    activeTasks,
    loading,
    error: loadError,
    selectVehicle,
    addServiceRecord,
    editServiceRecord,
    removeServiceRecord,
  } = useVehicles()

  const [formMode, setFormMode] = useState(null) // null | 'add' | { record }
  const [busyId, setBusyId] = useState(null)
  const [actionError, setActionError] = useState('')

  const summary = useMemo(() => {
    const total = activeRecords.reduce((sum, record) => sum + recordTotal(record), 0)
    return {
      count: activeRecords.length,
      total,
      last: activeRecords[0] ?? null, // already sorted newest-first
    }
  }, [activeRecords])

  if (loading) {
    return (
      <div className="space-y-6">
        <SkeletonRows rows={2} />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="h-28 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </div>
        <SkeletonRows rows={3} />
      </div>
    )
  }

  if (vehicles.length === 0 || !activeVehicle) {
    return (
      <>
        <PageHeader
          eyebrow="Service history"
          title="No vehicle yet"
          description="Service records belong to a vehicle, so add one first."
        />
        <Card className="mt-6">
          <EmptyState
            icon="car"
            title="Add a vehicle to start your history"
            description="Once a vehicle exists you can log every service, workshop visit and expense against it."
            action={
              <Button as={Link} to="/vehicles/new" icon="plus" size="lg">
                Add your vehicle
              </Button>
            }
          />
        </Card>
      </>
    )
  }

  const handleAdd = async (form) => {
    await addServiceRecord(activeVehicle.id, form)
    setFormMode(null)
  }

  const handleEdit = async (form) => {
    await editServiceRecord(activeVehicle.id, formMode.id, form)
    setFormMode(null)
  }

  const handleDelete = async (record) => {
    setActionError('')
    const confirmed = window.confirm(
      `Delete the service record from ${formatDate(record.service_date)}? The maintenance schedule will be recalculated.`,
    )
    if (!confirmed) return

    setBusyId(record.id)
    try {
      await removeServiceRecord(activeVehicle.id, record.id)
    } catch (cause) {
      setActionError(cause.message)
    } finally {
      setBusyId(null)
    }
  }

  const addInitialValues =
    activeVehicle.current_odometer > 0
      ? { ...EMPTY_SERVICE_RECORD, odometer_reading: String(activeVehicle.current_odometer) }
      : EMPTY_SERVICE_RECORD

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Service history"
        title={vehicleTitle(activeVehicle)}
        description="Every service, workshop visit and expense for this vehicle, newest first. Each record keeps your maintenance schedule accurate."
        actions={
          <>
            {vehicles.length > 1 ? (
              <Select
                aria-label="Select vehicle"
                className="w-full sm:w-56"
                value={activeVehicleId ?? ''}
                onChange={(event) => selectVehicle(event.target.value)}
              >
                {vehicles.map((vehicle) => (
                  <option key={vehicle.id} value={vehicle.id}>
                    {vehicleTitle(vehicle)}
                  </option>
                ))}
              </Select>
            ) : null}
            <Button as={Link} to={`/vehicles/${activeVehicle.id}`} variant="secondary" icon="car">
              Vehicle profile
            </Button>
            {formMode ? null : (
              <Button icon="plus" onClick={() => setFormMode('add')}>
                Add record
              </Button>
            )}
          </>
        }
      />

      {loadError ? <Alert tone="danger">{loadError}</Alert> : null}
      {actionError ? <Alert tone="danger">{actionError}</Alert> : null}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Records" value={summary.count} icon="wrench" tone="brand" />
        <StatCard
          label="Total spend (logged)"
          value={summary.count ? formatINR(summary.total) : '—'}
          icon="wallet"
          tone="neutral"
          hint={summary.count ? 'Across all recorded visits' : 'No costs recorded yet'}
        />
        <StatCard
          label="Last service"
          value={summary.last ? formatDate(summary.last.service_date) : '—'}
          icon="clock"
          tone="neutral"
          hint={summary.last?.workshop_name || (summary.last ? undefined : 'No records yet')}
        />
        <StatCard
          label="Odometer now"
          value={formatNumber(activeVehicle.current_odometer)}
          unit="km"
          icon="gauge"
          tone="neutral"
        />
      </section>

      {formMode ? (
        <Card>
          <CardHeader
            icon={formMode === 'add' ? 'plus' : 'edit'}
            title={formMode === 'add' ? 'Add a service record' : 'Edit service record'}
            subtitle={
              formMode === 'add'
                ? 'Enter what you know - only the date is required. Everything else sharpens your predictions.'
                : 'Update the details. The schedule is recalculated as soon as you save.'
            }
            action={
              <Badge tone="neutral" icon="info">
                Verified by you
              </Badge>
            }
          />
          <div className="p-5 pt-4">
            <ServiceRecordForm
              initialValues={formMode === 'add' ? addInitialValues : toServiceRecordForm(formMode)}
              tasks={activeTasks}
              onSubmit={formMode === 'add' ? handleAdd : handleEdit}
              onCancel={() => setFormMode(null)}
              submitLabel={formMode === 'add' ? 'Save record' : 'Save changes'}
            />
          </div>
        </Card>
      ) : null}

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink-800">
            {summary.count} record{summary.count === 1 ? '' : 's'}
          </h2>
          {summary.count > 0 ? (
            <span className="text-xs text-slate-500">
              <Icon name="info" className="mr-1 inline h-3.5 w-3.5 align-[-2px] text-slate-400" />
              Ranges and statuses recalculate automatically from these records.
            </span>
          ) : null}
        </div>

        <ServiceRecordList
          records={activeRecords}
          tasks={activeTasks}
          onEdit={(record) => setFormMode(record)}
          onDelete={handleDelete}
          busyId={busyId}
        />
      </section>
    </div>
  )
}
