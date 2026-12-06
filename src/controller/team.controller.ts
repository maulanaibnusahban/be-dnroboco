import type { Request, Response } from 'express'
import { randomBytes } from 'node:crypto'
import QRCode from 'qrcode'
import { z } from 'zod'
import {
    createAttendeanceService,
    createTeamService,
    deleteTeamService,
    getAllCommunityService,
    getAllTeamsService,
    getCommunityRankService,
    getProfileTeamService,
    getStoredQrToken,
    getTeamDashboardService,
    hasPrivateTeamImage,
    updateParticipantByStaff,
    updateProfileTeamService,
    updateStatusRegistrationService,
    updateTeamByStaff,
} from '../service/teams.service'
import { HttpError } from '../utils/func/http-error'
import { sendResponse } from '../utils/func/res'
import { StatusCode } from '../utils/types/types'
import { removeUploadFiles, saveTeamImage, teamImagePath, teamImageUrl, type TeamImageKind } from '../utils/upload'

const uid = z.string().uuid('ID tidak valid.')
const category = z.enum(['SUMO', 'SOCCER'])
const registrationStatus = z.enum(['PENDING', 'APPROVED', 'REJECTED'])
const teamName = z.string().trim().min(3, 'Nama tim minimal 3 karakter.').max(50)
    .regex(/^[\p{L}\p{N} _-]+$/u, 'Nama tim hanya boleh berisi huruf, angka, spasi, strip, atau garis bawah.')
const password = z.string().min(8, 'Kata sandi minimal 8 karakter.')
    .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Kata sandi maksimal 72 byte.')
    .refine((value) => /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value),
        'Kata sandi harus memuat huruf besar, huruf kecil, angka, dan simbol.')
const phone = z.string().trim().regex(/^08[0-9]{8,13}$/, 'Nomor HP harus diawali 08 dan berisi 10 hingga 15 digit.')
const twibbon = z.string().trim().max(2048).url('Link twibbon tidak valid.').startsWith('https://', 'Link twibbon harus menggunakan HTTPS.')
const participantName = z.string().trim().min(3).max(60)
const participantRole = z.enum(['LEADER', 'MEMBER'])

const registrationFields = z.object({
    name: teamName,
    email: z.string().trim().toLowerCase().email('Email tidak valid.').max(191),
    communityName: z.string().trim().min(3, 'Nama komunitas minimal 3 karakter.').max(100),
    category,
    tournamentId: uid,
})

const staffTeamUpdate = registrationFields.pick({ name: true, email: true, communityName: true }).partial().strict()
    .refine((changes) => Object.keys(changes).length > 0, 'Isi data tim yang ingin diubah.')

const staffParticipantUpdate = z.object({
    name: participantName.optional(),
    phone: phone.nullable().optional(),
    twibbon: twibbon.nullable().optional(),
}).strict().refine((changes) => Object.keys(changes).length > 0, 'Isi data peserta yang ingin diubah.')

const publicCredentials = z.object({
    password,
    confirmPassword: z.string(),
}).refine((data) => data.password === data.confirmPassword, 'Konfirmasi kata sandi tidak cocok.')

const updateProfileSchema = z.object({
    name: teamName.optional(),
    currentPassword: z.string().max(72).optional(),
    password: password.optional(),
    confirmPassword: z.string().optional(),
}).refine((data) => !data.password || Boolean(data.currentPassword), 'Kata sandi saat ini wajib diisi.')
    .refine((data) => data.password === data.confirmPassword, 'Konfirmasi kata sandi tidak cocok.')

const listOptions = z.object({
    search: z.string().trim().max(100).optional(),
    category: category.optional(),
    status: registrationStatus.optional(),
    page: z.coerce.number().int().min(1).max(10000).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
})

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
    const result = schema.safeParse(data)
    if (!result.success) {
        throw new HttpError(StatusCode.BAD_REQUEST, result.error.issues[0]?.message ?? 'Data yang dikirim tidak valid.')
    }
    return result.data
}

function repeated(value: unknown): unknown[] {
    if (value === undefined) return []
    return Array.isArray(value) ? value : [value]
}

