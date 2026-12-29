/** Small parts plugins share, so theirs look at home. */
import {
	Component,
	type CSSProperties,
	type KeyboardEvent,
	type ReactNode,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons.tsx";
import { t } from "./texts.ts";
import { app } from "./store.ts";
import { errorText } from "./transport.ts";

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

export function IconButton({
	icon,
	label,
	title,
	on,
	className,
	size,
	...rest
}: { icon: string; label: string; title?: string; on?: boolean; size?: number } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
	return (
		<button
			type="button"
			className={cx("icon-button", on && "on", className)}
			title={title ?? label}
			aria-label={label}
			aria-pressed={on}
			{...rest}
		>
			<Icon name={icon} size={size} />
		</button>
	);
}
export function Button({
	primary,
	danger,
	icon,
	children,
	className,
	...rest
}: { primary?: boolean; danger?: boolean; icon?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
	return (
		<button type="button" className={cx("button", primary && "primary", danger && "danger", className)} {...rest}>
			{icon && <Icon name={icon} />}
			{children}
		</button>
	);
}
export function CopyButton({ text }: { text: string }) {
	const [done, setDone] = useState(false);
	return (
		<IconButton
			icon={done ? "check" : "copy"}
			label={t("action.copy")}
			onClick={() => {
				void navigator.clipboard.writeText(text);
				setDone(true);
				setTimeout(() => setDone(false), 1500);
			}}
		/>
	);
}
export function Choice<T extends string>({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: T;
	options: [T, string][];
	onChange(value: T): void;
}) {
	return (
		<div className="setting">
			<span>{label}</span>
			<Levels label={label} value={value} options={options} onChange={onChange} />
		</div>
	);
}
export function Levels<T extends string>({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value?: T;
	options: [T, string][];
	onChange(value: T): void;
}) {
	return (
		<div className="levels" role="radiogroup" aria-label={label}>
			{options.map(([id, text]) => (
				<button key={id} type="button" role="radio" aria-checked={value === id} onClick={() => onChange(id)}>
					{text}
				</button>
			))}
		</div>
	);
}
export const Switch = ({
	on,
	label,
	onChange,
	disabled,
}: {
	on: boolean;
	label: string;
	onChange(on: boolean): void;
	disabled?: boolean;
}) => (
	<input
		type="checkbox"
		className="switch"
		aria-label={label}
		checked={on}
		disabled={disabled}
		onChange={(e) => onChange(e.currentTarget.checked)}
	/>
);

const makers: Record<string, string> = {
	"claude-code": "burst",
	anthropic: "burst",
	"openai-codex": "knot",
	openai: "knot",
	"opencode-go": "code",
};
/** A small square for who works: its provider's sign, layers behind it for subagents, a dot for news. */
export const Tile = ({ provider = "", icon, layers, dot }: { provider?: string; icon?: string; layers?: boolean; dot?: boolean }) => (
	<span className={cx("tile", layers && "layers", dot && "dotted")}>
		<Icon name={icon ?? makers[provider] ?? "spark"} size={13} />
	</span>
);
/** A setting that is on or off, with what it means. */
export const Toggle = ({ label, text, on, onChange }: { label: string; text: string; on: boolean; onChange(on: boolean): void }) => (
	<label className="setting">
		<span className="card-text wrap">
			<span>{label}</span>
			<small>{text}</small>
		</span>
		<Switch label={label} on={on} onChange={onChange} />
	</label>
);
/** Three dots that wait. */
export const Dots = () => (
	<span className="dots" aria-hidden="true">
		<i />
		<i />
		<i />
	</span>
);

/** A layer over the window. Focus stays inside and goes back where it was. */
export function Modal({ className, label, close, children }: { className?: string; label: string; close(): void; children: ReactNode }) {
	const box = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const before = document.activeElement as HTMLElement | null;
		(box.current!.querySelector<HTMLElement>("[data-autofocus]") ?? box.current!).focus();
		return () => before?.focus?.();
	}, []);
	const key = (e: KeyboardEvent) => {
		if (e.key === "Escape") {
			e.stopPropagation();
			close();
		}
		if (e.key !== "Tab") return;
		const all = [...box.current!.querySelectorAll<HTMLElement>("button:not(:disabled), input, select, textarea, a[href]")];
		if (document.activeElement === (e.shiftKey ? all[0] : all.at(-1)) || document.activeElement === box.current) {
			e.preventDefault();
			(e.shiftKey ? all.at(-1) : all[0])?.focus();
		}
	};
	return createPortal(
		<div className="backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
			<div className={cx("modal", className)} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={box} onKeyDown={key}>
				{children}
			</div>
		</div>,
		document.body,
	);
}

