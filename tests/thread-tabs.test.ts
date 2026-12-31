import { expect, test } from "bun:test";
import { ThreadTabs } from "../herdr/mods/kit/thread-tabs.js";

test("reorder, close and restore tabs only in their checkout", () => {
  const tabs = new ThreadTabs();
  const chats = ["a", "b", "c"].map(id => ({ id, open: 1, cwd: id === "c" ? "site" : "shop" }));
  const { group } = tabs.show("shop", "a", chats);
  const nested = [...chats, { id: "sub", open: 1, cwd: "shop/src" }];
  expect(tabs.show("shop", "a", nested, (p: string) => p.split("/")[0]).byId.has("sub")).toBe(true);
  tabs.show("site", "c", chats);
  tabs.show("shop", "b", chats);
  tabs.move(group, "b", "a");
  expect(group.ids).toEqual(["b", "a"]);
  tabs.move(group, "b", undefined);
  expect(group.ids).toEqual(["b", "a"]);
  expect(tabs.close(group, "b")).toBe("a");
  expect(chats[1].open).toBe(1);
  tabs.show("shop", group.closed.at(-1), chats);
  expect(group.ids).toEqual(["a", "b"]);
  expect(group.closed).toEqual([]);
  chats[0].open = 0;
  expect(tabs.show("shop", "b", chats).group.ids).toEqual(["b"]);
});
