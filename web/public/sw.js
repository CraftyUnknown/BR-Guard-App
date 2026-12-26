// Shows notifications while the page is in the background or closed. It stores nothing.
self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    /* shown with the default text */
  }
  event.waitUntil(self.registration.showNotification(message.title ?? 'BR Guard', {
    body: message.body ?? '', tag: message.tag, renotify: !!message.tag, icon: 'icon-192.png', vibrate: [250, 120, 250], requireInteraction: true,
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((open) => (open[0] ? open[0].focus() : self.clients.openWindow('./'))));
});
