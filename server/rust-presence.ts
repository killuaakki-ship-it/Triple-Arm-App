export type TeamPresence = {
  at: string;
  members: ReadonlyMap<string, boolean>;
};

export function withRustPresence<T extends {steam_id:string}>(players: T[], snapshot?: TeamPresence, now = Date.now()) {
  const fresh = snapshot && now - Date.parse(snapshot.at) <= 60000 ? snapshot : undefined;
  return players.map(player => {
    const online = fresh?.members.get(player.steam_id);
    return {...player, rustPresence: typeof online === 'boolean' && fresh ? {
      status: online ? 'ONLINE' : 'OFFLINE', observedAt:fresh.at
    } : null};
  });
}