function parseParticipants(body: Record<string, unknown>, staff: boolean) {
    const names = parse(z.array(participantName).min(1).max(5), repeated(body.participantsName))
    const roles = parse(z.array(participantRole), repeated(body.participantsRoleInTeam))
    const phones = staff
        ? parse(z.array(phone.or(z.literal(''))), repeated(body.participantsPhone))
        : parse(z.array(phone), repeated(body.participantsPhone))
    const twibbons = staff
        ? parse(z.array(twibbon.or(z.literal(''))), repeated(body.participantsTwibbon))
        : parse(z.array(twibbon), repeated(body.participantsTwibbon))
    if (roles.length !== names.length || (!staff && (phones.length !== names.length || twibbons.length !== names.length))
        || (phones.length !== 0 && phones.length !== names.length) || (twibbons.length !== 0 && twibbons.length !== names.length)) {
        throw new HttpError(StatusCode.BAD_REQUEST, 'Data setiap anggota tim harus lengkap.')
    }
    if (roles.filter((role) => role === 'LEADER').length !== 1) {
        throw new HttpError(StatusCode.BAD_REQUEST, 'Tim harus memiliki tepat satu ketua.')
    }
    return names.map((name, index) => ({
        name,
        roleInTeam: roles[index],
        phone: phones[index] || undefined,
        twibbon: twibbons[index] || undefined,
    }))
}

async function withUploads<T>(
    req: Request,
    write: (
        files: Record<string, Express.Multer.File[]>,
        save: (file: Express.Multer.File, kind: TeamImageKind) => Promise<string>,
    ) => Promise<T>,
) {
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>
    const temporaryPaths = Object.values(files).flat().map((file) => file.path)
    const createdPaths: string[] = []
    try {
        const result = await write(files, async (file, kind) => {
            const saved = await saveTeamImage(file, kind)
            createdPaths.push(saved.path)
            return saved.url
        })
        createdPaths.length = 0
        return result
    } finally {
        await removeUploadFiles([...temporaryPaths, ...createdPaths])
    }
}

export const createTeamController = async (req: Request, res: Response) => {
    const registration = await withUploads(req, async (files, save) => {
        const team = parse(registrationFields, req.body)
        const credentials = parse(publicCredentials, req.body)
        const participants = parseParticipants(req.body, false)
        const images = files.participantsImage ?? []
        const identityCards = files.participantsIdentityCardImage ?? []
        const invoice = files.invoice?.[0]
        if (!invoice || images.length !== participants.length || identityCards.length !== participants.length) {
            throw new HttpError(StatusCode.BAD_REQUEST, 'Bukti pembayaran, foto, dan kartu identitas setiap anggota wajib diunggah.')
        }

        const invoiceUrl = await save(invoice, 'invoice')
        const logo = files.logo?.[0] && await save(files.logo[0], 'logo')
        const participantData = []
        for (const [index, participant] of participants.entries()) {
            participantData.push({
                ...participant,
                image: await save(images[index], 'participant'),
                identityCardImage: await save(identityCards[index], 'id-card'),
            })
        }
        return createTeamService({ ...team, password: credentials.password, invoice: invoiceUrl, logo, participants: participantData })
    })
    sendResponse(res, StatusCode.CREATED, 'Pendaftaran tim berhasil.', registration)
}

export const createTeamByAdminController = async (req: Request, res: Response) => {
    const team = parse(registrationFields, req.body)
    const pass = parse(password.or(z.literal('')).optional(), req.body.password)
    const participants = parseParticipants(req.body, true)
    const initialPassword = pass ? undefined : 'R!9a' + randomBytes(18).toString('base64url')
    const registration = await createTeamService({ ...team, password: pass || initialPassword!, participants })
    res.set('Cache-Control', 'no-store')
    sendResponse(res, StatusCode.CREATED, 'Pendaftaran tim berhasil.', { ...registration, initialPassword })
}

export const getAllTeamsController = async (req: Request, res: Response) => {
    const { page, pageSize, ...filters } = parse(listOptions, req.query)
    const take = page || pageSize ? pageSize ?? 25 : undefined
    const skip = take ? ((page ?? 1) - 1) * take : undefined
    sendResponse(res, StatusCode.SUCCESS, 'Daftar tim berhasil diambil.', await getAllTeamsService({ ...filters, take, skip }))
}

export const getProfileTeamController = async (req: Request, res: Response) => {
    sendResponse(res, StatusCode.SUCCESS, 'Profil tim berhasil diambil.', await getProfileTeamService(req.user!.uid))
}

