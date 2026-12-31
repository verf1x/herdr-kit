import { expect, test } from "bun:test";
import { Chats } from "../herdr/mods/kit/chats.js";
import { elapsed, Journal, journalStatus } from "../herdr/mods/kit/journal.js";

const root = { id: "root", open: 100, status: "idle", title: "Shop" };
const one = { id: "one", parent: root.id, open: 4000, made: 1000, status: "idle", end: "ok", updated: 5000 };
const two = { id: "two", parent: root.id, open: 2000, made: 2000, status: "working", updated: 2000 };

test("the journal retains archived children in launch order", () => {
  const chats = new Chats();
  const archived = { ...one, open: 0, closed: 7000 };
  chats.hear([archived, two, root, { id: "other", from: root.id, open: 3000 }]);
  expect(chats.journal(root.id).map(c => c.id)).toEqual([root.id, one.id, two.id]);
  expect(chats.journal(two.id)).toEqual(chats.journal(root.id));
  expect(chats.family(root.id).map(c => c.id)).toEqual([root.id, two.id]);
});

test("the clock runs through a question and stops at the last outcome", () => {
  expect(elapsed(two, 7000)).toBe(5000);
  const retry = { since: 6300, ms: 420 };
  expect(elapsed(two, 7000, retry)).toBe(700);
  expect(elapsed({ ...two, status: "idle" }, 8800, retry)).toBe(420);
  const asking = { ...two, status: "blocked", since: 5000 };
  expect(journalStatus(asking)[0]).toBe("blocked");
  expect(elapsed(asking, 8000)).toBe(6000);
  expect(elapsed(one, 9000)).toBe(4000);
  expect(elapsed({ ...one, made: 0 }, 9000)).toBe(1000);
  expect(elapsed({ ...one, made: 8000 }, 9000)).toBeNull();
  expect(journalStatus(one)[0]).toBe("done");
  expect(journalStatus({ ...one, end: "stopped" })[0]).toBe("idle");
});

test("switching creates a separate conversation and closing returns to the same source", () => {
  const journal = new Journal();
  expect(journal.sync(root.id, [root, one, two])).toBe(true);
  expect(journal.sync(root.id, [{ ...root }, { ...one, rev: 5 }, { ...two, rev: 6 }])).toBe(false);
  const first = journal.select(one.id);
  first.hear({ snapshot: { items: [{ id: "note", kind: "text", text: "Checked" }], state: one, older: 0 } });
  expect(journal.select(root.id)).toBeNull();
  const second = journal.select(two.id);
  expect(second.items).toEqual([]);
  expect(first.items).toHaveLength(1);
  expect(journal.source).toBe(root.id);
  expect(journal.close()).toBe(second);
  expect(journal.selected).toBeUndefined();
});

test("stop targets the selected running child and stays tied to it when switching", async () => {
  const journal = new Journal();
  journal.sync(root.id, [root, one, two]);
  const calls: string[] = [];
  const done = Promise.withResolvers<void>();
  const stop = (id: string) => { calls.push(id); return done.promise; };
  const first = journal.select(two.id);
  const waiting = journal.stop(first, stop);
  const finished = journal.select(one.id);
  expect(journal.stop(finished, stop)).toBeNull();
  expect(journal.stop(first, stop)).toBeNull();
  const again = journal.select(two.id);
  expect(journal.stop(again, stop)).toBeNull();
  expect(calls).toEqual([two.id]);
  done.resolve();
  await waiting;
  expect(journal.stops.get(two.id).pending).toBe(false);
});
