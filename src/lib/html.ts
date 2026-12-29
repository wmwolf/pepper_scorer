// Escaping for anything interpolated into an innerHTML template. Names, team names and ids all come
// from other people's accounts (or from a shared game node), so every one of them must go through
// here — unescaped, a crafted display name runs script in the viewer's browser.
export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c
  ));
}