export const updateProfileTeamController = async (req: Request, res: Response) => {
    const team = await withUploads(req, async (files, save) => {
        const profile = parse(updateProfileSchema, req.body ?? {})
        const logo = files.logo?.[0] && await save(files.logo[0], 'logo')
        if (!profile.name && !profile.password && !logo) {
            throw new HttpError(StatusCode.BAD_REQUEST, 'Isi nama, kata sandi, atau logo yang ingin diubah.')
        }
        return updateProfileTeamService(req.user!.uid, { ...profile, logo })
    })
    sendResponse(res, StatusCode.SUCCESS, 'Profil tim berhasil diperbarui.', team)
}

export const updateTeamByStaffController = async (req: Request, res: Response) => {
    const team = await updateTeamByStaff(parse(uid, req.params.uid), parse(staffTeamUpdate, req.body))
    sendResponse(res, StatusCode.SUCCESS, 'Data tim tersimpan.', team)
}

export const updateParticipantByStaffController = async (req: Request, res: Response) => {
    const participant = await updateParticipantByStaff(
        parse(uid, req.params.uid),
        parse(uid, req.params.participantId),
        parse(staffParticipantUpdate, req.body),
    )
    sendResponse(res, StatusCode.SUCCESS, 'Data peserta tersimpan.', participant)
}

export const getTeamDashboardController = async (req: Request, res: Response) => {
    sendResponse(res, StatusCode.SUCCESS, 'Dasbor tim berhasil diambil.', await getTeamDashboardService(req.user!.uid))
}

export const getAllCommunityController = async (_req: Request, res: Response) => {
    sendResponse(res, StatusCode.SUCCESS, 'Daftar komunitas berhasil diambil.', await getAllCommunityService())
}

export const getCommunityRankController = async (req: Request, res: Response) => {
    const tournamentId = parse(uid.optional(), req.query.tournamentId)
    sendResponse(res, StatusCode.SUCCESS, 'Peringkat komunitas berhasil diambil.', await getCommunityRankService(tournamentId))
}

export const createAttendeanceController = async (req: Request, res: Response) => {
    const { token } = parse(z.object({ token: z.string().trim().min(1).max(191) }), req.body)
    const attendance = await createAttendeanceService(token, req.user!.uid)
    sendResponse(res, StatusCode.SUCCESS, 'Kehadiran tim tercatat.', attendance)
}

export const updateStatusRegistrationController = async (req: Request, res: Response) => {
    const identifier = parse(uid, req.params.uid)
    const { status } = parse(z.object({ status: registrationStatus }), req.body)
    const registration = await updateStatusRegistrationService(identifier, status)
    sendResponse(res, StatusCode.SUCCESS, 'Status pendaftaran berhasil diperbarui.', registration)
}

export const deleteTeamController = async (req: Request, res: Response) => {
    await deleteTeamService(parse(uid, req.params.uid))
    sendResponse(res, StatusCode.SUCCESS, 'Tim berhasil dihapus.')
}

export const getTeamLogoController = (req: Request, res: Response, next: (error?: unknown) => void) => {
    const filename = typeof req.params.filename === 'string' && teamImagePath('logo', req.params.filename)
    if (!filename) throw new HttpError(StatusCode.NOT_FOUND, 'Logo tidak ditemukan.')
    res.sendFile(filename, { maxAge: '1d' }, (error) => {
        if (error) next(new HttpError(StatusCode.NOT_FOUND, 'Logo tidak ditemukan.'))
    })
}

export const getPrivateTeamImageController = async (req: Request, res: Response, next: (error?: unknown) => void) => {
    const kind = parse(z.enum(['invoice', 'participant', 'id-card', 'qr']), req.params.kind)
    const filename = parse(z.string(), req.params.filename)
    const teamId = req.user!.role === 'PARTICIPANT' ? req.user!.uid : undefined
    res.set('Cache-Control', 'private, no-store')
    if (kind === 'qr') {
        const token = await getStoredQrToken(parse(uid, filename), teamId)
        if (!token) throw new HttpError(StatusCode.NOT_FOUND, 'QR pendaftaran tidak ditemukan.')
        const buffer = await QRCode.toBuffer(token, { width: 300, margin: 2 })
        res.type('png').send(buffer)
        return
    }

    const filePath = teamImagePath(kind, filename)
    if (!filePath || !(await hasPrivateTeamImage(kind, teamImageUrl(kind, filename), teamId))) {
        throw new HttpError(StatusCode.NOT_FOUND, 'Gambar tidak ditemukan.')
    }
    res.sendFile(filePath, { cacheControl: false }, (error) => {
        if (error) next(new HttpError(StatusCode.NOT_FOUND, 'Gambar tidak ditemukan.'))
    })
}