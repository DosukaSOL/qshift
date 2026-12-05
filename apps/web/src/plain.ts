/**
 * Plain-language answer for a scan report. Pure: report in, short sentences out.
 * This is the first thing a visitor sees; the technical report stays available
 * underneath for developers.
 *
 * Wording rules: answer the question people actually ask, never say "quantum-safe",
 * never suggest moving funds, and say "we couldn't tell" when that is the truth.
 */
import type { Finding, ScanReport } from "@qshift/schemas";

/** ok = green check · look = amber, worth reviewing · danger = red, a real risk · wait = not yet · unknown = could not tell */
export type Tone = "ok" | "wait" | "look" | "danger" | "unknown";

export interface Answer {
  question: string;
  answer: string;
  tone: Tone;
  detail: string;
}

export interface Note {
  tone: Tone;
  title: string;
  detail: string;
  /** Finding this note was derived from, so the page can link to the evidence. */
  findingId: string | null;
}

export interface PlainSummary {
  /** One or two words for what was scanned: "Wallet", "Token", "Program"… */
  kind: string;
  headline: string;
  tone: Tone;
  lead: string;
  answers: Answer[];
  /** Things worth a look, most important first. */
  notes: Note[];
  /** Reassuring facts, shown collapsed. */
  good: Note[];
  nextSteps: string[];
  incomplete: boolean;
}

const NOT_YET = "Solana’s quantum-proof upgrade for wallets isn’t switched on yet. It is planned for early 2027. Until then nobody can migrate, and nobody needs to.";
const NO_ACTION = "Nothing. Keep your seed phrase private and offline, and ignore anyone urging you to move funds “before quantum”.";

function has(report: ScanReport, ruleId: string): Finding | undefined {
  return report.findings.find((f) => f.ruleId === ruleId);
}
function all(report: ScanReport, ruleId: string): Finding[] {
  return report.findings.filter((f) => f.ruleId === ruleId);
}
const note = (tone: Tone, title: string, detail: string, f?: Finding): Note => ({ tone, title, detail, findingId: f?.id ?? null });

/** Plain wording for admin findings that deserve a mention. */
function notesFor(report: ScanReport): { notes: Note[]; good: Note[] } {
  const notes: Note[] = [];
  const good: Note[] = [];
  for (const f of report.findings) {
    switch (f.ruleId) {
      case "QS-T22-001":
        notes.push(note("danger", "Someone can move or burn holders’ tokens", "This token has a “permanent delegate”: one address that can take tokens out of any holder’s account without asking. Holders cannot remove it.", f));
        break;
      case "QS-TOK-001":
        notes.push(note("look", "More of this token can be created", "The creator kept the power to mint new supply at any time.", f));
        break;
      case "QS-TOK-002":
        good.push(note("ok", "Supply is fixed", "Nobody can create more of this token.", f));
        break;
      case "QS-TOK-003":
        notes.push(note("look", "Holders’ accounts can be frozen", "One address can freeze any holder’s balance of this token. Some regulated tokens need this.", f));
        break;
      case "QS-TOK-004":
        good.push(note("ok", "Accounts can’t be frozen", "Nobody can freeze a holder’s balance of this token.", f));
        break;
      case "QS-T22-002":
        notes.push(note("look", "Every transfer runs extra code", "Transfers of this token call another program, which can block them. If that program can be changed, so can this behaviour.", f));
        break;
      case "QS-T22-003":
        notes.push(note("look", "Transfers are charged a fee", "A fee is withheld on every transfer. Check it before trading.", f));
        break;
      case "QS-T22-005":
        notes.push(note("look", "New holders start frozen", "You cannot move this token until its issuer unfreezes your account.", f));
        break;
      case "QS-T22-006":
        notes.push(note("look", /pause/i.test(f.title) ? "This token can be paused" : "An extra admin setting exists", /pause/i.test(f.title) ? "One address can halt all transfers of this token." : f.title + ".", f));
        break;
      case "QS-T22-900":
        notes.push(note("unknown", "Part of this token couldn’t be read", "It uses a feature QSHIFT doesn’t understand yet, so there may be powers not listed here.", f));
        break;
      case "QS-ACC-001":
        notes.push(note("look", "An app can still spend from this wallet", "You once approved another address to move tokens from one of your balances, and that approval is still active. If you don’t recognise it, revoke it in your wallet app.", f));
        break;
      case "QS-ACC-003":
        notes.push(note("look", "One balance is frozen", "The token’s issuer has frozen it; it can’t be moved until they unfreeze it.", f));
        break;
      case "QS-PRG-001":
        notes.push(note("look", "This program’s code can be changed", "Whoever holds its upgrade key can replace what it does.", f));
        break;
      case "QS-PRG-002":
      case "QS-PRG-003":
        good.push(note("ok", "This program’s code can’t be changed", "Nobody holds a key that can replace it. That is not the same as the code being audited.", f));
        break;
      case "QS-PRG-900":
        notes.push(note("unknown", "Couldn’t tell whether the code can be changed", "QSHIFT could not read how this program is deployed.", f));
        break;
      case "QS-MPX-001":
        if (/can be changed/.test(f.title)) notes.push(note("look", "Its name and picture can be changed", "A token’s name is a label, not proof of who made it. Always check the address.", f));
        break;
      default:
        break;
    }
  }
  const rank: Record<Tone, number> = { danger: 0, look: 1, unknown: 2, wait: 3, ok: 4 };
  notes.sort((a, b) => rank[a.tone] - rank[b.tone]);
  return { notes, good };
}

