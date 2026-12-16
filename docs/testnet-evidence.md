# Testnet evidence: real and duress requests look the same

Run on BNB Smart Chain testnet (chain 97), 16 December 2026, against Zama's testnet relayer and
key network and the real confidential token cUSDCMock. Vault:
[`0x1569177c6BE7815AFA204e5760C91eE603643F34`](https://testnet.bscscan.com/address/0x1569177c6BE7815AFA204e5760C91eE603643F34).

## The run

Each request asked for 50 cUSDC to the same new recipient, from the same location, with the same
24-hour hold. After each one, Guardians 1 and 2 cancelled it, so no money left the vault.

| #   | Credential typed | Transaction                                                                                                        | Guardian decrypts the alarm      |
| --- | ---------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| A   | real             | [`0xb1df…48e7`](https://testnet.bscscan.com/tx/0xb1df788a081189a266fe4bd0020b892b8d28a36ec84ac3160a1197352daa48e7) | no alarm                         |
| B   | duress           | [`0x2ea2…4313`](https://testnet.bscscan.com/tx/0x2ea22899c38664728e07e87b948e9ea6f9f23fa0df0fe4a50fd13a87d8074313) | **ALARM**                        |
| C   | real             | [`0x73c5…e887`](https://testnet.bscscan.com/tx/0x73c5b397db26bcecfffd756f9867dcb54b0eef741ba2451f29eff21fe4a2e887) | (latch stays set until recovery) |

## What an outside observer sees (`scripts/compare.ts`)

|                                                   | B (duress)  | C (real)    | Same |
| ------------------------------------------------- | ----------- | ----------- | ---- |
| Status                                            | success     | success     | yes  |
| Gas used                                          | 1,502,359   | 1,502,359   | yes  |
| Calldata                                          | 1,284 bytes | 1,284 bytes | yes  |
| Logs                                              | 52          | 52          | yes  |
| Log shape (emitter, event, topic count, in order) | identical   | identical   | yes  |

Replaying request A's ciphertexts was refused by the vault with `ReplayedInput`.

## The first request of a vault

Request A (the vault's first) used 1,604,851 gas, 102,492 more than B and C. That is first-write
storage cost, not the credential: the first request writes six storage slots for the first time
(request counter, latest-location view, four SOS-note views), at about 22,100 gas each instead of
about 2,900 for an overwrite (6 × 19,200 ≈ 115,000, less refunds). A later real request (C) matches
the duress request (B) to the unit. The next contract version writes these slots at setup, so the
first request looks like every other one.

## Reproduce

```
npx hardhat run scripts/request.ts --network bscTestnet          # type the real or duress credential
BLUFF_ACTION=alarm  npx hardhat run scripts/guardian.ts --network bscTestnetGuardians
BLUFF_ACTION=cancel npx hardhat run scripts/guardian.ts --network bscTestnetGuardians
BLUFF_TX_A=0x... BLUFF_TX_B=0x... npx hardhat run scripts/compare.ts --network bscTestnet
```
