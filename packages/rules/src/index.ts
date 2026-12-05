/**
 * @qshift/rules — the complete, public rule set. Pure functions: a resolved graph in,
 * findings out. No network, no clock, no randomness.
 *
 * Two dimensions are kept apart on purpose:
 *  - admin-control: what a role can do to an asset today (ordinary admin risk);
 *  - cryptographic-transition: how a role is authorized, expressed with the primary
 *    labels. Classical authorization is a conditional future exposure, not evidence
 *    of present theft, and never a reason for urgent action on its own.
 *
 * A revoked authority removes an admin role. It never makes anything "PQ secure".
 */
import type {
  AccountSnapshot,
  ClusterCapability,
  DependencyEdge,
  Dimension,
  EdgeType,
  EvidenceRef,
  Finding,
  Label,
  ParsedAccount,
  Severity,
} from "@qshift/schemas";

export const RULESET_VERSION = "2026.12.0" as const;

export interface RuleNode {
  address: string;
  snapshot: AccountSnapshot | null;
  /** null when the account was not retrieved (bounds or provider failure). */
  parsed: ParsedAccount | null;
}

export interface RuleContext {
  target: string;
  nodes: ReadonlyMap<string, RuleNode>;
  edges: readonly DependencyEdge[];
  capability: ClusterCapability;
  /** Referenced addresses that were not retrieved, with the reason. */
  unfetched: readonly { address: string; reason: string }[];
  pathTo(address: string): string[];
}

export interface RuleDef {
  id: string;
  version: number;
  dimension: Dimension;
  title: string;
  summary: string;
}

