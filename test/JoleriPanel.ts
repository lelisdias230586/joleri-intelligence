import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { getAddress, zeroAddress, type PublicClient } from "viem";
import {
  PERIOD, PLANS, UNIT, V2, accessState, confirmPurchase, quote, readFirstBalances, readSnapshot, type Snapshot,
} from "../dapp/joleri.js";

function state(extra: Partial<Snapshot> = {}): Snapshot {
  return {
    account: V2.tester, blockNumber: 12n, timestamp: 10n, balance: 10500n * UNIT,
    nativeBalance: 1n, allowance: 0n, tokenPaused: false, accessPaused: false,
    active: false, planId: 0, expiresAt: 0n, minimumBalance: 0n,
    plans: PLANS.map(p => ({ ...p, enabled: true })), ...extra,
  };
}

describe("JOLR V2 panel", () => {
  it("quotes Basic at the exact boundary with 18 decimal places", () => {
    const q = quote(state({ balance: 10500n * UNIT - 1n }), 1, 1);
    assert.equal(q.deficit, 1n);
    assert.equal(q.canApprove, false);
    assert.equal(quote(state(), 1, 1).canApprove, true);
  });
  it("covers all 36 plan and period combinations without charging the minimum twice", () => {
    for (const p of PLANS) for (let periods = 1; periods <= 12; periods++) {
      const q = quote(state(), p.id, periods);
      assert.equal(q.required, p.minimumBalance + p.monthlyFee * BigInt(periods));
      assert.equal(q.estimatedExpiry, 10n + PERIOD * BigInt(periods));
    }
  });
  it("rejects unknown plans and invalid durations", () => {
    for (const plan of [0, 4, NaN]) assert.throws(() => quote(state(), plan, 1));
    for (const days of [0, -1, 1.5, 13, NaN]) assert.throws(() => quote(state(), 1, days));
  });
  it("shows a 500 JOLR gap after the first Basic expires, including the exact second", () => {
    const s = state({ planId: 1, expiresAt: 10n, balance: 10000n * UNIT });
    assert.equal(accessState(s), "expired");
    assert.equal(quote(s, 1, 1).deficit, 500n * UNIT);
    assert.equal(quote(s, 1, 1).canApprove, false);
  });
  it("preserves paid time and prevents switching until the last second", () => {
    const s = state({ active: true, planId: 1, expiresAt: 11n,
      minimumBalance: 10000n * UNIT, balance: 300000n * UNIT });
    assert.equal(accessState(s), "active");
    assert.equal(quote(s, 1, 2).estimatedExpiry, 11n + PERIOD * 2n);
    assert.equal(quote(s, 1, 2).canApprove, true);
    assert.equal(quote(s, 2, 1).canApprove, false);
    assert.equal(quote({ ...s, active: false, timestamp: 11n }, 2, 1).canApprove, true);
  });
  it("does not sell another period to restore suspended paid access", () => {
    const s = state({ planId: 2, expiresAt: 11n, minimumBalance: 50000n * UNIT });
    assert.equal(accessState(s), "suspended");
    assert.match(quote(s, 2, 1).blocked, /Recomponha/);
    assert.equal(quote(s, 1, 1).canApprove, false);
  });
  it("requires approval for the exact total and supports resetting old allowances", () => {
    for (const allowance of [1n, 500n * UNIT, 1000n * UNIT + 1n]) {
      const q = quote(state({ balance: 11000n * UNIT, allowance }), 1, 2);
      assert.equal(q.canSubscribe, false);
      assert.equal(q.canApprove, false);
      assert.equal(q.canRevoke, true);
    }
    const q = quote(state({ balance: 11000n * UNIT, allowance: 1000n * UNIT }), 1, 2);
    assert.equal(q.canSubscribe, true);
    assert.equal(q.canApprove, false);
  });
  it("blocks either pause, no gas, disabled plans and changed terms before approval or purchase", () => {
    const s = state({ balance: 100000n * UNIT });
    for (const overrides of [
      { tokenPaused: true }, { accessPaused: true }, { nativeBalance: 0n },
      { plans: [{ ...s.plans[0], enabled: false }] },
      { plans: [{ ...s.plans[0], minimumBalance: UNIT }] },
      { plans: [{ ...s.plans[0], monthlyFee: 0n }] },
      { planId: 1, active: true, expiresAt: 20n, minimumBalance: 9000n * UNIT },
    ]) {
      assert.equal(quote({ ...s, ...overrides }, 1, 1).canApprove, false);
      assert.equal(quote({ ...s, ...overrides, allowance: 500n * UNIT }, 1, 1).canSubscribe, false);
    }
  });
  it("never enables writes for a different account", () => {
    for (const allowance of [0n, 500n * UNIT]) {
      const q = quote(state({ account: zeroAddress, allowance }), 1, 1);
      assert.ok(!q.canApprove && !q.canSubscribe && !q.canRevoke);
    }
  });
  it("pins all six optional historical checks to the purchase block", async () => {
    const blocks: bigint[] = [];
    const client = {
      getChainId: async () => 97,
      getBalance: async ({ blockNumber }: { blockNumber: bigint }) => {
        blocks.push(blockNumber);
        return 1n;
      },
      readContract: async (request: { blockNumber: bigint; functionName: string; args: string[] }) => {
        blocks.push(request.blockNumber);
        if (request.functionName === "accessStatus") return [true, 1, 123n, 10000n * UNIT, 10000n * UNIT];
        if (request.functionName === "allowance" || request.args[0] === V2.access) return 0n;
        return (request.args[0] === V2.tester ? 10000n : 20000500n) * UNIT;
      },
    } as unknown as PublicClient;
    const checks = await readFirstBalances(client, { blockNumber: 1234n, expiry: 123n });
    assert.deepEqual(blocks, Array(6).fill(1234n));
    assert.ok(Object.values(checks).every(Boolean));
    const other = await readFirstBalances(client, { blockNumber: 1234n, expiry: 124n });
    assert.equal(other.validSubscription, false);
  });
  it("discards an otherwise complete read when the network changes mid-query", async () => {
    let chain = 97;
    const blocks: bigint[] = [];
    const client = {
      getChainId: async () => chain,
      getBlock: async () => ({ number: 80n, timestamp: 10n }),
      getBalance: async () => 10n,
      readContract: async (request: { functionName: string; args?: number[]; blockNumber: bigint }) => {
        blocks.push(request.blockNumber);
        chain = 56;
        if (request.functionName === "getPlan") return { ...PLANS[request.args![0] - 1], enabled: true };
        const values: Record<string, unknown> = {
          symbol: "JOLR", decimals: 18, jolr: V2.token, treasury: V2.treasury,
          BILLING_PERIOD: PERIOD, MAX_MONTHS_PER_PURCHASE: 12, paused: false,
          allowance: 0n, accessStatus: [false, 1, 10n, 10000n * UNIT, 10000n * UNIT],
        };
        return values[request.functionName];
      },
    } as unknown as PublicClient;
    await assert.rejects(readSnapshot(client, V2.tester), /Testnet/);
    assert.equal(blocks.length, 13);
    assert.ok(blocks.every(b => b === 80n));
  });
  it("stops on a different network before requesting any balances", async () => {
    const client = { getChainId: async () => 56 } as unknown as PublicClient;
    await assert.rejects(readSnapshot(client, V2.tester), /Testnet/);
  });
});

