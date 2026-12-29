/**
 * What a plugin imports as "puggle": the types, and the names of everything plugins share.
 * The built-in plugins are written with this and nothing else.
 */

export type MaybePromise<T> = T | Promise<T>;

// Conversations

export type Block =
	| { type: "text"; text: string }
	/** `signature` and `opaque` go back unchanged, to the model that wrote them only. */
	| { type: "thinking"; text: string; signature?: string; opaque?: any }
	| { type: "image"; mime: string; data: string }
	| { type: "toolCall"; id: string; name: string; arguments: any; signature?: string };
export interface Usage {
	/** Input tokens that were not read from or written to the cache. */
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
}
export type Stop = "end" | "tools" | "length" | "aborted" | "error";
export interface Assistant {
	role: "assistant";
	content: Block[];
	provider: string;
	model: string;
	usage: Usage;
	stop: Stop;
	error?: string;
}
export interface ToolResultMessage {
	role: "toolResult";
	callId: string;
	name: string;
	content: Block[];
	isError: boolean;
	details?: any;
}
/**
 * Who sent a message that is not the person's own: another agent, or an app. The model reads it as a tag before the
 * words, made when the request is; nothing written in the words passes for it.
 */
export type Sender =
	{ kind: "agent"; via: "session" | "subagent"; session: string; title: string } | { kind: "app"; app: string; name: string; data?: any };
export type Message = { role: "user"; content: Block[]; from?: Sender } | Assistant | ToolResultMessage;
export type EntryData =
	| { kind: "message"; message: Message }
	/** Replaces everything before `keepFrom` in what the model receives. */
	| { kind: "compaction"; summary: string; keepFrom: string | null }
	/** A plugin's own: its page part draws it, and no model gets it. */
	| { kind: "custom"; name: string; data: any };
export type Entry = { id: string; parentId: string | null; createdAt: number } & EntryData;
export type Thinking = "off" | "low" | "medium" | "high" | "max";
export interface Session {
	id: string;
	spaceId: string;
	/** Set on a subagent: the session that started it. */
	parentId: string | null;
	title: string;
	folder: string;
	/** A machine's id, or null for this device. */
	machine: string | null;
	provider: string;
	model: string;
	thinking: Thinking;
	head: string | null;
	externalId: string | null;
	pinned: boolean;
	archived: boolean;
	unread: boolean;
	createdAt: number;
	updatedAt: number;
}
export interface Space {
	id: string;
	name: string;
	color: string;
	icon: string;
	folder: string | null;
	position: number;
}

/** The session something happens in, as handlers get it. */
export interface SessionContext {
	sessionId: string;
	folder: string;
	machine: string | null;
	provider: string;
	model: string;
	title: string;
}

// Models

export interface Model {
	id: string;
	name: string;
	provider: string;
	/** The wire format: a name of the registry `Wires`, or a driver's of `Drivers`. */
	api: string;
	baseUrl: string;
	reasoning: boolean;
	/** The model picks its own thinking budget and takes an effort. */
	adaptive: boolean;
	images: boolean;
	contextWindow: number;
	maxOutput: number;
	cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
	efforts: string[];
	/** Reasoning text must be sent back with the assistant's earlier messages. */
	echoReasoning: boolean;
}
export interface ProviderConfig {
	name?: string;
	baseUrl?: string;
	api?: string;
	/** The key, `$NAME` for a variable, or `!command` for a program's output. */
	apiKey?: string;
	/** The variable that may hold a key. */
	env?: string;
	/** Where a person makes a key. */
	url?: string;
	headers?: Record<string, string>;
	models?: (Partial<Model> & { id: string })[];
	modelOverrides?: Record<string, Partial<Model>>;
	/** Models that make pictures, through `<baseUrl>/images/generations`. */
	imageModels?: string[];
	/** Names of the registry `SignIns`, in the order shown. */
	signIn?: string[];
	/** The two letters of its mark. */
	mark?: string;
}
export interface Credential {
	token: string;
	account?: string;
	headers: Record<string, string>;
}
export interface ToolDef {
	name: string;
	description: string;
	parameters: any;
}
export interface ModelRequest {
	model: Model;
	system: string;
	messages: Message[];
	tools: ToolDef[];
	thinking: Thinking;
	/** Keeps a conversation on one cache. */
	sessionId: string;
	longCache?: boolean;
}
export type Delta =
	| { type: "text" | "thinking"; text: string }
	| { type: "toolStart"; id: string; name: string }
	| { type: "toolInput"; id: string; text: string }
	/** What streamed so far is void: the request starts over. */
	| { type: "reset" };
