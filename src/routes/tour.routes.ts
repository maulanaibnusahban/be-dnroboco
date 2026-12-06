import { Router } from 'express'
import {
    createTournamentController,
    deleteTournamentController,
    getALlTournamentsController,
    getDetailTournamentController,
    serveTournamentImage,
    updateSettingsController,
    updateTournamentController,
} from '../controller/tournament.controller'
import { uploadCertificate } from '../controller/certificate.controller'
import { requireRoles } from '../middleware/auth.middleware'
import { eventUpload } from '../utils/event-files'

const router = Router()
const admin = requireRoles('ADMIN')

router.post('/create', admin, eventUpload.single('image'), createTournamentController)
router.put('/:tourId/settings/update', admin, updateSettingsController)
router.put('/:tourId/certificates/:teamId', admin, eventUpload.single('certificate'), uploadCertificate)
router.get('/get', getALlTournamentsController)
router.get('/get/:slug', getDetailTournamentController)
router.get('/images/:filename', serveTournamentImage)
router.put('/update/:uid', admin, eventUpload.single('image'), updateTournamentController)
router.delete('/delete/:uid', admin, deleteTournamentController)

export default router
