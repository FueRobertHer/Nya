// lib/bulk-limit.ts
//
// The most transactions one change to many takes (lib/bulk-edit.ts, the
// Activity tab's selection), as the review queue's approve takes them. Here
// on its own so the page can say it without loading the server's code.

export const MAX_BULK = 500;
