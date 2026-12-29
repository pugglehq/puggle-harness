/** The puggle, the young of a platypus: a head, a bill that rises between the eyes, and a line of the ground between them. scripts/icon.ts draws the app's icon with it. */
export const puggle = (ink: string, ground: string) => `<circle cx="512" cy="512" r="256" fill="${ink}"/>
<path d="M512 500C600 500 610 562 680 578C762 598 832 622 832 694C832 764 698 796 512 796S192 764 192 694C192 622 262 598 344 578C414 562 424 500 512 500Z" fill="${ink}" stroke="${ground}" stroke-width="68" paint-order="stroke"/>
<g fill="${ground}"><circle cx="380" cy="450" r="33"/><circle cx="644" cy="450" r="33"/><circle cx="476" cy="640" r="15"/><circle cx="548" cy="640" r="15"/></g>`;

/** In the color of the text, on a card. */
export const Mascot = ({ size = 64 }: { size?: number }) => (
	<svg
		className="mascot"
		width={size}
		height={size * 0.84}
		viewBox="187 253 650 546"
		aria-hidden="true"
		// biome-ignore lint/security/noDangerouslySetInnerHtml: the app's own drawing, no outside text in it
		dangerouslySetInnerHTML={{ __html: puggle("currentColor", "var(--card)") }}
	/>
);
