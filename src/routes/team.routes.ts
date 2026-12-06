import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { downloadCertificate, listCertificates } from '../controller/certificate.controller'
import {
    createAttendeanceController,
    createTeamByAdminController,
    createTeamController,
    deleteTeamController,
    getAllCommunityController,
    getAllTeamsController,
    getCommunityRankController,
    getPrivateTeamImageController,
    getProfileTeamController,
    getTeamDashboardController,
    getTeamLogoController,
    updateParticipantByStaffController,
    updateProfileTeamController,
    updateStatusRegistrationController,
    updateTeamByStaffController,
} from '../controller/team.controller'
import { requireRoles } from '../middleware/auth.middleware'
import { uploadTeamImages } from '../utils/upload'

const router = Router()
const registrationStaff = requireRoles('ADMIN', 'PENDAF')
const participant = requireRoles('PARTICIPANT')
const registrationLimit = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { success: false, status: 429, message: 'Terlalu banyak pengajuan. Coba lagi beberapa menit.' },
})

router.post('/registration', registrationLimit, uploadTeamImages([
    { name: 'invoice', maxCount: 1 },
    { name: 'logo', maxCount: 1 },
    { name: 'participantsImage', maxCount: 5 },
    { name: 'participantsIdentityCardImage', maxCount: 5 },
]), createTeamController)
router.post('/create-by-admin', registrationStaff, createTeamByAdminController)
router.post('/attendeance', registrationStaff, createAttendeanceController)
router.get('/get-all', registrationStaff, getAllTeamsController)
router.get('/profile', participant, getProfileTeamController)
router.get('/dashboard', participant, getTeamDashboardController)
router.put('/update', participant, uploadTeamImages([{ name: 'logo', maxCount: 1 }]), updateProfileTeamController)
router.put('/update/:uid/status', registrationStaff, updateStatusRegistrationController)
router.patch('/:uid', registrationStaff, updateTeamByStaffController)
router.patch('/:uid/participants/:participantId', registrationStaff, updateParticipantByStaffController)
router.delete('/delete/:uid', requireRoles('ADMIN'), deleteTeamController)
router.get('/community', getAllCommunityController)
router.get('/community/rank', getCommunityRankController)
router.get('/logos/:filename', getTeamLogoController)
router.get('/files/:kind/:filename', requireRoles('ADMIN', 'PENDAF', 'PARTICIPANT'), getPrivateTeamImageController)
router.get('/certificate', participant, listCertificates)
router.get('/certificate/:uid', participant, downloadCertificate)

export default router