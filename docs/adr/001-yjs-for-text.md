# ADR 001 · Use Yjs for shared rich text

**Status:** Accepted.

Two people must be able to edit the same paragraph. Each person's keystrokes should appear immediately in their own editor while the other person's updates are in transit.

Use Yjs and Tiptap's Collaboration extension. Yjs encodes document changes as binary updates. These updates can be applied repeatedly and in different orders, with clients converging after they receive the same updates. The room implementation decides how connections reach the right document and how updates are relayed. [Yjs document updates](https://docs.yjs.dev/api/document-updates) · [Tiptap Collaboration](https://tiptap.dev/docs/editor/extensions/functionality/collaboration)

Operational transformation is another way to preserve concurrent edits. It transforms operations against concurrent operations and depends on a correct transformation model for editor actions. An existing Yjs integration gives this project rich-text merging and a state-vector sync protocol while leaving room routing, permission checks, and save acknowledgments as application design work.

The application still owns the meaning of **Saved**, who may submit an update, and how a rejected local change is handled. Verify convergence by editing in two browsers and opening a new session with the current room content. Verify persistence by reopening the saved state after a runtime restart.
