import { describe, it, expect, beforeEach } from "vitest";

// Minimal Clarity value simulation
type uint = bigint;
type principal = string;

const ERR_NOT_AUTHORIZED = 100n;
const ERR_PROPOSAL_NOT_FOUND = 101n;
const ERR_PROPOSAL_CLOSED = 102n;
const ERR_ALREADY_VOTED = 103n;
const ERR_INSUFFICIENT_BALANCE = 104n;
const ERR_INVALID_STAKE = 105n;
const ERR_VOTING_NOT_STARTED = 106n;
const ERR_VOTING_ENDED = 107n;
const ERR_INVALID_THRESHOLD = 108n;
const ERR_WITHDRAW_FAILED = 109n;
const ERR_PROPOSAL_EXECUTED = 110n;

interface Proposal {
  title: string;
  description: string;
  proposer: principal;
  startBlock: uint;
  endBlock: uint;
  yesVotes: uint;
  noVotes: uint;
  totalStaked: uint;
  executed: boolean;
  threshold: uint;
  createdAt: uint;
}

interface Vote {
  stake: uint;
  support: boolean;
}

class VotingSystemMock {
  blockHeight = 100n;
  nextProposalId = 1n;
  proposals = new Map<uint, Proposal>();
  votes = new Map<string, Vote>();
  voterStaked = new Map<principal, uint>();
  tokenBalances = new Map<principal, uint>([
    ["alice", 10_000_000n],
    ["bob", 10_000_000n],
    ["charlie", 10_000_000n],
    ["diana", 10_000_000n],
    ["eve", 0n],
  ]);

  sqrt(x: uint): uint {
    if (x === 0n) return 0n;
    let z = x > 3n ? x : 1n;
    let r = x;
    while (true) {
      const nextR = (r + x / r) / 2n;
      if (nextR >= r) return r;
      r = nextR;
    }
  }

  createProposal(caller: principal, title: string, description: string, threshold: uint) {
    if (threshold < 51n || threshold > 100n) return { ok: false, err: ERR_INVALID_THRESHOLD };

    const id = this.nextProposalId++;
    const start = this.blockHeight + 144n;
    const end = start + 1008n;

    this.proposals.set(id, {
      title,
      description,
      proposer: caller,
      startBlock: start,
      endBlock: end,
      yesVotes: 0n,
      noVotes: 0n,
      totalStaked: 0n,
      executed: false,
      threshold,
      createdAt: this.blockHeight,
    });

    return { ok: true, value: id };
  }

  vote(proposalId: uint, caller: principal, support: boolean, stake: uint) {
    const proposal = this.proposals.get(proposalId);
    if (!proposal) return { ok: false, err: ERR_PROPOSAL_NOT_FOUND };
    if (proposal.executed) return { ok: false, err: ERR_PROPOSAL_CLOSED };
    if (this.blockHeight < proposal.startBlock) return { ok: false, err: ERR_VOTING_NOT_STARTED };
    if (this.blockHeight >= proposal.endBlock) return { ok: false, err: ERR_VOTING_ENDED };
    if (stake === 0n) return { ok: false, err: ERR_INVALID_STAKE };

    const key = `${proposalId}-${caller}`;
    if (this.votes.has(key)) return { ok: false, err: ERR_ALREADY_VOTED };

    const balance = this.tokenBalances.get(caller) ?? 0n;
    if (balance < stake) return { ok: false, err: ERR_INSUFFICIENT_BALANCE };

    this.tokenBalances.set(caller, balance - stake);
    this.votes.set(key, { stake, support });

    const currentStaked = this.voterStaked.get(caller) ?? 0n;
    this.voterStaked.set(caller, currentStaked + stake);

    const weight = this.sqrt(stake);
    proposal.totalStaked += stake;
    if (support) {
      proposal.yesVotes += weight;
    } else {
      proposal.noVotes += weight;
    }

    return { ok: true, value: true };
  }

  endProposal(proposalId: uint) {
    const proposal = this.proposals.get(proposalId);
    if (!proposal) return { ok: false, err: ERR_PROPOSAL_NOT_FOUND };
    if (this.blockHeight < proposal.endBlock) return { ok: false, err: ERR_VOTING_ENDED };
    if (proposal.executed) return { ok: false, err: ERR_PROPOSAL_EXECUTED };

    proposal.executed = true;
    const total = proposal.yesVotes + proposal.noVotes;
    if (total === 0n) return { ok: true, value: false };
    const yesPercent = (proposal.yesVotes * 10000n) / total;
    return { ok: true, value: yesPercent >= proposal.threshold * 100n };
  }

  withdrawStake(proposalId: uint, caller: principal) {
    const key = `${proposalId}-${caller}`;
    const vote = this.votes.get(key);
    if (!vote) return { ok: false, err: ERR_ALREADY_VOTED };

    const proposal = this.proposals.get(proposalId);
    if (!proposal) return { ok: false, err: ERR_PROPOSAL_NOT_FOUND };
    if (!proposal.executed && this.blockHeight < proposal.endBlock)
      return { ok: false, err: ERR_VOTING_ENDED };

    this.votes.delete(key);
    const currentStaked = this.voterStaked.get(caller) ?? 0n;
    this.voterStaked.set(caller, currentStaked - vote.stake);
    const balance = this.tokenBalances.get(caller) ?? 0n;
    this.tokenBalances.set(caller, balance + vote.stake);

    return { ok: true, value: true };
  }

