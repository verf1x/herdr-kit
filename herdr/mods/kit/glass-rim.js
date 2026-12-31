import { div } from "gpui-kit";

/** The native window blurs the desktop. On top of it, GPUI draws the thin lit edge of a card. */
export function glassRim(el, radius, border = "#ffffff1a") {
  return el.relative().rounded(radius).border_1().border_color(border)
    .child(div().absolute().top(0).left(radius).right(radius).h(1).bg("#ffffff14"));
}
