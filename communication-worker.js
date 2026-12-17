// Web Push only. No fetch interception or caching of ERP data.
self.addEventListener("push", (event) => {
  const { id, thread } = event.data.json();
  if (![id, thread].every((x) => /^[0-9a-f-]{36}$/.test(x))) return;
  event.waitUntil(
    self.registration.showNotification("AB Group", {
      body: "رسالة جديدة · New message",
      tag: "wa-" + id,
      data: { thread },
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const thread = event.notification.data.thread;
  event.waitUntil(
    self.clients.openWindow("/#wa-" + encodeURIComponent(thread)),
  );
});
