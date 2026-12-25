// Explorer needs /select,"path" as a raw command line. Keep paths out of
// PowerShell source by passing their UTF-16 code units.
export function windowsFile(path, copy) {
  const name = path.replaceAll("/", "\\").replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
  const units = name.split("").map(c => c.charCodeAt(0));
  const command = copy ? "Set-Clipboard -LiteralPath $p"
    : "Start-Process explorer.exe -ArgumentList ('/select,' + [char]34 + $p + [char]34)";
  return ["powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command",
    "$ErrorActionPreference='Stop'; $p=-join [char[]](" + units + "); Get-Item -Force -LiteralPath $p | Out-Null; " + command]];
}

export function linuxFile(path) {
  const uri = "file://" + path.split("/").map(encodeURIComponent).join("/");
  return ["sh", ["-c", 'if [ -n "$WAYLAND_DISPLAY" ] && command -v wl-copy >/dev/null; then printf "%s\\r\\n" "$1" | wl-copy --type text/uri-list; else printf "%s\\r\\n" "$1" | xclip -selection clipboard -t text/uri-list -i 2>/dev/null; fi', "sh", uri]];
}
