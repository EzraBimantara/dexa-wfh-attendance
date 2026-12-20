// DRAFT v0 - sinkron dengan kontrak
import type {
  AttendanceDay, AttendanceRecord, AttendanceState, AttendanceSubmitInput,
  CreateEmployeeInput, DashboardSummary, DemoScenario, DemoState, Division, Employee,
  EmployeeAttendanceSummary, EmployeeFilter, HistoryFilter, LoginInput,
  MonitoringDetailData, MonitoringFilter, MonitoringRow, MonitoringSummaryQuery,
  Month, Page, RequestOptions as Opt, Role, UpdateEmployeeInput, User
} from '../types'

export interface ApiClient {
  auth: {
    login(input: LoginInput, opt?: Opt): Promise<User>
    me(opt?: Opt): Promise<User>
    logout(opt?: Opt): Promise<void>
  }
  employees: {
    divisions(opt?: Opt): Promise<readonly Division[]>
    list(filter: EmployeeFilter, opt?: Opt): Promise<Page<Employee>>
    detail(id: string, opt?: Opt): Promise<Employee>
    create(input: CreateEmployeeInput, opt?: Opt): Promise<Employee>
    update(id: string, input: UpdateEmployeeInput, opt?: Opt): Promise<Employee>
    softDelete(id: string, opt?: Opt): Promise<void>
    self(opt?: Opt): Promise<Employee>
    updateOwnPhoto(file: File, opt?: Opt): Promise<Employee>
  }
  attendance: {
    state(opt?: Opt): Promise<AttendanceState>
    submit(input: AttendanceSubmitInput, opt?: Opt): Promise<AttendanceRecord>
    history(filter: HistoryFilter, opt?: Opt): Promise<Page<AttendanceDay>>
    calendar(month: Month, opt?: Opt): Promise<readonly AttendanceDay[]>
    receipt(id: string, opt?: Opt): Promise<AttendanceRecord>
  }
  monitoring: {
    list(filter: MonitoringFilter, opt?: Opt): Promise<Page<MonitoringRow>>
    summary(scope: MonitoringSummaryQuery, opt?: Opt): Promise<DashboardSummary>
    detail(id: string, opt?: Opt): Promise<MonitoringDetailData>
    photo(id: string, opt?: Opt): Promise<Blob>
    employeeHistory(employeeId: string, filter: HistoryFilter, opt?: Opt):
      Promise<Page<AttendanceDay>>
    employeeSummary(employeeId: string, month: Month, opt?: Opt):
      Promise<EmployeeAttendanceSummary>
  }
  readonly demo?: {
    state(opt?: Opt): Promise<DemoState>
    login(role: Role): Promise<User>
    setScenario(value: DemoScenario): Promise<void>
    setFailureEnabled(enabled: boolean): void
    reset(): Promise<void>
  }
}
