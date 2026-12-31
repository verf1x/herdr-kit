// The browser paints the original scene. All selections stay in the native picker.
import { div, image, View } from "gpui-kit";
import { T } from "./lang.js";
import { EFFORTS } from "./choice.js";

const W = 320, H = 332;
let serial = 0;
class Canvas extends View {
  init({ scene }) { this.scene = scene; }
  render() {
    return div().relative().w(W).h(H).overflow_hidden().rounded(14).bg("#08090d")
      .children(this.scene.frames.map(f => image("cache/kit/" + f.name).absolute().top(0).left(0).w(W).h(H)));
  }
}

export class OrbitScene {
  constructor(cx, engine, visible) {
    Object.assign(this, { engine, visible, frames: [], cx });
    this.view = cx.new(Canvas, { scene: this });
    cx.timer.every(200, () => {
      if (this.tab && (!visible() || this.connection !== engine.ws)) this.close();
    });
  }
  reset() {
    this.close(); this.failed = false; this.loop = false;
  }
  close() {
    const tab = this.tab;
    if (tab) {
      this.engine.leave("web:" + tab);
      this.engine.call("web.close", { tab }).catch(() => {});
    }
    Object.assign(this, { tab: null, frames: [], sent: null, hot: null, down: null, drag: 0, start: null, ready: false });
  }
  hear(topic, d) {
    if (!this.tab || topic !== "web:" + this.tab || !d) return false;
    if (d.state?.error) { this.failed = true; this.close(); return true; }
    if (d.state && !d.state.loading && !this.ready) { this.ready = true; this.update(); }
    if (d.frame && this.visible()) {
      this.frames = [...this.frames, d.frame].slice(-5);
      this.view.set_props({ scene: this });
    }
    return false;
  }
  data() {
    const { id, order, index, planets, name, dir, efforts, effort, priority, fast } = this.props;
    const ids = [-2,-1,0,1,2].map(d => {
      const i = ((index < 0 && d > 0 ? -1 : Math.max(0, index)) + d + order.length * 2) % order.length;
      return planets?.[order[i]] ?? i % 4;
    });
    const preview = this.hot?.startsWith("level") ? Number(this.hot.slice(5)) : null;
    return { id, ids, name, dir, many: order.length > (index < 0 ? 0 : 1), loop: Boolean(this.loop),
      loopTitle: T("Orbit animation"), level: efforts.indexOf(effort), levels: efforts.map(e => EFFORTS[e] ?? e),
      preview, drag: this.drag ?? 0, hot: this.hot, down: this.down, available: Boolean(priority), fast };
  }
  update() {
    if (!this.ready || !this.tab || !this.visible()) return;
    const scene = this.data(), key = JSON.stringify(scene);
    if (key === this.sent) return;
    this.sent = key;
    this.engine.call("web.do", { tab: this.tab, do: "orbit", scene }).catch(() => { this.sent = null; });
  }
  open() {
    const tab = this.tab = "orbit-" + Date.now() + "-" + (++serial);
    this.connection = this.engine.ws;
    this.engine.follow("web:" + tab);
    this.engine.call("orbit.open", { tab, width: W, height: H, dark: true, scale: 2,
      suffix: "#" + encodeURIComponent(JSON.stringify(this.data())) }, true).then(() => {
        if (this.tab !== tab) this.engine.call("web.close", { tab }).catch(() => {});
      }, () => { if (this.tab === tab) { this.failed = true; this.close(); this.cx.notify(); } });
    this.cx.timer.after(6000, () => {
      if (this.tab === tab && (!this.ready || !this.frames.length)) { this.failed = true; this.close(); this.cx.notify(); }
    });
  }
  panel(props) {
    this.props = props;
    if (this.failed || !this.engine.ws || !props.order.length) return null;
    if (!this.tab) this.open(); else this.update();
    const { efforts, priority, fast, focus, choose, step, list } = props;
    const button = (id, x, y, w, h, label, run) => div().id("orbit-" + id).absolute().left(x).top(y).w(w).h(h)
      .tooltip(label).accessibility_label(label).when(Boolean(run), el => el.cursor_pointer())
      .on_hover(on => { if (on) this.hot = id; else if (this.hot === id) this.hot = null; this.update(); })
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.down = id; this.update(); })
      .on_click((_e, cx) => { cx.stop_propagation(); if (this.ready) run?.(cx); focus.focus(); cx.notify(); });
    const span = (W - 76) / Math.max(1, efforts.length);
    return div().id("kit-orbit-scene").relative().w(W).h(H).flex_none().child(this.view)
      .on_window_mouse_up("left", (e, cx) => {
        this.down = null;
        if (this.start != null) {
          const dx = e.position.x - this.start;
          this.start = null; this.drag = 0;
          if (Math.abs(dx) > 32) step(dx < 0 ? 1 : -1, cx);
          else if (Math.abs(dx) < 5) { list(); cx.notify(); }
          focus.focus();
        }
        this.update();
      }).on_window_mouse_move(e => {
        if (this.start == null) return;
        this.drag = Math.max(-.9, Math.min(.9, (e.position.x - this.start) * 2 / W)); this.update();
      })
      .child(div().id("orbit-swipe").absolute().left(0).top(56).w(W).h(204)
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); if (this.ready) this.start = e.position.x; }))
      .child(button("fast",10,10,38,36,!priority ? T("Fast unavailable") : fast ? T("Disable Fast") : T("Faster replies use more of your limit"),
        priority && (cx => choose(cx, { speed: fast ? "default" : priority.id }))))
      .child(button("title",48,8,W-96,42,T("Show all models"),list))
      .child(button("menu",W-48,10,38,36,T("Show all models"),list))
      .children(this.data().many ? [button("prev",9,145,36,36,T("Previous model"),cx => step(-1,cx)),
        button("next",W-45,145,36,36,T("Next model"),cx => step(1,cx))] : [])
      .children(efforts.map((id,i) => button("level"+i,14+span*i,286,span,36,EFFORTS[id] ?? id,
        cx => { this.loop = false; choose(cx,{ effort:id }); })))
      .child(button("loop",W-50,286,36,36,T("Animate planets"),() => { this.loop = !this.loop; this.update(); }));
  }
}
