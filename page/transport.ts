/** The way to the engine: through the window, or through a stand-in a test sets. */
export type Event = { type: string; [key: string]: any };
interface Transport {
	call(method: string, params: any): Promise<any>;
	native?(action: string, params: any): Promise<any>;
	listen(handler: (events: Event[]) => void): void;
}
/** The window's commands. The key is in the page alone: a widget's frame has none. */
const key = globalThis.document?.querySelector<HTMLMetaElement>("meta[name=key]")?.content;
const invoke = (command: string, params: object): Promise<any> =>
	(globalThis as any).__TAURI_INTERNALS__.invoke(command, { key, ...params });

const transport: Transport = (globalThis as any).__TRANSPORT__ ?? {
	// Answers are JSON text, which nothing on the way reads.
	call: async (method, params) => JSON.parse(await invoke("engine", { message: JSON.stringify({ method, params }) })),
	native: (action, params) => invoke("native", { action, params }),
	listen(handler) {
		(globalThis as any).__events = handler;
		void invoke("native", { action: "listening", params: {} });
	},
};

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** Calls a method of the engine or of a plugin. */
export const call = <T = any>(method: string, params: any = {}): Promise<T> =>
	transport.call(method, params).catch((error) => {
		throw error instanceof Error ? error : new Error(String(error));
	});
/** Asks the window: `openUrl`, `reveal`, `pickFolder`, `pickFile`, `pickSave`, `restart`, `notify`, `newWindow`, `minimize`, `zoom`, `close`. */
export const native = <T = any>(action: string, params: object = {}): Promise<T> =>
	transport.native?.(action, params) ?? Promise.resolve(null as T);

const listeners = new Set<(event: Event) => void>();
export function onEvent(handler: (event: Event) => void): () => void {
	listeners.add(handler);
	return () => void listeners.delete(handler);
}
transport.listen((events) => {
	for (const event of events)
		for (const handler of [...listeners]) {
			try {
				handler(event);
			} catch (error) {
				console.error(event.type, error);
			}
		}
});
export const openUrl = (url: string) => (/^(https?|mailto):/.test(url) ? native("openUrl", { url }) : Promise.resolve());
