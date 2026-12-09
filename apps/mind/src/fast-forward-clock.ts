/** Midnight at the start of a local date, in ms. */
export function localMidnight(timezone: string, date: string): number {
  let guess = Date.parse(`${date}T00:00:00Z`)
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess))
    const get = (t: string) => Number(parts.find((p) => p.type === t)!.value)
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
    guess -= asUtc - Date.parse(`${date}T00:00:00Z`)
  }
  return guess
}