export const RULES: readonly RuleDef[] = [
  { id: "QS-AUTH-000", version: 1, dimension: "cryptographic-transition", title: "Account spend authorization", summary: "A system-owned, on-curve scan target is authorized by an Ed25519 transaction signature." },
  { id: "QS-AUTH-001", version: 1, dimension: "cryptographic-transition", title: "Role held by a signature-authorized address", summary: "An authority role is held by an on-curve, system-owned (or unfunded) address and is exercised with an Ed25519 signature." },
  { id: "QS-AUTH-002", version: 1, dimension: "cryptographic-transition", title: "Role held by an SPL Token multisig", summary: "An authority role is held by an M-of-N SPL Token multisig; the label reflects its signers. Several classical signers are still classical." },
  { id: "QS-AUTH-003", version: 1, dimension: "cryptographic-transition", title: "Role held by a program-controlled address", summary: "An authority role is held by an off-curve address. No private key exists for it; the controlling program and its signers are not identifiable from the address." },
  { id: "QS-AUTH-004", version: 1, dimension: "cryptographic-transition", title: "Role holder not resolved", summary: "The holder account could not be retrieved or is of a kind QSHIFT cannot interpret as a signer." },
  { id: "QS-REG-001", version: 1, dimension: "cryptographic-transition", title: "Recovery-key registration status", summary: "Reports whether native recovery-key registration can be observed on this cluster according to the capability manifest." },
  { id: "QS-TOK-001", version: 1, dimension: "admin-control", title: "Mint authority active", summary: "The mint authority can create new supply." },
  { id: "QS-TOK-002", version: 1, dimension: "admin-control", title: "Mint authority revoked", summary: "No mint authority is set; supply cannot be increased through the token program." },
  { id: "QS-TOK-003", version: 1, dimension: "admin-control", title: "Freeze authority active", summary: "The freeze authority can freeze any holder's token account." },
  { id: "QS-TOK-004", version: 1, dimension: "admin-control", title: "No freeze authority", summary: "No freeze authority is set." },
  { id: "QS-T22-001", version: 1, dimension: "admin-control", title: "Permanent delegate", summary: "A Token-2022 permanent delegate can transfer or burn tokens from any account of this mint." },
  { id: "QS-T22-002", version: 1, dimension: "admin-control", title: "Transfer hook", summary: "Every transfer invokes an external program; that program and its upgrade authority are dependencies." },
  { id: "QS-T22-003", version: 1, dimension: "admin-control", title: "Transfer fee configuration", summary: "A transfer fee is configured, with authorities that can change it and withdraw withheld fees." },
  { id: "QS-T22-004", version: 1, dimension: "admin-control", title: "Mint close authority", summary: "An authority can close the mint when supply is zero." },
  { id: "QS-T22-005", version: 1, dimension: "admin-control", title: "Default account state frozen", summary: "New token accounts start frozen and must be thawed by the freeze authority." },
  { id: "QS-T22-006", version: 1, dimension: "admin-control", title: "Other authority-bearing extension", summary: "An extension with its own authority (interest rate, pause, scaled UI amount, confidential transfer, metadata, group)." },
  { id: "QS-T22-007", version: 1, dimension: "admin-control", title: "Non-transferable mint", summary: "Tokens of this mint cannot be transferred." },
  { id: "QS-T22-900", version: 1, dimension: "coverage", title: "Extension not decoded", summary: "A Token-2022 extension is unsupported, malformed or truncated; its effects are unknown." },
  { id: "QS-ACC-001", version: 1, dimension: "admin-control", title: "Delegated allowance", summary: "A delegate can move up to the delegated amount from a token account." },
  { id: "QS-ACC-002", version: 1, dimension: "admin-control", title: "Separate close authority", summary: "A token account's close authority differs from its owner." },
  { id: "QS-ACC-003", version: 1, dimension: "admin-control", title: "Frozen token account", summary: "The token account is frozen." },
  { id: "QS-MSIG-001", version: 1, dimension: "admin-control", title: "Token multisig configuration", summary: "M-of-N configuration of an SPL Token multisig." },
  { id: "QS-PRG-001", version: 1, dimension: "admin-control", title: "Program is upgradeable", summary: "An upgrade authority can replace the program's code." },
  { id: "QS-PRG-002", version: 1, dimension: "admin-control", title: "Program upgrade authority removed", summary: "The program data account records no upgrade authority." },
  { id: "QS-PRG-003", version: 1, dimension: "admin-control", title: "Non-upgradeable loader", summary: "The program is owned by a loader with no upgrade mechanism." },
  { id: "QS-PRG-900", version: 1, dimension: "coverage", title: "Program upgrade state unknown", summary: "The loader is unsupported or the program data account was not retrieved." },
  { id: "QS-STK-001", version: 1, dimension: "admin-control", title: "Stake authorities", summary: "Staker and withdrawer authorities of a stake account." },
  { id: "QS-STK-002", version: 1, dimension: "admin-control", title: "Stake lockup custodian", summary: "A lockup custodian is set on the stake account." },
  { id: "QS-MPX-001", version: 1, dimension: "admin-control", title: "Metaplex metadata update authority", summary: "Who can change the token's Metaplex metadata, and whether it is mutable." },
  { id: "QS-COV-001", version: 1, dimension: "coverage", title: "Dependency graph truncated", summary: "Scan bounds stopped traversal before all referenced accounts were retrieved." },
  { id: "QS-COV-003", version: 1, dimension: "coverage", title: "Account not interpreted", summary: "An account in the graph is owned by a program QSHIFT has no parser for, or is malformed." },
];

const RULE_BY_ID = new Map(RULES.map((r) => [r.id, r]));

const NO_PANIC =
  "This is a conditional future exposure: it matters only if a quantum computer able to break Ed25519 exists. It is not evidence of theft or misuse, and the Solana Foundation's 3 December 2026 post says asset owners need to take no action today.";

const ON_CURVE_LIMIT =
  "An on-curve address does not show how the key was generated, whether a seed phrase exists, who holds the key, or whether it has ever signed.";

/** Edge types that represent a role someone can exercise (as opposed to structure). */
const AUTHORITY_EDGES: ReadonlySet<EdgeType> = new Set<EdgeType>([
  "mint-authority",
  "freeze-authority",
  "token-owner",
  "delegate",
  "close-authority",
  "multisig-signer",
  "upgrade-authority",
  "buffer-authority",
  "extension-authority",
  "metadata-update-authority",
  "stake-staker",
  "stake-withdrawer",
  "stake-custodian",
]);

function evidence(ctx: RuleContext, address: string, field: string, value: string): EvidenceRef {
  const snap = ctx.nodes.get(address)?.snapshot ?? null;
  return { address, field, value, slot: snap?.slot ?? null, dataSha256: snap?.dataSha256 ?? null };
}

