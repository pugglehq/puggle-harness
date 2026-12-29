import { join } from "node:path";
import { decode, definePlugin, Machines, MachineTypes, type Machine } from "puggle";
import { local } from "./local.ts";
import { forward, ssh } from "./ssh.ts";

export default definePlugin((host) => {
	const open = new Map<string, Promise<Machine>>();
	host.contribute(MachineTypes, "local", { title: "This computer", open: local });
	const helpers = { folder: join(host.folder, "helper"), wanted: () => host.setting("sshHelper") !== false };
	host.contribute(MachineTypes, "ssh", {
		title: "SSH",
		open(box) {
			const machine = ssh(box, helpers);
			host.onUnload(machine.close);
			return machine;
		},
		async check(box) {
			const machine = ssh(box, helpers);
			try {
				const [home, system] = decode(await machine.run("/", "cd && pwd && uname -sm")).split("\n");
				return { home, system, how: await machine.how() };
			} finally {
				machine.close();
			}
		},
	});
	/** `ssh:box` is the type `ssh` and the name `box`. */
	const typeOf = (id: string) => {
		const [type, ...rest] = id.split(":");
		const found = host.get(MachineTypes, type);
		if (!found) throw new Error(`no kind of machine ${type}`);
		return { found, rest: rest.join(":") };
	};
	host.provide(Machines, {
		async get(id) {
			const name = id ?? "local";
			const { found, rest } = typeOf(name);
			if (!open.has(name))
				open.set(
					name,
					Promise.resolve(found.open(rest)).catch((error) => (open.delete(name), Promise.reject(error))),
				);
			return open.get(name)!;
		},
		async place(s) {
			const machine = await host.use(Machines).get(s.machine);
			return { machine, folder: s.folder, path: (path) => machine.path(s.folder, path) };
		},
	});
	host.method("machine.types", () =>
		host
			.all(MachineTypes)
			.filter((t) => t.id !== "local")
			.map(({ id, value }) => ({ id, title: value.title })),
	);
	host.method("machine.check", async ({ machine }) => {
		const { found, rest } = typeOf(String(machine));
		if (!found.check) throw new Error(`${machine} cannot be checked`);
		return found.check(rest);
	});

	const forwards = new Map<string, { host: string; port: number; url: string; close(): void }>();
	host.method("forward.open", async ({ host: box, port }) => {
		const f = await forward(box, Number(port));
		forwards.set(f.id, { host: box, port, ...f });
		return { id: f.id, url: f.url };
	});
	host.method("forward.list", () => [...forwards].map(([id, f]) => ({ id, host: f.host, port: f.port, url: f.url })));
	host.method("forward.close", ({ id }) => {
		forwards.get(id)?.close();
		forwards.delete(id);
	});
	host.onUnload(() => forwards.forEach((f) => f.close()));
});
