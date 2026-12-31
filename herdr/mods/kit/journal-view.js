import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, Scrollbar } from "gpui-base";
import { nameOf } from "./agents.js";
import { action } from "./comments.js";
import { PAGE } from "./feed.js";
import { elapsed, Journal, journalStatus, running } from "./journal.js";
import { T } from "./lang.js";
import { down, Menus } from "./menus.js";
import { base, only } from "./model.js";
import { prose } from "./prose.js";
import { took, EFFORTS, letter, stepTitle, wrong } from "./talk.js";
import { output } from "./turn.js";
import { icon, iconButton, mark, spinner } from "./ui.js";

const title = c => only(c.title) || nameOf(c.agent);
const stillAtEnd = scroll => scroll.offset().y + scroll.viewport_size().height >= scroll.content_size().height - 8;
const dim = (t, text) => div().flex_none().text_size(12).text_color(t.dim).child(text);
const button = (t, id, label, run) => h_flex().id(id).h(32).min_w(0).px(9).gap(8).items_center().rounded(8).cursor_pointer().hover(s => s.bg(t.hover))
  .accessibility_label(label).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => { cx.stop_propagation(); run(cx); cx.notify(); });

export class JournalView {
  constructor(chat, cx) {
    this.chat = chat;
    this.state = new Journal();
    this.focus = cx.focus_handle();
    this.menus = new Menus(chat.motion, () => { if (this.open) this.focus.focus(); });
  }

  get open() { return Boolean(this.state.current); }

  sync() {
    const id = this.chat.at, changed = this.state.source !== id;
    const shown = this.state.sync(id, this.chat.chats.journal(id));
    if (this.open && (changed || !this.state.selected)) this.close(!changed);
    return shown;
  }

  /** A preview uses the same socket, but never changes the open thread. */
  read(p) {
    const read = this.chat.engine.call("chat.open", { chat: p.id, limit: PAGE });
    p.read = read;
    p.error = null;
    read.catch(e => {
      if (this.state.current !== p || p.read !== read) return;
      p.error = wrong(e);
      this.chat.cx.notify();
    });
  }

  leave(p) {
    if (!p) return;
    p.scroll.release();
    // The engine subscribes as soon as it handles chat.open. Wait for that request before unsubscribing.
    p.read?.catch(() => {}).then(() => {
      if (p.id === this.state.current?.id || p.id === this.chat.at || p.id === this.chat.next) return;
      this.chat.unfollow(p.id);
    });
  }

  choose(cx, id) {
    const before = this.state.current, p = this.state.select(id);
    if (!p) return;
    this.chat.activate();
    p.scroll = ScrollHandle.new();
    p.unfolded = new Set();
    this.leave(before);
    this.menus.now = null;
    this.read(p);
    cx.timer.after(30, () => { if (this.state.current === p) this.focus.focus(); });
  }

  close(focus = true) {
    if (!this.open) return;
    this.leave(this.state.close());
    this.menus.now = null;
    if (focus) this.chat.now?.composer.focus();
  }

  hear(topic, d) {
    const p = this.state.current;
    if (!p || topic !== `chat:${p.id}`) return undefined;
    if (d.show) return false;
    const end = !p.ready || stillAtEnd(p.scroll);
    p.hear(d);
    if (d.snapshot) p.error = null;
    if (end) p.scroll.scroll_to_item(1);
    return true;
  }

  reconnect() { if (this.state.current) this.read(this.state.current); }

  tick(cx) {
    if (!running(this.state.selected ?? {}) && !(this.state.expanded && this.state.active.length)) return;
    if ((this.second ?? 0) + 1000 <= Date.now()) { this.second = Date.now(); cx.notify(); }
  }

  more(cx, p) {
    if (p.loading) return;
    const before = p.items[0]?.id;
    if (!before) return;
    p.loading = true;
    p.historyError = null;
    cx.spawn(async cx => {
      try {
        const reply = await this.chat.engine.call("chat.history", { chat: p.id, before, limit: PAGE });
        if (this.state.current === p) p.prepend({ ...reply, before });
      } catch (e) {
        if (this.state.current === p) p.historyError = wrong(e);
      } finally { p.loading = false; cx.notify(); }
    });
  }

