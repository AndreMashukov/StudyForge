# ADR 023: Unread support replies

## Status

Accepted (2026-12-07).

## Context

Help & support showed "My tickets" and "Recent help" as two stacked lists in the side column. A reply from staff or the help assistant gave no sign that anything had changed, and nothing recorded which replies a user had seen.

Two facts shaped the design:

- **Support data is written by sf-support, a separate service.** The web app only reads tickets, help questions and their messages. sf-support rewrites a ticket document without a last-message time or preview, so the ticket documents say nothing about replies. Only the message subcollections do.
- **A user cannot write their own user document**, and tickets and messages are read-only to clients.

## Decision

1. **One section, two tabs.** "My tickets" and "Recent help" are tabs of one card. Each tab title carries a badge with the number of unread replies in it. Each row with unread replies shows its own count and a bolder title.
2. **Unread means a staff or system message newer than the last time the item was seen.** The user's own messages never count. The count is of messages, not of tickets.
3. **Read marks are synced.** A new document `supportReads/{uid}` holds an ISO time per ticket and per help question, written by the owner from the Support page. A rule limits it to its own document and to the fields `baselineAt`, `tickets` and `asks`. sf-support never touches it.
4. **A baseline avoids a flood.** The first time Support is used, `baselineAt` is set to now. Replies from before that count as seen.
5. **Viewing an item marks it read**, including replies that arrive while it is open. Opening a ticket or question writes its latest message time.
6. **The web app counts from the messages.** One shared store (`supportUnreadStore`) listens to the user's tickets and help questions and, for the newest 20 tickets and 10 help questions, their messages. The Support page and the sidebar share it, so nothing is listened to twice. It starts with the first subscriber and stops with the last.
7. **The Help & support sidebar item shows the total** of both tabs, a count when the sidebar is open and a dot when it is collapsed.

## Considered Options

- **Device-only read state (localStorage).** No rule needed, but a second device or a cleared browser would show everything as unread again. Rejected.
- **sf-support writes message counts and last-reply times on the ticket.** Cheaper reads and no per-item listeners, but it needs a change and a deploy in another repository and a backfill of existing tickets. Rejected for now; it would replace the message listeners without changing the rest.
- **Count tickets with replies instead of messages.** Simpler, but the request was for the number of unread messages.

## Consequences

- Unread counts match on every device and survive clearing the browser.
- Items beyond the newest 20 tickets and 10 help questions never contribute to a badge.
- Each shown item costs one message listener while Support is enabled, including on pages other than Support (for the sidebar badge).
- Replies that arrived before this shipped are treated as seen.
- Opening an item is enough to clear it; there is no "mark as unread".
