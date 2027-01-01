// The kill switch (KILL in client/vite-pwa.ts): removes the worker everywhere
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) =>
	event.waitUntil(
		caches
			.keys()
			.then((names) => Promise.all(names.map((name) => caches.delete(name))))
			.then(() => self.registration.unregister()),
	),
)
