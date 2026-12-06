export const AUTH_ROLES = ['ADMIN', 'REFREE', 'PENDAF', 'PARTICIPANT'] as const
export type Role = (typeof AUTH_ROLES)[number]

export interface ITokenPayload {
    uid: string
    email: string
    name: string
    role: Role
}

export enum StatusCode {
    SUCCESS = 200,
    CREATED = 201,
    BAD_REQUEST = 400,
    UNAUTHORIZED = 401,
    FORBIDDEN = 403,
    NOT_FOUND = 404,
    CONFLICT = 409,
    TOO_MANY_REQUESTS = 429,
    PAYLOAD_TOO_LARGE = 413,
    INTERNAL_ERROR = 500,
    SERVICE_UNAVAILABLE = 503,
}

export enum MatchStatus {
    PENDING = 'PENDING',
    SCHEDULED = 'SCHEDULED',
    ONGOING = 'ONGOING',
    FINISHED = 'FINISHED',
    CANCELLED = 'CANCELLED',
}

export interface IApiResponse<T> {
    success: boolean
    status: StatusCode
    message: string
    data?: T
    error?: T
}
