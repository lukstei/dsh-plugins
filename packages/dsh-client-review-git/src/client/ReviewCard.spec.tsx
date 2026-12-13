// @vitest-environment happy-dom
import assert from "node:assert/strict";
import css, { cssText } from "@lukstei/dsh-util/client/GitDiffPane.module.css";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReviewCard, type ReviewCardProps } from "./ReviewCard.tsx";

const mockOnCopy = vi.fn();
let mockCopiedText: string | null = null;

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	IconBranchOutlineRegular: () => <svg data-testid="branch-icon" />,
	IconCopyOutlineRegular: () => <svg data-testid="copy-icon" />,
	IconCheckOutlineRegular: () => <svg data-testid="check-icon" />,
	useClipboardCopy: (text: string) => ({
		copied: text === mockCopiedText,
		onCopy: () => {
			mockOnCopy(text);
		},
	}),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const message = "Reject outer shell evaluation";
const sha = "1234567890abcdef1234567890abcdef12345678";
const branch = "feature/auth";
const repository = "dsh-plugins";

/** Flattened body of the rule for a scoped selector, so declarations match regardless of wrapping. */
const ruleBody = (selector: string): string => {
	const match = new RegExp(`${selector}\\s*\\{([^}]+)\\}`).exec(cssText);
	if (match === null) throw new Error(`missing rule: ${selector}`);
	return match[1].replace(/\s+/g, " ");
};

