import { describe, it, expect, beforeEach } from "vitest";
import { Cl, principalCV, uintCV } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_INSUFFICIENT_BALANCE = 101;
const ERR_INVALID_AMOUNT = 102;
const ERR_MINT_LOCKED = 103;
const ERR_BURN_LOCKED = 104;
const ERR_INVALID_RECIPIENT = 105;
const ERR_LOCKED_TOKENS = 106;
const ERR_INVALID_TIMESTAMP = 107;
const ERR_INVALID_MINTER = 108;

interface Balance {
  balance: number;
}

interface LockedBalance {
  amount: number;
  unlockHeight: number;
}

interface Allowance {
  amount: number;
}

interface Minter {
  allowed: boolean;
}

interface State {
  totalLocked: number;
  mintEnabled: boolean;
  burnEnabled: boolean;
  daoTreasury: string;
  balances: Map<string, Balance>;
  lockedBalances: Map<string, LockedBalance>;
  allowances: Map<string, Allowance>;
  minters: Map<string, Minter>;
  totalSupply: number;
}

interface Result<T> {
  ok: boolean;
  value: T;
}

class RefurbTokenMock {
  state: State;
  blockHeight: number;
  caller: string;

  constructor() {
    this.state = {
      totalLocked: 0,
      mintEnabled: true,
      burnEnabled: true,
      daoTreasury: "ST1DAO",
      balances: new Map(),
      lockedBalances: new Map(),
      allowances: new Map(),
      minters: new Map([["ST1DAO", { allowed: true }]]),
      totalSupply: 1000000000,
    };
    this.blockHeight = 0;
    this.caller = "ST1DAO";
  }

  reset(): void {
    this.state = {
      totalLocked: 0,
      mintEnabled: true,
      burnEnabled: true,
      daoTreasury: "ST1DAO",
      balances: new Map([["ST1DAO", { balance: 1000000000 }]]),
      lockedBalances: new Map(),
      allowances: new Map(),
      minters: new Map([["ST1DAO", { allowed: true }]]),
      totalSupply: 1000000000,
    };
    this.blockHeight = 0;
    this.caller = "ST1DAO";
  }

  getBalance(account: string): Result<number> {
    return { ok: true, value: this.state.balances.get(account)?.balance ?? 0 };
  }

  getLockedBalance(account: string): Result<LockedBalance> {
    return {
      ok: true,
      value: this.state.lockedBalances.get(account) ?? { amount: 0, unlockHeight: 0 },
    };
  }

  getAllowance(owner: string, spender: string): Result<number> {
    return {
      ok: true,
      value: this.state.allowances.get(`${owner}:${spender}`)?.amount ?? 0,
    };
  }

  getTotalSupply(): Result<number> {
    return { ok: true, value: this.state.totalSupply };
  }

  getTotalLocked(): Result<number> {
    return { ok: true, value: this.state.totalLocked };
  }

  isMinter(account: string): Result<boolean> {
    return { ok: true, value: this.state.minters.get(account)?.allowed ?? false };
  }

  transfer(amount: number, sender: string, recipient: string): Result<boolean> {
    if (this.caller !== sender) return { ok: false, value: false };
    if (recipient === "SP000000000000000000002Q6VF78") return { ok: false, value: false };
    if (amount <= 0) return { ok: false, value: false };
    const senderBalance = this.getBalance(sender).value;
    const locked = this.getLockedBalance(sender).value.amount;
    if (senderBalance < amount + locked) return { ok: false, value: false };
    this.state.balances.set(sender, { balance: senderBalance - amount });
    this.state.balances.set(recipient, { balance: (this.getBalance(recipient).value) + amount });
    return { ok: true, value: true };
  }

  transferFrom(amount: number, owner: string, sender: string, recipient: string): Result<boolean> {
    if (this.caller !== sender) return { ok: false, value: false };
    if (recipient === "SP000000000000000000002Q6VF78") return { ok: false, value: false };
    if (amount <= 0) return { ok: false, value: false };
    const allowance = this.getAllowance(owner, sender).value;
    if (allowance < amount) return { ok: false, value: false };
    const ownerBalance = this.getBalance(owner).value;
    const locked = this.getLockedBalance(owner).value.amount;
    if (ownerBalance < amount + locked) return { ok: false, value: false };
    this.state.allowances.set(`${owner}:${sender}`, { amount: allowance - amount });
    this.state.balances.set(owner, { balance: ownerBalance - amount });
    this.state.balances.set(recipient, { balance: (this.getBalance(recipient).value) + amount });
    return { ok: true, value: true };
  }

