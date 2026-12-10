/**
 * Contract tests for `tools.approvalKeys: strict` on the approval prompt
 * ([#21419](https://github.com/can1357/oh-my-pi/issues/21419)).
 *
 * Strict mode must not answer the prompt to Enter or the arrow keys: with no
 * draft, Enter must not approve and the arrows must not move the selection,
 * so the keys fall through to the composer. The approve keys, Escape, clicks
 * and sending a draft still work exactly as in default mode. The corpus
 * snapshot suite (`approval-dialog.test.tsx`) covers the painted rows of the
 * default mode; this file covers the key-handling contract directly, because
 * a snapshot cannot show that a key did nothing.
 */
/** @jsxImportSource @oh-my-pi/pi-tui */
import { describe, expect, test } from "bun:test";
import { createRoot, type JSXNode, resolveChildren, type Signal, signal, type UiNode } from "@oh-my-pi/pi-tui";
import { bubbleEvent, bubbleKey, keypathOf, pathTo } from "@oh-my-pi/pi-tui/dispatch";
import { decodeKey } from "@oh-my-pi/pi-tui/driver/input/keys";
import { paintNode, staticEnvironment } from "@oh-my-pi/pi-tui/term/paint";
import { widgetFor, widgetState } from "@oh-my-pi/pi-tui/term/widgets";
import { describeTree } from "@oh-my-pi/pi-tui/testing/corpus";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
import {
	ApprovalDialog,
	type ApprovalChoice,
	type ApprovalDialogOptions,
} from "../../../../src/ui/overlays/panels/approval-dialog";

/** A node as the native backend describes it. */
interface NativeNode {
	readonly k: string;
	readonly key?: string;
	readonly p?: Readonly<Record<string, unknown>>;
	readonly c?: readonly NativeNode[];
}

const findNode = (node: NativeNode, key: string): NativeNode | undefined => {
	if (node.key === key) return node;
	for (const child of node.c ?? []) {
		const hit = findNode(child, key);
		if (hit) return hit;
	}
	return undefined;
};

interface Mounted {
	readonly press: (raw: string) => void;
	readonly arm: () => void;
	readonly approvals: readonly ApprovalChoice[];
	readonly denies: () => number;
	readonly selectedChoice: () => string | undefined;
	readonly paintedRows: () => readonly string[];
	readonly dispose: () => void;
}

function mount(options: ApprovalDialogOptions): Mounted {
	let now = 1_700_000_000_000;
	const approvals: ApprovalChoice[] = [];
	let denies = 0;
	let disposeRoot: () => void = () => {};
	let nodes: () => readonly UiNode[] = () => [];
	const view: JSXNode = (
		<ApprovalDialog
			prompt="Allow tool: bash
Command: ls"
			options={{ ...options, now: () => now, session: { label: "Approve for session" } }}
			onApprove={choice => void approvals.push(choice)}
			onDeny={() => void denies++}
		/>
	);
	createRoot(dispose => {
		disposeRoot = dispose;
		nodes = resolveChildren(view);
	});
	const root = (): UiNode => {
		const resolved = nodes();
		if (resolved.length !== 1) throw new Error(`the dialog must be one node, got ${resolved.length}`);
		return resolved[0]!;
	};
	const press = (raw: string): void => {
		const key = decodeKey(raw, { kitty: false, backspaceIsCtrl: false });
		if (!key) throw new Error(`undecodable key ${JSON.stringify(raw)}`);
		const path = pathTo([root()], root());
		if (bubbleKey(path, key)) return;
		widgetFor(root())?.key?.(root(), key, {
			emit: event => void bubbleEvent(path, event),
			state: <T,>(name: string, init: () => T): Signal<T> => {
				const map = widgetState(root());
				let value = map.get(name) as Signal<T> | undefined;
				if (!value) {
					value = signal(init());
					map.set(name, value as Signal<unknown>);
				}
				return value;
			},
			keypath: keypathOf(path),
			focus: () => {},
			pageRows: 40,
		});
	};
	const env = staticEnvironment(currentTheme());
	return {
		press,
		arm: () => void (now += 560),
		approvals,
		denies: () => denies,
		selectedChoice: () => {
			const tree = describeTree(root(), env) as NativeNode;
			const choices = findNode(tree, "choices");
			return choices?.p?.["selected"] as string | undefined;
		},
		paintedRows: () => paintNode(env, root(), 80, undefined).rows,
		dispose: () => disposeRoot(),
	};
}