export interface Draft {
	content: Block[];
	usage: Usage;
	stop?: Stop;
}
/** A wire format, in pure pieces: a request's address, headers and body, and a reader of its events. */
export interface Wire {
	url(model: Model): string;
	headers(request: ModelRequest, credential: Credential): Record<string, string>;
	body(request: ModelRequest): any;
	decoder(): { event(data: any, out: (delta: Delta) => void): void; finish(): Draft };
}

/** A way to sign in. `start` answers at once, or shows an address or a code and ends later. */
export interface SignIn {
	title: string;
	text?: string;
	/** `key` shows a field; `press` a button. */
	form: "key" | "press";
	start(context: {
		provider: string;
		key?: string;
		signal: AbortSignal;
		show(what: { url?: string; code?: string }): void;
	}): Promise<Secret>;
	refresh?(secret: Secret): Promise<Secret>;
	credential(secret: Secret): { token: string; account?: string };
}
/** Kept in the system's keychain. `expires` in milliseconds. */
export interface Secret {
	method: string;
	expires?: number;
	[key: string]: any;
}

// Machines

export interface ExecResult {
	output: string;
	code: number | null;
	ended: "exited" | "timeout" | "cancelled";
}
/** A machine agents work on. The kinds are in the registry `MachineTypes`. */
export interface Machine {
	id: string;
	title: string;
	/** Joins a path to a folder, and answers it without `.` and `..`. */
	path(folder: string, path: string): string;
	exec(
		folder: string,
		command: string,
		options?: { timeout?: number; signal?: AbortSignal; onOutput?(text: string): void },
	): Promise<ExecResult>;
	/** Runs a command for its whole output. Failing is an error. */
	run(folder: string, command: string, input?: Uint8Array): Promise<Uint8Array>;
	read(path: string): Promise<Uint8Array>;
	write(path: string, bytes: Uint8Array): Promise<void>;
	list(path: string): Promise<{ name: string; dir: boolean }[]>;
	/** Files below a folder that git does not ignore. */
	files(folder: string): Promise<string[]>;
	/** The program a terminal there runs. It is started on this device, beside the app, and outlives it. */
	terminal(folder: string): MaybePromise<{ command: string[]; cwd?: string; env?: Record<string, string> }>;
}
/** Opens a machine from its id, such as `ssh:box`, after the type's name. */
export interface MachineType {
	title: string;
	open(rest: string): MaybePromise<Machine>;
	check?(rest: string): Promise<{ home: string; system: string; [more: string]: string }>;
}

// Tools

export interface ToolOutput {
	content: Block[];
	isError?: boolean /** For the page; no model sees it. */;
	details?: any;
}
export interface ToolCall extends SessionContext {
	callId: string;
	signal: AbortSignal;
	session: Session;
	place: Place;
	/** Shows output while the tool runs. */
	output(text: string): void;
	/** Shows details before the end. */
	detail(details: any): void;
}
export interface Tool<Input = any> {
	name: string;
	description: string;
	/** JSON Schema of an object. */
	parameters: any;
	/** Left out of a session where this answers false. */
	when?(session: Session): boolean;
	run(input: Input, call: ToolCall): MaybePromise<string | (Omit<ToolOutput, "content"> & { content: string | Block[] })>;
}
/** A folder on a machine. */
export interface Place {
	machine: Machine;
	folder: string;
	path(path: string): string;
}

// Things

/**
 * A kind of thing people and agents make: a document, a board, a rule. Things live at Global, in a
 * space or in a session, keep every version, and reach the places below theirs.
 */
export interface Kind<Data = any> {
	id: string;
	title: string;
	icon?: string;
	places: ("global" | "space" | "session")[];
	/** Raise it when the data's shape changes, and bring old data along in `migrate`. */
	version?: number;
	migrate?(data: any, from: number): Data;
	blank(): Data;
	/** Refuses wrong data by throwing. Answers what is stored. */
	check?(data: any): Data;
	/** Tells agents what the data is. Without it they do not get the kind. */
	agent?: string;
}
export interface Thing<Data = any> {
	id: string;
	kind: string;
	place: string;
	title: string;
	data: Data;
	version: number;
	author: string;
	disabled: boolean;
	createdAt: number;
	updatedAt: number;
}

// What plugins contribute

