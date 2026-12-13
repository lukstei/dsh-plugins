import { withBase } from "vitepress";
// biome-ignore lint/correctness/noUnusedImports: classic JSX transform needs h in scope
import { defineComponent, h } from "vue";

function fit(event: Event) {
	const frame = event.target as HTMLIFrameElement;
	const card = frame.contentDocument?.querySelector(".card");
	if (!card) throw new Error("demo iframe has no .card element");
	// The card height follows the iframe width (aspect ratio), so track it instead of measuring once.
	new ResizeObserver(() => {
		frame.style.height = `${Math.ceil(card.getBoundingClientRect().bottom) + 8}px`;
	}).observe(card);
}

export default defineComponent({
	props: { scene: { type: String, required: true } },
	setup(props) {
		return () => (
			<div class="demo-frame">
				<iframe
					src={withBase(`/demos/${props.scene}.html?embed=1`)}
					title={`${props.scene} demo`}
					loading="lazy"
					onLoad={fit}
				/>
			</div>
		);
	},
});
