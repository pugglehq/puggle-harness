/** Leaves the text a terminal's output shows. */
export const stripAnsi = (text: string) =>
	text.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[PX^_][\s\S]*?\x1b\\|\x1b[ -/]*[0-~]|[\r\x07]/g, "");