interface Draft {
  ruleId: string;
  subject: string;
  discriminator: string;
  severity: Severity;
  state: Label;
  title: string;
  rationale: string;
  remediation: string;
  prerequisites?: string[];
  limits?: string[];
  evidence: EvidenceRef[];
}

function finding(ctx: RuleContext, d: Draft): Finding {
  const rule = RULE_BY_ID.get(d.ruleId);
  if (!rule) throw new Error(`unknown rule ${d.ruleId}`);
  return {
    id: `${d.ruleId}:${d.subject}:${d.discriminator}`,
    ruleId: d.ruleId,
    ruleVersion: rule.version,
    dimension: rule.dimension,
    severity: d.severity,
    state: d.state,
    subject: d.subject,
    title: d.title,
    rationale: d.rationale,
    prerequisites: d.prerequisites ?? [],
    remediation: d.remediation,
    limits: d.limits ?? [],
    evidence: d.evidence,
    dependencyPath: ctx.pathTo(d.subject),
  };
}

function isSignatureAuthorized(p: ParsedAccount | null): boolean {
  return p !== null && (p.kind === "wallet" || (p.kind === "missing" && p.onCurve));
}

function isOffCurveHolder(p: ParsedAccount | null): boolean {
  return p !== null && (p.kind === "off-curve-system" || (p.kind === "missing" && !p.onCurve));
}

function schemes(ctx: RuleContext): string {
  return ctx.capability.transactionSignatureSchemes.join(", ") || "none recorded";
}

// --- cryptographic-transition dimension ---------------------------------------------