export interface Command {
	title: string;
	run(args: string, session: SessionContext | null): unknown;
}
export interface Mention {
	title: string;
	icon?: string;
	/** Suggestions for what the person typed after `@`. */
	find(query: string, session: Session | null): MaybePromise<{ id: string; label: string; detail?: string }[]>;
	/** What the agent reads for it. Left out: the text in the message says it all. */
	expand?(id: string): any;
}
/** Runs a session's agent. The default is `loop`; a model's `api` may name another. */
export interface Driver {
	run(session: Session, run: Run): Promise<void> /** Its context is its own: this app neither compacts nor hands it off. */;
	ownContext?: boolean;
}
export interface Run {
	signal: AbortSignal;
	readonly queue: Queued[] /** Moves waiting messages into the conversation. */;
	take(): void;
}
export interface Queued {
	id: string;
	content: Block[];
	from?: Sender;
}
/** Version control, for the Changes panel. */
export interface Vcs {
	/** Null when the folder is not one of its repositories. */
	changes(place: Place): Promise<null | {
		branch: string;
		files: { state: string; path: string }[];
		diff: string;
		cut: boolean;
		commits: { id: string; title: string; author: string; time: number }[];
	}>;
	commit(place: Place, id: string): Promise<string>;
}
/** Adds to the system prompt, in `order`. */
export type PromptPart = (session: Session, tools: ToolDef[]) => MaybePromise<string | undefined>;
export type Method = (params: any) => unknown;

declare const type: unique symbol;
/** A named list plugins add to. The last to contribute an id has it, a personal plugin before a built-in one. */
export interface Registry<T> {
	registry: string;
	[type]?: T;
}

/** One limit a provider keeps track of, as its own page shows it. */
export interface UsageLimit {
	/** Tells one from another in the same provider: `five_hour`, `weekly`, `monthly`. */
	id: string;
	/** As the panel writes it: `5-hour limit`. */
	title: string;
	/** How much of it is used, 0 to 100. */
	percent: number;
	/** When it starts over, as an ISO moment. */
	resetsAt?: string;
	/** Set when the provider says the limit is used up, whatever the percentage says. */
	full?: boolean;
	/** Written under the bar while nothing is used: `Starts with your next request`. */
	note?: string;
}
/** What a provider said of its plan's limits, and when. */
export interface UsageLimits {
	limits: UsageLimit[];
	/** When the provider said it. Limits read off an answer are as old as the answer. */
	at: number;
}
/**
 * Where a provider tells how much of its plan's limits is used, by the provider's id. `refresh` asks for news rather
 * than what is known; null: nothing is known yet. A provider without a source has no limits to show.
 */
export interface UsageSource {
	limits(refresh: boolean): MaybePromise<UsageLimits | null>;
}
/** A named object one plugin provides and any may use or replace. */
export interface Service<T> {
	service: string;
	/** There is one for the whole app, in the main process. From a session's process every method answers a promise. */
	main?: boolean;
	[type]?: T;
}
export const registry = <T>(name: string): Registry<T> => ({ registry: name });
export const service = <T>(name: string, options: { main?: boolean } = {}): Service<T> => ({ service: name, ...options });

export const Tools = registry<Tool>("tools");
export const Commands = registry<Command>("commands");
export const Providers = registry<ProviderConfig>("providers");
export const Wires = registry<Wire>("wires");
export const Drivers = registry<Driver>("drivers");
export const SignIns = registry<SignIn>("sign-ins");
export const MachineTypes = registry<MachineType>("machine-types");
export const Kinds = registry<Kind>("kinds");
export const Mentions = registry<Mention>("mentions");
export const VersionControl = registry<Vcs>("version-control");
export const PromptParts = registry<PromptPart>("prompt-parts");
export const Skills = registry<string>("skills");
/** Tools of a session that are not known in advance, such as an MCP server's. */
export const ToolSources = registry<(session: Session) => Promise<Tool[]>>("tool-sources");
export const Methods = registry<Method>("methods");
/** By a provider's id: where it tells how much of its plan's limits is used. */
export const UsageSources = registry<UsageSource>("usage-sources");

// Services the built-in plugins provide

