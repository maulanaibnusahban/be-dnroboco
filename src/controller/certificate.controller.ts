import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import { prisma } from '../config/prisma'
import { cleanEventFile, eventFilePath, saveEventFile } from '../utils/event-files'
import { HttpError } from '../utils/func/http-error'
import { sendResponse } from '../utils/func/res'
import { StatusCode } from '../utils/types/types'

const publicFields = {
    uid: true,
    filename: true,
    tournament: { select: { name: true, slug: true } },
} satisfies Prisma.CertificateSelect

export const listCertificates = async (req: Request, res: Response) => {
    const certificates = await prisma.certificate.findMany({
        where: { teamId: req.user!.uid },
        select: publicFields,
        orderBy: { createdAt: 'desc' },
    })
    sendResponse(res, StatusCode.SUCCESS, 'Daftar sertifikat.', certificates)
}

export const downloadCertificate = async (req: Request<{ uid: string }>, res: Response) => {
    const certificate = await prisma.certificate.findFirstOrThrow({
        where: { uid: req.params.uid, teamId: req.user!.uid },
    })
    res.set('Cache-Control', 'private, no-store')
    res.download(eventFilePath('certificates', certificate.filePath), certificate.filename)
}

export const uploadCertificate = async (req: Request<{ tourId: string; teamId: string }>, res: Response) => {
    const { tourId: tournamentId, teamId } = req.params
    const file = req.file
    if (!file || file.buffer.toString('ascii', 0, 5) !== '%PDF-') {
        throw new HttpError(StatusCode.BAD_REQUEST, 'Unggah sertifikat dalam format PDF.')
    }
    const registration = await prisma.registration.findFirst({
        where: { tournamentId, teamId, status: 'APPROVED' },
        select: { uid: true },
    })
    if (!registration) throw new HttpError(StatusCode.NOT_FOUND, 'Pendaftaran terverifikasi tidak ditemukan.')

    const filePath = await saveEventFile('certificates', file.buffer, 'pdf')
    try {
        const filename = 'sertifikat-dn-roboco.pdf'
        const { previous, certificate } = await prisma.$transaction(async (tx) => {
            const where = { tournamentId_teamId: { tournamentId, teamId } }
            const previous = await tx.certificate.findUnique({ where, select: { filePath: true } })
            const certificate = await tx.certificate.upsert({
                where,
                create: { tournamentId, teamId, filePath, filename },
                update: { filePath, filename },
                select: publicFields,
            })
            return { previous, certificate }
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
        await cleanEventFile('certificates', previous?.filePath)
        sendResponse(res, StatusCode.SUCCESS, 'Sertifikat disimpan.', certificate)
    } catch (error) {
        await cleanEventFile('certificates', filePath)
        throw error
    }
}
