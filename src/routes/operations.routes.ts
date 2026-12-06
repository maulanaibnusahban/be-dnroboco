import { Router } from 'express'
import { z } from 'zod'
import { requireRoles } from '../middleware/auth.middleware'
import {
    deleteUnusedField, emitAssignmentUpdate, refereeOperations, saveField, tournamentOperations, updateReferee,
} from '../service/field-operations.service'
import { assignMatch, autoAssign } from '../service/operations.service'
import { sendResponse } from '../utils/func/res'
import { StatusCode } from '../utils/types/types'

const router = Router()
const admin = requireRoles('ADMIN')
const referee = requireRoles('REFREE')
const category = z.enum(['SOCCER', 'SUMO'])
const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value))
const id = z.string().trim().min(1).max(191)
const turnoverMinutes = z.number().int().min(0).max(60).optional()
const fieldInput = z.strictObject({
    code: z.string().trim().min(1).max(32).regex(/^[a-z\d-]+$/i).transform((value) => value.toUpperCase()),
    name: z.string().trim().min(1).max(191),
    category,
    status: z.enum(['AVAILABLE', 'MAINTENANCE', 'INACTIVE']),
    refereeId: id.nullable().optional(),
})

router.get('/tournaments/:tournamentId', admin, async (req, res) => {
    sendResponse(res, StatusCode.SUCCESS, 'Operasional turnamen.', await tournamentOperations(req.params.tournamentId))
})

router.post('/tournaments/:tournamentId/fields', admin, async (req, res) => {
    const input = fieldInput.parse(req.body)
    const field = await saveField(req.params.tournamentId, input, req.user!.uid)
    sendResponse(res, StatusCode.CREATED, 'Lapangan berhasil dibuat.', field)
})

router.patch('/tournaments/:tournamentId/fields/:fieldId', admin, async (req, res) => {
    const input = fieldInput.partial().parse(req.body)
    const field = await saveField(req.params.tournamentId, input, req.user!.uid, req.params.fieldId)
    sendResponse(res, StatusCode.SUCCESS, 'Lapangan berhasil diperbarui.', field)
})

router.delete('/tournaments/:tournamentId/fields/:fieldId', admin, async (req, res) => {
    const result = await deleteUnusedField(req.params.tournamentId, req.params.fieldId)
    sendResponse(res, StatusCode.SUCCESS, 'Lapangan berhasil dihapus.', result)
})

router.patch('/referees/:refereeId', admin, async (req, res) => {
    const input = z.strictObject({
        username: z.string().trim().min(1).max(191).regex(/^[a-z\d][a-z\d._-]*$/i).transform((value) => value.toLowerCase()).nullable().optional(),
        category: category.nullable().optional(),
        available: z.boolean().optional(),
    }).parse(req.body)
    const result = await updateReferee(req.params.refereeId, input, req.user!.uid)
    sendResponse(res, StatusCode.SUCCESS, 'Penugasan wasit berhasil diperbarui.', result)
})

router.post('/tournaments/:tournamentId/assign', admin, async (req, res) => {
    const input = z.strictObject({ startAt: date.optional(), turnoverMinutes }).parse(req.body ?? {})
    const result = await autoAssign(req.params.tournamentId, { ...input, actorId: req.user!.uid })
    await emitAssignmentUpdate(req.params.tournamentId)
    sendResponse(res, StatusCode.SUCCESS, 'Penugasan otomatis selesai.', result)
})

router.patch('/tournaments/:tournamentId/matches/:matchId', admin, async (req, res) => {
    const input = z.strictObject({ fieldId: id, scheduledAt: date, turnoverMinutes }).parse(req.body)
    const result = await assignMatch(req.params.matchId, { ...input, actorId: req.user!.uid }, req.params.tournamentId)
    await emitAssignmentUpdate(req.params.tournamentId, req.params.matchId)
    sendResponse(res, StatusCode.SUCCESS, 'Jadwal dan penugasan diperbarui.', result)
})

router.get('/referee', referee, async (req, res) => {
    sendResponse(res, StatusCode.SUCCESS, 'Lapangan dan pertandingan wasit.', await refereeOperations(req.user!.uid))
})

export default router
