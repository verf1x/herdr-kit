import { expect, test } from "bun:test";
import { canCopyImage, linuxFile, windowsFile } from "../herdr/mods/kit/fileActions.js";

test("Shell selects the literal Windows item by its absolute PIDL", () => {
  for (const [source, expected] of [
    ["C:/shop/a, b [1].txt", "C:\\shop\\a, b [1].txt"],
    ["//?/UNC/site/shop/a.md", "\\\\site\\shop\\a.md"],
    ["//?/C:/shop/it's $5 🎁.txt", "C:\\shop\\it's $5 🎁.txt"],
  ]) {
    const [, args] = windowsFile(source, false);
    const script = args.at(-1)!;
    const units = script.match(/char\[\]\]\(([0-9,]+)\)/)![1];
    expect(String.fromCharCode(...units.split(",").map(Number))).toBe(expected);
    expect(script).toContain("ILCreateFromPathW($p)");
    expect(script).toContain("SHOpenFolderAndSelectItems($id,0,[IntPtr]::Zero,0)");
    expect(script).toContain("ILFree($id)");
    expect(windowsFile(source, "image")[1].at(-1)).toContain("Clipboard]::SetImage");
    expect(windowsFile(source, true)[1].at(-1)).toEndWith("Set-Clipboard -LiteralPath $p");
  }
});

test("image copy is separate from file copy", () => {
  expect(canCopyImage("C:/shop/shot.PNG")).toBe(true);
  expect(canCopyImage("C:/shop/shot.png.txt")).toBe(false);
});

test("file manager paste uses a file URI, including literal percent and hash", () => {
  expect(linuxFile("/shop/a #%.txt")[1].at(-1)).toBe("file:///shop/a%20%23%25.txt");
});
