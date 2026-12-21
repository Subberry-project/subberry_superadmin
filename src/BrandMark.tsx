const logos = import.meta.glob<string>('./assets/subberry-logo.{png,jpg,jpeg,webp}', {
  eager: true,
  query: '?url',
  import: 'default',
})

export function BrandMark({ size }: { size: number }) {
  return <img className="brand-mark" src={Object.values(logos)[0] ?? '/favicon.svg'}
    alt="" width={size} height={size} style={{ objectFit: 'contain' }} />
}
