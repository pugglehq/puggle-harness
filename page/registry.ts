/** What the window is made of. The built-in parts register here as anyone's plugin does. */
import { type ComponentType, createElement, Fragment, useSyncExternalStore } from "react";
import type { Session, Thing } from "../engine/api.ts";
import { Boundary } from "./kit.tsx";

export interface Registry<T> {
	name: string;
	_?: T;
}
interface Entry {
	id: string;
	value: any;
	plugin: string;
	layer: number;
	order: number;
	sequence: number;
}
const registry = <T>(name: string): Registry<T> => ({ name });
const lists = new Map<string, Entry[]>();
const views = new Map<string, { id: string; value: any; plugin: string }[]>();
const listeners = new Set<() => void>();
let sequence = 0;

export function contribute<T>(to: Registry<T>, id: string, value: T, by: { plugin: string; layer: number; order?: number }): () => void {
	const entry: Entry = { id, value, plugin: by.plugin, layer: by.layer, order: by.order ?? 0, sequence: ++sequence };
	const list = [...(lists.get(to.name) ?? []), entry];
	lists.set(to.name, list);
	changed(to.name);
	return () => {
		lists.set(
			to.name,
			(lists.get(to.name) ?? []).filter((e) => e !== entry),
		);
		changed(to.name);
	};
}
function changed(name: string) {
	views.delete(name);
	for (const l of [...listeners]) l();
}
/** One per id, the last to contribute it (a personal plugin before a built-in), in order. */
export function all<T>({ name }: Registry<T>): { id: string; value: T; plugin: string }[] {
	let view = views.get(name);
	if (!view) {
		const best = new Map<string, Entry>();
		for (const e of (lists.get(name) ?? []).toSorted((a, b) => a.layer - b.layer || a.sequence - b.sequence)) best.set(e.id, e);
		view = [...best.values()].sort((a, b) => a.order - b.order || a.sequence - b.sequence);
		views.set(name, view);
	}
	return view;
}
export const get = <T>(of: Registry<T>, id: string): T | undefined => all(of).find((e) => e.id === id)?.value;
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
export const useRegistry = <T>(of: Registry<T>) => useSyncExternalStore(subscribe, () => all(of));

/** One that opens `anywhere` needs no session: on the start page its `session` is undefined. */
export interface Panel {
	title: string;
	icon?: string;
	anywhere?: boolean;
	component: ComponentType<{ session: Session }>;
}
/** A page of its own, beside the sessions. `bare` takes the whole window, without the sidebar. */
export interface App {
	title: string;
	icon?: string;
	bare?: boolean;
	component: ComponentType;
}
export interface Command {
	title: string;
	keys?: string;
	group?: string;
	run(): unknown;
}
export interface ToolView {
	callId: string;
	name: string;
	input: any;
	result?: { content: any[]; isError: boolean; details?: any };
	output?: string;
	details?: any;
	session: string;
}
export interface Theme {
	name: string;
	dark: boolean;
	vars: Record<string, string>;
}
export interface FileViewer {
	matches(file: { path: string; text?: string; base64?: string }): boolean;
	component: ComponentType<{ path: string; text?: string; base64?: string }>;
}

export const Components = registry<ComponentType<any>>("components");
export const Slots = registry<{ slot: string; component: ComponentType<any> }>("slots");
export const Panels = registry<Panel>("panels");
export const Apps = registry<App>("apps");
export const Commands = registry<Command>("commands");
export const ToolCards = registry<ComponentType<ToolView>>("tool-cards");
export const EntryViews = registry<ComponentType<{ data: any; session: string }>>("entry-views");
export const FileViewers = registry<FileViewer>("file-viewers");
export const ThingViews = registry<ComponentType<{ thing: Thing; close(): void }>>("thing-views");
export const SettingsPages = registry<{ title: string; icon?: string; component: ComponentType }>("settings-pages");
export const Themes = registry<Theme>("themes");

/**
 * A part of the window a plugin may replace: `page.replace("sidebar", Mine)`. The replacement gets the
 * same props, and the built-in part as `BuiltIn`.
 */
export function component<P extends object>(id: string, BuiltIn: ComponentType<P>): ComponentType<P> {
	const Part = (props: P) => {
		useRegistry(Components);
		const [found, before] = (lists.get(Components.name) ?? [])
			.filter((e) => e.id === id)
			.toSorted((a, b) => b.layer - a.layer || b.sequence - a.sequence);
		// A replacement that breaks gives its place back.
		return found
			? createElement(
					Boundary,
					{ name: found.plugin, key: found.sequence },
					createElement(found.value, { ...props, BuiltIn: before?.value ?? BuiltIn }),
				)
			: createElement(BuiltIn, props);
	};
	Part.displayName = `Part(${id})`;
	return Part;
}
/** A place plugins add to: `page.slot("composer.controls", { id, component })`. */
export function Slot({ name, ...props }: { name: string; [key: string]: any }) {
	const found = useRegistry(Slots).filter((s) => s.value.slot === name);
	return createElement(
		Fragment,
		null,
		...found.map((s) => createElement(Boundary, { name: s.plugin, key: s.id }, createElement(s.value.component, props))),
	);
}
