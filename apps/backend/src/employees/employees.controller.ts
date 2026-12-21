import {
  Controller, Delete, Get, HttpCode, Injectable, Param, Patch, PayloadTooLargeException, Post, Put, Req, Res, UseInterceptors,
  type CallHandler, type ExecutionContext,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import type { Observable } from 'rxjs'
import { Roles } from '../auth/auth.guard'
import { forbidden, unauthenticated } from '../common/errors'
import type { HttpRequest, HttpResponse } from '../common/http'
import {
  invalidEmployee, nothingToUpdate, parseEmployeeChanges, parseNewEmployee,
  type BodyFormat, type Division, type Employee, type Page,
} from './employee-rules'
import { EmployeesService } from './employees.service'
import { PROFILE_PHOTO_FIELD, PROFILE_PHOTO_MAX_BYTES, acceptPhoto, photoRequired, photoTooLarge } from './photo'

const MultipartPhoto = FileInterceptor(PROFILE_PHOTO_FIELD, {
  // Memory storage; ukuran dibatasi saat menerima. Field teks hanya nik, name, email, divisionId, active.
  limits: { fileSize: PROFILE_PHOTO_MAX_BYTES, files: 1, fields: 10, fieldSize: 4096, parts: 12 },
})

/**
 * Multipart dengan satu file `profilePhoto`. Interceptor berjalan setelah AuthGuard, sehingga sesi, Origin,
 * CSRF dan role sudah diperiksa sebelum body dibaca. File lebih dari 2 MiB → 413 PHOTO_TOO_LARGE; error
 * multipart lain menjadi 422 VALIDATION_ERROR lewat ApiExceptionFilter. JSON dilewatkan apa adanya.
 */
@Injectable()
class ProfilePhotoInterceptor extends MultipartPhoto {
  override async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await super.intercept(context, next)
    } catch (error) {
      throw error instanceof PayloadTooLargeException ? photoTooLarge() : error
    }
  }
}

/** Body create/update: multipart (B0 §8) atau JSON. Tipe konten lain atau body bukan objek → 422. */
function employeeBody(request: HttpRequest): { body: Readonly<Record<string, unknown>>; format: BodyFormat } {
  const body = request.body ?? {}
  if (typeof body === 'object' && !Array.isArray(body)) {
    if (request.is('multipart/form-data')) return { body: body as Record<string, unknown>, format: 'multipart' }
    if (request.is('application/json')) return { body: body as Record<string, unknown>, format: 'json' }
  }
  throw invalidEmployee()
}

function sessionEmployeeId(request: HttpRequest): string {
  const user = request.auth?.user
  if (user?.role !== 'EMPLOYEE') throw unauthenticated()
  return user.employeeId
}

/**
 * B0 §5 #4–11 dan route avatar. Route statis /employees/me dideklarasikan sebelum /employees/:id. Role dicek
 * AuthGuard dari sesi DB sebelum validasi dan lookup.
 */
@Controller()
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Roles('ADMIN_HRD')
  @Get('divisions')
  divisions(): Promise<Division[]> {
    return this.employees.divisions()
  }

  @Roles('ADMIN_HRD')
  @Get('employees')
  list(@Req() request: HttpRequest): Promise<Page<Employee>> {
    return this.employees.list(request.query)
  }

  @Roles('EMPLOYEE')
  @Get('employees/me')
  self(@Req() request: HttpRequest): Promise<Employee> {
    return this.employees.self(sessionEmployeeId(request))
  }

  @Roles('EMPLOYEE')
  @Put('employees/me/photo')
  @UseInterceptors(ProfilePhotoInterceptor)
  async updateOwnPhoto(@Req() request: HttpRequest): Promise<Employee> {
    const employeeId = sessionEmployeeId(request)
    const photo = await acceptPhoto(request.file)
    if (!photo) throw photoRequired()
    return this.employees.updateOwnPhoto(employeeId, photo)
  }

  @Roles('ADMIN_HRD')
  @Post('employees')
  @UseInterceptors(ProfilePhotoInterceptor)
  async create(@Req() request: HttpRequest): Promise<Employee> {
    const { body, format } = employeeBody(request)
    const values = parseNewEmployee(body, format)
    return this.employees.create(values, await acceptPhoto(request.file))
  }

  @Roles('ADMIN_HRD')
  @Get('employees/:id')
  detail(@Param('id') id: string): Promise<Employee> {
    return this.employees.detail(id)
  }

  @Roles('ADMIN_HRD')
  @Patch('employees/:id')
  @UseInterceptors(ProfilePhotoInterceptor)
  async update(@Param('id') id: string, @Req() request: HttpRequest): Promise<Employee> {
    const { body, format } = employeeBody(request)
    const values = parseEmployeeChanges(body, format)
    const photo = await acceptPhoto(request.file)
    if (!photo && Object.keys(values).length === 0) throw nothingToUpdate()
    return this.employees.update(id, values, photo)
  }

  @Roles('ADMIN_HRD')
  @Delete('employees/:id')
  @HttpCode(204)
  softDelete(@Param('id') id: string): Promise<void> {
    return this.employees.softDelete(id)
  }

  /**
   * Resource avatar untuk <img> (B0 §5): HRD, atau karyawan pemilik (403 sebelum lookup bila bukan miliknya).
   * private, no-cache + ETag: browser memvalidasi ulang (304); avatarUrl ?v= berubah saat foto diganti.
   */
  @Roles('ADMIN_HRD', 'EMPLOYEE')
  @Get('employees/:id/avatar')
  async avatar(@Req() request: HttpRequest, @Param('id') id: string, @Res() response: HttpResponse): Promise<void> {
    const user = request.auth?.user
    if (!user) throw unauthenticated()
    if (user.role === 'EMPLOYEE' && user.employeeId !== id) throw forbidden()
    const avatar = await this.employees.avatar(id)
    response.setHeader('Content-Type', avatar.mime)
    response.setHeader('Cache-Control', 'private, no-cache')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('ETag', avatar.etag)
    response.send(avatar.bytes)
  }
}
