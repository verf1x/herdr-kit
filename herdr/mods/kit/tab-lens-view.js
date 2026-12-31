import { div } from "gpui-kit";
import { systemStill } from "./motion.js";
import { layoutOptions } from "herdr";
import { TAB_HEIGHT, TabLens } from "./tab-lens.js";

/** One noninteractive layer behind the group's controls; the controls keep the pointer and keyboard. */
export class LensStrip {
  lens = new TabLens();
  draw(cx, group, target, top = 0, measuring = false, limit = Infinity) {
    // Keep the previous frame until the newly added tab has reported its width.
    const reduced = systemStill() || layoutOptions().reduce_motion === true;
    if (!reduced && measuring && !target && group === this.lens.group) target = this.lens.target;
    const frame = this.lens.show(group, target, reduced, Date.now());
    if (!frame) return null;
    if (!frame.done && !this.waiting) {
      this.waiting = true;
      cx.timer.after(16, cx => { this.waiting = false; cx.notify(); });
    }
    // Overshoot must leave a round edge at the first and last tab.
    const width = Math.min(frame.width, limit), height = Math.min(frame.height, TAB_HEIGHT), radius = height / 2;
    const left = Math.max(0, Math.min(frame.x - width / 2, limit - width));
    return div().absolute().left(left).top(top + (TAB_HEIGHT - height) / 2)
      .w(width).h(height).rounded(radius).border_1().border_color("#ffffff17").bg("#2d2d32")
      .child(div().absolute().left(radius).right(radius).top(0).h(1).bg("#ffffff24"))
      .child(div().absolute().left(radius).right(radius).bottom(0).h(1).bg("#ffffff1d"));
  }
}
