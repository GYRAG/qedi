import { createHash } from "node:crypto";

const h = (s: string) => createHash("sha256").update(s).digest("hex");
export type ProofStep = { sibling: string; side: "left" | "right" };

/** Merkle root over leaf hashes (hex). An odd node is paired with itself. */
export function merkleRoot(leaves: string[]): string {
  if (leaves.length === 0) throw new Error("no leaves");
  let level = leaves;
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(h(level[i] + (level[i + 1] ?? level[i])));
    level = next;
  }
  return level[0];
}

export function merkleProof(leaves: string[], index: number): ProofStep[] {
  const proof: ProofStep[] = [];
  let level = leaves, i = index;
  while (level.length > 1) {
    const isRight = i % 2 === 1;
    const sib = isRight ? level[i - 1] : (level[i + 1] ?? level[i]);
    proof.push({ sibling: sib, side: isRight ? "left" : "right" });
    const next: string[] = [];
    for (let j = 0; j < level.length; j += 2) next.push(h(level[j] + (level[j + 1] ?? level[j])));
    level = next; i = Math.floor(i / 2);
  }
  return proof;
}

export function verifyProof(leaf: string, proof: ProofStep[], root: string): boolean {
  let acc = leaf;
  for (const p of proof) acc = p.side === "left" ? h(p.sibling + acc) : h(acc + p.sibling);
  return acc === root;
}