const yes = (question: string, detail: string): Answer => ({ question, answer: "Yes", tone: "look", detail });
const no = (question: string, detail: string): Answer => ({ question, answer: "No", tone: "ok", detail });

/**
 * @param registryLive true only when the cluster's recovery-key registry is activated
 *   and verified. It is false on every cluster today.
 */
export function plainSummary(report: ScanReport, registryLive: boolean): PlainSummary {
  const { notes, good } = notesFor(report);
  const incomplete = !report.coverage.complete;
  const doNothing: Answer = { question: "Do I need to do anything?", answer: "No", tone: "ok", detail: "Nothing here calls for action. Do not move funds because of this page." };
  const kind = report.targetKind;

  if (kind === "not-retrieved") {
    return { kind: "Address", headline: "We couldn’t read this address", tone: "unknown", lead: "The data source didn’t answer, so there is nothing to report yet. Nothing is wrong with the address itself. Try again in a moment.", answers: [], notes: [], good: [], nextSteps: ["Try again in a minute."], incomplete: true };
  }

  if (kind === "wallet" || kind === "missing" || kind === "off-curve-system") {
    const things = notes.length;
    const isProgramOwned = kind === "off-curve-system";
    const migrate: Answer = registryLive
      ? { question: "Do I need to migrate now?", answer: "You can", tone: "wait", detail: "Solana’s recovery-key registration is live. Steps appear under Advanced." }
      : { question: "Do I need to migrate now?", answer: "No", tone: "ok", detail: NOT_YET };
    const protectedNow: Answer = { question: "Is it quantum-proof today?", answer: "Not yet", tone: "wait", detail: "No Solana wallet is. This one uses today’s standard signatures, like everyone’s, and no computer exists that can break them." };
    const wrong: Answer = things
      ? { question: "Is anything wrong right now?", answer: things === 1 ? "1 thing to review" : `${things} things to review`, tone: "look", detail: "Nothing urgent. See “Worth a look” below." }
      : { question: "Is anything wrong right now?", answer: "No", tone: "ok", detail: "We found nothing that needs attention." };
    const todo: Answer = { question: "What should I do?", answer: things ? "Review, then relax" : "Nothing for now", tone: "ok", detail: things ? "Look at the item below. Apart from that: " + NO_ACTION.charAt(0).toLowerCase() + NO_ACTION.slice(1) : NO_ACTION };
    return {
      kind: kind === "missing" ? "Unused address" : isProgramOwned ? "Program-controlled wallet" : "Wallet",
      headline: kind === "missing" ? "Nothing here yet, and nothing to do" : things ? `Nothing urgent. ${things === 1 ? "One thing is" : `${things} things are`} worth a look` : "Nothing to do today",
      tone: things ? "look" : "ok",
      lead:
        kind === "missing"
          ? "No account exists at this address on this network. That is normal for a wallet that has never received anything."
          : isProgramOwned
            ? "This address is controlled by a program (often a multisig), not by a single seed phrase. Its safety depends on the people behind that program."
            : "This wallet works like every other Solana wallet today. You don’t need to migrate or move anything.",
      answers: [migrate, protectedNow, wrong, todo],
      notes,
      good,
      nextSteps: ["Keep your seed phrase private and offline.", "Don’t move funds because someone says “quantum”.", "Check back when Solana’s upgrade launches — the steps will be shown here."],
      incomplete,
    };
  }

  if (kind === "mint") {
    const mintable = has(report, "QS-TOK-001");
    const freezable = has(report, "QS-TOK-003");
    const delegate = has(report, "QS-T22-001");
    const powers = notes.filter((n) => n.tone === "look" || n.tone === "danger").length;
    return {
      kind: "Token",
      headline: delegate ? "Heads-up: someone can move or burn holders’ tokens" : powers ? `This token has ${powers} admin power${powers === 1 ? "" : "s"} worth knowing` : "No special admin powers found",
      tone: delegate ? "danger" : powers ? "look" : "ok",
      lead: delegate ? "One address can take tokens out of any holder’s account without asking. Know this before you hold it. Other powers are listed below." : powers ? "These are powers the token’s creators kept. They are common, and not a sign of wrongdoing, but you should know they exist." : "Nobody appears to hold special control over this token.",
      answers: [
        mintable ? yes("Can more be created?", "The creator can mint new supply.") : no("Can more be created?", "Supply is fixed."),
        freezable ? yes("Can balances be frozen?", "One address can freeze holders’ accounts.") : no("Can balances be frozen?", "Nobody can freeze holders."),
        delegate ? { question: "Can someone take holders’ tokens?", answer: "Yes", tone: "danger" as Tone, detail: "A permanent delegate can move or burn them." } : no("Can someone take holders’ tokens?", "No address has that power."),
        { question: "Do I need to migrate?", answer: "No", tone: "ok", detail: "Tokens don’t migrate. Wallets will, later, when Solana’s upgrade is live." },
      ],
      notes,
      good,
      nextSteps: ["Always check a token by its address, not its name.", "Nothing here calls for action."],
      incomplete,
    };
  }

  if (kind === "program" || (kind === "unknown" && has(report, "QS-PRG-900"))) {
    const upgradable = has(report, "QS-PRG-001");
    const fixed = has(report, "QS-PRG-002") ?? has(report, "QS-PRG-003");
    return {
      kind: "Program",
      headline: upgradable ? "This program’s code can be changed" : fixed ? "This program’s code can’t be changed" : "Couldn’t tell whether this program can be changed",
      tone: upgradable ? "look" : fixed ? "ok" : "unknown",
      lead: upgradable ? "Someone holds a key that can replace what this program does. That is common for programs still in development." : fixed ? "Nobody holds a key that can replace it." : "QSHIFT doesn’t understand how this program is deployed yet.",
      answers: [
        upgradable ? yes("Can its code be changed?", "By whoever holds the upgrade key.") : fixed ? no("Can its code be changed?", "No upgrade key exists.") : { question: "Can its code be changed?", answer: "Unknown", tone: "unknown", detail: "We couldn’t read this." },
        doNothing,
      ],
      notes,
      good,
      nextSteps: ["Nothing here calls for action."],
      incomplete,
    };
  }

  if (kind === "token-account") {
    const spend = all(report, "QS-ACC-001").length > 0;
    return {
      kind: "Token balance",
      headline: spend ? "An app can still spend from this balance" : "Nothing to do today",
      tone: spend ? "look" : "ok",
      lead: "This address holds one wallet’s balance of a single token. Scan the wallet itself to see everything it holds.",
      answers: [spend ? yes("Can another address spend from it?", "An approval you gave earlier is still active.") : no("Can another address spend from it?", "No approval is active."), doNothing],
      notes,
      good,
      nextSteps: ["Nothing here calls for action."],
      incomplete,
    };
  }

  const names: Record<string, string> = { "token-multisig": "Shared key (multisig)", stake: "Stake account", "metaplex-metadata": "Token details", "program-data": "Program data", "program-buffer": "Program upload" };
  const known = names[kind];
  return {
    kind: known ?? "Account",
    headline: known ? "Nothing to do today" : "QSHIFT doesn’t understand this kind of account yet",
    tone: known ? "ok" : "unknown",
    lead: known ? "This is a supporting account, not a wallet or token. There is nothing for you to do with it." : "It belongs to a program QSHIFT can’t read, so we can’t say who controls it. That is a limit of QSHIFT, not a warning about the account.",
    answers: [doNothing],
    notes,
    good,
    nextSteps: ["Nothing here calls for action."],
    incomplete,
  };
}