function authorizationFindings(ctx: RuleContext): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const edge of ctx.edges) {
    if (!AUTHORITY_EDGES.has(edge.type)) continue;
    const key = `${edge.from}|${edge.role}|${edge.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const holder = ctx.nodes.get(edge.to)?.parsed ?? null;
    const ev = [evidence(ctx, edge.from, edge.field, edge.to)];
    const disc = `${edge.from}:${edge.role}`;
    const role = edge.role;

    if (isSignatureAuthorized(holder)) {
      out.push(
        finding(ctx, {
          ruleId: "QS-AUTH-001",
          subject: edge.to,
          discriminator: disc,
          severity: "notice",
          state: "classical-authorization-observed",
          title: `The ${role} is authorized by a classical signature`,
          rationale: `The ${role} of ${edge.from} is ${edge.to}, an on-curve address owned by the System Program or not yet funded. The role is exercised with a transaction signature; this cluster accepts ${schemes(ctx)} transaction signatures (capability manifest ${ctx.capability.manifestVersion}). ${NO_PANIC}`,
          remediation:
            "No action is required today. When native recovery-key registration is activated and verified on this cluster, the holder of this role can register a recovery key; QSHIFT will show that here once it is observable.",
          prerequisites: ["Native recovery-key registry activated and verified on this cluster (not yet the case)."],
          limits: [ON_CURVE_LIMIT],
          evidence: ev,
        }),
      );
    } else if (holder?.kind === "token-multisig") {
      const signerStates = holder.signers.map((s) => ctx.nodes.get(s)?.parsed ?? null);
      const allClassical = signerStates.every(isSignatureAuthorized);
      out.push(
        finding(ctx, {
          ruleId: "QS-AUTH-002",
          subject: edge.to,
          discriminator: disc,
          severity: "notice",
          state: allClassical ? "classical-authorization-observed" : "mixed-dependencies",
          title: `The ${role} is a ${holder.m}-of-${holder.n} token multisig`,
          rationale: allClassical
            ? `The ${role} of ${edge.from} is an SPL Token multisig requiring ${holder.m} of ${holder.n} signers. All ${holder.n} signers are signature-authorized addresses. A threshold of classical signers raises the bar for ordinary key compromise but is still classical authorization. ${NO_PANIC}`
            : `The ${role} of ${edge.from} is an SPL Token multisig requiring ${holder.m} of ${holder.n} signers. Not every signer could be resolved to a signature-authorized address, so the role depends on a mix of resolved and unresolved signers.`,
          remediation:
            "No action is required today. Each signer is listed as its own dependency; review them individually.",
          limits: [ON_CURVE_LIMIT],
          evidence: ev,
        }),
      );
    } else if (isOffCurveHolder(holder)) {
      out.push(
        finding(ctx, {
          ruleId: "QS-AUTH-003",
          subject: edge.to,
          discriminator: disc,
          severity: "notice",
          state: "unknown",
          title: `The ${role} is a program-controlled address`,
          rationale: `The ${role} of ${edge.from} is ${edge.to}, an off-curve address. No private key exists for an off-curve address, so the role is exercised by a program signing on its behalf — commonly a multisig or governance program. Which program, and who can direct it, cannot be read from the address. A program-controlled address is not inherently quantum-safe: it is as strong as the signers behind that program.`,
          remediation:
            "Ask the project which program controls this address and who its signers are, then scan those signers. QSHIFT does not guess the controlling program.",
          limits: ["QSHIFT does not assume every program-controlled authority is a particular multisig product."],
          evidence: ev,
        }),
      );
    } else {
      const why =
        holder === null
          ? "the holder account was not retrieved (scan bounds or a provider failure)"
          : `the holder is of kind "${holder.kind}", which QSHIFT does not interpret as a signer`;
      out.push(
        finding(ctx, {
          ruleId: "QS-AUTH-004",
          subject: edge.to,
          discriminator: disc,
          severity: "notice",
          state: "unknown",
          title: `How the ${role} is authorized is unknown`,
          rationale: `The ${role} of ${edge.from} is ${edge.to}, but ${why}.`,
          remediation: "Scan the holder address directly, or retry with larger bounds or another provider.",
          evidence: ev,
        }),
      );
    }
  }

  const target = ctx.nodes.get(ctx.target);
  if (target && isSignatureAuthorized(target.parsed)) {
    out.push(
      finding(ctx, {
        ruleId: "QS-AUTH-000",
        subject: ctx.target,
        discriminator: "self",
        severity: "notice",
        state: "classical-authorization-observed",
        title: "This account is authorized by a classical signature",
        rationale: `${ctx.target} is an on-curve address owned by the System Program or not yet funded. Spending from it requires a transaction signature; this cluster accepts ${schemes(ctx)} transaction signatures (capability manifest ${ctx.capability.manifestVersion}). ${NO_PANIC}`,
        remediation:
          "No action is required today. Do not move funds because of this finding. When recovery-key registration is activated and verified, QSHIFT will show the registration steps for wallets that support it.",
        prerequisites: ["Native recovery-key registry activated and verified on this cluster (not yet the case)."],
        limits: [ON_CURVE_LIMIT],
        evidence: [evidence(ctx, ctx.target, "owner", target.snapshot?.owner ?? "no account")],
      }),
    );
  }

  const reg = ctx.capability.features.recoveryKeyRegistry;
  if (!(reg.enabled && reg.state === "activated-verified")) {
    out.push(
      finding(ctx, {
        ruleId: "QS-REG-001",
        subject: ctx.target,
        discriminator: "registry",
        severity: "info",
        state: "unknown",
        title: "Recovery-key registration cannot be observed on this cluster yet",
        rationale: `Capability manifest ${ctx.capability.manifestVersion} records the native recovery-key registry as "${reg.state}" for ${ctx.capability.cluster}: ${reg.summary} QSHIFT therefore reports registration as unknown rather than "not registered".`,
        remediation: "Nothing to do. This finding changes when the registry is activated and independently verified.",
        limits: ["A registered recovery key, once available, does not by itself switch ordinary signing to a post-quantum scheme."],
        evidence: [],
      }),
    );
  }
  return out;
}

// --- admin-control dimension ----------------------------------------------------------

function adminFindings(ctx: RuleContext): Finding[] {
  const out: Finding[] = [];
  const NA: Label = "not-applicable";
  const REVOKED_LIMIT =
    "A revoked authority removes this admin role. It does not make the token post-quantum secure: holders' own accounts and any other dependencies are still classically authorized.";

  for (const [address, node] of ctx.nodes) {
    const p = node.parsed;
    if (p === null) continue;

    if (p.kind === "mint") {
      if (p.mintAuthority) {
        out.push(finding(ctx, {
          ruleId: "QS-TOK-001", subject: address, discriminator: "mint-authority", severity: "attention", state: NA,
          title: "Mint authority is active",
          rationale: `${p.mintAuthority} can mint new tokens at any time, increasing the supply of ${p.supply} base units.`,
          remediation: "If minting is finished, the authority holder can revoke it (irreversible). If the business needs it, hold it in a multisig or governance program and disclose that.",
          evidence: [evidence(ctx, address, "mint.mintAuthority", p.mintAuthority)],
        }));
      } else {
        out.push(finding(ctx, {
          ruleId: "QS-TOK-002", subject: address, discriminator: "mint-authority", severity: "info", state: NA,
          title: "Mint authority is revoked",
          rationale: "The mint authority field is empty, so the token program will not mint more supply.",
          remediation: "Nothing to do.",
          limits: [REVOKED_LIMIT],
          evidence: [evidence(ctx, address, "mint.mintAuthority", "none")],
        }));
      }
      if (p.freezeAuthority) {
        out.push(finding(ctx, {
          ruleId: "QS-TOK-003", subject: address, discriminator: "freeze-authority", severity: "attention", state: NA,
          title: "Freeze authority is active",
          rationale: `${p.freezeAuthority} can freeze any token account of this mint, blocking transfers from it.`,
          remediation: "Some regulated assets need this role. If it is not needed, the holder can revoke it (irreversible).",
          evidence: [evidence(ctx, address, "mint.freezeAuthority", p.freezeAuthority)],
        }));
      } else {
        out.push(finding(ctx, {
          ruleId: "QS-TOK-004", subject: address, discriminator: "freeze-authority", severity: "info", state: NA,
          title: "No freeze authority",
          rationale: "The freeze authority field is empty; token accounts of this mint cannot be frozen.",
          remediation: "Nothing to do.",
          limits: [REVOKED_LIMIT],
          evidence: [evidence(ctx, address, "mint.freezeAuthority", "none")],
        }));
      }
    }

    if (p.kind === "mint" || p.kind === "token-account") {
      for (const ext of p.extensions) {
        const field = `extension.${ext.name}`;
        if (!ext.supported || ext.malformed) {
          out.push(finding(ctx, {
            ruleId: "QS-T22-900", subject: address, discriminator: `ext-${ext.type}`, severity: "attention", state: "unknown",
            title: `Extension ${ext.name} was not decoded`,
            rationale: ext.malformed
              ? `The ${ext.name} extension data is malformed or was cut off by the per-account byte bound.`
              : `QSHIFT has no decoder for the ${ext.name} extension. Any authority or behaviour it adds is unknown.`,
            remediation: "Treat this token's controls as incompletely known. Check the mint with the official Token-2022 tooling.",
            evidence: [evidence(ctx, address, field, "not decoded")],
          }));
          continue;
        }
        if (p.kind !== "mint") continue;
        const auth = (i: number) => ext.authorities[i]?.address ?? null;
        switch (ext.type) {
          case 12:
            if (auth(0)) out.push(finding(ctx, {
              ruleId: "QS-T22-001", subject: address, discriminator: "permanent-delegate", severity: "high", state: NA,
              title: "A permanent delegate can move or burn any holder's tokens",
              rationale: `${auth(0)} is the permanent delegate of this mint. The Token-2022 program lets it transfer or burn tokens from every token account of the mint without the owner's approval. The role cannot be removed by holders.`,
              remediation: "Holders: understand that balances of this token can be moved by the delegate. Issuers: disclose why the role exists and who holds it.",
              evidence: [evidence(ctx, address, field, auth(0)!)],
            }));
            break;
          case 14: {
            const hook = typeof ext.details.hookProgram === "string" ? ext.details.hookProgram : null;
            if (hook) out.push(finding(ctx, {
              ruleId: "QS-T22-002", subject: address, discriminator: "transfer-hook", severity: "attention", state: NA,
              title: "Transfers run an external hook program",
              rationale: `Every transfer of this token invokes program ${hook}. That program can reject transfers, and if it is upgradeable its upgrade authority can change that behaviour.${auth(0) ? ` ${auth(0)} can point the hook at a different program.` : " No authority can change the hook program."}`,
              remediation: "Review the hook program and its upgrade authority, both listed as dependencies of this mint.",
              evidence: [evidence(ctx, address, field, hook)],
            }));
            break;
          }
          case 1:
            out.push(finding(ctx, {
              ruleId: "QS-T22-003", subject: address, discriminator: "transfer-fee", severity: "notice", state: NA,
              title: `Transfer fee configured (${ext.details.newerFeeBasisPoints} basis points)`,
              rationale: `Transfers withhold a fee of ${ext.details.newerFeeBasisPoints} basis points (maximum ${ext.details.newerMaximumFee} base units). Fee authority: ${auth(0) ?? "none"}. Withdraw authority for withheld fees: ${auth(1) ?? "none"}.`,
              remediation: "Check the fee before trading. Issuers: disclose who holds the fee authorities.",
              evidence: [evidence(ctx, address, field, String(ext.details.newerFeeBasisPoints))],
            }));
            break;
          case 3:
            if (auth(0)) out.push(finding(ctx, {
              ruleId: "QS-T22-004", subject: address, discriminator: "mint-close", severity: "notice", state: NA,
              title: "Mint close authority is set",
              rationale: `${auth(0)} can close this mint account once total supply is zero.`,
              remediation: "Usually benign for tokens with circulating supply. Issuers: disclose the holder.",
              evidence: [evidence(ctx, address, field, auth(0)!)],
            }));
            break;
          case 6:
            if (ext.details.defaultState === "frozen") out.push(finding(ctx, {
              ruleId: "QS-T22-005", subject: address, discriminator: "default-state", severity: "notice", state: NA,
              title: "New token accounts start frozen",
              rationale: "The default account state is frozen: a new holder cannot transfer until the freeze authority thaws the account.",
              remediation: "Expect an allowlisting step before the token can be moved.",
              evidence: [evidence(ctx, address, field, "frozen")],
            }));
            break;
          case 9:
            out.push(finding(ctx, {
              ruleId: "QS-T22-007", subject: address, discriminator: "non-transferable", severity: "info", state: NA,
              title: "Token is non-transferable",
              rationale: "The NonTransferable extension is set: tokens of this mint cannot be transferred between accounts.",
              remediation: "Nothing to do.",
              evidence: [evidence(ctx, address, field, "present")],
            }));
            break;
          default:
            for (const a of ext.authorities) {
              if (!a.address) continue;
              out.push(finding(ctx, {
                ruleId: "QS-T22-006", subject: address, discriminator: `ext-${ext.type}-${a.role}`,
                severity: ext.type === 26 ? "attention" : "notice", state: NA,
                title: `${ext.name}: ${a.role} is set`,
                rationale:
                  ext.type === 26
                    ? `${a.address} can pause this mint, halting transfers, minting and burning while paused.`
                    : `${a.address} holds the ${a.role} for the ${ext.name} extension and can change its configuration.`,
                remediation: "Issuers: disclose who holds this role and why it is needed.",
                evidence: [evidence(ctx, address, field, a.address)],
              }));
            }
        }
      }
    }

    if (p.kind === "token-account") {
      if (p.delegate && p.delegatedAmount !== "0") out.push(finding(ctx, {
        ruleId: "QS-ACC-001", subject: address, discriminator: "delegate", severity: "attention", state: NA,
        title: "A delegate can move tokens from this account",
        rationale: `${p.delegate} is approved to transfer up to ${p.delegatedAmount} base units of mint ${p.mint} from this account.`,
        remediation: "If you no longer need this allowance, revoke it from your wallet. This is ordinary account hygiene, not a post-quantum migration step.",
        evidence: [evidence(ctx, address, "account.delegate", p.delegate)],
      }));
      if (p.closeAuthority && p.closeAuthority !== p.owner) out.push(finding(ctx, {
        ruleId: "QS-ACC-002", subject: address, discriminator: "close-authority", severity: "notice", state: NA,
        title: "Close authority differs from the owner",
        rationale: `${p.closeAuthority} (not the owner ${p.owner}) can close this token account when its balance is zero and collect its rent.`,
        remediation: "Confirm you recognize the close authority.",
        evidence: [evidence(ctx, address, "account.closeAuthority", p.closeAuthority)],
      }));
      if (p.state === "frozen") out.push(finding(ctx, {
        ruleId: "QS-ACC-003", subject: address, discriminator: "frozen", severity: "notice", state: NA,
        title: "Token account is frozen",
        rationale: "This token account is frozen; transfers out of it are blocked until the mint's freeze authority thaws it.",
        remediation: "Contact the token issuer if this is unexpected.",
        evidence: [evidence(ctx, address, "account.state", "frozen")],
      }));
    }

    if (p.kind === "token-multisig") out.push(finding(ctx, {
      ruleId: "QS-MSIG-001", subject: address, discriminator: "config", severity: "info", state: NA,
      title: `Token multisig requires ${p.m} of ${p.n} signers`,
      rationale: `This SPL Token multisig authorizes actions with ${p.m} of its ${p.n} signers.`,
      remediation: "Nothing to do. Each signer appears as its own dependency.",
      limits: ["Several classical signers do not amount to post-quantum authorization."],
      evidence: [evidence(ctx, address, "multisig.m/n", `${p.m}/${p.n}`)],
    }));

    if (p.kind === "program") {
      if (p.loader !== "upgradeable") {
        out.push(finding(ctx, {
          ruleId: "QS-PRG-003", subject: address, discriminator: "loader", severity: "info", state: NA,
          title: "Program cannot be upgraded",
          rationale: `The program is owned by the ${p.loader} loader, which has no upgrade mechanism.`,
          remediation: "Nothing to do.",
          limits: ["Immutable code is not the same as audited or correct code."],
          evidence: [evidence(ctx, address, "owner", node.snapshot?.owner ?? "")],
        }));
      } else {
        const pd = ctx.nodes.get(p.programData)?.parsed ?? null;
        if (pd?.kind === "program-data") {
          if (pd.upgradeAuthority) out.push(finding(ctx, {
            ruleId: "QS-PRG-001", subject: address, discriminator: "upgrade", severity: "attention", state: NA,
            title: "Program is upgradeable",
            rationale: `${pd.upgradeAuthority} can replace this program's code. Last deployed at slot ${pd.lastDeploySlot}.`,
            remediation: "Users: the program's behaviour can change. Operators: hold the upgrade authority in a multisig or governance program, or remove it when the program is final.",
            evidence: [evidence(ctx, p.programData, "programData.upgradeAuthority", pd.upgradeAuthority)],
          }));
          else out.push(finding(ctx, {
            ruleId: "QS-PRG-002", subject: address, discriminator: "upgrade", severity: "info", state: NA,
            title: "Program upgrade authority is removed",
            rationale: `The program data account records no upgrade authority, so the code deployed at slot ${pd.lastDeploySlot} cannot be replaced through the upgradeable loader.`,
            remediation: "Nothing to do.",
            limits: ["Immutable code is not the same as audited or correct code."],
            evidence: [evidence(ctx, p.programData, "programData.upgradeAuthority", "none")],
          }));
        } else {
          out.push(finding(ctx, {
            ruleId: "QS-PRG-900", subject: address, discriminator: "upgrade", severity: "attention", state: "unknown",
            title: "Program upgrade state is unknown",
            rationale: `The program data account ${p.programData} was not retrieved or could not be decoded, so whether this program can be upgraded is unknown.`,
            remediation: "Retry the scan, or scan the program data account directly.",
            evidence: [evidence(ctx, address, "program.programData", p.programData)],
          }));
        }
      }
    }
    if (p.kind === "unknown" && p.reason === "unsupported-loader") out.push(finding(ctx, {
      ruleId: "QS-PRG-900", subject: address, discriminator: "loader", severity: "attention", state: "unknown",
      title: "Program loader is not supported",
      rationale: `${p.detail}. QSHIFT reports upgradeability as unknown for loaders it has no verified decoder for.`,
      remediation: "Check the program with official Solana tooling.",
      evidence: [evidence(ctx, address, "owner", node.snapshot?.owner ?? "")],
    }));

    if (p.kind === "stake") {
      out.push(finding(ctx, {
        ruleId: "QS-STK-001", subject: address, discriminator: "authorities", severity: "info", state: NA,
        title: "Stake account authorities",
        rationale: `Staker: ${p.staker}. Withdrawer: ${p.withdrawer}. The withdrawer can move the staked SOL; the staker can delegate and deactivate.`,
        remediation: "Nothing to do. Both authorities appear as dependencies.",
        evidence: [evidence(ctx, address, "stake.meta.authorized", `${p.staker}/${p.withdrawer}`)],
      }));
      if (p.lockupCustodian !== "11111111111111111111111111111111") out.push(finding(ctx, {
        ruleId: "QS-STK-002", subject: address, discriminator: "custodian", severity: "notice", state: NA,
        title: "Stake lockup custodian is set",
        rationale: `${p.lockupCustodian} is the lockup custodian (lockup epoch ${p.lockupEpoch}, unix time ${p.lockupUnixTimestamp}). While a lockup is in force, withdrawals need the custodian.`,
        remediation: "Confirm you recognize the custodian.",
        limits: ["QSHIFT does not evaluate whether the lockup is currently in force."],
        evidence: [evidence(ctx, address, "stake.meta.lockup.custodian", p.lockupCustodian)],
      }));
    }

    if (p.kind === "metaplex-metadata") out.push(finding(ctx, {
      ruleId: "QS-MPX-001", subject: address, discriminator: "update-authority",
      severity: p.isMutable === false ? "info" : "notice", state: p.isMutable === null ? "unknown" : NA,
      title:
        p.isMutable === false ? "Metaplex metadata is immutable" : p.isMutable === true ? "Metaplex metadata can be changed" : "Metaplex metadata mutability is unknown",
      rationale:
        p.isMutable === false
          ? `The metadata account for mint ${p.mint} is flagged immutable. Recorded update authority: ${p.updateAuthority}.`
          : `${p.updateAuthority} is the update authority of the metadata account for mint ${p.mint}${p.isMutable === true ? " and can change the token's name, symbol and URI" : "; the mutability flag could not be decoded"}.`,
      remediation: "A token's name and symbol are labels, not proof of identity. Verify the mint address itself.",
      evidence: [evidence(ctx, address, "metadata.updateAuthority", p.updateAuthority)],
    }));

    if (p.kind === "unknown" && (p.reason === "unsupported-owner" || p.reason === "malformed")) out.push(finding(ctx, {
      ruleId: "QS-COV-003", subject: address, discriminator: "parser", severity: address === ctx.target ? "attention" : "notice", state: "unknown",
      title: p.reason === "malformed" ? "Account data could not be decoded" : "No parser for this account's owner program",
      rationale: `${p.detail}. QSHIFT reports nothing about this account beyond its owner and size.`,
      remediation: "Treat anything that depends on this account as unknown.",
      evidence: [evidence(ctx, address, "owner", node.snapshot?.owner ?? "")],
    }));
  }
  return out;
}

