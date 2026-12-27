/**
 * The one reading of a `"provider/model"` route. Provider ids never contain a slash
 * and model ids may, so the split is at the first one.
 */

/**
 * Split a configured route at its first slash.
 * @param route - `"<provider>/<model>"`.
 * @returns both halves, or `undefined` when either side would be empty. Callers keep
 * their own failure mode: a thrown configuration error or a rejected model list.
 */
export function splitProviderModel(
	route: string,
): { readonly provider: string; readonly model: string } | undefined {
	const slash = route.indexOf("/");
	if (slash <= 0 || slash === route.length - 1) return undefined;
	return { provider: route.slice(0, slash), model: route.slice(slash + 1) };
}