  stop(cx, p) {
    const stopped = this.state.stop(p, id => this.chat.engine.call("chat.stop", { chat: id }));
    if (stopped) cx.spawn(async cx => { await stopped; cx.notify(); });
  }

  time(t, c) {
    const page = this.state.current;
    const turn = page?.id === c.id && page.ready ? page.turns.at(-1) : null;
    const ms = elapsed(c, Date.now(), turn);
    return ms === null ? [] : [dim(t, took(ms))];
  }

  /** Durable links in the parent feed, including past work. */
  history(t, p) {
    const s = this.state;
    if (p.id !== s.source || s.family[0]?.id !== p.id) return null;
    return v_flex().id(`kit-journal-history-${p.id}`).w_full().max_h(168).overflow_y_scroll().gap(2).children(s.children.map(c => {
      const [m, label] = journalStatus(c);
      return button(t, `kit-journal-entry-${c.id}`, T`Open the journal of ${title(c)}`, cx => this.choose(cx, c.id))
        .tooltip(title(c)).child(mark(t, m, 13)).child(dim(t, T("Child agent")))
        .child(div().flex_1().min_w(0).truncate().child(title(c))).child(dim(t, label));
    }));
  }

  activity(t, p) {
    const s = this.state, rows = s.active;
    if (p.id !== s.source || s.family[0]?.id !== p.id || !rows.length) return null;
    const toggle = T`Child agents at work: ${rows.length}`;
    const cards = s.expanded ? rows.map(c => {
      const [m, label] = journalStatus(c);
      return button(t, `kit-journal-running-${c.id}`, T`Open the journal of ${title(c)}`, cx => this.choose(cx, c.id))
        .w_full().h(42).border_1().border_color(t.border).bg(t.raised).tooltip(title(c))
        .child(mark(t, m, 13)).child(div().max_w(200).min_w(0).truncate().font_medium().child(title(c)))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(only(c.line) || label)).children(this.time(t, c));
    }) : [];
    return v_flex().id(`kit-journal-activity-${p.id}`).w_full().gap(5).items_center().children([
      ...cards,
      button(t, "kit-journal-expand", toggle, () => { s.expanded = !s.expanded; }).h(28).px(11).rounded(14).border_1().border_color(t.border).bg(t.raised)
        .child(mark(t, journalStatus(rows[0])[0], 12)).child(toggle).child(icon(s.expanded ? "chevron-up" : "chevron-down", 11)),
    ]);
  }

  row(t, p, i, w) {
    const k = `kit-journal-${p.id}-${i.id}`, go = url => this.chat.go(p, url);
    if (i.kind === "tool" && i.tool) {
      const x = i.tool, show = p.unfolded.has(i.id), more = x.detail && x.detail !== x.title || x.out;
      const status = { run: "working", error: "failed", ok: "done" }[x.st];
      return v_flex().w_full().gap(5).child(button(t, k, stepTitle(i), () => {
        if (show) p.unfolded.delete(i.id); else p.unfolded.add(i.id);
      }).child(mark(t, status, 13)).child(div().flex_1().min_w(0).truncate().child(stepTitle(i))).children(more ? [icon(show ? "chevron-up" : "chevron-down", 11)] : []))
        .children(show && more ? [x.detail && output(t, x.detail), x.out && output(t, x.out)].filter(Boolean) : []);
    }
    const task = i.kind === "user" ? letter(i.text) : null, text = task?.text ?? i.text;
    const files = (i.files ?? []).map(f => f.name || base(f.path)).filter(Boolean);
    if (!text && !files.length) return null;
    return v_flex().w_full().gap(5).when(i.kind === "user", el => el.p(10).rounded(12).bg(t.raised))
      .children(task ? [dim(t, task.says)] : []).children(text ? [prose(t, k, text, go, w)] : [])
      .children(files.length ? [div().text_size(12).text_color(t.dim).child(files.join(", "))] : []);
  }

  render(t) {
    const s = this.state, p = s.current, c = s.selected;
    if (!c || !p) return [];
    const w = Math.max(100, this.chat.wide - 24), [status, caption] = journalStatus(c), use = p.state?.actual_model ?? p.state?.model;
    const stop = s.stops.get(p.id);
    const narrow = w < 300, stopLabel = stop?.pending ? T("Stopping…") : T("Stop");
    const stopButton = narrow ? stop?.pending ? spinner(13) : iconButton(t, "kit-journal-stop", "stop", stopLabel, (_e, cx) => this.stop(cx, p), 13)
      : action(t, "kit-journal-stop", stopLabel, false, cx => this.stop(cx, p)).h(28).flex_none();
    const close = () => this.close();
    const pick = this.menus.menu(t, "journal-family", [mark(t, status, 13), div().min_w(0).truncate().child(title(c)), down(t)], {
      about: T("Switch agent"), anchor: "top_left", width: Math.min(w, 270), look: el => el.max_w(Math.max(56, w - (narrow ? 84 : 130))),
      items: () => s.family.map((a, i) => this.menus.item(t, `kit-journal-pick-${a.id}`, a.id === c.id,
        i ? title(a) : T("Main agent"), null, cx => i ? this.choose(cx, a.id) : close(), mark(t, journalStatus(a)[0], 13), journalStatus(a)[1])),
    });
    const key = `kit-journal-feed-${p.id}`;
    const log = v_flex().id(key).size_full().min_h(0).overflow_y_scroll().track_scroll(p.scroll).items_center()
      .child(v_flex().w_full().max_w(w).px(12).py(16).gap(10).flex_none().children([
        p.older > 0 && h_flex().justify_center().child(action(t, "kit-journal-more", p.loading ? T("Loading…") : p.historyError ? T("Try again") : T("Show earlier messages"), false, cx => this.more(cx, p)).when(Boolean(p.historyError), el => el.tooltip(p.historyError.why))),
        p.error && h_flex().justify_center().child(action(t, "kit-journal-retry", T("Try again"), false, () => this.read(p)).tooltip(p.error.why)),
        !p.ready && !p.error && dim(t, T("Reading…")),
        p.ready && !p.items.length && !p.error && dim(t, T("Nothing done yet")),
        ...p.items.map(i => this.row(t, p, i, w - 24)).filter(Boolean),
      ].filter(Boolean))).child(div().h(1).flex_none());
    return [v_flex().id("kit-agent-journal").absolute().inset_0().bg(t.background).track_focus(this.focus)
      .accessibility_label(T("Agent journal")).on_mouse_down("left", (_e, cx) => { this.focus.focus(); cx.stop_propagation(); })
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        if (this.menus.now) this.menus.close(); else close();
        cx.stop_propagation(); cx.notify();
      })
      .child(h_flex().h(44).px(8).gap(6).flex_none().items_center().border_b(1).border_color(t.border)
        .child(iconButton(t, "kit-journal-back", "chevron-left", T("Return to the draft"), close)).child(pick).child(div().flex_1())
        .children(narrow ? [] : this.time(t, c)).children(running(c) ? [stopButton.when(Boolean(stop?.error), el => el.tooltip(stop.error.why))] : [])
        .child(iconButton(t, "kit-journal-close", "x", T("Close Esc"), close)))
      .child(v_flex().flex_1().min_h(0).relative().child(log).child(Scrollbar.vertical(key).absolute().inset_0()))
      .child(h_flex().h(40).px(12).gap(8).flex_none().items_center().border_t(1).border_color(t.border)
        .child(dim(t, T("Read-only"))).child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(stop?.error?.text ?? [nameOf(c.agent), use, EFFORTS[p.state?.effort]].filter(Boolean).join(" · ")))
        .children(narrow ? this.time(t, c) : []).child(dim(t, caption)))];
  }
}
