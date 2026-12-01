// Claim clients immediately so the registering page gets a controller.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("message", (event) => {
  event.waitUntil(fetch("/json?from=sw"));
});