/** Which agents work, for the whole app. Each works in its session's own process. */
export interface RunsService {
	/** Gives a session's agent a message: starts it, or waits for its next step. */
	prompt(session: string, content: Block[], options?: { unread?: boolean; from?: Sender }): MaybePromise<void>;
	/** Starts a session's agent and waits for its end. */
	runToEnd(session: string, task: string): Promise<Assistant | null>;
	stop(session: string): MaybePromise<void>;
	running(): MaybePromise<string[]>;
	queue(session: string): MaybePromise<Queued[]>;
}
export const Runs = service<RunsService>("runs", { main: true });
/** The agent of the session whose process this is. The main process has none. */
export interface AgentService {
	/** Runs one call of the agent, with every hook. */
	call(session: Session, tool: Tool, id: string, input: any, signal: AbortSignal): Promise<ToolOutput>;
	tools(session: Session): Promise<Tool[]>;
	/** Sends deltas to the page, in bundles. */
	stream(session: string): { push(delta: Delta): void; flush(): void };
}
export const Agent = service<AgentService>("agent");
export interface ModelsService {
	providers(): (Required<Pick<ProviderConfig, "name">> & { id: string; models: Model[]; config: ProviderConfig; custom: boolean })[];
	model(provider: string, id: string): Model | undefined;
	/** Sends one request, with retries. Failing is an answer whose `stop` is "error". */
	stream(request: ModelRequest, options: { signal?: AbortSignal; body?: any; onDelta?(delta: Delta): void }): Promise<Assistant>;
	body(request: ModelRequest): any;
}
export const Models = service<ModelsService>("models");
export interface AuthService {
	credential(provider: string, config: ProviderConfig): Promise<Credential>;
	/** How each provider is signed in. Never touches the keychain. */
	signedIn(): MaybePromise<Record<string, string>>;
	read(name: string): Promise<any | null>;
	write(name: string, value: any | null): Promise<void>;
	/** Runs a sign-in that ends in the browser, one at a time. */
	attempt(
		work: (context: { signal: AbortSignal; show(what: { url?: string; code?: string }): void }) => Promise<void>,
	): Promise<{ attempt: string; url?: string; code?: string; done?: boolean }>;
	/** Waits on this device for the browser's return. */
	callback(options: {
		port?: number;
		path: string;
		state: string;
		signal: AbortSignal;
	}): Promise<{ redirect: string; code: Promise<string> }>;
}
export const Auth = service<AuthService>("auth", { main: true });
export interface MachinesService {
	get(id: string | null): Promise<Machine>;
	place(session: Session): Promise<Place>;
}
export const Machines = service<MachinesService>("machines");
export interface ImagesService {
	/** Fits a picture into what models take. */ fit(bytes: Uint8Array): Promise<{ mime: string; data: string }>;
	type(bytes: Uint8Array): string | null;
}
export const Images = service<ImagesService>("images");
export interface TerminalsService {
	open(session: Session, size: { cols: number; rows: number }): Promise<string>;
	list(session: string): MaybePromise<{ id: string; title: string }[]>;
	write(id: string, text: string): MaybePromise<void>;
	resize(id: string, cols: number, rows: number): MaybePromise<void>;
	close(id: string): MaybePromise<void>;
	scrollback(id: string): Promise<Uint8Array>;
}
export const Terminals = service<TerminalsService>("terminals", { main: true });
export interface PromptService {
	build(session: Session, tools: ToolDef[]): Promise<string>;
	expand(session: Session, text: string): Promise<string>;
}
export const Prompt = service<PromptService>("prompt");

/** Handlers get `(value, context)` and may change `value` in place or answer a new one. */
export interface Events {
	/** A message the person sent. Set `handled` to keep it from the agent. */
	input: { text: string; handled?: boolean };
	system_prompt: { text: string };
	/** The messages of one request. What is stored does not change. */
	context: { messages: Message[] };
	/** The request's body as the provider gets it. */
	before_request: any;
	/** Set `block` to a reason to refuse a call, or change `input`. */
	tool_call: { id: string; tool: string; input: any; block?: string };
	tool_result: { id: string; tool: string; input: any; result: ToolOutput };
	/** The agent has answered. Set `continue` to a message to send it back to work. */
	agent_end: { text: string; continue?: string };
	entry: Entry;
	idle: Record<string, never>;
}

export interface PluginRow {
	name: string;
	title: string;
	description: string;
	icon?: string;
	path: string;
	layer: "builtin" | "personal" | "project";
	enabled: boolean;
	requires: string[];
	page?: string;
	error?: string /** What the type checker said of it. It runs all the same. */;
	types?: string;
	source?: string;
	readme: boolean;
}

/** What a plugin's `index.ts` default export gets. */
export interface Host {
	name: string;
	folder: string;
	/** Adds to a registry, or replaces what has this id there. */
	contribute<T>(to: Registry<T>, id: string, value: T, options?: { order?: number }): void;
	/** Everything contributed, best first per id, in order. */
	all<T>(of: Registry<T>): { id: string; value: T; plugin: string }[];
	get<T>(of: Registry<T>, id: string): T | undefined;
	provide<T>(as: Service<T>, value: T): void;
	/** The service as it is now: ask each time, it may be replaced. One of the main process answers promises elsewhere. */
	use<T>(service: Service<T>): T;
	on<E extends keyof Events>(event: E, handler: (value: Events[E], session: SessionContext) => MaybePromise<void | Events[E]>): void;
	/** Passes a value through every handler. */
	hook<E extends keyof Events>(event: E, value: Events[E], session: SessionContext): Promise<Events[E]>;
	listens(event: keyof Events): boolean;

