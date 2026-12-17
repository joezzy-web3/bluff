# Bluff

**A crypto wallet with a poker face.** Bluff has two PINs. The real one sends money. The fake one sends it too, looks
exactly the same on-chain, and quietly raises an encrypted alarm that only your guardians can read.

Built for the BNB Chain Privacy Hackathon, Zama track (Confidential Onchain Finance), on BNB Smart Chain testnet with
Zama's FHEVM.

- **Live app:** https://bluffvault.vercel.app
- **Demo video:** _coming soon_
- **Testnet vault:**
  [`0x8F7d542a0bA643f065078726DAee66b019640c49`](https://testnet.bscscan.com/address/0x8F7d542a0bA643f065078726DAee66b019640c49)
- **Evidence:** [docs/testnet-evidence.md](docs/testnet-evidence.md)

## The problem

A "wrench attack" is when someone forces you, in person, to open your wallet and send them your crypto. Hardware
wallets, seed phrases and multisig don't help: you are the key, and you're being made to use it. Existing "duress
wallets" show a decoy balance, but anyone who knows the trick can ask for the other PIN, and anyone watching the chain
can tell the two apart.

## How Bluff works

1. **Set two PINs.** A real one and a fake one. Typing either feels exactly the same.
2. **Forced to send? Use the fake one.** The money goes, but only up to your daily limit, and new addresses wait a day.
3. **Your people get an SOS.** Your note and location reach the people you picked. Nobody else can read them.

Every transfer is a request that waits out a hold before it can be released. During the hold, any two of your three
guardians can stop it. A transfer sent with the fake PIN looks like any other transfer, so the attacker leaves
believing it worked, and your guardians have time to act.

## What stays encrypted

| Data                          | Who can read it              | How                                                          |
| ----------------------------- | ---------------------------- | ------------------------------------------------------------ |
| Which PIN was typed           | Nobody                       | Compared inside FHE; the result is never decrypted           |
| The alarm                     | Guardians and alert contacts | Encrypted boolean, shared through Zama's ACL                 |
| SOS note and location         | Alert contacts               | Encrypted words and packed coordinates, set per transfer     |
| Balance, amounts, limits      | The owner                    | Confidential token (cUSDC) plus encrypted caps               |
| Recipient, hold, release time | Public                       | Needed so the hold can be enforced and guardians can step in |

## Proof: the fake PIN is invisible on-chain

On BSC testnet, a real-PIN transfer and a fake-PIN transfer to the same address used **the same gas (1,502,359), the
same calldata (1,284 bytes) and the same 52 events in the same order**. Only the guardians' decryption differs. Full
run, transaction links and steps to reproduce: [docs/testnet-evidence.md](docs/testnet-evidence.md).

## Architecture

```
Owner app (/app) ──► BluffVault (per user) ──► cUSDC (Zama confidential token)
                         │
                         ├── Zama FHEVM: PIN check, alarm, caps, note, location
                         └── Guardians (/guardian): read alarm, stop or release transfers
```

- **`contracts/BluffVault.sol`**: one vault per user. Holds cUSDC, checks the PIN under encryption, enforces daily and
  rolling caps, holds transfers to new addresses longer, and runs 2-of-3 guardian proposals (stop, change owner,
  rotate PINs, replace a guardian, and more).
- **`web/`**: Next.js app. The owner wallet (create a vault, add funds, send, activity, settings) and the guardian view
  (alarm, SOS note, map, stop progress).
- **`scripts/`**: command-line setup, funding, requests, guardian actions and the footprint comparison.

The PIN never leaves the browser in plain text: it is stretched with Argon2id, then encrypted with Zama's SDK before it
is sent.

## Design choices

- **Location is captured per transfer, not tracked live.** It is sent with each request and only the alert contact can
  decrypt it, so nobody can follow the owner day to day.
- **The fake PIN still sends real money.** That is what makes the bluff believable. Daily caps and longer holds for new
  addresses keep the loss small, and guardians can stop the transfer before it lands.
- **Guardians are chosen by the owner.** Any two of three can act, so one lost or compromised guardian can't freeze or
  drain the vault.
- **Testnet funds come from Zama's test token (cUSDCMock).** The vault refuses any token that Zama's wrapper registry
  doesn't list as valid.

## Run it yourself

Requirements: Node.js 22.23.4 or later.

```bash
npm install
npm run compile
npm test            # 63 tests
```

Web app:

```bash
cd web
npm install
npm run dev
```

Deploy to BSC testnet (keys go in Hardhat's encrypted keystore, never in files):

```bash
npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY
npm run deploy:bsc-testnet
npx hardhat run scripts/setup.ts --network bscTestnet
```

Or skip the command line: open the app, choose **Create wallet**, and use **Fill with demo helpers** to try the whole
flow in a couple of minutes.

## Status

- [x] Vault contract v0.6 on BSC testnet, 63 tests passing
- [x] Owner wallet and guardian view, live on Vercel
- [x] Real vs fake PIN footprint proven on-chain
- [ ] Contract verified on BscScan
- [ ] Demo video and pitch deck
- [ ] Mainnet funding path (NEAR Intents)

## Credits

- [Zama](https://www.zama.org) FHEVM and the confidential token standard.
- Wallet layout inspired by Senza (MIT), a Zama hackathon wallet.
- Built on Zama's FHEVM Hardhat template.

## License

BSD-3-Clause-Clear. See [LICENSE](LICENSE).
