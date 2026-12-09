/**
 * The issue client's shape (decided 2, 13.2): the one way the server talks to issues in Merge's own repo. Types only. Lane B writes the
 * real client (`issues.ts`), lane H the fake. Everything the server posts starts with `MERGE_WRITES` and carries `FORKLING_MARK`
 * (decided 2.4); the server acts only on comments whose `authorAssociation` is `OWNER` and that do not carry the mark (decided 2.1),
 * and only on labels set by the owner (decided 2.2).
 *
 * There is deliberately no function that adds a label: `yes`, `no`, `later`, `kept` and `dropped` are Roman's alone (decided 2.2).
 */

/** The hidden mark on everything the server posts. */
export const FORKLING_MARK = '<!-- forkling -->'
/** The visible first line of everything the server posts for Merge. */
export const MERGE_WRITES = 'Merge (an AI) writes:'

/** The labels the server opens issues with. */
export type IssueKind = 'proposal' | 'act'
/** The labels Roman answers with. Read only, never set by code. */
export type AnswerLabel = 'yes' | 'no' | 'later' | 'kept' | 'dropped'

/** GitHub's `author_association` of a comment. Only `OWNER` is acted on. */
export type AuthorAssociation = 'OWNER' | 'MEMBER' | 'COLLABORATOR' | 'CONTRIBUTOR' | 'FIRST_TIME_CONTRIBUTOR' | 'FIRST_TIMER' | 'MANNEQUIN' | 'NONE'

/** A label on an issue, with who set it and when (from the issue's label events). */
export interface IssueLabel {
  name: string
  /** The login of whoever set it. */
  by: string
  /** Whether that login is the repository owner. */
  byOwner: boolean
  /** ISO time. */
  at: string
}

export interface IssueComment {
  /** GitHub's comment id: one credit or one hint per id. */
  id: number
  authorAssociation: AuthorAssociation
  /** ISO time it was made; `updatedAt` when it was edited (an edited comment is read again, decided 6.3). */
  at: string
  updatedAt: string
  body: string
}

export interface IssueState {
  number: number
  open: boolean
  locked: boolean
  /** The issue's own text (what it was opened with), when the client read it. The queue reads its hidden marker. */
  body?: string
  labels: IssueLabel[]
  comments: IssueComment[]
}

export interface IssueClient {
  /** Opens an issue with the kind's label; the body must start with `MERGE_WRITES` and carry `FORKLING_MARK`. Returns its number. */
  openIssue(args: { kind: IssueKind; title: string; body: string }): Promise<{ number: number; url: string }>
  /** Locks it, so only collaborators can comment (decided 2.3). */
  lockIssue(number: number): Promise<void>
  /**
   * One issue: its labels, with who set each and when (from ALL its events, every page, replayed in order: `labeled` then
   * `unlabeled`), whether it is open and locked, and ALL its comments, every page. Throws for a pull request, for an answer that does
   * not fit, and when the events do not yet agree with the issue's labels: a throw means "no answer yet", never a change of state.
   */
  readIssue(number: number): Promise<IssueState>
  /**
   * Adds a comment; the body must start with `MERGE_WRITES`, carry `FORKLING_MARK` and be built by `markedBody` (no live mention, no
   * `<` or `>` outside the marks). At most 40 comments and 10 issues a local day. Returns the comment id.
   */
  comment(number: number, body: string): Promise<{ id: number }>
  /**
   * The ledger or hints issue, found by its label (decided 2.6) among open and closed issues, opened by the owner and marked. A closed one
   * is reopened and an unlocked one locked again; a second is never opened while one exists. Opened and locked once when none exists.
   */
  pinned(which: 'ledger' | 'hints'): Promise<{ number: number }>
  /**
   * The open issue of a kind, opened by the owner with a marked body, whose hidden marker (`markedBody`'s second argument) is `marker`;
   * null when there is none. The queue adopts it before opening another (the review of #542). Optional for fakes.
   */
  findByMarker?(kind: IssueKind, marker: string): Promise<{ number: number } | null>
}
