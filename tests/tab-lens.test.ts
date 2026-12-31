import { expect, test } from "bun:test";
import { TAB_HEIGHT, TabLens, tabTarget } from "../herdr/mods/kit/tab-lens.js";

test("the lens follows measured tab widths and their current drag order", () => {
  const widths = new Map([["a", 86], ["b", 147], ["c", 100.5]]);
  expect(tabTarget(["a", "b", "c"], "c", widths)).toEqual({ x: 289.25, width: 100.5 });
  expect(tabTarget(["b", "c", "a"], "c", widths)).toEqual({ x: 200.25, width: 100.5 });
  expect(tabTarget(["new", "c"], "c", widths)).toBeNull();
  expect(tabTarget(["c", "new"], "c", widths)?.x).toBe(50.25);
  expect(tabTarget(["a"], "closed", widths)).toBeNull();
});

test("A to C to B keeps the position and both edge velocities at reversal", () => {
  const lens = new TabLens(), group = {};
  const a = { x: 50, width: 100 }, b = { x: 188, width: 150 }, c = { x: 350, width: 112 };
  expect(lens.show(group, a, false, 0).done).toBe(true);
  lens.show(group, c, false, 1);
  const crossing = lens.show(group, c, false, 101);
  // Sampled from the Stillglass reference trajectory at 100 ms.
  expect(crossing.x).toBeCloseTo(310.192642, 5);
  expect(crossing.width).toBeCloseTo(151.262105, 5);
  expect(crossing.height).toBeCloseTo(23.9568, 5);
  expect(lens.show(group, b, false, 101)).toEqual(crossing);
  const reverse = lens.show(group, b, false, 161);
  expect(reverse.x).toBeCloseTo(258.435410, 5);
  expect(reverse.leftSpeed).toBeCloseTo(-1.659252, 5);
  expect(reverse.rightSpeed).toBeCloseTo(-1.235318, 5);
  expect(lens.show(group, b, false, 521)).toMatchObject({ ...b, done: true, height: TAB_HEIGHT, leftSpeed: 0, rightSpeed: 0 });
});

test("reduced motion takes effect during a flight and a new group starts at rest", () => {
  const lens = new TabLens(), a = { x: 50, width: 100 }, b = { x: 2050, width: 80 };
  lens.show("shop", a, false, 0);
  lens.show("shop", b, false, 10);
  const halfway = lens.show("shop", b, false, 75);
  expect(halfway.width).toBeLessThanOrEqual(halfway.natural + 2 * TAB_HEIGHT);
  expect(lens.show("shop", b, true, 76)).toMatchObject({ ...b, done: true });
  expect(lens.show("shop", a, true, 77)).toMatchObject({ ...a, done: true });
  expect(lens.show("site", b, false, 78)).toMatchObject({ ...b, done: true });
  expect(lens.show("site", null, false, 79)).toBeNull();
  expect(lens.show("site", a, false, 80)).toMatchObject({ ...a, done: true });
});
