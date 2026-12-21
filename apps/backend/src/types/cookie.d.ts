// `cookie` 0.7 (dependency Express) tanpa deklarasi tipe bawaan; hanya fungsi yang dipakai backend.
declare module 'cookie' {
  export function parse(header: string): Record<string, string | undefined>
}
