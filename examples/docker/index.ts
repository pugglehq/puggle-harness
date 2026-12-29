import { definePlugin, MachineTypes, quote, run, type Machine } from "puggle";

/** Agents in a running Docker container: a kind of machine of a plugin's own. Add `docker` and its name in Settings › Machines. */
export default definePlugin((host) => {
	const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
	const open = (name: string): Machine => {
		if (!/^[\w.-]+$/.test(name)) throw new Error(`not a container: ${name}`);
		const local = () => host.get(MachineTypes, "local")!.open("") as Machine;
		const inside = (folder: string, command: string, flags = "-i") =>
			`docker exec ${flags} -w ${quote(folder)} ${quote(name)} sh -c ${quote(command)}`;
		const home = host.paths.home;
		const machine: Machine = {
			id: `docker:${name}`,
			title: name,
			path: (folder, path) =>
				new URL(path.replaceAll("%", "%25"), `file://${folder}/`).pathname.split("/").map(decodeURIComponent).join("/"),
			// The local machine runs `docker` itself: its timeouts and stops work as they are.
			exec: (folder, command, options) => local().exec(home, inside(folder, command), options),
			run: (folder, command, input) => local().run(home, inside(folder, command), input),
			read: (path) => machine.run("/", `cat -- ${quote(path)}`),
			async write(path, bytes) {
				await machine.run("/", `mkdir -p -- "$(dirname -- ${quote(path)})" && cat > ${quote(path)}`, bytes);
			},
			list: async (path) =>
				text(await machine.run("/", `ls -1Ap -- ${quote(path)}`))
					.split("\n")
					.filter(Boolean)
					.map((l) => ({ name: l.replace(/\/$/, ""), dir: l.endsWith("/") })),
			files: async (folder) =>
				text(await machine.run(folder, "find . -type f -not -path '*/.git/*' | head -20000"))
					.split("\n")
					.filter(Boolean)
					.map((l) => l.slice(2)),
			terminal: (folder) => ({ command: ["docker", "exec", "-it", "-w", folder, name, "sh"] }),
		};
		return machine;
	};
	host.contribute(MachineTypes, "docker", {
		title: "Docker",
		open,
		check: async (name) => ({ home: "/", system: text(await run(["docker", "exec", name, "uname", "-sm"])).trim() }),
	});
});
