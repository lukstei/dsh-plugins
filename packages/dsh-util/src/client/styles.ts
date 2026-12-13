/**
 * The one way a plugin puts its stylesheet on the page: a `<style data-plugin>`
 * element that is removed again on dispose.
 */

/**
 * Attach `css` as this plugin's stylesheet and return its removal.
 *
 * A no-op outside the browser, so a shared client entry can be imported on the Host.
 * @param css - the plugin's stylesheet text.
 * @param pluginId - the plugin name the element is tagged with.
 * @returns a function that removes the element.
 */
export function installStyles(css: string, pluginId: string): () => void {
	if (typeof document === "undefined") return () => {};
	const styleEl = document.createElement("style");
	styleEl.setAttribute("data-plugin", pluginId);
	styleEl.textContent = css;
	document.head.appendChild(styleEl);
	return () => {
		styleEl.remove();
	};
}
