import {
  Controller, Get, Injectable, Param, PayloadTooLargeException, Post, Req, Res, UseInterceptors,
  type CallHandler, type ExecutionContext,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import type { Observable } from 'rxjs'
import { Roles } from '../auth/auth.guard'
import { unauthenticated } from '../common/errors'
import type { HttpRequest, HttpResponse } from '../common/http'
import type { Page } from '../employees/employee-rules'
import type { AttendanceDay, AttendanceRecord, AttendanceState } from './attendance-rules'
import { AttendanceService, type SessionIdentity } from './attendance.service'
import { EVIDENCE_FIELD, EVIDENCE_MAX_BYTES, REPLAYED_HEADER, evidenceTooLarge, invalidCheckIn, parseCheckIn } from './check-in'

const MultipartEvidence = FileInterceptor(EVIDENCE_FIELD, {
  // Memory storage; ukuran dibatasi saat menerima. Field teks hanya empat nilai lokasi (field asing diabaikan).
  limits: { fileSize: EVIDENCE_MAX_BYTES, files: 1, fields: 8, fieldSize: 1024, parts: 10 },
})

/**
 * Multipart dengan satu file `photo`. Interceptor berjalan setelah AuthGuard, sehingga Origin, sesi, CSRF dan role
 * sudah diperiksa sebelum file dibaca (B0 §7 langkah 1). Lebih dari 5 MiB → 413 PHOTO_TOO_LARGE; error multipart
 * lain (file ganda, field asing berlebih, body rusak) menjadi 422 VALIDATION_ERROR lewat ApiExceptionFilter.
 */
@Injectable()
class EvidenceInterceptor extends MultipartEvidence {
  override async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await super.intercept(context, next)
    } catch (error) {
      throw error instanceof PayloadTooLargeException ? evidenceTooLarge() : error
    }
  }
}

function sessionIdentity(request: HttpRequest): SessionIdentity {
  const auth = request.auth
  const user = auth?.user
  if (!auth || user?.role !== 'EMPLOYEE') throw unauthenticated()
  return { employeeId: user.employeeId, userId: user.id, tokenHash: auth.tokenHash }
}

/** B0 §5 #12–16, hanya EMPLOYEE untuk dirinya sendiri. Role dicek AuthGuard dari sesi DB sebelum validasi dan lookup. */
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Roles('EMPLOYEE')
  @Get('state')
  state(@Req() request: HttpRequest): Promise<AttendanceState> {
    return this.attendance.state(sessionIdentity(request).employeeId)
  }

  @Roles('EMPLOYEE')
  @Get('calendar')
  calendar(@Req() request: HttpRequest): Promise<AttendanceDay[]> {
    return this.attendance.calendar(sessionIdentity(request).employeeId, request.query?.month)
  }

  @Roles('EMPLOYEE')
  @Get('history')
  history(@Req() request: HttpRequest): Promise<Page<AttendanceDay>> {
    return this.attendance.history(sessionIdentity(request).employeeId, request.query)
  }

  @Roles('EMPLOYEE')
  @Get(':id/receipt')
  receipt(@Req() request: HttpRequest, @Param('id') id: string): Promise<AttendanceRecord> {
    return this.attendance.receipt(sessionIdentity(request).employeeId, id)
  }

  /** 201 AttendanceRecord. Replay idempoten: 201 dengan body asli dan `Idempotency-Replayed: true`. */
  @Roles('EMPLOYEE')
  @Post()
  @UseInterceptors(EvidenceInterceptor)
  async submit(@Req() request: HttpRequest, @Res({ passthrough: true }) response: HttpResponse): Promise<AttendanceRecord> {
    const identity = sessionIdentity(request)
    if (!request.is('multipart/form-data')) throw invalidCheckIn()
    const input = await parseCheckIn(request.body, request.headers['idempotency-key'], request.file)
    const { record, replayed } = await this.attendance.submit(identity, input)
    if (replayed) response.setHeader(REPLAYED_HEADER, 'true')
    return record
  }
}
