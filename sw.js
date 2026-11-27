// The site is no longer locked. This replaces the old unlock worker so browsers that had it drop it.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  await self.registration.unregister();
  const cs = await self.clients.matchAll({ type: "window" });
  cs.forEach((c) => c.navigate(c.url));
})()));
