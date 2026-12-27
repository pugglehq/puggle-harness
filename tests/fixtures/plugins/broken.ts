import { definePlugin } from "puggle";

export default definePlugin((host) => {
	host.tool({ name: "half", description: "", parameters: {}, run: () => "" });
	throw new Error("I am broken");
});
