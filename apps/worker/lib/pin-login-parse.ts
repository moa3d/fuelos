/** Pure parsing helpers for the attendant-pin-login Edge Function responses.
 *  Kept in a separate file so unit tests can import them without pulling in Next.js env bindings.
 */

export type RosterMember = { user_id: string; display_name: string; role: "attendant" | "shift_manager" };
export type Roster = { station: { id: string; name: string }; members: RosterMember[]; salesEnabled: boolean };

/** Raw snake_case shape returned by the Edge Function. */
export type RosterRaw = { station: { id: string; name: string }; members: RosterMember[]; sales_enabled: boolean };

/** Maps the Edge Function snake_case response to the camelCase Roster type. */
export function parseRosterRaw(raw: RosterRaw): Roster {
  return { station: raw.station, members: raw.members, salesEnabled: raw.sales_enabled };
}
