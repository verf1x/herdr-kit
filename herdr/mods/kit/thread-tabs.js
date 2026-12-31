// Window-local tabs never change the engine's thread lifetime.
export class ThreadTabs {
  groups = new Map();
  show(folder, id, chats, checkout = dir => dir) {
    const byId = new Map(chats.filter(c => c.open && checkout(c.cwd) === folder).map(c => [c.id, c]));
    let group = this.groups.get(folder);
    if (!group) this.groups.set(folder, group = { ids: [], closed: [] });
    group.ids = group.ids.filter(k => byId.has(k));
    group.closed = group.closed.filter(k => byId.has(k) && k !== id);
    if (byId.has(id) && !group.ids.includes(id)) group.ids.push(id);
    return { group, byId };
  }
  close(group, id) {
    const at = group.ids.indexOf(id);
    if (at < 0) return;
    group.ids.splice(at, 1);
    group.closed.push(id);
    return group.ids[at] ?? group.ids[at - 1];
  }
  move(group, id, over) {
    const a = group.ids.indexOf(id), b = group.ids.indexOf(over);
    if (a < 0 || b < 0 || a === b) return;
    group.ids.splice(a, 1);
    group.ids.splice(b, 0, id);
  }
}
