// MMM service worker: shows phone/browser alerts. It does not cache pages,
// so the app always loads fresh from the server.
self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()))

self.addEventListener("push", (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch (e) { data = { title: "MMM", body: event.data && event.data.text() } }
  const title = data.title || "New MMM alert"
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: data.id || undefined,
    data: { world: data.world || "" },
  }))
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const world = (event.notification.data && event.notification.data.world) || ""
  const target = world ? "/?world=" + encodeURIComponent(world) : "/"
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
    for (const c of all) {
      if ("focus" in c) {
        c.postMessage({ type: "mmm-open", world })
        return c.focus()
      }
    }
    return self.clients.openWindow(target)
  })())
})
