// With no child list, Shell opens the parent and selects the absolute PIDL.
// Build the quotes on the PowerShell side so argv quoting cannot alter the declarations.
const selectItem = [
  "Add-Type -Name KitShell -Namespace Herdr -MemberDefinition ('",
  "[DllImport(~shell32.dll~, CharSet=CharSet.Unicode, ExactSpelling=true)] public static extern IntPtr ILCreateFromPathW(string path);",
  "[DllImport(~shell32.dll~)] public static extern int SHOpenFolderAndSelectItems(IntPtr item, uint count, IntPtr children, uint flags);",
  "[DllImport(~shell32.dll~)] public static extern void ILFree(IntPtr item);",
  "'.Replace('~',[char]34));",
  "$id=[Herdr.KitShell]::ILCreateFromPathW($p); if (!$id.ToInt64()) { throw 'Invalid item' };",
  "try { [Runtime.InteropServices.Marshal]::ThrowExceptionForHR([Herdr.KitShell]::SHOpenFolderAndSelectItems($id,0,[IntPtr]::Zero,0)) }",
  "finally { [Herdr.KitShell]::ILFree($id) }",
].join(" ");

const copyImage = "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $img=[Drawing.Image]::FromFile($p); try { [Windows.Forms.Clipboard]::SetImage($img) } finally { $img.Dispose() }";

export const canCopyImage = path => /\.(png|jpe?g|bmp|gif|tiff?)$/i.test(path);

// Keep paths out of PowerShell source by passing their UTF-16 code units.
export function windowsFile(path, copy) {
  const name = path.replaceAll("/", "\\").replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
  const units = name.split("").map(c => c.charCodeAt(0));
  const command = copy === "image" ? copyImage : copy ? "Set-Clipboard -LiteralPath $p" : selectItem;
  return ["powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command",
    "$ErrorActionPreference='Stop'; $p=-join [char[]](" + units + "); Get-Item -Force -LiteralPath $p | Out-Null; " + command]];
}

export function linuxFile(path) {
  const uri = "file://" + path.split("/").map(encodeURIComponent).join("/");
  return ["sh", ["-c", 'if [ -n "$WAYLAND_DISPLAY" ] && command -v wl-copy >/dev/null; then printf "%s\\r\\n" "$1" | wl-copy --type text/uri-list; else printf "%s\\r\\n" "$1" | xclip -selection clipboard -t text/uri-list -i 2>/dev/null; fi', "sh", uri]];
}
