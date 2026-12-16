// lib/fire/unread-notes.ts
//
// What the Plan weighs its figures by from an /api/transactions answer, apart
// from lib/fire/inputs.ts so the dashboard (components/Dashboard.tsx,
// components/transaction-edits.ts) reads it without carrying the Plan's
// measuring code into its first load. lib/fire/inputs.ts re-exports it.

/**
 * Of an /api/transactions answer, the notes that say transactions couldn't
 * all be read or aren't all in (`unread_notes`: an institution's, the rows
 * imported into a linked account that can't be shown, a manual account's),
 * which the Plan weighs its figures by. Never the others, which say how
 * something applies when part of it can't be read (a rule, a category, a
 * split, a group) while every transaction is there. An answer made before
 * the server sent them has `notes` only, each then taken as one.
 */
export function unreadNotesOf(payload: unknown): string[] {
  const p = typeof payload === 'object' && payload !== null ? (payload as { notes?: unknown; unread_notes?: unknown }) : {};
  const list = Array.isArray(p.unread_notes) ? p.unread_notes : Array.isArray(p.notes) ? p.notes : [];
  return list.filter((n): n is string => typeof n === 'string');
}