describe("approval dialog strict keys", () => {
	test("default mode: Enter approves the highlighted choice", () => {
		const d = mount({});
		try {
			d.arm();
			d.press("\r");
			expect(d.approvals).toEqual([{ kind: "once" }]);
			expect(d.denies()).toBe(0);
		} finally {
			d.dispose();
		}
	});

	test("default mode: down then Enter approves the session choice", () => {
		const d = mount({});
		try {
			d.arm();
			d.press("\x1b[B");
			expect(d.selectedChoice()).toBe("session");
			d.press("\r");
			expect(d.approvals).toEqual([{ kind: "session" }]);
		} finally {
			d.dispose();
		}
	});

	test("strict mode: Enter does not approve and does not deny", () => {
		const d = mount({ strictKeys: true });
		try {
			d.arm();
			d.press("\r");
			expect(d.approvals).toEqual([]);
			expect(d.denies()).toBe(0);
			// The prompt is still open: the approve key answers it afterwards.
			d.press("\x1b[13;5u");
			expect(d.approvals).toEqual([{ kind: "once" }]);
		} finally {
			d.dispose();
		}
	});

	test("strict mode: arrow keys do not move the selection", () => {
		const d = mount({ strictKeys: true });
		try {
			d.arm();
			expect(d.selectedChoice()).toBe("once");
			d.press("\x1b[B");
			expect(d.selectedChoice()).toBe("once");
			d.press("\x1b[B");
			expect(d.selectedChoice()).toBe("once");
			d.press("\x1b[A");
			expect(d.selectedChoice()).toBe("once");
			expect(d.approvals).toEqual([]);
			expect(d.denies()).toBe(0);
		} finally {
			d.dispose();
		}
	});

	test("strict mode: the approve keys still approve, Escape still denies", () => {
		const approve = mount({ strictKeys: true });
		try {
			approve.arm();
			approve.press("\x1b[13;5u");
			expect(approve.approvals).toEqual([{ kind: "once" }]);
		} finally {
			approve.dispose();
		}
		const deny = mount({ strictKeys: true });
		try {
			deny.arm();
			deny.press("\x1b");
			expect(deny.denies()).toBe(1);
			expect(deny.approvals).toEqual([]);
		} finally {
			deny.dispose();
		}
	});

	test("strict mode: Enter with a draft goes to the draft, not the prompt", () => {
		const seen: string[] = [];
		const d = mount({
			strictKeys: true,
			draft: {
				hasDraft: () => true,
				handleInput: key => void seen.push(key.id),
				handlePaste: () => {},
			},
		});
		try {
			d.arm();
			d.press("\r");
			expect(seen).toEqual(["enter"]);
			expect(d.approvals).toEqual([]);
			expect(d.denies()).toBe(0);
		} finally {
			d.dispose();
		}
	});

	test("strict mode: the hints do not advertise Enter or the arrows", () => {
		const strict = mount({ strictKeys: true });
		try {
			const strictRows = strict.paintedRows().join("\n");
			expect(strictRows).not.toContain("⏎ select");
			expect(strictRows).not.toContain("↑/↓ choose");
			expect(strictRows).toContain("approve");
			expect(strictRows).toContain("deny");
		} finally {
			strict.dispose();
		}
		const def = mount({});
		try {
			const defaultRows = def.paintedRows().join("\n");
			expect(defaultRows).toContain("⏎ select");
			expect(defaultRows).toContain("↑/↓ choose");
		} finally {
			def.dispose();
		}
	});
});