  approve(spender: string, amount: number): Result<boolean> {
    if (spender === "SP000000000000000000002Q6VF78") return { ok: false, value: false };
    if (amount <= 0) return { ok: false, value: false };
    this.state.allowances.set(`${this.caller}:${spender}`, { amount });
    return { ok: true, value: true };
  }

  mint(amount: number, recipient: string): Result<boolean> {
    if (!this.state.mintEnabled) return { ok: false, value: false };
    if (!this.state.minters.get(this.caller)?.allowed) return { ok: false, value: false };
    if (amount <= 0) return { ok: false, value: false };
    if (recipient === "SP000000000000000000002Q6VF78") return { ok: false, value: false };
    this.state.balances.set(recipient, { balance: (this.getBalance(recipient).value) + amount });
    this.state.totalSupply += amount;
    return { ok: true, value: true };
  }

  burn(amount: number, owner: string): Result<boolean> {
    if (this.caller !== owner) return { ok: false, value: false };
    if (!this.state.burnEnabled) return { ok: false, value: false };
    if (amount <= 0) return { ok: false, value: false };
    const ownerBalance = this.getBalance(owner).value;
    const locked = this.getLockedBalance(owner).value.amount;
    if (ownerBalance < amount + locked) return { ok: false, value: false };
    this.state.balances.set(owner, { balance: ownerBalance - amount });
    this.state.totalSupply -= amount;
    return { ok: true, value: true };
  }

  lockTokens(amount: number, unlockHeight: number): Result<boolean> {
    const ownerBalance = this.getBalance(this.caller).value;
    const locked = this.getLockedBalance(this.caller).value.amount;
    if (amount <= 0) return { ok: false, value: false };
    if (ownerBalance < amount + locked) return { ok: false, value: false };
    if (unlockHeight <= this.blockHeight) return { ok: false, value: false };
    this.state.lockedBalances.set(this.caller, { amount: locked + amount, unlockHeight });
    this.state.totalLocked += amount;
    return { ok: true, value: true };
  }

  unlockTokens(): Result<boolean> {
    const locked = this.getLockedBalance(this.caller).value;
    if (this.blockHeight < locked.unlockHeight) return { ok: false, value: false };
    if (locked.amount <= 0) return { ok: false, value: false };
    this.state.lockedBalances.delete(this.caller);
    this.state.totalLocked -= locked.amount;
    return { ok: true, value: true };
  }

  setMinter(account: string, allowed: boolean): Result<boolean> {
    if (this.caller !== this.state.daoTreasury) return { ok: false, value: false };
    if (account === "SP000000000000000000002Q6VF78") return { ok: false, value: false };
    this.state.minters.set(account, { allowed });
    return { ok: true, value: true };
  }

  setMintEnabled(enabled: boolean): Result<boolean> {
    if (this.caller !== this.state.daoTreasury) return { ok: false, value: false };
    this.state.mintEnabled = enabled;
    return { ok: true, value: true };
  }

  setBurnEnabled(enabled: boolean): Result<boolean> {
    if (this.caller !== this.state.daoTreasury) return { ok: false, value: false };
    this.state.burnEnabled = enabled;
    return { ok: true, value: true };
  }

  setDaoTreasury(newTreasury: string): Result<boolean> {
    if (this.caller !== this.state.daoTreasury) return { ok: false, value: false };
    if (newTreasury === "SP000000000000000000002Q6VF78") return { ok: false, value: false };
    this.state.daoTreasury = newTreasury;
    return { ok: true, value: true };
  }
}

