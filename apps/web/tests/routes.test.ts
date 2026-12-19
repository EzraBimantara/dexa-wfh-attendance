import test from 'node:test'
import assert from 'node:assert/strict'
import { canAccess, homeFor, matchPrivateRoute, menuFor, privateRoutes, readReturnTo, safeReturnTo, titleFor } from '../src/routes/permissions'

const employeePaths = ['/employee/dashboard', '/employee/history', '/employee/profile']
const adminPaths = ['/admin/monitoring', '/admin/employees']

test('one matrix drives the menu: each role sees only its own routes', () => {
  assert.deepEqual(menuFor('EMPLOYEE').map(route => route.path), employeePaths)
  assert.deepEqual(menuFor('ADMIN_HRD').map(route => route.path), adminPaths)
  assert.equal(new Set(privateRoutes.map(route => route.path)).size, privateRoutes.length)
  assert.equal(homeFor('EMPLOYEE'), '/employee/dashboard')
  assert.equal(homeFor('ADMIN_HRD'), '/admin/monitoring')
  assert.ok(canAccess('EMPLOYEE', homeFor('EMPLOYEE')))
  assert.ok(canAccess('ADMIN_HRD', homeFor('ADMIN_HRD')))
})

test('cross-role access is denied in both directions; unknown paths are not private routes', () => {
  for (const path of employeePaths) {
    assert.equal(canAccess('EMPLOYEE', path), true)
    assert.equal(canAccess('ADMIN_HRD', path), false)
  }
  for (const path of adminPaths) {
    assert.equal(canAccess('ADMIN_HRD', path), true)
    assert.equal(canAccess('EMPLOYEE', path), false)
  }
  for (const path of ['/', '/login', '/403', '/employee', '/admin', '/admin/monitoring/extra', '/__dev/foundation']) {
    assert.equal(matchPrivateRoute(path), undefined, path)
  }
})

test('matching mirrors the router: case-insensitive and trailing-slash tolerant', () => {
  assert.equal(matchPrivateRoute('/Employee/Dashboard/')?.path, '/employee/dashboard')
  assert.equal(canAccess('EMPLOYEE', '/EMPLOYEE/HISTORY'), true)
  assert.equal(canAccess('ADMIN_HRD', '/EMPLOYEE/HISTORY'), false)
})

test('returnTo accepts only internal private paths, optionally for one role, in canonical form', () => {
  assert.equal(safeReturnTo('/employee/history'), '/employee/history')
  assert.equal(safeReturnTo('/employee/history', 'EMPLOYEE'), '/employee/history')
  assert.equal(safeReturnTo('/employee/history', 'ADMIN_HRD'), null)
  assert.equal(safeReturnTo('/admin/employees', 'ADMIN_HRD'), '/admin/employees')
  assert.equal(safeReturnTo('/ADMIN/Employees/'), '/admin/employees')
  const rejected: unknown[] = [
    'https://evil.example/employee/history', '//evil.example', '///evil.example', '/\\evil.example', '\\\\evil.example',
    'javascript:alert(1)', '/%2F%2Fevil.example', '/employee/history?next=//evil', '/employee/history#x',
    '/employee/history\n', ' /employee/history', '/employee/../admin/monitoring', '/login', '/403', '/', '',
    'employee/history', '/employee/history@evil', null, undefined, 42, {}, ['/employee/history'], '/'.repeat(300),
  ]
  for (const value of rejected) assert.equal(safeReturnTo(value), null, String(value))
})

test('returnTo is read only from router state objects', () => {
  assert.equal(readReturnTo({ returnTo: '/employee/history' }), '/employee/history')
  for (const state of [null, undefined, 'x', 1, {}]) assert.equal(readReturnTo(state), null)
})

test('page titles come from the matrix with 403 and 404 fallbacks', () => {
  assert.equal(titleFor('/admin/monitoring'), 'Monitoring Absensi')
  assert.equal(titleFor('/employee/profile/'), 'Profil Saya')
  assert.equal(titleFor('/403'), 'Akses ditolak')
  assert.equal(titleFor('/tidak-ada'), 'Halaman tidak ditemukan')
})
