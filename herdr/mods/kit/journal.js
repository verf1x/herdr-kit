import { Conversation } from "./conversation.js";
import { T } from "./lang.js";
import { wrong } from "./talk.js";

export const running = c => c.status === "working" || c.status === "blocked";

export function journalStatus(c) {
  if (c.status === "blocked") return ["blocked", T("Needs you")];
  if (c.status === "working") return ["working", T("Working")];
  if (c.going) return ["waiting", T("At work in the background")];
  if (c.end === "ok") return ["done", T("Done")];
  if (c.end === "error") return ["failed", T("Error")];
  if (c.end === "stopped") return ["idle", T("Stopped")];
  return ["idle", T("Waiting to start")];
}

/** Old records may only have their first opening time. A live clock keeps running through a question. */
export function elapsed(c, now, turn) {
  if (turn?.since > 0) return running(c) ? Math.max(0, now - turn.since) : turn.ms;
  const start = c.made || c.open, end = running(c) ? now : c.updated;
  return start > 0 && end >= start ? end - start : null;
}

const FIELDS = ["id", "title", "agent", "status", "end", "made", "open", "updated", "line", "going"];

/** The current journal is separate from the page that holds the draft. A new selection owns all later replies for that visit. */
export class Journal {
  source = null;
  family = [];
  current = null;
  expanded = false;
  stops = new Map();

  sync(source, family) {
    const changed = this.source !== source;
    if (changed || !family.slice(1).some(running)) this.expanded = false;
    const shown = changed || this.family.length !== family.length || family.some((c, i) => FIELDS.some(k => c[k] !== this.family[i][k]));
    this.source = source;
    this.family = family;
    for (const [id, stop] of this.stops) if (!stop.pending && !this.children.some(c => c.id === id && running(c))) this.stops.delete(id);
    return shown;
  }

  get children() { return this.family.slice(1); }
  get selected() { return this.children.find(c => c.id === this.current?.id); }
  get active() { return this.children.filter(running); }

  select(id) {
    if (id === this.source || id === this.current?.id) return null;
    const child = this.children.find(c => c.id === id);
    return child ? this.current = Object.assign(new Conversation(), { id, cwd: child.cwd }) : null;
  }

  close() { const previous = this.current; this.current = null; return previous; }

  /** Keep an in-flight stop tied to its child, even when the viewer switches away and back. */
  stop(p, call) {
    const child = this.selected;
    if (p !== this.current || !child || !running(child) || this.stops.get(child.id)?.pending) return null;
    const stop = { pending: true, error: null };
    this.stops.set(child.id, stop);
    return (async () => {
      try { await call(child.id); }
      catch (e) { stop.error = wrong(e); }
      finally { stop.pending = false; }
    })();
  }
}
