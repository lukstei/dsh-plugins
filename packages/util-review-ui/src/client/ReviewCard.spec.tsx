// @vitest-environment happy-dom
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReviewCard } from "./ReviewCard.tsx";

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
const branch = "feature/auth";

describe("ReviewCard", () => {
	let container: HTMLDivElement;

	beforeEach(() => {
		mockCopiedText = null;
		mockOnCopy.mockClear();
		container = document.createElement("div");
		document.body.append(container);
	});

	afterEach(() => {
		container.remove();
	});

	it("renders commit message, description, branch icon, and both copy icons", async () => {
		const root = createRoot(container);
		await act(async () => {
			root.render(
				<ReviewCard
					title={message}
					description="1234567 · feature/auth"
					branchName={branch}
				/>,
			);
		});

		assert(container.textContent?.includes(message));
		assert(container.textContent?.includes("1234567 · feature/auth"));
		assert(container.querySelector('[data-testid="branch-icon"]'));
		assert.equal(
			container.querySelectorAll('[data-testid="copy-icon"]').length,
			2,
		);
	});

	it("calls onOpen when the review card is clicked", async () => {
		const onOpen = vi.fn();
		const root = createRoot(container);
		await act(async () => {
			root.render(
				<ReviewCard
					title={message}
					description="1234567 · feature/auth"
					branchName={branch}
					onOpen={onOpen}
				/>,
			);
		});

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
		const root = createRoot(container);
		await act(async () => {
			root.render(
				<ReviewCard
					title={message}
					description="1234567 · feature/auth"
					branchName={branch}
					onOpen={onOpen}
				/>,
			);
		});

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
		const root = createRoot(container);
		await act(async () => {
			root.render(
				<ReviewCard
					title={message}
					description="1234567 · feature/auth"
					branchName={branch}
					onOpen={onOpen}
				/>,
			);
		});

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
		const root = createRoot(container);
		await act(async () => {
			root.render(
				<ReviewCard
					title={message}
					description="1234567 · feature/auth"
					branchName={branch}
					onOpen={onOpen}
				/>,
			);
		});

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

	it("renders the branch copy control only when the card has a branch name", async () => {
		const root = createRoot(container);
		await act(async () => {
			root.render(
				<ReviewCard title={message} description="1234567 · dsh-plugins" />,
			);
		});
		assert.equal(container.querySelector("[data-branch-name-copy]"), null);

		await act(async () => {
			root.render(
				<ReviewCard
					title={message}
					description="1234567 · feature/auth"
					branchName={branch}
				/>,
			);
		});
		const branchCopy = container.querySelector("[data-branch-name-copy]");
		assert(branchCopy);
		assert.equal(
			branchCopy.getAttribute("aria-label"),
			`Copy branch name: ${branch}`,
		);
	});

	it("copies only the branch name and prevents onOpen when it is clicked", async () => {
		const onOpen = vi.fn();
		const root = createRoot(container);
		await act(async () => {
			root.render(
				<ReviewCard
					title={message}
					description="1234567 · feature/auth"
					branchName={branch}
					onOpen={onOpen}
				/>,
			);
		});

		const branchCopy = container.querySelector("[data-branch-name-copy]");
		assert(branchCopy);

		await act(async () => {
			branchCopy.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});

		expect(mockOnCopy).toHaveBeenCalledExactlyOnceWith(branch);
		expect(onOpen).not.toHaveBeenCalled();
	});

	it("copies the branch name with Enter and Space without opening the review", async () => {
		const onOpen = vi.fn();
		const root = createRoot(container);
		await act(async () => {
			root.render(
				<ReviewCard
					title={message}
					description="1234567 · feature/auth"
					branchName={branch}
					onOpen={onOpen}
				/>,
			);
		});

		const branchCopy = container.querySelector("[data-branch-name-copy]");
		assert(branchCopy);

		await act(async () => {
			branchCopy.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
			);
		});
		await act(async () => {
			branchCopy.dispatchEvent(
				new KeyboardEvent("keydown", { key: " ", bubbles: true }),
			);
		});

		expect(mockOnCopy).toHaveBeenCalledTimes(2);
		expect(mockOnCopy).toHaveBeenNthCalledWith(1, branch);
		expect(mockOnCopy).toHaveBeenNthCalledWith(2, branch);
		expect(onOpen).not.toHaveBeenCalled();
	});

	it("shows copied feedback on the branch copy control", async () => {
		mockCopiedText = branch;
		const root = createRoot(container);
		await act(async () => {
			root.render(
				<ReviewCard
					title={message}
					description="1234567 · feature/auth"
					branchName={branch}
				/>,
			);
		});

		const branchCopy = container.querySelector("[data-branch-name-copy]");
		assert(branchCopy);
		assert.equal(branchCopy.getAttribute("data-copied"), "true");
		assert.equal(branchCopy.getAttribute("aria-label"), "Copied branch name");
		assert(branchCopy.querySelector('[data-testid="check-icon"]'));
		assert(branchCopy.textContent?.includes("Copied!"));
	});
});
