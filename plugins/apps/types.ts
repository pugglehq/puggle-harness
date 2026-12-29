/**
 * The channel between Puggle's apps and a session's agent. An app sends a message that the person reads in the
 * conversation and the agent reads as an input; who sent it is the message's `from`.
 */

export interface AppRef {
	/** Which app speaks: `widget`, `board`, `markdown` or a plugin's own id. */
	id: string;
	/** The name the agent and the person see, such as the thing's title. */
	name?: string;
	title?: string;
}

export interface AppImage {
	mime: string;
	data: string;
}

export interface AppSendInput {
	sessionId: string;
	app: AppRef;
	text?: string;
	/** A JSON value the agent reads in <app-data>; an entry that shows `thingId` gets a chip in the conversation. */
	data?: any;
	images?: AppImage[];
	/** A retried send with the same id is placed once. */
	requestId?: string;
}

export interface ParsedAppMessage {
	app: { id: string; name: string };
	text: string;
	data?: any;
}

const unescapeAttribute = (value: string) =>
	value.replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

export const appName = (app: AppRef): string => ((app.name || app.title || app.id || "app").trim() || "app").slice(0, 60);

const HEAD = /^<sender\b([^>]*?)\/>\s*/;
const DATA = /\n*<app-data>([\s\S]*?)<\/app-data>\s*$/;

function attributes(text: string): Record<string, string> {
	const found: Record<string, string> = {};
	for (const m of text.matchAll(/([a-z]+)="([^"]*)"/g)) found[m[1]] = unescapeAttribute(m[2]);
	return found;
}

/**
 * An app's message as it was written before its sender was the message's own (`from`): the tags in its text. Kept to
 * show the conversations of then; nothing writes them any more.
 */
export function parseAppMessage(raw: string): ParsedAppMessage | null {
	const head = raw.match(HEAD);
	if (!head) return null;
	const attrs = attributes(head[1]);
	if (attrs.kind !== "app" || !attrs.app) return null;
	let rest = raw.slice(head[0].length);
	let data: any;
	const tag = rest.match(DATA);
	if (tag) {
		rest = rest.slice(0, tag.index).replace(/\s+$/, "");
		try {
			data = JSON.parse(tag[1]);
		} catch {
			data = undefined;
		}
	}
	return { app: { id: attrs.app, name: attrs.name || attrs.app }, text: rest, ...(data !== undefined ? { data } : {}) };
}
