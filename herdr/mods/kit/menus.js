// Menus that open from a button of the chat. One at a time; closed, it gives the keyboard back.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Popover } from "gpui-base";
import { layoutOptions } from "herdr";
import { glassOn } from "./glass.js";
import { glassSurface } from "./glass-rim.js";
import { FADE } from "./motion.js";
import { icon, iconButton } from "./ui.js";

export class Menus {
  /** `back()`: puts the keyboard where it was. `now`: the one that is open. */
  constructor(motion, back) { this.motion = motion; this.back = back; this.now = null; }
  close() { this.now = null; this.back(); }

  /** A quiet button with a menu that opens from it; `look` changes the button. `items` are drawn only while it's open, `opened` runs once then, `field` takes the keyboard. */
  menu(t, id, label, { width = 250, anchor = "bottom_left", about, items, opened, field, look = x => x, material = true }) {
    const on = this.now === id, glass = glassOn();
    const surface = on ? this.surface(t, id, items(), width, glass && material) : div();
    const reduced = glass && material && layoutOptions().reduce_motion === true;
    return Popover.new(`kit-pop-${id}`).anchor(anchor).open(on)
      .on_open_change((open, cx) => { this.now = open ? id : this.now === id ? null : this.now; if (!open) this.back(); else { opened?.(cx); this.field = field; this.type(cx); } cx.notify(); })
      .trigger(look(h_flex().id(`kit-${id}`).h(glass ? 30 : 28).max_w(260).px(8).gap(6).flex_none().items_center().rounded(glass ? 10 : 8).cursor_pointer().text_size(12.5).text_color(on ? t.foreground : t.muted).when(on, el => el.bg(glass ? t.selected : t.hover))
        .hover(s => s.bg(glass && on ? t.selected : t.hover).text_color(t.foreground)).tooltip(about).accessibility_label(about).children(label)))
      .content(on && !reduced ? this.motion.enter(`menu-${id}`, surface, { rise: anchor.startsWith("top") ? -5 : 5, how: FADE, place: x => x }) : surface);
  }
  surface(t, id, items, width, glass) {
    const body = this.body(id, items, glass ? 6 : 5).text_size(13).text_color(t.foreground);
    if (!glass) return body.w(width).max_h(420).my(6).rounded(12).border_1().border_color(t.border).bg(t.popover).shadow_lg();
    if (this.glassId !== id) { this.glassId = id; this.glassShape = {}; }
    return glassSurface(v_flex().id(`kit-menu-surface-${id}`).w(width).max_h(420).my(6).shadow_lg(), 15, { menu: true, shape: this.glassShape })
      .child(body.w_full().max_h(418).min_h(0));
  }
  /** The keyboard goes to the field of the open menu. The press that led here gives it to what's under it, so once that's over. */
  type(cx) { const id = this.now; if (this.field) cx.timer.after(40, () => { if (this.now === id) this.field?.focus(); }); }
  /** `items`: lines, or { head, list, foot } where only the list scrolls. */
  body(id, items, pad) {
    const body = v_flex().id(`kit-menu-${id}`).p(pad);
    if (Array.isArray(items)) return body.overflow_y_scroll().children(items);
    return body.children(items.head)
      .child(v_flex().id(`kit-menu-${id}-list`).w_full().min_h(0).overflow_y_scroll().children(items.list)).child(v_flex().w_full().flex_none().children(items.foot));
  }
  /** A line of a menu. `lead` stands before the words, `tail` is a quiet word after them. `off`: { label, run }, takes it out of the list; the menu stays open. */
  item(t, id, on, label, about, run, lead, tail, off) {
    const over = Boolean(off) && this.over === id, selected = glassOn() && on;
    return h_flex().id(id).w_full().px(9).py(about ? 6 : 0).when(!about, el => el.h(31)).gap(9).flex_none().items_center().rounded(8).cursor_pointer()
      .when(selected, el => el.bg(t.selected)).hover(s => s.bg(selected ? t.selected : t.hover))
      .on_click((_e, cx) => { run(cx); this.close(); cx.notify(); })
      .children(lead ? [lead] : [])
      .child(v_flex().flex_1().min_w(0).child(div().truncate().when(selected, el => el.font_medium()).child(label)).when(Boolean(about), el => el.child(div().text_size(12).line_height("16px").text_color(t.dim).child(about))))
      .children(tail ? [div().flex_none().text_size(12).text_color(t.dim).child(tail)] : [])
      .when(Boolean(off), el => el.pr(5).on_hover((there, cx) => { if (there) this.over = id; else if (this.over === id) this.over = null; else return; cx.notify(); }))
      .child(h_flex().w(off ? 24 : 14).flex_none().justify_center().children(over ? [iconButton(t, `${id}-off`, "x", off.label, (_e, cx) => { this.over = null; off.run(cx); this.type(cx); cx.notify(); }, 13)] : on ? [icon("check", 13).text_color(selected ? t.foreground : t.accent)] : []));
  }
}
/** What tells that a button has a menu. */
export const down = t => icon("chevron-down", 11).text_color(t.dim);
/** A field over a long list. */
export const sift = (t, state, focused = false) => h_flex().h(32).px(9).gap(8).flex_none().items_center()
  .when(glassOn(), el => el.rounded(9).border_1().border_color(focused ? "#55555d" : "#ffffff00").when(focused, el => el.bg(t.surface)).hover(s => s.bg(t.hover)))
  .child(icon("search", 13).text_color(focused && glassOn() ? t.foreground : t.dim)).child(Input.new(state).flex_1().h(26).text_size(13).text_color(t.foreground));
