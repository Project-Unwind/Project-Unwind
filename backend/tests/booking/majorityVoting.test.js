import test from "node:test";
import assert from "node:assert/strict";

import {
    calculateRequiredMajority,
    evaluateMajorityVoting
} from "../../src/utils/booking/majorityVoting.js";


for (const [voters, majority] of [
    [1, 1],
    [2, 2],
    [3, 2],
    [4, 3],
    [5, 3],
    [10, 6],
    [14, 8],
    [100, 51]
]) {
    test(`Majority for ${voters} administrators`, () => {
        assert.equal(
            calculateRequiredMajority(voters),
            majority
        );
    });
}


for (const voters of [
    0,
    -1,
    2.5,
    "5",
    NaN,
    Infinity
]) {
    test(`Reject invalid voter count: ${voters}`, () => {
        assert.throws(() =>
            calculateRequiredMajority(voters)
        );
    });
}


const scenarios = [
    {
        name: "No votes remains pending",
        eligibleVoters: 5,
        expected: "pending"
    },
    {
        name: "Approval majority",
        eligibleVoters: 5,
        approvals: 3,
        expected: "approved"
    },
    {
        name: "Rejection majority",
        eligibleVoters: 5,
        rejections: 3,
        expected: "rejected"
    },
    {
        name: "Information request majority",
        eligibleVoters: 5,
        informationRequests: 3,
        expected: "information_requested"
    },
    {
        name: "Two approvals out of five remain pending",
        eligibleVoters: 5,
        approvals: 2,
        expected: "pending"
    },
    {
        name: "Even split is inconclusive",
        eligibleVoters: 4,
        approvals: 2,
        rejections: 2,
        expected: "inconclusive"
    },
    {
        name: "Three-way split is inconclusive",
        eligibleVoters: 3,
        approvals: 1,
        rejections: 1,
        informationRequests: 1,
        expected: "inconclusive"
    },
    {
        name: "Early mathematical deadlock",
        eligibleVoters: 6,
        approvals: 2,
        rejections: 2,
        informationRequests: 1,
        expected: "inconclusive"
    },
    {
        name: "Single administrator approval",
        eligibleVoters: 1,
        approvals: 1,
        expected: "approved"
    },
    {
        name: "Unanimous approval",
        eligibleVoters: 5,
        approvals: 5,
        expected: "approved"
    },
    {
        name: "Approval despite opposing votes",
        eligibleVoters: 5,
        approvals: 3,
        rejections: 1,
        informationRequests: 1,
        expected: "approved"
    },
    {
        name: "Majority of votes cast is insufficient",
        eligibleVoters: 10,
        approvals: 3,
        rejections: 1,
        expected: "pending"
    }
];


for (const scenario of scenarios) {
    test(scenario.name, () => {
        const result =
            evaluateMajorityVoting(scenario);

        assert.equal(
            result.status,
            scenario.expected
        );

        assert.equal(
            result.finalized,
            scenario.expected !== "pending"
        );
    });
}


test("Reject votes exceeding electorate", () => {
    assert.throws(() =>
        evaluateMajorityVoting({
            eligibleVoters: 3,
            approvals: 2,
            rejections: 2
        })
    );
});


test("Reject negative votes", () => {
    assert.throws(() =>
        evaluateMajorityVoting({
            eligibleVoters: 3,
            approvals: -1
        })
    );
});


test("Reject fractional votes", () => {
    assert.throws(() =>
        evaluateMajorityVoting({
            eligibleVoters: 3,
            approvals: 1.5
        })
    );
});


test("Reject string vote counts", () => {
    assert.throws(() =>
        evaluateMajorityVoting({
            eligibleVoters: 3,
            approvals: "2"
        })
    );
});


test("Calculate remaining votes correctly", () => {
    const result =
        evaluateMajorityVoting({
            eligibleVoters: 10,
            approvals: 3,
            rejections: 2,
            informationRequests: 1
        });

    assert.equal(result.totalVotes, 6);
    assert.equal(result.remainingVotes, 4);
    assert.equal(result.requiredMajority, 6);
});