  mineBlocks(n: bigint) {
    this.blockHeight += n;
  }

  getProposal(id: uint) {
    return this.proposals.get(id);
  }

  getVote(proposalId: uint, voter: principal) {
    return this.votes.get(`${proposalId}-${voter}`);
  }

  getVoterStaked(voter: principal) {
    return this.voterStaked.get(voter) ?? 0n;
  }
}

describe("VotingSystem - Comprehensive Security & Behavior Tests", () => {
  let vm: VotingSystemMock;

  beforeEach(() => {
    vm = new VotingSystemMock();
  });

  it("creates proposal with valid threshold only", () => {
    const r1 = vm.createProposal("alice", "Test", "desc", 50n);
    expect(r1.ok).toBe(false);
    expect(r1.err).toBe(ERR_INVALID_THRESHOLD);

    const r2 = vm.createProposal("alice", "Test", "desc", 101n);
    expect(r2.ok).toBe(false);

    const r3 = vm.createProposal("alice", "Good", "desc", 60n);
    expect(r3.ok).toBe(true);
    expect(r3.value).toBe(1n);
  });

  it("enforces voting window strictly", () => {
    vm.createProposal("alice", "Window Test", "desc", 51n);
    vm.mineBlocks(143n);

    const early = vm.vote(1n, "alice", true, 1000000n);
    expect(early.ok).toBe(false);
    expect(early.err).toBe(ERR_VOTING_NOT_STARTED);

    vm.mineBlocks(1n);
    const ok = vm.vote(1n, "alice", true, 1000000n);
    expect(ok.ok).toBe(true);

    vm.mineBlocks(1008n);
    const late = vm.vote(1n, "bob", true, 500000n);
    expect(late.ok).toBe(false);
    expect(late.err).toBe(ERR_VOTING_ENDED);
  });

  it("applies quadratic voting correctly", () => {
    vm.createProposal("alice", "Quadratic", "desc", 51n);
    vm.mineBlocks(144n);

    vm.vote(1n, "alice", true, 1000000n);
    vm.vote(1n, "bob", false, 250000n);
    vm.vote(1n, "charlie", true, 810000n);

    const p = vm.getProposal(1n)!;
    expect(p.yesVotes).toBe(vm.sqrt(1000000n) + vm.sqrt(810000n));
    expect(p.noVotes).toBe(vm.sqrt(250000n));
  });

  it("prevents double voting", () => {
    vm.createProposal("alice", "Double", "desc", 51n);
    vm.mineBlocks(144n);

    vm.vote(1n, "alice", true, 1000000n);
    const second = vm.vote(1n, "alice", true, 500000n);
    expect(second.ok).toBe(false);
    expect(second.err).toBe(ERR_ALREADY_VOTED);
  });

  it("requires sufficient token balance", () => {
    vm.createProposal("alice", "Poor", "desc", 51n);
    vm.mineBlocks(144n);

    const poor = vm.vote(1n, "eve", true, 100n);
    expect(poor.ok).toBe(false);
    expect(poor.err).toBe(ERR_INSUFFICIENT_BALANCE);
  });

  it("allows stake withdrawal only after voting ends or execution", () => {
    vm.createProposal("alice", "Withdraw", "desc", 51n);
    vm.mineBlocks(144n);

    vm.vote(1n, "alice", true, 800000n);
    const early = vm.withdrawStake(1n, "alice");
    expect(early.ok).toBe(false);

    vm.mineBlocks(1008n);
    const ok = vm.withdrawStake(1n, "alice");
    expect(ok.ok).toBe(true);
    expect(vm.getVoterStaked("alice")).toBe(0n);
  });

  it("handles zero-vote proposals correctly", () => {
    vm.createProposal("alice", "No Votes", "desc", 60n);
    vm.mineBlocks(1152n);

    const result = vm.endProposal(1n);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(false);
  });

  it("tracks voter total staked accurately across proposals", () => {
    vm.createProposal("alice", "P1", "desc", 51n);
    vm.createProposal("alice", "P2", "desc", 51n);
    vm.mineBlocks(144n);

    vm.vote(1n, "alice", true, 1000000n);
    vm.vote(2n, "alice", false, 400000n);

    expect(vm.getVoterStaked("alice")).toBe(1400000n);

    vm.mineBlocks(2000n);
    vm.endProposal(1n);
    vm.endProposal(2n);
    vm.withdrawStake(1n, "alice");
    vm.withdrawStake(2n, "alice");

    expect(vm.getVoterStaked("alice")).toBe(0n);
  });

  it("prevents proposal execution twice", () => {
    vm.createProposal("alice", "Once", "desc", 51n);
    vm.mineBlocks(1200n);

    vm.endProposal(1n);
    const second = vm.endProposal(1n);
    expect(second.ok).toBe(false);
    expect(second.err).toBe(ERR_PROPOSAL_EXECUTED);
  });
});