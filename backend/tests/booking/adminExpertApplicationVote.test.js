import test from "node:test";
import assert from "node:assert/strict";

import {
    applicationVoteSchema,
    applicationVotingParamsSchema
} from "../../src/validators/booking/adminExpertApplicationVote.validator.js";


const UUID =
    "550e8400-e29b-41d4-a716-446655440000";

const HASH = "a".repeat(64);


function validVote(overrides = {}) {

    return {
        decision: "approve",

        revisionHash: HASH,

        identityVerified: true,
        qualificationsVerified: true,
        credentialsVerified: true,
        experienceVerified: false,

        verificationDetails: {},

        confirmation: true,

        ...overrides
    };
}


const cases = [

    ["Accept valid approval", {}, true],

    ["Experience verification optional", {
        experienceVerified: false
    }, true],

    ["Accept rejection with feedback", {
        decision: "reject",
        applicantFeedback: "Qualification could not be verified"
    }, true],

    ["Accept correction request", {
        decision: "information_requested",
        applicantFeedback: "Provide updated registration certificate"
    }, true],

    ["Reject unverified identity", {
        identityVerified: false
    }, false],

    ["Reject unverified qualifications", {
        qualificationsVerified: false
    }, false],

    ["Reject unverified credentials", {
        credentialsVerified: false
    }, false],

    ["Reject missing verification field", {
        credentialsVerified: undefined
    }, false],

    ["Reject rejection without feedback", {
        decision: "reject"
    }, false],

    ["Reject correction without feedback", {
        decision: "information_requested"
    }, false],

    ["Reject whitespace feedback", {
        decision: "reject",
        applicantFeedback: "   "
    }, false],

    ["Reject unsupported decision", {
        decision: "provisioned"
    }, false],

    ["Reject invalid hash length", {
        revisionHash: "abc"
    }, false],

    ["Reject invalid hash characters", {
        revisionHash: "g".repeat(64)
    }, false],

    ["Reject uppercase hash", {
        revisionHash: "A".repeat(64)
    }, false],

    ["Reject SQL injection hash", {
        revisionHash: "' OR 1=1 --"
    }, false],

    ["Reject XSS hash", {
        revisionHash: "<script>alert(1)</script>"
    }, false],

    ["Reject false confirmation", {
        confirmation: false
    }, false],

    ["Reject string confirmation", {
        confirmation: "true"
    }, false],

    ["Reject string verification", {
        identityVerified: "true"
    }, false],

    ["Reject oversized feedback", {
        applicantFeedback: "a".repeat(5001)
    }, false],

    ["Reject oversized internal notes", {
        internalNotes: "a".repeat(5001)
    }, false],

    ["Reject null byte", {
        internalNotes: "invalid\0notes"
    }, false],

    ["Accept structured verification notes", {
        verificationDetails: {
            credentialNotes: "Registration checked"
        }
    }, true],

    ["Reject unknown verification property", {
        verificationDetails: {
            approved: true
        }
    }, false],

    ["Reject oversized verification notes", {
        verificationDetails: {
            identityNotes: "a".repeat(1001)
        }
    }, false],

    ["Reject client-controlled administrator", {
        adminId: UUID
    }, false],

    ["Reject client-controlled session", {
        adminSessionId: UUID
    }, false],

    ["Reject client-controlled final status", {
        status: "approved"
    }, false],

    ["Reject client-controlled vote count", {
        approvals: 100
    }, false],

    ["Reject client-controlled majority", {
        requiredApprovals: 1
    }, false],

    ["Reject client-controlled timestamp", {
        signedAt: new Date().toISOString()
    }, false],

    ["Reject nested prototype pollution", {
        verificationDetails:
            JSON.parse('{"__proto__":{"admin":true}}')
    }, false],

    ["Reject constructor property",
        JSON.parse('{"constructor":{"admin":true}}'),
        false
    ],

    ["Preserve legitimate punctuation", {
        internalNotes:
            "Dr. O'Connor's registration was verified."
    }, true]
];


for (const [name, overrides, expected] of cases) {

    test(name, () => {

        assert.equal(
            applicationVoteSchema
                .safeParse(validVote(overrides))
                .success,

            expected
        );
    });
}


test("Accept valid voting identifiers", () => {

    assert.equal(
        applicationVotingParamsSchema.safeParse({
            applicationId: UUID,
            roundId: UUID
        }).success,
        true
    );
});


test("Reject missing round identifier", () => {

    assert.equal(
        applicationVotingParamsSchema.safeParse({
            applicationId: UUID
        }).success,
        false
    );
});


test("Reject SQL injection round identifier", () => {

    assert.equal(
        applicationVotingParamsSchema.safeParse({
            applicationId: UUID,
            roundId: "' OR 1=1 --"
        }).success,
        false
    );
});


test("Reject blind SQL injection identifier", () => {

    assert.equal(
        applicationVotingParamsSchema.safeParse({
            applicationId: UUID,
            roundId: "1; SELECT pg_sleep(5)"
        }).success,
        false
    );
});


test("Reject XSS application identifier", () => {

    assert.equal(
        applicationVotingParamsSchema.safeParse({
            applicationId: "<script>alert(1)</script>",
            roundId: UUID
        }).success,
        false
    );
});