	// Shorter ways to contribute
	tool<Input = any>(tool: Tool<Input>): void;
	command(id: string, command: Command): void;
	provider(id: string, config: ProviderConfig): void;
	kind<Data>(kind: Kind<Data>): void;
	/** A skill's Markdown file, relative to the plugin. */
	skill(path: string): void;
	/** Serves `host.call(name)` for the page and other plugins. A name without a dot gets the plugin's before it. */
	method(name: string, method: Method): void;

	/** Where this copy of the plugin runs: every plugin is loaded in the main process and in each session's. */
	process: "main" | "session";
	/** Calls a method in the main process, where the window's calls arrive too. */
	call<T = any>(method: string, params?: any): Promise<T>;
	/** Calls a method in a session's own process, which starts if it does not run. */
	inSession<T = any>(session: string, method: string, params?: any): Promise<T>;
	/** Asks a session's agent to stop. Ends its process when it does not hear. */
	stopSession(session: string): Promise<void>;
	/** Calls a method in the main process and in every session's that runs. */
	everywhere(method: string, params?: any): Promise<void>;
	/** Keeps a session's process from resting while something still has to happen. Answers how to let go. */
	hold(): () => void;
	/** Every event on its way to the window, in the main process. */
	onEvent(handler: (event: { type: string; [key: string]: any }) => void): void;
	/** Tells the page something. */
	emit(event: { type: string; [key: string]: any }): void;
	notify(text: string, level?: "info" | "error"): void;
	/** Asks the person. Null when they close the question. */
	confirm(title: string, text?: string): Promise<boolean>;
	select(title: string, options: string[]): Promise<string | null>;
	input(title: string, placeholder?: string): Promise<string | null>;

	store: Store;
	/** Kept for this plugin alone. */
	storage: { get<T = any>(key: string): T | null; set(key: string, value: any): void };
	paths: Paths;
	setting<T = any>(key: string): T | null;
	/** Runs when the plugin is reloaded or turned off, and when the app closes. */
	onUnload(handler: () => MaybePromise<void>): void;
}
export interface Paths {
	config: string;
	data: string;
	builtin: string;
	docs: string;
	home: string;
}

/** The app's data. */
export interface Store {
	spaces(): Space[];
	putSpace(space: Space): void;
	deleteSpace(id: string): void;
	sessions(archived?: boolean): Session[];
	session(id: string): Session;
	insertSession(session: Partial<Session> & { spaceId: string }): Session;
	updateSession(id: string, change: Partial<Session> | ((session: Session) => void)): Session;
	deleteSession(id: string): void;
	append(session: string, data: EntryData): Entry;
	/** The branch in use, oldest first: all of it, or the last `limit` entries, those `before` one. */
	branch(session: string, part?: { before?: string; limit?: number }): Entry[];
	rewind(session: string, entry: string | null): void;
	search(
		text: string,
		options?: { session?: string; limit?: number },
	): { sessionId: string; entryId: string; title: string; snippet: string; text: string; createdAt: number }[];
	things(where: { place?: string; kind?: string }): Thing[];
	thing(id: string): Thing;
	makeThing(thing: { kind: string; place: string; title: string; data: any; author: string }): Thing;
	/** Refused when `version` is not the newest. */
	writeThing(id: string, change: { data?: any; title?: string; disabled?: boolean; version?: number; author: string }): Thing;
	deleteThing(id: string): void;
	thingVersions(id: string): { version: number; author: string; createdAt: number; data: any }[];
	/** The things that count in a session: its own, its space's, Global's. Nearest first. */
	inEffect(kind: string, session: Session): Thing[];
	get(scope: string, key: string): any | null;
	set(scope: string, key: string, value: any | null): void;
	backup(path: string): Promise<void>;
	/** Refuses a file that is no whole backup of this app. */
	checkBackup(path: string): void;
	/** For a plugin's own tables: name them after it. */
	sql: import("bun:sqlite").Database;
}

export {
	about,
	app,
	bash,
	contextOf,
	cutLines,
	decode,
	definePlugin,
	environment,
	errorText,
	failed,
	findProgram,
	newId,
	noUsage,
	quote,
	run,
	shellPath,
	socketFolder,
	tail,
	textOf,
	windows,
} from "./util.ts";
