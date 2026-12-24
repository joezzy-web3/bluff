# Bluff

**A crypto wallet with a poker face.** Someone forces you to send your crypto. You type a PIN, the app says _Sent_, and
he leaves happy. But that PIN was the fake one. Your people already have your SOS note and location, the money is still
locked in your vault, and any two of your guardians can cancel it before it ever reaches him.

Real PIN or fake PIN, it looks the same on the screen and on the chain. He can't tell. Only the people you chose can.

Built for the BNB Chain Privacy Hackathon, Zama track (Confidential Onchain Finance), on BNB Smart Chain testnet with
Zama's FHEVM.

**[Live app](https://bluffvault.vercel.app)** · **[Spot the fake](https://bluffvault.vercel.app/verify)** · **Demo
video:** _coming soon_

**25 pairs of real and fake sends on record · 113 contract tests · 4 rounds of outside review · nothing critical or high
in the last one**

## See it in three minutes

1. **[Spot the fake](https://bluffvault.vercel.app/verify).** No wallet needed. You get two real testnet sends, one made
   with the fake PIN. Guess which, then open both alarms.
2. **[Make a wallet](https://bluffvault.vercel.app/app).** Pick **Demo helpers** when it asks who has your back. It
   takes one confirmation. Add test funds in the app and give them a few minutes to land.
3. **Tap Reveal and type your fake PIN.** It shows the fake balance you chose, as if nothing happened.
4. **[Look as a guardian](https://bluffvault.vercel.app/guardian).** Same wallet, other side: check the alarm, and it's
   on. As the alert contact you also see the SOS note and the location.
5. **Send with the fake PIN, then stop it.** The demo helpers hold no gas, so for this one make a wallet with two
   addresses of your own as guardians.

Steps 2 to 5 need a little test BNB for gas.

## The problem

A "wrench attack" is someone forcing you, in person, to send them your crypto. Hardware wallets, seed phrases and
multisig protect keys, but here you are the key. Wallets with a decoy balance help only until the attacker has heard of
them, and a public chain can show him which one he got.

Bluff assumes he has heard of it. Nothing on the screen or on the chain tells him which PIN you typed.

## One robbery, two stories

| What he sees                                                | What really happens                                                                             |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| "Show me your balance." It says 84.20                       | You typed the fake PIN. That's the fake balance you chose, and the alarm is already on          |
| "Send it all." The app says **Sent**                        | The payment is locked in your vault, for at least 24 hours if his address is new                |
| "Send more." The app says **Network busy, try again later** | The contract takes no second payment while one is waiting                                       |
| He checks the blockchain. An ordinary send                  | Same steps, same data size, same events as a real one                                           |
| He leaves. Your phone still says **Sent**                   | Your people have your SOS note and location. If you added Bluff AI, it has messaged your family |
| The money never comes                                       | Two guardians pressed **Stop**. It never left your vault                                        |

### How guardians stop it

This is not a refund after the money is gone. **The money never left.** A payment only becomes final after its wait, and
until then two of your three guardians can cancel it. One starts the stop, a second confirms, and that same moment the
payment is dead. Your balance, daily limit and fake balance are back as they were.

With **Move the rest to safety**, two guardians can also send everything else at once to the recovery address you chose
when you made the wallet. And your guardians can tell a forced payment from a real one, so your own payments still go
through.

### If nobody stops it

**A fake PIN can never send more than the fake balance it shows.** If that is 50, the most it can ever take is 50, not
50 a day: each forced payment lowers it, until you and your guardians set a new one. Your daily limit applies on top.

### If the attacker…

| He…                                   | What happens                                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| has heard of Bluff, wants "the other" | Both PINs behave the same, so he can't tell which one he already has                               |
| tries PINs himself                    | A wrong PIN shows a random balance, 20 looks a day. On a send, any wrong PIN raises the alarm      |
| gets the real PIN too                 | The daily limit and the wait still apply, and guardians can still stop it                          |
| steals the owner's key                | Balance and sends still need a PIN. Replacing a guardian alone takes 30 days, and two can block it |
| searches your phone for an alarm      | There's nothing to find. Even the owner's own key can't open the alarm                             |

## Why it needs FHE

The contract has to act on the fake PIN without anyone seeing that it did. An ordinary contract would reveal it: a
different branch, a different event, a readable flag.

With Zama's FHEVM the PIN is checked while still encrypted. The contract always runs both outcomes and picks one under
encryption, so it never learns which PIN it was, and neither does anyone watching. Zama's access lists then decide who
can open the result.

| Data                                                | Who can read it                                                        |
| --------------------------------------------------- | ---------------------------------------------------------------------- |
| Your PINs                                           | Nobody. They are stretched with Argon2id and encrypted in your browser |
| The alarm, and whether a payment was forced         | Your guardians and alert contacts                                      |
| SOS note and location                               | Alert contacts only, and blank unless the alarm is on                  |
| Balance                                             | The owner, with a PIN. The fake PIN opens only the fake balance        |
| The amount of a waiting payment                     | Nobody. The person paid sees what they received                        |
| Your limits and fake balance                        | Nobody once set. Guardians see new limits they are asked to approve    |
| Which wallet a pool deposit is for                  | Nobody                                                                 |
| Recipient, waiting time, guardians, stops, deposits | Public, so the wait can be enforced and guardians can step in          |

## Proof: spot the fake

We sent 25 pairs of payments on BSC testnet, one with the real PIN and one with the fake PIN in each. **All 50 had the
same data size and the same 52 events in the same order. The gas for the work itself matched in 24 of the 25 pairs.** In
the other, the _real_ send was 4 units off: it shared its block with another Zama transaction. We publish that pair too.
(Total gas also moves by a few units between any two sends, because encrypted bytes are random and zero bytes cost
less.)

Those sends used vault v0.6. Play them live on [Spot the fake](https://bluffvault.vercel.app/verify), read the
[first run](docs/testnet-evidence.md), or make your own with `npm run record`.

## What's inside

```
You (/app) ─────────► BluffVault, one per person ◄───────── Guardians (/guardian)
                        PIN check, alarm, limits, wait        read the alarm, stop a payment
Anyone (/fund) ─────► BluffPool ──► your vault    ◄───────── Bluff AI
                        hides who a deposit is for            alerts family, confirms a stop
```

- **Vault** ([`BluffVault.sol`](contracts/BluffVault.sol)): holds confidential USDC (cUSDC) and does everything above.
  [`BluffFactory.sol`](contracts/BluffFactory.sol) creates and sets one up in a single transaction.
- **Private funding** ([`BluffPool.sol`](contracts/BluffPool.sol)): deposits are normally public, so an attacker could
  look up how much you put in. Here everyone pays 100, 500 or 1,000 into one pool with the receiving wallet encrypted. A
  timer then runs the same delivery for every waiting wallet, and one that brings money looks like one that brings
  nothing. Privacy grows as more people use it. The pool has no owner and no fee.
- **Bluff AI**: an optional guardian that never sleeps. It checks the alarm every few minutes, messages your family on
  Telegram, confirms a stop your guardian started, and starts one itself if nobody has by late in the wait. It is one
  guardian of three and has no way to send money. If a language model is connected, it only words the opening line. That
  model never sees your note, location or address.
- **MCP server** ([`mcp/bluff-mcp.ts`](mcp/bluff-mcp.ts)): lets an AI agent you run act as your guardian or alert
  contact. No tool in it can send money.

## Live on BSC testnet

| Contract             | Address                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| BluffFactory         | [`0x778533Fcf7cb31eC02d1Ae1664B40d4D38c4a343`](https://testnet.bscscan.com/address/0x778533Fcf7cb31eC02d1Ae1664B40d4D38c4a343) |
| BluffVault (v0.7)    | [`0x668EbfB575f6ce6193b7e76AFEefB45812260E3F`](https://testnet.bscscan.com/address/0x668EbfB575f6ce6193b7e76AFEefB45812260E3F) |
| BluffPool            | [`0xC9a3DA7eDA5f3Fd9920AFDD7ebC2Cd52b4477cb0`](https://testnet.bscscan.com/address/0xC9a3DA7eDA5f3Fd9920AFDD7ebC2Cd52b4477cb0) |
| cUSDC (Zama's token) | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) |

`npm run check:deploy` proves the live code is the code in this repository.

## Testing and review

- **113 contract tests** and **43 tests** for Bluff AI, the pool's timer and the location.
- **Four rounds of outside review** by other AI models, each given the code and asked to break it. We fixed what they
  found. The last round found nothing critical or high and asked for no contract change. A human audit comes before any
  mainnet money.

## Design choices

- **The fake PIN sends real money.** A payment that never arrives gives the bluff away. The fake balance keeps the loss
  small, and guardians can stop it.
- **The phone stays in character.** It never shows a countdown, and a stopped payment still says Sent. Only the guardian
  page tells the truth.
- **Call the police first, then stop.** A stop is public on the chain, so the guardian page says to get help before
  pressing it. The wait leaves time for both.
- **A wrong PIN is quiet on a balance look and loud on a send.** At home, a wrong PIN on a look is a typo. When money is
  about to move, it isn't worth the risk.
- **Location is agreed to in calm.** The phone asks once, in setup, never during a send with someone watching.
- **Location goes with each look and send, never in between.** Only alert contacts can open it, and only once the alarm
  is on, so nobody can follow you day to day.
- **Two of three guardians.** One lost or dishonest guardian can't freeze or empty your wallet. Two together can move
  the money at once only to your recovery address; bigger changes wait 72 hours.
- **Bluff AI is your choice.** Only a wallet that adds it as an alert contact lets it read the note and location, and
  only once the alarm is on.
- **Only official tokens.** The vault refuses any token missing from Zama's own registry.

## Run it yourself

Needs Node.js 22.23.4 or later.

```bash
npm install
npm run compile
npm test                # 113 contract tests
npm run check:deploy    # is the live code this code?

cd web
npm install
npm run test:bluff-ai   # 43 tests
npm run dev
```

To deploy your own to BSC testnet, keep the key in Hardhat's encrypted keystore, never in a file:

```bash
npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY
npm run deploy:factory:bsc-testnet
npm run deploy:pool:bsc-testnet
npm run export:web      # gives the web app your new addresses
```

## Credits

- [Zama](https://www.zama.org): FHEVM, the confidential token standard and the Hardhat template this began from.
- The pool's idea of matching deposits to an encrypted receiver comes from Raycash's AsyncWrapper, described on Zama's
  blog. The per-wallet cursor and the key tied to each depositor are Bluff's.

## License

BSD-3-Clause-Clear. See [LICENSE](LICENSE).