describe("JOLR V2 payment proof on local contracts", async () => {
  const { viem, networkHelpers } = await network.create();
  const client = await viem.getPublicClient();

  async function setup() {
    const [admin, user, treasury] = await viem.getWalletClients();
    const tester = getAddress(user.account.address);
    const token = await viem.deployContract("JoleriToken", [admin.account.address, tester]);
    const access = await viem.deployContract("JoleriAccess", [
      token.address, treasury.account.address, admin.account.address,
    ]);
    const addresses = { token: token.address, access: access.address, tester, treasury: treasury.account.address };
    async function pay(planId: number, periods: number, priorExpiry = 0n) {
      const fee = PLANS[planId - 1].monthlyFee * BigInt(periods);
      await token.write.approve([access.address, fee], { account: user.account });
      const hash = await access.write.subscribe([planId, periods], { account: user.account });
      const receipt = await client.waitForTransactionReceipt({ hash });
      const { timestamp } = await client.getBlock({ blockHash: receipt.blockHash });
      const order = { hash, planId, periods, priorExpiry, fee };
      const expiry = confirmPurchase(receipt, timestamp, order, addresses);
      return { receipt, timestamp, order, expiry };
    }
    return { user, token, access, addresses, pay };
  }

  it("confirms the original receipt after expiry, then accepts a different plan", async () => {
    const { access, addresses, pay } = await setup();
    const p = await pay(1, 1);
    await networkHelpers.time.increaseTo(p.expiry);
    assert.equal(await access.read.hasAccess([addresses.tester]), false);
    assert.equal(confirmPurchase(p.receipt, p.timestamp, p.order, addresses), p.expiry);
    const pro = await pay(2, 3, p.expiry);
    assert.equal(pro.expiry, pro.timestamp + 3n * PERIOD);
    assert.equal(await access.read.hasAccess([addresses.tester]), true);
  });
  it("verifies a 12-period Elite extension and the exact payment to treasury", async () => {
    const { token, access, addresses, pay } = await setup();
    const first = await pay(3, 1);
    const next = await pay(3, 12, first.expiry);
    assert.equal(next.expiry, first.expiry + PERIOD * 12n);
    assert.equal(await token.read.balanceOf([addresses.treasury]), 97500n * UNIT);
    assert.equal(await token.read.allowance([addresses.tester, access.address]), 0n);
    assert.equal((await access.read.accessStatus([addresses.tester]))[2], next.expiry);
  });
  it("rejects mismatched treasury, amount, event, sender, timestamp and failed receipts", async () => {
    const { addresses, pay } = await setup();
    const { receipt, order, timestamp } = await pay(1, 1);
    assert.throws(() => confirmPurchase(receipt, timestamp, order, { ...addresses, treasury: zeroAddress }));
    assert.throws(() => confirmPurchase(receipt, timestamp, { ...order, fee: 1n }, addresses));
    assert.throws(() => confirmPurchase(receipt, timestamp + 1n, order, addresses));
    assert.throws(() => confirmPurchase({ ...receipt, status: "reverted" }, timestamp, order, addresses));
    assert.throws(() => confirmPurchase({ ...receipt, from: zeroAddress }, timestamp, order, addresses));
    for (const logs of [receipt.logs.slice(1), receipt.logs.slice(0, -1), [...receipt.logs, ...receipt.logs]]) {
      assert.throws(() => confirmPurchase({ ...receipt, logs }, timestamp, order, addresses));
    }
  });
});
