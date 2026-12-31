import { Background, div, PathBuilder } from "gpui-kit";
import { measured } from "./size.js";

let planes = 0;

/** The native window blurs the desktop. On top of it, GPUI draws the thin lit edge of a card. */
export function glassRim(el, radius, border = "#ffffff1a") {
  return el.relative().rounded(radius).border_1().border_color(border)
    .child(div().absolute().top(0).left(radius).right(radius).h(1).bg("#ffffff14"));
}

function roundPath(w, h, r) {
  const k = r * (1 - 0.55228475);
  const x = n => `${n * 100 / w}%`, y = n => `${n * 100 / h}%`;
  return PathBuilder.fill().move_to(x(r), "0%").line_to(x(w - r), "0%")
    .cubic_bezier_to("100%", y(r), x(w - k), "0%", "100%", y(k)).line_to("100%", y(h - r))
    .cubic_bezier_to(x(w - r), "100%", "100%", y(h - k), x(w - k), "100%").line_to(x(r), "100%")
    .cubic_bezier_to("0%", y(h - r), x(k), "100%", "0%", y(h - k)).line_to("0%", y(r))
    .cubic_bezier_to(x(r), "0%", "0%", y(k), x(k), "0%").close().build();
}

/** An opaque surface with one tonal gradient and reflections along its horizontal edges. Add the controls after it. */
export function glassSurface(el, radius, { focused = false, menu = false, shape } = {}) {
  const top = menu ? "#202024" : "#1c1c20", bottom = menu ? "#19191c" : "#17171a";
  const surface = el.relative().rounded(radius).bg(bottom).border_1()
    .border_color(focused ? "#55555d" : menu ? "#343439" : "#2c2c31");
  const win = globalThis.window;
  if (shape && win?.paint_path) {
    // Both the visible and incoming chat have a composer. Measure their backgrounds by separate ids.
    const plane = div().id(shape.id ??= `kit-glass-plane-${++planes}`).absolute().inset_0();
    measured(plane, ({ w, h }, cx) => {
      const width = Math.round(w), height = Math.round(h);
      if (shape.width === width && shape.height === height) return;
      Object.assign(shape, { width, height, path: width && height ? roundPath(width, height, Math.min(radius - 1, width / 2, height / 2)) : null });
      cx.notify();
    });
    surface.child(plane.children(shape.path ? [win.paint_path(shape.path, Background.linear_gradient(180, top, bottom)).absolute().inset_0()] : []));
  }
  return surface.child(div().absolute().top(0).left(radius).right(radius).h(1).bg(focused ? "#ffffff36" : "#ffffff23"))
    .child(div().absolute().bottom(0).left(radius).right(radius).h(1).bg("#ffffff12"));
}
