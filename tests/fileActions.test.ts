import { expect, test } from "bun:test";
import { linuxFile, windowsFile } from "../herdr/mods/kit/fileActions.js";

test("Explorer gets one selection argument and the literal Windows path", () => {
  for (const [source, expected] of [
    ["C:/shop/a, b [1].txt", "C:\\shop\\a, b [1].txt"],
    ["//?/UNC/site/shop/a.md", "\\\\site\\shop\\a.md"],
    ["//?/C:/shop/it's $5 🎁.txt", "C:\\shop\\it's $5 🎁.txt"],
  ]) {
    const [, args] = windowsFile(source, false);
    const script = args.at(-1)!;
    const units = script.match(/char\[\]\]\(([0-9,]+)\)/)![1];
    expect(String.fromCharCode(...units.split(",").map(Number))).toBe(expected);
    expect(script).toContain("('/select,' + [char]34 + $p + [char]34)");
    expect(windowsFile(source, true)[1].at(-1)).toEndWith("Set-Clipboard -LiteralPath $p");
  }
});

test("file manager paste uses a file URI, including literal percent and hash", () => {
  expect(linuxFile("/shop/a #%.txt")[1].at(-1)).toBe("file:///shop/a%20%23%25.txt");
});