function coverageFindings(ctx: RuleContext): Finding[] {
  const bounded = ctx.unfetched.filter((u) => u.reason !== "provider-failure");
  if (bounded.length === 0) return [];
  return [
    finding(ctx, {
      ruleId: "QS-COV-001",
      subject: ctx.target,
      discriminator: "bounds",
      severity: "notice",
      state: "unknown",
      title: `${bounded.length} referenced account${bounded.length === 1 ? " was" : "s were"} not retrieved because of scan bounds`,
      rationale: `Traversal stopped at the configured depth, node or byte bound. Not retrieved: ${bounded.slice(0, 8).map((u) => u.address).join(", ")}${bounded.length > 8 ? ", …" : ""}.`,
      remediation: "Scan those addresses directly to continue the analysis.",
      evidence: [],
    }),
  ];
}

const SEVERITY_RANK: Record<Severity, number> = { high: 0, attention: 1, notice: 2, info: 3 };

/** Runs every rule and returns findings in a deterministic order. */
export function runRules(ctx: RuleContext): Finding[] {
  const all = [...authorizationFindings(ctx), ...adminFindings(ctx), ...coverageFindings(ctx)];
  const byId = new Map<string, Finding>();
  for (const f of all) if (!byId.has(f.id)) byId.set(f.id, f);
  return [...byId.values()].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

export function ruleVersions(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of RULES) out[r.id] = r.version;
  return out;
}
