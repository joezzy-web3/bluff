import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseEventLogs, zeroAddress } from 'viem';

import { createFixture, DURESS, POCKET, REAL } from './helpers/fixture.js';

// The funding pool: money goes in publicly, and nobody can tell which vault it came out in.
const UNIT = 1_000_000n;
const AMOUNTS = [100n * UNIT, 500n * UNIT, 1000n * UNIT] as const;

void describe('Funding pool', async function () {
  const f = await createFixture();
  const { fhevm, viem, publicClient, owner, bob, mallory, makeVault } = f;

  async function setUp() {
    const token = await viem.deployContract('MockWrappedToken');
    const pool = await viem.deployContract('BluffPool', [token.address, zeroAddress]);
    const funds = await viem.deployContract('TestPoolFunds');
    const usdc = await viem.getContractAt('MockUSDC6', await token.read.underlying());
    const vaults = [];
    for (let i = 0; i < 3; i++)
      vaults.push((await makeVault(token.address, { capDay: 10n ** 12n, capWindow: 10n ** 13n })).vault);
    return { token, pool, funds, usdc, vaults };
  }
  type World = Awaited<ReturnType<typeof setUp>>;
  type Wallet = typeof owner;

  /** One signature on testnet: the helper mints and pays, and the key is made for the person calling it. */
  async function pay(w: World, size: 0 | 1 | 2, vault: `0x${string}`, from: Wallet = owner) {
    const key = await w.pool.read.noteKey([from.account.address, vault]);
    const enc = await fhevm.helpers.encryptUint256({
      value: key,
      contractAddress: w.pool.address,
      userAddress: w.funds.address,
    });
    const args = [w.pool.address, size, enc.externalEuint256, enc.inputProof] as const;
    const hash = await w.funds.write.deposit(args, { account: from.account });
    return { args, receipt: await publicClient.waitForTransactionReceipt({ hash }) };
  }
  const collect = async (w: World, vault: `0x${string}`, by: Wallet = mallory) =>
    publicClient.waitForTransactionReceipt({ hash: await w.pool.write.collect([vault], { account: by.account }) });
  /** The balance as the local chain's own store has it: nobody outside can read it. */
  const held = async (w: World, vault: `0x${string}`) => {
    const handle = await w.token.read.confidentialBalanceOf([vault]);
    return /^0x0+$/u.test(handle) ? 0n : fhevm.cleartextDb.readUint64({ euint64: handle });
  };

  void it('brings a vault exactly its own notes, whoever collects, and never twice', async function () {
    const w = await setUp();
    const [a, b, c] = w.vaults.map((v) => v.address);
    await pay(w, 2, a);
    await pay(w, 0, b, bob);
    await pay(w, 1, a, bob);
    for (const v of [a, b, c]) await collect(w, v);
    assert.deepEqual([await held(w, a), await held(w, b), await held(w, c)], [AMOUNTS[2] + AMOUNTS[1], AMOUNTS[0], 0n]);
    assert.equal(await held(w, w.pool.address), 0n);
    for (const v of [a, b, c]) await assert.rejects(collect(w, v), /NothingNew/);
    await pay(w, 0, a);
    await collect(w, a);
    assert.equal(await held(w, a), AMOUNTS[2] + AMOUNTS[1] + AMOUNTS[0]);
  });

  void it('a collect that brings money and one that brings nothing look the same', async function () {
    const w = await setUp();
    const [a, b] = w.vaults.map((v) => v.address);
    for (const size of [2, 1, 0] as const) await pay(w, size, a);
    const look = async (vault: `0x${string}`) => {
      const r = await collect(w, vault);
      const hcu = await fhevm.computeTransactionHCU(r.transactionHash);
      return [hcu.globalHCU, hcu.maxHCUDepth, ...r.logs.map((l) => `${l.topics[0] ?? ''}/${String(l.data.length)}`)];
    };
    assert.deepEqual(await look(a), await look(b));
  });

  void it('nobody can read what a vault received, or which vault a note is for', async function () {
    const w = await setUp();
    const vault = w.vaults[0].address;
    await pay(w, 2, vault);
    await collect(w, vault);
    const balance = await w.token.read.confidentialBalanceOf([vault]);
    const [, , , key] = await w.pool.read.note([0n]);
    for (const { account } of [owner, bob, mallory, f.guardian, f.contact]) {
      const as = { userAddress: account.address };
      await assert.rejects(fhevm.helpers.decryptUint64({ euint64: balance, contractAddress: w.token.address, ...as }));
      await assert.rejects(fhevm.helpers.decryptUint256({ euint256: key, contractAddress: w.pool.address, ...as }));
    }
  });

  void it("a copied receiver is worth nothing in someone else's deposit, so a guess can't be tested", async function () {
    const w = await setUp();
    const vault = w.vaults[0].address;
    const { args } = await pay(w, 2, vault);
    await w.funds.write.deposit([args[0], 0, args[2], args[3]], { account: mallory.account }); // same ciphertext
    await collect(w, vault);
    assert.equal(await held(w, vault), AMOUNTS[2]); // the copy matched no vault
    // And taken to the pool directly, the proof belongs to another sender.
    await assert.rejects(
      w.pool.write.deposit([0, mallory.account.address, args[2], args[3]], { account: mallory.account }),
    );
  });

  void it('passes 16 notes at a time, and starts a new vault at the first note since it was made', async function () {
    const w = await setUp();
    const [a, b] = w.vaults.map((v) => v.address);
    for (let i = 0; i < 18; i++) await pay(w, 0, i % 2 === 0 ? a : b);
    const first = await collect(w, a);
    const hcu = await fhevm.computeTransactionHCU(first.transactionHash);
    console.log(
      `      collect 16: ${String(first.gasUsed)} gas, ${String(hcu.globalHCU)} HCU, depth ${String(hcu.maxHCUDepth)}`,
    );
    assert.ok(hcu.globalHCU < 20_000_000 && hcu.maxHCUDepth < 5_000_000);
    assert.equal(await held(w, a), 8n * AMOUNTS[0]);
    assert.deepEqual(await w.pool.read.nextFor([a]), [16n, 18n]);
    await collect(w, a);
    assert.equal(await held(w, a), 9n * AMOUNTS[0]);

    await f.wait(60);
    const { vault: late } = await makeVault(w.token.address);
    assert.deepEqual(await w.pool.read.nextFor([late.address]), [18n, 18n]); // nothing before it can be its own
    const { receipt } = await pay(w, 1, late.address);
    const one = await collect(w, late.address);
    assert.equal(await held(w, late.address), AMOUNTS[1]);
    console.log(`      deposit: ${String(receipt.gasUsed)} gas; collect 1: ${String(one.gasUsed)} gas`);
  });

  void it('takes only the three amounts, real vaults and a listed token, and the caller pays', async function () {
    const w = await setUp();
    const vault = w.vaults[0].address;
    const key = await w.pool.read.noteKey([bob.account.address, vault]);
    const enc = await fhevm.helpers.encryptUint256({
      value: key,
      contractAddress: w.pool.address,
      userAddress: bob.account.address,
    });
    const deposit = (size: number) =>
      w.pool.write.deposit([size, bob.account.address, enc.externalEuint256, enc.inputProof], { account: bob.account });
    await assert.rejects(deposit(3), /BadAmount/);
    await assert.rejects(deposit(0)); // no money, no approval
    await w.usdc.write.mint([bob.account.address, AMOUNTS[0]]);
    await w.usdc.write.approve([w.pool.address, AMOUNTS[0]], { account: bob.account });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: await deposit(0) });
    const [log] = parseEventLogs({ abi: w.pool.abi, logs: receipt.logs, eventName: 'Deposited' });
    assert.deepEqual([log.args.id, log.args.amount], [0n, AMOUNTS[0]]);
    assert.equal(log.args.from.toLowerCase(), bob.account.address.toLowerCase());
    assert.equal(await w.usdc.read.balanceOf([bob.account.address]), 0n);
    await assert.rejects(collect(w, bob.account.address)); // not a vault
    const registry = await viem.deployContract('MockWrapperRegistry');
    await assert.rejects(viem.deployContract('BluffPool', [w.token.address, registry.address]), /UnregisteredToken/);
  });

  void it('random deposits and collects never lose or make money', async function () {
    const w = await setUp();
    let seed = 20261224;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const due = new Map<string, bigint>(w.vaults.map((v) => [v.address, 0n]));
    let paid = 0n;
    for (let i = 0; i < 40; i++) {
      const vault = w.vaults[random(3)].address;
      if (random(3) > 0) {
        const size = random(3) as 0 | 1 | 2;
        await pay(w, size, vault, [owner, bob, mallory][random(3)]);
        due.set(vault, (due.get(vault) ?? 0n) + AMOUNTS[size]);
        paid += AMOUNTS[size];
      } else
        await collect(w, vault).catch((e: unknown) => {
          assert.match(String(e), /NothingNew/);
        });
      let inside = await held(w, w.pool.address);
      for (const v of w.vaults) inside += await held(w, v.address);
      assert.equal(inside, paid);
    }
    for (const v of w.vaults) {
      while ((await w.pool.read.nextFor([v.address])).reduce((x, y) => y - x) > 0n) await collect(w, v.address);
      assert.equal(await held(w, v.address), due.get(v.address));
    }
    assert.equal(await held(w, w.pool.address), 0n);
  });

  void it('the whole point: a big secret deposit, and a small balance nobody can call a lie', async function () {
    const w = await setUp();
    const vault = w.vaults[0];
    for (const size of [2, 2, 2, 2, 2] as const) await pay(w, size, vault.address, bob); // 5,000, from another wallet
    await collect(w, vault.address);
    await f.request(vault, bob.account.address, 5000n * UNIT, DURESS);
    assert.equal(await f.pendingAmount(vault), POCKET);
    await vault.write.proposeAction([0], { account: f.guardian.account });
    await vault.write.proposeAction([0], { account: f.guardian2.account });
    await f.request(vault, bob.account.address, 5000n * UNIT, REAL);
    assert.equal(await f.pendingAmount(vault), 5000n * UNIT);
  });
});
