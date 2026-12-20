import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { db } from '@/data/backend'
import { useAuth } from '@/context/AuthContext'
import { buildTaskRows, recomputeTasksFromHistory, sortServiceRecords } from '@/services/maintenanceEngine'
import { toServiceRecordPayload } from '@/services/serviceRecords'

const VehiclesContext = createContext(null)

const ACTIVE_KEY = 'acc.activeVehicleId'

/** Return a copy of a keyed map without one entry (used on delete). */
const omitKey = (map, key) => {
  const next = { ...map }
  delete next[key]
  return next
}

export function VehiclesProvider({ children }) {
  const { user } = useAuth()
  const [vehicles, setVehicles] = useState([])
  const [tasksByVehicle, setTasksByVehicle] = useState({})
  const [recordsByVehicle, setRecordsByVehicle] = useState({})
  const [activeVehicleId, setActiveVehicleIdState] = useState(
    () => window.localStorage.getItem(ACTIVE_KEY) || null,
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const setActiveVehicleId = useCallback((vehicleId) => {
    setActiveVehicleIdState(vehicleId)
    if (vehicleId) window.localStorage.setItem(ACTIVE_KEY, vehicleId)
    else window.localStorage.removeItem(ACTIVE_KEY)
  }, [])

  /** Load vehicles plus their maintenance tasks and service history. */
  const refresh = useCallback(async () => {
    if (!user) {
      setVehicles([])
      setTasksByVehicle({})
      setRecordsByVehicle({})
      setLoading(false)
      return []
    }

    setLoading(true)
    setError(null)
    try {
      const list = await db.listVehicles(user.id)
      const taskEntries = await Promise.all(
        list.map(async (vehicle) => [vehicle.id, await db.listMaintenanceTasks(vehicle.id)]),
      )
      const recordEntries = await Promise.all(
        list.map(async (vehicle) => [vehicle.id, await db.listServiceRecords(vehicle.id)]),
      )

      setVehicles(list)
      setTasksByVehicle(Object.fromEntries(taskEntries))
      setRecordsByVehicle(Object.fromEntries(recordEntries))

      const stillValid = list.some((vehicle) => vehicle.id === activeVehicleId)
      if (!stillValid) setActiveVehicleId(list[0]?.id ?? null)

      return list
    } catch (cause) {
      setError(cause.message)
      return []
    } finally {
      setLoading(false)
    }
  }, [user, activeVehicleId, setActiveVehicleId])

  useEffect(() => {
    refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id])

  /**
   * Onboard a vehicle: persist the profile and the generated maintenance
   * schedule (Phase 2 calculation) in a single operation.
   */
  const addVehicle = useCallback(
    async (formValues) => {
      const payload = {
        user_id: user.id,
        manufacturer: formValues.manufacturer,
        model: formValues.model.trim(),
        variant: formValues.variant?.trim() || null,
        manufacturing_year: Number(formValues.manufacturing_year),
        fuel_type: formValues.fuel_type,
        transmission: formValues.transmission,
        registration_date: formValues.registration_date || null,
        current_odometer: Number(formValues.current_odometer) || 0,
        avg_daily_km: Number(formValues.avg_daily_km) || 40,
        previous_service_date: formValues.previous_service_date || null,
        previous_service_odometer: formValues.previous_service_odometer
          ? Number(formValues.previous_service_odometer)
          : null,
        condition: formValues.condition || null,
        condition_notes: formValues.condition_notes?.trim() || null,
        odometer_updated_at: new Date().toISOString(),
      }

      const tasks = buildTaskRows(payload)
      const created = await db.createVehicle({ vehicle: payload, tasks })

      setVehicles((current) => [created.vehicle, ...current])
      setTasksByVehicle((current) => ({ ...current, [created.vehicle.id]: created.tasks }))
      setRecordsByVehicle((current) => ({ ...current, [created.vehicle.id]: [] }))
      setActiveVehicleId(created.vehicle.id)

      return created.vehicle
    },
    [user, setActiveVehicleId],
  )

  const patchVehicle = useCallback(async (vehicleId, patch) => {
    const updated = await db.updateVehicle(vehicleId, patch)
    setVehicles((current) => current.map((v) => (v.id === vehicleId ? updated : v)))
    return updated
  }, [])

  /** Recalculate a vehicle's schedule from its history and persist the result. */
  const recomputeForVehicle = useCallback(
    async (vehicle, records) => {
      const tasks = tasksByVehicle[vehicle.id] ?? []
      const recalculated = recomputeTasksFromHistory(tasks, records, vehicle)
      if (recalculated.length > 0) await db.syncMaintenanceTasks(recalculated)
      setTasksByVehicle((current) => ({ ...current, [vehicle.id]: recalculated }))
      return recalculated
    },
    [tasksByVehicle],
  )

  /** Odometer updates are the main driver of prediction accuracy. */
  const updateOdometer = useCallback(
    async (vehicleId, odometer) => {
      const updated = await patchVehicle(vehicleId, {
        current_odometer: Number(odometer) || 0,
        odometer_updated_at: new Date().toISOString(),
      })
      await recomputeForVehicle(updated, recordsByVehicle[vehicleId] ?? [])
      return updated
    },
    [patchVehicle, recomputeForVehicle, recordsByVehicle],
  )

  const removeVehicle = useCallback(
    async (vehicleId) => {
      await db.deleteVehicle(vehicleId)
      setVehicles((current) => current.filter((v) => v.id !== vehicleId))
      setTasksByVehicle((current) => omitKey(current, vehicleId))
      setRecordsByVehicle((current) => omitKey(current, vehicleId))
      if (activeVehicleId === vehicleId) {
        const remaining = vehicles.filter((v) => v.id !== vehicleId)
        setActiveVehicleId(remaining[0]?.id ?? null)
      }
    },
    [activeVehicleId, vehicles, setActiveVehicleId],
  )

  // --- Service history (Phase 3) -----------------------------------------
  // Every write immediately recalculates the maintenance schedule from the
  // resulting history, so the dashboard always reflects the latest records.

  const addServiceRecord = useCallback(
    async (vehicleId, formValues) => {
      const vehicle = vehicles.find((item) => item.id === vehicleId)
      if (!vehicle) throw new Error('Vehicle not found.')

      const created = await db.createServiceRecord({
        ...toServiceRecordPayload(formValues),
        vehicle_id: vehicleId,
      })
      const nextRecords = sortServiceRecords([...(recordsByVehicle[vehicleId] ?? []), created])
      setRecordsByVehicle((current) => ({ ...current, [vehicleId]: nextRecords }))

      // A record's odometer is newer knowledge: keep the vehicle in step so
      // every projection matches the day the car was last serviced.
      let currentVehicle = vehicle
      if (
        created.odometer_reading != null &&
        Number(created.odometer_reading) > Number(vehicle.current_odometer)
      ) {
        currentVehicle = await patchVehicle(vehicleId, {
          current_odometer: Number(created.odometer_reading),
          odometer_updated_at: new Date().toISOString(),
        })
      }

      await recomputeForVehicle(currentVehicle, nextRecords)
      return created
    },
    [vehicles, recordsByVehicle, patchVehicle, recomputeForVehicle],
  )

  const editServiceRecord = useCallback(
    async (vehicleId, recordId, formValues) => {
      const vehicle = vehicles.find((item) => item.id === vehicleId)
      if (!vehicle) throw new Error('Vehicle not found.')

      const updated = await db.updateServiceRecord(recordId, toServiceRecordPayload(formValues))
      const nextRecords = sortServiceRecords(
        (recordsByVehicle[vehicleId] ?? []).map((row) => (row.id === recordId ? updated : row)),
      )
      setRecordsByVehicle((current) => ({ ...current, [vehicleId]: nextRecords }))
      await recomputeForVehicle(vehicle, nextRecords)
      return updated
    },
    [vehicles, recordsByVehicle, recomputeForVehicle],
  )

  const removeServiceRecord = useCallback(
    async (vehicleId, recordId) => {
      const vehicle = vehicles.find((item) => item.id === vehicleId)
      if (!vehicle) throw new Error('Vehicle not found.')

      await db.deleteServiceRecord(recordId)
      const nextRecords = (recordsByVehicle[vehicleId] ?? []).filter((row) => row.id !== recordId)
      setRecordsByVehicle((current) => ({ ...current, [vehicleId]: nextRecords }))
      await recomputeForVehicle(vehicle, nextRecords)
    },
    [vehicles, recordsByVehicle, recomputeForVehicle],
  )

  const value = useMemo(() => {
    const activeVehicle = vehicles.find((v) => v.id === activeVehicleId) ?? vehicles[0] ?? null
    return {
      vehicles,
      activeVehicle,
      activeVehicleId: activeVehicle?.id ?? null,
      tasksByVehicle,
      recordsByVehicle,
      activeTasks: activeVehicle ? (tasksByVehicle[activeVehicle.id] ?? []) : [],
      activeRecords: activeVehicle ? (recordsByVehicle[activeVehicle.id] ?? []) : [],
      loading,
      error,
      refresh,
      addVehicle,
      patchVehicle,
      updateOdometer,
      removeVehicle,
      addServiceRecord,
      editServiceRecord,
      removeServiceRecord,
      selectVehicle: setActiveVehicleId,
    }
  }, [
    vehicles,
    activeVehicleId,
    tasksByVehicle,
    recordsByVehicle,
    loading,
    error,
    refresh,
    addVehicle,
    patchVehicle,
    updateOdometer,
    removeVehicle,
    addServiceRecord,
    editServiceRecord,
    removeServiceRecord,
    setActiveVehicleId,
  ])

  return <VehiclesContext.Provider value={value}>{children}</VehiclesContext.Provider>
}

export function useVehicles() {
  const context = useContext(VehiclesContext)
  if (!context) throw new Error('useVehicles must be used inside <VehiclesProvider>.')
  return context
}
