import { parseAbi, type PublicClient } from "viem";

import { FACTORY } from "@/lib/vault";

let implementation: `0x${string}` | undefined;

/**
 * True only for a wallet our factory made: its code is exactly a clone of the factory's vault, and only the
 * factory can set one up. `undefined` when there is no code at the address yet.
 */
export async function isClone(pc: PublicClient, vault: `0x${string}`): Promise<boolean | undefined> {
  if (/^0x0+$/u.test(FACTORY)) return false;
  implementation ??= await pc.readContract({
    address: FACTORY,
    abi: parseAbi(["function implementation() view returns (address)"]),
    functionName: "implementation",
  });
  const code = await pc.getCode({ address: vault });
  if (!code) return undefined;
  return code.toLowerCase() === `0x363d3d373d3d3d363d73${implementation.slice(2)}5af43d82803e903d91602b57fd5bf3`.toLowerCase();
}
