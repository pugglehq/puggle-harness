import { existsSync } from "node:fs";
import { join } from "node:path";
import { initSync, PhotonImage, resize, SamplingFilter } from "@silvia-odwyer/photon";
import { Auth, definePlugin, Images, Models } from "puggle";

const SIDE = 2000;
const BYTES = 3.5 * 1024 * 1024; // 4.7 MB in base64, under every provider's limit

export default definePlugin((host) => {
	let loaded: Promise<unknown> | undefined;
	/** Loaded at the first picture that needs it. */
	const photon = () =>
		(loaded ??= (async () => {
			const own = join(host.folder, "photon.wasm");
			initSync({
				module: await Bun.file(existsSync(own) ? own : Bun.resolveSync("@silvia-odwyer/photon/photon_rs_bg.wasm", host.folder)).bytes(),
			});
		})());
	const type = (b: Uint8Array) => {
		const head = String.fromCharCode(...b.subarray(0, 12));
		if (head.startsWith("\x89PNG")) return "image/png";
		if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
		if (head.startsWith("GIF8")) return "image/gif";
		return head.startsWith("RIFF") && head.slice(8) === "WEBP" ? "image/webp" : null;
	};
	host.provide(Images, {
		type,
		async fit(bytes) {
			const mime = type(bytes);
			if (!mime) throw new Error("not a picture");
			const plain = () => ({ mime, data: Buffer.from(bytes).toString("base64") });
			const size = sizeOf(bytes, mime);
			if (bytes.length <= BYTES && size && Math.max(...size) <= SIDE) return plain();
			await photon();
			let image: PhotonImage;
			try {
				image = PhotonImage.new_from_byteslice(bytes);
			} catch {
				if (bytes.length <= BYTES) return plain();
				throw new Error("the picture is too large and cannot be made smaller");
			}
			const [w, h] = [image.get_width(), image.get_height()];
			for (let scale = Math.min(1, SIDE / Math.max(w, h)); ; scale *= 0.7) {
				const small =
					scale === 1
						? image
						: resize(image, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), SamplingFilter.Lanczos3);
				const png = mime === "image/png" ? small.get_bytes() : null;
				const out = png && png.length <= BYTES ? png : small.get_bytes_jpeg(88);
				if (small !== image) small.free();
				if (out.length <= BYTES) {
					image.free();
					return { mime: out === png ? "image/png" : "image/jpeg", data: Buffer.from(out).toString("base64") };
				}
			}
		},
	});

	const models = () =>
		host
			.use(Models)
			.providers()
			.flatMap((p) => (p.config.imageModels ?? []).map((m) => ({ id: `${p.id}/${m}`, model: m, provider: p })));
	host.tool<{ prompt: string; path: string; model?: string; size?: string }>({
		name: "generate_image",
		get description() {
			return `Make a picture and save it as a file. Models: ${models()
				.map((m) => m.id)
				.join(", ")}.`;
		},
		parameters: {
			type: "object",
			required: ["prompt", "path"],
			properties: {
				prompt: { type: "string" },
				path: { type: "string", description: "Where to save it, such as logo.png" },
				model: { type: "string" },
				size: { type: "string", description: "Such as 1024x1024" },
			},
		},
		when: () => models().length > 0,
		async run({ prompt, path, model, size }, { place, signal }) {
			const chosen = models().find((m) => !model || m.id === model);
			if (!chosen) throw new Error(`no picture model ${model}`);
			const { token, headers } = await host.use(Auth).credential(chosen.provider.id, chosen.provider.config);
			const response = await fetch(`${chosen.provider.config.baseUrl?.replace(/\/+$/, "")}/images/generations`, {
				method: "POST",
				signal,
				headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
				body: JSON.stringify({ model: chosen.model, prompt, n: 1, ...(size && { size }) }),
			});
			const answer: any = await response.json().catch(() => ({}));
			if (!response.ok) throw new Error(`${response.status} ${answer.error?.message ?? ""}`.trim());
			const first = answer.data?.[0];
			const bytes = first?.b64_json
				? new Uint8Array(Buffer.from(first.b64_json, "base64"))
				: first?.url
					? await (await fetch(first.url, { signal })).bytes()
					: null;
			if (!bytes || !type(bytes)) throw new Error("what came back is not a picture");
			const file = place.path(path);
			await place.machine.write(file, bytes);
			return {
				content: [
					{ type: "text", text: `Saved ${file} (${bytes.length} bytes)` },
					{ type: "image", ...(await host.use(Images).fit(bytes)) },
				],
				details: { path: file },
			};
		},
	});
});

/** Width and height from a file's header. Null when it is not where it should be. */
function sizeOf(b: Uint8Array, mime: string): [number, number] | null {
	const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
	try {
		if (mime === "image/png") return [v.getUint32(16), v.getUint32(20)];
		if (mime === "image/gif") return [v.getUint16(6, true), v.getUint16(8, true)];
		if (mime === "image/jpeg") {
			for (let at = 2; at < b.length; ) {
				if (b[at] !== 0xff) return null;
				const kind = b[at + 1];
				if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return [v.getUint16(at + 7), v.getUint16(at + 5)];
				at += 2 + v.getUint16(at + 2);
			}
		}
	} catch {}
	return null;
}
