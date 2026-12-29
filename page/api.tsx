/** What a plugin's `page.tsx` imports as "puggle/page". It runs in the app's window. */
import type { ComponentType } from "react";
import * as r from "./registry.ts";
import { type Event, onEvent } from "./transport.ts";

export {
	createContext,
	Component,
	Fragment,
	lazy,
	memo,
	Suspense,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
	type ComponentType,
	type ReactNode,
} from "react";
export { createPortal } from "react-dom";
export type { Block, Entry, Message, Model, Session, Space, Thing, Thinking, Usage, UsageLimit, UsageLimits } from "../engine/api.ts";
export * from "./store.ts";
export { call, errorText, native, onEvent, openUrl, type Event } from "./transport.ts";
export {
	all,
	Apps,
	Commands,
	component,
	Components,
	EntryViews,
	FileViewers,
	get,
	Panels,
	SettingsPages,
	Slot,
	Slots,
	Themes,
	ThingViews,
	ToolCards,
	useRegistry,
	type App,
	type Command,
	type FileViewer,
	type Panel,
	type Theme,
	type ToolView,
} from "./registry.ts";
export { plain, t, texts, type Key } from "./texts.ts";
export { Icon } from "./icons.tsx";
export { Mascot } from "./mascot.tsx";
export { Markdown, highlighted, useHighlighter } from "./markdown.tsx";
export * from "./kit.tsx";

/** What the default export of a `page.tsx` gets. */
export interface Page {
	name: string;
	/** A tab of the side panel. */
	panel(panel: { id: string; order?: number } & r.Panel): void;
	/** A page of its own, in place of the sessions. */
	app(app: { id: string; order?: number } & r.App): void;
	/** A command, with a key such as `mod+shift+k`. */
	command(command: { id: string; order?: number } & r.Command): void;
	/** Adds to a place: docs/interface.md lists them. */
	slot<P = any>(slot: string, part: { id: string; order?: number; component: ComponentType<P> }): void;
	/** Takes a part's place: docs/interface.md lists them. The built-in one comes as the prop `BuiltIn`. */
	replace<P = any>(part: string, component: ComponentType<P>): void;
	/** Draws the opened card of a tool's calls. */
	toolCard(tool: string, component: ComponentType<r.ToolView>): void;
	/** Draws the entries `session.append` stored under this name. */
	entry(name: string, component: ComponentType<{ data: any; session: string }>): void;
	/** Shows files in the Files panel. The last whose `matches` answers true. */
	fileViewer(viewer: { id: string; order?: number } & r.FileViewer): void;
	/** Shows and edits things of a kind. */
	thingView(kind: string, component: ComponentType<{ thing: import("../engine/api.ts").Thing; close(): void }>): void;
	/** A page of Settings. */
	settings(page: { id: string; title: string; icon?: string; order?: number; component: ComponentType }): void;
	theme(theme: { id: string } & r.Theme): void;
	css(text: string): void;
	/** The app's events, or those `host.emit` sent. */
	on(type: string, handler: (event: Event) => void): void;
	onUnload(handler: () => void): void;
}
export const definePage = (setup: (page: Page) => void) => setup;

export function pageFor(plugin: string, layer: number, undo: (() => void)[]): Page {
	const add = <T,>(to: r.Registry<T>, id: string, value: T, order?: number) =>
		void undo.push(r.contribute(to, id, value, { plugin, layer, order }));
	return {
		name: plugin,
		panel: ({ id, order, ...value }) => add(r.Panels, id, value, order),
		app: ({ id, order, ...value }) => add(r.Apps, id, value, order),
		command: ({ id, order, ...value }) => add(r.Commands, id, value, order),
		slot: (slot, { id, order, component }) => add(r.Slots, id, { slot, component }, order),
		replace: (part, component) => add(r.Components, part, component),
		toolCard: (tool, component) => add(r.ToolCards, tool, component),
		entry: (name, component) => add(r.EntryViews, name, component),
		fileViewer: ({ id, order, ...value }) => add(r.FileViewers, id, value, order),
		thingView: (kind, component) => add(r.ThingViews, kind, component),
		settings: ({ id, order, ...value }) => add(r.SettingsPages, id, value, order),
		theme: ({ id, ...value }) => add(r.Themes, id, value),
		css(text) {
			const style = Object.assign(document.createElement("style"), { textContent: text });
			document.head.append(style);
			undo.push(() => style.remove());
		},
		on: (type, handler) => void undo.push(onEvent((e) => e.type === type && handler(e))),
		onUnload: (handler) => void undo.push(handler),
	};
}
