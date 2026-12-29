import { call, definePage, onEvent, useEffect, useState, type Session } from "puggle/page";
import type { Item } from "./index.ts";

function Todo({ session }: { session: Session }) {
	const [items, setItems] = useState<Item[]>([]);
	useEffect(() => {
		void call("todo.read", session.id).then(setItems);
		return onEvent((e) => e.type === "todo" && e.session === session.id && setItems(e.items));
	}, [session.id]);
	return (
		<div className="scroll pad">
			{items.map((item, index) => (
				<label key={index} className="menu-row">
					<input type="checkbox" checked={item.done} onChange={() => call("todo.toggle", { session: session.id, index })} />
					{item.text}
				</label>
			))}
		</div>
	);
}

export default definePage((page) => page.panel({ id: "todo", title: "To do", icon: "check", component: Todo }));