describe("RefurbToken", () => {
  let contract: RefurbTokenMock;

  beforeEach(() => {
    contract = new RefurbTokenMock();
    contract.reset();
  });

  it("initializes with correct total supply", () => {
    const result = contract.getTotalSupply();
    expect(result.ok).toBe(true);
    expect(result.value).toBe(1000000000);
  });

  it("transfers tokens successfully", () => {
    contract.caller = "ST1DAO";
    const result = contract.transfer(100, "ST1DAO", "ST2USER");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.getBalance("ST1DAO").value).toBe(1000000000 - 100);
    expect(contract.getBalance("ST2USER").value).toBe(100);
  });

  it("rejects transfer from unauthorized sender", () => {
    contract.caller = "ST2USER";
    const result = contract.transfer(100, "ST1DAO", "ST2USER");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("rejects transfer with insufficient balance", () => {
    contract.caller = "ST2USER";
    contract.state.balances.set("ST2USER", { balance: 50 });
    const result = contract.transfer(100, "ST2USER", "ST3USER");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("approves and transfers from allowance", () => {
    contract.caller = "ST1DAO";
    contract.approve("ST2USER", 200);
    contract.caller = "ST2USER";
    const result = contract.transferFrom(100, "ST1DAO", "ST2USER", "ST3USER");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.getBalance("ST1DAO").value).toBe(1000000000 - 100);
    expect(contract.getBalance("ST3USER").value).toBe(100);
    expect(contract.getAllowance("ST1DAO", "ST2USER").value).toBe(100);
  });

  it("rejects transfer-from with insufficient allowance", () => {
    contract.caller = "ST1DAO";
    contract.approve("ST2USER", 50);
    contract.caller = "ST2USER";
    const result = contract.transferFrom(100, "ST1DAO", "ST2USER", "ST3USER");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("mints tokens successfully", () => {
    contract.caller = "ST1DAO";
    const result = contract.mint(1000, "ST2USER");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.getBalance("ST2USER").value).toBe(1000);
    expect(contract.getTotalSupply().value).toBe(1000000000 + 1000);
  });

  it("rejects mint by non-minter", () => {
    contract.caller = "ST2USER";
    const result = contract.mint(1000, "ST2USER");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("burns tokens successfully", () => {
    contract.caller = "ST1DAO";
    const result = contract.burn(100, "ST1DAO");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.getBalance("ST1DAO").value).toBe(1000000000 - 100);
    expect(contract.getTotalSupply().value).toBe(1000000000 - 100);
  });

  it("rejects burn with locked tokens", () => {
    contract.caller = "ST1DAO";
    contract.lockTokens(200, 10);
    const result = contract.burn(1000000000, "ST1DAO");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("locks and unlocks tokens successfully", () => {
    contract.caller = "ST1DAO";
    const lockResult = contract.lockTokens(500, 10);
    expect(lockResult.ok).toBe(true);
    expect(lockResult.value).toBe(true);
    expect(contract.getLockedBalance("ST1DAO").value).toEqual({ amount: 500, unlockHeight: 10 });
    expect(contract.getTotalLocked().value).toBe(500);
    contract.blockHeight = 10;
    const unlockResult = contract.unlockTokens();
    expect(unlockResult.ok).toBe(true);
    expect(unlockResult.value).toBe(true);
    expect(contract.getLockedBalance("ST1DAO").value).toEqual({ amount: 0, unlockHeight: 0 });
    expect(contract.getTotalLocked().value).toBe(0);
  });

  it("rejects unlock before height", () => {
    contract.caller = "ST1DAO";
    contract.lockTokens(500, 10);
    contract.blockHeight = 5;
    const result = contract.unlockTokens();
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("sets minter successfully", () => {
    contract.caller = "ST1DAO";
    const result = contract.setMinter("ST2USER", true);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.isMinter("ST2USER").value).toBe(true);
  });

  it("rejects set-minter by non-treasury", () => {
    contract.caller = "ST2USER";
    const result = contract.setMinter("ST3USER", true);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("sets dao treasury successfully", () => {
    contract.caller = "ST1DAO";
    const result = contract.setDaoTreasury("ST2NEW");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.daoTreasury).toBe("ST2NEW");
  });

  it("parses clarity uint", () => {
    const amount = uintCV(100);
    expect(amount).toEqual(Cl.uint(100));
  });
});