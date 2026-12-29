import { definePage } from "puggle/page";

/** Choose it in Settings › Appearance. The variables are at the top of page/styles.css. */
export default definePage((page) =>
	page.theme({
		id: "midnight",
		name: "Midnight",
		dark: true,
		vars: {
			"--chrome": "#0d1220",
			"--card": "#0f1424",
			"--card-dim": "#0e1322",
			"--raised": "#182036",
			"--accent-solid": "#8fb4ff",
			"--ink": "#e6ebfa",
		},
	}),
);