export interface Anchor {
	left: number;
	right: number;
	top: number;
	bottom: number;
}
/** A button with a floating surface. */
export function Menu({
	label,
	title,
	className,
	align = "start",
	button,
	children,
}: {
	label: ReactNode;
	title?: string;
	className?: string;
	align?: "start" | "end";
	button?: RefObject<HTMLButtonElement | null>;
	children(close: () => void): ReactNode;
}) {
	const own = useRef<HTMLButtonElement>(null);
	const ref = button ?? own;
	const [anchor, setAnchor] = useState<Anchor | null>(null);
	const close = () => {
		setAnchor(null);
		ref.current?.focus();
	};
	return (
		<>
			<button
				type="button"
				ref={ref}
				className={className}
				title={title}
				aria-haspopup="dialog"
				aria-expanded={!!anchor}
				onClick={() => setAnchor(anchor ? null : ref.current!.getBoundingClientRect())}
			>
				{label}
			</button>
			{anchor && (
				<Surface anchor={anchor} align={align} close={close}>
					{children(close)}
				</Surface>
			)}
		</>
	);
}
/** Opens where there is room, and closes on Escape or a press outside. */
export function Surface({
	anchor,
	align = "start",
	close,
	children,
}: {
	anchor: Anchor;
	align?: "start" | "end";
	close(): void;
	children: ReactNode;
}) {
	const surface = useRef<HTMLDivElement>(null);
	const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
	const closing = useRef(close);
	closing.current = close;
	// biome-ignore lint/correctness/useExhaustiveDependencies: placed once as it opens; later it follows its own size, not the props
	useLayoutEffect(() => {
		const box = surface.current!;
		const place = () => {
			// Its own height, not the one an earlier place allowed.
			box.style.setProperty("--room", "100vh");
			const size = box.getBoundingClientRect();
			const [below, above] = [innerHeight - anchor.bottom - 14, anchor.top - 14];
			const down = below >= size.height || below >= above;
			const left = Math.max(8, Math.min(align === "end" ? anchor.right - size.width : anchor.left, innerWidth - size.width - 8));
			// Where there is no room for all of it, it is shorter and scrolls inside: past the window's edge only in a
			// window too small to show a few rows.
			const next: CSSProperties & { "--room": string } = {
				left,
				"--room": `${Math.max(80, down ? below : above)}px`,
				...(down ? { top: anchor.bottom + 6 } : { bottom: innerHeight - anchor.top + 6 }),
			};
			setStyle((old) => {
				const was = old as CSSProperties & { "--room"?: string };
				return was.left === next.left && was.top === next.top && was.bottom === next.bottom && was["--room"] === next["--room"]
					? old
					: next;
			});
		};
		place();
		// What it holds may come later and be taller: it is placed again, and stays inside the window. Once the frame is
		// done with, for a place inside its own answer would be a loop.
		let frame = 0;
		const grown = new ResizeObserver(() => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(place);
		});
		grown.observe(box);
		// The button moves with the window, and the surface was placed beside it.
		const resized = () => closing.current();
		addEventListener("resize", resized);
		return () => {
			removeEventListener("resize", resized);
			cancelAnimationFrame(frame);
			grown.disconnect();
		};
	}, []);
	useEffect(() => {
		const box = surface.current!;
		box.querySelector<HTMLElement>("[data-autofocus], button, input")?.focus();
		const down = (e: PointerEvent) => !box.contains(e.target as Node) && closing.current();
		const key = (e: globalThis.KeyboardEvent) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				closing.current();
			}
			if (e.key === "ArrowDown" || e.key === "ArrowUp") {
				const all = [...box.querySelectorAll<HTMLElement>("input, .menu-row")];
				e.preventDefault();
				all[(all.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
			}
		};
		// Later than the press that opened it.
		const timer = setTimeout(() => addEventListener("pointerdown", down));
		addEventListener("keydown", key, true);
		return () => {
			clearTimeout(timer);
			removeEventListener("pointerdown", down);
			removeEventListener("keydown", key, true);
		};
	}, []);
	return createPortal(
		<div className="surface" role="dialog" ref={surface} style={style}>
			{children}
		</div>,
		document.body,
	);
}
export function MenuRow({
	icon,
	on,
	danger,
	children,
	detail,
	...rest
}: { icon?: string; on?: boolean; danger?: boolean; detail?: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
	return (
		<button type="button" className={cx("menu-row", on && "on", danger && "danger")} {...rest}>
			{icon && <Icon name={icon} />}
			<span>{children}</span>
			{detail && <small>{detail}</small>}
		</button>
	);
}

const symbols: Record<string, string> = { mod: "⌘", shift: "⇧", alt: "⌥", arrowleft: "←", arrowright: "→" };
export const keyLabel = (keys: string) =>
	keys
		.split("+")
		.map((k) => (app.get().platform === "darwin" ? symbols[k] : { mod: "Ctrl+", shift: "Shift+", alt: "Alt+" }[k]) ?? k.toUpperCase())
		.join("");
/** Keeps one part's failure from taking the window with it. */
export class Boundary extends Component<{ name: string; children?: ReactNode }, { error: string }> {
	state = { error: "" };
	static getDerivedStateFromError = (error: unknown) => ({ error: errorText(error) });
	componentDidCatch(error: unknown) {
		console.error(this.props.name, error);
	}
	render() {
		if (!this.state.error) return this.props.children;
		return (
			<div className="note error broken">
				<Icon name="warn" />
				<span>{t("panel.failed", { error: `${this.props.name}: ${this.state.error}` })}</span>
				<Button onClick={() => this.setState({ error: "" })}>{t("action.retry")}</Button>
			</div>
		);
	}
}
/** What a component does once per value, not at every draw. */
export function useLoad<T>(
	load: () => Promise<T>,
	by: unknown[],
): { value: T | undefined; error: string; reload(): void; loading: boolean } {
	const [state, setState] = useState<{ value?: T; error: string; loading: boolean }>({ error: "", loading: true });
	const [turn, setTurn] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `by` are the caller's dependencies, as in useEffect
	useEffect(() => {
		let current = true;
		setState((s) => ({ ...s, loading: true }));
		load().then(
			(value) => current && setState({ value, error: "", loading: false }),
			(e) => current && setState((s) => ({ ...s, error: errorText(e), loading: false })),
		);
		return () => void (current = false);
	}, [...by, turn]);
	return { value: state.value, error: state.error, loading: state.loading, reload: () => setTurn((n) => n + 1) };
}
export const ErrorNote = ({ text }: { text: string }) =>
	text ? (
		<p className="note error">
			<Icon name="warn" />
			{text}
		</p>
	) : null;
