import type { Context } from "@deepseek-ai/cordis";
import type { WebRoute } from "@deepseek-ai/dsh-host-webserver";
import Schema from "@deepseek-ai/schemastery";
import { DEFAULT_NOTIFY_EVENTS, type NotifyEventsConfig } from "./config.ts";

export type { NotifyConfig, NotifyEventsConfig } from "./config.ts";
export { DEFAULT_NOTIFY_EVENTS } from "./config.ts";
export type { WebRoute };

export const name = "dsh-client-notify";
export const inject = ["webServer"] as const;

const notifyEventsSchema: Schema<NotifyEventsConfig> = Schema.object({
	stop: Schema.boolean()
		.default(true)
		.description("Alert when a session stops running."),
	permission: Schema.boolean()
		.default(true)
		.description("Alert on pending tool approvals and permission prompts."),
	question: Schema.boolean()
		.default(true)
		.description("Alert on generic pending questions."),
	error: Schema.boolean()
		.default(true)
		.description(
			"Alert on other pending interactions (plan reviews never alert).",
		),
});

export const Config = Schema.object({
	notifications: notifyEventsSchema
		.default({ ...DEFAULT_NOTIFY_EVENTS })
		.volatile()
		.description("Which event categories show a desktop notification."),
	sound: notifyEventsSchema
		.default({ ...DEFAULT_NOTIFY_EVENTS })
		.volatile()
		.description("Which event categories play a synthesized chime."),
});

export const SERVICE_WORKER_SCRIPT = `
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data;
  if (event.action === 'approve' || event.action === 'reject') {
    if (
      !data ||
      typeof data.interactionKey !== 'string' ||
      data.interactionKey === '' ||
      typeof data.sessionId !== 'string' ||
      data.sessionId === ''
    ) {
      return;
    }
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
        if (clientList.length === 0) {
          if (self.clients.openWindow) return self.clients.openWindow('/');
          return;
        }
        for (const client of clientList) {
          client.postMessage({
            type: 'dsh-notify:action',
            interactionKey: data.interactionKey,
            sessionId: data.sessionId,
            decision: event.action,
          });
        }
      })
    );
    return;
  }
  if (event.action !== '') return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      const sessionId =
        data && typeof data.sessionId === 'string' && data.sessionId !== ''
          ? data.sessionId
          : undefined;
      for (const client of clientList) {
        if (sessionId) {
          client.postMessage({
            type: 'dsh-notify:focus',
            sessionId,
          });
        }
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (clientList.length > 0) return;
      if (self.clients.openWindow) {
        return self.clients.openWindow('/');
      }
    })
  );
});
`.trim();

export function apply(ctx: Context): void {
	for (const path of ["/sw.js", "/tsctl/sw.js"]) {
		ctx.effect(
			() =>
				ctx.webServer.register({
					kind: "exact",
					path,
					// edge case: routes default to required auth; the script is static and holds no data.
					auth: "anonymous",
					handler: (_req, res) => {
						res.writeHead(200, {
							"content-type": "application/javascript; charset=utf-8",
							"cache-control": "no-cache",
							"service-worker-allowed": "/",
						});
						res.end(SERVICE_WORKER_SCRIPT);
					},
				}),
			`dsh-client-notify: service worker route (${path})`,
		);
	}
}
