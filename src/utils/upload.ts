import type { RequestHandler } from 'express'
import multer from 'multer'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { HttpError } from './func/http-error'
import { StatusCode } from './types/types'

const uploadRoot = path.resolve(process.env.UPLOAD_ROOT || path.resolve(__dirname, '../../uploads'), 'team')
const incoming = path.join(uploadRoot, '.incoming')
const folders = { logo: 'logo', invoice: 'invoices', participant: 'participants', 'id-card': 'id-cards' } as const
export type TeamImageKind = keyof typeof folders

const imageExtensions: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
}

const upload = multer({
    storage: multer.diskStorage({
        destination: (_req, _file, done) => {
            void mkdir(incoming, { recursive: true }).then(() => done(null, incoming), (error: Error) => done(error, incoming))
        },
        filename: (_req, _file, done) => done(null, randomUUID()),
    }),
    fileFilter: (_req, file, done) => {
        if (Object.prototype.hasOwnProperty.call(imageExtensions, file.mimetype)) {
            done(null, true)
        } else {
            done(new HttpError(StatusCode.BAD_REQUEST, 'Format gambar harus JPEG, PNG, atau WebP.'))
        }
    },
    limits: { fileSize: 10 * 1024 * 1024, files: 12, fields: 30, fieldSize: 2048, parts: 42 },
})

export const uploadTeamImages = (fields: multer.Field[]): RequestHandler => {
    const parse = upload.fields(fields)
    return (req, res, next) => {
        parse(req, res, (error: unknown) => {
            if (error instanceof multer.MulterError) {
                const message = error.code === 'LIMIT_FILE_SIZE' ? 'Ukuran gambar maksimal 10 MB.' : 'Kolom atau jumlah gambar tidak valid.'
                const status = error.code === 'LIMIT_FILE_SIZE' ? StatusCode.PAYLOAD_TOO_LARGE : StatusCode.BAD_REQUEST
                return next(new HttpError(status, message))
            }
            next(error)
        })
    }
}

export const teamImageUrl = (kind: TeamImageKind, filename: string) => (
    kind === 'logo' ? `/api/teams/logos/${filename}` : `/api/teams/files/${kind}/${filename}`
)

export const teamImagePath = (kind: TeamImageKind, filename: string) => (
    /^[a-zA-Z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$/.test(filename) ? path.join(uploadRoot, folders[kind], filename) : null
)

async function imageMatchesType(file: Express.Multer.File) {
    const input = await open(file.path, 'r')
    try {
        const header = Buffer.alloc(12)
        const { bytesRead } = await input.read(header)
        switch (file.mimetype) {
            case 'image/jpeg':
                return bytesRead >= 3 && header.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
            case 'image/png':
                return bytesRead >= 8 && header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
            case 'image/webp':
                return bytesRead >= 12 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP'
            default:
                return false
        }
    } finally {
        await input.close()
    }
}

export async function saveTeamImage(file: Express.Multer.File, kind: TeamImageKind) {
    if (!(await imageMatchesType(file))) {
        throw new HttpError(StatusCode.BAD_REQUEST, 'Isi file gambar tidak sesuai dengan format yang dikirim.')
    }
    const filename = `${randomUUID()}${imageExtensions[file.mimetype]}`
    const destination = teamImagePath(kind, filename)!
    await mkdir(path.dirname(destination), { recursive: true })
    await rename(file.path, destination)
    return { path: destination, url: teamImageUrl(kind, filename) }
}

export const removeUploadFiles = async (paths: string[]) => {
    await Promise.all(paths.map((filename) => rm(filename, { force: true }).catch(() => {
        console.error('Gagal membersihkan file unggahan.')
    })))
}

export const removeTeamImages = async (urls: (string | null)[]) => {
    const paths: string[] = []
    for (const url of urls) {
        if (!url) continue
        const privateFile = /^\/api\/teams\/files\/(invoice|participant|id-card)\/([^/]+)$/.exec(url)
        const publicLogo = /^\/api\/teams\/logos\/([^/]+)$/.exec(url)
        const filePath = privateFile
            ? teamImagePath(privateFile[1] as TeamImageKind, privateFile[2])
            : publicLogo && teamImagePath('logo', publicLogo[1])
        if (filePath) paths.push(filePath)
    }
    await removeUploadFiles(paths)
}