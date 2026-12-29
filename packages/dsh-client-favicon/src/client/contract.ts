import type {} from "@deepseek-ai/cordis";

export interface IFaviconBadge {
	setBadge: (badge: { reviewCount: number }) => void;
}

declare module "@deepseek-ai/cordis" {
	interface Context {
		faviconBadge: IFaviconBadge;
	}
}
