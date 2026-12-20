import { lazy, Suspense, useMemo } from 'react'
import type { ComponentType } from 'react'

// DEV-only visual lab for the Slice 2 components, isolated like the S0 Foundation page: it
// renders presentational components with synthetic fixtures (no session, no API) so each one
// can be compared with the 04D prototype at 390 and 1440 px. Absent from production builds.
// Open /__dev/s2-lab for the list, /__dev/s2-lab?lab=<Name> for one lab.
const labs = import.meta.glob<{ default: ComponentType }>('./s2-lab/*.lab.tsx')

const entries = Object.keys(labs).sort().map(path => ({ path, name: path.slice('./s2-lab/'.length, -'.lab.tsx'.length) }))

export default function S2Lab() {
  const name = new URLSearchParams(window.location.search).get('lab')
  const selected = entries.find(entry => entry.name === name)
  const Lab = useMemo(() => (selected ? lazy(labs[selected.path]!) : null), [selected])
  if (!Lab) {
    return <main id="main" className="mx-auto max-w-3xl px-page-x py-page-y">
      <h1 className="text-title">S2 component lab</h1>
      <p className="mt-2 text-secondary">Fixture sintetis khusus development. Pilih komponen:</p>
      <ul className="mt-6 space-y-2">
        {entries.map(entry => <li key={entry.name}><a href={`?lab=${entry.name}`}>{entry.name}</a></li>)}
      </ul>
    </main>
  }
  return <Suspense fallback={<p role="status" className="p-card">Memuat lab…</p>}><Lab /></Suspense>
}