describe("ReviewCard", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		mockCopiedText = null;
		mockOnCopy.mockClear();
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(() => root.unmount());
		container.remove();
	});

	async function renderCard(props: Partial<ReviewCardProps> = {}) {
		await act(async () => {
			root.render(
				<ReviewCard
					title={message}
					commitSha={sha}
					location={{ kind: "branch", name: branch }}
					{...props}
				/>,
			);
		});
	}

	it("renders commit message, short hash, location, branch icon, and all copy icons", async () => {
		await renderCard();

		assert(container.textContent?.includes(message));
		const hashCopy = container.querySelector("[data-commit-sha-copy]");
		assert(hashCopy);
		assert(hashCopy.textContent?.startsWith("1234567"));
		assert(hashCopy.textContent?.includes("·"));
		assert(container.textContent?.includes(branch));
		assert(container.querySelector('[data-testid="branch-icon"]'));
		assert.equal(
			container.querySelectorAll('[data-testid="copy-icon"]').length,
			3,
		);
	});

	it("shares one fixed cell between the hash's separator and its copy glyph", async () => {
		await renderCard();

		const hashCopy = container.querySelector("[data-commit-sha-copy]");
		assert(hashCopy);
		const slot = hashCopy.querySelector(`.${css.reviewDescriptionSlot}`);
		assert(slot);
		const dot = slot.querySelector(`.${css.reviewDescriptionDot}`);
		assert(dot);
		assert(dot.parentElement === slot);
		assert(slot.querySelector(`.${css.reviewCopyIcon}`));
		assert.equal(slot.getAttribute("aria-hidden"), "true");

		// only the hash shares its cell; the branch keeps its trailing glyph
		const branchCopy = container.querySelector("[data-branch-name-copy]");
		assert(branchCopy);
		assert.equal(
			branchCopy.querySelector(`.${css.reviewDescriptionSlot}`),
			null,
		);
		assert(branchCopy.querySelector(`.${css.reviewCopyIcon}`));
	});

	it("calls onOpen when the review card is clicked", async () => {
		const onOpen = vi.fn();
		await renderCard({ onOpen });

		const card = container.querySelector("[data-review-card]");
		assert(card);
		assert.equal(card.getAttribute("data-clickable"), "true");

		await act(async () => {
			card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});
		expect(onOpen).toHaveBeenCalledTimes(1);
	});

	it("copies the commit message and prevents onOpen when it is clicked", async () => {
		const onOpen = vi.fn();
		await renderCard({ onOpen });

		const messageCopy = container.querySelector("[data-commit-message-copy]");
		assert(messageCopy);

		await act(async () => {
			messageCopy.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});

		expect(mockOnCopy).toHaveBeenCalledExactlyOnceWith(message);
		expect(onOpen).not.toHaveBeenCalled();
	});

	it("does not copy the commit message if the user was selecting text", async () => {
		const onOpen = vi.fn();
		await renderCard({ onOpen });

		const messageCopy = container.querySelector("[data-commit-message-copy]");
		assert(messageCopy);

		const selectionSpy = vi.spyOn(window, "getSelection").mockReturnValue({
			toString: () => "Reject",
		} as unknown as Selection);

		await act(async () => {
			messageCopy.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});

		expect(mockOnCopy).not.toHaveBeenCalled();
		expect(onOpen).not.toHaveBeenCalled();
		selectionSpy.mockRestore();
	});

	it("supports keyboard navigation on the card and the commit message", async () => {
		const onOpen = vi.fn();
		await renderCard({ onOpen });

		const card = container.querySelector("[data-review-card]");
		assert(card);
		await act(async () => {
			card.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
			);
		});
		expect(onOpen).toHaveBeenCalledTimes(1);

		const messageCopy = container.querySelector("[data-commit-message-copy]");
		assert(messageCopy);
		await act(async () => {
			messageCopy.dispatchEvent(
				new KeyboardEvent("keydown", { key: " ", bubbles: true }),
			);
		});
		expect(mockOnCopy).toHaveBeenCalledExactlyOnceWith(message);
	});

	it("copies the full commit hash when the short hash is clicked", async () => {
		const onOpen = vi.fn();
		await renderCard({ onOpen });

		const hashCopy = container.querySelector("[data-commit-sha-copy]");
		assert(hashCopy);
		assert(container.textContent?.includes("1234567"));
		assert.equal(
			hashCopy.getAttribute("aria-label"),
			`Copy commit hash: ${sha}`,
		);

		await act(async () => {
			hashCopy.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});

		expect(mockOnCopy).toHaveBeenCalledExactlyOnceWith(sha);
		expect(onOpen).not.toHaveBeenCalled();
	});

	it("keeps the review closed for Enter and Space on the commit hash chip", async () => {
		const onOpen = vi.fn();
		await renderCard({ onOpen });

		const hashCopy = container.querySelector("[data-commit-sha-copy]");
		assert(hashCopy);

		for (const key of ["Enter", " "]) {
			await act(async () => {
				hashCopy.dispatchEvent(
					new KeyboardEvent("keydown", { key, bubbles: true }),
				);
			});
		}
		expect(onOpen).not.toHaveBeenCalled();

		await act(async () => {
			hashCopy.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});
		expect(mockOnCopy).toHaveBeenCalledExactlyOnceWith(sha);
		expect(onOpen).not.toHaveBeenCalled();
	});

	it("shows copied feedback on the commit hash control without adding text", async () => {
		mockCopiedText = sha;
		await renderCard();

		const hashCopy = container.querySelector("[data-commit-sha-copy]");
		assert(hashCopy);
		assert.equal(hashCopy.getAttribute("data-copied"), "true");
		assert.equal(hashCopy.getAttribute("aria-label"), "Copied commit hash");
		assert(hashCopy.querySelector('[data-testid="check-icon"]'));
		assert(!hashCopy.textContent?.includes("Copied!"));
	});

	it("renders no commit hash control when the card has no commit SHA", async () => {
		await renderCard({
			commitSha: undefined,
			location: { kind: "repository", name: repository },
		});

		assert.equal(container.querySelector("[data-commit-sha-copy]"), null);
		assert(container.textContent?.includes(repository));
	});

	it("renders the branch copy control only for a branch location", async () => {
		await renderCard({ location: { kind: "repository", name: repository } });
		assert.equal(container.querySelector("[data-branch-name-copy]"), null);

		await renderCard();
		const branchCopy = container.querySelector("[data-branch-name-copy]");
		assert(branchCopy);
		assert.equal(
			branchCopy.getAttribute("aria-label"),
			`Copy branch name: ${branch}`,
		);
		assert(branchCopy.textContent?.includes(branch));
	});

	it("copies only the branch name and prevents onOpen when it is clicked", async () => {
		const onOpen = vi.fn();
		await renderCard({ onOpen });

		const branchCopy = container.querySelector("[data-branch-name-copy]");
		assert(branchCopy);

		await act(async () => {
			branchCopy.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});

		expect(mockOnCopy).toHaveBeenCalledExactlyOnceWith(branch);
		expect(onOpen).not.toHaveBeenCalled();
	});

	it("keeps the review closed for Enter and Space on the branch chip", async () => {
		const onOpen = vi.fn();
		await renderCard({ onOpen });

		const branchCopy = container.querySelector("[data-branch-name-copy]");
		assert(branchCopy);

		for (const key of ["Enter", " "]) {
			await act(async () => {
				branchCopy.dispatchEvent(
					new KeyboardEvent("keydown", { key, bubbles: true }),
				);
			});
		}
		expect(onOpen).not.toHaveBeenCalled();

		await act(async () => {
			branchCopy.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});
		expect(mockOnCopy).toHaveBeenCalledExactlyOnceWith(branch);
		expect(onOpen).not.toHaveBeenCalled();
	});

	it("shows copied feedback on the branch copy control without adding text", async () => {
		mockCopiedText = branch;
		await renderCard();

		const branchCopy = container.querySelector("[data-branch-name-copy]");
		assert(branchCopy);
		assert.equal(branchCopy.getAttribute("data-copied"), "true");
		assert.equal(branchCopy.getAttribute("aria-label"), "Copied branch name");
		assert(branchCopy.querySelector('[data-testid="check-icon"]'));
		assert(!branchCopy.textContent?.includes("Copied!"));
	});
});

describe("copy control geometry", () => {
	it("keeps the separator and the glyph in one fixed cell inside the hash control", () => {
		const slot = ruleBody(`\\.${css.reviewDescriptionSlot}`);
		expect(slot).toContain("display: inline-grid");
		// border-box keeps the balancing padding inside the fixed width
		expect(slot).toContain("box-sizing: border-box");
		expect(slot).toContain("inline-size: 15px");
		expect(ruleBody(`\\.${css.reviewDescriptionSlot} > \\*`)).toContain(
			"grid-area: 1 / 1",
		);

		for (const state of [":hover", ":focus-visible", '[data-copied="true"]']) {
			expect(cssText).toContain(
				`.${css.reviewDescriptionHash}${state} .${css.reviewDescriptionDot}`,
			);
		}
	});
});
