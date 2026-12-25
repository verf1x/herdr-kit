const cache = "kit-shell-v1";
const shell = ["/","/app.js","/style.css","/192.png","/512.png","/app.webmanifest","/lang.js","/locale.js","/ru.js"];
self.oninstall = e => e.waitUntil(caches.open(cache).then(c => c.addAll(shell)));
self.onfetch = e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || !shell.includes(u.pathname) || e.request.method !== "GET") return;
  e.respondWith(fetch(e.request).then(async response => {
    if (response.ok) await (await caches.open(cache)).put(e.request,response.clone());
    return response;
  }).catch(() => caches.match(e.request)));
};
