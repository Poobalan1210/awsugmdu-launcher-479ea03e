/** "19:30" or "19:30 IST" as "7:30 PM". Times already written with AM or PM are left alone. */
export function formatTime(time?: string): string {
  if (!time || /[ap]\.?m/i.test(time)) return time ?? '';
  const match = time.match(/(\d{1,2}):(\d{2})/);
  if (!match) return time;
  const hours = parseInt(match[1], 10);
  return `${hours % 12 || 12}:${match[2]} ${hours >= 12 ? 'PM' : 'AM'}`;
}
