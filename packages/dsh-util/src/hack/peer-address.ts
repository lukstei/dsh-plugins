/**
 * @dsh-hack H-B1-13-login-peer-address
 * @kind private-surface
 * @env host
 * @layer core
 * @detect runtime-guard
 * @gap the connection-trust request declares the socket's destruction state but not the peer address
 * @breaks if the web server stops handing its node socket to the trust provider or renames `remoteAddress`
 * @removal-trigger upstream declares the peer address on the connection-trust request
 * @proposed `ConnectionTrustRequest.peerAddress`, or a `connection.trust` helper
 *
 * Reads the transport peer a connection-trust provider needs for its loopback decision.
 * The request contract promises only that the socket exists, so this module narrows the
 * one undeclared field instead of casting at every provider. It deliberately does not
 * decide loopback policy: `undefined` means "the transport declared no peer", and the
 * caller must read that as not loopback, never as "skip authentication".
 */

/**
 * The declared peer address of a transport socket, or `undefined` when the transport
 * exposes none.
 *
 * Only a string `remoteAddress` counts as a peer. A missing socket, a missing field or
 * any other value reads as `undefined`, so an unrecognized transport degrades to "not
 * loopback" rather than to a trusted peer.
 */
export function peerAddress(socket: unknown): string | undefined {
	if (typeof socket !== "object" || socket === null) return undefined;
	const { remoteAddress } = socket as { readonly remoteAddress?: unknown };
	return typeof remoteAddress === "string" ? remoteAddress : undefined;
}
